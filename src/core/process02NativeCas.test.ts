import assert from 'node:assert/strict';
import test from 'node:test';
import type { NovelProject } from './types';
import type { StorageRepository } from './storage/StorageRepository';
import { captureProcess02CasBaseline, Process02SaveConflictError, saveProcess02ProjectWithCas, type Process02ApprovalValidator } from './process02NativeCas';
import { SessionEpochGuard } from './sessionEpochGuard';

type Fixture = NovelProject & { testApproval: { approved: boolean; version_id: string; content_digest: string }; generatedOutput?: string };
function makeProject(overrides: Record<string, any> = {}): Fixture {
  return {
    owner_uid: 'owner-A',
    project: { project_id: 'project-1', updated_at: 'v1', title: 'Approved project' },
    testApproval: { approved: true, version_id: 'approval-v1', content_digest: 'digest-v1' },
    chapters: [], scenes: [], shots: [],
    ...overrides,
  } as unknown as Fixture;
}
const validate: Process02ApprovalValidator = (value) => {
  const approval = (value as Fixture).testApproval;
  return approval?.approved
    ? { valid: true, snapshot: { version_id: approval.version_id, content_digest: approval.content_digest } }
    : { valid: false, reason: 'approval rejected or stale' };
};
function makeRepository(initial: Fixture) {
  let latest = structuredClone(initial);
  let version = 2;
  const calls: Array<{ expectedUpdatedAt?: string }> = [];
  const repo = {
    getProject: async (ownerUid: string, projectId: string) =>
      ownerUid === latest.owner_uid && projectId === latest.project.project_id ? structuredClone(latest) : null,
    saveProjectAtomic: async (ownerUid: string, candidate: NovelProject, options?: { expectedUpdatedAt?: string }) => {
      calls.push({ expectedUpdatedAt: options?.expectedUpdatedAt });
      if (ownerUid !== latest.owner_uid) throw new Error('owner isolation');
      if (options?.expectedUpdatedAt !== latest.project.updated_at) {
        const conflict = new Error('Project was modified concurrently.') as Error & { code: string };
        conflict.code = 'VERSION_CONFLICT'; throw conflict;
      }
      latest = { ...(structuredClone(candidate) as Fixture), project: { ...candidate.project, updated_at: `v${version++}` } };
      return structuredClone(latest);
    },
  };
  return {
    repo: repo as unknown as Pick<StorageRepository, 'getProject' | 'saveProjectAtomic'>,
    calls,
    getLatest: () => structuredClone(latest),
    setLatest: (value: Fixture) => { latest = structuredClone(value); },
  };
}
const baselineFor = (value: Fixture) => captureProcess02CasBaseline('owner-A', value, validate);

test('captured approval identity is immutable after baseline creation', async () => {
  const baseline = await baselineFor(makeProject());
  assert.equal(Object.isFrozen(baseline.approval), true);
  assert.equal(Reflect.set(baseline.approval, 'content_digest', 'attacker-digest'), false);
  assert.equal(baseline.approval.content_digest, 'digest-v1');

  const state = makeRepository(makeProject());
  const candidate = makeProject({
    testApproval: { approved: true, version_id: 'approval-v1', content_digest: 'attacker-digest' },
  });
  await assert.rejects(
    () => saveProcess02ProjectWithCas(state.repo, baseline, candidate, validate),
    Process02SaveConflictError
  );
  assert.equal(state.calls.length, 0);
});

