import test from 'node:test';
import { readFile, rm } from 'node:fs/promises';
import { runOrchestratorSmoke } from '../../../scripts/v2-freemodel-e2e';
import assert from 'node:assert/strict';
import { computeBlueprintContentHash } from '../../core/blueprintHash';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import type {
  BlueprintVersionRecord,
  NovelProject,
  StoryBlueprintRecord,
} from '../../core/types';
import type { Stage2Outline } from '../../core/stage2OutlineEngine';
import type { Stage3ChapterBeatsInput, Stage3ChapterBeatsResult } from '../../core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint, Stage4ChapterBlueprintInput } from '../../core/stage4ChapterBlueprintEngine';
import type { WorkflowPoolEvent } from '../../core/ai/apiKeyPoolManager';
import type { Stage5ChapterShots } from '../../core/stage5ShotPromptEngine';
import {
  runV2S1S5Orchestration,
  type V2S1S5StageRunners,
} from './v2S1S5Orchestrator';

function makeApprovedVersion(): BlueprintVersionRecord {
  const payload = {
    main_story_info: {
      title: 'The Harbor Signal',
      genre: ['Mystery'],
      theme: ['Trust'],
      premise: 'A harbor keeper investigates a signal.',
      story_setting: 'Old Harbor',
      tone: 'Tense',
      writing_style: 'Cinematic',
      point_of_view: 'Third person',
      language: 'English',
      target_audience: 'General',
    },
    story_structure: {
      opening_hook: 'A signal appears.',
      inciting_incident: 'A bell rings without a keeper.',
      first_turning_point: 'Aye finds a sealed log.',
      rising_action: 'The log points to the old pier.',
      midpoint_shift: 'The signal repeats.',
      complications_escalation: 'The tide rises.',
      dark_night_all_is_lost: 'The log is lost.',
      climax: 'Aye finds the source.',
      falling_action: 'The signal stops.',
      resolution: 'The harbor returns to quiet.',
      ending_impact: 'Trust is restored.',
    },
    character_architecture: [{
      character_id: 'CHR_01',
      name: 'Aye',
      role: 'protagonist',
      personality: 'Observant',
      motivation_goal: 'Find the signal source',
      internal_conflict: 'Fear of the sea',
      character_arc: 'Learns to trust',
      relationships: [],
      visual_identity_notes: 'Short black hair and a blue coat',
    }],
    world_building: {
      setting_and_era: 'Coastal town',
      locations: [{
        location_id: 'LOC_01',
        name: 'Old Harbor',
        atmosphere: 'Quiet',
        visual_details: 'Wooden pier and stone wall',
        story_significance: 'The signal source',
      }],
      rules_and_constraints: [{ rule_id: 'WR_01', title: 'Signal', description: 'The bell rings only during storms.', scope: 'Harbor' }],
      atmosphere_and_culture: 'Coastal community',
      important_objects: [],
    },
    plot_architecture: {
      central_conflict: 'Discover who rings the bell.',
      main_plot: 'Aye investigates the signal.',
      subplots: [],
      major_twists: [],
      foreshadowing_seeds: [],
      mystery_payoffs: [],
    },
    ending_architecture: {
      ending_type: 'Resolved',
      planned_ending: 'Aye discovers the cause.',
      climax_payoff: 'The bell was moved by the tide.',
      final_character_states: [{ character_id: 'CHR_01', character_name: 'Aye', final_state: 'At peace' }],
      final_emotional_resonance: 'Relief',
    },
    chapter_outlines: [{
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'The Bell',
      objective: 'Investigate the bell',
      key_turning_point: 'Find the sealed log',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'not_started' as const,
      approval_status: 'approved' as const,
    }],
  };
  const content_hash = computeBlueprintContentHash(payload);
  return {
    ...payload,
    version_id: 'BVER_001',
    version_number: 1,
    content_hash,
    created_at: '2026-12-26T00:00:00.000Z',
    action: 'approved',
    reason: null,
    status: 'approved',
  } as unknown as BlueprintVersionRecord;
}

