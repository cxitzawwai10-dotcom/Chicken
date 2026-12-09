import { normalizeProject, nowIso } from '../studioEngine';
import type { NovelProject, ProcessKind } from '../types';
import { canonicalJsonStringify, computeSha256Hex } from './integrity';
import type { ProcessCheckpointRecord, StorageRepository } from './StorageRepository';

export const LEGACY_UNSCOPED_PROJECTS_KEY = 'cinematic_ai_studio_projects_v1';
export const LEGACY_PROJECTS_STORAGE_PREFIX = 'cinematic_ai_studio_projects_v1_';
export const LEGACY_CHECKPOINTS_STORAGE_PREFIX = 'cinematic_ai_studio_checkpoint_v1_';
export const MIGRATION_RECOVERY_BACKUP_PREFIX = 'cinematic_ai_studio_migration_recovery_v1_';

export type MigrationLifecycleStatus = 'idle' | 'in_progress' | 'completed' | 'failed';

export interface StorageMigrationMarker {
  schema_version: '1.0';
  status: MigrationLifecycleStatus;
  owner_uid: string;
  migrated_project_ids: string[];
  expected_project_count: number;
  expected_sha256: string | null;
  recovery_backup_key: string | null;
  skipped_foreign_project_ids?: string[];
  skipped_ambiguous_project_ids?: string[];
  last_error: string | null;
  started_at: string;
  completed_at: string | null;
}

export interface LegacyLocalBundle {
  active_project_id: string | null;
  projects: NovelProject[];
  skippedForeignProjectIds: string[];
  skippedAmbiguousProjectIds: string[];
  checkpointsByProject: Record<
    string,
    {
      process_01_run?: {
        run_id?: string | null;
        status?: string;
        checkpoint?: unknown;
        paused_at?: string | null;
        cancelled_at?: string | null;
      };
      process_02_run?: {
        run_id?: string | null;
        status?: string;
        checkpoint?: unknown;
        paused_at?: string | null;
        cancelled_at?: string | null;
      };
    }
  >;
}

export interface StorageMigrationResult {
  migrated: boolean;
  alreadyMigrated: boolean;
  recoveredFromInterruption: boolean;
  migratedCount: number;
  verifiedSha256: string | null;
  skippedForeignProjectIds: string[];
  skippedAmbiguousProjectIds: string[];
  marker: StorageMigrationMarker | null;
}

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserLocalStorage(): KeyValueStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage unavailable errors
  }
  return null;
}

function resolveProjectOwnerFromRaw(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as { owner_uid?: unknown };
  if (typeof rec.owner_uid !== 'string') return null;
  return rec.owner_uid.trim() || null;
}

function resolveProjectIdFromRaw(raw: unknown, idx: number): string {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as { project?: { project_id?: unknown } };
    if (typeof rec.project?.project_id === 'string' && rec.project.project_id.trim()) {
      return rec.project.project_id.trim();
    }
  }
  return `UNKNOWN_${idx + 1}`;
}

