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
  LocalTelemetryEvent,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  StorageStatsSummary,
  WorkspaceStateRecord,
} from './StorageRepository';

export interface StoredNativeBackupRow {
  manifest: BackupManifestRecord;
  envelopeJson: string;
}

export interface NativeStoragePlugin {
  getWorkspaceState(options: { ownerUid: string }): Promise<{ state: WorkspaceStateRecord | null }>;
  saveWorkspaceState(options: { state: WorkspaceStateRecord }): Promise<{ state: WorkspaceStateRecord }>;

  listProjects(options: { ownerUid: string }): Promise<{ projects: NovelProject[] }>;
  getProject(options: { ownerUid: string; projectId: string }): Promise<{ project: NovelProject | null }>;
  saveProjectAtomic(options: { ownerUid: string; project: NovelProject }): Promise<{ project: NovelProject }>;
  deleteProject(options: { ownerUid: string; projectId: string }): Promise<{ deleted: boolean }>;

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
