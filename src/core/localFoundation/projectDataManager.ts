import { normalizeProject, nowIso } from '../studioEngine';
import {
  buildApprovedNovelSnapshotFromProject,
  computeLegacyNovelChaptersDigest,
  computeNovelChaptersDigest,
  getProcessExecutionState,
  normalizeTwoStageProcessRecord,
} from '../twoStageProcess';
import type {
  ApprovedNovelSnapshot,
  LocalProjectRepository,
  NovelProject,
  ProjectDomainSlices,
  ProjectIntegrityReport,
  RollbackPoint,
} from './types';

function deepFreezeValue<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  const propNames = Object.getOwnPropertyNames(obj) as Array<keyof T>;
  for (const name of propNames) {
    const value = obj[name];
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      deepFreezeValue(value);
    }
  }
  return Object.freeze(obj);
}

export class InMemoryProjectRepository implements LocalProjectRepository {
  private readonly projects = new Map<string, NovelProject>();

  constructor(seedProjects: NovelProject[] = []) {
    for (const p of seedProjects) {
      const normalized = normalizeProject(structuredClone(p));
      this.projects.set(normalized.project.project_id, normalized);
    }
  }

  async getProject(projectId: string): Promise<NovelProject | null> {
    const found = this.projects.get(projectId);
    return found ? structuredClone(found) : null;
  }

  async saveProject(project: NovelProject): Promise<NovelProject> {
    const normalized = normalizeProject(structuredClone(project));
    this.projects.set(normalized.project.project_id, normalized);
    return structuredClone(normalized);
  }

  async listProjects(): Promise<NovelProject[]> {
    return Array.from(this.projects.values()).map((p) => structuredClone(p));
  }
}

export class ProjectDataManager {
  private readonly repository: LocalProjectRepository;
  private readonly rollbackPoints = new Map<string, RollbackPoint[]>();
  private readonly maxRollbacksPerProject = 10;

  constructor(repository?: LocalProjectRepository) {
    this.repository = repository ?? new InMemoryProjectRepository();
  }

  async getProject(projectId: string): Promise<NovelProject | null> {
    const loaded = await this.repository.getProject(projectId);
    return loaded ? normalizeProject(loaded) : null;
  }

  async listProjects(): Promise<NovelProject[]> {
    const list = await this.repository.listProjects();
    return list.map((p) => normalizeProject(p));
  }

  validateProjectIntegrity(project: NovelProject): ProjectIntegrityReport {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!project?.project?.project_id?.trim()) {
      errors.push('Project is missing project_id.');
    }
    if (!project?.project?.title?.trim()) {
      warnings.push('Project title is blank.');
    }
    if (!Array.isArray(project?.chapters)) {
      errors.push('Project chapters array is malformed.');
    }
    if (!Array.isArray(project?.scenes)) {
      errors.push('Project scenes array is malformed.');
    }
    if (!Array.isArray(project?.shots)) {
      errors.push('Project shots array is malformed.');
    }

    const p2Snap = project?.process_architecture?.process_02_source_snapshot;
    if (p2Snap) {
      const recomputed = computeNovelChaptersDigest(p2Snap.chapters);
      if (p2Snap.content_digest && p2Snap.content_digest !== recomputed) {
        errors.push(
          `Approved Novel Snapshot "${p2Snap.snapshot_id}" digest mismatch (expected ${p2Snap.content_digest}, got ${recomputed}).`
        );
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  async saveProject(project: NovelProject): Promise<NovelProject> {
    const normalized = normalizeProject(project);
    const integrity = this.validateProjectIntegrity(normalized);
    if (!integrity.valid) {
      throw new Error(`Project integrity check failed: ${integrity.errors.join(' ')}`);
    }
    normalized.project.updated_at = nowIso();
    return this.repository.saveProject(normalized);
  }

  extractDomainSlices(project: NovelProject): ProjectDomainSlices {
    const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
    return {
      projectId: project.project.project_id,
      title: project.project.title,
      storyBible: structuredClone(project.story_bible),
      characters: structuredClone(project.characters),
      world: structuredClone(project.world),
      chapters: structuredClone(project.chapters),
      scenes: structuredClone(project.scenes),
      shots: structuredClone(project.shots),
      cinematicIntelligence: project.cinematic_intelligence
        ? structuredClone(project.cinematic_intelligence)
        : null,
      process01Run: structuredClone(getProcessExecutionState(project, 'process_01')),
      process02Run: structuredClone(getProcessExecutionState(project, 'process_02')),
      approvedSnapshot: arch.process_02_source_snapshot
        ? deepFreezeValue(structuredClone(arch.process_02_source_snapshot))
        : null,
    };
  }

  /**
   * Produces a deeply frozen, digest-sealed ApprovedNovelSnapshot so Process 02 reads
   * an immutable snapshot that cannot drift from unapproved drafts.
   */
  sealApprovedNovelSnapshot(
    project: NovelProject,
    reviewNotes?: string
  ): Readonly<ApprovedNovelSnapshot> {
    const snapshot = buildApprovedNovelSnapshotFromProject(project, reviewNotes);
    return deepFreezeValue(structuredClone(snapshot));
  }

  verifySnapshotDigest(snapshot: ApprovedNovelSnapshot): boolean {
    if (!snapshot || !Array.isArray(snapshot.chapters)) return false;
    const expected = computeNovelChaptersDigest(snapshot.chapters);
    const legacy = computeLegacyNovelChaptersDigest(snapshot.chapters);
    return !snapshot.content_digest || snapshot.content_digest === expected || snapshot.content_digest === legacy;
  }

  createRollbackPoint(project: NovelProject, label = 'checkpoint'): RollbackPoint {
    const cloned = normalizeProject(structuredClone(project));
    const chaptersForDigest = cloned.chapters.map((ch) => ({
      chapter_id: ch.chapter_id,
      title: ch.title,
      compiled_text: ch.parts.map((p) => p.novel_text.trim()).join('\n\n'),
    }));
    const point: RollbackPoint = {
      rollbackId: `RBP_${cloned.project.project_id}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      projectId: cloned.project.project_id,
      label,
      createdAt: nowIso(),
      novelDigest: computeNovelChaptersDigest(chaptersForDigest),
      chaptersCount: cloned.chapters.length,
      scenesCount: cloned.scenes.length,
      shotsCount: cloned.shots.length,
      snapshot: cloned,
    };

    const existing = this.rollbackPoints.get(cloned.project.project_id) ?? [];
    existing.unshift(point);
    if (existing.length > this.maxRollbacksPerProject) {
      existing.length = this.maxRollbacksPerProject;
    }
    this.rollbackPoints.set(cloned.project.project_id, existing);
    return {
      ...point,
      snapshot: structuredClone(point.snapshot),
    };
  }

  listRollbackPoints(projectId: string): RollbackPoint[] {
    const existing = this.rollbackPoints.get(projectId) ?? [];
    return existing.map((r) => ({
      ...r,
      snapshot: structuredClone(r.snapshot),
    }));
  }

  async restoreRollbackPoint(projectId: string, rollbackId: string): Promise<NovelProject> {
    const existing = this.rollbackPoints.get(projectId) ?? [];
    const target = existing.find((r) => r.rollbackId === rollbackId);
    if (!target) {
      throw new Error(`Rollback point "${rollbackId}" not found for project "${projectId}".`);
    }
    const restored = normalizeProject(structuredClone(target.snapshot));
    restored.project.updated_at = nowIso();
    return this.saveProject(restored);
  }
}
