import test from 'node:test';
import assert from 'node:assert/strict';
import { FREEMODEL_E2E_SMOKE_TARGET_CHAPTERS, applyFreeModelE2ESmokeBounds, assertCanonicalProcess02Completed, buildChapterContinuityFailureSummary, buildGenerateIdeaHint, buildMarkdownReport, buildRawStoryInput, buildStoryInputFromIdea, extractChapterContinuityFindings, FREEMODEL_E2E_MODES, FREEMODEL_E2E_STAGE_TIMEOUT_MS, E2ERequestBudgetGuard, MAX_CONSECUTIVE_IDENTICAL_FAILURES, DEFAULT_MAX_E2E_LLM_CALLS, DEFAULT_MAX_E2E_STAGE_CALLS, createBudgetedFetch, resolveE2ERequestBudgetLimits, parseSmokeJson, redactFreeModelSecret, sanitizeFreeModelDiagnosticText, buildFreeModelRequestDiagnostic, buildFreeModelRequestAttemptKey, buildFreeModelRunSummary, formatFreeModelRequestLogLine, formatFreeModelHistoryMarkdownRow, resolveFreeModelE2EMode, runCanonicalProcess02ForE2E, runGenerateIdeaStageForMode, runNovelChapterApprovalForMode, seedFreeModelCustomProvider, stripThinkTags } from './freemodel-e2e-pipeline';
import type { StoryIdeaItem, StoryInputForm } from '../src/core/types';
import { getCachedVaultKeysForUser } from '../src/core/ai/activeSelectionStore';
import { assertStoryInputQualityGate, buildStoryInputProfilePromptContext, normalizeStoryIdeaDecisionTiming, resolveApprovedTargetChapterCount } from '../src/core/ai/studioAiClient';
import { resolveScreenplaySceneContext } from '../src/core/canonContext';
import { PROCESS_02_STAGES, runCinematicProductionPipeline, runNovelCreationPipeline } from '../src/core/autoPipeline';
import type { AutomatedPipelineOptions } from '../src/core/autoPipeline';
import type { NovelProject } from '../src/core/types';
import { applyStoryBlueprintDraftToProject, buildStoryBlueprintDraft } from '../src/core/storyBlueprintDraft';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from '../src/core/novelOutlineEngine';
import { createProductionSampleStudioProject } from '../src/core/testHelpers';

const RUNNER_OWNER_UID = 'freemodel-e2e-runner';

const SAMPLE_IDEA: StoryIdeaItem = {
  idea_id: 'IDEA_TEST_001',
  title: 'The Last Monsoon Letter',
  genre: 'Romance / Drama',
  main_theme: 'Memory and reconciliation',
  core_premise: 'Two former friends reconnect through an undelivered letter.',
  main_character_concept: 'A book conservator and a sound archivist with unresolved goals.',
  central_conflict: 'The letter reveals a truth that could divide their families.',
  unique_hook: 'The letter is hidden inside a restored recording sleeve.',
  short_synopsis: 'They discover the letter, investigate its origin, and choose reconciliation.',
  cinematic_appeal: 'Rain-soaked archive rooms and intimate analog sound recordings.',
  setting_and_era: 'Contemporary Yangon during monsoon season.',
  planned_ending: 'They reconcile and preserve the family archive together.',
  is_favorite: false,
  approval_status: 'generated',
  source_tag: 'USER INPUT',
  created_at: '2026-12-14T00:00:00.000Z',
  updated_at: '2026-12-14T00:00:00.000Z',
};

