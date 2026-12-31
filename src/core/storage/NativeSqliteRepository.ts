import { normalizeAnimationReferenceLibrary } from '../animationReferenceClassifier';
import { validateBlueprintPointerIntegrity } from '../blueprintHash';
import { assertBlueprintReferenceIntegrity } from '../blueprintReferenceIntegrity';
import { assertBlueprintSchema } from '../blueprintSchemaValidation';
import { normalizeProject, nowIso } from '../studioEngine';
import type {
  AnimationReferenceLibraryState,
  ChapterRecord,
  NovelProject,
  PartRecord,
  ProcessKind,
  SceneRecord,
  ShotRecord,
} from '../types';
import {
  canonicalJsonStringify,
  sealBackupEnvelope,
  verifyBackupEnvelope,
  type VerifiedBackupEnvelope,
} from './integrity';
import {
  NativeStorage,
  type NativeStoragePlugin,
} from './NativeStoragePlugin';
import { validateHookBankRecord } from './StorageRepository';
import type {
  BackupManifestRecord,
  HookBankRecord,
  LocalBackupPackage,
  LocalBackupPayload,
  LocalTelemetryEvent,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  StorageRepository,
  StorageStatsSummary,
  WorkspaceStateRecord,
  PortableChickenBackupPayload,
  ProjectSaveOptions,
} from './StorageRepository';

function requireOwnerUid(ownerUid: string): string {
  const clean = ownerUid?.trim();
  if (!clean) {
    throw new Error('owner_uid is required for native SQLCipher storage operations.');
  }
  return clean;
}

function requireNonEmptyId(value: string | null | undefined, fieldName: string): string {
  const clean = value?.trim();
  if (!clean) {
    throw new Error(`${fieldName} is required for native SQLCipher storage operations.`);
  }
  return clean;
}

export class NativeProjectVersionConflictError extends Error {
  readonly code = 'VERSION_CONFLICT';

  constructor(message = 'Project was modified concurrently. Reload before saving.') {
    super(message);
    this.name = 'NativeProjectVersionConflictError';
  }
}

export interface NativeSqliteRepositoryOptions {
  plugin?: NativeStoragePlugin;
  maxBackupsPerOwner?: number;
}

export class NativeSqliteRepository implements StorageRepository {
  readonly backend = 'sqlite_cipher' as const;
  private readonly plugin: NativeStoragePlugin;
  private readonly maxBackupsPerOwner: number;

  constructor(options: NativeSqliteRepositoryOptions = {}) {
    this.plugin = options.plugin ?? NativeStorage;
    this.maxBackupsPerOwner = options.maxBackupsPerOwner ?? 12;
  }

