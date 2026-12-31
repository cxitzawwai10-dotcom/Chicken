import type {
  AnimationReferenceLibraryState,
  CanonicalProcessStatus,
  ChapterRecord,
  NovelProject,
  PartRecord,
  ProcessKind,
  ProductionCheckpoint,
  SceneRecord,
  ShotRecord,
} from '../types';
import type { Stage1Hook } from '../stage1IdeaEngine';

export type StorageBackendKind = 'indexeddb' | 'sqlite_cipher';

export type HookBankStatus = 'saved' | 'used' | 'archived';

export interface HookBankRecord {
  owner_uid: string;
  /** Durable record identity; deliberately distinct from the transient H1-H5 source slot. */
  hook_id: string;
  hook: Stage1Hook;
  status: HookBankStatus;
  source_project_id: string | null;
  used_project_ids: string[];
  target_chapters?: number;
  user_hint?: string;
  created_at: string;
  updated_at: string;
}

const HOOK_BANK_STATUSES = new Set<HookBankStatus>(['saved', 'used', 'archived']);
const HOOK_BANK_HOOK_FIELDS = ['id', 'title', 'genre', 'location', 'protagonist_name', 'hook'] as const;

const HOOK_BANK_CANONICAL_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function requireHookBankIsoTimestamp(value: unknown, field: string): string {
  const epochMs = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (
    typeof value !== 'string' ||
    !HOOK_BANK_CANONICAL_UTC_TIMESTAMP.test(value) ||
    !Number.isFinite(epochMs) ||
    new Date(epochMs).toISOString() !== value
  ) {
    throw new Error('Hook bank ' + field + ' must be a valid canonical UTC timestamp with exactly three fractional digits.');
  }
  return value;
}

/** Validate and canonicalize one hook-bank record at every JS repository boundary. */
export function validateHookBankRecord(ownerUid: string, input: HookBankRecord): HookBankRecord {
  const uid = ownerUid?.trim();
  if (!uid) throw new Error('owner_uid is required for hook bank operations.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Hook bank record must be an object.');
  }
  if (input.owner_uid !== uid) {
    throw new Error('Hook bank record owner_uid does not match the active owner.');
  }
  const hookId = typeof input.hook_id === 'string' ? input.hook_id.trim() : '';
  if (!hookId || hookId.length > 128 || /^H[1-5]$/i.test(hookId)) {
    throw new Error('hook_id must be a durable ID and cannot be a transient H1-H5 slot.');
  }
  if (!input.hook || typeof input.hook !== 'object' || Array.isArray(input.hook)) {
    throw new Error('Hook bank hook payload is required.');
  }
  const hook = {} as Record<(typeof HOOK_BANK_HOOK_FIELDS)[number], string>;
  for (const field of HOOK_BANK_HOOK_FIELDS) {
    const value = input.hook[field];
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 4096) {
      throw new Error('Hook bank hook.' + field + ' must be a non-empty string of at most 4096 characters.');
    }
    hook[field] = value.trim();
  }
  if (!HOOK_BANK_STATUSES.has(input.status)) {
    throw new Error('Hook bank status must be saved, used, or archived.');
  }
  let sourceProjectId: string | null;
  if (input.source_project_id === null) {
    sourceProjectId = null;
  } else if (typeof input.source_project_id === 'string' && input.source_project_id.trim() && input.source_project_id.trim().length <= 256) {
    sourceProjectId = input.source_project_id.trim();
  } else {
    throw new Error('source_project_id must be a non-empty project ID or null.');
  }
  if (!Array.isArray(input.used_project_ids) || input.used_project_ids.length > 500) {
    throw new Error('used_project_ids must be an array containing at most 500 project IDs.');
  }
  const usedProjectIds = input.used_project_ids.map((value) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 256) {
      throw new Error('used_project_ids entries must be non-empty project IDs of at most 256 characters.');
    }
    return value.trim();
  });
  if (new Set(usedProjectIds).size !== usedProjectIds.length) {
    throw new Error('used_project_ids cannot contain duplicate project IDs.');
  }
  if (input.target_chapters !== undefined &&
      (!Number.isInteger(input.target_chapters) || input.target_chapters < 1 || input.target_chapters > 1000)) {
    throw new Error('target_chapters must be an integer between 1 and 1000.');
  }
  if (input.user_hint !== undefined &&
      (typeof input.user_hint !== 'string' || input.user_hint.length > 8192)) {
    throw new Error('user_hint must be a string of at most 8192 characters.');
  }
  const record: HookBankRecord = {
    owner_uid: uid,
    hook_id: hookId,
    hook,
    status: input.status,
    source_project_id: sourceProjectId,
    used_project_ids: usedProjectIds,
    ...(input.target_chapters === undefined ? {} : { target_chapters: input.target_chapters }),
    ...(input.user_hint === undefined ? {} : { user_hint: input.user_hint }),
    created_at: requireHookBankIsoTimestamp(input.created_at, 'created_at'),
    updated_at: requireHookBankIsoTimestamp(input.updated_at, 'updated_at'),
  };
  if (new TextEncoder().encode(JSON.stringify(record)).byteLength > 64 * 1024) {
    throw new Error('Hook bank record exceeds the 64 KiB payload limit.');
  }
  return record;
}

