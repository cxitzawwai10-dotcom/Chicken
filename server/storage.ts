import fs from 'fs';
import path from 'path';
import {
  pauseAutomationRunInProject,
  pauseProcessRunInProject,
} from '../src/core/autoPipeline';
import { createEmptyProject, normalizeProject, nowIso } from '../src/core/studioEngine';
import type { LegacyMigrationStatus, NovelProject } from '../src/core/types';

let dataDir = path.resolve(process.cwd(), '.studio_data');
let dbFile = path.join(dataDir, 'projects.json');
let backupDir = path.join(dataDir, 'backups');


function canAccessProject(
  project: Pick<NovelProject, 'owner_uid'> | null | undefined,
  localOwnerUid: string | null | undefined
): boolean {
  if (!project || !localOwnerUid || !localOwnerUid.trim()) return false;
  if (!project.owner_uid || !project.owner_uid.trim()) return false;
  return project.owner_uid.trim() === localOwnerUid.trim();
}

function getLegacyMigrationStatusFromDb(
  db: Pick<StudioDatabase, 'projects' | 'legacy_owner_uid' | 'legacy_claimed_at'>,
  requestingUid: string | null | undefined
): LegacyMigrationStatus {
  const unclaimed = db.projects.filter((p) => !p.owner_uid || !p.owner_uid.trim());
  const claimedByUid =
    typeof db.legacy_owner_uid === 'string' && db.legacy_owner_uid.trim()
      ? db.legacy_owner_uid.trim()
      : null;
  return {
    unclaimedCount: unclaimed.length,
    unclaimedTitles: unclaimed.map((p) => p.project.title || p.project.project_id),
    claimedByUid,
    claimedAt: db.legacy_claimed_at ?? null,
    availableToClaim: Boolean(requestingUid && requestingUid.trim() && !claimedByUid && unclaimed.length > 0),
  };
}

function planLegacyMigration(
  db: Pick<StudioDatabase, 'projects' | 'legacy_owner_uid' | 'legacy_claimed_at'>,
  ownerUid: string,
  timestamp: string
): {
  claimedCount: number;
  updatedProjects: NovelProject[];
  legacy_owner_uid: string;
  legacy_claimed_at: string;
} {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) throw new Error('Local workspace owner UID is required to migrate legacy projects.');
  const existingClaimant =
    typeof db.legacy_owner_uid === 'string' && db.legacy_owner_uid.trim()
      ? db.legacy_owner_uid.trim()
      : null;
  if (existingClaimant && existingClaimant !== cleanUid) {
    throw new Error('Legacy projects have already been claimed by another owner workspace.');
  }
  let claimedCount = 0;
  const updatedProjects = db.projects.map((project) => {
    if (!project.owner_uid || !project.owner_uid.trim()) {
      claimedCount += 1;
      return {
        ...project,
        owner_uid: cleanUid,
        migrated_at: project.migrated_at ?? timestamp,
      };
    }
    return project;
  });
  return {
    claimedCount,
    updatedProjects,
    legacy_owner_uid: cleanUid,
    legacy_claimed_at: db.legacy_claimed_at ?? timestamp,
  };
}

export function configureStoragePaths(customDataDir: string): void {
  dataDir = path.resolve(customDataDir);
  dbFile = path.join(dataDir, 'projects.json');
  backupDir = path.join(dataDir, 'backups');
}

export interface StudioDatabase {
  active_project_id: string;
  active_project_by_user?: Record<string, string>;
  legacy_owner_uid?: string | null;
  legacy_claimed_at?: string | null;
  projects: NovelProject[];
}

