import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject } from '../studioEngine';
import {
  nativeApplySingleChapterAction,
  nativeRejectBlueprint,
  nativeSaveProjectPatch,
} from './nativeStudioService';
import type { StorageRepository } from './StorageRepository';

function conflictRepository(project: ReturnType<typeof createEmptyProject>) {
  const saves: Array<{ expectedUpdatedAt?: string; projectId: string }> = [];
  const repository = {
    async getProject() {
      return structuredClone(project);
    },
    async saveProjectAtomic(
      _ownerUid: string,
      candidate: ReturnType<typeof createEmptyProject>,
      options?: { expectedUpdatedAt?: string }
    ) {
      saves.push({
        expectedUpdatedAt: options?.expectedUpdatedAt,
        projectId: candidate.project.project_id,
      });
      throw Object.assign(
        new Error('Project was modified concurrently. Reload before saving.'),
        { code: 'VERSION_CONFLICT' }
      );
    },
  } as unknown as StorageRepository;
  return { repository, saves };
}

test('Blueprint mutation uses the loaded project version as an optimistic concurrency guard', async () => {
  const project = createEmptyProject('PROJECT_BP_CAS', 'Blueprint CAS');
  project.owner_uid = 'uid_bp_cas';
  project.project.updated_at = '2026-12-12T10:00:00.000Z';
  const { repository, saves } = conflictRepository(project);

  await assert.rejects(
    () => nativeRejectBlueprint('uid_bp_cas', project.project.project_id, repository, 'Reject draft'),
    /modified concurrently/i
  );
  assert.deepEqual(saves, [{
    expectedUpdatedAt: project.project.updated_at,
    projectId: project.project.project_id,
  }]);
});

test('chapter action persistence uses the loaded project version and preserves conflict failures', async () => {
  const project = createEmptyProject('PROJECT_CHAPTER_CAS', 'Chapter CAS');
  project.owner_uid = 'uid_chapter_cas';
  project.project.updated_at = '2026-12-12T11:00:00.000Z';
  project.chapters.push({
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'Chapter 1',
    objective: 'Test optimistic concurrency',
    status: 'in_progress',
    approval_status: 'not_required',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    versions: [],
  } as unknown as (typeof project.chapters)[number]);
  const { repository, saves } = conflictRepository(project);

  await assert.rejects(
    () => nativeApplySingleChapterAction(
      'uid_chapter_cas',
      project.project.project_id,
      'CH_001',
      { action: 'REJECT', reason: 'CAS regression test' },
      repository
    ),
    /modified concurrently/i
  );
  assert.deepEqual(saves, [{
    expectedUpdatedAt: project.project.updated_at,
    projectId: project.project.project_id,
  }]);
});


test('nativeSaveProjectPatch forwards the optional expectedUpdatedAt CAS token', async () => {
  const project = createEmptyProject('PROJECT_PATCH_CAS', 'Patch CAS');
  project.owner_uid = 'uid_patch_cas';
  project.project.updated_at = '2026-12-12T12:00:00.000Z';
  const saves: Array<{ expectedUpdatedAt?: string; candidate: ReturnType<typeof createEmptyProject> }> = [];
  const repository = {
    async getProject() {
      return structuredClone(project);
    },
    async getAnimationReferenceLibrary() {
      return null;
    },
    async saveProjectAtomic(
      _ownerUid: string,
      candidate: ReturnType<typeof createEmptyProject>,
      options?: { expectedUpdatedAt?: string }
    ) {
      saves.push({ expectedUpdatedAt: options?.expectedUpdatedAt, candidate });
      return candidate;
    },
  } as unknown as StorageRepository;

  await nativeSaveProjectPatch(
    'uid_patch_cas',
    project.project.project_id,
    { project: { ...project.project, title: 'CAS guarded update' } },
    repository,
    project.project.updated_at
  );

  assert.equal(saves.length, 1);
  assert.equal(saves[0].expectedUpdatedAt, project.project.updated_at);
  assert.equal(saves[0].candidate.project.title, 'CAS guarded update');
});

test('nativeSaveProjectPatch preserves four-argument callers without a CAS token', async () => {
  const project = createEmptyProject('PROJECT_PATCH_LEGACY', 'Legacy Patch');
  project.owner_uid = 'uid_patch_legacy';
  const saves: Array<{ expectedUpdatedAt?: string }> = [];
  const repository = {
    async getProject() {
      return structuredClone(project);
    },
    async getAnimationReferenceLibrary() {
      return null;
    },
    async saveProjectAtomic(
      _ownerUid: string,
      _candidate: ReturnType<typeof createEmptyProject>,
      options?: { expectedUpdatedAt?: string }
    ) {
      saves.push({ expectedUpdatedAt: options?.expectedUpdatedAt });
      return project;
    },
  } as unknown as StorageRepository;

  await nativeSaveProjectPatch(
    'uid_patch_legacy',
    project.project.project_id,
    { project: { ...project.project, title: 'Legacy compatible update' } },
    repository
  );

  assert.equal(saves.length, 1);
  assert.equal(saves[0].expectedUpdatedAt, undefined);
});