test('Direct Video and Novel E2E entry modes execute canonical Process 02 Stages 7–16', async () => {
  const targetModes = [
    'generate_ideas_direct_video',
    'story_input_direct_video',
    'story_input_novel',
  ] as const;
  const expectedStageIds = PROCESS_02_STAGES.map((stage) => stage.stage_id);
  assert.deepEqual(resolveE2ERequestBudgetLimits({}), {
    maxTotalCalls: 45, maxStageCalls: 15, maxConsecutiveIdenticalFailures: 3,
  });
  assert.deepEqual(PROCESS_02_STAGES.map((stage) => stage.stage_number), [7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

  for (const mode of targetModes) {
    const selected = resolveFreeModelE2EMode(mode);
    const approvalCalls: string[] = [];
    const chapterResult = await runNovelChapterApprovalForMode(
      selected.productionMode,
      async () => { approvalCalls.push('generate'); return { chapterId: 'CH_001' }; },
      (draft) => { approvalCalls.push('approve'); return { ...draft, approved: true }; }
    );
    if (selected.productionMode === 'novel') {
      assert.deepEqual(approvalCalls, ['generate', 'approve'], `${mode} must preserve explicit Chapter approval`);
      assert.deepEqual(chapterResult, { chapterId: 'CH_001', approved: true });
    } else {
      assert.deepEqual(approvalCalls, [], `${mode} must use Approved Blueprint without Chapter approval`);
      assert.equal(chapterResult, null);
    }

    const project = createProductionSampleStudioProject(`E2E_CANONICAL_P2_${mode}`);
    const invokedStages: string[] = [];
    const generatorStubs = {
      convertChapterToScenes: async () => [],
      generateShotsForScene: async () => [],
    };
    const runner = async (initialProject: NovelProject, options: AutomatedPipelineOptions) => {
      assert.equal(options.chapterId, 'CH_001');
      assert.equal(options.stepDelayMs, 0);
      assert.equal(typeof options.aiGenerators?.convertChapterToScenes, 'function');
      assert.equal(typeof options.aiGenerators?.generateShotsForScene, 'function');
      for (const stage of PROCESS_02_STAGES) {
        invokedStages.push(stage.stage_id);
        options.onStageExecute?.(stage.stage_id);
      }
      const architecture = initialProject.process_architecture;
      if (!architecture?.process_02_run) throw new Error('Fixture must include canonical Process 02 state.');
      const existingProcess02Run = architecture.process_02_run;
      const completedProject = structuredClone(initialProject);
      completedProject.process_architecture = {
        ...architecture,
        process_02_run: {
          ...existingProcess02Run,
          status: 'COMPLETED',
          stages: existingProcess02Run.stages.map((stage) => ({ ...stage, status: 'completed' })),
        },
      };
      return { project: completedProject, completed: true, paused: false, cancelled: false, checkpoint: null };
    };
    const result = await runCanonicalProcess02ForE2E(project, 'CH_001', generatorStubs, runner as typeof runCinematicProductionPipeline);
    assertCanonicalProcess02Completed(result);
    assert.deepEqual(invokedStages, expectedStageIds, `${mode} must run every canonical Process 02 stage in order`);
  }
});

test('Direct Video Stage 8 scenes are visible to the Stage 9 shot generator and remain Chapter-owned', async () => {
  const project = createDirectVideoBlueprintProject();
  const chapter = project.chapters[0];
  chapter.approval_status = 'pending_user_approval';
  chapter.chapter_lifecycle_status = 'DRAFT';
  chapter.explicitly_approved_by_user = false;

  const scene = {
    scene_id: 'SCENE_DIRECT_VIDEO_HANDOFF_001',
    scene_number: 1,
    source_chapter_id: chapter.chapter_id,
    source_part_id: null,
    scene_title: 'The Missing Film Reel',
    location: 'Archive Room',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'DAY' as const,
    characters: project.characters.slice(0, 1).map((character) => character.character_name),
    action: 'The archivist discovers the missing reel.',
    dialogue: [],
    emotional_tone: 'Uneasy determination',
    scene_description: 'A carefully ordered archive room with one empty reel case.',
    approval_status: 'generated' as const,
    created_at: '2026-12-15T00:00:00.000Z',
    updated_at: '2026-12-15T00:00:00.000Z',
  };
  const shot = {
    shot_id: 'SHOT_DIRECT_VIDEO_HANDOFF_001',
    scene_id: scene.scene_id,
    shot_number: 1,
    shot_duration: '5 seconds',
    shot_type: 'Medium',
    camera_angle: 'Eye-level',
    camera_movement: 'Slow push-in',
    lens: '35mm',
    composition: 'Archivist beside the empty reel case',
    character_position: 'Frame left',
    character_action: 'The archivist opens the empty case.',
    facial_expression: 'Focused concern',
    environment: 'Archive room',
    lighting: 'Soft window light',
    color_palette: 'Muted warm neutrals',
    first_frame_prompt: 'The archivist stands beside the closed reel case.',
    last_frame_prompt: 'The empty reel case is open in the archivist’s hands.',
    motion_prompt: 'The archivist slowly opens the case and looks inside.',
    dialogue: '',
    voice_direction: '',
    sound_effects: 'Soft case latch',
    ambient_sound: 'Quiet archive room tone',
    background_music: 'Restrained low strings',
    negative_prompt: 'No extra characters or duplicate reel cases.',
    continuity_notes: 'The same reel case remains in the archivist’s hands.',
    updated_at: '2026-12-15T00:00:00.000Z',
  };
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';
  let observedStage8Scene = false;

  const result = await runCinematicProductionPipeline(project, {
    chapterId: chapter.chapter_id,
    stepDelayMs: 0,
    controlSignal: { getRequestedAction: () => requestedAction },
    onStageExecute: (stageId) => {
      if (stageId === 'generating_first_frame_prompts') requestedAction = 'pause';
    },
    aiGenerators: {
      convertChapterToScenes: async (_chapterProject, chapterId) => {
        assert.equal(chapterId, chapter.chapter_id);
        return [{ ...scene, source_chapter_id: chapterId }];
      },
      generateShotsForScene: async (chapterProject, receivedScene) => {
        observedStage8Scene = chapterProject.scenes.some(
          (candidate) =>
            candidate.scene_id === receivedScene.scene_id &&
            candidate.source_chapter_id === chapter.chapter_id
        );
        return [shot];
      },
    },
  });

  assert.equal(observedStage8Scene, true, 'Stage 9 must receive the committed Stage 8 Scene array');
  assert.equal(result.paused, true, 'The test pauses at Stage 10 after Stage 9 completes');
  assert.equal(result.project.scenes.some((candidate) => candidate.scene_id === scene.scene_id), true);
  assert.equal(result.project.shots.some((candidate) => candidate.scene_id === scene.scene_id), true);
  assert.equal(
    result.project.process_architecture?.process_02_run?.stages.find(
      (stage) => stage.stage_id === 'breaking_down_shots'
    )?.status,
    'completed'
  );
});

test('Process 02 E2E preserves failed project snapshot and exact stage diagnostics before assertion', async () => {
  const project = createProductionSampleStudioProject('E2E_PROCESS02_FAILURE_SNAPSHOT');
  const failedProject = structuredClone(project);
  const scene = {
    scene_id: 'SCENE_FAILURE_SNAPSHOT_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Failure snapshot scene',
    location: 'Archive Room',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'DAY' as const,
    characters: [],
    action: 'A test scene remains available for diagnostics.',
    dialogue: [],
    emotional_tone: 'Tense',
    scene_description: 'Diagnostic fixture scene.',
    approval_status: 'generated' as const,
    created_at: '2026-12-15T00:00:00.000Z',
    updated_at: '2026-12-15T00:00:00.000Z',
  };
  const shot = {
    shot_id: 'SHOT_FAILURE_SNAPSHOT_001',
    scene_id: scene.scene_id,
    shot_number: 1,
    shot_duration: '5 seconds',
    shot_type: 'Wide',
    camera_angle: 'Eye-level',
    camera_movement: 'Static',
    lens: '35mm',
    composition: 'Diagnostic fixture',
    character_position: 'Center frame',
    character_action: 'No action',
    facial_expression: 'Neutral',
    environment: 'Archive Room',
    lighting: 'Soft',
    color_palette: 'Neutral',
    first_frame_prompt: 'First frame',
    last_frame_prompt: 'Last frame',
    motion_prompt: 'Motion',
    dialogue: '',
    voice_direction: '',
    sound_effects: '',
    ambient_sound: '',
    background_music: '',
    negative_prompt: '',
    continuity_notes: '',
    updated_at: '2026-12-15T00:00:00.000Z',
  };
  failedProject.scenes.push(scene);
  failedProject.shots.push(shot);
  const architecture = failedProject.process_architecture;
  if (!architecture?.process_02_run) throw new Error('Fixture must include canonical Process 02 state.');
  const processRun = architecture.process_02_run;
  const exactStageDetail = 'Stage 9 local canon context rejected Scene SCENE_FAILURE_SNAPSHOT_001.';
  const exactRunError = 'Process 02 stopped in breaking_down_shots after a local ownership check.';
  const exactBlockedReason = 'Canonical Scene-to-Shot ownership could not be established.';
  failedProject.process_architecture = {
    ...architecture,
    process_02_run: {
      ...processRun,
      status: 'ERROR',
      error_message: exactRunError,
      stages: processRun.stages.map((stage) =>
        stage.stage_id === 'breaking_down_shots'
          ? { ...stage, status: 'failed', detail: exactStageDetail }
          : stage
      ),
    },
  };

  const result = await runCanonicalProcess02ForE2E(
    project,
    'CH_001',
    {},
    async (_initialProject, options) => {
      options?.onStageExecute?.('breaking_down_shots');
      return {
        project: failedProject,
        completed: false,
        paused: false,
        cancelled: false,
        checkpoint: null,
        blockedReason: exactBlockedReason,
      };
    }
  );

  assert.equal(result.project.scenes.some((candidate) => candidate.scene_id === scene.scene_id), true);
  assert.equal(result.project.shots.some((candidate) => candidate.shot_id === shot.shot_id), true);
  assert.throws(
    () => assertCanonicalProcess02Completed(result),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes(exactRunError) &&
      error.message.includes(exactStageDetail) &&
      error.message.includes(exactBlockedReason)
  );
  const report = buildMarkdownReport({
    model: 'claude-haiku-5.5',
    mode: 'generate_ideas_direct_video',
    genre: 'Drama',
    ideaPrompt: '',
    error: [
      result.project.process_architecture?.process_02_run?.error_message,
      exactStageDetail,
      result.blockedReason,
    ].join('\\n'),
  });
  assert.match(report, /local ownership check/);
  assert.match(report, /Canonical Scene-to-Shot ownership/);
});

test('Novel Mode still requires explicit Chapter approval before Process 02', async () => {
  const project = createProductionSampleStudioProject('E2E_NOVEL_APPROVAL_BOUNDARY');
  const chapter = project.chapters[0];
  chapter.approval_status = 'pending_user_approval';
  chapter.chapter_lifecycle_status = 'DRAFT';
  chapter.explicitly_approved_by_user = false;

  assert.throws(
    () => resolveScreenplaySceneContext(project, chapter.chapter_id),
    /Only explicitly approved chapters can be converted to screenplay scenes\./
  );

  const calls: string[] = [];
  const approved = await runNovelChapterApprovalForMode(
    'novel',
    async () => {
      calls.push('generate');
      return { chapterId: chapter.chapter_id };
    },
    (draft) => {
      calls.push('approve');
      return { ...draft, approved: true };
    }
  );
  assert.deepEqual(calls, ['generate', 'approve']);
  assert.deepEqual(approved, { chapterId: chapter.chapter_id, approved: true });
});

test('canonical Process 02 completion gate blocks missing or non-completed Stages 7–16', () => {
  const project = createProductionSampleStudioProject('E2E_CANONICAL_P2_INCOMPLETE');
  const architecture = project.process_architecture;
  if (!architecture?.process_02_run) throw new Error('Fixture must include canonical Process 02 state.');
  const existingProcess02Run = architecture.process_02_run;
  const incompleteProject = structuredClone(project);
  incompleteProject.process_architecture = {
    ...architecture,
    process_02_run: {
      ...existingProcess02Run,
      status: 'ERROR',
      stages: existingProcess02Run.stages.map((stage) =>
        stage.stage_id === 'final_output_ready' ? { ...stage, status: 'pending' } : { ...stage, status: 'completed' }),
    },
  };
  assert.throws(() => assertCanonicalProcess02Completed({ project: incompleteProject, completed: false }), /Canonical Process 02 did not complete Stages 7–16/);
});
test('FreeModel E2E exposes every active Chicken story-creation and production mode combination', () => {
  assert.deepEqual(FREEMODEL_E2E_MODES, [
    'generate_ideas_novel',
    'generate_ideas_direct_video',
    'ai_novel_creation_novel',
    'ai_novel_creation_direct_video',
    'story_input_novel',
    'story_input_direct_video',
  ]);
  assert.deepEqual(resolveFreeModelE2EMode('generate_ideas_novel'), {
    mode: 'generate_ideas_novel',
    storyCreationMode: 'generate_ideas',
    productionMode: 'novel',
  });
  assert.deepEqual(resolveFreeModelE2EMode('ai_novel_creation_direct_video'), {
    mode: 'ai_novel_creation_direct_video',
    storyCreationMode: 'ai_novel_creation',
    productionMode: 'direct_video',
  });
  assert.deepEqual(resolveFreeModelE2EMode('story_input_novel'), {
    mode: 'story_input_novel', storyCreationMode: 'ai_novel_creation', productionMode: 'novel',
  });
  assert.deepEqual(resolveFreeModelE2EMode('story_input_direct_video'), {
    mode: 'story_input_direct_video', storyCreationMode: 'generate_ideas', productionMode: 'direct_video',
  });
  assert.throws(() => resolveFreeModelE2EMode('invalid'), /Unsupported FreeModel E2E mode/);
  assert.throws(() => resolveFreeModelE2EMode(undefined), /Unsupported FreeModel E2E mode/);
});

test('Direct Video mode aliases resolve to the Blueprint-only production route', () => {
  for (const mode of ['direct_video', 'generate_ideas_direct_video']) {
    assert.equal(resolveFreeModelE2EMode(mode).productionMode, 'direct_video');
  }
  assert.equal(resolveFreeModelE2EMode('novel').productionMode, 'novel');
  assert.equal(resolveFreeModelE2EMode('ai_novel_creation_direct_video').productionMode, 'direct_video');
});

test('story_input_novel and story_input_direct_video both bypass Stage 0 and route correctly', async () => {
  const calls: string[] = [];
  const premise = 'ရန်ကုန်မြို့တွင် မိုးရာသီအတွင်း ပျောက်ဆုံးသွားသော မိသားစုစာတစ်စောင်ကို ရှာဖွေသည့် ဇာတ်လမ်း။';
  const base: StoryInputForm = {
    raw_idea: '', creative_direction: '', title: '', genre: '', setting_and_era: '', theme: '',
    main_characters: '', central_conflict: '', tone_and_pov: '', target_audience: '',
    language: '', planned_ending: '', target_chapters: 0,
  };
  const routedIdea = await runGenerateIdeaStageForMode('story_input_direct_video', async () => {
    calls.push('Generate Idea');
    return SAMPLE_IDEA;
  });
  const rawInput = buildRawStoryInput(base, premise);
  const novelRoutedIdea = await runGenerateIdeaStageForMode('story_input_novel', async () => {
    calls.push('Novel Generate Idea'); return SAMPLE_IDEA;
  });
  assert.equal(routedIdea, null);
  assert.equal(novelRoutedIdea, null);
  assert.deepEqual(calls, []);
  assert.equal(rawInput.raw_idea, premise);
  assert.equal(resolveFreeModelE2EMode('story_input_novel').productionMode, 'novel');
  assert.equal(resolveFreeModelE2EMode('story_input_direct_video').productionMode, 'direct_video');
});

test('story_input_direct_video rejects an empty raw premise instead of substituting defaults', () => {
  const base: StoryInputForm = {
    raw_idea: '', creative_direction: '', title: '', genre: '', setting_and_era: '', theme: '',
    main_characters: '', central_conflict: '', tone_and_pov: '', target_audience: '',
    language: '', planned_ending: '', target_chapters: 0,
  };
  assert.throws(() => buildRawStoryInput(base, '  '), /INPUT_STORY_INPUT is required/);
});



test('decision timing normalization avoids duplicate climax prefix and never rewrites premise/conflict semantics', () => {
  const premise = 'The protagonist has already decided to sell the family land before the climax.';
  const conflict = 'The buyer pressures the family before the deadline.';
  const result = normalizeStoryIdeaDecisionTiming(premise, 'At the climax, she refuses the sale.', conflict);
  assert.equal(result.ending, 'At the climax, she refuses the sale.');
  assert.equal(result.premise, premise);
  assert.equal(result.conflict, conflict);
  assert.equal(normalizeStoryIdeaDecisionTiming(premise, 'She refuses the sale.', conflict).ending,
    'At the climax, She refuses the sale.');
});

test('Story Input carries missing funding, ownership, debt/lien, and antagonist motive facts without blocking', () => {
  for (const field of ['funding_source', 'asset_legal_ownership', 'debt_or_lien_status', 'antagonist_motive_and_outcome']) {
    assert.doesNotThrow(() => assertStoryInputQualityGate({
      missing_information_report: [{
        field, question_my: 'ဤအချက်ကို ရှင်းလင်းပေးပါ။', importance: 'required', status: 'missing', user_answer: null,
      }],
      contradictions_detected: [],
    }));
  }
});

test('structured Story Input profile context carries extracted facts and user-defined facts', () => {
  const profile = {
    extracted_title: 'The Family Wharf', extracted_genres: ['Drama'], extracted_setting: 'Yangon',
    extracted_themes: ['Ownership'], extracted_characters: ['Aung Kyaw'],
    extracted_conflict: 'A disputed wharf sale', extracted_ending: 'The sale is halted after the legal owner intervenes',
    user_defined_facts: [
      "The repair fund comes from Aung Kyaw's documented savings.",
      'The wharf is jointly owned by two siblings.', 'A registered lien remains unpaid.',
      'The buyer wants access to the river route for a private logistics contract.',
    ],
    ai_suggestions: ['A possible courtroom confrontation.'], contradictions_detected: [],
    initial_story_concept: 'A family ownership drama.', missing_information_report: [], validated_at: null,
  };
  const context = buildStoryInputProfilePromptContext(profile);
  for (const fact of profile.user_defined_facts) assert.ok(context.includes(fact));
  assert.ok(context.includes('A possible courtroom confrontation.'));
});

test('Stage 2 Story Concept runs when required story facts remain unresolved and carries them forward', async () => {
  const project = createProductionSampleStudioProject('E2E_STAGE2_CARRY_FORWARD');
  project.story_input.raw_idea = 'A family disputes ownership of a riverside warehouse.';
  let conceptCalls = 0;
  let cancelAfterConcept = false;
  const executedStages: string[] = [];
  const result = await runNovelCreationPipeline(project, {
    stepDelayMs: 0,
    controlSignal: { getRequestedAction: () => cancelAfterConcept ? 'cancel' : 'none' },
    onStageExecute: (stage) => executedStages.push(stage),
    aiGenerators: {
      generateStoryIdeas: async () => [SAMPLE_IDEA],
      interpretStoryInput: async () => ({
        extracted_title: 'Riverside Warehouse', extracted_genres: ['Drama'], extracted_setting: 'Yangon',
        extracted_themes: ['Ownership'], extracted_characters: ['Aung Kyaw'],
        extracted_conflict: 'A disputed warehouse sale', extracted_ending: null,
        user_defined_facts: [], ai_suggestions: [], contradictions_detected: ['Competing warehouse ownership claims remain unresolved.'],
        initial_story_concept: 'A family ownership drama.',
        open_plot_hooks: ['The legal ownership of the warehouse remains disputed.'],
        narrative_questions: ['Which ownership record is valid?'],
        missing_information_report: [{
          field: 'asset_legal_ownership', question_my: 'ဂိုဒေါင်၏ တရားဝင်ပိုင်ရှင်မှာ မည်သူနည်း။',
          importance: 'required', status: 'missing', user_answer: null,
        }],
        validated_at: null,
      }),
      generateStoryConcept: async () => {
        conceptCalls += 1;
        cancelAfterConcept = true;
        return {
          concept_summary: 'မိသားစုဂိုဒေါင်၏ ပိုင်ဆိုင်မှုအငြင်းပွားမှုကို စုံစမ်းသည့် ဇာတ်လမ်း။',
          logline: 'A family investigates disputed warehouse ownership.',
          target_tone: 'Suspenseful drama',
          visual_direction: 'Grounded cinematic realism',
          approval_status: 'pending_user_approval',
          rejection_reason: null,
          source_tag: 'AI GENERATED',
          updated_at: null,
        };
      },
    },
  });
  assert.equal(conceptCalls, 1);
  assert.equal(executedStages.includes('developing_story_concept'), true);
  assert.equal(/Story Input quality gate blocked/i.test(result.blockedReason ?? ''), false);
  assert.equal(result.project.input_profile?.missing_information_report[0]?.field, 'asset_legal_ownership');
  assert.equal(result.project.input_profile?.missing_information_report[0]?.status, 'missing');
});

test('Story Input carries missing required facts and narrative contradictions while preserving recommended-field reporting', () => {
  assert.doesNotThrow(() => assertStoryInputQualityGate({
    missing_information_report: [
      { field: 'main_characters', question_my: 'ဇာတ်ကောင်များက ဘယ်သူတွေလဲ။', importance: 'required', status: 'missing', user_answer: null },
    ],
    contradictions_detected: [],
  }));
  assert.doesNotThrow(() => assertStoryInputQualityGate({
    missing_information_report: [],
    contradictions_detected: ['The protagonist commits to the sale in Act 1 before the climax; the timing remains a story discrepancy.'],
  }));
  assert.doesNotThrow(() => assertStoryInputQualityGate({
    missing_information_report: [
      { field: 'visual_tone', question_my: 'အမြင်ပုံစံက ဘာလဲ။', importance: 'recommended', status: 'missing', user_answer: null },
    ],
    contradictions_detected: [],
  }));
});

test('Direct Video skips novel chapter generation and chapter approval callbacks', async () => {
  const calls: string[] = [];
  const result = await runNovelChapterApprovalForMode(
    'direct_video',
    async () => { calls.push('generate'); return { draft: true }; },
    (draft) => { calls.push('approve'); return draft; }
  );
  assert.equal(result, null);
  assert.deepEqual(calls, []);
});

test('Novel mode preserves generate-then-approve chapter transaction ordering', async () => {
  const calls: string[] = [];
  const result = await runNovelChapterApprovalForMode(
    'novel',
    async () => { calls.push('generate'); return { chapterId: 'CH_001' }; },
    (draft) => { calls.push('approve'); return { ...draft, approved: true }; }
  );
  assert.deepEqual(calls, ['generate', 'approve']);
  assert.deepEqual(result, { chapterId: 'CH_001', approved: true });
});

test('FreeModel E2E stage timeout leaves headroom above the 150s Custom completion timeout', () => {
  assert.equal(FREEMODEL_E2E_STAGE_TIMEOUT_MS, 180_000);
  assert.ok(FREEMODEL_E2E_STAGE_TIMEOUT_MS > 150_000);
});

test('Generate Idea hint uses the selected genre and requests a fresh idea when no seed is supplied', () => {
  const hint = buildGenerateIdeaHint('Romance / Drama', '');
  assert.match(hint, /Romance \/ Drama/);
  assert.match(hint, /fresh, original story idea/i);
  assert.doesNotMatch(hint, /Seed topic:/);
});

test('Generate Idea hint preserves an optional seed topic and selected genre', () => {
  const hint = buildGenerateIdeaHint('Mystery', 'A missing film reel in Mandalay');
  assert.match(hint, /Selected genre: Mystery/);
  assert.match(hint, /Seed topic: A missing film reel in Mandalay/);
});

test('generated idea fields are transferred into the next Story Input stage', () => {
  const input = buildStoryInputFromIdea(SAMPLE_IDEA);
  assert.equal(input.raw_idea, SAMPLE_IDEA.core_premise);
  assert.equal(input.title, SAMPLE_IDEA.title);
  assert.equal(input.genre, SAMPLE_IDEA.genre);
  assert.equal(input.setting_and_era, SAMPLE_IDEA.setting_and_era);
  assert.equal(input.theme, SAMPLE_IDEA.main_theme);
  assert.equal(input.main_characters, SAMPLE_IDEA.main_character_concept);
  assert.equal(input.central_conflict, SAMPLE_IDEA.central_conflict);
  assert.equal(input.planned_ending, SAMPLE_IDEA.planned_ending);
  assert.match(input.creative_direction ?? '', /hidden inside a restored recording sleeve/);
  assert.match(input.creative_direction ?? '', /analog sound recordings/);
});

test('strips model <think> blocks without changing the final JSON payload', () => {
  const raw = '<think>internal reasoning</think> ```json\n{"ok":true,"count":3}\n```';
  assert.equal(stripThinkTags(raw), '```json\n{"ok":true,"count":3}\n```');
  assert.deepEqual(parseSmokeJson(raw), { ok: true, count: 3 });
});

test('malformed structured output reports sanitized first and last response snippets', () => {
  assert.throws(
    () => parseSmokeJson('<think>hidden</think> ' + 'ဇ'.repeat(520) + ' tail-marker'),
    (error: unknown) => error instanceof Error && /first 500 chars:/.test(error.message) && /last 500 chars:/.test(error.message) && /tail-marker/.test(error.message)
  );
});


test('seeds the Custom provider key store from FreeModel inputs without retaining the raw key', () => {
  const key = 'fm_test_secret_value';
  const seeded = seedFreeModelCustomProvider(key, undefined, 'gpt-6.2-astra');
  const stored = getCachedVaultKeysForUser(RUNNER_OWNER_UID, 'Custom');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].keyId, seeded.keyId);
  assert.equal(stored[0].provider, 'Custom');
  assert.equal(stored[0].apiBaseUrl, 'https://freemodel.in/v1');
  assert.equal(stored[0].providerLabel, 'FreeModel (gpt-6.2-astra)');
  assert.equal(stored[0].maskedApiKey, '••••••••');
  assert.equal(JSON.stringify(stored).includes(key), false);
  assert.equal(JSON.stringify(seeded).includes(key), false);
});

