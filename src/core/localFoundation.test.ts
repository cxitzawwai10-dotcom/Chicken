import assert from 'node:assert/strict';
import test from 'node:test';
import { pauseProcessRunInProject } from './autoPipeline';
import { createCompleteSampleStudioProject, createEmptyProject } from './studioEngine';
import {
  auditSixLayerStoryMemory,
  buildInternalStageWorkspaces,
  CacheManager,
  CLOUD_AI_PHASE_STATUS,
  CloudIntegrationDeferredError,
  DEFAULT_HARDWARE_TARGET_PROFILE,
  DEFAULT_LOCAL_RESOURCE_CONTROLS,
  evaluateDownstreamEditImpact,
  InactiveCloudAIGateway,
  InMemoryProjectRepository,
  LocalProcessingEngine,
  ProjectDataManager,
  PromptAssemblyEngine,
  ProtectedDataCacheError,
  ResourceMonitor,
  RuleBasedContinuityChecker,
  TaskCancelledError,
  TaskScheduler,
  validateLocalResourceControls,
  type TelemetrySample,
} from './localFoundation';

function makeSample(overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    runtime: 'android-webview',
    usedHeapMb: 220,
    heapLimitMb: 1152,
    freeSystemRamMb: 5200,
    totalSystemRamMb: 12288,
    cpuCores: 8,
    freeStorageMb: 90000,
    batteryLevelPercent: 85,
    isCharging: false,
    thermalState: 'nominal',
    sampledAt: new Date().toISOString(),
    ...overrides,
  };
}

test('ResourceMonitor enforces conservative Snapdragon 8 Elite Gen 5 memory budget and scales throttling dynamically', async () => {
  let currentSample = makeSample();
  const monitor = new ResourceMonitor({}, () => currentSample);

  const profile = monitor.getHardwareTargetProfile();
  assert.equal(profile.socModel, 'Snapdragon 8 Elite Gen 5');
  assert.equal(profile.osTarget, 'Android 16');
  assert.equal(profile.totalSystemRamMb, 12288);
  assert.equal(profile.totalInternalStorageGb, 264);
  // Conservatively capped far below 12GB
  assert.ok(profile.hardHeapBudgetMb < 2048);

  const normalHealth = await monitor.sampleHealth();
  assert.equal(normalHealth.executionProfile.throttleLevel, 'normal');
  assert.equal(normalHealth.executionProfile.allowBackgroundTasks, true);
  assert.ok(normalHealth.executionProfile.concurrencyLimit >= 2);

  // Moderate: fair thermal or low battery (<=25% discharging)
  currentSample = makeSample({ thermalState: 'fair', batteryLevelPercent: 22, isCharging: false });
  const moderateHealth = await monitor.sampleHealth();
  assert.equal(moderateHealth.executionProfile.throttleLevel, 'moderate');
  assert.ok(moderateHealth.executionProfile.yieldIntervalMs > 0);

  // Constrained: serious thermal or >=78% app heap pressure
  currentSample = makeSample({ thermalState: 'serious', usedHeapMb: 940 });
  const constrainedHealth = await monitor.sampleHealth();
  assert.equal(constrainedHealth.executionProfile.throttleLevel, 'constrained');
  assert.equal(constrainedHealth.executionProfile.concurrencyLimit, 1);
  assert.equal(constrainedHealth.executionProfile.allowBackgroundTasks, false);

  // Critical: >=92% heap pressure or critical thermal
  currentSample = makeSample({ thermalState: 'critical', usedHeapMb: 1090 });
  const criticalHealth = await monitor.sampleHealth();
  assert.equal(criticalHealth.executionProfile.throttleLevel, 'critical');
  assert.equal(criticalHealth.executionProfile.shouldPauseNonEssential, true);
  assert.equal(criticalHealth.executionProfile.concurrencyLimit, 1);
});