function ensureDataDir(): void {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function allocateNextProjectId(projects: NovelProject[]): string {
  const existingNumbers = projects
    .map((p) => {
      const m = p.project.project_id.match(/PROJECT_(\d+)/);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => !Number.isNaN(n));
  const nextNum = (existingNumbers.length > 0 ? Math.max(...existingNumbers) : 0) + 1;
  return `PROJECT_${String(nextNum).padStart(3, '0')}`;
}

function readDb(): StudioDatabase {
  ensureDataDir();
  if (!fs.existsSync(dbFile)) {
    const initialDb: StudioDatabase = {
      active_project_id: '',
      active_project_by_user: {},
      legacy_owner_uid: null,
      legacy_claimed_at: null,
      projects: [],
    };
    writeDb(initialDb);
    return initialDb;
  }

  let parsed: StudioDatabase;
  try {
    const raw = fs.readFileSync(dbFile, 'utf-8');
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || !Array.isArray((value as { projects?: unknown }).projects)) {
      throw new Error('Project database must be a JSON object containing a projects array.');
    }
    parsed = value as StudioDatabase;
  } catch (err) {
    throw new Error(
      `Project database could not be read safely; original data was left untouched. ${err instanceof Error ? err.message : 'Unknown read error.'}`
    );
  }

  try {
    const rawProjects = parsed.projects;
    const nowMs = Date.now();

    return {
      active_project_id: parsed.active_project_id ?? rawProjects[0]?.project?.project_id ?? '',
      active_project_by_user:
        parsed.active_project_by_user && typeof parsed.active_project_by_user === 'object'
          ? parsed.active_project_by_user
          : {},
      legacy_owner_uid:
        typeof parsed.legacy_owner_uid === 'string' && parsed.legacy_owner_uid.trim()
          ? parsed.legacy_owner_uid.trim()
          : null,
      legacy_claimed_at:
        typeof parsed.legacy_claimed_at === 'string' && parsed.legacy_claimed_at.trim()
          ? parsed.legacy_claimed_at.trim()
          : null,
      projects: rawProjects.map((p) => {
        const normalized = normalizeProject(p);
        if (
          normalized.active_job &&
          normalized.active_job.status === 'running' &&
          nowMs - new Date(normalized.active_job.started_at).getTime() > 90_000
        ) {
          normalized.active_job = {
            ...normalized.active_job,
            status: 'interrupted',
            error_message:
              normalized.active_job.error_message ||
              'Previous generation timed out or was interrupted. Approved story memory remains intact.',
          };
          normalized.workflow.generation_status = 'interrupted';
        }
        return normalized;
      }),
    };
  } catch (err) {
    throw new Error(
      `Project database contains invalid project data; original data was left untouched. ${err instanceof Error ? err.message : 'Unknown data error.'}`
    );
  }
}

function writeDb(db: StudioDatabase): void {
  ensureDataDir();
  const tmpFile = `${dbFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, dbFile);
}

export function listProjects(): { active_project_id: string; projects: NovelProject[] } {
  const db = readDb();
  if (db.projects.length === 0) {
    const newId = allocateNextProjectId(db.projects);
    const starter = normalizeProject(createEmptyProject(newId, 'ဝတ္ထုသစ် (Untitled Story)'));
    db.projects.push(starter);
    db.active_project_id = starter.project.project_id;
    writeDb(db);
  }
  const activeId = db.projects.some((p) => p.project.project_id === db.active_project_id)
    ? db.active_project_id
    : db.projects[0].project.project_id;
  return {
    active_project_id: activeId,
    projects: db.projects,
  };
}

export function getProjectById(projectId: string): NovelProject | null {
  const db = readDb();
  return db.projects.find((p) => p.project.project_id === projectId) ?? null;
}

export function saveProject(project: NovelProject): NovelProject {
  const db = readDb();
  const idx = db.projects.findIndex((p) => p.project.project_id === project.project.project_id);
  if (idx >= 0) {
    db.projects[idx] = project;
  } else {
    db.projects.push(project);
  }
  db.active_project_id = project.project.project_id;
  if (project.owner_uid) {
    db.active_project_by_user = {
      ...(db.active_project_by_user ?? {}),
      [project.owner_uid]: project.project.project_id,
    };
  }
  writeDb(db);
  return project;
}

export function createNewProject(title?: string): NovelProject {
  const db = readDb();
  const projectId = allocateNextProjectId(db.projects);
  const projectNum = projectId.replace('PROJECT_', '').replace(/^0+/, '') || '1';
  const project = normalizeProject(
    createEmptyProject(projectId, title?.trim() || `ဝတ္ထုသစ် ${projectNum}`)
  );
  db.projects.push(project);
  db.active_project_id = projectId;
  writeDb(db);
  return project;
}

export function setActiveProject(projectId: string): NovelProject {
  const db = readDb();
  const found = db.projects.find((p) => p.project.project_id === projectId);
  if (!found) {
    throw new Error(`Project ${projectId} not found.`);
  }
  db.active_project_id = projectId;
  writeDb(db);
  return found;
}

export function deleteProjectById(projectId: string): {
  active_project_id: string;
  projects: NovelProject[];
} {
  const db = readDb();
  let nextProjects = db.projects.filter((p) => p.project.project_id !== projectId);
  if (nextProjects.length === 0) {
    const newId = allocateNextProjectId(nextProjects);
    nextProjects = [normalizeProject(createEmptyProject(newId, 'ဝတ္ထုသစ် (Untitled Story)'))];
  }
  const nextActive = nextProjects.some((p) => p.project.project_id === db.active_project_id)
    ? db.active_project_id
    : nextProjects[0].project.project_id;
  const nextDb: StudioDatabase = {
    ...db,
    active_project_id: nextActive,
    projects: nextProjects,
  };
  writeDb(nextDb);
  return {
    active_project_id: nextActive,
    projects: nextProjects,
  };
}

// ============================================================================
// USER-SCOPED PROJECT ISOLATION & LEGACY MIGRATION APIs
// ============================================================================

export function listProjectsForUser(uid: string): {
  active_project_id: string;
  projects: NovelProject[];
  legacy_migration: LegacyMigrationStatus;
} {
  const cleanUid = uid.trim();
  const db = readDb();
  let ownedProjects = db.projects.filter((p) => canAccessProject(p, cleanUid));

  if (ownedProjects.length === 0) {
    const newId = allocateNextProjectId(db.projects);
    const starter = normalizeProject({
      ...createEmptyProject(newId, 'ဝတ္ထုသစ် (Untitled Story)'),
      owner_uid: cleanUid,
    });
    db.projects.push(starter);
    db.active_project_by_user = {
      ...(db.active_project_by_user ?? {}),
      [cleanUid]: starter.project.project_id,
    };
    writeDb(db);
    ownedProjects = [starter];
  }

  const savedUserActive = db.active_project_by_user?.[cleanUid];
  const resolvedActive = ownedProjects.some((p) => p.project.project_id === savedUserActive)
    ? savedUserActive!
    : ownedProjects[0].project.project_id;

  return {
    active_project_id: resolvedActive,
    projects: ownedProjects,
    legacy_migration: getLegacyMigrationStatusFromDb(db, cleanUid),
  };
}

export function getProjectAccessForUser(
  projectId: string,
  uid: string
):
  | { status: 'ok'; project: NovelProject }
  | { status: 'not_found' }
  | { status: 'forbidden' } {
  const project = getProjectById(projectId);
  if (!project) return { status: 'not_found' };
  if (!canAccessProject(project, uid)) return { status: 'forbidden' };
  return { status: 'ok', project };
}

export function saveProjectForUser(project: NovelProject, uid: string): NovelProject {
  const cleanUid = uid.trim();
  const db = readDb();
  const idx = db.projects.findIndex((p) => p.project.project_id === project.project.project_id);
  if (idx >= 0) {
    const existing = db.projects[idx];
    if (!canAccessProject(existing, cleanUid)) {
      throw new Error('Forbidden: You do not own this project.');
    }
    const stamped = normalizeProject({
      ...project,
      owner_uid: cleanUid,
      migrated_at: existing.migrated_at ?? project.migrated_at ?? null,
    });
    db.projects[idx] = stamped;
    db.active_project_by_user = {
      ...(db.active_project_by_user ?? {}),
      [cleanUid]: stamped.project.project_id,
    };
    writeDb(db);
    return stamped;
  }

  const stamped = normalizeProject({
    ...project,
    owner_uid: cleanUid,
  });
  db.projects.push(stamped);
  db.active_project_by_user = {
    ...(db.active_project_by_user ?? {}),
    [cleanUid]: stamped.project.project_id,
  };
  writeDb(db);
  return stamped;
}

export function createNewProjectForUser(uid: string, title?: string): NovelProject {
  const cleanUid = uid.trim();
  const db = readDb();
  const projectId = allocateNextProjectId(db.projects);
  const projectNum = projectId.replace('PROJECT_', '').replace(/^0+/, '') || '1';
  const project = normalizeProject({
    ...createEmptyProject(projectId, title?.trim() || `ဝတ္ထုသစ် ${projectNum}`),
    owner_uid: cleanUid,
  });
  db.projects.push(project);
  db.active_project_by_user = {
    ...(db.active_project_by_user ?? {}),
    [cleanUid]: projectId,
  };
  writeDb(db);
  return project;
}

export function setActiveProjectForUser(projectId: string, uid: string): NovelProject {
  const cleanUid = uid.trim();
  const db = readDb();
  const found = db.projects.find((p) => p.project.project_id === projectId);
  if (!found) {
    throw new Error(`NOT_FOUND: Project ${projectId} not found.`);
  }
  if (!canAccessProject(found, cleanUid)) {
    throw new Error('FORBIDDEN: You do not own this project.');
  }
  db.active_project_by_user = {
    ...(db.active_project_by_user ?? {}),
    [cleanUid]: projectId,
  };
  writeDb(db);
  return found;
}

export function deleteProjectForUser(
  projectId: string,
  uid: string
): {
  active_project_id: string;
  projects: NovelProject[];
  legacy_migration: LegacyMigrationStatus;
} {
  const cleanUid = uid.trim();
  const db = readDb();
  const target = db.projects.find((p) => p.project.project_id === projectId);
  if (!target) {
    throw new Error(`NOT_FOUND: Project ${projectId} not found.`);
  }
  if (!canAccessProject(target, cleanUid)) {
    throw new Error('FORBIDDEN: You do not own this project.');
  }

  let nextProjects = db.projects.filter((p) => p.project.project_id !== projectId);
  let ownedRemaining = nextProjects.filter((p) => canAccessProject(p, cleanUid));

  if (ownedRemaining.length === 0) {
    const newId = allocateNextProjectId(nextProjects);
    const fresh = normalizeProject({
      ...createEmptyProject(newId, 'ဝတ္ထုသစ် (Untitled Story)'),
      owner_uid: cleanUid,
    });
    nextProjects = [...nextProjects, fresh];
    ownedRemaining = [fresh];
  }

  const prevActive = db.active_project_by_user?.[cleanUid];
  const nextActive = ownedRemaining.some((p) => p.project.project_id === prevActive)
    ? prevActive!
    : ownedRemaining[0].project.project_id;

  const nextDb: StudioDatabase = {
    ...db,
    active_project_by_user: {
      ...(db.active_project_by_user ?? {}),
      [cleanUid]: nextActive,
    },
    projects: nextProjects,
  };
  writeDb(nextDb);

  return {
    active_project_id: nextActive,
    projects: ownedRemaining,
    legacy_migration: getLegacyMigrationStatusFromDb(nextDb, cleanUid),
  };
}

export function getLegacyMigrationStatus(uid: string): LegacyMigrationStatus {
  const db = readDb();
  return getLegacyMigrationStatusFromDb(db, uid);
}

export function claimLegacyProjectsForOwner(uid: string): {
  claimedCount: number;
  backup: StorageBackupInfo;
  active_project_id: string;
  projects: NovelProject[];
  legacy_migration: LegacyMigrationStatus;
} {
  const cleanUid = uid.trim();
  const db = readDb();
  const status = getLegacyMigrationStatusFromDb(db, cleanUid);

  if (status.claimedByUid && status.claimedByUid !== cleanUid) {
    throw new Error('CONFLICT: Legacy projects have already been claimed by another owner account.');
  }
  if (status.unclaimedCount === 0) {
    throw new Error('NO_UNCLAIMED: No unclaimed legacy projects remain to migrate.');
  }

  // Always snapshot .studio_data/projects.json before attaching owner_uid to legacy projects
  const backup = createBackupPoint('pre_legacy_auth_claim');
  const ts = nowIso();
  const plan = planLegacyMigration(db, cleanUid, ts);

  const previouslyActiveLegacy = plan.updatedProjects.some(
    (p) => p.project.project_id === db.active_project_id && canAccessProject(p, cleanUid)
  )
    ? db.active_project_id
    : plan.updatedProjects.find((p) => canAccessProject(p, cleanUid))?.project.project_id ?? '';

  const nextDb: StudioDatabase = {
    ...db,
    legacy_owner_uid: plan.legacy_owner_uid,
    legacy_claimed_at: plan.legacy_claimed_at,
    active_project_by_user: {
      ...(db.active_project_by_user ?? {}),
      ...(previouslyActiveLegacy ? { [cleanUid]: previouslyActiveLegacy } : {}),
    },
    projects: plan.updatedProjects,
  };
  writeDb(nextDb);

  const userState = listProjectsForUser(cleanUid);
  return {
    claimedCount: plan.claimedCount,
    backup,
    ...userState,
  };
}

export function recoverInterruptedProductionRuns(): number {
  const db = readDb();
  let recoveredCount = 0;
  const nextProjects = db.projects.map((project) => {
    let next = project;
    let touched = false;

    const p1 = next.process_architecture?.process_01_run;
    if (p1?.status === 'RUNNING') {
      touched = true;
      next = pauseProcessRunInProject(next, 'process_01', {
        currentTask:
          p1.current_task ||
          'Process 01 auto-paused after server interruption — safe to resume from checkpoint',
      });
    }

    const p2 = next.process_architecture?.process_02_run;
    if (p2?.status === 'RUNNING') {
      touched = true;
      next = pauseProcessRunInProject(next, 'process_02', {
        currentTask:
          p2.current_task ||
          'Process 02 auto-paused after server interruption — safe to resume from checkpoint',
      });
    }

    if (!touched && next.automation_run.status === 'running') {
      touched = true;
      next = pauseAutomationRunInProject(next, {
        currentTask:
          next.automation_run.current_task ||
          'Auto-paused after server interruption — safe to resume from checkpoint',
      });
    }

    if (touched) {
      recoveredCount += 1;
    }
    return next;
  });

  if (recoveredCount > 0) {
    writeDb({
      ...db,
      projects: nextProjects,
    });
  }
  return recoveredCount;
}

const MAX_BACKUPS_TO_RETAIN = 15;

export interface StorageBackupInfo {
  backup_id: string;
  filename: string;
  label: string;
  created_at: string;
  size_bytes: number;
  projects_count: number;
  owner_uid?: string | null;
}

function ensureBackupDir(): void {
  ensureDataDir();
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
}

function pruneOldBackupsForOwner(ownerUid: string | null): void {
  try {
    const ownedFiles = fs
      .readdirSync(backupDir)
      .filter((file) => file.endsWith('.json'))
      .filter((file) => {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(backupDir, file), 'utf-8')) as {
            owner_uid?: string | null;
          };
          return (typeof raw.owner_uid === 'string' && raw.owner_uid.trim()
            ? raw.owner_uid.trim()
            : null) === ownerUid;
        } catch {
          // Never delete an unreadable backup as part of automatic retention.
          return false;
        }
      })
      .sort();

    while (ownedFiles.length > MAX_BACKUPS_TO_RETAIN) {
      const oldest = ownedFiles.shift();
      if (oldest) {
        fs.unlinkSync(path.join(backupDir, oldest));
      }
    }
  } catch {
    // Best-effort pruning
  }
}

function pruneOldBackups(): void {
  // Unscoped legacy backups must never evict a user's private backups.
  pruneOldBackupsForOwner(null);
}

export function createBackupPoint(label = 'manual'): StorageBackupInfo {
  ensureBackupDir();
  const db = readDb();
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `BKP_${stamp}_${safeLabel}`;
  const filename = `${backupId}.json`;
  const targetPath = path.join(backupDir, filename);
  const tmpPath = `${targetPath}.tmp`;

  const payload = {
    backup_id: backupId,
    label: safeLabel,
    created_at: new Date().toISOString(),
    owner_uid: null as string | null,
    database: db,
  };
  const serialized = JSON.stringify(payload, null, 2);
  fs.writeFileSync(tmpPath, serialized, 'utf-8');
  fs.renameSync(tmpPath, targetPath);

  pruneOldBackups();

  return {
    backup_id: backupId,
    filename,
    label: safeLabel,
    created_at: payload.created_at,
    size_bytes: Buffer.byteLength(serialized, 'utf-8'),
    projects_count: db.projects.length,
    owner_uid: null,
  };
}

export function createBackupPointForUser(ownerUid: string, label = 'manual'): StorageBackupInfo {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) {
    throw new Error('Authenticated owner UID is required to create a user backup point.');
  }
  ensureBackupDir();
  const userState = listProjectsForUser(cleanUid);
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const backupId = `BKP_${stamp}_${suffix}_${safeLabel}`;
  const filename = `${backupId}.json`;
  const targetPath = path.join(backupDir, filename);
  const tmpPath = `${targetPath}.tmp`;

  const userDatabase: StudioDatabase = {
    active_project_id: userState.active_project_id,
    active_project_by_user: {
      [cleanUid]: userState.active_project_id,
    },
    projects: userState.projects.map((p) => normalizeProject({ ...p, owner_uid: cleanUid })),
  };

  const payload = {
    backup_id: backupId,
    label: safeLabel,
    created_at: new Date().toISOString(),
    scope: 'user',
    owner_uid: cleanUid,
    database: userDatabase,
  };
  const serialized = JSON.stringify(payload, null, 2);
  fs.writeFileSync(tmpPath, serialized, 'utf-8');
  fs.renameSync(tmpPath, targetPath);

  pruneOldBackupsForOwner(cleanUid);

  return {
    backup_id: backupId,
    filename,
    label: safeLabel,
    created_at: payload.created_at,
    size_bytes: Buffer.byteLength(serialized, 'utf-8'),
    projects_count: userDatabase.projects.length,
    owner_uid: cleanUid,
  };
}

export function listBackupPoints(): StorageBackupInfo[] {
  ensureBackupDir();
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();

  const items: StorageBackupInfo[] = [];
  for (const file of files) {
    const fullPath = path.join(backupDir, file);
    try {
      const stat = fs.statSync(fullPath);
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
        backup_id?: string;
        label?: string;
        created_at?: string;
        owner_uid?: string | null;
        database?: StudioDatabase;
      };
      items.push({
        backup_id: raw.backup_id || file.replace(/\.json$/, ''),
        filename: file,
        label: raw.label || 'backup',
        created_at: raw.created_at || stat.mtime.toISOString(),
        size_bytes: stat.size,
        projects_count: raw.database?.projects?.length ?? 0,
        owner_uid: typeof raw.owner_uid === 'string' && raw.owner_uid.trim() ? raw.owner_uid.trim() : null,
      });
    } catch {
      // Skip malformed backup files
    }
  }
  return items;
}

export function listBackupPointsForUser(ownerUid: string): StorageBackupInfo[] {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) return [];
  return listBackupPoints().filter((item) => item.owner_uid === cleanUid);
}

export function restoreBackupPoint(backupId: string): {
  restored: boolean;
  active_project_id: string;
  projects_count: number;
} {
  ensureBackupDir();
  const safeId = backupId.replace(/[^a-zA-Z0-9_-]/g, '');
  const targetPath = path.join(backupDir, `${safeId}.json`);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Backup point "${backupId}" not found.`);
  }
  const raw = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as {
    database?: StudioDatabase;
  };
  if (!raw.database || !Array.isArray(raw.database.projects) || raw.database.projects.length === 0) {
    throw new Error(`Backup point "${backupId}" contains invalid project database.`);
  }
  createBackupPoint('pre_restore');
  const normalizedDb: StudioDatabase = {
    active_project_id: raw.database.active_project_id,
    active_project_by_user: raw.database.active_project_by_user ?? {},
    legacy_owner_uid: raw.database.legacy_owner_uid ?? null,
    legacy_claimed_at: raw.database.legacy_claimed_at ?? null,
    projects: raw.database.projects.map((p) => normalizeProject(p)),
  };
  writeDb(normalizedDb);
  return {
    restored: true,
    active_project_id: normalizedDb.active_project_id,
    projects_count: normalizedDb.projects.length,
  };
}

