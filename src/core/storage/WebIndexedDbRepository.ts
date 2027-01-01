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
import { validateHookBankRecord } from './StorageRepository';
import type {
  BackupManifestRecord,
  LocalBackupPackage,
  LocalBackupPayload,
  LocalTelemetryEvent,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  HookBankRecord,
  StorageRepository,
  StorageStatsSummary,
  WorkspaceStateRecord,
  ProjectSaveOptions,
} from './StorageRepository';

const DEFAULT_DB_NAME = 'cinematic_ai_studio_local_v1';
const DB_VERSION = 3;

const STORES = {
  WORKSPACE_STATE: 'workspace_state',
  PROJECTS: 'projects',
  CHAPTERS: 'chapters',
  CHAPTER_PARTS: 'chapter_parts',
  CINEMATIC_SCENES: 'cinematic_scenes',
  CINEMATIC_SHOTS: 'cinematic_shots',
  REVISION_SNAPSHOTS: 'revision_snapshots',
  PROCESS_CHECKPOINTS: 'process_checkpoints',
  ANIMATION_REFERENCES: 'animation_references',
  BACKUPS: 'backups',
  TELEMETRY_EVENTS: 'telemetry_events',
  HOOK_BANK: 'hook_bank',
} as const;

interface StoredProjectRootRecord {
  composite_key: string;
  project_id: string;
  owner_uid: string;
  updated_at: string;
  root_payload: Omit<NovelProject, 'chapters' | 'scenes' | 'shots'>;
}

interface StoredChapterRow {
  composite_key: string;
  owner_project_key: string;
  project_id: string;
  owner_uid: string;
  chapter_id: string;
  chapter_number: number;
  sort_order: number;
  chapter_meta: Omit<ChapterRecord, 'parts'>;
}

interface StoredPartRow {
  composite_key: string;
  owner_project_key: string;
  project_id: string;
  owner_uid: string;
  chapter_id: string;
  part_id: string;
  part_number: number;
  part: PartRecord;
}

interface StoredSceneRow {
  composite_key: string;
  owner_project_key: string;
  project_id: string;
  owner_uid: string;
  scene_id: string;
  scene_number: number;
  scene: SceneRecord;
}

interface StoredShotRow {
  composite_key: string;
  owner_project_key: string;
  project_id: string;
  owner_uid: string;
  scene_id: string;
  shot_id: string;
  shot_number: number;
  shot: ShotRecord;
}

interface StoredRevisionSnapshotRow extends RevisionSnapshotRecord {
  composite_key: string;
  owner_project_key: string;
}

interface StoredCheckpointRow extends ProcessCheckpointRecord {
  composite_key: string;
  owner_project_key: string;
}

interface StoredBackupRow {
  composite_key: string;
  backup_id: string;
  owner_uid: string;
  created_at: string;
  manifest: BackupManifestRecord;
  envelope: VerifiedBackupEnvelope<LocalBackupPayload>;
}

interface StoredTelemetryRow extends LocalTelemetryEvent {
  composite_key: string;
  owner_project_key: string;
}

function requireOwnerUid(ownerUid: string): string {
  const clean = ownerUid?.trim();
  if (!clean) {
    throw new Error('owner_uid is required for local storage operations.');
  }
  return clean;
}

function requireNonEmptyId(value: string | null | undefined, fieldName: string): string {
  const clean = value?.trim();
  if (!clean) {
    throw new Error(`${fieldName} is required for local storage operations.`);
  }
  return clean;
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export function ownerProjectKey(ownerUid: string, projectId: string): string {
  return `${ownerUid}::${projectId}`;
}

function chapterKey(ownerUid: string, projectId: string, chapterId: string): string {
  return `${ownerUid}::${projectId}::${chapterId}`;
}

function partKey(ownerUid: string, projectId: string, chapterId: string, partId: string): string {
  return `${ownerUid}::${projectId}::${chapterId}::${partId}`;
}

function sceneKey(ownerUid: string, projectId: string, sceneId: string): string {
  return `${ownerUid}::${projectId}::${sceneId}`;
}

function shotKey(ownerUid: string, projectId: string, shotId: string): string {
  return `${ownerUid}::${projectId}::${shotId}`;
}

function snapshotKey(ownerUid: string, projectId: string, snapshotId: string): string {
  return `${ownerUid}::${projectId}::${snapshotId}`;
}

function checkpointKey(ownerUid: string, projectId: string, checkpointId: string): string {
  return `${ownerUid}::${projectId}::${checkpointId}`;
}

function backupKey(ownerUid: string, backupId: string): string {
  return `${ownerUid}::${backupId}`;
}

function telemetryKey(ownerUid: string, eventId: string): string {
  return `${ownerUid}::${eventId}`;
}

function stripInternalRevisionFields(row: StoredRevisionSnapshotRow): RevisionSnapshotRecord {
  const { composite_key: _ck, owner_project_key: _opk, ...rest } = structuredClone(row);
  return rest;
}

function stripInternalCheckpointFields(row: StoredCheckpointRow): ProcessCheckpointRecord {
  const { composite_key: _ck, owner_project_key: _opk, ...rest } = structuredClone(row);
  return rest;
}

function stripInternalTelemetryFields(row: StoredTelemetryRow): LocalTelemetryEvent {
  const { composite_key: _ck, owner_project_key: _opk, ...rest } = structuredClone(row);
  return rest;
}

function ensureIndex(
  store: IDBObjectStore,
  name: string,
  keyPath: string,
  options: IDBIndexParameters = { unique: false }
): void {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, options);
  }
}

function readAllInUpgradeStore(
  store: IDBObjectStore,
  onDone: (rows: Array<Record<string, unknown>>) => void
): void {
  const req = store.getAll() as IDBRequest<Array<Record<string, unknown>>>;
  req.onsuccess = () => {
    onDone(Array.isArray(req.result) ? req.result : []);
  };
}

