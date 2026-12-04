import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatShotThreeBoxes,
  runCinematicProductionPipeline,
  type PipelineAiGenerators,
} from './autoPipeline';
import { buildMockStoryArchitecture, generateMockNovelPartWithValidation, generateMockStoryConcept, generateMockStoryIdeas, interpretMockStoryInput } from './mockAiEngine';
import { NativeSqliteRepository } from './storage/NativeSqliteRepository';
import {
  nativeApplyConceptNonAiAction,
  nativeApplyIdeaAction,
  nativeApplyPartNonAiAction,
  nativeApplySceneNonAiAction,
  nativeApplyScreenplayAction,
  nativeApplyShotNonAiAction,
  nativeApproveArchitecture,
  nativeApproveChapter,
  nativeCompleteNovelAction,
  nativeCreateProject,
  nativeExportNovel,
  nativeSaveProjectPatch,
} from './storage/nativeStudioService';
import type { NativeStoragePlugin } from './storage/NativeStoragePlugin';
import {
  applyPartDraft,
  approveChapterTransaction,
  createEmptyProject,
  rejectPartTransaction,
} from './studioEngine';
import type { NovelProject, SceneRecord, ShotRecord } from './types';
import {
  applyVisualStylePatchWithCompatibility,
  applyVisualStyleToShotRecord,
  buildGlobalVisualDirectionPrompt,
  createDefaultVisualStyleConfig,
  getArtStyleCompatibility,
  getCompatibleArtStyles,
} from './visualStyleConfig';

function makeMinimalMemoryStoragePlugin(): NativeStoragePlugin {
  const workspaces = new Map<string, unknown>();
  const projects = new Map<string, Map<string, NovelProject>>();
  return {
    async inspectOwnerNamespaces() { return { owners: [] }; },
    async getWorkspaceState({ ownerUid }) {
      return { state: (workspaces.get(ownerUid) as never) ?? null };
    },
    async saveWorkspaceState({ state }) {
      workspaces.set(state.owner_uid, structuredClone(state));
      return { state: structuredClone(state) };
    },
    async listProjects({ ownerUid }) {
      return { projects: Array.from(projects.get(ownerUid)?.values() ?? []).map((p) => structuredClone(p)) };
    },
    async getProject({ ownerUid, projectId }) {
      const hit = projects.get(ownerUid)?.get(projectId) ?? null;
      return { project: hit ? structuredClone(hit) : null };
    },
    async saveProjectAtomic({ ownerUid, project }) {
      if (!projects.has(ownerUid)) projects.set(ownerUid, new Map());
      projects.get(ownerUid)!.set(project.project.project_id, structuredClone(project));
      return { project: structuredClone(project) };
    },
    async deleteProject({ ownerUid, projectId }) {
      return { deleted: Boolean(projects.get(ownerUid)?.delete(projectId)) };
    },
    async getProjectChapters({ ownerUid, projectId }) {
      return { chapters: structuredClone(projects.get(ownerUid)?.get(projectId)?.chapters ?? []) };
    },
    async saveChapterPartAtomic({ ownerUid, projectId, chapterId, part }) {
      const p = projects.get(ownerUid)?.get(projectId);
      const ch = p?.chapters.find((c) => c.chapter_id === chapterId);
      if (ch) ch.parts.push(structuredClone(part));
      return { part };
    },
    async getProjectScenesAndShots({ ownerUid, projectId }) {
      const p = projects.get(ownerUid)?.get(projectId);
      return { scenes: structuredClone(p?.scenes ?? []), shots: structuredClone(p?.shots ?? []) };
    },
    async saveCheckpoint({ record }) {
      return { record };
    },
    async getLatestCheckpoint() {
      return { record: null };
    },
    async listCheckpoints() {
      return { records: [] };
    },
    async saveRevisionSnapshot({ record }) {
      return { record };
    },
    async listRevisionSnapshots() {
      return { records: [] };
    },
    async getAnimationReferenceLibrary() {
      return { library: null };
    },
    async saveAnimationReferenceLibrary({ ownerUid, library }) {
      return { record: { owner_uid: ownerUid, library, updated_at: '2026-11-27T00:00:00Z' } };
    },
    async saveBackupRecord({ manifest }) {
      return { manifest };
    },
    async listBackups() {
      return { backups: [] };
    },
    async getBackupRecord() {
      return { row: null };
    },
    async restoreProjectsAtomic({ activeProjectId }) {
      return { active_project_id: activeProjectId, projects_count: 0 };
    },
    async appendTelemetryEvent() {
      return;
    },
    async listTelemetryEvents() {
      return { events: [] };
    },
    async getStorageStats({ ownerUid }) {
      return {
        stats: {
          backend: 'sqlite_cipher',
          owner_uid: ownerUid,
          projects_count: 1,
          chapters_count: 0,
          parts_count: 0,
          scenes_count: 0,
          shots_count: 0,
          checkpoints_count: 0,
          backups_count: 0,
          backups_bytes: 0,
          has_animation_references: false,
        },
      };
    },
    async close() {},
  };
}

