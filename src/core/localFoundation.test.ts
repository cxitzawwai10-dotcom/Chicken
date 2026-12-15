import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import type { NovelProject, SceneRecord, StoryInputForm, StoryIdeaItem, StoryConceptState } from './types';
import { pauseProcessRunInProject, type PipelineAiGenerators } from './autoPipeline';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially } from './testHelpers';
import { createEmptyProject } from './studioEngine';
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


/** Test-only live-generator boundary: deterministic fixtures injected through aiGenerators. */
function createTestAiGenerators() {
  const template = createProductionSampleStudioProject('AI_GENERATOR_FIXTURE');
  return {
    generateStoryIdeas: mock.fn<NonNullable<PipelineAiGenerators['generateStoryIdeas']>>((_project: NovelProject, hint?: string): StoryIdeaItem[] => [{
      idea_id: 'IDEA_TEST_001', title: hint?.trim() || 'The Yangon Film Mystery',
      genre: 'Mystery', main_theme: 'Truth and memory',
      core_premise: 'An archivist discovers a hidden truth inside an old film reel.',
      main_character_concept: 'A careful Yangon archivist',
      central_conflict: 'Uncovering the truth without destroying the evidence',
      unique_hook: 'A damaged film reel contains a second story',
      short_synopsis: 'An old film reel changes an archivist’s understanding of the past.',
      cinematic_appeal: 'Rain-soaked Yangon streets and amber-lit archives',
      setting_and_era: 'Yangon, 1998', planned_ending: 'The truth is revealed',
      is_favorite: true, approval_status: 'approved', source_tag: 'USER INPUT',
      created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
    }]),
    interpretStoryInput: mock.fn((input: StoryInputForm) => ({
      extracted_title: input.title || 'The Yangon Film Mystery',
      extracted_genres: input.genre ? [input.genre] : ['Mystery'],
      extracted_setting: input.setting_and_era || 'Yangon, 1998',
      extracted_themes: input.theme ? [input.theme] : ['Truth and memory'],
      extracted_characters: input.main_characters ? [input.main_characters] : ['Ko Thet Naing'],
      extracted_conflict: input.central_conflict || 'Uncovering the truth',
      extracted_ending: input.planned_ending || 'The truth is revealed',
      user_defined_facts: [], ai_suggestions: [], contradictions_detected: [],
      initial_story_concept: input.raw_idea || 'An archivist discovers a hidden truth.',
      missing_information_report: [], validated_at: '2026-12-01T00:00:00.000Z',
    })),
    generateStoryConcept: mock.fn<NonNullable<PipelineAiGenerators['generateStoryConcept']>>((project: NovelProject): StoryConceptState => ({
      concept_summary: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      logline: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      target_tone: project.story_input.tone_and_pov || 'Cinematic literary mystery',
      visual_direction: 'Rain-soaked Yangon streets and warm amber practical lighting',
      approval_status: 'approved', rejection_reason: null, source_tag: 'USER INPUT',
      updated_at: '2026-12-01T00:00:00.000Z',
    })),
    generateFullStoryBlueprint: mock.fn<NonNullable<PipelineAiGenerators['generateFullStoryBlueprint']>>((project: NovelProject): BlueprintPayloadInput => {
      const seeded = structuredClone(project);
      const storyConfig = seeded.my_own_story_config;
      assert.ok(storyConfig);
      if (seeded.characters.length === 0) {
        const profiles = storyConfig.characters_config.profiles;
        seeded.characters = profiles.length > 0
          ? profiles.map((profile, index) => ({
              character_id: profile.profile_id || 'CHAR_TEST_' + (index + 1),
              character_name: profile.name || 'Test Character ' + (index + 1),
              identity: {
                age: profile.age || null, role: 'protagonist',
                appearance: profile.appearance || 'A consistent, recognizable appearance',
                personality: profile.personality || 'Observant and determined',
                backstory: profile.background || 'A local archivist',
                speech_pattern: 'Measured Burmese dialogue',
                arc_goal: profile.character_arc || profile.goals_motivations || 'Discover the truth',
              },
              current_state: {
                location_id: null, location_name: 'Yangon', physical_condition: 'Healthy',
                emotional_condition: 'Focused', knowledge: [], relationships: [],
                possessions: [], clothing: 'Period-appropriate clothing',
              },
              state_history: [],
            }))
          : [{
              character_id: 'CHAR_TEST_001', character_name: 'Ko Thet Naing',
              identity: {
                age: '34', role: 'protagonist', appearance: 'Lean build with a calm expression',
                personality: 'Observant and determined', backstory: 'A Yangon archivist',
                speech_pattern: 'Measured Burmese dialogue', arc_goal: 'Discover the truth',
              },
              current_state: {
                location_id: null, location_name: 'Yangon', physical_condition: 'Healthy',
                emotional_condition: 'Focused', knowledge: [], relationships: [],
                possessions: [], clothing: 'Period-appropriate clothing',
              },
              state_history: [],
            }];
      }
      if (seeded.world.locations.length === 0) {
        const configuredLocations = storyConfig.world_building.locations;
        seeded.world.locations = configuredLocations.length > 0
          ? configuredLocations.map((location, index) => ({
              location_id: location.location_id || 'LOC_CONFIG_' + (index + 1),
              name: location.name,
              atmosphere: location.description || 'Atmospheric story location',
              visual_details: location.description || 'Consistent cinematic location details',
              story_significance: location.description || 'A location defined by the story configuration',
            }))
          : [{
              location_id: 'LOC_TEST_001', name: 'Yangon Film Archive',
              atmosphere: 'Quiet and atmospheric', visual_details: 'Old shelves and warm amber lamps',
              story_significance: 'The central evidence is preserved here',
            }];
      }
      if (seeded.chapter_outline.length === 0) {
        seeded.chapter_outline = [{
          chapter_id: 'CH_001', chapter_number: 1, title: 'The Old Film Reel',
          objective: 'Discover the first clue', key_turning_point: 'The reel contains an unexpected image',
          estimated_parts_count: 1,
          planned_parts: [{
            part_number: 1, title: 'The Archive', narrative_objective: 'Inspect the old film reel',
            expected_characters: seeded.characters.map((character) => character.character_name),
            location_id: seeded.world.locations[0]?.location_id ?? null,
          }],
          status: 'not_started', approval_status: 'pending_user_approval',
        }];
      }
      const blueprint = buildBlueprintFromProjectFields(seeded);
      return {
        main_story_info: {
          ...blueprint.main_story_info,
          art_visual_style: "Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.",
        }, story_structure: blueprint.story_structure,
        character_architecture: blueprint.character_architecture,
        world_building: blueprint.world_building, plot_architecture: blueprint.plot_architecture,
        ending_architecture: blueprint.ending_architecture, chapter_outlines: blueprint.chapter_outlines,
        source_tag: 'USER INPUT',
      };
    }),
    generateSingleChapterStreamed: mock.fn(async (project: NovelProject, chapterId: string) => {
      const character = project.characters[0]?.character_name || 'the archivist';
      const location = project.world.locations[0]?.name || 'Yangon';
      const prose = character + ' entered ' + location + ' and examined the old film reel. Each frame revealed another detail about the forgotten night. ';
      return {
        chapter_id: chapterId,
        title: project.chapter_outline.find((chapter) => chapter.chapter_id === chapterId)?.title,
        novel_text: prose.repeat(12),
        chapter_summary: 'The archivist discovers the first clue in the old film reel.',
        chapter_ending: 'A hidden image reveals the next step.',
      };
    }),
    convertChapterToScenes: mock.fn((project: NovelProject, chapterId: string) => {
      const partId = project.chapters.find((chapter) => chapter.chapter_id === chapterId)?.parts[0]?.part_id ?? (chapterId + '_PART_001');
      return template.scenes.map((scene) => ({
        ...scene,
        source_chapter_id: chapterId,
        source_part_id: partId,
        characters: project.characters.slice(0, 2).map((character) => character.character_name),
      }));
    }),
    generateShotsForScene: mock.fn((_project: NovelProject, scene: SceneRecord) =>
      template.shots.filter((shot) => shot.scene_id === scene.scene_id)
        .map((shot) => ({ ...shot, scene_id: scene.scene_id }))
    ),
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

  // Edit template -> version increments -> prior version preserved in history
  const updatedTpl = engine.updateTemplate(
    'box1_first_frame',
    'CUSTOM_HEADER :: {{BASE_FRAME}} :: {{LOCATION}}'
  );
  assert.equal(updatedTpl.version, 2);
  assert.equal(updatedTpl.isCustom, true);

  const secondBuild = engine.assembleShotThreeBoxes(project, syntheticShot, syntheticScene);
  assert.equal(
    secondBuild.box1FirstFrame,
    'CUSTOM_HEADER :: Opening shot in rainy shophouse :: Rainy Shophouse'
  );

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
  assert.ok(codes.has('DANGLING_SCENE_CHAPTER_REF'));
  assert.ok(codes.has('DANGLING_SHOT_SCENE_REF'));
  assert.ok(codes.has('INCOMPLETE_THREE_BOX_PROMPT'));
  assert.ok(codes.has('SHOT_SEQUENCE_GAP'));

  const missingChapterProject = structuredClone(project);
  missingChapterProject.scenes[0].source_chapter_id = '';
  const missingChapterReport = checker.auditProject(missingChapterProject);
  assert.ok(missingChapterReport.findings.some((finding) => finding.code === 'MISSING_SCENE_CHAPTER_REF'));
});

