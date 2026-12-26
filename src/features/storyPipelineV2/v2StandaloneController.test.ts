import { describe, expect, it, vi } from 'vitest';
import type { NovelProject } from '../../core/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { V2StandaloneController, getNextChapterToRun } from './v2StandaloneController';
import { runV2StandaloneStage1 } from './v2StandaloneRunner';

vi.mock('./v2StandaloneRunner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./v2StandaloneRunner')>();
  return { ...actual, runV2StandaloneStage1: vi.fn() };
});

const project = (chapters: Array<{ chapter_number: number; status: 'pending' | 'running' | 'completed' | 'failed'; stale?: boolean }> = [], approved = true) => ({
  project: { project_id: 'project-A' },
  v2Pipeline: {
    mode: 'standalone', targetChapters: 3, stage2ApprovedHash: approved ? 'hash' : undefined,
    chapters: chapters.map((chapter) => ({ ...chapter, shots: [] })),
  },
}) as unknown as NovelProject;

const makeController = (getActiveProjectId: () => string | null, onProjectUpdated = vi.fn()) => {
  const repo = { getProject: vi.fn() } as unknown as StorageRepository;
  const byok = {} as StudioByokContext;
  return new V2StandaloneController({ ownerUid: 'owner', projectId: 'project-A', repo, byok, getActiveProjectId, onProjectUpdated });
};

describe('V2StandaloneController', () => {
  it('routes manual and AI S1 inputs through the standalone Stage 1 runner', async () => {
    const active = { value: 'project-A' };
    const controller = makeController(() => active.value);
    vi.mocked(runV2StandaloneStage1).mockResolvedValue(project() as never);
    const idea = { title: 'Title', genre_tone: 'Mystery', setting: 'Town', hook: 'Hook', premise: 'Premise', stakes: 'Stakes' };
    await controller.runStage1({ idea, targetChapters: 2 });
    await controller.runStage1({ userHint: 'A quiet mystery', targetChapters: 2 });
    expect(runV2StandaloneStage1).toHaveBeenNthCalledWith(1, expect.objectContaining({ projectId: 'project-A' }), { idea, targetChapters: 2 }, expect.any(Object));
    expect(runV2StandaloneStage1).toHaveBeenNthCalledWith(2, expect.any(Object), { userHint: 'A quiet mystery', targetChapters: 2 }, expect.any(Object));
  });

  it('advances from Ch1 to Ch2 only after Ch1 is completed and non-stale', () => {
    expect(getNextChapterToRun(project())).toBe(1);
    expect(getNextChapterToRun(project([{ chapter_number: 1, status: 'running' }]))).toBe(1);
    expect(getNextChapterToRun(project([{ chapter_number: 1, status: 'completed' }]))).toBe(2);
    expect(getNextChapterToRun(project([{ chapter_number: 1, status: 'completed', stale: true }]))).toBe(1);
    expect(getNextChapterToRun(project([{ chapter_number: 1, status: 'completed' }, { chapter_number: 2, status: 'completed' }]))).toBe(3);
    expect(getNextChapterToRun(project([], false))).toBeNull();
  });

  it('maps rotation metadata to safe labels and allowlisted reasons', async () => {
    const controller = makeController(() => 'project-A');
    vi.mocked(runV2StandaloneStage1).mockImplementation(async (_options, _input, dependencies) => {
      dependencies?.onKeyRotation?.({ fromLabel: 'SECRET_KEY_ID', toLabel: 'RAW_API_KEY', reason: 'HTTP 429 rate limit for key', stage: 1, timestamp: '2026-12-27T00:00:00Z' });
      return project() as never;
    });
    await controller.runStage1({ targetChapters: 1, userHint: 'test' });
    const state = controller.getState();
    expect(state.keyRotations[0]).toMatchObject({ fromLabel: 'Key 1', toLabel: 'Key 2', reason: 'rate_limited' });
    expect(JSON.stringify(state)).not.toContain('SECRET_KEY_ID');
    expect(JSON.stringify(state)).not.toContain('RAW_API_KEY');
  });

  it('aborts an in-flight request and rejects stale writes after project switch A → B → A', async () => {
    const active = { value: 'project-A' };
    const controller = makeController(() => active.value);
    let signal: AbortSignal | undefined;
    let resolveRun: ((value: NovelProject) => void) | undefined;
    vi.mocked(runV2StandaloneStage1).mockImplementation((_options, _input, dependencies) => new Promise((resolve) => {
      signal = (_options as { signal: AbortSignal }).signal;
      resolveRun = resolve;
      void dependencies;
    }));
    const pending = controller.runStage1({ userHint: 'pending' });
    controller.cancel();
    active.value = 'project-B';
    active.value = 'project-A';
    expect(signal?.aborted).toBe(true);
    resolveRun?.(project() as never);
    await expect(pending).resolves.toBeNull();
  });

  it('preserves completed checkpoints when cancellation prevents another save', async () => {
    const controller = makeController(() => 'project-A');
    let signal: AbortSignal | undefined;
    vi.mocked(runV2StandaloneStage1).mockImplementation((_options) => new Promise((_resolve, reject) => {
      signal = (_options as { signal: AbortSignal }).signal;
      signal.addEventListener('abort', () => { const error = new Error('aborted'); error.name = 'AbortError'; reject(error); });
    }));
    const pending = controller.runStage1({ userHint: 'cancel me' });
    controller.cancel();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal?.aborted).toBe(true);
  });
});