test('Step 6 Novel Workflow Regression [Mocked Integration]: Phase 1-4 full lifecycle, manual approval gates, 6-layer memory atomicity, version preservation, and single-chapter Process 02 isolation', async () => {
  const repo = new NativeSqliteRepository({ plugin: makeMinimalMemoryStoragePlugin() });
  const uid = 'uid_novel_tester';
  let proj = await nativeCreateProject(uid, repo, 'မိုးရိပ်မြို့');

  // 1. Story Input + Ideas + Concept + Input Profile
  proj = await nativeSaveProjectPatch(
    uid,
    proj.project.project_id,
    {
      story_input: {
        ...proj.story_input,
        title: 'မိုးရိပ်မြို့',
        genre: 'Mystery, Drama',
        raw_idea: '၁၉၉၈ ခုနှစ် ရန်ကုန်မြို့ဟောင်းတွင် မိုးညတစ်ည၌ ပျောက်ဆုံးသွားသော ဓာတ်ပုံဆရာကို ရှာဖွေခြင်း။',
        setting_and_era: '၁၉၉၈ ရန်ကုန်မြို့',
        main_characters: 'ကိုမင်းသန့် (စုံထောက်), မေသူ (သတင်းထောက်)',
        central_conflict: 'လျှို့ဝှက်ဖလင်လိပ်ကို ရှာဖွေရာမှ အန္တရာယ်နှင့် ရင်ဆိုင်ရခြင်း',
        planned_ending: 'ဖလင်လိပ်၏ အမှန်တရားကို ဖော်ထုတ်နိုင်ခြင်း',
        target_chapters: 2,
      },
    },
    repo
  );

  const ideas = generateMockStoryIdeas(proj, undefined, 0);
  proj = await nativeSaveProjectPatch(uid, proj.project.project_id, { novel_ideas: ideas }, repo);
  proj = await nativeApplyIdeaAction(uid, proj.project.project_id, ideas[0].idea_id, { action: 'FAVORITE' }, repo);
  assert.equal(proj.novel_ideas[0].is_favorite, true);
  proj = await nativeApplyIdeaAction(uid, proj.project.project_id, ideas[0].idea_id, { action: 'APPROVE' }, repo);
  assert.equal(proj.selected_idea_id, ideas[0].idea_id);

  const profile = interpretMockStoryInput(proj.story_input);
  const concept = generateMockStoryConcept(proj, proj.novel_ideas[0]);
  proj = await nativeSaveProjectPatch(
    uid,
    proj.project.project_id,
    { input_profile: profile, story_concept: concept },
    repo
  );
  proj = await nativeApplyConceptNonAiAction(uid, proj.project.project_id, { action: 'APPROVE' }, repo);
  assert.equal(proj.story_concept.approval_status, 'approved');

  // 2. Story Architecture + Manual Approval Gate
  const arch = buildMockStoryArchitecture(proj);
  proj = {
    ...proj,
    project: {
      ...proj.project,
      title: arch.title,
      genre: arch.genre,
    },
    story_bible: {
      ...proj.story_bible,
      ...arch.story_bible,
    },
    characters: arch.characters,
    world: {
      ...proj.world,
      ...arch.world,
    },
    chapter_outline: arch.chapter_outline,
  };
  proj = await repo.saveProjectAtomic(uid, proj);
  assert.equal(proj.workflow.architecture_approved, false);
  assert.equal(proj.chapter_outline.length, 2);

  // Manual gate check: Chapter approval cannot succeed before architecture approval or without completed parts
  assert.throws(() => approveChapterTransaction(proj, 'CH_001'), /not found/i);

  proj = await nativeApproveArchitecture(uid, proj.project.project_id, 'all', repo);
  assert.equal(proj.workflow.architecture_approved, true);
  assert.equal(proj.workflow.outline_approved, true);
  assert.equal(proj.story_bible.status, 'approved');
  assert.throws(() => approveChapterTransaction(proj, 'CH_001'), /part/i);

  // 3. Chapter-by-Chapter & Part-by-Part with Continuity Blocker + Rejected Draft Memory Isolation
  const memoryVersionBefore = proj.story_memory.memory_version;

  // Draft Part 1 with an artificial CRITICAL continuity issue -> approval MUST block!
  const p1DraftBlocked = generateMockNovelPartWithValidation(proj, 'CH_001', 1, 'generate');
  p1DraftBlocked.continuity_report = {
    status: 'blocked_critical',
    checked_at: '2026-11-27T00:00:00Z',
    issues: [
      {
        issue_id: 'CONT_CRIT_1',
        severity: 'CRITICAL',
        category: 'Location',
        description: 'Character appeared at harbor instead of Yangon bookstore.',
        suggested_fix: 'Move character back to bookstore.',
        resolved: false,
      },
    ],
  };
  proj = applyPartDraft(proj, 'CH_001', p1DraftBlocked, 'generated', 'First draft');
  proj = await repo.saveProjectAtomic(uid, proj);

  await assert.rejects(
    nativeApplyPartNonAiAction(uid, proj.project.project_id, 'CH_001', 'CH_001_PART_001', { action: 'APPROVE' }, repo),
    /critical/i
  );

  // Reject draft -> revision history & version saved, SIX-LAYER MEMORY MUST NOT COMMIT!
  proj = rejectPartTransaction(proj, 'CH_001', 'CH_001_PART_001', 'Rejected due to location error');
  proj = await repo.saveProjectAtomic(uid, proj);
  assert.equal(proj.story_memory.memory_version, memoryVersionBefore);
  assert.equal(proj.chapters[0].parts[0].approval_status, 'rejected');

  // Generate clean Part 1 -> Quality & Continuity Reports -> Approve -> Memory Version increments
  const p1Clean = generateMockNovelPartWithValidation(proj, 'CH_001', 1, 'rewrite');
  proj = applyPartDraft(proj, 'CH_001', p1Clean, 'rewritten', 'Clean rewrite');
  proj = await repo.saveProjectAtomic(uid, proj);
  assert.equal(proj.chapters[0].parts[0].versions.length, 2); // Version history preserved!

  proj = await nativeApplyPartNonAiAction(
    uid,
    proj.project.project_id,
    'CH_001',
    'CH_001_PART_001',
    { action: 'APPROVE' },
    repo
  );
  assert.ok(proj.story_memory.memory_version > memoryVersionBefore);
  assert.ok(proj.story_memory.approved_part_summaries.some((s) => s.part_id === 'CH_001_PART_001'));

  // Complete remaining parts in CH_001 and CH_002 cleanly
  const ch1PlannedCount = proj.chapter_outline[0].planned_parts.length;
  for (let pNum = 2; pNum <= ch1PlannedCount; pNum++) {
    const pDraft = generateMockNovelPartWithValidation(proj, 'CH_001', pNum, 'generate');
    proj = applyPartDraft(proj, 'CH_001', pDraft, 'generated', `CH_001 Part ${pNum}`);
    proj = await repo.saveProjectAtomic(uid, proj);
    const createdPartId = proj.chapters[0].parts[pNum - 1].part_id;
    proj = await nativeApplyPartNonAiAction(uid, proj.project.project_id, 'CH_001', createdPartId, { action: 'APPROVE' }, repo);
  }
  proj = await nativeApproveChapter(uid, proj.project.project_id, 'CH_001', 'Chapter 1 approved', repo);

  const ch2PlannedCount = proj.chapter_outline[1].planned_parts.length;
  for (let pNum = 1; pNum <= ch2PlannedCount; pNum++) {
    const pDraft = generateMockNovelPartWithValidation(proj, 'CH_002', pNum, 'generate');
    proj = applyPartDraft(proj, 'CH_002', pDraft, 'generated', `CH_002 Part ${pNum}`);
    proj = await repo.saveProjectAtomic(uid, proj);
    const createdPartId = proj.chapters[1].parts[pNum - 1].part_id;
    proj = await nativeApplyPartNonAiAction(uid, proj.project.project_id, 'CH_002', createdPartId, { action: 'APPROVE' }, repo);
  }
  proj = await nativeApproveChapter(uid, proj.project.project_id, 'CH_002', 'Chapter 2 approved', repo);

  // 4. Full Novel Approval -> Locks Snapshot -> Unlocks Process 02
  proj = await nativeCompleteNovelAction(
    uid,
    proj.project.project_id,
    { action: 'APPROVE', review_notes: 'Complete 2-chapter Burmese novel ready' },
    repo
  );
  assert.equal(proj.complete_novel_review.approval_status, 'approved');
  assert.equal(proj.process_architecture?.process_02_source_snapshot?.chapters_count, 2);

  // 5. Process 02 Single Selected Chapter Enforcement (CH_001 ONLY; CH_002 MUST NOT auto-run!)
  const convertedChapters: string[] = [];
  const p2Generators: Partial<PipelineAiGenerators> = {
    convertChapterToScenes: async (p, chapterId) => {
      convertedChapters.push(chapterId);
      const scene: SceneRecord = {
        scene_id: 'SC_CH1_001',
        scene_number: 1,
        source_chapter_id: chapterId,
        source_part_id: p.chapters[0].parts[0].part_id,
        scene_title: 'Bookstore Entry',
        location: 'Yangon Bookstore',
        interior_or_exterior: 'INT',
        day_or_night: 'NIGHT',
        characters: p.characters[0] ? [p.characters[0].character_name] : [],
        action: 'Enters bookstore holding brass lantern',
        dialogue: p.characters[0] ? [{ character: p.characters[0].character_name, line: 'ဒီနေရာမှာ သဲလွန်စရှိရမယ်။' }] : [],
        emotional_tone: 'Tense',
        scene_description: 'Rain-soaked bookstore interior',
        approval_status: 'generated',
        created_at: '2026-11-27T00:00:00Z',
        updated_at: '2026-11-27T00:00:00Z',
      };
      return [scene];
    },
    generateShotsForScene: async (_p, scene) => {
      const shot: ShotRecord = {
        shot_id: 'SH_CH1_001',
        scene_id: scene.scene_id,
        shot_number: 1,
        shot_duration: '4s',
        shot_type: 'Medium Shot',
        camera_angle: 'Eye-level',
        lens: '35mm',
        camera_movement: 'Slow dolly push-in',
        composition: 'Rule of thirds',
        lighting: 'Warm tungsten lantern',
        color_palette: 'Amber & Slate',
        environment: 'INT. Yangon Bookstore',
        character_position: 'Doorway center-left',
        character_action: 'Steps inside shaking rain off coat',
        facial_expression: 'Alert',
        dialogue: scene.characters.length > 0 ? 'ဒီနေရာမှာ သဲလွန်စရှိရမယ်။' : '',
        voice_direction: scene.characters.length > 0 ? 'Calm, intense Burmese whisper' : 'Silent environment-only shot',
        sound_effects: 'Rain on tin roof, wooden floor creak',
        ambient_sound: 'Steady monsoon rain',
        background_music: 'Subtle cello drone',
        negative_prompt: 'blurry, extra limbs, watermark',
        continuity_notes: 'Damp trench coat',
        character_ids: scene.character_ids ?? [],
        first_frame_prompt: 'Wide still of wet detective at bookstore threshold in Yangon',
        last_frame_prompt: 'Close still of detective lifting brass lantern toward dusty shelves',
        motion_prompt: '0.0s-2.0s: Enters doorway slowly. 2.0s-4.0s: Raises lantern.',
        source_tag: 'USER INPUT',
        approval_status: 'pending_user_approval',
        updated_at: '2026-11-27T00:00:00Z',
      };
      return [shot];
    },
  };

  const p2Result = await runCinematicProductionPipeline(proj, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: p2Generators,
  });
  assert.equal(p2Result.completed, true, p2Result.blockedReason || 'Step 6 Process 02 did not complete.');
  proj = await repo.saveProjectAtomic(uid, p2Result.project);

  // CRITICAL ASSERTION: Only CH_001 converted, CH_002 untouched
  assert.deepEqual(convertedChapters, ['CH_001']);
  assert.equal(proj.scenes.every((s) => s.source_chapter_id === 'CH_001'), true);
  assert.equal(proj.scenes.some((s) => s.source_chapter_id === 'CH_002'), false);

  // Approve Screenplay, Scene, and Shot -> verify 3-Box Shot Workspace
  proj = await nativeApplyScreenplayAction(uid, proj.project.project_id, 'CH_001', 'APPROVE', undefined, repo);
  proj = await nativeApplySceneNonAiAction(uid, proj.project.project_id, proj.scenes[0].scene_id, 'APPROVE', repo);
  proj = await nativeApplyShotNonAiAction(uid, proj.project.project_id, proj.shots[0].shot_id, 'APPROVE', repo);

  const boxes = formatShotThreeBoxes(proj.shots[0], proj.scenes[0]);
  assert.ok(boxes.box1FirstFrame.length > 20);
  assert.ok(boxes.box2LastFrame.length > 20);
  assert.ok(boxes.box3CompleteMotionAndCinematic.includes('Motion Prompt'));
  assert.ok(boxes.box3CompleteMotionAndCinematic.includes('Dialogue & Voice Direction'));

  // 6. Export Engine -> exports approved novel cleanly in JSON, TXT, Markdown
  const jsonExport = await nativeExportNovel(uid, proj.project.project_id, 'json', repo);
  const txtExport = await nativeExportNovel(uid, proj.project.project_id, 'txt', repo);
  const mdExport = await nativeExportNovel(uid, proj.project.project_id, 'markdown', repo);
  assert.equal(jsonExport.exportResult.approvedChaptersCount, 2);
  assert.ok(txtExport.exportResult.content.includes(proj.project.title));
  assert.ok(txtExport.exportResult.content.includes('အခန်း (1)'));
  assert.ok(mdExport.exportResult.content.includes('# '));
});