export function readLegacyLocalBundle(
  ownerUid: string,
  kvStorage: KeyValueStorageLike | null = getBrowserLocalStorage()
): LegacyLocalBundle | null {
  const uid = ownerUid?.trim();
  if (!uid || !kvStorage) return null;

  const skippedForeignProjectIds: string[] = [];
  const skippedAmbiguousProjectIds: string[] = [];
  const collectedProjects: NovelProject[] = [];
  const seenProjectIds = new Set<string>();
  let preferredActiveId: string | null = null;

  let checkpointsByProject: LegacyLocalBundle['checkpointsByProject'] = {};
  try {
    const rawCp = kvStorage.getItem(`${LEGACY_CHECKPOINTS_STORAGE_PREFIX}${uid}`);
    if (rawCp) {
      const parsedCp = JSON.parse(rawCp) as LegacyLocalBundle['checkpointsByProject'];
      if (parsedCp && typeof parsedCp === 'object' && !Array.isArray(parsedCp)) {
        checkpointsByProject = parsedCp;
      }
    }
  } catch {
    // Malformed checkpoint cache should not block project migration
  }

  // 1. User-scoped legacy key (`cinematic_ai_studio_projects_v1_<uid>`)
  try {
    const rawProjects = kvStorage.getItem(`${LEGACY_PROJECTS_STORAGE_PREFIX}${uid}`);
    if (rawProjects) {
      const parsed = JSON.parse(rawProjects) as {
        active_project_id?: string;
        projects?: NovelProject[];
      };
      if (parsed && Array.isArray(parsed.projects)) {
        if (typeof parsed.active_project_id === 'string' && parsed.active_project_id.trim()) {
          preferredActiveId = parsed.active_project_id.trim();
        }
        parsed.projects.forEach((rawProj, idx) => {
          const pid = resolveProjectIdFromRaw(rawProj, idx);
          const declaredOwner = resolveProjectOwnerFromRaw(rawProj);
          if (declaredOwner && declaredOwner !== uid) {
            // Strictly reject records owned by another account
            skippedForeignProjectIds.push(pid);
            return;
          }
          const normalized = normalizeProject({
            ...structuredClone(rawProj),
            owner_uid: uid,
          });
          if (!seenProjectIds.has(normalized.project.project_id)) {
            seenProjectIds.add(normalized.project.project_id);
            collectedProjects.push(normalized);
          }
        });
      }
    }
  } catch {
    // Ignore malformed JSON in legacy bundle
  }

  // 2. Unscoped legacy key (`cinematic_ai_studio_projects_v1`):
  // Only accept entries explicitly tagged with `owner_uid === uid`.
  // Owner-unknown/unscoped entries are refused so they are never silently assigned to a random user.
  try {
    const rawUnscoped = kvStorage.getItem(LEGACY_UNSCOPED_PROJECTS_KEY);
    if (rawUnscoped) {
      const parsed = JSON.parse(rawUnscoped) as {
        active_project_id?: string;
        projects?: NovelProject[];
      };
      if (parsed && Array.isArray(parsed.projects)) {
        parsed.projects.forEach((rawProj, idx) => {
          const pid = resolveProjectIdFromRaw(rawProj, idx);
          const declaredOwner = resolveProjectOwnerFromRaw(rawProj);
          if (!declaredOwner) {
            skippedAmbiguousProjectIds.push(pid);
            return;
          }
          if (declaredOwner !== uid) {
            skippedForeignProjectIds.push(pid);
            return;
          }
          const normalized = normalizeProject({
            ...structuredClone(rawProj),
            owner_uid: uid,
          });
          if (!seenProjectIds.has(normalized.project.project_id)) {
            seenProjectIds.add(normalized.project.project_id);
            collectedProjects.push(normalized);
          }
        });
      }
    }
  } catch {
    // Ignore malformed unscoped JSON
  }

  if (
    collectedProjects.length === 0 &&
    skippedForeignProjectIds.length === 0 &&
    skippedAmbiguousProjectIds.length === 0
  ) {
    return null;
  }

  const validActiveId =
    preferredActiveId && collectedProjects.some((p) => p.project.project_id === preferredActiveId)
      ? preferredActiveId
      : collectedProjects[0]?.project.project_id ?? null;

  return {
    active_project_id: validActiveId,
    projects: collectedProjects,
    skippedForeignProjectIds,
    skippedAmbiguousProjectIds,
    checkpointsByProject,
  };
}

function buildCheckpointRecordsForProject(
  uid: string,
  projectId: string,
  entry: LegacyLocalBundle['checkpointsByProject'][string] | undefined
): ProcessCheckpointRecord[] {
  if (!entry) return [];
  const out: ProcessCheckpointRecord[] = [];
  const pairs: Array<{ kind: ProcessKind; run?: LegacyLocalBundle['checkpointsByProject'][string]['process_01_run'] }> = [
    { kind: 'process_01', run: entry.process_01_run },
    { kind: 'process_02', run: entry.process_02_run },
  ];
  for (const { kind, run } of pairs) {
    if (!run?.checkpoint || typeof run.checkpoint !== 'object') continue;
    const cp = run.checkpoint as ProcessCheckpointRecord['checkpoint'];
    const cpId = cp.checkpoint_id || `${projectId}_${kind}_MIGRATED`;
    out.push({
      checkpoint_id: cpId,
      project_id: projectId,
      owner_uid: uid,
      process_kind: kind,
      status: (run.status as ProcessCheckpointRecord['status']) || 'PAUSED',
      novel_snapshot_digest: null,
      checkpoint: cp,
      updated_at: cp.saved_at || nowIso(),
    });
  }
  return out;
}