function makeProject(): NovelProject {
  const version = makeApprovedVersion();
  const blueprint: StoryBlueprintRecord = {
    blueprint_schema_version: 1,
    blueprint_id: 'BP_001',
    current_version_number: 1,
    approved_version_number: 1,
    approved_version_id: version.version_id,
    approved_content_hash: version.content_hash,
    status: 'approved',
    approved_at: version.created_at,
    rejection_reason: null,
    updated_at: version.created_at,
    source_tag: 'AI GENERATED',
    main_story_info: version.main_story_info,
    story_structure: version.story_structure,
    character_architecture: version.character_architecture,
    world_building: version.world_building,
    plot_architecture: version.plot_architecture,
    ending_architecture: version.ending_architecture,
    chapter_outlines: version.chapter_outlines,
    versions: [version],
    affected_approved_chapter_ids: [],
  };
  return {
    schema_version: '1.0',
    project: {
      project_id: 'PROJECT_01',
      title: 'The Harbor Signal',
      language: 'myanmar',
      genre: ['Mystery'],
      created_at: version.created_at,
      updated_at: version.created_at,
    },
    configuration: {
      writing_mode: 'chapter_by_chapter',
      chapter_generation_mode: 'part_by_part',
      approval_mode: 'manual',
      auto_continue: false,
      default_output_language: 'myanmar',
    },
    novel_ideas: [],
    selected_idea_id: null,
    story_concept: {
      concept_summary: '',
      logline: '',
      target_tone: '',
      visual_direction: '',
      approval_status: 'not_required',
      rejection_reason: null,
      source_tag: 'USER INPUT',
      updated_at: null,
    },
    story_input: {
      raw_idea: '',
      title: 'The Harbor Signal',
      genre: 'Mystery',
      setting_and_era: 'Old Harbor',
      theme: 'Trust',
      main_characters: 'Aye',
      central_conflict: 'Discover who rings the bell.',
      tone_and_pov: 'Tense, third person',
      target_audience: 'General',
      language: 'English',
      planned_ending: 'Aye discovers the cause.',
      target_chapters: 1,
    },
    input_profile: null,
    story_bible: {
      status: 'approved',
      premise: 'A harbor keeper investigates a signal.',
      theme: ['Trust'],
      tone: 'Tense',
      point_of_view: 'Third person',
      writing_style: 'Cinematic',
      central_conflict: 'Discover who rings the bell.',
      beginning_arc: '',
      development_arc: '',
      climax_arc: '',
      planned_ending: 'Aye discovers the cause.',
      major_revelations: [],
      confirmed_facts: [],
      approved_at: version.created_at,
    },
    characters: [],
    world: { status: 'approved', era_and_geography: 'Coastal town', social_context: '', rules: [], locations: [], important_objects: [] },
    chapter_outline: [],
    story_memory: {} as NovelProject['story_memory'],
    chapters: [],
    complete_novel_review: {
      approval_status: 'not_required',
      review_notes: '',
      approved_at: null,
      rejected_reason: null,
    },
    scenes: [],
    shots: [],
    workflow: {} as NovelProject['workflow'],
    automation_run: {} as NovelProject['automation_run'],
    workflow_activity: [],
    revision_history: [],
    export_history: [],
    active_job: null,
    used_ids: [],
    story_blueprint: blueprint,
    visualStyleConfig: {
      animationType: 'realistic_film',
      artStyle: 'realistic cinematic film',
      animationStyle: 'live action',
      visualRefinement: { lighting: '', colorPalette: '', texture: '', lineArt: '', rendering: '' },
      customStyleValues: {},
      continuitySettings: {
        enabled: true,
        actionDecomposition: true,
        characterStateTracking: true,
        objectStateTracking: true,
        environmentStateTracking: true,
        shotToShotInheritance: true,
        startEndFrameValidation: true,
        autoRepairMissingSteps: false,
      },
      configurationVersion: 1,
    },
  } as unknown as NovelProject;
}

