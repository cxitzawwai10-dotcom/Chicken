import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyAnimationReferenceLibrary } from './animationReferenceClassifier';
import { buildBlueprintFromProjectFields } from './blueprintEngine';
import { BlueprintReferenceIntegrityError } from './blueprintReferenceIntegrity';
import { BlueprintSchemaValidationError } from './blueprintSchemaValidation';
import {
  createStorageRepository,
  getSharedStorageRepository,
  isDualModeNativeEnvironment,
  resetSharedStorageRepositoryForTests,
} from './storage';
import { sealBackupEnvelope } from './storage/integrity';
import { NativeSqliteRepository } from './storage/NativeSqliteRepository';
import {
  nativeActivateProject,
  nativeApplyShotNonAiAction,
  nativeCreateBackup,
  nativeCreateProject,
  nativeDeleteProject,
  nativeLoadWorkspaceProjects,
  nativePauseProcess,
  nativeRestoreBackup,
  nativeSaveProjectPatch,
} from './storage/nativeStudioService';
import type { NativeStoragePlugin } from './storage/NativeStoragePlugin';
import type {
  BackupManifestRecord,
  HookBankRecord,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  StorageStatsSummary,
  WorkspaceStateRecord,
} from './storage/StorageRepository';
import { WebIndexedDbRepository } from './storage/WebIndexedDbRepository';
import { createEmptyProject, normalizeProject } from './studioEngine';
import type {
  AnimationReferenceLibraryState,
  ChapterRecord,
  NovelProject,
  PartRecord,
  SceneRecord,
  ShotRecord,
} from './types';
import { createDefaultVisualStyleConfig } from './visualStyleConfig';

// ============================================================================
// STATEFUL MOCK NativeStoragePlugin SIMULATING SQLCIPHER AT-REST TABLES
// ============================================================================

