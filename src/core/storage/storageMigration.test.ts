import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject, normalizeProject, nowIso } from '../studioEngine';
import type {
  AnimationReferenceLibraryState,
  ChapterRecord,
  NovelProject,
  PartRecord,
  ProcessKind,
  SceneRecord,
  ShotRecord,
} from '../types';
import type {
  BackupManifestRecord,
  HookBankRecord,
  LocalBackupPackage,
  LocalTelemetryEvent,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  StorageRepository,
  StorageStatsSummary,
  WorkspaceStateRecord,
} from './StorageRepository';
import {
  LEGACY_CHECKPOINTS_STORAGE_PREFIX,
  LEGACY_PROJECTS_STORAGE_PREFIX,
  LEGACY_UNSCOPED_PROJECTS_KEY,
  MIGRATION_RECOVERY_BACKUP_PREFIX,
  migrateLegacyStorageSafely,
  readLegacyLocalBundle,
  type KeyValueStorageLike,
} from './storageMigration';

function createInMemoryKvStorage(): KeyValueStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createInMemoryRepository(): StorageRepository {
  const workspaces = new Map<string, WorkspaceStateRecord>();
  const projects = new Map<string, Map<string, NovelProject>>();
  const checkpoints = new Map<string, ProcessCheckpointRecord[]>();
  const backups = new Map<string, BackupManifestRecord[]>();
  const hookBank = new Map<string, Map<string, HookBankRecord>>();

  const getUserProjects = (uid: string) => {
    let map = projects.get(uid);
    if (!map) {
      map = new Map<string, NovelProject>();
      projects.set(uid, map);
    }
    return map;
  };

  const getUserHooks = (uid: string) => {
    let map = hookBank.get(uid);
    if (!map) {
      map = new Map<string, HookBankRecord>();
      hookBank.set(uid, map);
    }
    return map;
  };

  return {
    backend: 'indexeddb',
    async getWorkspaceState(uid) {
      const ws = workspaces.get(uid);
      return ws ? structuredClone(ws) : null;
    },
    async saveWorkspaceState(state) {
      workspaces.set(state.owner_uid, structuredClone(state));
      return structuredClone(state);
    },
    async listProjects(uid) {
      return Array.from(getUserProjects(uid).values()).map((p) => structuredClone(p));
    },
    async getProject(uid, projectId) {
      const hit = getUserProjects(uid).get(projectId);
      return hit ? structuredClone(hit) : null;
    },
    async saveProjectAtomic(uid, project) {
      const copy = normalizeProject({ ...structuredClone(project), owner_uid: uid });
      getUserProjects(uid).set(copy.project.project_id, copy);
      return structuredClone(copy);
    },
    async deleteProject(uid, projectId) {
      return getUserProjects(uid).delete(projectId);
    },
    async saveHookBankRecord(uid, record) {
      if (record.owner_uid !== uid) throw new Error('Hook bank owner mismatch.');
      const map = getUserHooks(uid);
      const current = map.get(record.hook_id);
      const saved = structuredClone({ ...record, created_at: current?.created_at ?? record.created_at });
      map.set(saved.hook_id, saved);
      return structuredClone(saved);
    },
    async getHookBankRecord(uid, hookId) {
      const record = getUserHooks(uid).get(hookId);
      return record ? structuredClone(record) : null;
    },
    async listHookBankRecords(uid) {
      return Array.from(getUserHooks(uid).values())
        .map((record) => structuredClone(record))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async deleteHookBankRecord(uid, hookId) {
      getUserHooks(uid).delete(hookId);
    },
    async getProjectChapters(uid, projectId): Promise<ChapterRecord[]> {
      return getUserProjects(uid).get(projectId)?.chapters ?? [];
    },
    async saveChapterPartAtomic(_uid, _projectId, _chapterId, part): Promise<PartRecord> {
      return part;
    },
    async getProjectScenesAndShots(
      uid,
      projectId
    ): Promise<{ scenes: SceneRecord[]; shots: ShotRecord[] }> {
      const proj = getUserProjects(uid).get(projectId);
      return { scenes: proj?.scenes ?? [], shots: proj?.shots ?? [] };
    },
    async saveCheckpoint(record) {
      const key = `${record.owner_uid}:${record.project_id}`;
      const list = checkpoints.get(key) ?? [];
      list.push(structuredClone(record));
      checkpoints.set(key, list);
      return structuredClone(record);
    },
    async getLatestCheckpoint(uid, projectId, kind: ProcessKind) {
      const list = (checkpoints.get(`${uid}:${projectId}`) ?? []).filter(
        (c) => c.process_kind === kind
      );
      return list[list.length - 1] ?? null;
    },
    async listCheckpoints(uid, projectId) {
      return structuredClone(checkpoints.get(`${uid}:${projectId}`) ?? []);
    },
    async saveRevisionSnapshot(record: RevisionSnapshotRecord) {
      return record;
    },
    async listRevisionSnapshots() {
      return [];
    },
    async getAnimationReferenceLibrary(): Promise<AnimationReferenceLibraryState | null> {
      return null;
    },
    async saveAnimationReferenceLibrary(
      uid,
      library
    ): Promise<OwnerScopedAnimationReferenceRecord> {
      return { owner_uid: uid, library, updated_at: nowIso() };
    },
    async createBackup(uid, label = 'backup') {
      const list = backups.get(uid) ?? [];
      const manifest: BackupManifestRecord = {
        backup_id: `BKP_${list.length + 1}`,
        owner_uid: uid,
        label,
        projects_count: getUserProjects(uid).size,
        size_bytes: 512,
        sha256_digest: 'sha256-test',
        fnv1a_compat_digest: 'fnv1a-test',
        created_at: nowIso(),
      };
      list.push(manifest);
      backups.set(uid, list);
      return manifest;
    },
    async listBackups(uid) {
      return structuredClone(backups.get(uid) ?? []);
    },
    async exportBackupPackage(uid, backupId): Promise<LocalBackupPackage> {
      const manifest = (backups.get(uid) ?? []).find((b) => b.backup_id === backupId);
      if (!manifest) throw new Error('Backup not found');
      return {
        schema_version: '1.0',
        manifest,
        payload: { active_project_id: null, projects: await this.listProjects(uid) },
      };
    },
    async restoreBackup() {
      return {
        restored: true,
        pre_restore_backup_id: null,
        active_project_id: null,
        projects_count: 0,
      };
    },
    async appendTelemetryEvent(_event: LocalTelemetryEvent) {
      return undefined;
    },
    async listTelemetryEvents() {
      return [];
    },
    async getStorageStats(uid): Promise<StorageStatsSummary> {
      return {
        backend: 'indexeddb',
        owner_uid: uid,
        projects_count: getUserProjects(uid).size,
        chapters_count: 0,
        parts_count: 0,
        scenes_count: 0,
        shots_count: 0,
        checkpoints_count: 0,
        backups_count: (backups.get(uid) ?? []).length,
        backups_bytes: 0,
        has_animation_references: false,
      };
    },
    async close() {
      return undefined;
    },
  };
}

test('storageMigration: rejects foreign-owned and unscoped owner-unknown records without stealing them', () => {
  const kv = createInMemoryKvStorage();
  const aliceProj = normalizeProject({
    ...createEmptyProject('PROJ_ALICE', 'Alice Story'),
    owner_uid: 'uid_alice',
  });
  const foreignProj = normalizeProject({
    ...createEmptyProject('PROJ_BOB', 'Bob Secret'),
    owner_uid: 'uid_bob',
  });
  const orphanProj = normalizeProject({
    ...createEmptyProject('PROJ_ORPHAN', 'Orphan Draft'),
    owner_uid: undefined,
  });
  delete (orphanProj as { owner_uid?: string }).owner_uid;

  kv.setItem(
    `${LEGACY_PROJECTS_STORAGE_PREFIX}uid_alice`,
    JSON.stringify({
      active_project_id: 'PROJ_ALICE',
      projects: [aliceProj, foreignProj],
    })
  );
  kv.setItem(
    LEGACY_UNSCOPED_PROJECTS_KEY,
    JSON.stringify({
      projects: [orphanProj, foreignProj],
    })
  );

  const bundle = readLegacyLocalBundle('uid_alice', kv);
  assert.ok(bundle);
  assert.deepEqual(
    bundle.projects.map((p) => p.project.project_id),
    ['PROJ_ALICE']
  );
  assert.deepEqual(bundle.skippedForeignProjectIds, ['PROJ_BOB', 'PROJ_BOB']);
  assert.deepEqual(bundle.skippedAmbiguousProjectIds, ['PROJ_ORPHAN']);
});

test('storageMigration: migrates non-destructively with SHA-256 recovery backup and skips repeat runs', async () => {
  const kv = createInMemoryKvStorage();
  const repo = createInMemoryRepository();
  const aliceProj = normalizeProject({
    ...createEmptyProject('PROJ_A1', 'Yangon Midnight'),
    owner_uid: 'uid_alice',
  });

  const legacyProjectsJson = JSON.stringify({
    active_project_id: 'PROJ_A1',
    projects: [aliceProj],
  });
  kv.setItem(`${LEGACY_PROJECTS_STORAGE_PREFIX}uid_alice`, legacyProjectsJson);
  kv.setItem(
    `${LEGACY_CHECKPOINTS_STORAGE_PREFIX}uid_alice`,
    JSON.stringify({
      PROJ_A1: {
        process_01_run: {
          run_id: 'RUN_1',
          status: 'PAUSED',
          checkpoint: {
            checkpoint_id: 'CP_1',
            saved_at: '2026-11-27T01:00:00.000Z',
            stage_id: 'story_bible',
            stage_number: 3,
            completed_stage_ids: ['story_input'],
          },
        },
      },
    })
  );

  const res = await migrateLegacyStorageSafely({
    ownerUid: 'uid_alice',
    repository: repo,
    kvStorage: kv,
  });

  assert.equal(res.migrated, true);
  assert.equal(res.alreadyMigrated, false);
  assert.equal(res.migratedCount, 1);
  assert.ok(res.verifiedSha256 && res.verifiedSha256.length > 0);
  assert.equal(res.marker?.status, 'completed');

  // Legacy data MUST NOT be deleted
  assert.equal(kv.getItem(`${LEGACY_PROJECTS_STORAGE_PREFIX}uid_alice`), legacyProjectsJson);
  // Recovery backup MUST exist
  const recoveryRaw = kv.getItem(`${MIGRATION_RECOVERY_BACKUP_PREFIX}uid_alice`);
  assert.ok(recoveryRaw);
  const recovery = JSON.parse(recoveryRaw);
  assert.equal(recovery.owner_uid, 'uid_alice');
  assert.equal(recovery.projects.length, 1);

  // Checkpoints were migrated too
  const cps = await repo.listCheckpoints('uid_alice', 'PROJ_A1');
  assert.equal(cps.length, 1);
  assert.equal(cps[0].checkpoint_id, 'CP_1');

  // Second call must be idempotent no-op
  const second = await migrateLegacyStorageSafely({
    ownerUid: 'uid_alice',
    repository: repo,
    kvStorage: kv,
  });
  assert.equal(second.migrated, false);
  assert.equal(second.alreadyMigrated, true);
});

test('storageMigration: resumes interrupted migration without clobbering newer repo state', async () => {
  const kv = createInMemoryKvStorage();
  const repo = createInMemoryRepository();

  const olderProj1 = normalizeProject({
    ...createEmptyProject('PROJ_1', 'Old Title 1'),
    owner_uid: 'uid_alice',
  });
  olderProj1.project.updated_at = '2026-11-26T00:00:00.000Z';

  const newerRepoProj1 = normalizeProject({
    ...createEmptyProject('PROJ_1', 'Newer Edited Title 1'),
    owner_uid: 'uid_alice',
  });
  newerRepoProj1.project.updated_at = '2026-11-27T12:00:00.000Z';

  const proj2 = normalizeProject({
    ...createEmptyProject('PROJ_2', 'Second Story'),
    owner_uid: 'uid_alice',
  });

  kv.setItem(
    `${LEGACY_PROJECTS_STORAGE_PREFIX}uid_alice`,
    JSON.stringify({
      active_project_id: 'PROJ_2',
      projects: [olderProj1, proj2],
    })
  );

  // Simulate an interrupted run where PROJ_1 was already edited on device, PROJ_2 was not yet written
  await repo.saveProjectAtomic('uid_alice', newerRepoProj1);
  await repo.saveWorkspaceState({
    owner_uid: 'uid_alice',
    active_project_id: 'PROJ_1',
    active_key_id: null,
    active_model_id: null,
    ui_preferences: {
      legacy_local_migration_v1: {
        schema_version: '1.0',
        status: 'in_progress',
        owner_uid: 'uid_alice',
        migrated_project_ids: ['PROJ_1'],
        expected_project_count: 2,
        expected_sha256: null,
        recovery_backup_key: null,
        last_error: null,
        started_at: '2026-11-27T01:00:00.000Z',
        completed_at: null,
      },
    },
    updated_at: '2026-11-27T01:00:00.000Z',
  });

  const resumed = await migrateLegacyStorageSafely({
    ownerUid: 'uid_alice',
    repository: repo,
    kvStorage: kv,
  });

  assert.equal(resumed.migrated, true);
  assert.equal(resumed.recoveredFromInterruption, true);

  const saved1 = await repo.getProject('uid_alice', 'PROJ_1');
  const saved2 = await repo.getProject('uid_alice', 'PROJ_2');
  assert.equal(saved1?.project.title, 'Newer Edited Title 1');
  assert.equal(saved2?.project.title, 'Second Story');
});

test('storageMigration: refuses completion when persisted project fingerprint differs from legacy source', async () => {
  const kv = createInMemoryKvStorage();
  const repo = createInMemoryRepository();
  const legacyProject = normalizeProject({
    ...createEmptyProject('PROJ_CORRUPT', 'Original Legacy Title'),
    owner_uid: 'uid_alice',
  });
  const legacyKey = `${LEGACY_PROJECTS_STORAGE_PREFIX}uid_alice`;
  const legacyRaw = JSON.stringify({ projects: [legacyProject] });
  kv.setItem(legacyKey, legacyRaw);

  const corruptingRepo: StorageRepository = {
    ...repo,
    async saveProjectAtomic(uid, project) {
      const altered = structuredClone(project);
      altered.project.title = 'Unexpected Persisted Title';
      return repo.saveProjectAtomic(uid, altered);
    },
  };

  await assert.rejects(
    () =>
      migrateLegacyStorageSafely({
        ownerUid: 'uid_alice',
        repository: corruptingRepo,
        kvStorage: kv,
      }),
    /structural fingerprint mismatch/
  );

  assert.equal(kv.getItem(legacyKey), legacyRaw);
  const failedState = await repo.getWorkspaceState('uid_alice');
  const marker = failedState?.ui_preferences?.legacy_local_migration_v1 as {
    status?: string;
    last_error?: string;
  };
  assert.equal(marker.status, 'failed');
  assert.match(marker.last_error ?? '', /structural fingerprint mismatch/);
});