/**
 * Optimistic concurrency contract for project writes.
 * When expectedUpdatedAt is supplied, the owner-scoped project must already
 * exist and its persisted updated_at must match exactly; otherwise the write
 * must fail without changing the project or its normalized child records.
 * Omit the token only for intentional unconditional/create writes.
 */
export interface ProjectSaveOptions {
  expectedUpdatedAt?: string;
}

/**
 * SECURITY BOUNDARY (Mandatory for Stage 2+ KeyVault & DirectAiClient):
 * - During key creation/update ONLY, `rawSecret` may cross the JS-to-native bridge once so
 *   native AndroidKeyStore can encrypt it at rest.
 * - `rawSecret` must NEVER be persisted in JS storage, SQLite, backups, or logs, and must NEVER
 *   be returned back to JavaScript.
 * - All subsequent provider requests pass `keyId` ONLY; native Kotlin resolves and injects the key.
 */
export type ApiKeyBridgeRuleTag = 'KEY_ID_ONLY_AFTER_SAVE';

export interface WorkspaceStateRecord {
  owner_uid: string;
  active_project_id: string | null;
  active_key_id: string | null;
  active_model_id: string | null;
  ui_preferences: Record<string, unknown>;
  updated_at: string;
}

export interface ProcessCheckpointRecord {
  checkpoint_id: string;
  project_id: string;
  owner_uid: string;
  process_kind: ProcessKind;
  status: CanonicalProcessStatus | 'INTERRUPTED';
  novel_snapshot_digest: string | null;
  checkpoint: ProductionCheckpoint;
  updated_at: string;
}

export interface RevisionSnapshotRecord {
  snapshot_id: string;
  project_id: string;
  owner_uid: string;
  kind: 'revision' | 'rollback' | 'approved_novel_snapshot';
  fnv1a_digest: string | null;
  sha256_digest: string;
  payload: unknown;
  created_at: string;
}

export interface BackupManifestRecord {
  backup_id: string;
  owner_uid: string;
  label: string;
  projects_count: number;
  size_bytes: number;
  sha256_digest: string;
  fnv1a_compat_digest: string;
  created_at: string;
}

export interface PortableChickenBackupPayload {
  schemaVersion: 1;
  createdAt: string;
  workspaceState: (Omit<WorkspaceStateRecord, 'owner_uid' | 'active_key_id'> & { active_key_id: null }) | null;
  projects: NovelProject[];
  checkpoints: Array<Omit<ProcessCheckpointRecord, 'owner_uid'>>;
  revisionSnapshots: Array<Omit<RevisionSnapshotRecord, 'owner_uid'>>;
  animationReferences: AnimationReferenceLibraryState | null;
}

export interface LocalBackupPayload {
  active_project_id: string | null;
  projects: NovelProject[];
}

export interface LocalBackupPackage {
  schema_version: '1.0';
  manifest: BackupManifestRecord;
  payload: LocalBackupPayload;
}

export interface OwnerScopedAnimationReferenceRecord {
  owner_uid: string;
  library: AnimationReferenceLibraryState;
  updated_at: string;
}

