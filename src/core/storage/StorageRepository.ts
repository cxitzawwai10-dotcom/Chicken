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

export type StorageBackendKind = 'indexeddb' | 'sqlite_cipher';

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