function createStatefulMockNativeStoragePlugin(): {
  plugin: NativeStoragePlugin;
  corruptBackupJson: (ownerUid: string, backupId: string, mutate: (json: string) => string) => void;
} {
  const workspaces = new Map<string, WorkspaceStateRecord>();
  const projects = new Map<string, Map<string, NovelProject>>();
  const checkpoints = new Map<string, Map<string, ProcessCheckpointRecord>>();
  const revisions = new Map<string, Map<string, RevisionSnapshotRecord>>();
  const refLibraries = new Map<string, AnimationReferenceLibraryState>();
  const backups = new Map<
    string,
    Map<string, { manifest: BackupManifestRecord; envelopeJson: string }>
  >();
  const telemetry = new Map<string, Array<{ event_id: string; owner_uid: string; created_at: string }>>();
  const hookBank = new Map<string, Map<string, HookBankRecord>>();

  const assertOwnHookBankRecord = (ownerUid: string, record: HookBankRecord) => {
    if (record.owner_uid !== ownerUid) {
      throw new Error('SQLCipher policy violation: hook bank owner mismatch.');
    }
  };

  const assertOwnProject = (ownerUid: string, declaredOwner?: string | null) => {
    if (declaredOwner && declaredOwner.trim() && declaredOwner.trim() !== ownerUid) {
      throw new Error(`SQLCipher policy violation: foreign owner "${declaredOwner}".`);
    }
  };

  const plugin: NativeStoragePlugin = {
    async inspectOwnerNamespaces() { return { owners: [] }; },
    async getWorkspaceState({ ownerUid }) {
      const ws = workspaces.get(ownerUid) ?? null;
      return { state: ws ? structuredClone(ws) : null };
    },
    async saveWorkspaceState({ state }) {
      workspaces.set(state.owner_uid, structuredClone(state));
      return { state: structuredClone(state) };
    },
    async listProjects({ ownerUid }) {
      const map = projects.get(ownerUid) ?? new Map();
      const sorted = Array.from(map.values())
        .map((p) => structuredClone(p))
        .sort((a, b) => b.project.updated_at.localeCompare(a.project.updated_at));
      return { projects: sorted };
    },
    async getProject({ ownerUid, projectId }) {
      const hit = projects.get(ownerUid)?.get(projectId) ?? null;
      return { project: hit ? structuredClone(hit) : null };
    },
    async saveProjectAtomic({ ownerUid, project, expectedUpdatedAt }) {
      assertOwnProject(ownerUid, project.owner_uid);
      const existing = projects.get(ownerUid)?.get(project.project.project_id);
      if (expectedUpdatedAt !== undefined && existing?.project.updated_at !== expectedUpdatedAt) {
        throw Object.assign(
          new Error('Project was modified concurrently. Reload before saving.'),
          { code: 'VERSION_CONFLICT' }
        );
      }
      if (!projects.has(ownerUid)) projects.set(ownerUid, new Map());
      const cloned = structuredClone({ ...project, owner_uid: ownerUid });
      projects.get(ownerUid)!.set(cloned.project.project_id, cloned);
      return { project: structuredClone(cloned) };
    },
    async deleteProject({ ownerUid, projectId }) {
      const deleted = Boolean(projects.get(ownerUid)?.delete(projectId));
      if (deleted) {
        const cpMap = checkpoints.get(ownerUid);
        if (cpMap) {
          for (const [k, v] of cpMap.entries()) {
            if (v.project_id === projectId) cpMap.delete(k);
          }
        }
        const revMap = revisions.get(ownerUid);
        if (revMap) {
          for (const [k, v] of revMap.entries()) {
            if (v.project_id === projectId) revMap.delete(k);
          }
        }
      }
      return { deleted };
    },
    async saveHookBankRecord({ ownerUid, record }) {
      assertOwnHookBankRecord(ownerUid, record);
      let ownerRecords = hookBank.get(ownerUid);
      if (!ownerRecords) {
        ownerRecords = new Map<string, HookBankRecord>();
        hookBank.set(ownerUid, ownerRecords);
      }
      const existing = ownerRecords.get(record.hook_id);
      const saved = structuredClone({
        ...record,
        created_at: existing?.created_at ?? record.created_at,
      });
      ownerRecords.set(saved.hook_id, saved);
      return { record: structuredClone(saved) };
    },
    async getHookBankRecord({ ownerUid, hookId }) {
      const record = hookBank.get(ownerUid)?.get(hookId) ?? null;
      return { record: record ? structuredClone(record) : null };
    },
    async listHookBankRecords({ ownerUid }) {
      const records = Array.from(hookBank.get(ownerUid)?.values() ?? [])
        .map((record) => structuredClone(record))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { records };
    },
    async deleteHookBankRecord({ ownerUid, hookId }) {
      return { deleted: Boolean(hookBank.get(ownerUid)?.delete(hookId)) };
    },
    async getProjectChapters({ ownerUid, projectId }) {
      const p = projects.get(ownerUid)?.get(projectId);
      return { chapters: structuredClone(p?.chapters ?? []) };
    },
    async saveChapterPartAtomic({ ownerUid, projectId, chapterId, part }) {
      const p = projects.get(ownerUid)?.get(projectId);
      if (!p) throw new Error(`Project "${projectId}" not found for ${ownerUid}.`);
      const ch = p.chapters.find((c) => c.chapter_id === chapterId);
      if (!ch) throw new Error(`Chapter "${chapterId}" not found in "${projectId}".`);
      const idx = ch.parts.findIndex((item) => item.part_id === part.part_id);
      if (idx >= 0) ch.parts[idx] = structuredClone(part);
      else ch.parts.push(structuredClone(part));
      return { part: structuredClone(part) };
    },
    async getProjectScenesAndShots({ ownerUid, projectId }) {
      const p = projects.get(ownerUid)?.get(projectId);
      return {
        scenes: structuredClone(p?.scenes ?? []),
        shots: structuredClone(p?.shots ?? []),
      };
    },
    async saveCheckpoint({ record }) {
      const p = projects.get(record.owner_uid)?.get(record.project_id);
      if (!p) {
        throw new Error(`Checkpoint rejected: project "${record.project_id}" not found for owner.`);
      }
      if (!checkpoints.has(record.owner_uid)) checkpoints.set(record.owner_uid, new Map());
      checkpoints.get(record.owner_uid)!.set(record.checkpoint_id, structuredClone(record));
      return { record: structuredClone(record) };
    },
    async getLatestCheckpoint({ ownerUid, projectId, processKind }) {
      const list = Array.from(checkpoints.get(ownerUid)?.values() ?? []).filter(
        (c) => c.project_id === projectId && c.process_kind === processKind
      );
      list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { record: list[0] ? structuredClone(list[0]) : null };
    },
    async listCheckpoints({ ownerUid, projectId }) {
      const list = Array.from(checkpoints.get(ownerUid)?.values() ?? []).filter(
        (c) => c.project_id === projectId
      );
      return { records: list.map((c) => structuredClone(c)) };
    },
    async saveRevisionSnapshot({ record }) {
      const p = projects.get(record.owner_uid)?.get(record.project_id);
      if (!p) {
        throw new Error(`Snapshot rejected: project "${record.project_id}" not found for owner.`);
      }
      if (!revisions.has(record.owner_uid)) revisions.set(record.owner_uid, new Map());
      revisions.get(record.owner_uid)!.set(record.snapshot_id, structuredClone(record));
      return { record: structuredClone(record) };
    },
    async listRevisionSnapshots({ ownerUid, projectId }) {
      const list = Array.from(revisions.get(ownerUid)?.values() ?? []).filter(
        (r) => r.project_id === projectId
      );
      return { records: list.map((r) => structuredClone(r)) };
    },
    async getAnimationReferenceLibrary({ ownerUid }) {
      const lib = refLibraries.get(ownerUid) ?? null;
      return { library: lib ? structuredClone(lib) : null };
    },
    async saveAnimationReferenceLibrary({ ownerUid, library }) {
      refLibraries.set(ownerUid, structuredClone(library));
      const record: OwnerScopedAnimationReferenceRecord = {
        owner_uid: ownerUid,
        library: structuredClone(library),
        updated_at: '2026-11-27T12:00:00.000Z',
      };
      return { record };
    },
    async saveBackupRecord({ ownerUid, manifest, envelopeJson, maxBackupsPerOwner }) {
      if (!backups.has(ownerUid)) backups.set(ownerUid, new Map());
      const map = backups.get(ownerUid)!;
      map.set(manifest.backup_id, { manifest: structuredClone(manifest), envelopeJson });
      const ordered = Array.from(map.values()).sort((a, b) =>
        b.manifest.created_at.localeCompare(a.manifest.created_at)
      );
      if (ordered.length > maxBackupsPerOwner) {
        for (const stale of ordered.slice(maxBackupsPerOwner)) {
          if (stale.manifest.backup_id !== manifest.backup_id) {
            map.delete(stale.manifest.backup_id);
          }
        }
      }
      return { manifest: structuredClone(manifest) };
    },
    async listBackups({ ownerUid }) {
      return {
        backups: Array.from(backups.get(ownerUid)?.values() ?? []).map((b) => structuredClone(b.manifest)),
      };
    },
    async getBackupRecord({ ownerUid, backupId }) {
      const row = backups.get(ownerUid)?.get(backupId) ?? null;
      return {
        row: row ? { manifest: structuredClone(row.manifest), envelopeJson: row.envelopeJson } : null,
      };
    },
    async restoreProjectsAtomic({ ownerUid, projects: restoredList, activeProjectId }) {
      const nextMap = new Map<string, NovelProject>();
      for (const p of restoredList) {
        assertOwnProject(ownerUid, p.owner_uid);
        nextMap.set(p.project.project_id, structuredClone({ ...p, owner_uid: ownerUid }));
      }
      projects.set(ownerUid, nextMap);
      const prevWs = workspaces.get(ownerUid);
      workspaces.set(ownerUid, {
        owner_uid: ownerUid,
        active_project_id: activeProjectId,
        active_key_id: prevWs?.active_key_id ?? null,
        active_model_id: prevWs?.active_model_id ?? null,
        ui_preferences: prevWs?.ui_preferences ?? {},
        updated_at: '2026-11-27T12:00:00.000Z',
      });
      return { active_project_id: activeProjectId, projects_count: restoredList.length };
    },
    async appendTelemetryEvent({ event }) {
      if (!telemetry.has(event.owner_uid)) telemetry.set(event.owner_uid, []);
      telemetry.get(event.owner_uid)!.push(structuredClone(event));
      return;
    },
    async listTelemetryEvents({ ownerUid, limit }) {
      const list = (telemetry.get(ownerUid) ?? []).slice(0, limit);
      return { events: structuredClone(list) as never };
    },
    async getStorageStats({ ownerUid }): Promise<{ stats: StorageStatsSummary }> {
      const pList = Array.from(projects.get(ownerUid)?.values() ?? []);
      const bList = Array.from(backups.get(ownerUid)?.values() ?? []);
      return {
        stats: {
          backend: 'sqlite_cipher',
          owner_uid: ownerUid,
          projects_count: pList.length,
          chapters_count: pList.reduce((s, p) => s + p.chapters.length, 0),
          parts_count: pList.reduce(
            (s, p) => s + p.chapters.reduce((cs, ch) => cs + ch.parts.length, 0),
            0
          ),
          scenes_count: pList.reduce((s, p) => s + p.scenes.length, 0),
          shots_count: pList.reduce((s, p) => s + p.shots.length, 0),
          checkpoints_count: checkpoints.get(ownerUid)?.size ?? 0,
          backups_count: bList.length,
          backups_bytes: bList.reduce((s, b) => s + b.manifest.size_bytes, 0),
          has_animation_references: refLibraries.has(ownerUid),
        },
      };
    },
    async close() {
      // Simulate SQLite connection close without erasing tables
    },
  };

  return {
    plugin,
    corruptBackupJson: (ownerUid, backupId, mutate) => {
      const row = backups.get(ownerUid)?.get(backupId);
      if (row) {
        row.envelopeJson = mutate(row.envelopeJson);
      }
    },
  };
}

