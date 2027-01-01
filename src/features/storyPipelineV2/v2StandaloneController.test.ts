import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { NovelProject } from '../../core/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import type { Stage1Hook } from '../../core/stage1IdeaEngine';
import { V2StandaloneController, createV2StudioRunMutex, getNextChapterToRun, getV2StandaloneResumeState } from './v2StandaloneController';
import { normalizeOptionalHint } from './v2StandaloneRunner';
import type { V2StandaloneRunnerDependencies } from './v2StandaloneRunner';
import {
  discardV2StandaloneDraft, finishV2StandaloneDraftAfterRun, getV2StandaloneDraftKey,
  getV2StandaloneDraftWatermark, sameV2StandaloneDraftWatermark,
  readV2StandaloneDraft, writeV2StandaloneDraft, createV2StandaloneDraftDebouncer,
  type V2StandaloneDraftFields, type V2StandaloneDraftScope, type V2StandaloneDraftStorage,
  type V2StandaloneDraftWatermark,
} from './v2StandaloneDraft';

const makeProject = (chapters: Array<{ chapter_number: number; status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'; stale?: boolean }> = [], approved = true) => ({
  project: { project_id: 'project-A' },
  v2Pipeline: {
    mode: 'standalone', targetChapters: 3, stage2ApprovedHash: approved ? 'hash' : undefined,
    chapters: chapters.map((chapter) => ({ ...chapter, shots: [] })),
  },
}) as unknown as NovelProject;

const makeController = (
  getActiveProjectId: () => string | null,
  operations: ConstructorParameters<typeof V2StandaloneController>[0]['operations'],
  onProjectUpdated = (_project: NovelProject) => undefined,
  runnerDependencies?: V2StandaloneRunnerDependencies,
  onRunningChange?: (running: boolean) => boolean | void,
) => {
  const repo = { getProject: async () => makeProject() } as unknown as StorageRepository;
  const byok = {} as StudioByokContext;
  return new V2StandaloneController({ ownerUid: 'owner', projectId: 'project-A', repo, byok, getActiveProjectId, onProjectUpdated, operations, runnerDependencies, onRunningChange });
};

