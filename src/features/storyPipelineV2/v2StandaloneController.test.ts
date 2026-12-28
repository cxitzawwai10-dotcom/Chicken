import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { NovelProject } from '../../core/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { V2StandaloneController, createV2StudioRunMutex, getNextChapterToRun } from './v2StandaloneController';
import { normalizeOptionalHint } from './v2StandaloneRunner';
import type { V2StandaloneRunnerDependencies } from './v2StandaloneRunner';

const makeProject = (chapters: Array<{ chapter_number: number; status: 'pending' | 'running' | 'completed' | 'failed'; stale?: boolean }> = [], approved = true) => ({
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
    const resetEffect = workspace.match(/useEffect\(\(\) => \{\s*const current = projectRef\.current;([\s\S]*?)\}, \[projectId\]\);/);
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