function makeRunners(order: string[], abort?: AbortController): V2S1S5StageRunners {
  const stage2 = {
    ending_direction: 'Aye discovers the signal source.',
    world_rule: ['The bell rings only during storms.'],
    characters: [{ id: 'CHR_99', name: 'Aye', role: 'protagonist', visual_lock: 'Short black hair, blue coat', voice_tone: 'Clear mid pitch' }],
    locations: [{ id: 'LOC_99', name: 'Old Harbor', visual_lock: 'Wooden pier and stone wall' }],
    chapters: [{ ch: 1, title: 'The Bell', summary: 'Aye investigates the bell.', turn: 'Aye finds a sealed log.', chars: ['Aye'], loc: 'Old Harbor' }],
    visual_style: 'Realistic film',
    warnings: [],
  } as Stage2Outline;
  const stage3 = { chapterNumber: 1, beats: [] } as Stage3ChapterBeatsResult;
  const stage4 = { chapterNumber: 1, state_in: 'Aye stands at the pier.', scenes: [{ id: 'S01' }], state_out: 'Aye holds the sealed log at the pier.' } as unknown as Stage4ChapterBlueprint;
  const stage5 = {
    chapterNumber: 1,
    visual_lock_block: '',
    shots: [{
      shotId: 'CH01_SH01',
      locationId: 'LOC_01',
      characterIds: ['CHR_01'],
      action: 'Aye opens the log.',
      camera: 'Slow push-in',
      dialogue: [],
      sound_cues: ['Bell'],
      duration_sec: 6,
      first_frame_state: 'Aye stands at the pier with both hands empty.',
      last_frame_state: 'Aye holds the opened log in both hands.',
      scene_end_state: 'Aye holds the opened log beside the pier.',
    }],
    warnings: [],
    normalizationEvents: [],
    retryEvents: [],
  } as unknown as Stage5ChapterShots;
  return {
    stage2: async () => { order.push('S2'); return stage2; },
    stage3: async (_input: Stage3ChapterBeatsInput) => {
      order.push('S3');
      if (abort) abort.abort();
      return stage3;
    },
    stage4: async (_input: Stage4ChapterBlueprintInput) => { order.push('S4'); return stage4; },
    stage5: async () => { order.push('S5'); return stage5; },
  };
}

function makeHarness(project: NovelProject, runners: V2S1S5StageRunners) {
  let persisted = project;
  const checkpoints: Array<{ status: string; checkpoint: { current_stage_number: number } }> = [];
  const repo = {
    getProject: async () => persisted,
    getWorkspaceState: async () => ({ active_project_id: project.project.project_id }),
    saveCheckpoint: async (record: { status: string; checkpoint: { current_stage_number: number } }) => {
      checkpoints.push(record);
      return record;
    },
  } as unknown as StorageRepository;
  const saveProjectPatch = async (_owner: string, _id: string, patch: Partial<NovelProject>) => {
    persisted = { ...persisted, ...patch };
    return persisted;
  };
  const byok = { keyId: 'test-key', providerId: 'Gemini', modelId: 'gemini-test' } as unknown as StudioByokContext;
  return {
    repo,
    byok,
    checkpoints,
    read: () => persisted,
    dependencies: { stageRunners: runners, saveProjectPatch, now: () => '2026-12-26T01:00:00.000Z' },
  };
}

test('runs S1 projection then S2-S5 sequentially and persists P5.3 states under v2Pipeline only', async () => {
  const project = makeProject();
  const blueprintBefore = structuredClone(project.story_blueprint);
  const order: string[] = [];
  const harness = makeHarness(project, makeRunners(order));
  const result = await runV2S1S5Orchestration({
    ownerUid: 'owner-1',
    projectId: project.project.project_id,
    byok: harness.byok,
    repo: harness.repo,
  }, harness.dependencies);

  assert.deepEqual(order, ['S2', 'S3', 'S4', 'S5']);
  assert.equal(result.v2Pipeline?.status, 'completed');
  assert.equal(result.v2Pipeline?.stage1?.title, 'The Harbor Signal');
  assert.equal((result.v2Pipeline?.stage2?.characters as Array<{ id: string }>)[0].id, 'CHR_01');
  assert.equal((result.v2Pipeline?.stage2?.locations as Array<{ id: string }>)[0].id, 'LOC_01');
  const shot = result.v2Pipeline?.chapters[0].shots[0];
  assert.equal(shot?.first_frame_state, 'Aye stands at the pier with both hands empty.');
  assert.equal(shot?.last_frame_state, 'Aye holds the opened log in both hands.');
  assert.equal(shot?.scene_end_state, 'Aye holds the opened log beside the pier.');
  assert.ok(shot?.three_boxes.box1FirstFrame);
  assert.ok(shot?.three_boxes.box2LastFrame);
  assert.deepEqual(result.story_blueprint, blueprintBefore);
  assert.deepEqual(result.scenes, project.scenes);
  assert.deepEqual(result.shots, project.shots);
  assert.ok(result.v2Pipeline?.warnings.some((warning) => warning.includes('INT/EXT or DAY/NIGHT')));
  assert.ok(harness.checkpoints.some((entry) => entry.checkpoint.current_stage_number === 3));
  assert.ok(harness.checkpoints.some((entry) => entry.checkpoint.current_stage_number === 4));
  assert.ok(harness.checkpoints.some((entry) => entry.checkpoint.current_stage_number === 5));
});