test('LocalProcessingEngine enforces full Process 01 -> Human Approval Snapshot -> Process 02 isolation, checkpoints, rollback, and inactive Cloud AI', async () => {
  const initial = createEmptyProject('PROJECT_E2E_01', 'End-to-End Local Story');
  const repo = new InMemoryProjectRepository([initial]);
  const engine = new LocalProcessingEngine({ repository: repo });

  // Cloud AI gateway must remain strictly inactive in Phase 1
  assert.equal(engine.cloudGateway.status, CLOUD_AI_PHASE_STATUS);
  await assert.rejects(
    () => engine.cloudGateway.dispatchNovelGeneration(initial),
    CloudIntegrationDeferredError
  );

  // Rollback point before Process 01
  const rbpInitial = engine.createRollbackPoint(initial, 'clean_initial');

  // Process 02 must be blocked before Process 01 human approval
  await assert.rejects(
    () => engine.runProcess02(initial, { stepDelayMs: 0 }),
    /human-approved chapter|approved novel snapshot/i
  );

  // Run Process 01 Blueprint stage independently (stops at AWAITING_USER_APPROVAL; Process 02 stays IDLE)
  const aiGenerators = createTestAiGenerators();
  const bpRes = await engine.runProcess01(initial, {
    stepDelayMs: 0,
    aiGenerators,
    topicHint: 'A clockmaker uncovers lost memories in old Yangon',
    });
  assert.equal(bpRes.awaitingUserApproval, true);
  assert.equal(bpRes.project.process_architecture?.process_01_run?.status, 'AWAITING_USER_APPROVAL');
  assert.equal(bpRes.project.process_architecture?.process_02_run?.status, 'IDLE');
  // Complete Blueprint Approval + Single-Chapter steps sequentially in V5
  const p1Res = await runV5BlueprintAndChaptersSequentially(initial, {
    stepDelayMs: 0,
    aiGenerators,
    topicHint: 'A clockmaker uncovers lost memories in old Yangon',
    });

  // Checkpoint resume planner checks AWAITING_USER_APPROVAL safely
  const awaitPlan = engine.checkpointEngine.planResume(p1Res.project, 'process_01');
  assert.equal(awaitPlan.canResume, false);

  // Seal explicit human approval -> immutable snapshot minted & digest verified
  const approvedProject = await engine.approveNovelAndSealSnapshot(
    p1Res.project,
    'Approved locally via LocalProcessingEngine'
  );
  const sealedSnap = approvedProject.process_architecture?.process_02_source_snapshot;
  assert.ok(sealedSnap);
  assert.equal(engine.dataManager.verifySnapshotDigest(sealedSnap), true);
  assert.equal(approvedProject.process_architecture?.process_01_run?.status, 'COMPLETED');

  // Verify sealed frozen wrapper prevents accidental mutation
  const frozenCopy = engine.dataManager.sealApprovedNovelSnapshot(approvedProject);
  assert.equal(Object.isFrozen(frozenCopy), true);
  assert.equal(Object.isFrozen(frozenCopy.chapters), true);

  // Execute Process 02 independently -> Stage 7-16 produce 3-box shots exclusively for CH_001
  const p2Res = await engine.runProcess02(approvedProject, {
    aiGenerators,
    chapterId: 'CH_001',
    stepDelayMs: 0,
    });
  assert.equal(p2Res.completed, true);
  assert.equal(p2Res.project.process_architecture?.process_02_run?.status, 'COMPLETED');
  assert.equal(p2Res.project.process_architecture?.process_02_run?.selected_chapter_id, 'CH_001');
  assert.ok(p2Res.project.shots.length > 0);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  assert.notEqual(
    p2Res.project.process_architecture?.process_01_run?.run_id,
    p2Res.project.process_architecture?.process_02_run?.run_id
  );

  // Local PromptAssembly & Rule Continuity Audit succeed on produced project
  const assembledPkg = await engine.assembleProjectPrompts(p2Res.project, {
    chapterId: 'CH_001',
  });
  assert.equal(assembledPkg.shotCount, p2Res.project.shots.length);
  assert.equal(assembledPkg.promptBoxesCount, p2Res.project.shots.length * 3);

  const auditAfter = await engine.runContinuityAudit(p2Res.project);
  assert.equal(auditAfter.criticalCount, 0);
  assert.equal(auditAfter.passed, true);

  // Pause & checkpoint planning check on synthetic running state
  const simulatedRunning = structuredClone(approvedProject);
  simulatedRunning.process_architecture!.process_02_run!.status = 'RUNNING';
  simulatedRunning.process_architecture!.process_02_run!.current_stage_id = 'breaking_down_scenes';
  simulatedRunning.process_architecture!.process_02_run!.current_stage_number = 8;
  const pausedState = pauseProcessRunInProject(simulatedRunning, 'process_02');
  const p2ResumePlan = engine.checkpointEngine.planResume(pausedState, 'process_02');
  assert.equal(p2ResumePlan.canResume, true);
  assert.ok(p2ResumePlan.checkpointId);

  // Rollback restores initial state cleanly
  const restored = await engine.restoreRollbackPoint('PROJECT_E2E_01', rbpInitial.rollbackId);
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

test('auditSixLayerStoryMemory inspects all 6 existing memory layers and buildInternalStageWorkspaces/evaluateDownstreamEditImpact protect downstream outputs', async () => {
  const project = createEmptyProject('PROJECT_MEM_WS', 'Memory & Workspace Test');
  const engine = new LocalProcessingEngine({
    repository: new InMemoryProjectRepository([project]),
  });

  // Clean workspaces before any chapters/scenes/shots exist
  const initialWorkspaces = buildInternalStageWorkspaces(project);
  assert.equal(initialWorkspaces.length, 6);
  assert.deepEqual(
    initialWorkspaces.map((w) => w.id),
    ['architect', 'novel', 'bible', 'screenplay', 'scenes', 'shots']
  );
  assert.equal(evaluateDownstreamEditImpact(project, 'bible').requiresConfirmation, false);

  // Produce novel + approve snapshot + run Process 02 -> guarded confirmation must trigger
  const aiGenerators = createTestAiGenerators();
  const p1 = await runV5BlueprintAndChaptersSequentially(project, { stepDelayMs: 0, aiGenerators });
  const approved = await engine.approveNovelAndSealSnapshot(p1.project);
  const p2 = await engine.runProcess02(approved, {
    aiGenerators,
    chapterId: 'CH_001',
    stepDelayMs: 0,
    });

  const memReport = auditSixLayerStoryMemory(p2.project);
  assert.equal(memReport.layers.length, 6);
  assert.equal(memReport.criticalCount, 0);

  // Inject an orphan dynamic character state to verify Layer 3 catches conflicts
  const corrupted = structuredClone(p2.project);
  corrupted.story_memory.character_states.push({
    character_id: 'CHAR_GHOST',
    character_name: 'Ghost',
    identity: {
      age: null,
      role: 'Unknown',
      appearance: '',
      personality: '',
      backstory: '',
      speech_pattern: '',
      arc_goal: '',
    },
    current_state: {
      location_id: null,
      location_name: 'Nowhere',
      physical_condition: 'Unknown',
      emotional_condition: 'Neutral',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: '',
    },
    state_history: [],
  });
  const corruptedReport = auditSixLayerStoryMemory(corrupted);
  assert.equal(corruptedReport.overallStatus, 'failed');
  assert.ok(corruptedReport.criticalCount >= 1);

  const impactBible = evaluateDownstreamEditImpact(p2.project, 'bible', {
    characters: p2.project.characters,
  });
  assert.equal(impactBible.requiresConfirmation, true);
  assert.ok(impactBible.affectedRecords.length >= 2);

  // Simulate active Process 02 running -> screenplay/scenes/shots become read_only
  const runningP2 = structuredClone(p2.project);
  runningP2.process_architecture!.process_02_run!.status = 'RUNNING';
  const runningImpact = evaluateDownstreamEditImpact(runningP2, 'shots', {
    shots: runningP2.shots,
  });
  assert.equal(runningImpact.blockedReadOnly, true);
});