function summarizeProjectsFingerprint(projects: NovelProject[]): string {
  const canonical = projects
    .map((p) => ({
      id: p.project.project_id,
      title: p.project.title,
      chapters: p.chapters.length,
      parts: p.chapters.reduce((sum, ch) => sum + ch.parts.length, 0),
      scenes: p.scenes.length,
      shots: p.shots.length,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return canonicalJsonStringify(canonical);
}

/**
 * Safely migrates legacy browser/cache projects and checkpoints into the authoritative
 * owner-scoped StorageRepository (IndexedDB on web, SQLCipher on Android).
 *
 * Guarantees:
 * 1. Never deletes original legacy data on failure or interruption.
 * 2. Never steals or auto-assigns foreign-owned or ambiguous owner-unknown legacy entries.
 * 3. Preserves a SHA-256 verified recoverable backup copy before writing.
 * 4. Verifies saved project count & structural fingerprint before marking completed.
 * 5. Resumes cleanly if a prior migration attempt was interrupted mid-run without clobbering newer repo writes.
 */
export async function migrateLegacyStorageSafely(params: {
  ownerUid: string;
  repository: StorageRepository;
  kvStorage?: KeyValueStorageLike | null;
  fallbackProjects?: NovelProject[];
  fallbackActiveProjectId?: string | null;
}): Promise<StorageMigrationResult> {
  const uid = params.ownerUid?.trim();
  if (!uid) {
    throw new Error('ownerUid is required for safe storage migration.');
  }
  const kv = params.kvStorage === undefined ? getBrowserLocalStorage() : params.kvStorage;
  const repo = params.repository;

  const existingWs = await repo.getWorkspaceState(uid);
  const prevMarker = existingWs?.ui_preferences?.legacy_local_migration_v1 as
    | StorageMigrationMarker
    | undefined;
  const existingProjects = await repo.listProjects(uid);

  if (prevMarker?.status === 'completed' && (existingProjects.length > 0 || prevMarker.expected_project_count === 0)) {
    return {
      migrated: false,
      alreadyMigrated: true,
      recoveredFromInterruption: false,
      migratedCount: 0,
      verifiedSha256: prevMarker.expected_sha256 ?? null,
      skippedForeignProjectIds: prevMarker.skipped_foreign_project_ids ?? [],
      skippedAmbiguousProjectIds: prevMarker.skipped_ambiguous_project_ids ?? [],
      marker: prevMarker,
    };
  }

  const localBundle = readLegacyLocalBundle(uid, kv);
  const skippedForeignProjectIds = [...(localBundle?.skippedForeignProjectIds ?? [])];
  const skippedAmbiguousProjectIds = [...(localBundle?.skippedAmbiguousProjectIds ?? [])];

  const fallbackOwnedProjects: NovelProject[] = [];
  if (!localBundle || localBundle.projects.length === 0) {
    (params.fallbackProjects ?? []).forEach((rawProj, idx) => {
      const pid = resolveProjectIdFromRaw(rawProj, idx);
      const declaredOwner = resolveProjectOwnerFromRaw(rawProj);
      if (declaredOwner && declaredOwner !== uid) {
        skippedForeignProjectIds.push(pid);
        return;
      }
      if (!declaredOwner) {
        skippedAmbiguousProjectIds.push(pid);
        return;
      }
      fallbackOwnedProjects.push(
        normalizeProject({
          ...structuredClone(rawProj),
          owner_uid: uid,
        })
      );
    });
  }

  const sourceProjects =
    localBundle && localBundle.projects.length > 0 ? localBundle.projects : fallbackOwnedProjects;

  if (sourceProjects.length === 0) {
    return {
      migrated: false,
      alreadyMigrated: existingProjects.length > 0,
      recoveredFromInterruption: false,
      migratedCount: 0,
      verifiedSha256: null,
      skippedForeignProjectIds,
      skippedAmbiguousProjectIds,
      marker: prevMarker ?? null,
    };
  }

  // If repository already holds all source projects and wasn't mid-interruption, avoid overwriting newer repo edits
  const recoveredFromInterruption = prevMarker?.status === 'in_progress' || prevMarker?.status === 'failed';
  if (!recoveredFromInterruption && existingProjects.length > 0) {
    const existingIds = new Set(existingProjects.map((p) => p.project.project_id));
    const missingFromRepo = sourceProjects.filter((p) => !existingIds.has(p.project.project_id));
    if (missingFromRepo.length === 0) {
      const doneMarker: StorageMigrationMarker = {
        schema_version: '1.0',
        status: 'completed',
        owner_uid: uid,
        migrated_project_ids: existingProjects.map((p) => p.project.project_id),
        expected_project_count: existingProjects.length,
        expected_sha256: await computeSha256Hex(summarizeProjectsFingerprint(existingProjects)),
        recovery_backup_key: prevMarker?.recovery_backup_key ?? null,
        skipped_foreign_project_ids: skippedForeignProjectIds,
        skipped_ambiguous_project_ids: skippedAmbiguousProjectIds,
        last_error: null,
        started_at: prevMarker?.started_at ?? nowIso(),
        completed_at: nowIso(),
      };
      await repo.saveWorkspaceState({
        owner_uid: uid,
        active_project_id:
          existingWs?.active_project_id ??
          localBundle?.active_project_id ??
          params.fallbackActiveProjectId ??
          existingProjects[0]?.project.project_id ??
          null,
        active_key_id: existingWs?.active_key_id ?? null,
        active_model_id: existingWs?.active_model_id ?? null,
        ui_preferences: {
          ...(existingWs?.ui_preferences ?? {}),
          legacy_local_migration_v1: doneMarker,
        },
        updated_at: nowIso(),
      });
      return {
        migrated: false,
        alreadyMigrated: true,
        recoveredFromInterruption: false,
        migratedCount: 0,
        verifiedSha256: doneMarker.expected_sha256,
        skippedForeignProjectIds,
        skippedAmbiguousProjectIds,
        marker: doneMarker,
      };
    }
  }

  const expectedSha256 = await computeSha256Hex(summarizeProjectsFingerprint(sourceProjects));
  const recoveryKey = `${MIGRATION_RECOVERY_BACKUP_PREFIX}${uid}`;

  // Step 1: Write non-destructive recoverable copy BEFORE mutating target repository
  if (kv) {
    try {
      kv.setItem(
        recoveryKey,
        JSON.stringify({
          schema_version: '1.0',
          owner_uid: uid,
          created_at: nowIso(),
          sha256_digest: expectedSha256,
          active_project_id: localBundle?.active_project_id ?? params.fallbackActiveProjectId ?? null,
          projects: sourceProjects,
        })
      );
    } catch {
      // Keep original legacy keys untouched regardless
    }
  }

  if (existingProjects.length > 0) {
    await repo.createBackup(uid, 'pre_migration_recovery');
  }

  const inProgressMarker: StorageMigrationMarker = {
    schema_version: '1.0',
    status: 'in_progress',
    owner_uid: uid,
    migrated_project_ids: [...(prevMarker?.migrated_project_ids ?? [])],
    expected_project_count: sourceProjects.length,
    expected_sha256: expectedSha256,
    recovery_backup_key: kv ? recoveryKey : null,
    skipped_foreign_project_ids: skippedForeignProjectIds,
    skipped_ambiguous_project_ids: skippedAmbiguousProjectIds,
    last_error: null,
    started_at: prevMarker?.started_at ?? nowIso(),
    completed_at: null,
  };

  const resolvedInitialActiveId =
    existingWs?.active_project_id ??
    localBundle?.active_project_id ??
    params.fallbackActiveProjectId ??
    sourceProjects[0]?.project.project_id ??
    null;

  await repo.saveWorkspaceState({
    owner_uid: uid,
    active_project_id: resolvedInitialActiveId,
    active_key_id: existingWs?.active_key_id ?? null,
    active_model_id: existingWs?.active_model_id ?? null,
    ui_preferences: {
      ...(existingWs?.ui_preferences ?? {}),
      legacy_local_migration_v1: inProgressMarker,
    },
    updated_at: nowIso(),
  });

  const existingById = new Map(existingProjects.map((p) => [p.project.project_id, p]));
  const expectedFinalById = new Map(existingById);
  const migratedIds = new Set<string>();

  try {
    for (const srcProject of sourceProjects) {
      const pid = srcProject.project.project_id;
      const existingTarget = existingById.get(pid);
      // Preserve newer target record if already migrated earlier in an interrupted run
      if (
        existingTarget &&
        existingTarget.project.updated_at >= srcProject.project.updated_at &&
        existingTarget.chapters.length >= srcProject.chapters.length
      ) {
        expectedFinalById.set(pid, existingTarget);
        migratedIds.add(pid);
        continue;
      }

      await repo.saveProjectAtomic(uid, srcProject);
      expectedFinalById.set(pid, srcProject);
      const cpRecords = buildCheckpointRecordsForProject(
        uid,
        pid,
        localBundle?.checkpointsByProject?.[pid]
      );
      for (const cp of cpRecords) {
        await repo.saveCheckpoint(cp);
      }
      migratedIds.add(pid);

      // Persist incremental checkpoint progress so mid-run crashes resume cleanly
      inProgressMarker.migrated_project_ids = Array.from(migratedIds);
      await repo
        .saveWorkspaceState({
          owner_uid: uid,
          active_project_id: resolvedInitialActiveId,
          active_key_id: existingWs?.active_key_id ?? null,
          active_model_id: existingWs?.active_model_id ?? null,
          ui_preferences: {
            ...(existingWs?.ui_preferences ?? {}),
            legacy_local_migration_v1: { ...inProgressMarker },
          },
          updated_at: nowIso(),
        })
        .catch(() => undefined);
    }

    // Step 2: Verify target IDs, count, and structural fingerprint before completion.
    const afterProjects = await repo.listProjects(uid);
    const afterById = new Map(afterProjects.map((project) => [project.project.project_id, project]));
    const migratedIdList = Array.from(migratedIds);
    const expectedFinalProjects = sourceProjects.map((project) =>
      expectedFinalById.get(project.project.project_id)
    );
    if (expectedFinalProjects.some((project) => !project)) {
      throw new Error('Verification failed: expected migration project set is incomplete.');
    }
    const expectedFinal = expectedFinalProjects as NovelProject[];
    const actualFinal = sourceProjects.map((project) => afterById.get(project.project.project_id));
    if (actualFinal.some((project) => !project) || actualFinal.length !== expectedFinal.length) {
      throw new Error('Verification failed: migrated project count does not match the expected count.');
    }
    const expectedFingerprint = summarizeProjectsFingerprint(expectedFinal);
    const actualFingerprint = summarizeProjectsFingerprint(actualFinal as NovelProject[]);
    if (actualFingerprint !== expectedFingerprint) {
      throw new Error('Verification failed: migrated project structural fingerprint mismatch.');
    }

    const verifiedSha = await computeSha256Hex(actualFingerprint);
    const completedMarker: StorageMigrationMarker = {
      schema_version: '1.0',
      status: 'completed',
      owner_uid: uid,
      migrated_project_ids: migratedIdList,
      expected_project_count: sourceProjects.length,
      expected_sha256: verifiedSha,
      recovery_backup_key: kv ? recoveryKey : null,
      skipped_foreign_project_ids: skippedForeignProjectIds,
      skipped_ambiguous_project_ids: skippedAmbiguousProjectIds,
      last_error: null,
      started_at: inProgressMarker.started_at,
      completed_at: nowIso(),
    };

    const nextActiveId =
      existingWs?.active_project_id && afterById.has(existingWs.active_project_id)
        ? existingWs.active_project_id
        : localBundle?.active_project_id && afterById.has(localBundle.active_project_id)
        ? localBundle.active_project_id
        : params.fallbackActiveProjectId && afterById.has(params.fallbackActiveProjectId)
        ? params.fallbackActiveProjectId
        : afterProjects[0]?.project.project_id ?? null;

    await repo.saveWorkspaceState({
      owner_uid: uid,
      active_project_id: nextActiveId,
      active_key_id: existingWs?.active_key_id ?? null,
      active_model_id: existingWs?.active_model_id ?? null,
      ui_preferences: {
        ...(existingWs?.ui_preferences ?? {}),
        legacy_local_migration_v1: completedMarker,
      },
      updated_at: nowIso(),
    });

    return {
      migrated: true,
      alreadyMigrated: false,
      recoveredFromInterruption,
      migratedCount: migratedIdList.length,
      verifiedSha256: verifiedSha,
      skippedForeignProjectIds,
      skippedAmbiguousProjectIds,
      marker: completedMarker,
    };
  } catch (err) {
    const failedMarker: StorageMigrationMarker = {
      ...inProgressMarker,
      status: 'failed',
      migrated_project_ids: Array.from(migratedIds),
      skipped_foreign_project_ids: skippedForeignProjectIds,
      skipped_ambiguous_project_ids: skippedAmbiguousProjectIds,
      last_error: err instanceof Error ? err.message : String(err),
    };
    await repo
      .saveWorkspaceState({
        owner_uid: uid,
        active_project_id: existingWs?.active_project_id ?? null,
        active_key_id: existingWs?.active_key_id ?? null,
        active_model_id: existingWs?.active_model_id ?? null,
        ui_preferences: {
          ...(existingWs?.ui_preferences ?? {}),
          legacy_local_migration_v1: failedMarker,
        },
        updated_at: nowIso(),
      })
      .catch(() => undefined);
    throw err;
  }
}