test('CacheManager bounds transient entries via LRU, rejects protected durable keys, and never touches ProjectDataManager', async () => {
  const cache = new CacheManager({ maxBytes: 12 * 1024 });
  const repo = new InMemoryProjectRepository([
    createEmptyProject('PROJECT_CACHE_01', 'Cache Isolation Story'),
  ]);
  const dataManager = new ProjectDataManager(repo);

  assert.throws(
    () => cache.set('novel_project:PROJECT_CACHE_01', { secret: true }),
    ProtectedDataCacheError
  );
  assert.throws(
    () => cache.set('approved_snapshot:SNAP_01', { chapters: [] }),
    ProtectedDataCacheError
  );

  // Fill transient cache beyond maxBytes to verify deterministic LRU eviction
  const payload = 'x'.repeat(1800); // ~3.6KB serialized
  cache.set('audit:1', payload, { namespace: 'continuity_audit', projectId: 'PROJECT_CACHE_01' });
  cache.set('audit:2', payload, { namespace: 'continuity_audit', projectId: 'PROJECT_CACHE_01' });
  cache.set('audit:3', payload, { namespace: 'continuity_audit', projectId: 'PROJECT_CACHE_01' });
  // Access audit:1 so it stays MRU before inserting audit:4
  assert.equal(cache.get('audit:1'), payload);
  cache.set('audit:4', payload, { namespace: 'continuity_audit', projectId: 'PROJECT_CACHE_01' });

  const stats = cache.getStats();
  assert.ok(stats.usedBytes <= stats.maxBytes);
  assert.ok(stats.evictions >= 1);
  assert.equal(stats.protectedRejections, 2);

  cache.clear();
  const intactProject = await dataManager.getProject('PROJECT_CACHE_01');
  assert.ok(intactProject);
  assert.equal(intactProject.project.title, 'Cache Isolation Story');
});

test('TaskScheduler respects priority ordering, sequential isolation, cooperative yielding, and cancellation', async () => {
  const monitor = new ResourceMonitor({}, () => makeSample());
  await monitor.sampleHealth();
  const scheduler = new TaskScheduler({ resourceMonitor: monitor, concurrencyCap: 1 });

  const executionOrder: string[] = [];
  scheduler.pause();

  const tLow = scheduler.enqueue({
    name: 'background-task',
    priority: 'background',
    mode: 'sequential',
    execute: async (ctx) => {
      await ctx.yieldToMainThread();
      executionOrder.push('background');
      return 'bg';
    },
  });
  const tCrit = scheduler.enqueue({
    name: 'critical-task',
    priority: 'critical',
    mode: 'sequential',
    execute: async (ctx) => {
      await ctx.yieldToMainThread();
      executionOrder.push('critical');
      return 'crit';
    },
  });
  const tCancel = scheduler.enqueue({
    name: 'to-be-cancelled',
    priority: 'normal',
    mode: 'sequential',
    execute: async () => {
      executionOrder.push('cancelled');
      return 'nope';
    },
  });

  assert.equal(scheduler.cancelTask(tCancel.taskId), true);
  scheduler.resume();

  await assert.rejects(tCancel.promise, TaskCancelledError);
  assert.equal(await tCrit.promise, 'crit');
  assert.equal(await tLow.promise, 'bg');
  assert.deepEqual(executionOrder, ['critical', 'background']);
  assert.equal(scheduler.getStats().cancelledCount, 1);
});

