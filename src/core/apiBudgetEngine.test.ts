import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSelectiveChapterContext,
  classifyApiFailureForRecovery,
  estimateTokensForText,
  evaluateChapterBudget,
  executeWithRetryPolicy,
  normalizeGenerationBudgetSettings,
} from './apiBudgetEngine';
import { AiClientError } from './ai/errors';
import { createEmptyProject } from './studioEngine';
import { applyStoryBlueprintDraftToProject, buildStoryBlueprintDraft } from './storyBlueprintDraft';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from './novelOutlineEngine';

function createApprovedContextProject(labels?: { characters?: string[]; locations?: string[]; extraCharacters?: number; extraLocations?: number; useCanonicalLabels?: boolean; targetChapters?: number; targetChapterNumber?: number }) {
  const project = createEmptyProject('PROJECT_CONTEXT_CANON', 'Approved Context');
  project.story_input.title = 'Approved Context';
  project.story_input.genre = 'Mystery, Drama';
  project.story_input.raw_idea = 'A mystery involving two canonical characters.';
  project.story_input.central_conflict = 'Truth versus secrecy';
  project.story_input.planned_ending = 'The truth is revealed.';
  project.story_input.main_characters = 'ကိုသက်နိုင်, မေသူဇာ';
  project.story_input.setting_and_era = '1998 Yangon';
  project.story_input.target_chapters = labels?.targetChapters ?? 2;
  const outlineDraft = buildInitialNovelOutlineDraft(project);
  const outlined = applyNovelOutlineDraftToProject(project, outlineDraft, { approve: false });
  const targetOutline = outlined.story_blueprint!.chapter_outlines.find((chapter) => chapter.chapter_number === (labels?.targetChapterNumber ?? 1)) ?? outlined.story_blueprint!.chapter_outlines[0];
  if (labels?.useCanonicalLabels) {
    targetOutline.characters_involved = outlined.characters.map((character) => character.character_name);
    targetOutline.locations_used = outlined.world.locations.map((location) => location.name);
    targetOutline.location = outlined.world.locations[0]?.name ?? '';
  }
  if (labels?.characters) targetOutline.characters_involved = labels.characters;
  if (labels?.locations) {
    targetOutline.locations_used = labels.locations;
    targetOutline.location = labels.locations[0] ?? '';
  }
  const blueprintDraft = buildStoryBlueprintDraft(outlined);
  for (let index = 0; index < (labels?.extraCharacters ?? 0); index += 1) {
    const extra = structuredClone(blueprintDraft.characters[0]);
    extra.character_id = `CHAR_EXTRA_${index + 1}`;
    extra.name = `Extra Character ${index + 1}`;
    blueprintDraft.characters.push(extra);
  }
  for (let index = 0; index < (labels?.extraLocations ?? 0); index += 1) {
    const extra = structuredClone(blueprintDraft.locations[0]);
    extra.location_id = `LOC_EXTRA_${index + 1}`;
    extra.name = `Extra Location ${index + 1}`;
    blueprintDraft.locations.push(extra);
  }
  blueprintDraft.characters[0].appearance = 'Approved immutable appearance';
  return applyStoryBlueprintDraftToProject(outlined, blueprintDraft, { approve: true });
}

test('estimateTokensForText weights Burmese Unicode script more conservatively than ASCII', () => {
  const asciiTokens = estimateTokensForText('a'.repeat(100));
  const myanmarTokens = estimateTokensForText('က'.repeat(100));
  assert.ok(myanmarTokens > asciiTokens, 'Myanmar script should require more tokens per char than ASCII');
});

test('evaluateChapterBudget triggers automatic chunking when target chapter exceeds single-call budget', () => {
  const settings = normalizeGenerationBudgetSettings({
    target_chapter_length_words: 4000,
    output_token_budget: 6144,
    auto_chunk_long_chapters: true,
  });
  const evalRes = evaluateChapterBudget({
    promptText: 'Chapter outline context',
    provider: 'Gemini',
    settings,
  });
  assert.equal(evalRes.shouldSplitIntoChunks, true);
  assert.ok(evalRes.recommendedChunkCount >= 2);
  assert.ok(evalRes.warnings.length >= 1);
});