test('rejects a missing FreeModel API key before provider initialization', () => {
  assert.throws(() => seedFreeModelCustomProvider('  ', undefined, 'gpt-6.2-astra'), /FREEMODEL_API_KEY.*required/);
});


test('redacts the ephemeral FreeModel secret from report-bound strings', () => {
  seedFreeModelCustomProvider('fm_test_secret_value', undefined, 'gpt-6.2-astra');
  assert.equal(redactFreeModelSecret('provider echoed fm_test_secret_value'), 'provider echoed [REDACTED]');
});


test('Process 02 screenplay conversion still rejects chapters without explicit approval', () => {
  const project = createProductionSampleStudioProject('E2E_UNAPPROVED_CHAPTER');
  const chapter = project.chapters[0];
  chapter.approval_status = 'pending_user_approval';
  chapter.chapter_lifecycle_status = 'DRAFT';
  chapter.explicitly_approved_by_user = false;
  assert.throws(() => resolveScreenplaySceneContext(project, chapter.chapter_id),
    /Only explicitly approved chapters can be converted to screenplay scenes\./);
});

test('approved chapter fixture is accepted by the canonical Process 02 context resolver', () => {
  const project = createProductionSampleStudioProject('E2E_APPROVED_CHAPTER');
  const chapter = project.chapters[0];
  assert.equal(chapter.approval_status, 'approved');
  const context = resolveScreenplaySceneContext(project, chapter.chapter_id);
  assert.equal(context.chapter_id, chapter.chapter_id);
  assert.equal(context.approved_parts.length, 1);
});