export interface LocalTelemetryEvent {
  event_id: string;
  owner_uid: string;
  project_id: string | null;
  category: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface StorageStatsSummary {
  backend: StorageBackendKind;
  owner_uid: string;
  projects_count: number;
  chapters_count: number;
  parts_count: number;
  scenes_count: number;
  shots_count: number;
  checkpoints_count: number;
  backups_count: number;
  backups_bytes: number;
  has_animation_references: boolean;
}

export interface StorageRepository {
  readonly backend: StorageBackendKind;

  // Workspace preferences & active selections (scoped per owner_uid, strictly local)
  getWorkspaceState(ownerUid: string): Promise<WorkspaceStateRecord | null>;
  saveWorkspaceState(state: WorkspaceStateRecord): Promise<WorkspaceStateRecord>;

  // Authoritative project CRUD (never duplicated across monolithic blobs + child stores)
  listProjects(ownerUid: string): Promise<NovelProject[]>;
  getProject(ownerUid: string, projectId: string): Promise<NovelProject | null>;
  saveProjectAtomic(
    ownerUid: string,
    project: NovelProject,
    options?: ProjectSaveOptions
  ): Promise<NovelProject>;
  deleteProject(ownerUid: string, projectId: string): Promise<boolean>;

  // Normalized child queries & incremental atomic updates
  getProjectChapters(ownerUid: string, projectId: string): Promise<ChapterRecord[]>;
  saveChapterPartAtomic(
    ownerUid: string,
    projectId: string,
    chapterId: string,
    part: PartRecord
  ): Promise<PartRecord>;
  getProjectScenesAndShots(
    ownerUid: string,
    projectId: string
  ): Promise<{ scenes: SceneRecord[]; shots: ShotRecord[] }>;

  // Process 01 & 02 checkpoints (supports safe Pause/Resume/Cancel & crash recovery)
  saveCheckpoint(record: ProcessCheckpointRecord): Promise<ProcessCheckpointRecord>;
  getLatestCheckpoint(
    ownerUid: string,
    projectId: string,
    processKind: ProcessKind
  ): Promise<ProcessCheckpointRecord | null>;
  listCheckpoints(ownerUid: string, projectId: string): Promise<ProcessCheckpointRecord[]>;

  // Revision, rollback, and approved novel snapshots
  saveRevisionSnapshot(record: RevisionSnapshotRecord): Promise<RevisionSnapshotRecord>;
  listRevisionSnapshots(ownerUid: string, projectId: string): Promise<RevisionSnapshotRecord[]>;

  // Durable owner-level Hook Bank (never cascades with project deletion)
  saveHookBankRecord(ownerUid: string, record: HookBankRecord): Promise<HookBankRecord>;
  getHookBankRecord(ownerUid: string, hookId: string): Promise<HookBankRecord | null>;
  listHookBankRecords(ownerUid: string): Promise<HookBankRecord[]>;
  deleteHookBankRecord(ownerUid: string, hookId: string): Promise<void>;

  // Owner-isolated Animation References
  getAnimationReferenceLibrary(ownerUid: string): Promise<AnimationReferenceLibraryState | null>;
  saveAnimationReferenceLibrary(
    ownerUid: string,
    library: AnimationReferenceLibraryState
  ): Promise<OwnerScopedAnimationReferenceRecord>;

  // SHA-256 verified backups & atomic restore (auto creates pre_restore snapshot)
  createBackup(ownerUid: string, label?: string): Promise<BackupManifestRecord>;
  listBackups(ownerUid: string): Promise<BackupManifestRecord[]>;
  exportBackupPackage(ownerUid: string, backupId: string): Promise<LocalBackupPackage>;
  restoreBackup(
    ownerUid: string,
    backupId: string
  ): Promise<{
    restored: boolean;
    pre_restore_backup_id: string | null;
    active_project_id: string | null;
    projects_count: number;
  }>;

  // Local diagnostics / telemetry (strictly device-local)
  appendTelemetryEvent(event: LocalTelemetryEvent): Promise<void>;
  listTelemetryEvents(ownerUid: string, limit?: number): Promise<LocalTelemetryEvent[]>;

  getStorageStats(ownerUid: string): Promise<StorageStatsSummary>;
  close(): Promise<void>;
}