describe('V2StandaloneController', () => {

  it('runs Call A under the controller lock and emits only the ephemeral { used } budget', async () => {
    const mutex = createV2StudioRunMutex();
    const byok = { s1S5CallBudget: { used: 4 } } as StudioByokContext;
    const selectedHooks: Stage1Hook[] = [{
      id: 'H1', title: 'Hook 1', genre: 'Mystery', location: 'Market',
      protagonist_name: 'Aye Thiri', hook: 'Aye Thiri finds a hidden signal.',
    }];
    const lockEvents: boolean[] = [];
    let capturedInput: unknown;
    let capturedSignal: AbortSignal | undefined;
    let projectUpdates = 0;
    const controller = new V2StandaloneController({
      ownerUid: 'owner',
      projectId: 'project-A',
      repo: { getProject: async () => makeProject() } as unknown as StorageRepository,
      byok,
      getByok: () => byok,
      getActiveProjectId: () => 'project-A',
      onProjectUpdated: () => { projectUpdates += 1; },
      onRunningChange: (running) => {
        lockEvents.push(running);
        if (running) return mutex.tryAcquire();
        mutex.release();
        return true;
      },
      operations: {
        runStage1Hooks: async (options, input) => {
          capturedSignal = options.signal;
          capturedInput = input;
          byok.s1S5CallBudget = { used: 5 };
          return selectedHooks;
        },
      },
    });
    const input = { targetChapters: 5, userHint: 'A quiet mystery' };
    const result = await controller.runStage1Hooks(input);
    assert.deepEqual(capturedInput, input);
    assert.ok(capturedSignal instanceof AbortSignal);
    assert.equal(capturedSignal.aborted, false);
    assert.deepEqual(result, selectedHooks);
    assert.deepEqual(controller.getState().callBudget, { used: 5 });
    assert.equal(projectUpdates, 0, 'Call A must not invoke the project update callback');
    assert.deepEqual(lockEvents, [true, false]);
    assert.equal(mutex.isLocked(), false);
  });

  it('passes Call B targetChapters and selected hook unchanged through the controller', async () => {
    const selectedHook: Stage1Hook = {
      id: 'H1', title: 'The Quiet Bell', genre: 'Mystery', location: 'Old Market',
      protagonist_name: 'Aye Thiri', hook: 'Aye Thiri discovers a warning bell.',
    };
    let capturedInput: unknown;
    const controller = makeController(() => 'project-A', {
      runStage1FromHook: async (_options, input) => {
        capturedInput = input;
        return makeProject();
      },
    });
    await controller.runStage1FromHook({ selectedHook, targetChapters: 5 });
    assert.deepEqual(capturedInput, { selectedHook, targetChapters: 5 });
  });

  it('propagates Call A validation errors and aborts while releasing the busy lock', async () => {
    const failureMutex = createV2StudioRunMutex();
    const failed = makeController(
      () => 'project-A',
      { runStage1Hooks: async () => { throw new Error('Stage 1 Call A must return exactly five hook objects.'); } },
      undefined,
      undefined,
      (running) => {
        if (running) return failureMutex.tryAcquire();
        failureMutex.release();
        return true;
      },
    );
    await assert.rejects(
      failed.runStage1Hooks({ targetChapters: 5 }),
      /exactly five hook objects/,
    );
    assert.equal(failed.getState().running, false);
    assert.equal(failureMutex.isLocked(), false);

    const abortMutex = createV2StudioRunMutex();
    let capturedSignal: AbortSignal | undefined;
    const aborted = makeController(
      () => 'project-A',
      {
        runStage1Hooks: async (options) => new Promise<Stage1Hook[]>((_resolve, reject) => {
          const signal = options.signal;
          assert.ok(signal);
          capturedSignal = signal;
          signal.addEventListener('abort', () => {
            const error = new Error('V2 standalone generation cancelled.');
            error.name = 'AbortError';
            reject(error);
          });
        }),
      },
      undefined,
      undefined,
      (running) => {
        if (running) return abortMutex.tryAcquire();
        abortMutex.release();
        return true;
      },
    );
    const pending = aborted.runStage1Hooks({ targetChapters: 5 });
    assert.equal(abortMutex.isLocked(), true);
    aborted.cancel();
    assert.equal(capturedSignal?.aborted, true);
    assert.equal(abortMutex.isLocked(), false);
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(aborted.getState().running, false);
  });

  it('routes manual and AI S1 inputs through the standalone Stage 1 runner', async () => {
    const calls: unknown[] = [];
    const controller = makeController(() => 'project-A', {
      runStage1: async (_options, input) => { calls.push(input); return makeProject(); },
    });
    const idea = { title: 'Title', genre_tone: 'Mystery', setting: 'Town', hook: 'Hook', premise: 'Premise', stakes: 'Stakes' };
    await controller.runStage1({ idea, targetChapters: 2 });
    await controller.runStage1({ userHint: 'A quiet mystery', targetChapters: 2 });
    assert.deepEqual(calls, [{ idea, targetChapters: 2 }, { userHint: 'A quiet mystery', targetChapters: 2 }]);
  });

  it('blocks Stage 2 progression without Gate 2 and advances Ch1 → Ch2 only after a completed non-stale Ch1', () => {
    assert.equal(getNextChapterToRun(makeProject([], false)), null);
    assert.equal(getNextChapterToRun(makeProject()), 1);
    assert.equal(getNextChapterToRun(makeProject([{ chapter_number: 1, status: 'running' }])), 1);
    assert.equal(getNextChapterToRun(makeProject([{ chapter_number: 1, status: 'completed' }])), 2);
    assert.equal(getNextChapterToRun(makeProject([{ chapter_number: 1, status: 'completed', stale: true }])), 1);
    assert.equal(getNextChapterToRun(makeProject([{ chapter_number: 1, status: 'completed' }, { chapter_number: 2, status: 'completed' }])), 3);
  });

  it('maps key rotation metadata to safe labels and allowlisted reasons', async () => {
    const controller = makeController(() => 'project-A', {
      runStage1: async (_options, _input, dependencies) => {
        dependencies?.onKeyRotation?.({ fromLabel: 'SECRET_KEY_ID', toLabel: 'RAW_API_KEY', reason: 'HTTP 429 rate limit for key', stage: 1, timestamp: '2026-12-27T00:00:00Z' });
        return makeProject();
      },
    });
    await controller.runStage1({ targetChapters: 1, userHint: 'test' });
    const state = controller.getState();
    assert.deepEqual(state.keyRotations[0] && { fromLabel: state.keyRotations[0].fromLabel, toLabel: state.keyRotations[0].toLabel, reason: state.keyRotations[0].reason }, {
      fromLabel: 'Rotation #1', toLabel: 'Rotation #1', reason: 'rate_limited',
    });
    assert.equal(JSON.stringify(state).includes('SECRET_KEY_ID'), false);
    assert.equal(JSON.stringify(state).includes('RAW_API_KEY'), false);
  });

  it('never invents Key 3 or Key 4 labels for a two-key rotation pool', async () => {
    const controller = makeController(() => 'project-A', {
      runStage1: async (_options, _input, dependencies) => {
        for (let index = 0; index < 4; index += 1) dependencies?.onKeyRotation?.({
          fromLabel: 'provider-slot-a', toLabel: 'provider-slot-b', reason: 'rate limit', timestamp: `t${index}`,
        });
        return makeProject();
      },
    });
    await controller.runStage1({ targetChapters: 1 });
    const labels = controller.getState().keyRotations.flatMap(({ fromLabel, toLabel }) => [fromLabel, toLabel]);
    assert.deepEqual(labels, ['Rotation #1', 'Rotation #1', 'Rotation #2', 'Rotation #2', 'Rotation #3', 'Rotation #3', 'Rotation #4', 'Rotation #4']);
    assert.equal(labels.some((label) => /^Key [34]$/.test(label)), false);
  });

  it('trims optional Stage 2 hints and maps empty strings to undefined', () => {
    assert.equal(normalizeOptionalHint('  Aye Myint  '), 'Aye Myint');
    assert.equal(normalizeOptionalHint('  '), undefined);
    assert.equal(normalizeOptionalHint(''), undefined);
    assert.equal(normalizeOptionalHint(undefined), undefined);
  });

  it('shared run mutex blocks overlapping generation starts', () => {
    const mutex = createV2StudioRunMutex();
    assert.equal(mutex.tryAcquire(), true);
    assert.equal(mutex.tryAcquire(), false);
    assert.equal(mutex.isLocked(), true);
    mutex.release();
    assert.equal(mutex.tryAcquire(), true);
  });

  it('does not cancel the active run when a second stage starts', async () => {
    let signal: AbortSignal | undefined;
    let resolveFirst: ((project: NovelProject) => void) | undefined;
    const mutex = createV2StudioRunMutex();
    const controller = makeController(
      () => 'project-A',
      {
        runStage1: async (options) => new Promise<NovelProject>((resolve) => {
          signal = options.signal;
          resolveFirst = resolve;
        }),
      },
      undefined,
      undefined,
      (running) => {
        if (running) return mutex.tryAcquire();
        mutex.release();
        return true;
      },
    );
    const first = controller.runStage1({ userHint: 'keep running' });
    const stateBeforeSecond = controller.getState();
    assert.equal(stateBeforeSecond.running, true);
    const errorBeforeSecond = stateBeforeSecond.error;
    const second = controller.runStage2({ targetChapters: 3, visualStyleId: 'realistic_film' });
    await assert.rejects(second, /Another V2 generation is already running\./);
    assert.equal(controller.getState().error, errorBeforeSecond);
    assert.equal(controller.getState().running, true);
    assert.equal(signal?.aborted, false);
    assert.equal(mutex.isLocked(), true);
    resolveFirst?.(makeProject());
    const firstResult = await first;
    assert.equal(firstResult?.project.project_id, 'project-A');
    assert.equal(controller.getState().running, false);
    assert.equal(controller.getState().error, errorBeforeSecond);
    assert.equal(mutex.isLocked(), false);
  });

  it('releases the shared run mutex when a stage throws', async () => {
    const mutex = createV2StudioRunMutex();
    const controller = makeController(
      () => 'project-A',
      { runStage1: async () => { throw new Error('planned stage failure'); } },
      undefined,
      undefined,
      (running) => {
        if (running) return mutex.tryAcquire();
        mutex.release();
        return true;
      },
    );
    await assert.rejects(controller.runStage1({ userHint: 'throw' }), /planned stage failure/);
    assert.equal(mutex.isLocked(), false);
    assert.equal(mutex.tryAcquire(), true);
    mutex.release();
  });

  it('aborts and prevents stale checkpoint writes after project switch A → B → A', async () => {
    let active = 'project-A';
    let writeAfterCancel: (() => Promise<void>) | undefined;
    let saveCalls = 0;
    let resolveRun: ((value: NovelProject) => void) | undefined;
    const controller = makeController(
      () => active,
      {
        runStage1: async (_options, _input, dependencies) => new Promise<NovelProject>((resolve) => {
          resolveRun = resolve;
          writeAfterCancel = async () => {
            try {
              await dependencies?.saveProjectPatch?.('owner', 'project-A', {} as Partial<NovelProject>, {} as StorageRepository);
            } catch { /* stale writes must fail closed */ }
            resolve(makeProject());
          };
        }),
      },
      () => undefined,
      { saveProjectPatch: async () => { saveCalls += 1; return makeProject(); } },
    );
    const pending = controller.runStage1({ userHint: 'pending' });
    controller.cancel();
    active = 'project-B';
    active = 'project-A';
    await writeAfterCancel?.();
    assert.equal(saveCalls, 0);
    assert.equal(resolveRun !== undefined, true);
    assert.equal(await pending, null);
  });

  it('cancels an in-flight stage without deleting the saved checkpoint', async () => {
    let signal: AbortSignal | undefined;
    const mutex = createV2StudioRunMutex();
    const controller = makeController(() => 'project-A', {
      runStage1: async (options) => new Promise<NovelProject>((_resolve, reject) => {
        signal = options.signal;
        signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
    }, undefined, undefined, (running) => {
      if (running) return mutex.tryAcquire();
      mutex.release();
      return true;
    });
    const pending = controller.runStage1({ userHint: 'cancel me' });
    assert.equal(mutex.isLocked(), true);
    controller.cancel();
    assert.equal(signal?.aborted, true);
    assert.equal(mutex.isLocked(), false);
    await assert.rejects(pending, { name: 'AbortError' });
  });
  it('clears pending workspace confirmation and force-regeneration confirmation on project switch', () => {
    const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
    const resetEffect = workspace.match(/useEffect\(\(\) => \{\s*const current = projectRef\.current;([\s\S]*?)\}, \[ownerUid, projectId\]\);/);
    assert.ok(resetEffect, 'projectId reset effect must exist');
    assert.match(resetEffect[1], /setPendingConfirmation\(null\)/);
    assert.match(resetEffect[1], /setForceConfirmChapter\(null\)/);
  });

  it('only the active run id clears the workspace run label and locks Continue', () => {
    const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
    assert.match(workspace, /if \(activeRunIdRef\.current === runId\)/);
    assert.match(workspace, /<StudioButton variant="danger" disabled=\{busy \|\| isRunLocked\}/);
  });

});

const draftScope: V2StandaloneDraftScope = { ownerUid: 'owner-A', projectId: 'project-A' };
const draftWatermark = (s1s2Fingerprint = 's1s2-v1'): V2StandaloneDraftWatermark => ({
  s1s2Fingerprint, stage1ApprovedHash: 's1-approved', stage2ApprovedHash: 's2-approved',
});
const draftFields = (): V2StandaloneDraftFields => ({
  idea: { title: 'Draft', genre_tone: 'Mystery', setting: 'Town', hook: 'Hook', premise: 'Premise', stakes: 'Stakes' },
  userHint: 'Hint', targetChapters: 3, visualStyleId: 'realistic_film',
  protagonistName: 'Aye', endingHint: 'Quiet ending',
});
function memoryStorage(): V2StandaloneDraftStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

describe('V2 standalone local drafts', () => {
  it('isolates ownerUid/projectId and supports manual discard', () => {
    const storage = memoryStorage(), watermark = draftWatermark();
    assert.equal(writeV2StandaloneDraft(storage, draftScope, watermark, draftFields(), watermark), 'saved');
    assert.notEqual(getV2StandaloneDraftKey(draftScope), getV2StandaloneDraftKey({ ownerUid: 'owner-B', projectId: 'project-A' }));
    assert.notEqual(getV2StandaloneDraftKey(draftScope), getV2StandaloneDraftKey({ ownerUid: 'owner-A', projectId: 'project-B' }));
    assert.equal(readV2StandaloneDraft(storage, { ownerUid: 'owner-B', projectId: 'project-A' }, watermark).status, 'none');
    assert.equal(readV2StandaloneDraft(storage, { ownerUid: 'owner-A', projectId: 'project-B' }, watermark).status, 'none');
    assert.equal(discardV2StandaloneDraft(storage, draftScope), true);
    assert.equal(readV2StandaloneDraft(storage, draftScope, watermark).status, 'none');
  });

  it('cancels writes on project switch and writer disposal', () => {
    const storage = memoryStorage(), watermark = draftWatermark();
    let activeScope = { ...draftScope };
    const callbacks: Array<() => void> = [];
    const writer = createV2StandaloneDraftDebouncer({
      storage, scope: draftScope, getActiveScope: () => activeScope, getCurrentWatermark: () => watermark,
      setTimer: (callback) => { callbacks.push(callback); return callbacks.length - 1; }, clearTimer: () => undefined,
    });
    writer.schedule(draftFields(), watermark);
    activeScope = { ownerUid: 'owner-A', projectId: 'project-B' };
    callbacks[0]();
    assert.equal(storage.getItem(getV2StandaloneDraftKey(draftScope)), null);
    activeScope = { ...draftScope };
    writer.schedule(draftFields(), watermark);
    writer.dispose();
    callbacks[1]();
    assert.equal(storage.getItem(getV2StandaloneDraftKey(draftScope)), null);
  });


  it('ignores unrelated timestamps and S3/S4 changes when checking the S1/S2 draft fingerprint', () => {
    const base = makeProject() as NovelProject;
    const project = {
      ...base,
      project: { ...base.project, updated_at: 'project-1' },
      v2Pipeline: {
        ...base.v2Pipeline!,
        stage1: { title: 'Saved idea' },
        stage2: { ending_direction: 'Saved ending' },
        stage1ApprovedHash: 's1-approved',
        stage2ApprovedHash: 's2-approved',
        updated_at: 'pipeline-1',
        checkpoint: { stage: 2 as const, chapter_number: null, completed_stages: [1, 2] as Array<1 | 2>, updated_at: 'checkpoint-1' },
        chapters: [],
      },
    } as unknown as NovelProject;
    const storage = memoryStorage();
    const baseline = getV2StandaloneDraftWatermark(project);
    assert.equal(writeV2StandaloneDraft(storage, draftScope, baseline, draftFields(), baseline), 'saved');
    const unrelated = {
      ...project,
      project: { ...project.project, updated_at: 'project-2', title: 'Unrelated title' },
      v2Pipeline: {
        ...project.v2Pipeline!,
        updated_at: 'pipeline-2',
        checkpoint: { ...project.v2Pipeline!.checkpoint!, updated_at: 'checkpoint-2' },
        chapters: [{ chapter_number: 1, status: 'pending', stage3: { beats: ['new'] }, stage4: { scenes: ['new'] }, shots: [] }],
      },
    } as unknown as NovelProject;
    const unrelatedWatermark = getV2StandaloneDraftWatermark(unrelated);
    assert.equal(sameV2StandaloneDraftWatermark(baseline, unrelatedWatermark), true);
    assert.equal(readV2StandaloneDraft(storage, draftScope, unrelatedWatermark).status, 'saved');
  });

  it('marks a local draft stale when persisted S1 or S2 content changes', () => {
    const base = makeProject() as NovelProject;
    const project = {
      ...base,
      v2Pipeline: {
        ...base.v2Pipeline!,
        stage1: { title: 'Saved idea' },
        stage2: { ending_direction: 'Saved ending' },
        stage1ApprovedHash: 's1-approved',
        stage2ApprovedHash: 's2-approved',
      },
    } as unknown as NovelProject;
    const storage = memoryStorage();
    const baseline = getV2StandaloneDraftWatermark(project);
    assert.equal(writeV2StandaloneDraft(storage, draftScope, baseline, draftFields(), baseline), 'saved');
    const changedS1 = {
      ...project,
      v2Pipeline: { ...project.v2Pipeline!, stage1: { title: 'Changed idea' } },
    } as unknown as NovelProject;
    assert.equal(readV2StandaloneDraft(storage, draftScope, getV2StandaloneDraftWatermark(changedS1)).status, 'stale');
    const changedS2 = {
      ...project,
      v2Pipeline: { ...project.v2Pipeline!, stage2: { ending_direction: 'Changed ending' } },
    } as unknown as NovelProject;
    assert.equal(readV2StandaloneDraft(storage, draftScope, getV2StandaloneDraftWatermark(changedS2)).status, 'stale');
  });

  it('classifies corrupt JSON separately from blocked storage APIs', () => {
    const storage = memoryStorage(), mark = draftWatermark();
    storage.setItem(getV2StandaloneDraftKey(draftScope), '{"version":');
    assert.equal(readV2StandaloneDraft(storage, draftScope, mark).status, 'corrupt');
    const blocked = { getItem: () => { throw new Error('denied'); } } as unknown as V2StandaloneDraftStorage;
    assert.equal(readV2StandaloneDraft(blocked, draftScope, mark).status, 'unavailable');
  });

  it('does not recreate a discarded draft after a successful run', () => {
    const storage = memoryStorage(), submitted = draftFields(), oldMark = draftWatermark(), newMark = draftWatermark('s1s2-v2');
    writeV2StandaloneDraft(storage, draftScope, oldMark, submitted, oldMark);
    assert.equal(discardV2StandaloneDraft(storage, draftScope), true);
    assert.equal(finishV2StandaloneDraftAfterRun(storage, draftScope, submitted, { ...submitted, endingHint: 'Changed during run' }, oldMark, newMark), 'cleared');
    assert.equal(storage.getItem(getV2StandaloneDraftKey(draftScope)), null);
  });

  it('skips draft operations safely when ownerUid is empty', () => {
    const storage = memoryStorage(), mark = draftWatermark();
    const emptyOwner = { ownerUid: '', projectId: 'project-A' };
    assert.equal(readV2StandaloneDraft(storage, emptyOwner, mark).status, 'none');
    assert.equal(writeV2StandaloneDraft(storage, emptyOwner, mark, draftFields(), mark), 'stale');
    assert.equal(discardV2StandaloneDraft(storage, emptyOwner), false);
    assert.equal(storage.getItem(getV2StandaloneDraftKey(emptyOwner)), null);
  });

  it('blocks stale watermark overwrite and keeps original draft unchanged', () => {
    const storage = memoryStorage(), oldMark = draftWatermark(), newMark = draftWatermark('s1s2-v2');
    writeV2StandaloneDraft(storage, draftScope, oldMark, draftFields(), oldMark);
    const before = storage.getItem(getV2StandaloneDraftKey(draftScope));
    assert.equal(writeV2StandaloneDraft(storage, draftScope, oldMark, { ...draftFields(), userHint: 'new' }, newMark), 'stale');
    assert.equal(storage.getItem(getV2StandaloneDraftKey(draftScope)), before);
    assert.equal(readV2StandaloneDraft(storage, draftScope, newMark).status, 'stale');
  });

  it('clears unchanged success, rebases mid-run typing and preserves newer concurrent draft', () => {
    const storage = memoryStorage(), submitted = draftFields(), oldMark = draftWatermark(), newMark = draftWatermark('s1s2-v2');
    writeV2StandaloneDraft(storage, draftScope, oldMark, submitted, oldMark);
    assert.equal(finishV2StandaloneDraftAfterRun(storage, draftScope, submitted, submitted, oldMark, newMark), 'cleared');
    writeV2StandaloneDraft(storage, draftScope, oldMark, submitted, oldMark);
    const typed = { ...draftFields(), endingHint: 'Typed during run' };
    assert.equal(finishV2StandaloneDraftAfterRun(storage, draftScope, submitted, typed, oldMark, newMark), 'rebased');
    assert.equal(readV2StandaloneDraft(storage, draftScope, newMark).fields?.endingHint, 'Typed during run');
    const external = { ...draftFields(), userHint: 'Other tab edit' };
    writeV2StandaloneDraft(storage, draftScope, oldMark, external, oldMark);
    const before = storage.getItem(getV2StandaloneDraftKey(draftScope));
    assert.equal(finishV2StandaloneDraftAfterRun(storage, draftScope, submitted, submitted, oldMark, newMark), 'preserved');
    assert.equal(storage.getItem(getV2StandaloneDraftKey(draftScope)), before);
  });

  it('serializes only allowlisted fields and catches storage/quota failures', () => {
    const storage = memoryStorage(), mark = draftWatermark();
    writeV2StandaloneDraft(storage, draftScope, mark, draftFields(), mark);
    const record = JSON.parse(storage.getItem(getV2StandaloneDraftKey(draftScope)) ?? '{}') as Record<string, unknown>;
    assert.deepEqual(Object.keys(record.fields as Record<string, unknown>).sort(), ['endingHint', 'idea', 'protagonistName', 'targetChapters', 'userHint', 'visualStyleId']);
    assert.equal(JSON.stringify(record).toLowerCase().includes('apikey'), false);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } } as unknown as V2StandaloneDraftStorage;
    assert.equal(readV2StandaloneDraft(broken, draftScope, mark).status, 'unavailable');
    assert.equal(writeV2StandaloneDraft(broken, draftScope, mark, draftFields(), mark), 'unavailable');
    assert.equal(discardV2StandaloneDraft(broken, draftScope), false);
    assert.equal(finishV2StandaloneDraftAfterRun(broken, draftScope, draftFields(), draftFields(), mark, mark), 'unavailable');
  });
});