test('captures sanitized unresolved Critical continuity findings in failure JSON and Markdown artifacts', () => {
  const secret = 'fm_diagnostic_secret_123456789';
  seedFreeModelCustomProvider(secret, undefined, 'gpt-6.2-astra');
  const project = {
    chapters: [{
      chapter_id: 'CH_001',
      versions: [{
        continuity_report: {
          issues: [{
            issue_id: 'CONFLICT_CHARACTER_STATE_01',
            severity: 'CRITICAL',
            category: 'character_state',
            rule_id: 'RULE_CHARACTER_STATE_LOCK',
            description: `Character state mismatch echoed ${secret}`,
            suggested_fix: `Restore the approved state; token=${secret}`,
            violated_character_ids: ['CHAR_001'],
            affected_location_ids: ['LOC_002'],
            event_id: 'EVENT_003',
            resolved: false,
          }],
        },
      }],
      parts: [],
    }],
  };
  const findings = extractChapterContinuityFindings(project, 'CH_001');
  assert.equal(findings.length, 1);
  assert.equal(findings[0].conflictId, 'CONFLICT_CHARACTER_STATE_01');
  assert.equal(findings[0].severity, 'CRITICAL');
  assert.equal(findings[0].category, 'character_state');
  assert.equal(findings[0].rule, 'RULE_CHARACTER_STATE_LOCK');
  assert.match(findings[0].message, /\[REDACTED\]/);
  assert.match(findings[0].repairInstruction, /\[REDACTED\]/);
  assert.deepEqual(findings[0].affectedEntityIds.characterIds, ['CHAR_001']);
  assert.deepEqual(findings[0].affectedEntityIds.locationIds, ['LOC_002']);
  assert.deepEqual(findings[0].affectedEntityIds.eventIds, ['EVENT_003']);

  const failureSummary = buildChapterContinuityFailureSummary(findings);
  assert.match(failureSummary, /CONFLICT_CHARACTER_STATE_01/);
  assert.match(failureSummary, /Restore the approved state/);
  assert.equal(failureSummary.includes(secret), false);

  const jsonArtifact = JSON.stringify({ result: 'failed', continuityFindings: findings, error: failureSummary });
  assert.equal(jsonArtifact.includes(secret), false);
  assert.match(jsonArtifact, /repairInstruction/);

  const markdownArtifact = buildMarkdownReport({
    model: 'gpt-6.2-astra',
    mode: 'generate_ideas_direct_video',
    genre: 'Drama',
    ideaPrompt: '',
    continuityFindings: findings,
    error: failureSummary,
  });
  assert.match(markdownArtifact, /Unresolved Critical Chapter Continuity Findings/);
  assert.match(markdownArtifact, /CONFLICT_CHARACTER_STATE_01/);
  assert.match(markdownArtifact, /Repair instruction/);
  assert.equal(markdownArtifact.includes(secret), false);
});