test('classifyApiFailureForRecovery respects HTTP 429 Retry-After, retry policy bounds, and non-retryable quota/abort', () => {
  const rateLimitErr = new AiClientError({
    code: 'PROVIDER_RATE_LIMITED',
    statusCode: 429,
    retryable: true,
    retryAfterMs: 4000,
    message: 'Too many requests (429)',
  });

  const stdAttempt0 = classifyApiFailureForRecovery(rateLimitErr, 0, 'standard');
  assert.equal(stdAttempt0.kind, 'rate_limited_retryable');
  assert.equal(stdAttempt0.shouldRetry, true);
  assert.ok(stdAttempt0.retryAfterMs >= 4000 && stdAttempt0.retryAfterMs <= 4500);

  const stdExhausted = classifyApiFailureForRecovery(rateLimitErr, 2, 'standard');
  assert.equal(stdExhausted.shouldRetry, false);

  const noRetry = classifyApiFailureForRecovery(rateLimitErr, 0, 'no_retry');
  assert.equal(noRetry.shouldRetry, false);

  const quotaErr = new AiClientError({
    code: 'INSUFFICIENT_CREDITS',
    statusCode: 402,
    retryable: false,
    message: 'Insufficient quota',
  });
  const quotaDecision = classifyApiFailureForRecovery(quotaErr, 0, 'standard');
  assert.equal(quotaDecision.kind, 'quota_exhausted_halt');
  assert.equal(quotaDecision.shouldRetry, false);
  assert.equal(quotaDecision.preserveLocalState, true);

  const abortErr = new AiClientError({
    code: 'REQUEST_ABORTED',
    statusCode: 499,
    retryable: false,
    message: 'Request aborted by user',
  });
  const abortDecision = classifyApiFailureForRecovery(abortErr, 0, 'standard');
  assert.equal(abortDecision.kind, 'cancelled_user');
  assert.equal(abortDecision.shouldRetry, false);
});

test('ambiguous post-send failures and malformed responses never auto-retry; explicit pre-dispatch failures may retry', async () => {
  const ambiguousErrors = [
    new AiClientError({ code: 'REQUEST_TIMEOUT', statusCode: 504, retryable: true, message: 'post-send timeout' }),
    new AiClientError({ code: 'PROVIDER_UNAVAILABLE', statusCode: 503, httpStatus: 503, retryable: true, message: 'ambiguous 503' }),
    new AiClientError({ code: 'NETWORK_ERROR', statusCode: 503, retryable: true, message: 'socket reset' }),
    new AiClientError({ code: 'INVALID_PROVIDER_RESPONSE', statusCode: 502, retryable: true, message: 'malformed output' }),
  ];

  for (const err of ambiguousErrors) {
    const decision = classifyApiFailureForRecovery(err, 0, 'standard');
    assert.equal(decision.shouldRetry, false, err.code);
  }

  const safePreDispatch = new AiClientError({
    code: 'NETWORK_ERROR',
    statusCode: 503,
    retryable: true,
    message: 'connection rejected before dispatch',
  });
  Object.assign(safePreDispatch, { requestDispatched: false });
  const safeDecision = classifyApiFailureForRecovery(safePreDispatch, 0, 'standard');
  assert.equal(safeDecision.kind, 'transient_retryable');
  assert.equal(safeDecision.shouldRetry, true);
});

