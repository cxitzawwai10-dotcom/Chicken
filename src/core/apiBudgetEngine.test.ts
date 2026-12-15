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

function createApprovedContextProject(labels?: { characters?: string[]; locations?: string[]; extraCharacters?: number; extraLocations?: number; extraObjects?: number; useCanonicalLabels?: boolean; targetChapters?: number; targetChapterNumber?: number }) {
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
  (outlined.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style = "Cinematic film noir visual style, dramatic low-key lantern lighting, 35mm anamorphic camera aesthetic, and a muted amber-charcoal palette.";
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
  for (let index = 0; index < (labels?.extraObjects ?? 0); index += 1) {
    blueprintDraft.important_objects.push({
      object_id: `OBJ_EXTRA_${index + 1}`,
      name: index === 0 ? 'Old Film Canister' : 'Archive Key',
      description: index === 0 ? 'A brass canister holding the original film reel.' : 'An iron key for the archive room.',
      significance: index === 0 ? 'Contains evidence central to the mystery.' : 'Opens the locked archive room.',
    });
  }
  blueprintDraft.characters[0].appearance = 'Approved immutable appearance';
  const pendingApproval = applyStoryBlueprintDraftToProject(outlined, blueprintDraft, { approve: false });
  (pendingApproval.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style = "Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.";
  return finalizeApprovedOutlineForPage02(
    approveStoryBlueprintTransaction(pendingApproval, 'Approve explicit visual-style fixture')
  );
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
  project.chapters = [{
    chapter_id: previousOutline.chapter_id,
    chapter_number: previousOutline.chapter_number,
    title: previousOutline.title,
    objective: previousOutline.objective,
    status: 'completed',
    approval_status: 'approved',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: 'CHVER_011',
    approved_at: '2026-01-01T00:00:00.000Z',
    chapter_lifecycle_status: 'APPROVED',
    explicitly_approved_by_user: true,
    source_blueprint_version: blueprint.approved_version_number,
    source_blueprint_version_id: blueprint.approved_version_id,
    source_blueprint_hash: blueprint.approved_content_hash,
  } as unknown as (typeof project.chapters)[number]];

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


test('chapter context includes approved facts, objects, locations and prior chronology but excludes current/future or unapproved memory', () => {
  const project = createApprovedContextProject({
    targetChapters: 4,
    targetChapterNumber: 3,
    characters: ['Extra Character 1'],
    locations: ['Extra Location 1', 'Extra Location 2'],
    extraCharacters: 1,
    extraLocations: 1,
    extraObjects: 2,
  });
  const blueprint = project.story_blueprint!;
  const target = blueprint.chapter_outlines.find((chapter) => chapter.chapter_number === 3)!;
  const approvedPreviousIds = ['CH_001', 'CH_002'];
  const approvedFutureId = 'CH_004';
  const approvedPartRecord = (
    chapterId: string,
    partNumber: number,
    approvalStatus: 'approved' | 'pending_user_approval' = 'approved',
    memoryUpdateProposal = {
      new_facts: [],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    }
  ) => ({
    part_id: `${chapterId}_PART_${String(partNumber).padStart(3, '0')}`,
    part_number: partNumber,
    title: `Chapter ${chapterId} Part ${partNumber}`,
    narrative_objective: 'Approved-part context fixture',
    version_id: `VER_${chapterId}_${partNumber}`,
    version_number: 1,
    status: approvalStatus === 'approved' ? 'approved' as const : 'generated' as const,
    approval_status: approvalStatus,
    novel_text: 'Approved part prose for a continuity fixture.',
    opening_state: 'Opening',
    ending_state: `Ending ${chapterId} Part ${partNumber}`,
    part_summary: `Summary ${chapterId} Part ${partNumber}`,
    estimated_length: '100 words',
    continuity_report: { status: 'passed', checked_at: '2026-01-01T00:00:00.000Z', issues: [] },
    quality_report: { score: 90, status: 'evaluated', overall_result: 'GOOD', strengths: [], weaknesses: [], required_corrections: [], optional_improvements: [] },
    memory_update_proposal: memoryUpdateProposal,
    approved_at: approvalStatus === 'approved' ? '2026-01-01T00:00:00.000Z' : null,
    versions: [],
  });
  const approvedChapterRecord = (chapterId: string, chapterNumber: number, parts = [approvedPartRecord(chapterId, 1)]) => ({
    chapter_id: chapterId,
    chapter_number: chapterNumber,
    title: `Approved ${chapterId}`,
    objective: 'Approved chapter fixture',
    status: 'completed' as const,
    approval_status: 'approved' as const,
    parts,
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: `CHVER_${chapterNumber}`,
    approved_at: '2026-01-01T00:00:00.000Z',
    chapter_lifecycle_status: 'APPROVED' as const,
    explicitly_approved_by_user: true,
    source_blueprint_version: blueprint.approved_version_number,
    source_blueprint_version_id: blueprint.approved_version_id,
    source_blueprint_hash: blueprint.approved_content_hash,
  });
  const currentChapterRecord = {
    ...approvedChapterRecord('CH_003', 3, [
      approvedPartRecord('CH_003', 1),
      approvedPartRecord('CH_003', 2),
      approvedPartRecord('CH_003', 3),
    ]),
    approval_status: 'pending_user_approval' as const,
    chapter_lifecycle_status: 'REVIEW_REQUIRED' as const,
    explicitly_approved_by_user: false,
    approved_version_id: null,
  };
  project.chapters = [
    approvedChapterRecord('CH_001', 1, []) as unknown as (typeof project.chapters)[number],
    approvedChapterRecord('CH_002', 2, [approvedPartRecord('CH_002', 1)]) as unknown as (typeof project.chapters)[number],
    currentChapterRecord as unknown as (typeof project.chapters)[number],
    approvedChapterRecord(approvedFutureId, 4) as unknown as (typeof project.chapters)[number],
  ];

  const canonicalCharacters = blueprint.character_architecture;
  const canonicalLocations = blueprint.world_building.locations;
  const canonicalObjects = blueprint.world_building.important_objects;
  const [firstLocation, secondLocation] = canonicalLocations;
  const [firstObject, secondObject] = canonicalObjects;
  const firstCharacter = canonicalCharacters.find((character) => character.name === 'Extra Character 1')!;

  const chapterTwoPart = project.chapters.find((chapter) => chapter.chapter_id === 'CH_002')!.parts[0];
  chapterTwoPart.memory_update_proposal.location_changes = [{
    location_id: firstLocation.location_id,
    name: firstLocation.name,
    atmosphere: 'Part 1 rainstorm was approved before Chapter 3 Part 2.',
    visual_details: 'Prior-approved wet stone floor and footprints.',
  }];
  chapterTwoPart.memory_update_proposal.object_changes = [{
    object_id: firstObject.object_id,
    name: firstObject.name,
    new_owner_id: firstCharacter.character_id,
    new_location_id: firstLocation.location_id,
    note: 'The canister was transferred in an approved earlier part.',
  }];

  project.story_memory.permanent_facts = [
    {
      fact_id: 'FACT_GLOBAL_ARCH',
      fact: 'The Yangon archive was founded in 1920.',
      source_stage: 'STORY_BIBLE_APPROVAL',
      confirmed_at: '2026-01-01T00:00:00.000Z',
      provenance: 'approved_architecture',
    },
    {
      fact_id: 'FACT_GLOBAL_USER',
      fact: 'Ko Thet Naing inherited the family ledger.',
      source_stage: 'USER_INPUT',
      confirmed_at: '2026-01-01T00:00:00.000Z',
      provenance: 'user_defined',
    },
    {
      fact_id: 'FACT_PRIOR',
      fact: 'Chapter 2 revealed the archive key was hidden.',
      source_stage: 'CH_002:CH_002_PART_001',
      confirmed_at: '2026-01-02T00:00:00.000Z',
      provenance: 'approved_part',
    },
    {
      fact_id: 'FACT_CURRENT_PART_1',
      fact: 'Chapter 3 Part 1 established the archive key location.',
      source_stage: 'CH_003:CH_003_PART_001',
      confirmed_at: '2026-01-03T00:00:00.000Z',
      provenance: 'approved_part',
    },
    {
      fact_id: 'FACT_CURRENT',
      fact: 'Chapter 3 Part 2 must not leak into its own prompt.',
      source_stage: 'CH_003:CH_003_PART_002',
      confirmed_at: '2026-01-03T00:00:00.000Z',
      provenance: 'approved_part',
    },
    {
      fact_id: 'FACT_FUTURE',
      fact: 'Chapter 4 future revelation must not leak backward.',
      source_stage: 'CH_004:PART_001',
      confirmed_at: '2026-01-04T00:00:00.000Z',
      provenance: 'approved_part',
    },
    {
      fact_id: 'FACT_UNMAPPED',
      fact: 'Unmapped chapter fact is not trusted for this context.',
      source_stage: 'CH_999:PART_001',
      confirmed_at: '2026-01-05T00:00:00.000Z',
      provenance: 'approved_part',
    },
  ];

  project.story_memory.timeline = [
    {
      event_id: 'EVENT_GLOBAL',
      event_description: 'The archive opened to the public.',
      story_time: '1920',
      location_id: firstLocation.location_id,
      involved_characters: [],
      chapter_id: null,
      part_id: null,
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_PRIOR',
      event_description: 'The key was recovered in Chapter 2.',
      story_time: 'Night 2',
      location_id: firstLocation.location_id,
      involved_characters: [firstCharacter.character_id],
      chapter_id: 'CH_002',
      part_id: 'CH_002_PART_001',
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_UNSUPPORTED_REFERENCES',
      event_description: 'This prior approved event contains stale Blueprint references.',
      story_time: 'Night 2',
      location_id: 'LOC_NOT_IN_APPROVED_BLUEPRINT',
      involved_characters: ['CHAR_NOT_IN_APPROVED_BLUEPRINT'],
      chapter_id: 'CH_002',
      part_id: 'CH_002_PART_001',
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_PROPOSED',
      event_description: 'A proposed event is not yet canon.',
      story_time: 'Night 2',
      location_id: firstLocation.location_id,
      involved_characters: [],
      chapter_id: 'CH_002',
      part_id: null,
      event_status: 'proposed',
    },
    {
      event_id: 'EVENT_CURRENT',
      event_description: 'Current Chapter 3 chapter-level event must not leak.',
      story_time: 'Night 3',
      location_id: firstLocation.location_id,
      involved_characters: [],
      chapter_id: 'CH_003',
      part_id: null,
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_CURRENT_PART_1',
      event_description: 'Chapter 3 Part 1 approved event: the map is found.',
      story_time: 'Night 3',
      location_id: firstLocation.location_id,
      involved_characters: [firstCharacter.character_id],
      chapter_id: 'CH_003',
      part_id: 'CH_003_PART_001',
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_CURRENT_PART_2',
      event_description: 'Chapter 3 Part 2 event must not leak into Part 2.',
      story_time: 'Night 3',
      location_id: secondLocation.location_id,
      involved_characters: [],
      chapter_id: 'CH_003',
      part_id: 'CH_003_PART_002',
      event_status: 'confirmed',
    },
    {
      event_id: 'EVENT_FUTURE',
      event_description: 'Future Chapter 4 revelation.',
      story_time: 'Night 4',
      location_id: secondLocation.location_id,
      involved_characters: [],
      chapter_id: 'CH_004',
      part_id: null,
      event_status: 'confirmed',
    },
  ];

  project.revision_history.push(
    {
      revision_id: 'REV_LEGACY_THREAD_ADVANCE',
      timestamp: '2026-01-04T00:00:00.000Z',
      target_type: 'continuity_memory',
      target_id: 'CH_004',
      version_id: 'MEMSNAP_004',
      action: 'CONTINUITY_MEMORY_COMMITTED',
      reason: 'Legacy plot thread was advanced in Chapter 4.',
    },
    {
      revision_id: 'REV_LEGACY_PART_THREAD_ADVANCE',
      timestamp: '2026-01-04T00:00:00.000Z',
      target_type: 'part',
      target_id: 'CH_004_PART_001',
      version_id: 'VER_CH_004_1',
      action: 'APPROVED_AND_COMMITTED',
      reason: 'Legacy part thread advance from Chapter 4.',
    }
  );
  project.story_memory.active_plot_threads = [
    {
      thread_id: 'THREAD_PRIOR',
      title: 'Prior thread',
      description: 'Introduced in approved Chapter 2.',
      introduced_in: { chapter_id: 'CH_002', part_id: 'CH_002_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-02T00:00:00.000Z',
      last_updated_chapter_id: 'CH_002',
      last_updated_part_id: 'CH_002_PART_001',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_CURRENT',
      title: 'Current thread',
      description: 'Introduced in Chapter 3.',
      introduced_in: { chapter_id: 'CH_003', part_id: 'CH_003_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-03T00:00:00.000Z',
      last_updated_chapter_id: 'CH_003',
      last_updated_part_id: 'CH_003_PART_001',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_CURRENT_TARGET_PART',
      title: 'Target part thread',
      description: 'Introduced and advanced in the target Chapter 3 Part 2.',
      introduced_in: { chapter_id: 'CH_003', part_id: 'CH_003_PART_002' },
      status: 'active',
      last_updated_at: '2026-01-03T00:00:00.000Z',
      last_updated_chapter_id: 'CH_003',
      last_updated_part_id: 'CH_003_PART_002',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_CURRENT_FUTURE_PART',
      title: 'Later part thread',
      description: 'Introduced after the target Chapter 3 Part 2.',
      introduced_in: { chapter_id: 'CH_003', part_id: 'CH_003_PART_003' },
      status: 'active',
      last_updated_at: '2026-01-03T00:00:00.000Z',
      last_updated_chapter_id: 'CH_003',
      last_updated_part_id: 'CH_003_PART_003',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_FUTURE',
      title: 'Future thread',
      description: 'Introduced in Chapter 4.',
      introduced_in: { chapter_id: 'CH_004', part_id: 'CH_004_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-04T00:00:00.000Z',
      last_updated_chapter_id: 'CH_004',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_PRIOR_ADVANCED_FUTURE',
      title: 'Prior thread advanced later',
      description: 'The description contains Chapter 4 progression that must not leak backward.',
      introduced_in: { chapter_id: 'CH_002', part_id: 'CH_002_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-04T00:00:00.000Z',
      last_updated_chapter_id: 'CH_004',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_LEGACY_PRIOR_ADVANCED_FUTURE',
      title: 'Legacy prior thread advanced later',
      description: 'Legacy thread update origin must resolve from approved revision history.',
      introduced_in: { chapter_id: 'CH_002', part_id: 'CH_002_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-04T00:00:00.000Z',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
    {
      thread_id: 'THREAD_LEGACY_UNKNOWN_UPDATE',
      title: 'Legacy thread with unknown update source',
      description: 'Cannot be safely included without knowing its last update chapter.',
      introduced_in: { chapter_id: 'CH_002', part_id: 'CH_002_PART_001' },
      status: 'active',
      last_updated_at: '2026-01-05T00:00:00.000Z',
      planned_resolution: 'Later.',
      resolution_reference: null,
    },
  ];

  project.story_memory.timeline_memory = [
    {
      timeline_id: 'TM_PRIOR',
      chapter_id: 'CH_002',
      chapter_number: 2,
      day_time_marker: 'Night 2',
      elapsed_duration: 'One day later',
      event_summary: 'The archive key was recovered.',
      recorded_at: '2026-01-02T00:00:00.000Z',
    },
    {
      timeline_id: 'TM_CURRENT',
      chapter_id: 'CH_003',
      chapter_number: 3,
      day_time_marker: 'Night 3',
      elapsed_duration: 'Current chapter',
      event_summary: 'Current chapter memory must not leak.',
      recorded_at: '2026-01-03T00:00:00.000Z',
    },
    {
      timeline_id: 'TM_FUTURE',
      chapter_id: 'CH_004',
      chapter_number: 4,
      day_time_marker: 'Night 4',
      elapsed_duration: 'Future chapter',
      event_summary: 'Future chapter memory must not leak.',
      recorded_at: '2026-01-04T00:00:00.000Z',
    },
  ];

  project.story_memory.location_memory = [
    {
      location_id: firstLocation.location_id,
      name: firstLocation.name,
      current_condition: 'Prior-approved rainwater covers the archive floor.',
      discovered_clues: ['A wet footprint leads to the vault.'],
      last_visited_chapter_id: 'CH_002',
    },
    {
      location_id: secondLocation.location_id,
      name: secondLocation.name,
      current_condition: 'FUTURE STATE: the archive is burning.',
      discovered_clues: ['FUTURE CLUE'],
      last_visited_chapter_id: 'CH_004',
    },
  ];

  project.story_memory.object_memory = [
    {
      object_id: firstObject.object_id,
      name: firstObject.name,
      current_owner: firstCharacter.character_id,
      current_location: firstLocation.location_id,
      status: 'transferred',
      last_updated_chapter_id: 'CH_002',
    },
    {
      object_id: secondObject.object_id,
      name: secondObject.name,
      current_owner: firstCharacter.character_id,
      current_location: secondLocation.location_id,
      status: 'destroyed',
      last_updated_chapter_id: 'CH_004',
    },
  ];

  const futureCharacterState = structuredClone(project.characters.find((character) => character.character_id === firstCharacter.character_id)!);
  const stateAfterTargetPriorPart = structuredClone(futureCharacterState.current_state);
  const relatedCharacter = canonicalCharacters.find(
    (character) => character.character_id !== firstCharacter.character_id
  )!;
  stateAfterTargetPriorPart.emotional_condition = 'Calm after approved Part 1';
  stateAfterTargetPriorPart.location_name = 'Approved Part 1 location';
  stateAfterTargetPriorPart.clothing = 'Approved Part 1 dark-blue coat';
  stateAfterTargetPriorPart.relationships = [{
    target_character_id: relatedCharacter.character_id,
    target_character_name: relatedCharacter.name,
    relation_type: 'Trusted ally',
    dynamic_notes: 'Relationship confirmed in approved Part 1.',
  }];
  stateAfterTargetPriorPart.knowledge = ['Part 1 revealed the archive symbol.'];
  stateAfterTargetPriorPart.possessions = ['Archive key from Part 1'];
  const stateAfterTargetPart = structuredClone(stateAfterTargetPriorPart);
  stateAfterTargetPart.emotional_condition = 'FUTURE STATE AFTER TARGET PART';
  const stateInFutureChapter = structuredClone(stateAfterTargetPart);
  stateInFutureChapter.location_name = 'FUTURE LOCATION';
  stateInFutureChapter.emotional_condition = 'FUTURE EMOTIONAL STATE';
  futureCharacterState.current_state = stateInFutureChapter;
  futureCharacterState.state_history = [
    {
      snapshot_id: 'SNAP_CH3_PART2',
      chapter_id: 'CH_003',
      part_id: 'CH_003_PART_002',
      recorded_at: '2026-01-03T00:00:00.000Z',
      reason: 'Before approved Part 2 memory commit',
      state: stateAfterTargetPriorPart,
    },
    {
      snapshot_id: 'SNAP_CH3_PART3',
      chapter_id: 'CH_003',
      part_id: 'CH_003_PART_003',
      recorded_at: '2026-01-03T00:01:00.000Z',
      reason: 'Before approved Part 3 memory commit',
      state: stateAfterTargetPart,
    },
    {
      snapshot_id: 'SNAP_CH4_PART1',
      chapter_id: 'CH_004',
      part_id: 'CH_004_PART_001',
      recorded_at: '2026-01-04T00:00:00.000Z',
      reason: 'Before future chapter memory commit',
      state: stateInFutureChapter,
    },
  ];
  project.story_memory.character_states = [futureCharacterState];
  project.story_memory.character_memory = [{
    character_id: firstCharacter.character_id,
    name: firstCharacter.name,
    status: 'deceased',
    current_location: 'FUTURE LOCATION',
    emotional_state: 'FUTURE EMOTIONAL STATE',
    physical_state: 'FUTURE PHYSICAL STATE',
    known_secrets_facts: ['FUTURE SECRET'],
    possessions: ['FUTURE POSSESSION'],
    relationships_state: [],
    last_updated_chapter_id: 'CH_004',
    last_updated_chapter_number: 4,
  }];

  const context = buildSelectiveChapterContext(project, target.chapter_id, 16000, {
    requireApprovedCanon: true,
    targetPartNumber: 2,
  });
  const firstPartContext = buildSelectiveChapterContext(project, target.chapter_id, 16000, {
    requireApprovedCanon: true,
    targetPartNumber: 1,
  });
  const firstPartCharacter = firstPartContext.relevantCharacters.find(
    (character) => character.character_id === firstCharacter.character_id
  )!;
  assert.equal(firstPartCharacter.current_location, '');
  assert.equal(firstPartCharacter.emotional_state, '');
  assert.ok(
    firstPartContext.referenceWarnings.some((warning) =>
      warning.includes('no verified snapshot at the target Chapter 3 Part 1 boundary')
    )
  );
  assert.equal(
    firstPartContext.priorApprovedParts[firstPartContext.priorApprovedParts.length - 1]?.ending_state,
    'Ending CH_002 Part 1'
  );

  assert.deepEqual(
    context.confirmedFacts.map((fact) => fact.fact_id),
    ['FACT_GLOBAL_ARCH', 'FACT_GLOBAL_USER', 'FACT_PRIOR', 'FACT_CURRENT_PART_1']
  );
  assert.deepEqual(
    context.confirmedTimelineEvents.map((event) => event.event_id),
    ['EVENT_GLOBAL', 'EVENT_PRIOR', 'EVENT_UNSUPPORTED_REFERENCES', 'EVENT_CURRENT_PART_1']
  );
  const unsupportedTimelineEvent = context.confirmedTimelineEvents.find(
    (event) => event.event_id === 'EVENT_UNSUPPORTED_REFERENCES'
  );
  assert.ok(unsupportedTimelineEvent);
  assert.equal(unsupportedTimelineEvent.location_id, null);
  assert.deepEqual(unsupportedTimelineEvent.involved_characters, []);
  assert.ok(context.referenceWarnings.some((warning) =>
    warning.includes('EVENT_UNSUPPORTED_REFERENCES') && warning.includes('Character ID')
  ));
  assert.ok(context.referenceWarnings.some((warning) =>
    warning.includes('EVENT_UNSUPPORTED_REFERENCES') && warning.includes('Location ID')
  ));
  assert.deepEqual(
    context.priorTimelineMemory.map((entry) => entry.timeline_id),
    ['TM_PRIOR']
  );
  assert.deepEqual(
    context.activePlotThreads.map((thread) => thread.thread_id),
    ['THREAD_PRIOR', 'THREAD_CURRENT']
  );
  assert.deepEqual(
    context.priorApprovedParts.map((part) => part.part_id),
    ['CH_002_PART_001', 'CH_003_PART_001']
  );
  assert.equal(
    context.priorApprovedParts[0].location_changes[0].visual_details,
    'Prior-approved wet stone floor and footprints.'
  );
  assert.equal(
    context.priorApprovedParts[0].object_changes[0].note,
    'The canister was transferred in an approved earlier part.'
  );
  assert.equal(
    context.relevantLocations.find((location) => location.location_id === firstLocation.location_id)?.current_condition,
    'Prior-approved rainwater covers the archive floor.'
  );
  assert.deepEqual(
    context.relevantLocations.find((location) => location.location_id === firstLocation.location_id)?.discovered_clues,
    ['A wet footprint leads to the vault.']
  );
  const futureLocation = context.relevantLocations.find((location) => location.location_id === secondLocation.location_id)!;
  assert.equal(futureLocation.current_condition, secondLocation.atmosphere || secondLocation.visual_details);
  assert.deepEqual(futureLocation.discovered_clues, []);
  const priorObject = context.relevantObjects.find((object) => object.object_id === firstObject.object_id)!;
  assert.equal(priorObject.current_owner_id, firstCharacter.character_id);
  assert.equal(priorObject.current_owner_name, firstCharacter.name);
  assert.equal(priorObject.current_location_id, firstLocation.location_id);
  assert.equal(priorObject.status, 'transferred');
  const futureObject = context.relevantObjects.find((object) => object.object_id === secondObject.object_id)!;
  assert.equal(futureObject.current_owner_id, secondObject.current_owner_id);
  assert.equal(futureObject.current_location_id, secondObject.current_location_id);
  assert.equal(futureObject.status, 'intact');
  const selectedCharacter = context.relevantCharacters.find((character) => character.character_id === firstCharacter.character_id)!;
  assert.equal(selectedCharacter.status, firstCharacter.status ?? 'alive');
  assert.equal(selectedCharacter.current_location, 'Approved Part 1 location');
  assert.equal(selectedCharacter.emotional_state, 'Calm after approved Part 1');
  assert.equal(selectedCharacter.clothing, 'Approved Part 1 dark-blue coat');
  assert.deepEqual(selectedCharacter.relationships, [{
    target_character_id: relatedCharacter.character_id,
    target_character_name: relatedCharacter.name,
    relation_type: 'Trusted ally',
    dynamic_notes: 'Relationship confirmed in approved Part 1.',
  }]);
  assert.deepEqual(selectedCharacter.known_secrets_facts, ['Part 1 revealed the archive symbol.']);
  assert.deepEqual(selectedCharacter.possessions, ['Archive key from Part 1']);
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('FACT_UNMAPPED')));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('location state')));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('object state')));
});


test('character memory rejects unapproved or missing source chapter IDs even when the chapter number looks prior', () => {
  const project = createApprovedContextProject({
    targetChapters: 3,
    targetChapterNumber: 3,
    useCanonicalLabels: true,
  });
  const blueprint = project.story_blueprint!;
  const targetOutline = blueprint.chapter_outlines[2];
  project.chapters = blueprint.chapter_outlines.slice(0, 2).map((outline) => ({
    chapter_id: outline.chapter_id,
    chapter_number: outline.chapter_number,
    title: outline.title,
    objective: outline.objective,
    status: 'completed',
    approval_status: 'approved',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: `CHVER_${outline.chapter_number}`,
    approved_at: '2026-01-01T00:00:00.000Z',
    chapter_lifecycle_status: 'APPROVED',
    explicitly_approved_by_user: true,
    source_blueprint_version: blueprint.approved_version_number,
    source_blueprint_version_id: blueprint.approved_version_id,
    source_blueprint_hash: blueprint.approved_content_hash,
  } as unknown as (typeof project.chapters)[number]));
  const [unapprovedIdCharacter, missingIdCharacter] = blueprint.character_architecture;
  assert.ok(unapprovedIdCharacter);
  assert.ok(missingIdCharacter);
  const unapprovedDynamicState = structuredClone(
    project.characters.find((character) => character.character_id === unapprovedIdCharacter.character_id)!
  );
  unapprovedDynamicState.current_state.location_name = 'UNAPPROVED DYNAMIC FUTURE LOCATION';
  project.story_memory.character_states = [unapprovedDynamicState];
  project.story_memory.character_memory = [
    {
      character_id: unapprovedIdCharacter.character_id,
      name: unapprovedIdCharacter.name,
      status: 'deceased',
      current_location: 'UNAPPROVED FUTURE LOCATION',
      emotional_state: 'UNAPPROVED FUTURE EMOTION',
      physical_state: 'UNAPPROVED FUTURE CONDITION',
      known_secrets_facts: ['UNAPPROVED FUTURE SECRET'],
      possessions: ['UNAPPROVED FUTURE POSSESSION'],
      relationships_state: [],
      last_updated_chapter_id: 'CH_UNAPPROVED_004',
      last_updated_chapter_number: 1,
    },
    {
      character_id: missingIdCharacter.character_id,
      name: missingIdCharacter.name,
      status: 'deceased',
      current_location: 'UNMAPPED NUMBER-ONLY LOCATION',
      emotional_state: 'UNMAPPED NUMBER-ONLY EMOTION',
      physical_state: 'UNMAPPED NUMBER-ONLY CONDITION',
      known_secrets_facts: ['UNMAPPED NUMBER-ONLY SECRET'],
      possessions: ['UNMAPPED NUMBER-ONLY POSSESSION'],
      relationships_state: [],
      last_updated_chapter_id: null,
      last_updated_chapter_number: 1,
    },
  ];

  const context = buildSelectiveChapterContext(project, targetOutline.chapter_id, 16000, {
    requireApprovedCanon: true,
  });
  const unapprovedIdState = context.relevantCharacters.find(
    (character) => character.character_id === unapprovedIdCharacter.character_id
  );
  const missingIdState = context.relevantCharacters.find(
    (character) => character.character_id === missingIdCharacter.character_id
  );

  assert.ok(unapprovedIdState);
  assert.ok(missingIdState);
  assert.equal(unapprovedIdState.status, unapprovedIdCharacter.status ?? 'alive');
  assert.equal(unapprovedIdState.current_location, '');
  assert.equal(unapprovedIdState.emotional_state, '');
  assert.equal(unapprovedIdState.physical_state, '');
  assert.deepEqual(unapprovedIdState.known_secrets_facts, []);
  assert.deepEqual(unapprovedIdState.possessions, []);
  assert.equal(missingIdState.status, missingIdCharacter.status ?? 'alive');
  assert.equal(missingIdState.current_location, '');
  assert.equal(missingIdState.emotional_state, '');
  assert.equal(missingIdState.physical_state, '');
  assert.deepEqual(missingIdState.known_secrets_facts, []);
  assert.deepEqual(missingIdState.possessions, []);
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('unapproved, or conflicting chapter provenance')));
  assert.ok(context.referenceWarnings.some((warning) => warning.includes('missing, unapproved, or conflicting chapter provenance')));
});


test('approved Blueprint subplots remain canonical when mutable plot memory carries a future update', () => {
  const project = createApprovedContextProject({ useCanonicalLabels: true });
  const blueprint = project.story_blueprint!;
  const approvedSubplot = blueprint.plot_architecture.subplots[0];
  assert.ok(approvedSubplot, 'Fixture must contain an approved Blueprint subplot');

  const mutableThread = project.story_memory.active_plot_threads.find(
    (thread) => thread.thread_id === approvedSubplot.subplot_id
  );
  assert.ok(mutableThread, 'Fixture must retain the subplot in mutable story memory');
  mutableThread.title = 'UNAPPROVED FUTURE THREAD TITLE';
  mutableThread.description = 'UNAPPROVED FUTURE THREAD DETAILS';
  mutableThread.last_updated_at = '2026-01-04T00:00:00.000Z';
  mutableThread.last_updated_chapter_id = 'CH_004';
  mutableThread.last_updated_part_id = null;

  const targetChapter = blueprint.chapter_outlines[0];
  const context = buildSelectiveChapterContext(project, targetChapter.chapter_id, 16000, {
    requireApprovedCanon: true,
  });
  const selectedThread = context.activePlotThreads.find(
    (thread) => thread.thread_id === approvedSubplot.subplot_id
  );

  assert.deepEqual(context.referenceWarnings, []);
  assert.ok(selectedThread);
  assert.equal(selectedThread.title, approvedSubplot.title);
  assert.equal(selectedThread.description, approvedSubplot.description.slice(0, 260));
  assert.equal(selectedThread.title.includes('UNAPPROVED'), false);
  assert.equal(selectedThread.description.includes('UNAPPROVED'), false);
});