test('does not report resolved or non-Critical continuity issues as blocking findings', () => {
  const project = {
    chapters: [{
      chapter_id: 'CH_002',
      versions: [{
        continuity_report: {
          issues: [
            { issue_id: 'RESOLVED_CRITICAL', severity: 'CRITICAL', category: 'timeline', description: 'Resolved', suggested_fix: 'N/A', resolved: true },
            { issue_id: 'HIGH_ONLY', severity: 'HIGH', category: 'visual', description: 'High severity', suggested_fix: 'Review', resolved: false },
          ],
        },
      }],
      parts: [],
    }],
  };
  assert.deepEqual(extractChapterContinuityFindings(project, 'CH_002'), []);
});


function createDirectVideoBlueprintProject() {
  const project = createProductionSampleStudioProject('E2E_DIRECT_VIDEO_BLUEPRINT');
  project.production_mode = 'direct_video';
  project.story_input.central_conflict = 'Truth versus secrecy over the missing film reel.';
  project.story_input.planned_ending = 'The original film reel reveals the hidden truth.';
  project.story_bible.central_conflict = project.story_input.central_conflict;
  project.story_bible.planned_ending = project.story_input.planned_ending;
  const outlineDraft = buildInitialNovelOutlineDraft(project);
  const outlined = applyNovelOutlineDraftToProject(project, outlineDraft, { approve: false });
  if (outlined.story_blueprint) {
    (outlined.story_blueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style =
      'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.';
  }
  const draft = buildStoryBlueprintDraft(outlined);
  return applyStoryBlueprintDraftToProject(outlined, draft, { approve: true });
}

test('Direct Video screenplay authorization uses verified Approved Blueprint without Chapter approval', () => {
  const project = createDirectVideoBlueprintProject();
  const chapter = project.chapters[0];
  chapter.approval_status = 'pending_user_approval';
  chapter.chapter_lifecycle_status = 'DRAFT';
  chapter.explicitly_approved_by_user = false;

  const context = resolveScreenplaySceneContext(project, chapter.chapter_id);
  assert.equal(context.chapter_id, chapter.chapter_id);
  assert.equal(context.direct_video_context?.source_mode, 'direct_video');
  assert.equal(
    context.direct_video_context?.provenance.blueprint_version_id,
    project.story_blueprint?.approved_version_id
  );
});

test('Direct Video screenplay authorization fails closed for missing or unapproved Blueprint', () => {
  const missingBlueprint = createDirectVideoBlueprintProject();
  missingBlueprint.chapters[0].approval_status = 'pending_user_approval';
  missingBlueprint.chapters[0].chapter_lifecycle_status = 'DRAFT';
  missingBlueprint.story_blueprint = undefined;
  assert.throws(
    () => resolveScreenplaySceneContext(missingBlueprint, missingBlueprint.chapters[0].chapter_id),
    /Story Blueprint has not been created|explicitly approved Story Blueprint/
  );

  const unapprovedBlueprint = createDirectVideoBlueprintProject();
  unapprovedBlueprint.chapters[0].approval_status = 'pending_user_approval';
  unapprovedBlueprint.chapters[0].chapter_lifecycle_status = 'DRAFT';
  if (unapprovedBlueprint.story_blueprint) {
    unapprovedBlueprint.story_blueprint.approved_version_id = null;
  }
  assert.throws(
    () => resolveScreenplaySceneContext(unapprovedBlueprint, unapprovedBlueprint.chapters[0].chapter_id),
    /approved|integrity|version/i
  );
});

test('Direct Video screenplay authorization rejects Chapter IDs absent from the Approved Blueprint', () => {
  const project = createDirectVideoBlueprintProject();
  project.chapters[0].approval_status = 'pending_user_approval';
  project.chapters[0].chapter_lifecycle_status = 'DRAFT';
  project.chapters[0].chapter_id = 'CHAPTER_NOT_IN_APPROVED_BLUEPRINT';

  assert.throws(
    () => resolveScreenplaySceneContext(project, 'CHAPTER_NOT_IN_APPROVED_BLUEPRINT'),
    /not found in the approved Story Blueprint/
  );
});


test('FreeModel E2E smoke bounds use the minimum valid two-chapter outline scope', () => {
  const project = createProductionSampleStudioProject('E2E_SMOKE_BOUNDS');
  project.story_input.target_chapters = 10;
  const bounded = applyFreeModelE2ESmokeBounds(project);
  assert.equal(bounded.story_input.target_chapters, 2);
  assert.equal(FREEMODEL_E2E_SMOKE_TARGET_CHAPTERS, 2);
});

test('Markdown report includes every generated shot beyond the three-shot quick preview', () => {
  const finalPrompts = Array.from({ length: 5 }, (_, index) => ({
    shotId: `SHOT_${String(index + 1).padStart(3, '0')}`,
    sceneTitle: `Scene ${index + 1}`,
    boxes: {
      box1FirstFrame: `FIRST_FRAME_FULL_CONTENT_${index + 1}_${'A'.repeat(240)}`,
      box2LastFrame: `LAST_FRAME_FULL_CONTENT_${index + 1}_${'B'.repeat(240)}`,
      box3CompleteMotionAndCinematic: `MOTION_FULL_CONTENT_${index + 1}_${'C'.repeat(240)}`,
    },
  }));
  const report = buildMarkdownReport({
    model: 'claude-haiku-5.5',
    mode: 'generate_ideas_direct_video',
    genre: 'Drama',
    ideaPrompt: '',
    finalPrompts,
  });
  assert.match(report, /Quick Preview \(first 3 shots\)/);
  assert.match(report, /All Generated Shot Prompts/);
  for (const prompt of finalPrompts) {
    assert.ok(report.includes(prompt.shotId), `Missing ${prompt.shotId}`);
    assert.ok(report.includes(prompt.boxes.box1FirstFrame), `Truncated first frame for ${prompt.shotId}`);
    assert.ok(report.includes(prompt.boxes.box2LastFrame), `Truncated last frame for ${prompt.shotId}`);
    assert.ok(report.includes(prompt.boxes.box3CompleteMotionAndCinematic), `Truncated motion for ${prompt.shotId}`);
  }
});


test('requested chapter limit rejects values outside the approved 2–12 range without clamping', () => {
  const project = createProductionSampleStudioProject('E2E_CHAPTER_LIMIT');
  for (const invalid of [1, 13, 2.5]) {
    project.story_input.target_chapters = invalid;
    assert.throws(
      () => resolveApprovedTargetChapterCount(project, 'Test chapter limit'),
      /target_chapters must be an integer between 2 and 12/
    );
  }
  project.story_input.target_chapters = 7;
  assert.equal(resolveApprovedTargetChapterCount(project, 'Test chapter limit'), 7);
});


test('E2E total and per-stage request budgets fail closed before dispatch', async () => {
  let dispatches = 0;
  const fakeFetch: typeof fetch = async () => {
    dispatches += 1;
    return new Response('ok', { status: 200 });
  };

  const totalGuard = new E2ERequestBudgetGuard({
    maxTotalCalls: 2, maxStageCalls: 5, maxConsecutiveIdenticalFailures: MAX_CONSECUTIVE_IDENTICAL_FAILURES,
  });
  const totalFetch = createBudgetedFetch(fakeFetch, totalGuard, () => 'Stage A');
  await totalFetch('https://provider.example/v1/chat/completions');
  await totalFetch('https://provider.example/v1/chat/completions');
  await assert.rejects(
    () => totalFetch('https://provider.example/v1/chat/completions'),
    /total LLM request limit 2 reached before dispatch/
  );
  assert.equal(dispatches, 2);
  assert.equal(totalGuard.summary().totalActualRequests, 2);

  let activeStage = 'Stage A';
  const stageGuard = new E2ERequestBudgetGuard({
    maxTotalCalls: 5, maxStageCalls: 1, maxConsecutiveIdenticalFailures: MAX_CONSECUTIVE_IDENTICAL_FAILURES,
  });
  const stageFetch = createBudgetedFetch(fakeFetch, stageGuard, () => activeStage);
  await stageFetch('https://provider.example/v1/chat/completions');
  await assert.rejects(
    () => stageFetch('https://provider.example/v1/chat/completions'),
    /stage "Stage A" request limit 1 reached before dispatch/
  );
  activeStage = 'Stage B';
  await stageFetch('https://provider.example/v1/chat/completions');
  assert.equal(dispatches, 4);
  assert.deepEqual(stageGuard.summary().perStageRequests, { 'Stage A': 1, 'Stage B': 1 });
});

test('three consecutive identical provider failures trip the circuit breaker before a fourth dispatch', async () => {
  let dispatches = 0;
  const guard = new E2ERequestBudgetGuard({
    maxTotalCalls: 10, maxStageCalls: 10, maxConsecutiveIdenticalFailures: MAX_CONSECUTIVE_IDENTICAL_FAILURES,
  });
  const budgetedFetch = createBudgetedFetch(async () => {
    dispatches += 1;
    return new Response('unavailable', { status: 503 });
  }, guard, () => 'Blueprint');

  for (let attempt = 0; attempt < MAX_CONSECUTIVE_IDENTICAL_FAILURES; attempt += 1) {
    const response = await budgetedFetch('https://provider.example/v1/chat/completions');
    assert.equal(response.status, 503);
  }
  await assert.rejects(
    () => budgetedFetch('https://provider.example/v1/chat/completions'),
    /circuit breaker reached 3 consecutive identical failures/
  );
  assert.equal(dispatches, 3);
  assert.equal(guard.summary().totalActualRequests, 3);
});

test('normal E2E request budget configuration stays bounded and does not cap generated shot output', () => {
  assert.deepEqual(resolveE2ERequestBudgetLimits({}), {
    maxTotalCalls: DEFAULT_MAX_E2E_LLM_CALLS,
    maxStageCalls: DEFAULT_MAX_E2E_STAGE_CALLS,
    maxConsecutiveIdenticalFailures: 3,
  });
  assert.deepEqual(resolveE2ERequestBudgetLimits({ MAX_E2E_LLM_CALLS: '60', MAX_E2E_STAGE_CALLS: '20' }), {
    maxTotalCalls: 60, maxStageCalls: 20, maxConsecutiveIdenticalFailures: 3,
  });
  assert.throws(() => resolveE2ERequestBudgetLimits({ MAX_E2E_LLM_CALLS: '0' }), /MAX_E2E_LLM_CALLS must be a positive safe integer/);

  const finalPrompts = Array.from({ length: 130 }, (_, index) => ({
    shotId: `SHOT_${String(index + 1).padStart(3, '0')}`,
    sceneTitle: 'Long-form scene',
    boxes: {
      box1FirstFrame: `First frame ${index + 1}`,
      box2LastFrame: `Last frame ${index + 1}`,
      box3CompleteMotionAndCinematic: `Motion ${index + 1}`,
    },
  }));
  const report = buildMarkdownReport({
    model: 'claude-haiku-5.5',
    mode: 'generate_ideas_direct_video',
    genre: 'Drama',
    ideaPrompt: '',
    finalPrompts,
  });
  assert.match(report, /SHOT_130/);
  assert.match(report, /Total actual provider requests:/);
  assert.match(report, /Configured total limit:/);
});


test('FreeModel request diagnostics redact secrets and record only prompt length and safe response metadata', () => {
  const diagnostic = buildFreeModelRequestDiagnostic({
    timestamp: '2026-12-17T00:00:00.000Z',
    runId: '123', commitSha: 'abc123', model: 'gpt-6.2-astra',
    mode: 'story_input_direct_video', stageName: 'Blueprint', attemptIndex: 2,
    requestBody: JSON.stringify({
      model: 'gpt-6.2-astra',
      messages: [
        { role: 'system', content: 'system instruction' },
        { role: 'user', content: 'user prompt must not be copied' },
      ],
      max_tokens: 4096,
    }),
    httpStatus: 200, latencyMs: 1234,
    responseText: JSON.stringify({
      choices: [{ message: { content: 'Bearer abc.def.secret safe preview' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    }),
  });
  assert.equal(diagnostic.promptChars, 'system instruction'.length + 'user prompt must not be copied'.length);
  assert.equal(diagnostic.maxTokensStatus, 'sent');
  assert.equal(diagnostic.maxTokens, 4096);
  assert.equal(diagnostic.httpStatus, 200);
  assert.equal(diagnostic.finishReason, 'stop');
  assert.equal(diagnostic.inputTokens, 11);
  assert.equal(diagnostic.outputTokens, 7);
  assert.equal(diagnostic.totalTokens, 18);
  assert.match(diagnostic.responsePreview, /Bearer \[REDACTED\]/);
  assert.doesNotMatch(JSON.stringify(diagnostic), /user prompt must not be copied|abc\.def\.secret/);
  assert.equal(diagnostic.retryTrigger.startsWith('Repeated provider dispatch'), true);
  const canonRepair = buildFreeModelRequestDiagnostic({
    model: 'test-model', mode: 'story_input_direct_video', stageName: 'Blueprint',
    attemptIndex: 2,
    requestBody: JSON.stringify({ messages: [{ role: 'user', content: 'CANON REPAIR FEEDBACK (when supplied, resolve this exact validation defect):\\nScene time conflict in Chapter 1.' }] }),
    latencyMs: 5,
  });
  assert.match(canonRepair.retryTrigger, /Blueprint canon-repair retry/);
  const jsonRepair = buildFreeModelRequestDiagnostic({
    model: 'test-model', mode: 'story_input_direct_video', stageName: 'Blueprint',
    attemptIndex: 2,
    requestBody: JSON.stringify({ messages: [{ role: 'user', content: '[STRICT JSON REPAIR: Return valid JSON only.]' }] }),
    latencyMs: 5,
  });
  assert.match(jsonRepair.retryTrigger, /structured-JSON repair retry/);
  const jsonlLine = formatFreeModelRequestLogLine(diagnostic);
  assert.equal(JSON.parse(jsonlLine).stageName, 'Blueprint');
  assert.equal(jsonlLine.includes('\\n'), false);
  assert.doesNotMatch(jsonlLine, /user prompt must not be copied/);
});

test('FreeModel request attempt indexes are per logical prompt, not per stage request count', () => {
  const initial = JSON.stringify({ messages: [{ role: 'user', content: 'Blueprint prompt\n\nCANON REPAIR FEEDBACK (when supplied, resolve this exact validation defect):\nNone. Generate a canon-consistent first draft.\n\nVISUAL STYLE DIRECTION:\nApproved style.' }] });
  const repair = JSON.stringify({ messages: [{ role: 'user', content: 'Blueprint prompt\n\nCANON REPAIR FEEDBACK (when supplied, resolve this exact validation defect):\nScene time conflict.\n\nVISUAL STYLE DIRECTION:\nApproved style.' }] });
  assert.equal(buildFreeModelRequestAttemptKey(initial, 'Blueprint', 'test-model'), buildFreeModelRequestAttemptKey(repair, 'Blueprint', 'test-model'));
  const firstJson = JSON.stringify({ messages: [{ role: 'user', content: 'Generate a schema-valid object.' }] });
  const repairJson = JSON.stringify({ messages: [{ role: 'user', content: 'Generate a schema-valid object.\n\n[STRICT JSON REPAIR: Return valid JSON only.]' }] });
  assert.equal(buildFreeModelRequestAttemptKey(firstJson, 'Blueprint', 'test-model'), buildFreeModelRequestAttemptKey(repairJson, 'Blueprint', 'test-model'));
  assert.notEqual(buildFreeModelRequestAttemptKey(firstJson, 'Concept', 'test-model'), buildFreeModelRequestAttemptKey(firstJson, 'Blueprint', 'test-model'));
});

test('FreeModel request diagnostics mark omitted max_tokens and redact authorization/key patterns', () => {
  const diagnostic = buildFreeModelRequestDiagnostic({
    model: 'test-model', mode: 'story_input_direct_video', stageName: 'Concept',
    attemptIndex: 1, requestBody: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    latencyMs: 12, error: 'Request cancelled: Authorization: Bearer abc.def.ghi',
    abortOrTimeout: 'Full Story Blueprint + Canon Approval exceeded 180000ms',
  });
  assert.equal(diagnostic.maxTokensStatus, 'omitted');
  assert.equal(diagnostic.maxTokens, null);
  assert.ok((diagnostic.error ?? '').includes('[REDACTED]'));
  assert.doesNotMatch(diagnostic.error ?? '', /abc\.def\.ghi/);
  assert.match(sanitizeFreeModelDiagnosticText('api_key=sk-12345678901234567890'), /\[REDACTED\]/);
  assert.equal(diagnostic.abortOrTimeout, 'Full Story Blueprint + Canon Approval exceeded 180000ms');
});

test('FreeModel run summary aggregates request usage and formats one Markdown history row', () => {
  const requestDiagnostics = [
    { inputTokens: 10, outputTokens: 4 },
    { inputTokens: 20, outputTokens: 6 },
  ].map((usage, index) => ({
    timestamp: '2026-12-17T00:00:00.000Z', runId: '77', commitSha: 'sha77',
    model: 'test-model', mode: 'story_input_direct_video', stageName: 'Blueprint',
    attemptIndex: index + 1, promptChars: 100, maxTokens: null, maxTokensStatus: 'omitted' as const,
    httpStatus: 200, latencyMs: 50, finishReason: 'stop', inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens, totalTokens: usage.inputTokens + usage.outputTokens,
    responsePreview: '', error: null, abortOrTimeout: null, retryTrigger: 'test',
  }));
  const summary = buildFreeModelRunSummary({
    runNumber: 52, runId: '77', timestamp: '2026-12-17T00:00:00.000Z', commitSha: 'sha77',
    model: 'test-model', mode: 'story_input_direct_video', status: 'failed',
    stages: [{ name: 'Blueprint', status: 'failed', latencyMs: 180000, httpStatus: 200,
      tokenUsage: { inputTokens: 30, outputTokens: 10, totalTokens: 40 }, requests: 2,
      finishReasons: ['stop'], validation: 'FAIL' }],
    requestDiagnostics, durationMs: 180006, exactError: 'Custom request was cancelled.',
  });
  assert.equal(summary.totalRequests, 2);
  assert.equal(summary.totalInputTokens, 30);
  assert.equal(summary.totalOutputTokens, 10);
  assert.equal(summary.failedStage, 'Blueprint');
  const row = formatFreeModelHistoryMarkdownRow(summary);
  assert.match(row, /^\| 52 \| 77 \|/);
  assert.match(row, /failed/);
  assert.match(row, /Custom request was cancelled\./);
});