test('1 valid progress save uses expectedUpdatedAt CAS', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  const saved = await saveProcess02ProjectWithCas(state.repo, baseline, makeProject({ generatedOutput: 'stage-1' }), validate);
  assert.equal(state.calls[0].expectedUpdatedAt, 'v1');
  assert.equal((saved as Fixture).generatedOutput, 'stage-1');
  assert.equal(baseline.expectedUpdatedAt, 'v2');
});
test('2 progress save rejects after concurrent content update', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  state.setLatest(makeProject({ project: { project_id: 'project-1', updated_at: 'external-v2', title: 'Newer content' } }));
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject(), validate), Process02SaveConflictError);
  assert.equal(state.getLatest().project.title, 'Newer content'); assert.equal(state.calls.length, 0);
});
test('3 progress save rejects after approval change or rejection', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  state.setLatest(makeProject({ testApproval: { approved: false, version_id: 'approval-v1', content_digest: 'digest-v1' } }));
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject(), validate), Process02SaveConflictError);
  assert.equal(state.calls.length, 0);
});
test('4 final save rejects after concurrent content update', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  state.setLatest(makeProject({ project: { project_id: 'project-1', updated_at: 'external-v2', title: 'External winner' } }));
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject({ generatedOutput: 'final' }), validate), Process02SaveConflictError);
  assert.equal(state.getLatest().project.title, 'External winner');
});
test('5 final save rejects after approval becomes stale', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  const stale = makeProject({ testApproval: { approved: true, version_id: 'approval-v2', content_digest: 'digest-v2' }, generatedOutput: 'stale-final' });
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, stale, validate), Process02SaveConflictError);
  assert.equal(state.calls.length, 0);
});
test('6 version mismatch never triggers an unconditional fallback save', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  state.setLatest(makeProject({ project: { project_id: 'project-1', updated_at: 'external-v2', title: 'External winner' } }));
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject(), validate), Process02SaveConflictError);
  assert.equal(state.calls.length, 0); assert.equal(state.getLatest().project.title, 'External winner');
});
test('7 VERSION_CONFLICT preserves latest project and never retries unconditionally', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  let calls = 0;
  state.repo.saveProjectAtomic = async () => {
    calls += 1;
    const conflict = new Error('VERSION_CONFLICT') as Error & { code: string };
    conflict.code = 'VERSION_CONFLICT'; throw conflict;
  };
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject(), validate), Process02SaveConflictError);
  assert.equal(calls, 1);
  assert.equal(state.getLatest().project.title, 'Approved project');
});
test('8 cancellation/sessionEpoch invalidation before CAS prevents stale commit', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  let checks = 0;
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject(), validate, () => ++checks < 3), { name: 'AbortError' });
  assert.equal(state.calls.length, 0);
});
test('9 owner isolation rejects a foreign owner candidate', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  await assert.rejects(() => saveProcess02ProjectWithCas(state.repo, baseline, makeProject({ owner_uid: 'owner-B' }), validate), Process02SaveConflictError);
  assert.equal(state.calls.length, 0); assert.equal(state.getLatest().owner_uid, 'owner-A');
});
test('10 successful save retains generated outputs and latest approved state', async () => {
  const state = makeRepository(makeProject()), baseline = await baselineFor(state.getLatest());
  const output = makeProject({ generatedOutput: 'all scenes and shots', scenes: [{ scene_id: 'scene-1' }], shots: [{ shot_id: 'shot-1' }] });
  const saved = await saveProcess02ProjectWithCas(state.repo, baseline, output, validate);
  assert.equal((saved as Fixture).generatedOutput, 'all scenes and shots');
  assert.equal(saved.scenes.length, 1); assert.equal(saved.shots.length, 1);
  assert.equal((saved as Fixture).testApproval.version_id, 'approval-v1');
  assert.equal(state.getLatest().project.updated_at, 'v2');
});

test('ACT-02 same-session supersede fences an older Process 02 CAS action before commit', async () => {
  const state = makeRepository(makeProject());
  const baseline = await baselineFor(state.getLatest());
  const guard = new SessionEpochGuard();
  const firstAction = guard.begin();
  guard.begin();
  await assert.rejects(
    () => saveProcess02ProjectWithCas(
      state.repo,
      baseline,
      makeProject({ generatedOutput: 'stale-action-output' }),
      validate,
      () => guard.isCurrent(firstAction)
    ),
    { name: 'AbortError' }
  );
  assert.equal(state.calls.length, 0);
  assert.equal(state.getLatest().generatedOutput, undefined);
});

test('ACT-03 the latest same-session action is allowed to persist its result', async () => {
  const state = makeRepository(makeProject());
  const baseline = await baselineFor(state.getLatest());
  const guard = new SessionEpochGuard();
  guard.begin();
  const latestAction = guard.begin();
  const saved = await saveProcess02ProjectWithCas(
    state.repo,
    baseline,
    makeProject({ generatedOutput: 'latest-action-output' }),
    validate,
    () => guard.isCurrent(latestAction)
  );
  assert.equal((saved as Fixture).generatedOutput, 'latest-action-output');
  assert.equal(state.calls.length, 1);
});

test('ACT-04 logout/session invalidation fences a pending same-session action before persistence', async () => {
  const state = makeRepository(makeProject());
  const baseline = await baselineFor(state.getLatest());
  const guard = new SessionEpochGuard();
  const pendingAction = guard.begin();
  guard.invalidate();
  await assert.rejects(
    () => saveProcess02ProjectWithCas(
      state.repo,
      baseline,
      makeProject({ generatedOutput: 'post-logout-stale-output' }),
      validate,
      () => guard.isCurrent(pendingAction)
    ),
    { name: 'AbortError' }
  );
  assert.equal(state.calls.length, 0);
  assert.equal(state.getLatest().generatedOutput, undefined);
});