test('executeWithRetryPolicy retries bounded transient errors and succeeds without exceeding retry policy', async () => {
  let calls = 0;
  let retryWaits = 0;
  const { result, retryCount } = await executeWithRetryPolicy(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new AiClientError({
          code: 'PROVIDER_RATE_LIMITED',
          statusCode: 429,
          retryable: true,
          retryAfterMs: 10,
          message: 'HTTP 429',
        });
      }
      return 'OK_PROSE';
    },
    {
      retryPolicy: 'standard',
      sleepImpl: async () => undefined,
      onRetryWait: () => {
        retryWaits += 1;
      },
    }
  );
  assert.equal(result, 'OK_PROSE');
  assert.equal(retryCount, 2);
  assert.equal(retryWaits, 2);
});

test('buildSelectiveChapterContext passes only preceding approved chapter summary and ending without full prior prose', () => {
  const proj = createEmptyProject('CTX_1', 'Selective Context');
  proj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Intro',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'P1',
          narrative_objective: 'Obj',
          version_id: 'V1',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'UNIQUE_FULL_PROSE_SHOULD_NOT_BE_DUMPED '.repeat(30),
          opening_state: 'Open',
          ending_state: 'End',
          part_summary: 'Summary 1',
          estimated_length: '500 chars',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 90,
            status: 'evaluated',
            overall_result: 'Pass',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            character_changes: [],
            new_facts: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          approved_at: '2026-11-28T00:00:00.000Z',
          versions: [],
        },
      ],
      chapter_summary: 'Compact Ch1 approved summary',
      chapter_ending: 'Compact Ch1 ending hook',
      approved_version_id: 'V1',
      approved_at: '2026-11-28T00:00:00.000Z',
    },
  ];
  proj.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Intro',
      key_turning_point: 'Turn 1',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'completed',
      approval_status: 'approved',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'Chapter 2',
      objective: 'Conflict',
      key_turning_point: 'Turn 2',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];

  const ctx = buildSelectiveChapterContext(proj, 'CH_002');
  assert.equal(ctx.previousChapterSummary, 'Compact Ch1 approved summary');
  assert.equal(ctx.previousChapterEnding, 'Compact Ch1 ending hook');
  assert.equal(JSON.stringify(ctx).includes('UNIQUE_FULL_PROSE_SHOULD_NOT_BE_DUMPED'), false);
});


test('approved Blueprint characters remain in selective context when dynamic character state is empty', () => {
  const project = createApprovedContextProject();
  project.story_memory.character_states = [];
  const expectedIds = project.story_blueprint!.character_architecture.map((character) => character.character_id);
  const context = buildSelectiveChapterContext(project, project.story_blueprint!.chapter_outlines[0].chapter_id, 16000, { requireApprovedCanon: true });
  assert.ok(expectedIds.length > 0);
  assert.deepEqual(context.relevantCharacters.map((character) => character.character_id), expectedIds.slice(0, 8));
});

test('approved Blueprint identity is retained while latest dynamic state overlays by stable ID', () => {
  const project = createApprovedContextProject();
  const canonical = project.story_blueprint!.character_architecture[0];
  const dynamicState = project.characters.find((character) => character.character_id === canonical.character_id)!;
  dynamicState.current_state.emotional_condition = 'Afraid after discovering the clue';
  dynamicState.current_state.location_name = 'Old theatre archive';
  dynamicState.identity.appearance = 'UNAPPROVED DYNAMIC APPEARANCE OVERRIDE';
  project.story_memory.character_states = [structuredClone(dynamicState)];
  project.story_memory.character_memory = [{
    character_id: canonical.character_id,
    name: canonical.name,
    status: 'alive',
    current_location: 'Stale memory location',
    emotional_state: 'Focused',
    physical_state: 'Healthy',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [],
    last_updated_chapter_id: null,
    last_updated_chapter_number: null,
  }];
  const context = buildSelectiveChapterContext(project, project.story_blueprint!.chapter_outlines[0].chapter_id, 16000, { requireApprovedCanon: true });
  const selected = context.relevantCharacters.find((character) => character.character_id === canonical.character_id);
  assert.ok(selected);
  assert.equal(selected.name, canonical.name);
  assert.equal(selected.appearance, canonical.appearance);
  assert.equal(selected.emotional_state, 'Afraid after discovering the clue');
  assert.equal(selected.current_location, 'Old theatre archive');
});


