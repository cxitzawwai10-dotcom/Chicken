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

test('Step 6 Visual Settings Regression [Unit]: Preserves Concept Character Sketch, Bold Cartoon Caricature, Photorealistic Sci-Fi Film, enforces dependent compatibility, and persists across project reload', async () => {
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