test('Step 6 Visual Settings Regression [Unit + Mocked Integration]: Preserves Concept Character Sketch, Bold Cartoon Caricature, Photorealistic Sci-Fi Film, enforces dependent compatibility, and persists across project reload', async () => {
  const repo = new NativeSqliteRepository({ plugin: makeMinimalMemoryStoragePlugin() });
  const uid = 'uid_visual_tester';
  const proj = await nativeCreateProject(uid, repo, 'Visual Style Test');

  // 1. Verify all 3 specifically mandated options exist & work cleanly under compatible Animation Types
  const cfg = createDefaultVisualStyleConfig();
  assert.equal(
    getArtStyleCompatibility('Hand-Drawn', 'Hand-Drawn', 'Concept Character Sketch').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('2D Animation', '2D Animation', 'Bold Cartoon Caricature').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('3D Animation', 'Realistic 3D', 'Photorealistic Sci-Fi Film').compatible,
    true
  );

  // 2. Switching to incompatible Animation Type resets incompatible artStyle while preserving compatible ones
  const step1 = applyVisualStylePatchWithCompatibility(cfg, {
    animationType: '3D Animation',
    animationStyle: 'Realistic 3D',
    artStyle: 'Photorealistic Sci-Fi Film',
    visualRefinementEnabled: true,
    visualRefinement: {
      lighting: 'Dramatic Lighting',
      colorPalette: 'Vibrant',
      texture: 'Detailed',
      lineArt: 'No Visible Outlines',
      rendering: 'Photorealistic Render',
    },
    customInstructions: 'Anamorphic lens flares, 35mm film grain.',
    continuitySettings: {
      enabled: true,
      actionDecomposition: true,
      characterStateTracking: true,
      objectStateTracking: true,
      environmentStateTracking: true,
      shotToShotInheritance: true,
      startEndFrameValidation: true,
      autoRepairMissingSteps: true,
    },
  });
  assert.equal(step1.resetFields.length, 0);
  assert.equal(step1.config.artStyle, 'Photorealistic Sci-Fi Film');

  // Incompatible jump to '2D Animation' MUST auto-reset 'Realistic 3D' and 'Photorealistic Sci-Fi Film'
  const incompat = applyVisualStylePatchWithCompatibility(step1.config, {
    animationType: '2D Animation',
  });
  assert.equal(incompat.resetFields.includes('animationStyle'), true);
  assert.equal(incompat.resetFields.includes('artStyle'), true);
  assert.equal(incompat.config.artStyle, 'Auto');

  // Under '2D Animation', 'Bold Cartoon Caricature' and 'Concept Character Sketch' are both compatible
  const compat2dIds = getCompatibleArtStyles('2D Animation', '2D Animation').map((o) => o.id);
  assert.equal(compat2dIds.includes('Bold Cartoon Caricature'), true);
  assert.equal(compat2dIds.includes('Concept Character Sketch'), true);

  // 3. Persist Project-Wide Visual Settings + Continuity + Custom Instructions and verify after reload & prompt injection
  const saved = await nativeSaveProjectPatch(
    uid,
    proj.project.project_id,
    { visualStyleConfig: step1.config },
    repo
  );
  const reloaded = await repo.getProject(uid, saved.project.project_id);
  assert.ok(reloaded);
  assert.ok(reloaded.visualStyleConfig);
  assert.equal(reloaded.visualStyleConfig.animationType, '3D Animation');
  assert.equal(reloaded.visualStyleConfig.animationStyle, 'Realistic 3D');
  assert.equal(reloaded.visualStyleConfig.artStyle, 'Photorealistic Sci-Fi Film');
  assert.equal(reloaded.visualStyleConfig.visualRefinement.lighting, 'Dramatic Lighting');
  assert.equal(reloaded.visualStyleConfig.continuitySettings.shotToShotInheritance, true);
  assert.equal(reloaded.visualStyleConfig.customInstructions, 'Anamorphic lens flares, 35mm film grain.');

  const globalPrompt = buildGlobalVisualDirectionPrompt(reloaded.visualStyleConfig);
  assert.ok(globalPrompt.includes('Photorealistic Sci-Fi Film'));
  assert.ok(globalPrompt.includes('Anamorphic lens flares, 35mm film grain.'));

  const styledShot = applyVisualStyleToShotRecord(
    {
      shot_id: 'SH_V1',
      scene_id: 'SC_V1',
      shot_number: 1,
      shot_duration: '4s',
      shot_type: 'Wide Shot',
      camera_angle: 'Low Angle',
      lens: '24mm',
      camera_movement: 'Dolly in',
      composition: 'Centered',
      lighting: 'Moody',
      color_palette: 'Slate',
      environment: 'Spaceport dock',
      character_position: 'Foreground',
      character_action: 'Walks toward hatch',
      facial_expression: 'Determined',
      dialogue: '',
      voice_direction: 'Silent',
      sound_effects: 'Airlock hiss',
      ambient_sound: 'Hum',
      background_music: 'Synth swell',
      negative_prompt: 'blurry',
      continuity_notes: 'Flight suit intact',
      first_frame_prompt: 'Opening shot of spaceport',
      last_frame_prompt: 'Closing shot at hatch',
      motion_prompt: '0s-4s: Walks smoothly forward.',
      source_tag: 'USER INPUT',
      approval_status: 'generated',
      updated_at: '2026-11-27T00:00:00Z',
    },
    reloaded
  );
  assert.ok(styledShot.first_frame_prompt.includes('Photorealistic Sci-Fi Film'));
  assert.ok(styledShot.motion_prompt.includes('Realistic 3D'));
});