test('unresolved chapter character and location labels are surfaced and fall back to approved canon context', () => {
  const project = createApprovedContextProject({
    characters: ['Unknown character alias'],
    locations: ['Unmapped story location'],
  });
  const chapterId = project.story_blueprint!.chapter_outlines[0].chapter_id;
  const context = buildSelectiveChapterContext(project, chapterId, 16000, { requireApprovedCanon: true });
  const canonicalCharacterIds = project.story_blueprint!.character_architecture.map((character) => character.character_id);
  const canonicalLocationIds = project.story_blueprint!.world_building.locations.map((location) => location.location_id);
  assert.deepEqual(context.relevantCharacters.map((character) => character.character_id), canonicalCharacterIds.slice(0, 8));
  assert.deepEqual(context.relevantLocations.map((location) => location.location_id), canonicalLocationIds.slice(0, 5));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('Unknown character alias')));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('Unmapped story location')));
});


test('selective context reports character and location truncation instead of silently hiding canonical entries', () => {
  const project = createApprovedContextProject({ characters: ['unmapped cast label'], locations: ['unmapped location label'], extraCharacters: 8, extraLocations: 5 });
  const chapterId = project.story_blueprint!.chapter_outlines[0].chapter_id;
  const context = buildSelectiveChapterContext(project, chapterId, 16000, { requireApprovedCanon: true });
  assert.equal(context.relevantCharacters.length, 8);
  assert.equal(context.relevantLocations.length, 5);
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('characters') && warning.includes('limit is 8')));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('locations') && warning.includes('limit is 5')));
});


test('exact approved character and location names resolve without reference warnings', () => {
  const project = createApprovedContextProject({ useCanonicalLabels: true });
  const chapterId = project.story_blueprint!.chapter_outlines[0].chapter_id;
  const context = buildSelectiveChapterContext(project, chapterId, 16000, { requireApprovedCanon: true });
  assert.deepEqual(context.referenceWarnings, []);
  assert.ok(context.relevantCharacters.length > 0);
});