function createV2Stores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORES.WORKSPACE_STATE)) {
    db.createObjectStore(STORES.WORKSPACE_STATE, { keyPath: 'owner_uid' });
  }

  if (!db.objectStoreNames.contains(STORES.PROJECTS)) {
    const store = db.createObjectStore(STORES.PROJECTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.CHAPTERS)) {
    const store = db.createObjectStore(STORES.CHAPTERS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.CHAPTER_PARTS)) {
    const store = db.createObjectStore(STORES.CHAPTER_PARTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.CINEMATIC_SCENES)) {
    const store = db.createObjectStore(STORES.CINEMATIC_SCENES, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.CINEMATIC_SHOTS)) {
    const store = db.createObjectStore(STORES.CINEMATIC_SHOTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.REVISION_SNAPSHOTS)) {
    const store = db.createObjectStore(STORES.REVISION_SNAPSHOTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.PROCESS_CHECKPOINTS)) {
    const store = db.createObjectStore(STORES.PROCESS_CHECKPOINTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
    ensureIndex(store, 'by_project', 'project_id');
  }

  if (!db.objectStoreNames.contains(STORES.ANIMATION_REFERENCES)) {
    db.createObjectStore(STORES.ANIMATION_REFERENCES, { keyPath: 'owner_uid' });
  }

  if (!db.objectStoreNames.contains(STORES.BACKUPS)) {
    const store = db.createObjectStore(STORES.BACKUPS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
  }

  if (!db.objectStoreNames.contains(STORES.TELEMETRY_EVENTS)) {
    const store = db.createObjectStore(STORES.TELEMETRY_EVENTS, { keyPath: 'composite_key' });
    ensureIndex(store, 'by_owner', 'owner_uid');
    ensureIndex(store, 'by_owner_project', 'owner_project_key');
  }
}

function createV3HookBankStore(db: IDBDatabase, tx: IDBTransaction): void {
  // Resolve the store first, then ensure its owner index independently of the store-exists branch.
  const store = db.objectStoreNames.contains(STORES.HOOK_BANK)
    ? tx.objectStore(STORES.HOOK_BANK)
    : db.createObjectStore(STORES.HOOK_BANK, { keyPath: ['owner_uid', 'hook_id'] });
  ensureIndex(store, 'by_owner', 'owner_uid');
}

function migrateV1ToV2InUpgradeTx(db: IDBDatabase, tx: IDBTransaction): void {
  const rekeyStore = (
    storeName: string,
    createIndexes: (store: IDBObjectStore) => void,
    transformRow: (row: Record<string, unknown>) => Record<string, unknown> | null
  ) => {
    if (!db.objectStoreNames.contains(storeName)) return;
    const oldStore = tx.objectStore(storeName);
    readAllInUpgradeStore(oldStore, (rows) => {
      db.deleteObjectStore(storeName);
      const nextStore = db.createObjectStore(storeName, { keyPath: 'composite_key' });
      createIndexes(nextStore);
      for (const row of rows) {
        const transformed = transformRow(row);
        if (transformed) {
          nextStore.put(transformed);
        }
      }
    });
  };

  rekeyStore(
    STORES.PROJECTS,
    (store) => {
      ensureIndex(store, 'by_owner', 'owner_uid');
      ensureIndex(store, 'by_project', 'project_id');
    },
    (row) => {
      const uid = typeof row.owner_uid === 'string' ? row.owner_uid.trim() : '';
      const pid = typeof row.project_id === 'string' ? row.project_id.trim() : '';
      if (!uid || !pid) return null;
      return {
        ...row,
        owner_uid: uid,
        project_id: pid,
        composite_key: ownerProjectKey(uid, pid),
      };
    }
  );

  const rekeyChild = (
    storeName: string,
    computeKey: (uid: string, pid: string, row: Record<string, unknown>) => string | null
  ) => {
    rekeyStore(
      storeName,
      (store) => {
        ensureIndex(store, 'by_owner', 'owner_uid');
        ensureIndex(store, 'by_owner_project', 'owner_project_key');
        ensureIndex(store, 'by_project', 'project_id');
      },
      (row) => {
        const uid = typeof row.owner_uid === 'string' ? row.owner_uid.trim() : '';
        const pid = typeof row.project_id === 'string' ? row.project_id.trim() : '';
        if (!uid || !pid) return null;
        const composite = computeKey(uid, pid, row);
        if (!composite) return null;
        return {
          ...row,
          owner_uid: uid,
          project_id: pid,
          owner_project_key: ownerProjectKey(uid, pid),
          composite_key: composite,
        };
      }
    );
  };

  rekeyChild(STORES.CHAPTERS, (uid, pid, r) =>
    typeof r.chapter_id === 'string' && r.chapter_id.trim()
      ? chapterKey(uid, pid, r.chapter_id.trim())
      : null
  );
  rekeyChild(STORES.CHAPTER_PARTS, (uid, pid, r) =>
    typeof r.chapter_id === 'string' && typeof r.part_id === 'string'
      ? partKey(uid, pid, r.chapter_id.trim(), r.part_id.trim())
      : null
  );
  rekeyChild(STORES.CINEMATIC_SCENES, (uid, pid, r) =>
    typeof r.scene_id === 'string' && r.scene_id.trim()
      ? sceneKey(uid, pid, r.scene_id.trim())
      : null
  );
  rekeyChild(STORES.CINEMATIC_SHOTS, (uid, pid, r) =>
    typeof r.shot_id === 'string' && r.shot_id.trim()
      ? shotKey(uid, pid, r.shot_id.trim())
      : null
  );
  rekeyChild(STORES.REVISION_SNAPSHOTS, (uid, pid, r) =>
    typeof r.snapshot_id === 'string' && r.snapshot_id.trim()
      ? snapshotKey(uid, pid, r.snapshot_id.trim())
      : null
  );
  rekeyChild(STORES.PROCESS_CHECKPOINTS, (uid, pid, r) =>
    typeof r.checkpoint_id === 'string' && r.checkpoint_id.trim()
      ? checkpointKey(uid, pid, r.checkpoint_id.trim())
      : null
  );

  rekeyStore(
    STORES.BACKUPS,
    (store) => {
      ensureIndex(store, 'by_owner', 'owner_uid');
    },
    (row) => {
      const uid = typeof row.owner_uid === 'string' ? row.owner_uid.trim() : '';
      const bid = typeof row.backup_id === 'string' ? row.backup_id.trim() : '';
      if (!uid || !bid) return null;
      return {
        ...row,
        owner_uid: uid,
        backup_id: bid,
        composite_key: backupKey(uid, bid),
      };
    }
  );

  rekeyStore(
    STORES.TELEMETRY_EVENTS,
    (store) => {
      ensureIndex(store, 'by_owner', 'owner_uid');
      ensureIndex(store, 'by_owner_project', 'owner_project_key');
    },
    (row) => {
      const uid = typeof row.owner_uid === 'string' ? row.owner_uid.trim() : '';
      const eid = typeof row.event_id === 'string' ? row.event_id.trim() : '';
      if (!uid || !eid) return null;
      const pid = typeof row.project_id === 'string' ? row.project_id.trim() : '';
      return {
        ...row,
        owner_uid: uid,
        event_id: eid,
        project_id: pid || null,
        owner_project_key: pid ? ownerProjectKey(uid, pid) : `${uid}::`,
        composite_key: telemetryKey(uid, eid),
      };
    }
  );
}

export interface WebIndexedDbRepositoryOptions {
  dbName?: string;
  idbFactory?: IDBFactory;
  maxBackupsPerOwner?: number;
}

export class WebIndexedDbRepository implements StorageRepository {
  readonly backend = 'indexeddb' as const;
  private readonly dbName: string;
  private readonly customFactory?: IDBFactory;
  private readonly maxBackupsPerOwner: number;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: WebIndexedDbRepositoryOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.customFactory = options.idbFactory;
    this.maxBackupsPerOwner = options.maxBackupsPerOwner ?? 12;
  }

  private getFactory(): IDBFactory {
    const factory = this.customFactory ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB is unavailable in this environment.');
    }
    return factory;
  }

  private getDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    const factory = this.getFactory();
    this.dbPromise = new Promise((resolve, reject) => {
      const request = factory.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = request.result;
        const oldVersion = typeof event?.oldVersion === 'number' ? event.oldVersion : 0;
        if (oldVersion > 0 && oldVersion < 2 && request.transaction) {
          migrateV1ToV2InUpgradeTx(db, request.transaction);
        }
        createV2Stores(db);
        if (oldVersion < 3 && request.transaction) {
          createV3HookBankStore(db, request.transaction);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error('Failed to open local IndexedDB database.'));
      };
    });

    return this.dbPromise;
  }

  async getWorkspaceState(ownerUid: string): Promise<WorkspaceStateRecord | null> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.WORKSPACE_STATE], 'readonly');
    const txDone = idbTxDone(tx);
    const result = await idbReq<WorkspaceStateRecord | undefined>(
      tx.objectStore(STORES.WORKSPACE_STATE).get(uid)
    );
    await txDone;
    return result ? structuredClone(result) : null;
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

    const db = await this.getDb();
    const tx = db.transaction([STORES.WORKSPACE_STATE], 'readwrite');
    const txDone = idbTxDone(tx);
    tx.objectStore(STORES.WORKSPACE_STATE).put(record);
    await txDone;
    return structuredClone(record);
  }

  private async assembleProjectInTx(
    tx: IDBTransaction,
    uid: string,
    root: StoredProjectRootRecord
  ): Promise<NovelProject> {
    const projectId = root.project_id;
    const opKey = ownerProjectKey(uid, projectId);
    const [chapterRows, partRows, sceneRows, shotRows] = await Promise.all([
      idbReq<StoredChapterRow[]>(
        tx.objectStore(STORES.CHAPTERS).index('by_owner_project').getAll(opKey)
      ),
      idbReq<StoredPartRow[]>(
        tx.objectStore(STORES.CHAPTER_PARTS).index('by_owner_project').getAll(opKey)
      ),
      idbReq<StoredSceneRow[]>(
        tx.objectStore(STORES.CINEMATIC_SCENES).index('by_owner_project').getAll(opKey)
      ),
      idbReq<StoredShotRow[]>(
        tx.objectStore(STORES.CINEMATIC_SHOTS).index('by_owner_project').getAll(opKey)
      ),
    ]);

    const partsByChapter = new Map<string, PartRecord[]>();
    for (const row of partRows) {
      if (row.owner_uid !== uid) continue;
      const list = partsByChapter.get(row.chapter_id) ?? [];
      list.push(structuredClone(row.part));
      partsByChapter.set(row.chapter_id, list);
    }

    const chapters: ChapterRecord[] = chapterRows
      .filter((row) => row.owner_uid === uid)
      .sort((a, b) => a.sort_order - b.sort_order || a.chapter_number - b.chapter_number)
      .map((row) => ({
        ...structuredClone(row.chapter_meta),
        parts: (partsByChapter.get(row.chapter_id) ?? []).sort(
          (a, b) => a.part_number - b.part_number
        ),
      }));

    const scenes: SceneRecord[] = sceneRows
      .filter((row) => row.owner_uid === uid)
      .sort((a, b) => a.scene_number - b.scene_number)
      .map((row) => structuredClone(row.scene));

    const shots: ShotRecord[] = shotRows
      .filter((row) => row.owner_uid === uid)
      .sort((a, b) => a.shot_number - b.shot_number)
      .map((row) => structuredClone(row.shot));

    const normalized = normalizeProject({
      ...structuredClone(root.root_payload),
      owner_uid: uid,
      chapters,
      scenes,
      shots,
    });
    assertBlueprintSchema(normalized.story_blueprint, 'Loaded IndexedDB project ' + normalized.project.project_id);
    return normalized;
  }

  private async writeNormalizedProjectInTx(
    tx: IDBTransaction,
    uid: string,
    normalized: NovelProject
  ): Promise<void> {
    const projectId = normalized.project.project_id;
    const opKey = ownerProjectKey(uid, projectId);

    // Clear existing normalized child rows for this (owner_uid, project_id) atomically before rewriting
    const childStores = [
      STORES.CHAPTERS,
      STORES.CHAPTER_PARTS,
      STORES.CINEMATIC_SCENES,
      STORES.CINEMATIC_SHOTS,
    ] as const;

    const existingBatches = await Promise.all(
      childStores.map((storeName) =>
        idbReq<Array<{ composite_key: string }>>(
          tx.objectStore(storeName).index('by_owner_project').getAll(opKey)
        ).then((rows) => ({ storeName, rows }))
      )
    );
    for (const { storeName, rows } of existingBatches) {
      const store = tx.objectStore(storeName);
      for (const row of rows) {
        store.delete(row.composite_key);
      }
    }

    const { chapters, scenes, shots, ...rootPayload } = normalized;
    const rootRow: StoredProjectRootRecord = {
      composite_key: opKey,
      project_id: projectId,
      owner_uid: uid,
      updated_at: normalized.project.updated_at,
      root_payload: {
        ...structuredClone(rootPayload),
        owner_uid: uid,
      },
    };
    tx.objectStore(STORES.PROJECTS).put(rootRow);

    const chaptersStore = tx.objectStore(STORES.CHAPTERS);
    const partsStore = tx.objectStore(STORES.CHAPTER_PARTS);
    chapters.forEach((chapter, idx) => {
      const { parts, ...chapterMeta } = chapter;
      const cRow: StoredChapterRow = {
        composite_key: chapterKey(uid, projectId, chapter.chapter_id),
        owner_project_key: opKey,
        project_id: projectId,
        owner_uid: uid,
        chapter_id: chapter.chapter_id,
        chapter_number: chapter.chapter_number,
        sort_order: idx,
        chapter_meta: structuredClone(chapterMeta),
      };
      chaptersStore.put(cRow);

      for (const part of parts) {
        const pRow: StoredPartRow = {
          composite_key: partKey(uid, projectId, chapter.chapter_id, part.part_id),
          owner_project_key: opKey,
          project_id: projectId,
          owner_uid: uid,
          chapter_id: chapter.chapter_id,
          part_id: part.part_id,
          part_number: part.part_number,
          part: structuredClone(part),
        };
        partsStore.put(pRow);
      }
    });

    const scenesStore = tx.objectStore(STORES.CINEMATIC_SCENES);
    for (const scene of scenes) {
      const sRow: StoredSceneRow = {
        composite_key: sceneKey(uid, projectId, scene.scene_id),
        owner_project_key: opKey,
        project_id: projectId,
        owner_uid: uid,
        scene_id: scene.scene_id,
        scene_number: scene.scene_number,
        scene: structuredClone(scene),
      };
      scenesStore.put(sRow);
    }

    const shotsStore = tx.objectStore(STORES.CINEMATIC_SHOTS);
    for (const shot of shots) {
      const shRow: StoredShotRow = {
        composite_key: shotKey(uid, projectId, shot.shot_id),
        owner_project_key: opKey,
        project_id: projectId,
        owner_uid: uid,
        scene_id: shot.scene_id,
        shot_id: shot.shot_id,
        shot_number: shot.shot_number,
        shot: structuredClone(shot),
      };
      shotsStore.put(shRow);
    }
  }

  async listProjects(ownerUid: string): Promise<NovelProject[]> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.PROJECTS,
        STORES.CHAPTERS,
        STORES.CHAPTER_PARTS,
        STORES.CINEMATIC_SCENES,
        STORES.CINEMATIC_SHOTS,
      ],
      'readonly'
    );
    const txDone = idbTxDone(tx);

    const roots = await idbReq<StoredProjectRootRecord[]>(
      tx.objectStore(STORES.PROJECTS).index('by_owner').getAll(uid)
    );
    const sorted = [...roots]
      .filter((r) => r.owner_uid === uid)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const assembled = await Promise.all(sorted.map((root) => this.assembleProjectInTx(tx, uid, root)));
    await txDone;
    return assembled;
  }

  async getProject(ownerUid: string, projectId: string): Promise<NovelProject | null> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return null;

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.PROJECTS,
        STORES.CHAPTERS,
        STORES.CHAPTER_PARTS,
        STORES.CINEMATIC_SCENES,
        STORES.CINEMATIC_SHOTS,
      ],
      'readonly'
    );
    const txDone = idbTxDone(tx);
    const root = await idbReq<StoredProjectRootRecord | undefined>(
      tx.objectStore(STORES.PROJECTS).get(ownerProjectKey(uid, cleanId))
    );
    if (!root || root.owner_uid !== uid) {
      await txDone;
      return null;
    }
    const project = await this.assembleProjectInTx(tx, uid, root);
    await txDone;
    return project;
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

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.PROJECTS,
        STORES.CHAPTERS,
        STORES.CHAPTER_PARTS,
        STORES.CINEMATIC_SCENES,
        STORES.CINEMATIC_SHOTS,
      ],
      'readwrite'
    );
    const txDone = idbTxDone(tx);

    const existing = await idbReq<StoredProjectRootRecord | undefined>(
      tx.objectStore(STORES.PROJECTS).get(ownerProjectKey(uid, normalized.project.project_id))
    );
    if (existing && existing.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Project "${normalized.project.project_id}" belongs to another account and cannot be overwritten.`
      );
    }
    if (options?.expectedUpdatedAt !== undefined) {
      if (
        !existing ||
        existing.owner_uid !== uid ||
        typeof existing.updated_at !== 'string' ||
        existing.updated_at !== options.expectedUpdatedAt
      ) {
        tx.abort();
        await txDone.catch(() => undefined);
        throw new Error('Project was modified concurrently. Reload before saving.');
      }

      // Ensure every successful CAS write advances the version token, even
      // when multiple writes occur within the same millisecond.
      const currentVersionMs = Date.parse(existing.updated_at);
      const candidateVersionMs = Date.parse(normalized.project.updated_at ?? '');
      if (
        Number.isFinite(currentVersionMs) &&
        Number.isFinite(candidateVersionMs) &&
        candidateVersionMs <= currentVersionMs
      ) {
        normalized.project.updated_at = new Date(currentVersionMs + 1).toISOString();
      }
    }

    await this.writeNormalizedProjectInTx(tx, uid, normalized);
    await txDone;
    return structuredClone(normalized);
  }

  async deleteProject(ownerUid: string, projectId: string): Promise<boolean> {
    const uid = requireOwnerUid(ownerUid);
    const cleanId = projectId?.trim();
    if (!cleanId) return false;
    const opKey = ownerProjectKey(uid, cleanId);

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.PROJECTS,
        STORES.CHAPTERS,
        STORES.CHAPTER_PARTS,
        STORES.CINEMATIC_SCENES,
        STORES.CINEMATIC_SHOTS,
        STORES.REVISION_SNAPSHOTS,
        STORES.PROCESS_CHECKPOINTS,
      ],
      'readwrite'
    );
    const txDone = idbTxDone(tx);

    const root = await idbReq<StoredProjectRootRecord | undefined>(
      tx.objectStore(STORES.PROJECTS).get(opKey)
    );
    if (!root || root.owner_uid !== uid) {
      await txDone;
      return false;
    }

    tx.objectStore(STORES.PROJECTS).delete(opKey);

    const childStores = [
      STORES.CHAPTERS,
      STORES.CHAPTER_PARTS,
      STORES.CINEMATIC_SCENES,
      STORES.CINEMATIC_SHOTS,
      STORES.REVISION_SNAPSHOTS,
      STORES.PROCESS_CHECKPOINTS,
    ] as const;

    const batches = await Promise.all(
      childStores.map((storeName) =>
        idbReq<Array<{ composite_key: string; owner_uid?: string }>>(
          tx.objectStore(storeName).index('by_owner_project').getAll(opKey)
        ).then((rows) => ({ storeName, rows }))
      )
    );

    for (const batch of batches) {
      const store = tx.objectStore(batch.storeName);
      for (const row of batch.rows) {
        if (row.composite_key && (!row.owner_uid || row.owner_uid === uid)) {
          store.delete(row.composite_key);
        }
      }
    }

    await txDone;
    return true;
  }

  async getProjectChapters(ownerUid: string, projectId: string): Promise<ChapterRecord[]> {
    const project = await this.getProject(ownerUid, projectId);
    return project ? project.chapters : [];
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
    const opKey = ownerProjectKey(uid, cleanProjectId);
    const db = await this.getDb();
    const tx = db.transaction(
      [STORES.PROJECTS, STORES.CHAPTERS, STORES.CHAPTER_PARTS],
      'readwrite'
    );
    const txDone = idbTxDone(tx);

    const [root, chapterRow] = await Promise.all([
      idbReq<StoredProjectRootRecord | undefined>(tx.objectStore(STORES.PROJECTS).get(opKey)),
      idbReq<StoredChapterRow | undefined>(
        tx.objectStore(STORES.CHAPTERS).get(chapterKey(uid, cleanProjectId, cleanChapterId))
      ),
    ]);

    if (!root || root.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(`Project "${cleanProjectId}" not found for active account.`);
    }

    if (!chapterRow || chapterRow.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(`Chapter "${cleanChapterId}" not found in project "${cleanProjectId}".`);
    }

    const clonedPart = {
      ...structuredClone(part),
      part_id: cleanPartId,
    };
    const pRow: StoredPartRow = {
      composite_key: partKey(uid, cleanProjectId, cleanChapterId, clonedPart.part_id),
      owner_project_key: opKey,
      project_id: cleanProjectId,
      owner_uid: uid,
      chapter_id: cleanChapterId,
      part_id: clonedPart.part_id,
      part_number: clonedPart.part_number,
      part: clonedPart,
    };
    tx.objectStore(STORES.CHAPTER_PARTS).put(pRow);

    const now = nowIso();
    root.updated_at = now;
    root.root_payload.project.updated_at = now;
    tx.objectStore(STORES.PROJECTS).put(root);

    await txDone;
    return structuredClone(clonedPart);
  }

  async getProjectScenesAndShots(
    ownerUid: string,
    projectId: string
  ): Promise<{ scenes: SceneRecord[]; shots: ShotRecord[] }> {
    const project = await this.getProject(ownerUid, projectId);
    if (!project) {
      return { scenes: [], shots: [] };
    }
    return { scenes: project.scenes, shots: project.shots };
  }

  async saveCheckpoint(record: ProcessCheckpointRecord): Promise<ProcessCheckpointRecord> {
    const uid = requireOwnerUid(record.owner_uid);
    const cleanProjectId = requireNonEmptyId(record.project_id, 'project_id');
    const cleanCheckpointId = requireNonEmptyId(record.checkpoint_id, 'checkpoint_id');
    const opKey = ownerProjectKey(uid, cleanProjectId);
    const ckKey = checkpointKey(uid, cleanProjectId, cleanCheckpointId);

    const clean: ProcessCheckpointRecord = {
      ...structuredClone(record),
      checkpoint_id: cleanCheckpointId,
      project_id: cleanProjectId,
      owner_uid: uid,
      updated_at: record.updated_at || nowIso(),
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.PROJECTS, STORES.PROCESS_CHECKPOINTS], 'readwrite');
    const txDone = idbTxDone(tx);

    const [projectRoot, existingCp] = await Promise.all([
      idbReq<StoredProjectRootRecord | undefined>(tx.objectStore(STORES.PROJECTS).get(opKey)),
      idbReq<StoredCheckpointRow | undefined>(
        tx.objectStore(STORES.PROCESS_CHECKPOINTS).get(ckKey)
      ),
    ]);

    if (!projectRoot || projectRoot.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Checkpoint "${cleanCheckpointId}" rejected: project "${cleanProjectId}" is not owned by the active account.`
      );
    }
    if (existingCp && existingCp.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Checkpoint "${cleanCheckpointId}" belongs to another account and cannot be overwritten.`
      );
    }

    const row: StoredCheckpointRow = {
      ...clean,
      composite_key: ckKey,
      owner_project_key: opKey,
    };
    tx.objectStore(STORES.PROCESS_CHECKPOINTS).put(row);
    await txDone;
    return structuredClone(clean);
  }

  async getLatestCheckpoint(
    ownerUid: string,
    projectId: string,
    processKind: ProcessKind
  ): Promise<ProcessCheckpointRecord | null> {
    const checkpoints = await this.listCheckpoints(ownerUid, projectId);
    const matching = checkpoints.filter((c) => c.process_kind === processKind);
    return matching[0] ?? null;
  }

  async listCheckpoints(
    ownerUid: string,
    projectId: string
  ): Promise<ProcessCheckpointRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const cleanProjectId = projectId?.trim();
    if (!cleanProjectId) return [];

    const db = await this.getDb();
    const tx = db.transaction([STORES.PROCESS_CHECKPOINTS], 'readonly');
    const txDone = idbTxDone(tx);
    const rows = await idbReq<StoredCheckpointRow[]>(
      tx
        .objectStore(STORES.PROCESS_CHECKPOINTS)
        .index('by_owner_project')
        .getAll(ownerProjectKey(uid, cleanProjectId))
    );
    await txDone;
    return rows
      .filter((r) => r.owner_uid === uid && r.project_id === cleanProjectId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map(stripInternalCheckpointFields);
  }

  async saveRevisionSnapshot(record: RevisionSnapshotRecord): Promise<RevisionSnapshotRecord> {
    const uid = requireOwnerUid(record.owner_uid);
    const cleanProjectId = requireNonEmptyId(record.project_id, 'project_id');
    const cleanSnapshotId = requireNonEmptyId(record.snapshot_id, 'snapshot_id');
    const opKey = ownerProjectKey(uid, cleanProjectId);
    const skKey = snapshotKey(uid, cleanProjectId, cleanSnapshotId);

    const clean: RevisionSnapshotRecord = {
      ...structuredClone(record),
      snapshot_id: cleanSnapshotId,
      project_id: cleanProjectId,
      owner_uid: uid,
      created_at: record.created_at || nowIso(),
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.PROJECTS, STORES.REVISION_SNAPSHOTS], 'readwrite');
    const txDone = idbTxDone(tx);

    const [projectRoot, existingSnap] = await Promise.all([
      idbReq<StoredProjectRootRecord | undefined>(tx.objectStore(STORES.PROJECTS).get(opKey)),
      idbReq<StoredRevisionSnapshotRow | undefined>(
        tx.objectStore(STORES.REVISION_SNAPSHOTS).get(skKey)
      ),
    ]);

    if (!projectRoot || projectRoot.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Revision snapshot "${cleanSnapshotId}" rejected: project "${cleanProjectId}" is not owned by the active account.`
      );
    }
    if (existingSnap && existingSnap.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Revision snapshot "${cleanSnapshotId}" belongs to another account and cannot be overwritten.`
      );
    }

    const row: StoredRevisionSnapshotRow = {
      ...clean,
      composite_key: skKey,
      owner_project_key: opKey,
    };
    tx.objectStore(STORES.REVISION_SNAPSHOTS).put(row);
    await txDone;
    return structuredClone(clean);
  }

  async listRevisionSnapshots(
    ownerUid: string,
    projectId: string
  ): Promise<RevisionSnapshotRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const cleanProjectId = projectId?.trim();
    if (!cleanProjectId) return [];

    const db = await this.getDb();
    const tx = db.transaction([STORES.REVISION_SNAPSHOTS], 'readonly');
    const txDone = idbTxDone(tx);
    const rows = await idbReq<StoredRevisionSnapshotRow[]>(
      tx
        .objectStore(STORES.REVISION_SNAPSHOTS)
        .index('by_owner_project')
        .getAll(ownerProjectKey(uid, cleanProjectId))
    );
    await txDone;
    return rows
      .filter((r) => r.owner_uid === uid && r.project_id === cleanProjectId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(stripInternalRevisionFields);
  }

  async getAnimationReferenceLibrary(
    ownerUid: string
  ): Promise<AnimationReferenceLibraryState | null> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.ANIMATION_REFERENCES], 'readonly');
    const txDone = idbTxDone(tx);
    const row = await idbReq<OwnerScopedAnimationReferenceRecord | undefined>(
      tx.objectStore(STORES.ANIMATION_REFERENCES).get(uid)
    );
    await txDone;
    return row ? normalizeAnimationReferenceLibrary(structuredClone(row.library)) : null;
  }

  async saveAnimationReferenceLibrary(
    ownerUid: string,
    library: AnimationReferenceLibraryState
  ): Promise<OwnerScopedAnimationReferenceRecord> {
    const uid = requireOwnerUid(ownerUid);
    const record: OwnerScopedAnimationReferenceRecord = {
      owner_uid: uid,
      library: normalizeAnimationReferenceLibrary(structuredClone(library)),
      updated_at: nowIso(),
    };
    const db = await this.getDb();
    const tx = db.transaction([STORES.ANIMATION_REFERENCES], 'readwrite');
    const txDone = idbTxDone(tx);
    tx.objectStore(STORES.ANIMATION_REFERENCES).put(record);
    await txDone;
    return structuredClone(record);
  }

  async createBackup(ownerUid: string, label = 'manual_checkpoint'): Promise<BackupManifestRecord> {
    const uid = requireOwnerUid(ownerUid);
    const projects = await this.listProjects(uid);
    const workspace = await this.getWorkspaceState(uid);
    const createdAt = nowIso();
    const safeLabel = (label || 'manual_checkpoint').replace(/[^a-zA-Z0-9_-]/g, '_');
    const backupId = `BKP_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    const payload: LocalBackupPayload = {
      active_project_id: workspace?.active_project_id ?? projects[0]?.project.project_id ?? null,
      projects,
    };

    // Async SHA-256 sealing MUST complete before opening the readwrite IndexedDB transaction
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

    const ckKey = backupKey(uid, backupId);
    const row: StoredBackupRow = {
      composite_key: ckKey,
      backup_id: backupId,
      owner_uid: uid,
      created_at: createdAt,
      manifest,
      envelope,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.BACKUPS], 'readwrite');
    const txDone = idbTxDone(tx);
    const store = tx.objectStore(STORES.BACKUPS);
    store.put(row);

    const existing = await idbReq<StoredBackupRow[]>(store.index('by_owner').getAll(uid));
    const ordered = [...existing].sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (ordered.length > this.maxBackupsPerOwner) {
      for (const stale of ordered.slice(this.maxBackupsPerOwner)) {
        if (stale.backup_id !== backupId) {
          store.delete(stale.composite_key);
        }
      }
    }

    await txDone;
    return structuredClone(manifest);
  }

  async listBackups(ownerUid: string): Promise<BackupManifestRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.BACKUPS], 'readonly');
    const txDone = idbTxDone(tx);
    const rows = await idbReq<StoredBackupRow[]>(
      tx.objectStore(STORES.BACKUPS).index('by_owner').getAll(uid)
    );
    await txDone;
    return rows
      .filter((r) => r.owner_uid === uid)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => structuredClone(r.manifest));
  }

  async exportBackupPackage(ownerUid: string, backupId: string): Promise<LocalBackupPackage> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.BACKUPS], 'readonly');
    const txDone = idbTxDone(tx);
    const row = await idbReq<StoredBackupRow | undefined>(
      tx.objectStore(STORES.BACKUPS).get(backupKey(uid, backupId))
    );
    await txDone;
    if (!row || row.owner_uid !== uid) {
      throw new Error(`Backup "${backupId}" was not found for the active account.`);
    }
    const check = await verifyBackupEnvelope(row.envelope, uid);
    if (!check.valid) {
      throw new Error(check.reason || 'Backup integrity verification failed.');
    }
    return {
      schema_version: '1.0',
      manifest: structuredClone(row.manifest),
      payload: structuredClone(row.envelope.payload),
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
    const db = await this.getDb();

    // 1. Read & verify target backup BEFORE any mutation
    const readTx = db.transaction([STORES.BACKUPS], 'readonly');
    const readTxDone = idbTxDone(readTx);
    const row = await idbReq<StoredBackupRow | undefined>(
      readTx.objectStore(STORES.BACKUPS).get(backupKey(uid, backupId))
    );
    await readTxDone;

    if (!row || row.owner_uid !== uid) {
      throw new Error(`Backup "${backupId}" was not found for the active account.`);
    }

    const verification = await verifyBackupEnvelope(row.envelope, uid);
    if (!verification.valid) {
      throw new Error(verification.reason || 'Backup integrity check failed.');
    }

    const payload = row.envelope.payload;
    if (!payload || !Array.isArray(payload.projects)) {
      throw new Error(`Backup "${backupId}" payload is malformed.`);
    }

    // 2. Validate every restored project entry and ownership BEFORE creating pre_restore or mutating stores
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
    const restoredProjectIds = new Set(normalizedProjects.map((p) => p.project.project_id));

    // 3. Always create a pre_restore safety snapshot of current live projects first
    const existingLive = await this.listProjects(uid);
    let preRestoreId: string | null = null;
    if (existingLive.length > 0) {
      const preRestore = await this.createBackup(uid, 'pre_restore');
      preRestoreId = preRestore.backup_id;
    }

    // 3. Atomically replace only this owner's project graph & purge stale snapshots/checkpoints
    const tx = db.transaction(
      [
        STORES.WORKSPACE_STATE,
        STORES.PROJECTS,
        STORES.CHAPTERS,
        STORES.CHAPTER_PARTS,
        STORES.CINEMATIC_SCENES,
        STORES.CINEMATIC_SHOTS,
        STORES.REVISION_SNAPSHOTS,
        STORES.PROCESS_CHECKPOINTS,
      ],
      'readwrite'
    );
    const txDone = idbTxDone(tx);

    const [
      existingRoots,
      existingWs,
      ownerChapters,
      ownerParts,
      ownerScenes,
      ownerShots,
      ownerSnapshots,
      ownerCheckpoints,
    ] = await Promise.all([
      idbReq<StoredProjectRootRecord[]>(
        tx.objectStore(STORES.PROJECTS).index('by_owner').getAll(uid)
      ),
      idbReq<WorkspaceStateRecord | undefined>(tx.objectStore(STORES.WORKSPACE_STATE).get(uid)),
      idbReq<StoredChapterRow[]>(
        tx.objectStore(STORES.CHAPTERS).index('by_owner').getAll(uid)
      ),
      idbReq<StoredPartRow[]>(
        tx.objectStore(STORES.CHAPTER_PARTS).index('by_owner').getAll(uid)
      ),
      idbReq<StoredSceneRow[]>(
        tx.objectStore(STORES.CINEMATIC_SCENES).index('by_owner').getAll(uid)
      ),
      idbReq<StoredShotRow[]>(
        tx.objectStore(STORES.CINEMATIC_SHOTS).index('by_owner').getAll(uid)
      ),
      idbReq<StoredRevisionSnapshotRow[]>(
        tx.objectStore(STORES.REVISION_SNAPSHOTS).index('by_owner').getAll(uid)
      ),
      idbReq<StoredCheckpointRow[]>(
        tx.objectStore(STORES.PROCESS_CHECKPOINTS).index('by_owner').getAll(uid)
      ),
    ]);

    for (const root of existingRoots) {
      tx.objectStore(STORES.PROJECTS).delete(root.composite_key);
    }
    for (const c of ownerChapters) {
      tx.objectStore(STORES.CHAPTERS).delete(c.composite_key);
    }
    for (const pt of ownerParts) {
      tx.objectStore(STORES.CHAPTER_PARTS).delete(pt.composite_key);
    }
    for (const sc of ownerScenes) {
      tx.objectStore(STORES.CINEMATIC_SCENES).delete(sc.composite_key);
    }
    for (const sh of ownerShots) {
      tx.objectStore(STORES.CINEMATIC_SHOTS).delete(sh.composite_key);
    }

    // Purge revision snapshots and checkpoints belonging to projects absent from the restored backup
    const snapStore = tx.objectStore(STORES.REVISION_SNAPSHOTS);
    for (const snap of ownerSnapshots) {
      if (!restoredProjectIds.has(snap.project_id)) {
        snapStore.delete(snap.composite_key);
      }
    }
    const cpStore = tx.objectStore(STORES.PROCESS_CHECKPOINTS);
    for (const cp of ownerCheckpoints) {
      if (!restoredProjectIds.has(cp.project_id)) {
        cpStore.delete(cp.composite_key);
      }
    }

    for (const proj of normalizedProjects) {
      await this.writeNormalizedProjectInTx(tx, uid, proj);
    }

    const nextActiveId =
      payload.active_project_id &&
      normalizedProjects.some((p) => p.project.project_id === payload.active_project_id)
        ? payload.active_project_id
        : normalizedProjects[0]?.project.project_id ?? null;

    tx.objectStore(STORES.WORKSPACE_STATE).put({
      owner_uid: uid,
      active_project_id: nextActiveId,
      active_key_id: existingWs?.active_key_id ?? null,
      active_model_id: existingWs?.active_model_id ?? null,
      ui_preferences: existingWs?.ui_preferences ?? {},
      updated_at: nowIso(),
    } satisfies WorkspaceStateRecord);

    await txDone;

    return {
      restored: true,
      pre_restore_backup_id: preRestoreId,
      active_project_id: nextActiveId,
      projects_count: normalizedProjects.length,
    };
  }

  async appendTelemetryEvent(event: LocalTelemetryEvent): Promise<void> {
    const uid = requireOwnerUid(event.owner_uid);
    const cleanEventId = requireNonEmptyId(event.event_id, 'event_id');
    const cleanProjectId = event.project_id?.trim() || null;
    const tKey = telemetryKey(uid, cleanEventId);

    const clean: LocalTelemetryEvent = {
      ...structuredClone(event),
      event_id: cleanEventId,
      owner_uid: uid,
      project_id: cleanProjectId,
      created_at: event.created_at || nowIso(),
    };

    const db = await this.getDb();
    const storesToOpen = cleanProjectId
      ? [STORES.PROJECTS, STORES.TELEMETRY_EVENTS]
      : [STORES.TELEMETRY_EVENTS];
    const tx = db.transaction(storesToOpen, 'readwrite');
    const txDone = idbTxDone(tx);

    if (cleanProjectId) {
      const root = await idbReq<StoredProjectRootRecord | undefined>(
        tx.objectStore(STORES.PROJECTS).get(ownerProjectKey(uid, cleanProjectId))
      );
      if (!root || root.owner_uid !== uid) {
        tx.abort();
        await txDone.catch(() => undefined);
        throw new Error(
          `Telemetry event "${cleanEventId}" rejected: project "${cleanProjectId}" is not owned by the active account.`
        );
      }
    }

    const existing = await idbReq<StoredTelemetryRow | undefined>(
      tx.objectStore(STORES.TELEMETRY_EVENTS).get(tKey)
    );
    if (existing && existing.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error(
        `Telemetry event "${cleanEventId}" belongs to another account and cannot be overwritten.`
      );
    }

    const row: StoredTelemetryRow = {
      ...clean,
      composite_key: tKey,
      owner_project_key: cleanProjectId ? ownerProjectKey(uid, cleanProjectId) : `${uid}::`,
    };
    tx.objectStore(STORES.TELEMETRY_EVENTS).put(row);
    await txDone;
  }

  async listTelemetryEvents(ownerUid: string, limit = 50): Promise<LocalTelemetryEvent[]> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.TELEMETRY_EVENTS], 'readonly');
    const txDone = idbTxDone(tx);
    const rows = await idbReq<StoredTelemetryRow[]>(
      tx.objectStore(STORES.TELEMETRY_EVENTS).index('by_owner').getAll(uid)
    );
    await txDone;
    return rows
      .filter((r) => r.owner_uid === uid)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, Math.max(1, limit))
      .map(stripInternalTelemetryFields);
  }

  async saveHookBankRecord(ownerUid: string, record: HookBankRecord): Promise<HookBankRecord> {
    const uid = requireOwnerUid(ownerUid);
    const clean = validateHookBankRecord(uid, record);
    const db = await this.getDb();
    const tx = db.transaction([STORES.HOOK_BANK], 'readwrite');
    const txDone = idbTxDone(tx);
    const store = tx.objectStore(STORES.HOOK_BANK);
    const existing = await idbReq<HookBankRecord | undefined>(store.get([uid, clean.hook_id]));
    if (existing && existing.owner_uid !== uid) {
      tx.abort();
      await txDone.catch(() => undefined);
      throw new Error('Hook bank record belongs to another account and cannot be overwritten.');
    }
    const statusRank: Record<HookBankRecord['status'], number> = { saved: 0, used: 1, archived: 2 };
    const saved = validateHookBankRecord(uid, {
      ...clean,
      status: existing && statusRank[existing.status] > statusRank[clean.status] ? existing.status : clean.status,
      used_project_ids: [...new Set([
        ...(existing?.used_project_ids ?? []),
        ...clean.used_project_ids,
      ])],
      created_at: existing?.created_at ?? clean.created_at,
    });
    store.put(saved);
    await txDone;
    return structuredClone(saved);
  }

  async getHookBankRecord(ownerUid: string, hookId: string): Promise<HookBankRecord | null> {
    const uid = requireOwnerUid(ownerUid);
    const cleanHookId = requireNonEmptyId(hookId, 'hook_id');
    const db = await this.getDb();
    const tx = db.transaction([STORES.HOOK_BANK], 'readonly');
    const txDone = idbTxDone(tx);
    const row = await idbReq<HookBankRecord | undefined>(
      tx.objectStore(STORES.HOOK_BANK).get([uid, cleanHookId])
    );
    await txDone;
    return row?.owner_uid === uid ? structuredClone(row) : null;
  }

  async listHookBankRecords(ownerUid: string): Promise<HookBankRecord[]> {
    const uid = requireOwnerUid(ownerUid);
    const db = await this.getDb();
    const tx = db.transaction([STORES.HOOK_BANK], 'readonly');
    const txDone = idbTxDone(tx);
    const rows = await idbReq<HookBankRecord[]>(
      tx.objectStore(STORES.HOOK_BANK).index('by_owner').getAll(uid)
    );
    await txDone;
    return rows
      .filter((row) => row.owner_uid === uid)
      .sort((a, b) => {
        const epochDelta = Date.parse(b.created_at) - Date.parse(a.created_at);
        if (epochDelta !== 0) return epochDelta;
        return a.hook_id < b.hook_id ? -1 : a.hook_id > b.hook_id ? 1 : 0;
      })
      .map((row) => structuredClone(row));
  }

  async deleteHookBankRecord(ownerUid: string, hookId: string): Promise<void> {
    const uid = requireOwnerUid(ownerUid);
    const cleanHookId = requireNonEmptyId(hookId, 'hook_id');
    const db = await this.getDb();
    const tx = db.transaction([STORES.HOOK_BANK], 'readwrite');
    const txDone = idbTxDone(tx);
    const store = tx.objectStore(STORES.HOOK_BANK);
    const row = await idbReq<HookBankRecord | undefined>(store.get([uid, cleanHookId]));
    if (row?.owner_uid === uid) {
      store.delete([uid, cleanHookId]);
    }
    await txDone;
  }

  async getStorageStats(ownerUid: string): Promise<StorageStatsSummary> {
    const uid = requireOwnerUid(ownerUid);
    const [projects, backups, refs] = await Promise.all([
      this.listProjects(uid),
      this.listBackups(uid),
      this.getAnimationReferenceLibrary(uid),
    ]);

    const db = await this.getDb();
    const tx = db.transaction([STORES.PROCESS_CHECKPOINTS], 'readonly');
    const txDone = idbTxDone(tx);
    const ownerCheckpoints = await idbReq<StoredCheckpointRow[]>(
      tx.objectStore(STORES.PROCESS_CHECKPOINTS).index('by_owner').getAll(uid)
    );
    await txDone;

    return {
      backend: this.backend,
      owner_uid: uid,
      projects_count: projects.length,
      chapters_count: projects.reduce((sum, p) => sum + p.chapters.length, 0),
      parts_count: projects.reduce(
        (sum, p) => sum + p.chapters.reduce((cSum, ch) => cSum + ch.parts.length, 0),
        0
      ),
      scenes_count: projects.reduce((sum, p) => sum + p.scenes.length, 0),
      shots_count: projects.reduce((sum, p) => sum + p.shots.length, 0),
      checkpoints_count: ownerCheckpoints.filter((c) => c.owner_uid === uid).length,
      backups_count: backups.length,
      backups_bytes: backups.reduce((sum, b) => sum + b.size_bytes, 0),
      has_animation_references: Boolean(refs && refs.total_uploaded_count > 0),
    };
  }

  async close(): Promise<void> {
    if (!this.dbPromise) return;
    try {
      const db = await this.dbPromise;
      db.close();
    } finally {
      this.dbPromise = null;
    }
  }
}
