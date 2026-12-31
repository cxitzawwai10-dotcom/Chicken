import { Capacitor, registerPlugin } from '@capacitor/core';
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
  LocalTelemetryEvent,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  StorageStatsSummary,
  WorkspaceStateRecord,
  PortableChickenBackupPayload,
  ProjectSaveOptions,
} from './StorageRepository';

export interface NativeOwnerNamespaceInventory {
  owner_uid: string;
  workspace_state_count: number;
  projects_count: number;
  chapters_count: number;
  chapter_parts_count: number;
  cinematic_scenes_count: number;
  cinematic_shots_count: number;
  revision_snapshots_count: number;
  process_checkpoints_count: number;
  animation_references_count: number;
  backups_count: number;
  telemetry_events_count: number;
  api_keys_count: number;
}

export interface StoredNativeBackupRow {
  manifest: BackupManifestRecord;
  envelopeJson: string;
}

export interface NativeStoragePlugin {
  inspectOwnerNamespaces(): Promise<{ owners: NativeOwnerNamespaceInventory[] }>;
  getWorkspaceState(options: { ownerUid: string }): Promise<{ state: WorkspaceStateRecord | null }>;
  saveWorkspaceState(options: { state: WorkspaceStateRecord }): Promise<{ state: WorkspaceStateRecord }>;

  listProjects(options: { ownerUid: string }): Promise<{ projects: NovelProject[] }>;
  getProject(options: { ownerUid: string; projectId: string }): Promise<{ project: NovelProject | null }>;
  saveProjectAtomic(options: { ownerUid: string; project: NovelProject } & ProjectSaveOptions): Promise<{ project: NovelProject }>;
  deleteProject(options: { ownerUid: string; projectId: string }): Promise<{ deleted: boolean }>;

  saveHookBankRecord(options: { ownerUid: string; record: HookBankRecord }): Promise<{ record: HookBankRecord }>;
  getHookBankRecord(options: { ownerUid: string; hookId: string }): Promise<{ record: HookBankRecord | null }>;
  listHookBankRecords(options: { ownerUid: string }): Promise<{ records: HookBankRecord[] }>;
  deleteHookBankRecord(options: { ownerUid: string; hookId: string }): Promise<{ deleted: boolean }>;

  getProjectChapters(options: {
    ownerUid: string;
    projectId: string;
  }): Promise<{ chapters: ChapterRecord[] }>;
  saveChapterPartAtomic(options: {
    ownerUid: string;
    projectId: string;
    chapterId: string;
    part: PartRecord;
  }): Promise<{ part: PartRecord }>;
  getProjectScenesAndShots(options: {
    ownerUid: string;
    projectId: string;
  }): Promise<{ scenes: SceneRecord[]; shots: ShotRecord[] }>;

  saveCheckpoint(options: {
    record: ProcessCheckpointRecord;
  }): Promise<{ record: ProcessCheckpointRecord }>;
  getLatestCheckpoint(options: {
    ownerUid: string;
    projectId: string;
    processKind: ProcessKind;
  }): Promise<{ record: ProcessCheckpointRecord | null }>;
  listCheckpoints(options: {
    ownerUid: string;
    projectId: string;
  }): Promise<{ records: ProcessCheckpointRecord[] }>;

  saveRevisionSnapshot(options: {
    record: RevisionSnapshotRecord;
  }): Promise<{ record: RevisionSnapshotRecord }>;
  listRevisionSnapshots(options: {
    ownerUid: string;
    projectId: string;
  }): Promise<{ records: RevisionSnapshotRecord[] }>;

  getAnimationReferenceLibrary(options: {
    ownerUid: string;
  }): Promise<{ library: AnimationReferenceLibraryState | null }>;
  saveAnimationReferenceLibrary(options: {
    ownerUid: string;
    library: AnimationReferenceLibraryState;
  }): Promise<{ record: OwnerScopedAnimationReferenceRecord }>;

  saveBackupRecord(options: {
    ownerUid: string;
    manifest: BackupManifestRecord;
    envelopeJson: string;
    maxBackupsPerOwner: number;
  }): Promise<{ manifest: BackupManifestRecord }>;
  listBackups(options: { ownerUid: string }): Promise<{ backups: BackupManifestRecord[] }>;
  getBackupRecord(options: {
    ownerUid: string;
    backupId: string;
  }): Promise<{ row: StoredNativeBackupRow | null }>;
  restorePortableBackupAtomic?(options: {
    ownerUid: string;
    payload: PortableChickenBackupPayload;
  }): Promise<{ active_project_id: string | null; projects_count: number }>;
  restoreProjectsAtomic(options: {
    ownerUid: string;
    projects: NovelProject[];
    activeProjectId: string | null;
  }): Promise<{ active_project_id: string | null; projects_count: number }>;

  appendTelemetryEvent(options: { event: LocalTelemetryEvent }): Promise<void>;
  listTelemetryEvents(options: {
    ownerUid: string;
    limit: number;
  }): Promise<{ events: LocalTelemetryEvent[] }>;

  getStorageStats(options: { ownerUid: string }): Promise<{ stats: StorageStatsSummary }>;
  close(): Promise<void>;
}

export const NativeStorage = registerPlugin<NativeStoragePlugin>('NativeStorage');

export function isNativeStorageAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === 'function' &&
      Capacitor.isPluginAvailable('NativeStorage')
    );
  } catch {
    return false;
  }
}