test('captures sanitized key rotation and shared 20-call budget in persisted V2 telemetry', async () => {
  const project = makeProject();
  const order: string[] = [];
  const harness = makeHarness(project, makeRunners(order));
  harness.byok.s1S5CallBudget = { used: 7 };
  let emitPoolEvent: ((event: WorkflowPoolEvent) => void) | undefined;
  const runners = makeRunners(order);
  const originalStage2 = runners.stage2;
  runners.stage2 = async (...args) => {
    emitPoolEvent?.({
      type: 'key_rotated',
      fromKeyName: 'Key One',
      toKeyName: 'sk-0123456789abcdef0123456789',
      reason: 'HTTP 429; bearer supersecret-token-value',
    });
    return originalStage2(...args);
  };
  const result = await runV2S1S5Orchestration({
    ownerUid: 'owner-1',
    projectId: project.project.project_id,
    byok: harness.byok,
    repo: harness.repo,
  }, {
    ...harness.dependencies,
    stageRunners: runners,
    onWorkflowPoolEvent: (listener) => { emitPoolEvent = listener; },
  });

  const telemetry = result.v2Pipeline;
  assert.equal(telemetry?.keyRotations?.length, 1);
  assert.equal(telemetry?.keyRotations?.[0].fromLabel, 'Key');
  assert.equal(telemetry?.keyRotations?.[0].toLabel, 'Key');
  assert.equal(telemetry?.keyRotations?.[0].reason, 'HTTP 429 rate limit');
  assert.equal(telemetry?.keyRotations?.[0].stage, 2);
  assert.equal(telemetry?.callBudget?.used, 7);
  assert.equal(telemetry?.callBudget?.limit, 20);
  assert.equal(telemetry?.callBudget?.remaining, 13);
  const serialized = JSON.stringify(telemetry);
  assert.ok(!serialized.includes('sk-0123456789abcdef0123456789'));
  assert.ok(!serialized.includes('supersecret-token-value'));
});

test('in-memory smoke bootstrap uses the real default stage runner with injected transport and repository', async () => {
  const project = makeProject();
  const harness = makeHarness(project, makeRunners([]));
  let transportCalls = 0;
  await assert.rejects(
    () => runV2S1S5Orchestration({
      ownerUid: 'owner-1',
      projectId: project.project.project_id,
      byok: harness.byok,
      repo: harness.repo,
    }, {
      saveProjectPatch: harness.dependencies.saveProjectPatch,
      generateRaw: async (stage) => {
        transportCalls += 1;
        throw new Error('smoke transport reached default stage ' + stage);
      },
    }),
    /smoke transport reached default stage 2/,
  );
  assert.equal(transportCalls, 1);
  assert.equal(harness.read().v2Pipeline?.status, 'failed');
  assert.equal(harness.read().v2Pipeline?.callBudget?.limit, 20);
});

test('approved Blueprint projection rejects missing required canon instead of inventing it', async () => {
  const project = makeProject();
  const version = project.story_blueprint!.versions[0] as unknown as BlueprintVersionRecord;
  version.story_structure.inciting_incident = undefined as never;
  const payload = {
    ...version,
    content_hash: '',
  };
  const hash = computeBlueprintContentHash(payload);
  version.content_hash = hash;
  project.story_blueprint!.approved_content_hash = hash;
  await assert.rejects(
    () => runV2S1S5Orchestration({
      ownerUid: 'owner-1',
      projectId: project.project.project_id,
      byok: {} as StudioByokContext,
      repo: makeHarness(project, makeRunners([])).repo,
    }, { stageRunners: makeRunners([]) }),
    /approved Blueprint field/,
  );
});

test('cancellation persists rotation telemetry and budget in the cancelled checkpoint', async () => {
  const project = makeProject();
  const order: string[] = [];
  const abort = new AbortController();
  const harness = makeHarness(project, makeRunners(order, abort));
  harness.byok.s1S5CallBudget = { used: 4 };
  let emitPoolEvent: ((event: WorkflowPoolEvent) => void) | undefined;
  const runners = makeRunners(order, abort);
  const originalStage3 = runners.stage3;
  runners.stage3 = async (...args) => {
    emitPoolEvent?.({ type: 'key_rotated', fromKeyName: 'Key A', toKeyName: 'Key B', reason: 'quota exhausted' });
    return originalStage3(...args);
  };
  await assert.rejects(
    () => runV2S1S5Orchestration({
      ownerUid: 'owner-1',
      projectId: project.project.project_id,
      byok: harness.byok,
      repo: harness.repo,
      signal: abort.signal,
    }, {
      ...harness.dependencies,
      stageRunners: runners,
      onWorkflowPoolEvent: (listener) => { emitPoolEvent = listener; },
    }),
    { name: 'AbortError' },
  );
  assert.deepEqual(order, ['S2', 'S3']);
  assert.equal(harness.read().v2Pipeline?.status, 'cancelled');
  assert.equal(harness.read().v2Pipeline?.keyRotations?.length, 1);
  assert.equal(harness.read().v2Pipeline?.callBudget?.used, 4);
  assert.ok(harness.checkpoints.some((entry) => entry.status === 'CANCELLED'));
});