test('PromptAssemblyEngine supports editable templates, preserves version history, and performs zero AI calls', async () => {
  const project = createEmptyProject('PROJECT_PROMPT_01', 'Prompt Assembly Story');
  const engine = new PromptAssemblyEngine();

  const tplBefore = engine.getTemplate('box1_first_frame');
  assert.equal(tplBefore.version, 1);
  assert.equal(tplBefore.isCustom, false);

  const syntheticShot = {
    shot_id: 'SHOT_001',
    scene_id: 'SCENE_001',
    character_ids: ['CHAR_AUNG_MIN'],
    character_identity_lock: '[CHAR_AUNG_MIN] Aung Min: fixed face, short hair, dark jacket; VOICE LOCK: low pitch, warm timbre, measured pace.',
    shot_number: 1,
    shot_duration: '5s',
    shot_type: 'Medium Close-Up',
    camera_angle: 'Eye-level',
    camera_movement: 'Slow Push-In',
    lens: '35mm',
    composition: 'Rule of thirds',
    character_position: 'Center-left by lantern',
    character_action: 'Holds an antique brass key',
    facial_expression: 'Determined',
    environment: 'Rainy Shophouse',
    lighting: 'Warm amber lantern light',
    color_palette: 'Amber and slate blue',
    first_frame_prompt: 'Opening shot in rainy shophouse',
    last_frame_prompt: 'Closing tight frame on the brass key',
    motion_prompt: 'Camera pushes slowly as character lifts key',
    dialogue: '',
    voice_direction: 'Natural whisper',
    sound_effects: 'Rain on tin roof',
    ambient_sound: 'Distant thunder',
    background_music: 'Low strings',
    negative_prompt: 'blurry, extra fingers',
    continuity_notes: 'Lantern stays lit on left table',
    updated_at: new Date().toISOString(),
  };
  const syntheticScene = {
    scene_id: 'SCENE_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Lantern Discovery',
    location: 'Rainy Shophouse',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'NIGHT' as const,
    characters: ['Aung Min'],
    action: 'Discovers key inside drawer.',
    dialogue: [],
    emotional_tone: 'Suspenseful',
    scene_description: 'Dim rainy room.',
    approval_status: 'approved' as const,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const firstBuild = engine.assembleShotThreeBoxes(project, syntheticShot, syntheticScene);
  assert.ok(firstBuild.box1FirstFrame.includes('Opening shot in rainy shophouse'));
  assert.ok(firstBuild.box1FirstFrame.includes('CHARACTER IDENTITY LOCK'));
  assert.ok(firstBuild.box1FirstFrame.includes('[CHAR_AUNG_MIN] Aung Min'));
  assert.ok(firstBuild.box2LastFrame.includes('CHARACTER IDENTITY LOCK'));
  assert.ok(firstBuild.box2LastFrame.includes('VOICE LOCK'));

  // Edit template -> version increments -> prior version preserved in history
  const updatedTpl = engine.updateTemplate(
    'box1_first_frame',
    'CUSTOM_HEADER :: {{BASE_FRAME}} :: {{LOCATION}}'
  );
  assert.equal(updatedTpl.version, 2);
  assert.equal(updatedTpl.isCustom, true);

  const secondBuild = engine.assembleShotThreeBoxes(project, syntheticShot, syntheticScene);
  assert.ok(secondBuild.box1FirstFrame.startsWith('CUSTOM_HEADER ::'));
  assert.ok(secondBuild.box1FirstFrame.includes('Opening shot in rainy shophouse'));
  assert.ok(secondBuild.box1FirstFrame.includes('CHARACTER IDENTITY LOCK'));
  assert.ok(secondBuild.box1FirstFrame.includes('Rainy Shophouse'));

  const history = engine.getVersionHistory('SHOT_001');
  assert.equal(history.length, 2);
  assert.equal(history[0].templateVersion, 2);
  assert.equal(history[1].templateVersion, 1);
  assert.notEqual(history[0].boxes?.box1FirstFrame, history[1].boxes?.box1FirstFrame);
});

test('RuleBasedContinuityChecker reports missing characters, locations, shot gaps, and prompt defects without mutating project', () => {
  const project = createEmptyProject('PROJECT_AUDIT_01', 'Continuity Audit Story');
  project.scenes.push({
    scene_id: 'SCENE_X',
    scene_number: 1,
    source_chapter_id: 'CH_MISSING',
    source_part_id: null,
    scene_title: 'Mysterious Alley',
    location: '',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: ['Ghost Character'],
    action: 'Walks into fog.',
    dialogue: [],
    emotional_tone: 'Tense',
    scene_description: 'Foggy alley.',
    approval_status: 'draft',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  project.characters.push({
    character_id: 'CHAR_1',
    character_name: 'Nandar',
    identity: {
      age: '24',
      role: 'Protagonist',
      appearance: '',
      personality: 'Resilient',
      backstory: 'Archivist',
      speech_pattern: 'Calm',
      arc_goal: 'Protect archive',
    },
    current_state: {
      location_id: null,
      location_name: 'Archive',
      physical_condition: 'Healthy',
      emotional_condition: 'Focused',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: '',
    },
    state_history: [],
  });
  project.shots.push({
    shot_id: 'SHOT_99',
    scene_id: 'SCENE_NONEXISTENT',
    shot_number: 3,
    shot_duration: '4s',
    shot_type: 'Wide Shot',
    camera_angle: 'Eye-level',
    camera_movement: 'Static',
    lens: '24mm',
    composition: 'Wide',
    character_position: 'Center',
    character_action: 'Stands',
    facial_expression: 'Neutral',
    environment: '',
    lighting: 'Dim',
    color_palette: 'Muted',
    first_frame_prompt: '',
    last_frame_prompt: 'Ends',
    motion_prompt: 'Moves',
    dialogue: '',
    voice_direction: 'Natural',
    sound_effects: 'Wind',
    ambient_sound: 'City',
    background_music: 'Pad',
    negative_prompt: 'blurry',
    continuity_notes: '',
    updated_at: new Date().toISOString(),
  });

  const beforeSnapshot = JSON.stringify(project);
  const checker = new RuleBasedContinuityChecker();
  const report = checker.auditProject(project);

  // Strictly non-destructive
  assert.equal(JSON.stringify(project), beforeSnapshot);
  assert.equal(report.passed, false);
  assert.ok(report.criticalCount >= 3);
  const codes = new Set(report.findings.map((f) => f.code));
  assert.ok(codes.has('MISSING_SCENE_LOCATION'));
  assert.ok(codes.has('UNKNOWN_SCENE_CHARACTER'));
  assert.ok(codes.has('DANGLING_SHOT_SCENE_REF'));
  assert.ok(codes.has('INCOMPLETE_THREE_BOX_PROMPT'));
  assert.ok(codes.has('SHOT_SEQUENCE_GAP'));
});

test('LocalProcessingEngine blocks AI generation without a real API key and retains rollback controls', async () => {
  const initial = createEmptyProject('PROJECT_E2E_01', 'End-to-End Local Story');
  const engine = new LocalProcessingEngine({ repository: new InMemoryProjectRepository([initial]) });
  assert.equal(engine.cloudGateway.status, CLOUD_AI_PHASE_STATUS);
  await assert.rejects(
    () => engine.cloudGateway.dispatchNovelGeneration(initial),
    CloudIntegrationDeferredError
  );
  const rollback = engine.createRollbackPoint(initial, 'clean_initial');
  await assert.rejects(
    () => engine.runProcess02(initial, { stepDelayMs: 0 }),
    /human-approved chapter|approved novel snapshot/i
  );
  await assert.rejects(
    () => engine.runProcess01(initial, {
      stepDelayMs: 0,
      topicHint: 'A clockmaker uncovers lost memories in old Yangon',
    }),
    (error: unknown) =>
      Boolean(error && typeof error === 'object' && 'code' in error &&
        (error as { code?: unknown }).code === 'MISSING_API_KEY')
  );
  const restored = await engine.restoreRollbackPoint('PROJECT_E2E_01', rollback.rollbackId);
  assert.equal(restored.chapters.length, 0);
  assert.equal(restored.shots.length, 0);
});

test('validateLocalResourceControls enforces bounds and LocalProcessingEngine applies controls and transient cache cleanup safely', async () => {
  const valid = validateLocalResourceControls({
    workerConcurrency: 3,
    throttleMode: 'moderate',
    softHeapBudgetMb: 512,
    hardHeapBudgetMb: 1024,
    cacheLimitMb: 64,
    allowBackgroundTasks: false,
    backgroundConcurrencyCap: 2,
    pauseBackgroundOnLowBattery: true,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);

  const invalid = validateLocalResourceControls({
    workerConcurrency: 9,
    softHeapBudgetMb: 1200,
    hardHeapBudgetMb: 800,
    cacheLimitMb: 4,
    backgroundConcurrencyCap: 10,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 4);

  const project = createEmptyProject('PROJECT_CTRL_01', 'Controls Test');
  const engine = new LocalProcessingEngine({
    repository: new InMemoryProjectRepository([project]),
  });

  const applied = engine.updateResourceControls({
    workerConcurrency: 1,
    throttleMode: 'constrained',
    cacheLimitMb: 32,
    allowBackgroundTasks: false,
    backgroundConcurrencyCap: 1,
  });
  assert.equal(applied.valid, true);

  const status = await engine.getHealthStatus();
  assert.equal(status.resourceControls.workerConcurrency, 1);
  assert.equal(status.resourceControls.throttleMode, 'constrained');
  assert.equal(status.resourceControls.allowBackgroundTasks, false);
  assert.equal(status.cacheStats.maxBytes, 32 * 1024 * 1024);

  engine.cacheManager.set('prompt_preview:p1', { ok: true }, { namespace: 'prompt_preview', projectId: 'PROJECT_CTRL_01' });
  assert.equal(engine.cacheManager.getStats().entriesCount, 1);
  const cleared = engine.clearCache();
  assert.equal(cleared.clearedCount, 1);
  assert.equal(engine.cacheManager.getStats().entriesCount, 0);
  assert.deepEqual(DEFAULT_LOCAL_RESOURCE_CONTROLS.workerConcurrency, 2);
});

test('RuleBasedContinuityChecker checks world, position, action, camera transitions and sets navigation targets', () => {
  const project = createEmptyProject('PROJECT_CONT_NAV', 'World & Shot Continuity');
  project.world.locations.push({
    location_id: 'LOC_1',
    name: '',
    visual_details: '',
    atmosphere: '',
    story_significance: '',
  });
  project.scenes.push({
    scene_id: 'SCENE_1',
    scene_number: 1,
    source_chapter_id: 'CH_1',
    source_part_id: null,
    scene_title: 'Pagoda Courtyard',
    location: 'Old Pagoda',
    interior_or_exterior: 'EXT',
    day_or_night: 'DAY',
    characters: [],
    action: 'Walks in.',
    dialogue: [],
    emotional_tone: 'Calm',
    scene_description: 'Sunlight on stone.',
    approval_status: 'approved',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  project.shots.push({
    shot_id: 'SHOT_1',
    scene_id: 'SCENE_1',
    shot_number: 1,
    shot_duration: '4s',
    shot_type: 'Wide Shot',
    camera_angle: '',
    camera_movement: '',
    lens: '24mm',
    composition: 'Wide',
    character_position: '',
    character_action: '',
    facial_expression: 'Focused',
    environment: 'Courtyard',
    lighting: 'Daylight',
    color_palette: 'Gold',
    first_frame_prompt: 'First',
    last_frame_prompt: 'Last',
    motion_prompt: 'Move',
    dialogue: '',
    voice_direction: 'Natural',
    sound_effects: 'Breeze',
    ambient_sound: 'Birds',
    background_music: 'Soft flute',
    negative_prompt: 'blurry',
    continuity_notes: '',
    updated_at: new Date().toISOString(),
  });

  const checker = new RuleBasedContinuityChecker();
  const report = checker.auditProject(project);
  const codes = new Set(report.findings.map((f) => f.code));
  assert.ok(codes.has('INCOMPLETE_WORLD_LOCATION'));
  assert.ok(codes.has('MISSING_SHOT_CHARACTER_POSITION'));
  assert.ok(codes.has('MISSING_SHOT_ACTION'));
  assert.ok(codes.has('MISSING_SHOT_CAMERA_SETUP'));

  const shotFinding = report.findings.find((f) => f.code === 'MISSING_SHOT_CAMERA_SETUP');
  assert.equal(shotFinding?.navigationSection, 'shots');
  assert.equal(shotFinding?.sceneId, 'SCENE_1');

  const worldFinding = report.findings.find((f) => f.code === 'INCOMPLETE_WORLD_LOCATION');
  assert.equal(worldFinding?.navigationSection, 'bible');
});

test('auditSixLayerStoryMemory inspects all 6 layers and workspace impact protects downstream outputs', () => {
  const emptyProject = createEmptyProject('PROJECT_MEM_WS', 'Memory & Workspace Test');
  const initialWorkspaces = buildInternalStageWorkspaces(emptyProject);
  assert.equal(initialWorkspaces.length, 6);
  assert.deepEqual(
    initialWorkspaces.map((w) => w.id),
    ['architect', 'novel', 'bible', 'screenplay', 'scenes', 'shots']
  );
  assert.equal(evaluateDownstreamEditImpact(emptyProject, 'bible').requiresConfirmation, false);

  const sample = createCompleteSampleStudioProject('PROJECT_MEM_WS_SAMPLE');
  const memReport = auditSixLayerStoryMemory(sample);
  assert.equal(memReport.layers.length, 6);
  assert.equal(memReport.criticalCount, 0);

  const corrupted = structuredClone(sample);
  corrupted.story_memory.character_states.push({
    character_id: 'CHAR_GHOST',
    character_name: 'Ghost',
    identity: {
      age: null, role: 'Unknown', appearance: '', personality: '',
      backstory: '', speech_pattern: '', arc_goal: '',
    },
    current_state: {
      location_id: null, location_name: 'Nowhere', physical_condition: 'Unknown',
      emotional_condition: 'Neutral', knowledge: [], relationships: [],
      possessions: [], clothing: '',
    },
    state_history: [],
  });
  const corruptedReport = auditSixLayerStoryMemory(corrupted);
  assert.equal(corruptedReport.overallStatus, 'failed');
  assert.ok(corruptedReport.criticalCount >= 1);

  const impactBible = evaluateDownstreamEditImpact(sample, 'bible', {
    characters: sample.characters,
  });
  assert.equal(impactBible.requiresConfirmation, true);
  assert.ok(impactBible.affectedRecords.length >= 2);

  const runningP2 = structuredClone(sample);
  runningP2.process_architecture!.process_02_run!.status = 'RUNNING';
  const runningImpact = evaluateDownstreamEditImpact(runningP2, 'shots', {
    shots: runningP2.shots,
  });
  assert.equal(runningImpact.blockedReadOnly, true);
});