function makeRichProjectFixtures(): { chapter: ChapterRecord; scene: SceneRecord; shot: ShotRecord } {
  const part: PartRecord = {
    part_id: 'CH_001_PART_001',
    part_number: 1,
    title: 'မိုးရွာသောည',
    narrative_objective: 'Introduce mystery',
    version_id: 'VER_001',
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text: 'မိုးစက်များကြားမှ လမ်းမီးအလင်းရောင်သည် ကျောက်ခင်းလမ်းပေါ်တွင် ရောင်ပြန်ဟပ်နေသည်။',
    opening_state: 'Rain begins',
    ending_state: 'Letter found',
    part_summary: 'Hero discovers the old letter in the lantern glow.',
    estimated_length: '200 chars',
    continuity_report: { status: 'passed', checked_at: '2026-11-27T00:00:00Z', issues: [] },
    quality_report: {
      score: 92,
      status: 'evaluated',
      overall_result: 'Passed',
      strengths: ['Atmospheric Burmese prose'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: ['Hero carries the brass lantern'],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
    approved_at: '2026-11-27T00:00:00Z',
    versions: [],
  };

  const chapter: ChapterRecord = {
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'အခန်း (၁) — မိုးရိပ်',
    objective: 'Open the investigation',
    status: 'completed',
    approval_status: 'approved',
    parts: [part],
    chapter_summary: 'Hero finds clue.',
    chapter_ending: 'Walks toward station.',
    approved_version_id: 'CHVER_001',
    approved_at: '2026-11-27T00:00:00Z',
  };

  const scene: SceneRecord = {
    scene_id: 'SC_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: 'CH_001_PART_001',
    scene_title: 'Lantern Alleyway',
    location: 'Yangon Heritage Lane',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: ['Ko Min'],
    action: 'Picks up wet envelope under lantern.',
    dialogue: [{ character: 'Ko Min', line: 'ဒီစာက ဘယ်သူ့ဆီကလဲ။' }],
    emotional_tone: 'Noir suspense',
    scene_description: 'Cinematic rain-slick cobblestone lane.',
    approval_status: 'approved',
    created_at: '2026-11-27T00:00:00Z',
    updated_at: '2026-11-27T00:00:00Z',
  };

  const shot: ShotRecord = {
    shot_id: 'SH_001',
    scene_id: 'SC_001',
    shot_number: 1,
    shot_duration: '4s',
    shot_type: 'Medium Close-Up',
    camera_angle: 'Low Angle',
    lens: '35mm anamorphic',
    camera_movement: 'Slow dolly push-in',
    composition: 'Subject off-center left under amber glow',
    lighting: 'Warm tungsten lantern vs cool night rain',
    color_palette: 'Amber gold and deep indigo',
    environment: 'EXT. Yangon Heritage Lane — Night',
    character_position: 'Center-left leaning over puddle',
    character_action: 'Picks up damp letter',
    facial_expression: 'Tense curiosity',
    dialogue: 'ဒီစာက ဘယ်သူ့ဆီကလဲ။',
    voice_direction: 'Quiet whispered reflection',
    sound_effects: 'Rain patter, paper rustle',
    ambient_sound: 'Distant thunder and night wind',
    background_music: 'Slow noir strings',
    negative_prompt: 'blurry, extra fingers, watermark',
    continuity_notes: 'Trench coat collar damp',
    first_frame_prompt: 'Wide establishing still of Ko Min crouching by glowing streetlamp in rain',
    last_frame_prompt: 'Close still as Ko Min lifts the sealed envelope toward lantern light',
    motion_prompt: '0.0s-2.0s: Hand reaches into rain puddle; 2.0s-4.0s: Slow dolly in to envelope.',
    source_tag: 'USER INPUT',
    approval_status: 'pending_user_approval',
    updated_at: '2026-11-27T00:00:00Z',
  };

  return { chapter, scene, shot };
}

test('Step 6 Storage Routing [Unit/Contract]: Native Android routes exclusively to NativeSqliteRepository (fail-closed if plugin absent) while Web routes to WebIndexedDbRepository', () => {
  resetSharedStorageRepositoryForTests();

  // 1. Native Android without NativeStoragePlugin MUST throw fail-closed instead of falling back to unencrypted WebView storage
  assert.equal(
    isDualModeNativeEnvironment({ isNativePlatform: () => true, isNativeStorageAvailable: () => false }),
    true
  );
  assert.throws(
    () =>
      createStorageRepository({
        isNativePlatform: () => true,
        isNativeStorageAvailable: () => false,
      }),
    /Silent fallback to unencrypted WebView storage is blocked/i
  );

  // 2. Native Android with NativeStoragePlugin instantiates NativeSqliteRepository ('sqlite_cipher')
  const { plugin } = createStatefulMockNativeStoragePlugin();
  const nativeRepo = getSharedStorageRepository({
    isNativePlatform: () => true,
    isNativeStorageAvailable: () => true,
    nativePlugin: plugin,
  });
  assert.equal(nativeRepo.backend, 'sqlite_cipher');

  // 3. Web/Desktop preserves WebIndexedDbRepository ('indexeddb')
  const webRepo = getSharedStorageRepository({
    isNativePlatform: () => false,
    isNativeStorageAvailable: () => false,
  });
  assert.equal(webRepo.backend, 'indexeddb');
  assert.ok(webRepo instanceof WebIndexedDbRepository);

  resetSharedStorageRepositoryForTests();
});

test('NativeSqliteRepository rejects invalid Blueprint references before SQLCipher plugin writes', async () => {
  const { plugin } = createStatefulMockNativeStoragePlugin();
  const repo = new NativeSqliteRepository({ plugin });
  const owner = 'uid_native_blueprint';

  const validProject = createEmptyProject('PROJECT_NATIVE_BP_VALID', 'Valid native Blueprint');
  validProject.owner_uid = owner;
  validProject.story_blueprint = buildBlueprintFromProjectFields(validProject);
  const saved = await repo.saveProjectAtomic(owner, validProject);
  assert.ok(saved.story_blueprint);
  assert.equal((await repo.getProject(owner, 'PROJECT_NATIVE_BP_VALID'))?.project.title, 'Valid native Blueprint');

  const invalidUpdate = structuredClone(saved);
  invalidUpdate.project.title = 'Must Not Replace Native Project';
  invalidUpdate.story_blueprint!.ending_architecture.final_character_states.push({
    character_id: 'CHAR_MISSING',
    character_name: 'Missing character',
    final_state: 'Invalid dangling reference',
  });
  await assert.rejects(
    () => repo.saveProjectAtomic(owner, invalidUpdate),
    (error: unknown) => error instanceof BlueprintReferenceIntegrityError &&
      error.code === 'BLUEPRINT_REFERENCE_INTEGRITY'
  );
  const unchanged = await repo.getProject(owner, 'PROJECT_NATIVE_BP_VALID');
  assert.equal(unchanged?.project.title, 'Valid native Blueprint');
  assert.equal(unchanged?.story_blueprint?.ending_architecture.final_character_states.some(
    (state) => state.character_id === 'CHAR_MISSING'
  ), false);

  const invalidNew = createEmptyProject('PROJECT_NATIVE_BP_INVALID', 'Invalid new Blueprint');
  invalidNew.owner_uid = owner;
  invalidNew.story_blueprint = buildBlueprintFromProjectFields(invalidNew);
  invalidNew.story_blueprint.ending_architecture.final_character_states.push({
    character_id: 'CHAR_MISSING',
    character_name: 'Missing character',
    final_state: 'Invalid dangling reference',
  });
  const beforeInvalidCreate = (await repo.listProjects(owner)).length;
  await assert.rejects(
    () => repo.saveProjectAtomic(owner, invalidNew),
    (error: unknown) => error instanceof BlueprintReferenceIntegrityError
  );
  assert.equal(await repo.getProject(owner, 'PROJECT_NATIVE_BP_INVALID'), null);
  assert.equal((await repo.listProjects(owner)).length, beforeInvalidCreate);

  const invalidSchemaUpdate = structuredClone(saved);
  invalidSchemaUpdate.project.title = 'Must not overwrite schema-invalid update';
  (invalidSchemaUpdate.story_blueprint!.main_story_info as unknown as Record<string, unknown>).title = 99;
  await assert.rejects(
    () => repo.saveProjectAtomic(owner, invalidSchemaUpdate),
    (error: unknown) => error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID'
  );
  assert.equal((await repo.getProject(owner, 'PROJECT_NATIVE_BP_VALID'))?.project.title, 'Valid native Blueprint');

  const invalidSchema = createEmptyProject('PROJECT_NATIVE_BP_SCHEMA_INVALID', 'Invalid schema');
  invalidSchema.owner_uid = owner;
  invalidSchema.story_blueprint = buildBlueprintFromProjectFields(invalidSchema);
  (invalidSchema.story_blueprint.main_story_info as unknown as Record<string, unknown>).title = 99;
  await assert.rejects(
    () => repo.saveProjectAtomic(owner, invalidSchema),
    (error: unknown) => error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID'
  );
  assert.equal(await repo.getProject(owner, 'PROJECT_NATIVE_BP_SCHEMA_INVALID'), null);

  const noBlueprint = createEmptyProject('PROJECT_NATIVE_NO_BP', 'Legacy native project without Blueprint');
  noBlueprint.owner_uid = owner;
  delete noBlueprint.story_blueprint;
  await repo.saveProjectAtomic(owner, noBlueprint);
  assert.equal((await repo.getProject(owner, 'PROJECT_NATIVE_NO_BP'))?.project.title, 'Legacy native project without Blueprint');
  assert.equal(await repo.getProject('uid_other', 'PROJECT_NATIVE_BP_VALID'), null);
});

test('Step 6 Storage E2E [Mocked Native SQLCipher Integration]: CRUD, novels/chapters, checkpoints, revision snapshots, visual settings, animation refs, shots, restart recovery, backup restore, failed restore recovery, and owner isolation', async () => {
  const { plugin, corruptBackupJson } = createStatefulMockNativeStoragePlugin();
  const repo = new NativeSqliteRepository({ plugin });
  const ownerA = 'uid_alice';
  const ownerB = 'uid_bob';

  // 1. Create & Read & Update & Delete projects
  const wsInit = await nativeLoadWorkspaceProjects(ownerA, repo);
  assert.equal(wsInit.projects.length, 1);

  const proj1 = await nativeCreateProject(ownerA, repo, 'Yangon Rain Novel');
  const proj2 = await nativeCreateProject(ownerA, repo, 'Bagan Sunset Epics');
  assert.equal((await repo.listProjects(ownerA)).length, 3);

  await nativeActivateProject(ownerA, proj1.project.project_id, repo);
  const delAfter = await nativeDeleteProject(ownerA, proj2.project.project_id, repo);
  assert.equal(delAfter.projects.some((p) => p.project.project_id === proj2.project.project_id), false);

  // 2. Novels, Chapters/Parts, Shots, and Visual Settings Persistence
  const { chapter, scene, shot } = makeRichProjectFixtures();
  const styleCfg = createDefaultVisualStyleConfig();
  styleCfg.animationType = '3D Animation';
  styleCfg.animationStyle = 'Realistic 3D';
  styleCfg.artStyle = 'Photorealistic Sci-Fi Film';
  styleCfg.customInstructions = 'Keep brass lantern warm glow consistent across rain shots.';
  styleCfg.visualRefinement.lighting = 'Volumetric Lighting';

  const savedProj1 = await nativeSaveProjectPatch(
    ownerA,
    proj1.project.project_id,
    {
      chapters: [chapter],
      scenes: [scene],
      shots: [shot],
      visualStyleConfig: styleCfg,
    },
    repo
  );
  assert.equal(savedProj1.chapters.length, 1);
  assert.equal(savedProj1.scenes.length, 1);
  assert.equal(savedProj1.shots.length, 1);

  // Update single chapter part atomically & approve shot
  await repo.saveChapterPartAtomic(ownerA, proj1.project.project_id, 'CH_001', {
    ...chapter.parts[0],
    part_id: 'CH_001_PART_002',
    part_number: 2,
    title: 'အခန်း ၁ — အပိုင်း ၂',
    novel_text: 'မိုးရေစက်များကြားမှ ခေါင်းလောင်းသံ ပျံ့လွင့်လာသည်။',
  });
  const chaptersAfterPart = await repo.getProjectChapters(ownerA, proj1.project.project_id);
  assert.equal(chaptersAfterPart[0].parts.length, 2);

  const beforeShotGate = (await repo.getProject(ownerA, proj1.project.project_id))!;
  beforeShotGate.shots[0].stale_against_blueprint = true;
  beforeShotGate.shots[0].stale_reason = 'Approved Blueprint changed; shot needs revalidation.';
  await repo.saveProjectAtomic(ownerA, beforeShotGate);
  await assert.rejects(
    () => nativeApplyShotNonAiAction(ownerA, proj1.project.project_id, 'SH_001', 'APPROVE', repo),
    /Approved Blueprint changed/
  );

  const afterStaleGate = (await repo.getProject(ownerA, proj1.project.project_id))!;
  afterStaleGate.shots[0].stale_against_blueprint = false;
  afterStaleGate.shots[0].stale_reason = null;
  afterStaleGate.cinematic_intelligence = {
    schema_version: '1.0',
    generated_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    environments: [],
    initial_character_states: [],
    props: [],
    prop_changes: [],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [{
      finding_id: 'FIND_SHOT_APPROVAL_GATE',
      rule_code: 'CHARACTER_TELEPORTATION',
      severity: 'CRITICAL',
      category: 'Position',
      message: 'Unresolved shot transition jump.',
      affected_scene_id: 'SC_001',
      affected_shot_id: 'SH_001',
      affected_character_id: null,
      affected_prop_id: null,
      requires_user_review: true,
      resolved: false,
      suggested_fix: 'Align the next start frame with the prior end frame.',
    }],
    unresolved_ambiguities_count: 1,
    last_validated_at: '2026-12-09T00:00:00.000Z',
  };
  await repo.saveProjectAtomic(ownerA, afterStaleGate);
  await assert.rejects(
    () => nativeApplyShotNonAiAction(ownerA, proj1.project.project_id, 'SH_001', 'APPROVE', repo),
    /unresolved critical continuity issue/
  );

  const afterCriticalGate = (await repo.getProject(ownerA, proj1.project.project_id))!;
  afterCriticalGate.cinematic_intelligence!.continuity_findings[0].resolved = true;
  afterCriticalGate.cinematic_intelligence!.unresolved_ambiguities_count = 0;
  await repo.saveProjectAtomic(ownerA, afterCriticalGate);
  await nativeApplyShotNonAiAction(ownerA, proj1.project.project_id, 'SH_001', 'APPROVE', repo);
  const scenesShots = await repo.getProjectScenesAndShots(ownerA, proj1.project.project_id);
  assert.equal(scenesShots.shots[0].approval_status, 'approved');

  // 3. Save & Restore Checkpoints + Revision History + Animation Reference Library
  const latestProjForPause = (await repo.getProject(ownerA, proj1.project.project_id))!;
  const pausedProj = await nativePauseProcess(ownerA, latestProjForPause, 'process_01', repo);
  const latestCp = await repo.getLatestCheckpoint(ownerA, proj1.project.project_id, 'process_01');
  assert.ok(latestCp);
  assert.equal(latestCp.status, 'PAUSED');
  assert.equal(pausedProj.process_architecture?.process_01_run?.status, 'PAUSED');

  await repo.saveRevisionSnapshot({
    snapshot_id: 'SNAP_REV_001',
    project_id: proj1.project.project_id,
    owner_uid: ownerA,
    kind: 'revision',
    fnv1a_digest: null,
    sha256_digest: 'sha256_test_rev_001',
    payload: chapter.parts[0],
    created_at: '2026-11-27T10:00:00.000Z',
  });
  const snapshots = await repo.listRevisionSnapshots(ownerA, proj1.project.project_id);
  assert.equal(snapshots.length, 1);
  assert.equal((snapshots[0].payload as PartRecord).novel_text, chapter.parts[0].novel_text);

  const refLib = createEmptyAnimationReferenceLibrary();
  refLib.slots[0] = {
    ...refLib.slots[0],
    status: 'Successfully Classified',
    assigned_image: {
      image_id: 'IMG_REF_1',
      original_filename: 'burmese_noir.png',
      stored_filename: 'ref_burmese_noir.png',
      mime_type: 'image/png',
      file_size_bytes: 2048,
      sha256: 'abc123sha256',
      image_url: 'data:image/png;base64,iVBORw0KGgo=',
      uploaded_at: '2026-11-27T10:00:00.000Z',
      source_kind: 'user_upload',
    },
    assignment_source: 'user_corrected',
    custom_style_label: 'Burmese Noir Watercolor',
    approved: true,
    approved_at: '2026-11-27T10:00:00.000Z',
    updated_at: '2026-11-27T10:00:00.000Z',
    style_profile: {
      artAndRenderingStyle: 'Watercolor noir',
      lineArtAndOutline: 'Expressive brush ink',
      colorPalette: 'Indigo & amber',
      lightingAndShading: 'Soft wash shadows',
      textureAndMaterial: 'Cold-pressed paper',
      characterDesign: 'Grounded dramatic silhouette',
      dimensionalityAndDepth: '2.5D layered washes',
      animationCharacteristics: 'Atmospheric held poses',
    },
  };
  await repo.saveAnimationReferenceLibrary(ownerA, refLib);
  const loadedRefLib = await repo.getAnimationReferenceLibrary(ownerA);
  assert.equal(loadedRefLib?.slots[0].custom_style_label, 'Burmese Noir Watercolor');
  assert.equal(loadedRefLib?.slots[0].approved, true);
  assert.equal(loadedRefLib?.slots[0].assigned_image?.image_id, 'IMG_REF_1');

  // 4. App Restart & Data Recovery (new NativeSqliteRepository instance)
  await repo.close();
  const restartedRepo = new NativeSqliteRepository({ plugin });
  const recoveredProj = await restartedRepo.getProject(ownerA, proj1.project.project_id);
  assert.ok(recoveredProj);
  assert.ok(recoveredProj.visualStyleConfig);
  assert.equal(recoveredProj.visualStyleConfig.artStyle, 'Photorealistic Sci-Fi Film');
  assert.equal(recoveredProj.visualStyleConfig.visualRefinement.lighting, 'Volumetric Lighting');
  assert.equal(recoveredProj.chapters[0].parts.length, 2);
  assert.equal(recoveredProj.shots[0].approval_status, 'approved');
  assert.equal((await restartedRepo.listCheckpoints(ownerA, proj1.project.project_id)).length, 1);

  // 5. Backup Export & Restore
  const backupCreate = await nativeCreateBackup(ownerA, 'step6_checkpoint', restartedRepo);
  const exportedPkg = await restartedRepo.exportBackupPackage(ownerA, backupCreate.backup.backup_id);
  assert.equal(exportedPkg.manifest.backup_id, backupCreate.backup.backup_id);
  assert.equal(exportedPkg.payload.projects.length, 2);

  // Mutate project after backup, then restore from backup
  await nativeDeleteProject(ownerA, proj1.project.project_id, restartedRepo);
  assert.equal(await restartedRepo.getProject(ownerA, proj1.project.project_id), null);

  const restored = await nativeRestoreBackup(ownerA, backupCreate.backup.backup_id, restartedRepo);
  assert.ok(restored.pre_restore_backup_id);
  const projAfterRestore = await restartedRepo.getProject(ownerA, proj1.project.project_id);
  assert.ok(projAfterRestore);
  assert.ok(projAfterRestore.visualStyleConfig);
  assert.equal(projAfterRestore.visualStyleConfig.artStyle, 'Photorealistic Sci-Fi Film');

  // 6. Failed Restore Recovery (tampered checksum MUST fail BEFORE touching live projects)
  const preCorruptCount = (await restartedRepo.listProjects(ownerA)).length;
  const tamperedBackup = await restartedRepo.createBackup(ownerA, 'to_corrupt');
  corruptBackupJson(ownerA, tamperedBackup.backup_id, (json) =>
    json.replace('Yangon Rain Novel', 'TAMPERED_TITLE')
  );
  await assert.rejects(
    restartedRepo.restoreBackup(ownerA, tamperedBackup.backup_id),
    /tamper|checksum|digest|integrity/i
  );
  // Live projects remain completely untouched & uncorrupted!
  assert.equal((await restartedRepo.listProjects(ownerA)).length, preCorruptCount);
  assert.equal((await restartedRepo.getProject(ownerA, proj1.project.project_id))?.project.title, 'Yangon Rain Novel');

  // Also reject foreign-owner backup injection
  const foreignBackupId = 'BKP_FOREIGN_1';
  const foreignProject = {
    ...normalizeProject(createEmptyProject('P_FOR', 'Foreign')),
    owner_uid: ownerB,
  };
  const foreignEnv = await sealBackupEnvelope({
    backup_id: foreignBackupId,
    owner_uid: ownerB,
    label: 'bad_owner',
    created_at: '2026-11-27T11:00:00.000Z',
    projects: [foreignProject],
    payload: {
      active_project_id: 'P_FOR',
      projects: [foreignProject],
    },
  });
  await plugin.saveBackupRecord({
    ownerUid: ownerA,
    manifest: {
      backup_id: foreignBackupId,
      owner_uid: ownerA,
      label: 'bad_owner',
      projects_count: 1,
      size_bytes: 512,
      sha256_digest: foreignEnv.sha256_digest,
      fnv1a_compat_digest: foreignEnv.fnv1a_compat_digest,
      created_at: '2026-11-27T11:00:00.000Z',
    },
    envelopeJson: JSON.stringify(foreignEnv),
    maxBackupsPerOwner: 12,
  });
  await assert.rejects(restartedRepo.restoreBackup(ownerA, foreignBackupId), /Backup owner_uid does not match the active user account/i);

  // 7. Owner Isolation (Account B cannot read, overwrite, or delete Account A's projects or refs)
  assert.equal(await restartedRepo.getProject(ownerB, proj1.project.project_id), null);
  assert.equal(await restartedRepo.deleteProject(ownerB, proj1.project.project_id), false);
  assert.equal(await restartedRepo.getAnimationReferenceLibrary(ownerB), null);
  await assert.rejects(
    restartedRepo.saveProjectAtomic(ownerB, projAfterRestore),
    /belongs to another account/i
  );
});


test('NativeSqliteRepository forwards expectedUpdatedAt to the native transaction and maps VERSION_CONFLICT', async () => {
  const { plugin } = createStatefulMockNativeStoragePlugin();
  const repo = new NativeSqliteRepository({ plugin });
  const owner = 'uid_native_optimistic';
  const initial = createEmptyProject('PROJECT_NATIVE_OPTIMISTIC', 'Initial title');
  initial.owner_uid = owner;

  const created = await repo.saveProjectAtomic(owner, initial);
  const expected = created.project.updated_at!;
  const validUpdate = structuredClone(created);
  validUpdate.project.title = 'Winning update';
  const saved = await repo.saveProjectAtomic(owner, validUpdate, { expectedUpdatedAt: expected });
  assert.equal(saved.project.title, 'Winning update');

  const staleUpdate = structuredClone(created);
  staleUpdate.project.title = 'Stale update';
  // Use a deterministic stale version token; two fast writes can share the same millisecond timestamp.
  const staleExpected = new Date(0).toISOString();
  await assert.rejects(
    () => repo.saveProjectAtomic(owner, staleUpdate, { expectedUpdatedAt: staleExpected }),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      error.code === 'VERSION_CONFLICT'
  );
  const afterConflict = await repo.getProject(owner, created.project.project_id);
  assert.equal(afterConflict?.project.title, 'Winning update');
  assert.equal(afterConflict?.project.updated_at, saved.project.updated_at);
  assert.equal(await repo.getProject('uid_other_owner', created.project.project_id), null);
});


test('Native SQLCipher repository bridge keeps Hook Bank owner-scoped and independent from project deletion', async () => {
  const mock = createStatefulMockNativeStoragePlugin();
  const repo = new NativeSqliteRepository({ plugin: mock.plugin });
  const makeRecord = (
    ownerUid: string,
    hookId: string,
    createdAt = '2026-12-30T10:00:00.000Z',
    sourceProjectId: string | null = null,
  ): HookBankRecord => ({
    owner_uid: ownerUid,
    hook_id: hookId,
    hook: {
      id: 'H1',
      title: 'The Rain Archive',
      genre: 'Mystery',
      location: 'Mandalay',
      protagonist_name: 'Mya',
      hook: 'Mya must cross the flooded market before the evidence disappears.',
    },
    status: 'saved',
    source_project_id: sourceProjectId,
    used_project_ids: [],
    target_chapters: 8,
    created_at: createdAt,
    updated_at: createdAt,
  });

  const source = await repo.saveProjectAtomic(
    'uid_native_alice',
    createEmptyProject('PROJECT_HOOK_SOURCE', 'Hook source'),
  );
  const first = makeRecord('uid_native_alice', 'hook_batch_001', '2026-12-29T10:00:00.000Z', source.project.project_id);
  const second = makeRecord('uid_native_alice', 'hook_batch_002', '2026-12-30T10:00:00.000Z', source.project.project_id);
  const bob = makeRecord('uid_native_bob', 'hook_batch_001');

  await repo.saveHookBankRecord('uid_native_alice', first);
  await repo.saveHookBankRecord('uid_native_alice', second);
  await repo.saveHookBankRecord('uid_native_bob', bob);
  assert.deepEqual(
    (await repo.listHookBankRecords('uid_native_alice')).map((record) => record.hook_id),
    ['hook_batch_002', 'hook_batch_001'],
  );
  assert.equal((await repo.getHookBankRecord('uid_native_bob', 'hook_batch_001'))?.owner_uid, 'uid_native_bob');

  const updated = await repo.saveHookBankRecord('uid_native_alice', {
    ...first,
    status: 'used',
    created_at: '2026-12-31T10:00:00.000Z',
    updated_at: '2026-12-31T11:00:00.000Z',
    used_project_ids: ['PROJECT_USED'],
  });
  assert.equal(updated.created_at, first.created_at);
  await assert.rejects(
    () => repo.saveHookBankRecord('uid_native_alice', bob),
    /owner_uid does not match/,
  );

  await repo.deleteHookBankRecord('uid_native_alice', 'hook_batch_001');
  assert.equal(await repo.getHookBankRecord('uid_native_alice', 'hook_batch_001'), null);
  assert.ok(await repo.getHookBankRecord('uid_native_alice', 'hook_batch_002'));
  assert.ok(await repo.getHookBankRecord('uid_native_bob', 'hook_batch_001'));

  const survivesDelete = makeRecord(
    'uid_native_alice',
    'hook_project_independent',
    '2026-12-31T12:00:00.000Z',
    source.project.project_id,
  );
  await repo.saveHookBankRecord('uid_native_alice', survivesDelete);
  assert.equal(await repo.deleteProject('uid_native_alice', source.project.project_id), true);
  assert.equal(
    (await repo.getHookBankRecord('uid_native_alice', 'hook_project_independent'))?.source_project_id,
    source.project.project_id,
  );
  await repo.close();
});