test('multiple approved character and location labels retain exact canon identity and isolate dynamic state by Character ID', () => {
  const project = createApprovedContextProject({
    characters: ['Extra Character 1', 'Extra Character 2'],
    locations: ['Extra Location 1', 'Extra Location 2'],
    extraCharacters: 2,
    extraLocations: 2,
  });
  const blueprint = project.story_blueprint!;
  const chapterId = blueprint.chapter_outlines[0].chapter_id;
  const canonicalCharacters = blueprint.character_architecture.filter((character) =>
    ['Extra Character 1', 'Extra Character 2'].includes(character.name)
  );
  const canonicalLocations = blueprint.world_building.locations.filter((location) =>
    ['Extra Location 1', 'Extra Location 2'].includes(location.name)
  );

  assert.equal(canonicalCharacters.length, 2, 'Fixture must contain two distinct approved cast members');
  assert.equal(canonicalLocations.length, 2, 'Fixture must contain two distinct approved locations');

  const dynamicStateFor = (characterId: string, characterName: string, marker: string) => {
    const record = structuredClone(project.characters[0]);
    record.character_id = characterId;
    record.character_name = characterName;
    record.identity.appearance = `UNAPPROVED DYNAMIC APPEARANCE ${marker}`;
    record.current_state.emotional_condition = `Emotional state ${marker}`;
    record.current_state.location_name = `Current location ${marker}`;
    return record;
  };
  const [firstCanon, secondCanon] = canonicalCharacters;
  const firstDynamicState = dynamicStateFor(firstCanon.character_id, firstCanon.name, 'FIRST');
  const secondDynamicState = dynamicStateFor(secondCanon.character_id, secondCanon.name, 'SECOND');
  const unapprovedGuest = dynamicStateFor('CHAR_UNAPPROVED_GUEST', 'Unapproved Guest', 'GUEST');
  project.story_memory.character_states = [
    secondDynamicState,
    unapprovedGuest,
    firstDynamicState,
  ];

  const context = buildSelectiveChapterContext(project, chapterId, 16000, { requireApprovedCanon: true });

  assert.deepEqual(
    context.relevantCharacters.map((character) => character.character_id),
    canonicalCharacters.map((character) => character.character_id)
  );
  assert.deepEqual(
    context.relevantCharacters.map((character) => character.name),
    canonicalCharacters.map((character) => character.name)
  );
  assert.deepEqual(
    context.relevantLocations.map((location) => location.location_id),
    canonicalLocations.map((location) => location.location_id)
  );
  assert.deepEqual(
    context.relevantLocations.map((location) => location.name),
    canonicalLocations.map((location) => location.name)
  );
  assert.deepEqual(context.referenceWarnings, []);
  assert.equal(context.relevantCharacters.some((character) => character.character_id === 'CHAR_UNAPPROVED_GUEST'), false);

  const selectedFirst = context.relevantCharacters.find((character) => character.character_id === firstCanon.character_id)!;
  const selectedSecond = context.relevantCharacters.find((character) => character.character_id === secondCanon.character_id)!;
  assert.equal(selectedFirst.appearance, firstCanon.appearance);
  assert.equal(selectedSecond.appearance, secondCanon.appearance);
  assert.equal(selectedFirst.emotional_state, 'Emotional state FIRST');
  assert.equal(selectedFirst.current_location, 'Current location FIRST');
  assert.equal(selectedSecond.emotional_state, 'Emotional state SECOND');
  assert.equal(selectedSecond.current_location, 'Current location SECOND');
});


test('12-chapter Long Novel keeps approved canon and the immediately preceding chapter handoff at the final chapter', () => {
  const project = createApprovedContextProject({
    targetChapters: 12,
    targetChapterNumber: 12,
    characters: ['Extra Character 1', 'Extra Character 2'],
    locations: ['Extra Location 1', 'Extra Location 2'],
    extraCharacters: 2,
    extraLocations: 2,
  });
  const blueprint = project.story_blueprint!;
  assert.equal(blueprint.chapter_outlines.length, 12);
  const targetOutline = blueprint.chapter_outlines[11];
  const previousOutline = blueprint.chapter_outlines[10];
  assert.equal(targetOutline.chapter_number, 12);
  assert.equal(targetOutline.chapter_id, blueprint.chapter_outlines[11].chapter_id);

  project.story_memory.approved_chapter_summaries = [{
    chapter_id: previousOutline.chapter_id,
    chapter_number: previousOutline.chapter_number,
    title: previousOutline.title,
    summary: 'Chapter 11 approved event: the archive key is recovered.',
    chapter_ending: 'Chapter 11 approved ending: the locked archive door opens.',
  }];

  const context = buildSelectiveChapterContext(project, targetOutline.chapter_id, 16000, { requireApprovedCanon: true });

  assert.equal(context.blueprintSummary.blueprint_version, blueprint.approved_version_number);
  assert.equal(context.chapterOutline.chapter_id, targetOutline.chapter_id);
  assert.equal(context.chapterOutline.chapter_number, 12);
  assert.deepEqual(
    context.relevantCharacters.map((character) => character.name),
    ['Extra Character 1', 'Extra Character 2']
  );
  assert.deepEqual(
    context.relevantLocations.map((location) => location.name),
    ['Extra Location 1', 'Extra Location 2']
  );
  assert.equal(context.previousChapterSummary, 'Chapter 11 approved event: the archive key is recovered.');
  assert.equal(context.previousChapterEnding, 'Chapter 11 approved ending: the locked archive door opens.');
  assert.deepEqual(context.referenceWarnings, []);
});