describe('V2 standalone resume', () => {
  it('requires approved provenance and an S3-S5 checkpoint', () => {
    const fresh = {
      ...makeProject([], true),
      v2Pipeline: {
        ...makeProject([], true).v2Pipeline,
        stage1ApprovedHash: 's1',
        standalone_provenance: { canon_id: 'canon', canon_content_hash: 'hash', stage1_approved_hash: 's1', stage2_approved_hash: 'hash', recorded_at: 't' },
        status: 'running', checkpoint: { stage: 2, chapter_number: null, completed_stages: [1, 2], updated_at: 't' }, chapters: [],
      },
    } as unknown as NovelProject;
    assert.deepEqual(getV2StandaloneResumeState(fresh), { canResume: false, chapterNumbers: [] });
    assert.deepEqual(getV2StandaloneResumeState({ ...fresh, v2Pipeline: { ...fresh.v2Pipeline!, standalone_provenance: undefined } } as NovelProject), { canResume: false, chapterNumbers: [] });
  });


  it('resumes a cancelled chapter and does not skip its status', async () => {
    let saved = {
      ...makeProject([{ chapter_number: 1, status: 'completed' }, { chapter_number: 2, status: 'cancelled' }]),
      v2Pipeline: {
        ...makeProject().v2Pipeline,
        targetChapters: 2,
        stage1ApprovedHash: 's1',
        standalone_provenance: {
          canon_id: 'canon', canon_content_hash: 'hash',
          stage1_approved_hash: 's1', stage2_approved_hash: 'hash', recorded_at: 't',
        },
        status: 'cancelled',
        checkpoint: { stage: 4, chapter_number: 2, completed_stages: [1, 2, 3, 4], updated_at: 't' },
        chapters: [
          { chapter_number: 1, status: 'completed', stage5: { preserved: true }, shots: [] },
          { chapter_number: 2, status: 'cancelled', stage3: { beats: ['saved'] }, shots: [] },
        ],
      },
    } as unknown as NovelProject;
    assert.equal(getNextChapterToRun(saved), 2);
    assert.deepEqual(getV2StandaloneResumeState(saved), { canResume: true, chapterNumbers: [2] });
    const calls: number[] = [];
    const controller = new V2StandaloneController({
      ownerUid: 'owner', projectId: 'project-A',
      repo: { getProject: async () => saved } as unknown as StorageRepository,
      getActiveProjectId: () => 'project-A', onProjectUpdated: (updated) => { saved = updated; },
      operations: {
        runChapter: async (_options, chapterNumber, runOptions) => {
          assert.equal(runOptions?.forceRegen, false);
          calls.push(chapterNumber);
          const pipeline = saved.v2Pipeline!;
          saved = { ...saved, v2Pipeline: { ...pipeline, status: 'completed', chapters: [
            ...pipeline.chapters.filter((chapter) => chapter.chapter_number !== chapterNumber),
            { chapter_number: chapterNumber, status: 'completed', stage5: { done: true }, shots: [] },
          ] } };
          return saved;
        },
      },
    });
    const result = await controller.resumeChapters();
    assert.deepEqual(calls, [2]);
    assert.equal(result?.v2Pipeline?.chapters.find((chapter) => chapter.chapter_number === 2)?.status, 'completed');
  });

  it('resumes pending/failed chapters in order while preserving completed chapters and one run lock', async () => {
    let saved = {
      ...makeProject([{ chapter_number: 1, status: 'completed' }, { chapter_number: 2, status: 'failed' }, { chapter_number: 3, status: 'pending' }]),
      v2Pipeline: {
        ...makeProject().v2Pipeline, stage1ApprovedHash: 's1',
        standalone_provenance: { canon_id: 'canon', canon_content_hash: 'hash', stage1_approved_hash: 's1', stage2_approved_hash: 'hash', recorded_at: 't' },
        status: 'failed', checkpoint: { stage: 4, chapter_number: 2, completed_stages: [1, 2, 3, 4], updated_at: 't' },
        chapters: [
          { chapter_number: 1, status: 'completed', stage5: { preserved: true }, shots: [] },
          { chapter_number: 2, status: 'failed', stage3: { beats: ['saved'] }, stage4: { state_out: 'saved' }, shots: [] },
          { chapter_number: 3, status: 'pending', shots: [] },
        ],
      },
    } as unknown as NovelProject;
    const completedBefore = structuredClone(saved.v2Pipeline!.chapters[0]);
    const calls: number[] = [], lockEvents: boolean[] = [], mutex = createV2StudioRunMutex();
    const controller = new V2StandaloneController({
      ownerUid: 'owner', projectId: 'project-A',
      repo: { getProject: async () => saved } as unknown as StorageRepository,
      getActiveProjectId: () => 'project-A', onProjectUpdated: (updated) => { saved = updated; },
      onRunningChange: (running) => { lockEvents.push(running); if (running) return mutex.tryAcquire(); mutex.release(); return true; },
      operations: {
        runChapter: async (_options, chapterNumber, runOptions) => {
          assert.equal(runOptions?.forceRegen, false);
          calls.push(chapterNumber);
          const pipeline = saved.v2Pipeline!;
          saved = { ...saved, v2Pipeline: { ...pipeline, status: 'running', chapters: [
            ...pipeline.chapters.filter((chapter) => chapter.chapter_number !== chapterNumber),
            { chapter_number: chapterNumber, status: 'completed', stage5: { done: true }, shots: [] },
          ] } };
          return saved;
        },
      },
    });
    const result = await controller.resumeChapters();
    assert.deepEqual(calls, [2, 3]);
    assert.deepEqual(result?.v2Pipeline?.chapters.find((chapter) => chapter.chapter_number === 1), completedBefore);
    assert.deepEqual(lockEvents, [true, false]);
    assert.equal(mutex.isLocked(), false);
    const runner = readFileSync(new URL('./v2StandaloneRunner.ts', import.meta.url), 'utf8');
    assert.match(runner, /const reuse = !runOptions\.forceRegen && !!existing && !existing\.stale && existing\.prevChapterDigest === digest/);
    assert.match(runner, /reuse && existing\?\.stage3 \? existing\.stage3/);
    assert.match(runner, /reuse && existing\?\.stage4 \? existing\.stage4/);
    assert.match(runner, /canReuseSceneCheckpoints = !d\.stage5 && reuse && !!existing\?\.stage3 && !!existing\?\.stage4/);
    assert.match(runner, /p\.chapters = \[\.\.\.p\.chapters\.filter\(\(c\) => c\.chapter_number !== chapterNumber\), chapterRecord\]/);
  });

  it('keeps the Resume count and busy/isRunLocked/BYOK guards in the workspace', () => {
    const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
    assert.match(workspace, /Resume \$\{resumeState\.chapterNumbers\.length\} chapters/);
    assert.match(workspace, /disabled=\{!gate2 \|\| busy \|\| isRunLocked \|\| !byok\}/);
    assert.match(workspace, /controller\.resumeChapters\(\)/);
  });
});
