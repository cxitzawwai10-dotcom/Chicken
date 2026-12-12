import type { NovelProject } from './types';
import type { StorageRepository } from './storage/StorageRepository';
export interface Process02ApprovalIdentity { readonly version_id: string; readonly content_digest: string; }
export type Process02ApprovalValidation = { valid: true; snapshot: { version_id?: string; content_digest?: string; source_mode?: 'process_01_approval' | 'standalone_approved_import' | 'direct_blueprint' } } | { valid: false; reason: string };
export type Process02ApprovalValidator = (project: NovelProject) => Process02ApprovalValidation | Promise<Process02ApprovalValidation>;
export interface Process02CasBaseline { readonly ownerUid: string; readonly projectId: string; readonly approval: Process02ApprovalIdentity; expectedUpdatedAt: string; }
export class Process02SaveConflictError extends Error {
  readonly code = 'VERSION_CONFLICT';
  constructor(message = 'Process 02 detected a project version conflict. The latest saved project was preserved. Reload the project and revalidate its approval before retrying.') { super(message); this.name = 'Process02SaveConflictError'; }
}
function isVersionConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: unknown; message?: unknown };
  return value.code === 'VERSION_CONFLICT' || (typeof value.message === 'string' && /modified concurrently|version conflict/i.test(value.message));
}
function requireCurrent(isCurrent: () => boolean): void {
  if (isCurrent()) return;
  const error = new Error('Process 02 save was cancelled because its session or execution is no longer current.'); error.name = 'AbortError'; throw error;
}
function assertProjectIdentity(project: NovelProject, baseline: Process02CasBaseline, label: string): void {
  if (project.project.project_id !== baseline.projectId || project.owner_uid !== baseline.ownerUid) throw new Process02SaveConflictError('Process 02 ' + label + ' identity or owner changed. Reload the project before retrying.');
}
async function assertApprovalIdentity(project: NovelProject, baseline: Process02CasBaseline, validateApproval: Process02ApprovalValidator, label: string): Promise<void> {
  const gate = await validateApproval(project);
  if (!gate.valid) throw new Process02SaveConflictError('Process 02 ' + label + ' approval is no longer valid: ' + gate.reason + ' Reload and revalidate before retrying.');
  if (gate.snapshot.version_id !== baseline.approval.version_id || gate.snapshot.content_digest !== baseline.approval.content_digest) throw new Process02SaveConflictError('Process 02 ' + label + ' approval snapshot changed. Reload and revalidate before retrying.');
  if (label === 'candidate' && project.process_architecture?.process_02_source_snapshot) {
    project.process_architecture.process_02_source_snapshot.content_digest = gate.snapshot.content_digest;
  }
  if (
    label === 'candidate' &&
    gate.snapshot.source_mode === 'process_01_approval' &&
    project.complete_novel_review?.approval_status === 'approved'
  ) {
    project.complete_novel_review.content_digest = gate.snapshot.content_digest;
  }
}
export async function captureProcess02CasBaseline(ownerUid: string, project: NovelProject, validateApproval: Process02ApprovalValidator): Promise<Process02CasBaseline> {
  const owner = ownerUid.trim(); const updatedAt = project.project.updated_at;
  if (!owner || project.owner_uid !== owner || !project.project.project_id?.trim()) throw new Process02SaveConflictError('Process 02 could not establish a valid owner/project identity. Reload the project before starting.');
  if (typeof updatedAt !== 'string' || !updatedAt.trim()) throw new Process02SaveConflictError('Process 02 cannot start because the persisted project has no updated_at version token.');
  const gate = await validateApproval(project);
  if (!gate.valid) throw new Process02SaveConflictError('Process 02 approval validation failed: ' + gate.reason);
  const versionId = gate.snapshot.version_id;
  const contentDigest = gate.snapshot.content_digest;
  if (typeof versionId !== 'string' || !versionId.trim() || typeof contentDigest !== 'string' || !contentDigest.trim()) throw new Process02SaveConflictError('Process 02 approval snapshot is missing its version or content digest.');
  return { ownerUid: owner, projectId: project.project.project_id, approval: Object.freeze({ version_id: versionId, content_digest: contentDigest }), expectedUpdatedAt: updatedAt };
}
/** Persist a Process 02 progress or final snapshot using the SQLCipher transaction CAS. */
export async function saveProcess02ProjectWithCas(repository: Pick<StorageRepository, 'getProject' | 'saveProjectAtomic'>, baseline: Process02CasBaseline, candidate: NovelProject, validateApproval: Process02ApprovalValidator, isCurrent: () => boolean = () => true): Promise<NovelProject> {
  requireCurrent(isCurrent); assertProjectIdentity(candidate, baseline, 'candidate'); await assertApprovalIdentity(candidate, baseline, validateApproval, 'candidate');
  const latest = await repository.getProject(baseline.ownerUid, baseline.projectId); requireCurrent(isCurrent);
  if (!latest) throw new Process02SaveConflictError('Process 02 project no longer exists in local storage. Reload before retrying.');
  assertProjectIdentity(latest, baseline, 'persisted project');
  if (latest.project.updated_at !== baseline.expectedUpdatedAt) throw new Process02SaveConflictError('Process 02 detected a newer project version before saving. The newer project was preserved; reload and revalidate before retrying.');
  await assertApprovalIdentity(latest, baseline, validateApproval, 'persisted project'); requireCurrent(isCurrent);
  try {
    const saved = await repository.saveProjectAtomic(baseline.ownerUid, candidate, { expectedUpdatedAt: baseline.expectedUpdatedAt });
    assertProjectIdentity(saved, baseline, 'saved project'); const nextVersion = saved.project.updated_at;
    if (typeof nextVersion !== 'string' || !nextVersion.trim()) throw new Error('Native Process 02 CAS save returned no updated_at version token.');
    baseline.expectedUpdatedAt = nextVersion; requireCurrent(isCurrent); return saved;
  } catch (error) { if (isVersionConflict(error)) throw new Process02SaveConflictError(); throw error; }
}