export function restoreBackupPointForUser(
  ownerUid: string,
  backupId: string
): {
  restored: boolean;
  active_project_id: string;
  projects_count: number;
} {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) {
    throw new Error('Authenticated owner UID is required to restore a backup point.');
  }
  ensureBackupDir();
  const safeId = backupId.replace(/[^a-zA-Z0-9_-]/g, '');
  const targetPath = path.join(backupDir, `${safeId}.json`);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Backup point "${backupId}" not found.`);
  }
  const raw = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as {
    owner_uid?: string | null;
    database?: StudioDatabase;
  };
  const backupOwner =
    typeof raw.owner_uid === 'string' && raw.owner_uid.trim() ? raw.owner_uid.trim() : null;
  if (backupOwner !== cleanUid) {
    throw new Error('FORBIDDEN: Backup point does not belong to the authenticated account.');
  }
  if (!raw.database || !Array.isArray(raw.database.projects) || raw.database.projects.length === 0) {
    throw new Error(`Backup point "${backupId}" contains invalid project database.`);
  }
  for (const proj of raw.database.projects) {
    if (proj.owner_uid && proj.owner_uid !== cleanUid) {
      throw new Error('FORBIDDEN: Backup archive contains foreign owner records.');
    }
  }

  createBackupPointForUser(cleanUid, 'pre_restore');

  const currentDb = readDb();
  const otherUsersProjects = currentDb.projects.filter((p) => !canAccessProject(p, cleanUid));
  const otherProjectIds = new Set(otherUsersProjects.map((p) => p.project.project_id));
  const restoredOwnedProjects = raw.database.projects.map((p) =>
    normalizeProject({ ...p, owner_uid: cleanUid })
  );
  if (restoredOwnedProjects.some((p) => otherProjectIds.has(p.project.project_id))) {
    throw new Error('Backup restore aborted: project ID collision with another owner.');
  }

  const candidateActive =
    raw.database.active_project_by_user?.[cleanUid] || raw.database.active_project_id;
  const resolvedActive = restoredOwnedProjects.some(
    (p) => p.project.project_id === candidateActive
  )
    ? candidateActive
    : restoredOwnedProjects[0].project.project_id;

  const nextDb: StudioDatabase = {
    ...currentDb,
    active_project_by_user: {
      ...(currentDb.active_project_by_user ?? {}),
      [cleanUid]: resolvedActive,
    },
    projects: [...otherUsersProjects, ...restoredOwnedProjects],
  };
  writeDb(nextDb);

  return {
    restored: true,
    active_project_id: resolvedActive,
    projects_count: restoredOwnedProjects.length,
  };
}

export function getLocalStorageStats(): {
  data_dir: string;
  db_bytes: number;
  backups_count: number;
  backups_bytes: number;
  projects_count: number;
} {
  ensureBackupDir();
  const dbBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
  const backups = listBackupPoints();
  const backupsBytes = backups.reduce((sum, b) => sum + b.size_bytes, 0);
  const db = readDb();
  return {
    data_dir: dataDir,
    db_bytes: dbBytes,
    backups_count: backups.length,
    backups_bytes: backupsBytes,
    projects_count: db.projects.length,
  };
}

export function getLocalStorageStatsForUser(ownerUid: string): {
  data_dir: string;
  db_bytes: number;
  backups_count: number;
  backups_bytes: number;
  projects_count: number;
} {
  const cleanUid = ownerUid.trim();
  ensureBackupDir();
  const dbBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
  const backups = listBackupPointsForUser(cleanUid);
  const backupsBytes = backups.reduce((sum, b) => sum + b.size_bytes, 0);
  const db = readDb();
  const ownedCount = db.projects.filter((p) => canAccessProject(p, cleanUid)).length;
  return {
    data_dir: dataDir,
    db_bytes: dbBytes,
    backups_count: backups.length,
    backups_bytes: backupsBytes,
    projects_count: ownedCount,
  };
}