  async getWorkspaceState(ownerUid: string): Promise<WorkspaceStateRecord | null> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.getWorkspaceState({ ownerUid: uid });
    return res.state ? structuredClone(res.state) : null;
  }

  async saveWorkspaceState(state: WorkspaceStateRecord): Promise<WorkspaceStateRecord> {
    const uid = requireOwnerUid(state.owner_uid);
    const record: WorkspaceStateRecord = {
      owner_uid: uid,
      active_project_id: state.active_project_id ?? null,
      active_key_id: state.active_key_id ?? null,
      active_model_id: state.active_model_id ?? null,
      ui_preferences: structuredClone(state.ui_preferences ?? {}),
      updated_at: state.updated_at || nowIso(),
    };
    const res = await this.plugin.saveWorkspaceState({ state: record });
    return structuredClone(res.state);
  }

  async listProjects(ownerUid: string): Promise<NovelProject[]> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.listProjects({ ownerUid: uid });
    return (res.projects ?? []).map((p) => {
      const normalized = normalizeProject({ ...structuredClone(p), owner_uid: uid });
      assertBlueprintSchema(normalized.story_blueprint, 'Loaded native project ' + normalized.project.project_id);
      return normalized;
    });
  }

  async getProject(ownerUid: string, projectId: string): Promise<NovelProject | null> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return null;
    const res = await this.plugin.getProject({ ownerUid: uid, projectId: cleanId });
    if (!res.project) return null;
    if (res.project.owner_uid && res.project.owner_uid !== uid) {
      return null;
    }
    const normalized = normalizeProject({ ...structuredClone(res.project), owner_uid: uid });
    assertBlueprintSchema(normalized.story_blueprint, 'Loaded native project ' + cleanId);
    return normalized;
  }

  async saveProjectAtomic(
    ownerUid: string,
    project: NovelProject,
    options?: ProjectSaveOptions
  ): Promise<NovelProject> {
    const uid = requireOwnerUid(ownerUid);
    const declaredOwner = project.owner_uid?.trim();
    if (declaredOwner && declaredOwner !== uid) {
      throw new Error(
        `Project "${project.project?.project_id ?? 'unknown'}" belongs to another account and cannot be overwritten.`
      );
    }

    assertBlueprintSchema(project.story_blueprint,
      `Project "${project.project?.project_id ?? 'unknown'}" persistence`
    );
    assertBlueprintReferenceIntegrity(
      project.story_blueprint,
      `Project "${project.project?.project_id ?? 'unknown'}" persistence`
    );

    if (
      project.story_blueprint?.status === 'approved' &&
      !project.story_blueprint.migration_review_required &&
      project.story_blueprint.approved_version_id !== undefined
    ) {
      const preCheck = validateBlueprintPointerIntegrity(project.story_blueprint);
      if (!preCheck.ok || !preCheck.hasApprovedCanon) {
        throw new Error(
          preCheck.reason || 'Approved Story Blueprint failed canon pointer integrity validation.'
        );
      }
    }

    const normalized = normalizeProject({
      ...structuredClone(project),
      owner_uid: uid,
    });
    if (!normalized.project.project_id?.trim()) {
      throw new Error('Cannot save project without a valid project_id.');
    }
    if (
      normalized.story_blueprint?.status === 'approved' &&
      !normalized.story_blueprint.migration_review_required
    ) {
      const pointerCheck = validateBlueprintPointerIntegrity(normalized.story_blueprint);
      if (!pointerCheck.ok || !pointerCheck.hasApprovedCanon) {
        throw new Error(
          pointerCheck.reason || 'Approved Story Blueprint failed canon pointer integrity validation.'
        );
      }
    }
    normalized.project.updated_at = nowIso();

    let res: { project: NovelProject };
    try {
      res = await this.plugin.saveProjectAtomic({
        ownerUid: uid,
        project: normalized,
        expectedUpdatedAt: options?.expectedUpdatedAt,
      });
    } catch (error) {
      const nativeCode =
        error && typeof error === 'object' && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (nativeCode === 'VERSION_CONFLICT') {
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Project was modified concurrently. Reload before saving.';
        throw new NativeProjectVersionConflictError(message);
      }
      throw error;
    }
    const saved = normalizeProject({ ...structuredClone(res.project), owner_uid: uid });
    assertBlueprintSchema(saved.story_blueprint, 'Native project save result ' + saved.project.project_id);
    return saved;
  }

  async deleteProject(ownerUid: string, projectId: string): Promise<boolean> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return false;
    const res = await this.plugin.deleteProject({ ownerUid: uid, projectId: cleanId });
    return Boolean(res.deleted);
  }

  async getProjectChapters(ownerUid: string, projectId: string): Promise<ChapterRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return [];
    const res = await this.plugin.getProjectChapters({ ownerUid: uid, projectId: cleanId });
    return structuredClone(res.chapters ?? []);
  }

  async saveChapterPartAtomic(
    ownerUid: string,
    projectId: string,
    chapterId: string,
    part: PartRecord
  ): Promise<PartRecord> {
    const uid = requireOwnerUid(ownerUid);
    const cleanProjectId = requireNonEmptyId(projectId, 'project_id');
    const cleanChapterId = requireNonEmptyId(chapterId, 'chapter_id');
    const cleanPartId = requireNonEmptyId(part?.part_id, 'part_id');
    const embeddedPartOwner = (part as unknown as { owner_uid?: string })?.owner_uid?.trim();
    if (embeddedPartOwner && embeddedPartOwner !== uid) {
      throw new Error(`Chapter part "${cleanPartId}" belongs to another account and cannot be saved.`);
    }
    const res = await this.plugin.saveChapterPartAtomic({
      ownerUid: uid,
      projectId: cleanProjectId,
      chapterId: cleanChapterId,
      part: {
        ...structuredClone(part),
        part_id: cleanPartId,
      },
    });
    return structuredClone(res.part);
  }

  async getProjectScenesAndShots(
    ownerUid: string,
    projectId: string
  ): Promise<{ scenes: SceneRecord[]; shots: ShotRecord[] }> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return { scenes: [], shots: [] };
    const res = await this.plugin.getProjectScenesAndShots({ ownerUid: uid, projectId: cleanId });
    return {
      scenes: structuredClone(res.scenes ?? []),
      shots: structuredClone(res.shots ?? []),
    };
  }

  async saveCheckpoint(record: ProcessCheckpointRecord): Promise<ProcessCheckpointRecord> {
    const uid = requireOwnerUid(record.owner_uid);
    const cleanProjectId = requireNonEmptyId(record.project_id, 'project_id');
    const cleanCheckpointId = requireNonEmptyId(record.checkpoint_id, 'checkpoint_id');
    const clean: ProcessCheckpointRecord = {
      ...structuredClone(record),
      checkpoint_id: cleanCheckpointId,
      project_id: cleanProjectId,
      owner_uid: uid,
      updated_at: record.updated_at || nowIso(),
    };
    const res = await this.plugin.saveCheckpoint({ record: clean });
    return structuredClone(res.record);
  }

  async getLatestCheckpoint(
    ownerUid: string,
    projectId: string,
    processKind: ProcessKind
  ): Promise<ProcessCheckpointRecord | null> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return null;
    const res = await this.plugin.getLatestCheckpoint({
      ownerUid: uid,
      projectId: cleanId,
      processKind,
    });
    return res.record ? structuredClone(res.record) : null;
  }

  async listCheckpoints(
    ownerUid: string,
    projectId: string
  ): Promise<ProcessCheckpointRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return [];
    const res = await this.plugin.listCheckpoints({ ownerUid: uid, projectId: cleanId });
    return (res.records ?? [])
      .filter((r) => r.owner_uid === uid && r.project_id === cleanId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((r) => structuredClone(r));
  }

  async saveRevisionSnapshot(record: RevisionSnapshotRecord): Promise<RevisionSnapshotRecord> {
    const uid = requireOwnerUid(record.owner_uid);
    const cleanProjectId = requireNonEmptyId(record.project_id, 'project_id');
    const cleanSnapshotId = requireNonEmptyId(record.snapshot_id, 'snapshot_id');
    const clean: RevisionSnapshotRecord = {
      ...structuredClone(record),
      snapshot_id: cleanSnapshotId,
      project_id: cleanProjectId,
      owner_uid: uid,
      created_at: record.created_at || nowIso(),
    };
    const res = await this.plugin.saveRevisionSnapshot({ record: clean });
    return structuredClone(res.record);
  }

  async listRevisionSnapshots(
    ownerUid: string,
    projectId: string
  ): Promise<RevisionSnapshotRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return [];
    const res = await this.plugin.listRevisionSnapshots({ ownerUid: uid, projectId: cleanId });
    return (res.records ?? [])
      .filter((r) => r.owner_uid === uid && r.project_id === cleanId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => structuredClone(r));
  }

  async getAnimationReferenceLibrary(
    ownerUid: string
  ): Promise<AnimationReferenceLibraryState | null> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.getAnimationReferenceLibrary({ ownerUid: uid });
    return res.library ? normalizeAnimationReferenceLibrary(structuredClone(res.library)) : null;
  }

  async saveAnimationReferenceLibrary(
    ownerUid: string,
    library: AnimationReferenceLibraryState
  ): Promise<OwnerScopedAnimationReferenceRecord> {
    const uid = requireOwnerUid(ownerUid);
    const normalized = normalizeAnimationReferenceLibrary(structuredClone(library));
    const res = await this.plugin.saveAnimationReferenceLibrary({
      ownerUid: uid,
      library: normalized,
    });
    return structuredClone(res.record);
  }

  async createBackup(ownerUid: string, label = 'manual_checkpoint'): Promise<BackupManifestRecord> {
    const uid = requireOwnerUid(ownerUid);
    const [projects, workspace] = await Promise.all([
      this.listProjects(uid),
      this.getWorkspaceState(uid),
    ]);
    const createdAt = nowIso();
    const safeLabel = (label || 'manual_checkpoint').replace(/[^a-zA-Z0-9_-]/g, '_');
    const backupId = `BKP_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    const payload: LocalBackupPayload = {
      active_project_id: workspace?.active_project_id ?? projects[0]?.project.project_id ?? null,
      projects,
    };

    const envelope = await sealBackupEnvelope({
      backup_id: backupId,
      owner_uid: uid,
      label: safeLabel,
      created_at: createdAt,
      projects,
      payload,
    });

    const serializedSize = new TextEncoder().encode(canonicalJsonStringify(envelope)).byteLength;
    const manifest: BackupManifestRecord = {
      backup_id: backupId,
      owner_uid: uid,
      label: safeLabel,
      projects_count: projects.length,
      size_bytes: serializedSize,
      sha256_digest: envelope.sha256_digest,
      fnv1a_compat_digest: envelope.fnv1a_compat_digest,
      created_at: createdAt,
    };

    const saved = await this.plugin.saveBackupRecord({
      ownerUid: uid,
      manifest,
      envelopeJson: JSON.stringify(envelope),
      maxBackupsPerOwner: this.maxBackupsPerOwner,
    });
    return structuredClone(saved.manifest);
  }

  async listBackups(ownerUid: string): Promise<BackupManifestRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.listBackups({ ownerUid: uid });
    return (res.backups ?? [])
      .filter((b) => b.owner_uid === uid)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((b) => structuredClone(b));
  }

  async exportBackupPackage(ownerUid: string, backupId: string): Promise<LocalBackupPackage> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.getBackupRecord({ ownerUid: uid, backupId });
    if (!res.row || res.row.manifest.owner_uid !== uid) {
      throw new Error(`Backup "${backupId}" was not found for the active account.`);
    }
    const envelope = JSON.parse(res.row.envelopeJson) as VerifiedBackupEnvelope<LocalBackupPayload>;
    const check = await verifyBackupEnvelope(envelope, uid);
    if (!check.valid) {
      throw new Error(check.reason || 'Backup integrity verification failed.');
    }
    return {
      schema_version: '1.0',
      manifest: structuredClone(res.row.manifest),
      payload: structuredClone(envelope.payload),
    };
  }

  async restoreBackup(
    ownerUid: string,
    backupId: string
  ): Promise<{
    restored: boolean;
    pre_restore_backup_id: string | null;
    active_project_id: string | null;
    projects_count: number;
  }> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.getBackupRecord({ ownerUid: uid, backupId });
    if (!res.row || res.row.manifest.owner_uid !== uid) {
      throw new Error(`Backup "${backupId}" was not found for the active account.`);
    }

    const envelope = JSON.parse(res.row.envelopeJson) as VerifiedBackupEnvelope<LocalBackupPayload>;
    const verification = await verifyBackupEnvelope(envelope, uid);
    if (!verification.valid) {
      throw new Error(verification.reason || 'Backup integrity check failed.');
    }

    const payload = envelope.payload;
    if (!payload || !Array.isArray(payload.projects)) {
      throw new Error(`Backup "${backupId}" payload is malformed.`);
    }

    // Validate all restore project entries and ownership BEFORE creating pre_restore or mutating live data
    const normalizedProjects = payload.projects.map((p, idx) => {
      if (!p || typeof p !== 'object') {
        throw new Error(`Backup "${backupId}" contains an invalid project entry at index ${idx}.`);
      }
      const declaredOwner = p.owner_uid?.trim();
      if (declaredOwner && declaredOwner !== uid) {
        throw new Error(
          `Backup "${backupId}" contains project "${p.project?.project_id ?? idx}" owned by another account and cannot be restored.`
        );
      }

      assertBlueprintSchema(p.story_blueprint,
        `Backup "${backupId}" project "${p.project?.project_id ?? idx}" restore`
      );
      assertBlueprintReferenceIntegrity(
        p.story_blueprint,
        `Backup "${backupId}" project "${p.project?.project_id ?? idx}" restore`
      );
      const normalized = normalizeProject({
        ...structuredClone(p),
        owner_uid: uid,
      });
      if (!normalized.project.project_id?.trim()) {
        throw new Error(`Backup "${backupId}" contains a project missing project_id at index ${idx}.`);
      }
      return normalized;
    });

    const existingLive = await this.listProjects(uid);
    let preRestoreId: string | null = null;
    if (existingLive.length > 0) {
      const preRestore = await this.createBackup(uid, 'pre_restore');
      preRestoreId = preRestore.backup_id;
    }

    const nextActiveId =
      payload.active_project_id &&
      normalizedProjects.some((p) => p.project.project_id === payload.active_project_id)
        ? payload.active_project_id
        : normalizedProjects[0]?.project.project_id ?? null;

    const restored = await this.plugin.restoreProjectsAtomic({
      ownerUid: uid,
      projects: normalizedProjects,
      activeProjectId: nextActiveId,
    });

    return {
      restored: true,
      pre_restore_backup_id: preRestoreId,
      active_project_id: restored.active_project_id ?? nextActiveId,
      projects_count: restored.projects_count ?? normalizedProjects.length,
    };
  }


  async exportPortableBackupPayload(ownerUid: string): Promise<PortableChickenBackupPayload> {
    const uid = requireOwnerUid(ownerUid);
    const [workspace, projects, animationReferences] = await Promise.all([
      this.getWorkspaceState(uid),
      this.listProjects(uid),
      this.getAnimationReferenceLibrary(uid),
    ]);
    const checkpoints: PortableChickenBackupPayload['checkpoints'] = [];
    const revisionSnapshots: PortableChickenBackupPayload['revisionSnapshots'] = [];
    for (const project of projects) {
      const projectId = project.project.project_id;
      const [projectCheckpoints, projectSnapshots] = await Promise.all([
        this.listCheckpoints(uid, projectId),
        this.listRevisionSnapshots(uid, projectId),
      ]);
      checkpoints.push(...projectCheckpoints.map(({ owner_uid: _owner, ...record }) => record));
      revisionSnapshots.push(...projectSnapshots.map(({ owner_uid: _owner, ...record }) => record));
    }
    const stripSecrets = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stripSecrets);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !/^(api_keys?|apiKeys?|rawSecret|secretValue)$/i.test(key))
        .map(([key, child]) => [key, stripSecrets(child)]));
    };
    return {
      schemaVersion: 1,
      createdAt: nowIso(),
      workspaceState: workspace ? {
        active_project_id: workspace.active_project_id,
        active_key_id: null,
        active_model_id: workspace.active_model_id,
        ui_preferences: structuredClone(workspace.ui_preferences ?? {}),
        updated_at: workspace.updated_at,
      } : null,
      projects: stripSecrets(projects) as NovelProject[],
      checkpoints: stripSecrets(checkpoints) as PortableChickenBackupPayload['checkpoints'],
      revisionSnapshots: stripSecrets(revisionSnapshots) as PortableChickenBackupPayload['revisionSnapshots'],
      animationReferences: animationReferences ? stripSecrets(animationReferences) as AnimationReferenceLibraryState : null,
    };
  }

  validatePortableBackupPayload(
    ownerUid: string,
    payload: PortableChickenBackupPayload
  ): PortableChickenBackupPayload {
    const uid = requireOwnerUid(ownerUid);
    if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.projects) ||
      !Array.isArray(payload.checkpoints) || !Array.isArray(payload.revisionSnapshots)) {
      throw new Error('Portable Chicken backup payload has an unsupported schema or missing project data.');
    }
    const projectIds = new Set<string>();
    const stripSecrets = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stripSecrets);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !/^(api_keys?|apiKeys?|rawSecret|secretValue)$/i.test(key))
        .map(([key, child]) => [key, stripSecrets(child)]));
    };
    const projects = payload.projects.map((project, index) => {
      const projectId = project?.project?.project_id?.trim();
      if (!projectId || projectIds.has(projectId)) {
        throw new Error(`Portable backup has a missing or duplicate project ID at index ${index}.`);
      }
      projectIds.add(projectId);
      assertBlueprintSchema(project.story_blueprint,
        `Portable backup project "${projectId}" restore`
      );
      assertBlueprintReferenceIntegrity(
        project.story_blueprint,
        `Portable backup project "${projectId}" restore`
      );
      return { ...(stripSecrets(project) as NovelProject), owner_uid: uid };
    });
    const checkpointIds = new Set<string>();
    for (const record of payload.checkpoints) {
      if (!record?.checkpoint_id?.trim() || checkpointIds.has(record.checkpoint_id) ||
        !projectIds.has(record.project_id)) {
        throw new Error('Portable backup contains an invalid or duplicate checkpoint or a checkpoint outside the restored project graph.');
      }
      checkpointIds.add(record.checkpoint_id);
    }
    const revisionIds = new Set<string>();
    for (const record of payload.revisionSnapshots) {
      if (!record?.snapshot_id?.trim() || revisionIds.has(record.snapshot_id) ||
        !projectIds.has(record.project_id)) {
        throw new Error('Portable backup contains an invalid or duplicate revision snapshot or a snapshot outside the restored project graph.');
      }
      revisionIds.add(record.snapshot_id);
    }
    const workspaceState = payload.workspaceState ? {
      ...structuredClone(payload.workspaceState),
      active_key_id: null,
      ui_preferences: stripSecrets(payload.workspaceState.ui_preferences ?? {}) as Record<string, unknown>,
    } : null;
    return {
      schemaVersion: 1,
      createdAt: payload.createdAt,
      workspaceState,
      projects,
      checkpoints: payload.checkpoints.map((record) => stripSecrets(record) as PortableChickenBackupPayload['checkpoints'][number]),
      revisionSnapshots: payload.revisionSnapshots.map((record) => stripSecrets(record) as PortableChickenBackupPayload['revisionSnapshots'][number]),
      animationReferences: payload.animationReferences ? stripSecrets(payload.animationReferences) as AnimationReferenceLibraryState : null,
    };
  }

  async restorePortableBackupPayload(
    ownerUid: string,
    payload: PortableChickenBackupPayload
  ): Promise<{ active_project_id: string | null; projects_count: number }> {
    const uid = requireOwnerUid(ownerUid);
    const safePayload = this.validatePortableBackupPayload(uid, payload);
    if (!this.plugin.restorePortableBackupAtomic) {
      throw new Error('The installed NativeStorage plugin does not support portable backup restore.');
    }
    return this.plugin.restorePortableBackupAtomic({ ownerUid: uid, payload: safePayload });
  }

  async appendTelemetryEvent(event: LocalTelemetryEvent): Promise<void> {
    const uid = requireOwnerUid(event.owner_uid);
    const cleanEventId = requireNonEmptyId(event.event_id, 'event_id');
    const clean: LocalTelemetryEvent = {
      ...structuredClone(event),
      event_id: cleanEventId,
      owner_uid: uid,
      project_id: event.project_id?.trim() || null,
      created_at: event.created_at || nowIso(),
    };
    await this.plugin.appendTelemetryEvent({ event: clean });
  }

  async listTelemetryEvents(ownerUid: string, limit = 50): Promise<LocalTelemetryEvent[]> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.listTelemetryEvents({
      ownerUid: uid,
      limit: Math.max(1, limit),
    });
    return (res.events ?? [])
      .filter((e) => e.owner_uid === uid)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, Math.max(1, limit))
      .map((e) => structuredClone(e));
  }

  async saveHookBankRecord(ownerUid: string, record: HookBankRecord): Promise<HookBankRecord> {
    const uid = requireOwnerUid(ownerUid);
    const clean = validateHookBankRecord(uid, record);
    const res = await this.plugin.saveHookBankRecord({ ownerUid: uid, record: clean });
    if (!res.record || res.record.owner_uid !== uid) {
      throw new Error('Native hook bank returned a record for a different owner.');
    }
    return validateHookBankRecord(uid, res.record);
  }

  async getHookBankRecord(ownerUid: string, hookId: string): Promise<HookBankRecord | null> {
    const uid = requireOwnerUid(ownerUid);
    const cleanHookId = requireNonEmptyId(hookId, 'hook_id');
    const res = await this.plugin.getHookBankRecord({ ownerUid: uid, hookId: cleanHookId });
    if (!res.record) return null;
    if (res.record.owner_uid !== uid) {
      throw new Error('Native hook bank read returned a record for a different owner.');
    }
    return validateHookBankRecord(uid, res.record);
  }

  async listHookBankRecords(ownerUid: string): Promise<HookBankRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.listHookBankRecords({ ownerUid: uid });
    return (res.records ?? [])
      .filter((record) => {
        if (record.owner_uid !== uid) {
          throw new Error('Native hook bank list returned a record for a different owner.');
        }
        return true;
      })
      .map((record) => validateHookBankRecord(uid, record))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async deleteHookBankRecord(ownerUid: string, hookId: string): Promise<void> {
    const uid = requireOwnerUid(ownerUid);
    const cleanHookId = requireNonEmptyId(hookId, 'hook_id');
    await this.plugin.deleteHookBankRecord({ ownerUid: uid, hookId: cleanHookId });
  }

  async getStorageStats(ownerUid: string): Promise<StorageStatsSummary> {
    const uid = requireOwnerUid(ownerUid);
    const res = await this.plugin.getStorageStats({ ownerUid: uid });
    return {
      ...structuredClone(res.stats),
      backend: this.backend,
      owner_uid: uid,
    };
  }

  async close(): Promise<void> {
    await this.plugin.close();
  }
}