test('stage error persists rotation telemetry and budget in the failed checkpoint', async () => {
  const project = makeProject();
  const order: string[] = [];
  const harness = makeHarness(project, makeRunners(order));
  harness.byok.s1S5CallBudget = { used: 9 };
  let emitPoolEvent: ((event: WorkflowPoolEvent) => void) | undefined;
  const runners = makeRunners(order);
  runners.stage2 = async () => {
    emitPoolEvent?.({ type: 'key_rotated', fromKeyName: 'Key A', toKeyName: 'Key B', reason: 'HTTP 429' });
    throw new Error('fixture stage failure');
  };
  await assert.rejects(
    () => runV2S1S5Orchestration({
      ownerUid: 'owner-1',
      projectId: project.project.project_id,
      byok: harness.byok,
      repo: harness.repo,
    }, {
      ...harness.dependencies,
      stageRunners: runners,
      onWorkflowPoolEvent: (listener) => { emitPoolEvent = listener; },
    }),
    /fixture stage failure/,
  );
  assert.equal(harness.read().v2Pipeline?.status, 'failed');
  assert.equal(harness.read().v2Pipeline?.keyRotations?.length, 1);
  assert.equal(harness.read().v2Pipeline?.callBudget?.used, 9);
  assert.ok(harness.checkpoints.some((entry) => entry.status === 'ERROR'));
});

test('direct orchestration rejects legacy schema v0 and migration-review-required Blueprints before generation', async () => {
  for (const defect of ['legacy-v0', 'migration-review'] as const) {
    const project = makeProject();
    if (defect === 'legacy-v0') delete (project.story_blueprint as StoryBlueprintRecord).blueprint_schema_version;
    else (project.story_blueprint as StoryBlueprintRecord).migration_review_required = true;
    const order: string[] = [];
    const harness = makeHarness(project, makeRunners(order));
    await assert.rejects(() => runV2S1S5Orchestration({ ownerUid: 'owner-1', projectId: project.project.project_id, byok: harness.byok, repo: harness.repo }, harness.dependencies), /Blueprint schema\/migration review or pointer integrity gate failed/);
    assert.deepEqual(order, [], `${defect} must block before any stage runner`);
  }
});

test('legacy project records remain readable when V2 fields are absent', () => {
  const legacy = makeProject();
  delete (legacy as Partial<NovelProject>).v2Pipeline;
  assert.equal(legacy.v2Pipeline, undefined);
  assert.deepEqual(legacy.scenes, []);
  assert.deepEqual(legacy.shots, []);
});


test('orchestrator smoke fixtures pass the real S2-S5 validators with explicit frame states', async () => {
  const jsonPath = 'v2-s1-s5-e2e-output.json';
  const markdownPath = 'v2-s1-s5-e2e-output.md';
  await Promise.all([rm(jsonPath, { force: true }), rm(markdownPath, { force: true })]);
  try {
    await runOrchestratorSmoke();
    const summary = JSON.parse(await readFile(jsonPath, 'utf8')) as {
      status: string;
      mode: string;
      aiCalls: number;
      v2Pipeline?: {
        chapters?: Array<{
          shots?: Array<{
            first_frame_state?: string;
            last_frame_state?: string;
          }>;
        }>;
      };
    };
    assert.equal(summary.status, 'PASS');
    assert.equal(summary.mode, 'orchestrator-smoke');
    assert.equal(summary.aiCalls, 0);
    const shot = summary.v2Pipeline?.chapters?.[0]?.shots?.[0];
    assert.ok(shot, 'smoke run must persist a Stage 5 shot');
    assert.equal(
      shot.first_frame_state,
      'Ko Min stands on the empty wooden jetty at dusk; the amber lantern is lit and the sealed note is hidden beneath its bracket.',
    );
    assert.equal(
      shot.last_frame_state,
      'Ko Min stands at the jetty edge with the sealed note secured in his inner shirt pocket; the amber lantern remains lit and the approaching ferry is visible across the river.',
    );
  } finally {
    await Promise.all([rm(jsonPath, { force: true }), rm(markdownPath, { force: true })]);
  }
});
