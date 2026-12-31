import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { NovelProject, V2PipelineRecord } from '../../core/types';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { nativeSaveProjectPatch } from '../../core/storage/nativeStudioService';
import {
  approveV2StandaloneStage1,
  approveV2StandaloneStage2,
  runV2StandaloneChapter,
  runV2StandaloneStage1,
  runV2StandaloneStage1FromHook,
  runV2StandaloneStage1Hooks,
  runV2StandaloneStage2,
  type RunStandaloneStage1FromHookInput,
  type RunStandaloneStage1HooksInput,
  type V2StandaloneRunnerDependencies,
} from './v2StandaloneRunner';
import type { Stage1Hook, Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2VisualStyleId } from '../../core/stage2OutlineEngine';

export interface V2StandaloneControllerOptions {
  ownerUid: string;
  projectId: string;
  repo: StorageRepository;
  byok?: StudioByokContext | null;
  getByok?: () => StudioByokContext | null;
  getActiveProjectId: () => string | null;
  onProjectUpdated: (project: NovelProject) => void;
  onState?: (state: V2StandaloneControllerState) => void;
  onRunningChange?: (running: boolean) => boolean | void;
  runnerDependencies?: V2StandaloneRunnerDependencies;
  operations?: Partial<{
    runStage1: typeof runV2StandaloneStage1;
    runStage1Hooks: typeof runV2StandaloneStage1Hooks;
    runStage1FromHook: typeof runV2StandaloneStage1FromHook;
    approveStage1: typeof approveV2StandaloneStage1;
    runStage2: typeof runV2StandaloneStage2;
    approveStage2: typeof approveV2StandaloneStage2;
    runChapter: typeof runV2StandaloneChapter;
  }>;
}
export interface V2StandaloneControllerState {
  running: boolean;
  error: string | null;
  keyRotations: Array<{ fromLabel: string; toLabel: string; reason: string; stage?: number; timestamp: string }>;
  callBudget: V2PipelineRecord['callBudget'] | null;
}
export function createV2StudioRunMutex() {
  let locked = false;
  return {
    tryAcquire: () => { if (locked) return false; locked = true; return true; },
    release: () => { locked = false; },
    isLocked: () => locked,
  };
}

const safeReason = (reason: string): string => {
  const value = reason.toLowerCase();
  if (value.includes('credit')) return 'insufficient_credit';
  if (value.includes('429') || value.includes('rate')) return 'rate_limited';
  if (value.includes('timeout')) return 'timeout';
  if (value.includes('network')) return 'network_error';
  return 'provider_fallback';
};

export interface V2StandaloneResumeState {
  canResume: boolean;
  chapterNumbers: number[];
}

export function getV2StandaloneResumeState(project: NovelProject | null): V2StandaloneResumeState {
  const pipeline = project?.v2Pipeline;
  const provenance = pipeline?.standalone_provenance;
  if (pipeline?.mode !== 'standalone' || !pipeline.stage1ApprovedHash ||
      !pipeline.stage2ApprovedHash || !provenance ||
      provenance.stage1_approved_hash !== pipeline.stage1ApprovedHash ||
      provenance.stage2_approved_hash !== pipeline.stage2ApprovedHash ||
      !provenance.canon_id || !provenance.canon_content_hash) {
    return { canResume: false, chapterNumbers: [] };
  }
  const target = Number.isInteger(pipeline.targetChapters) && (pipeline.targetChapters ?? 0) >= 1 && (pipeline.targetChapters ?? 0) <= 12
    ? pipeline.targetChapters! : 0;
  const chapterNumbers = Array.from({ length: target }, (_, index) => index + 1)
    .filter((chapterNumber) => {
      const saved = pipeline.chapters.find((item) => item.chapter_number === chapterNumber);
      return !saved || saved.status !== 'completed' || !!saved.stale;
    });
  const checkpoint = pipeline.checkpoint;
  const hasCheckpoint = pipeline.status === 'failed' || pipeline.status === 'cancelled' ||
    (!!checkpoint && checkpoint.stage >= 3 && checkpoint.chapter_number !== null) ||
    pipeline.chapters.some((chapter) =>
      chapter.stale || chapter.status === 'pending' || chapter.status === 'running' || chapter.status === 'failed' ||
      !!chapter.stage3 || !!chapter.stage4,
    );
  return { canResume: hasCheckpoint && chapterNumbers.length > 0, chapterNumbers: hasCheckpoint ? chapterNumbers : [] };
}

export function getNextChapterToRun(project: NovelProject | null): number | null {
  const pipeline = project?.v2Pipeline;
  if (pipeline?.mode !== 'standalone' || !pipeline.stage2ApprovedHash) return null;
  const total = pipeline.targetChapters ?? 0;
  for (let chapter = 1; chapter <= total; chapter += 1) {
    const current = pipeline.chapters.find((item) => item.chapter_number === chapter);
    if (!current || current.status !== 'completed' || current.stale) {
      if (chapter > 1) {
        const previous = pipeline.chapters.find((item) => item.chapter_number === chapter - 1);
        if (!previous || previous.status !== 'completed' || previous.stale) return null;
      }
      return chapter;
    }
  }
  return null;
}

export class V2StandaloneController {
  private abortController: AbortController | null = null;
  private generation = 0;
  private rotationCount = 0;
  private runLockOwner: AbortController | null = null;
  private releaseRunLock(owner?: AbortController): void {
    if (!this.runLockOwner || (owner && this.runLockOwner !== owner)) return;
    this.runLockOwner = null;
    this.options.onRunningChange?.(false);
  }
  private state: V2StandaloneControllerState = { running: false, error: null, keyRotations: [], callBudget: null };

  constructor(private readonly options: V2StandaloneControllerOptions) {}
  getState(): V2StandaloneControllerState { return this.state; }
  private emit(patch: Partial<V2StandaloneControllerState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onState?.(this.state);
  }
  private isCurrent(token: number): boolean {
    return token === this.generation && this.options.getActiveProjectId() === this.options.projectId;
  }
  private async execute<T>(
    run: (signal: AbortSignal, dependencies: V2StandaloneRunnerDependencies) => Promise<T>,
    onSuccess?: (value: T) => void,
  ): Promise<T | null> {
    if (this.abortController || this.state.running) {
      const error = new Error('Another V2 generation is already running.');
      throw error;
    }
    const controller = new AbortController();
    this.abortController = controller;
    const token = ++this.generation;
    this.rotationCount = 0;
    if (this.options.onRunningChange?.(true) === false) {
      controller.abort();
      if (this.abortController === controller) this.abortController = null;
      this.emit({ running: false, error: 'Another V2 generation is already running.' });
      throw new Error('Another V2 generation is already running.');
    }
    this.runLockOwner = this.options.onRunningChange ? controller : null;
    this.emit({ running: true, error: null, keyRotations: [...this.state.keyRotations] });
    const guardedSave: typeof nativeSaveProjectPatch = async (ownerUid, projectId, patch, repo, expectedUpdatedAt) => {
      if (!this.isCurrent(token) || controller.signal.aborted) {
        const error = new Error('Standalone project changed or generation cancelled.');
        error.name = 'AbortError';
        throw error;
      }
      const save = this.options.runnerDependencies?.saveProjectPatch ?? nativeSaveProjectPatch;
      return save(ownerUid, projectId, patch, repo, expectedUpdatedAt);
    };
    const dependencies: V2StandaloneRunnerDependencies = {
      ...this.options.runnerDependencies,
      saveProjectPatch: guardedSave,
      onKeyRotation: (event) => {
        this.rotationCount += 1;
        const realFrom = /^Key [1-9][0-9]*$/.test(event.fromLabel) ? event.fromLabel : null;
        const realTo = /^Key [1-9][0-9]*$/.test(event.toLabel) ? event.toLabel : null;
        const honestLabel = `Rotation #${this.rotationCount}`;
        const rotation = {
          fromLabel: realFrom ?? honestLabel,
          toLabel: realTo ?? honestLabel,
          reason: safeReason(event.reason),
          ...(event.stage ? { stage: event.stage } : {}),
          timestamp: event.timestamp,
        };
        if (this.isCurrent(token)) this.emit({ keyRotations: [...this.state.keyRotations, rotation] });
        this.options.runnerDependencies?.onKeyRotation?.({ ...event, fromLabel: rotation.fromLabel, toLabel: rotation.toLabel, reason: rotation.reason });
      },
    };
    try {
      const value = await run(controller.signal, dependencies);
      if (!this.isCurrent(token)) return null;
      if (onSuccess) {
        onSuccess(value);
      } else {
        const project = value as unknown as NovelProject;
        this.options.onProjectUpdated(project);
        this.emit({ callBudget: project.v2Pipeline?.callBudget ?? null });
      }
      return value;
    } catch (error) {
      if (this.isCurrent(token)) this.emit({ error: controller.signal.aborted ? null : error instanceof Error ? error.message : 'Standalone generation failed.' });
      throw error;
    } finally {
      if (this.abortController === controller) this.abortController = null;
      if (this.isCurrent(token)) this.emit({ running: false });
      this.releaseRunLock(controller);
    }
  }
  runStage1(input: { idea?: Stage1Idea; targetChapters?: number; userHint?: string }): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.runStage1 ?? runV2StandaloneStage1)(this.runnerOptions(signal), input, dependencies));
  }
  runStage1Hooks(input: RunStandaloneStage1HooksInput): Promise<Stage1Hook[] | null> {
    return this.execute(
      (signal, dependencies) => (this.options.operations?.runStage1Hooks ?? runV2StandaloneStage1Hooks)(this.runnerOptions(signal), input, dependencies),
      () => {
        const byok = this.options.getByok?.() ?? this.options.byok;
        const used = byok?.s1S5CallBudget?.used;
        if (typeof used === 'number') this.emit({ callBudget: { used } });
      },
    );
  }
  runStage1FromHook(input: RunStandaloneStage1FromHookInput): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.runStage1FromHook ?? runV2StandaloneStage1FromHook)(this.runnerOptions(signal), input, dependencies));
  }
  approveStage1(): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.approveStage1 ?? approveV2StandaloneStage1)(this.runnerOptions(signal), dependencies));
  }
  runStage2(input: { targetChapters: number; visualStyleId: Stage2VisualStyleId; protagonist_name?: string; ending_hint?: string }): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.runStage2 ?? runV2StandaloneStage2)(this.runnerOptions(signal), input, dependencies));
  }
  approveStage2(): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.approveStage2 ?? approveV2StandaloneStage2)(this.runnerOptions(signal), dependencies));
  }
  runChapter(chapter: number, forceRegen = false): Promise<NovelProject | null> {
    return this.execute((signal, dependencies) => (this.options.operations?.runChapter ?? runV2StandaloneChapter)(this.runnerOptions(signal), chapter, { forceRegen }, dependencies));
  }
  resumeChapters(): Promise<NovelProject | null> {
    return this.execute(async (signal, dependencies) => {
      let current = await this.options.repo.getProject(this.options.ownerUid, this.options.projectId);
      if (!current) throw new Error('V2 standalone project not found.');
      const resumeState = getV2StandaloneResumeState(current);
      if (!resumeState.canResume) return current;
      const runChapter = this.options.operations?.runChapter ?? runV2StandaloneChapter;
      for (let index = 0; index < resumeState.chapterNumbers.length; index += 1) {
        if (signal.aborted) {
          const error = new Error('V2 standalone generation cancelled.');
          error.name = 'AbortError';
          throw error;
        }
        const nextChapter = getNextChapterToRun(current);
        if (nextChapter === null) break;
        current = await runChapter(this.runnerOptions(signal), nextChapter, { forceRegen: false }, dependencies);
        if (this.options.getActiveProjectId() !== this.options.projectId || signal.aborted) break;
        this.options.onProjectUpdated(current);
      }
      return current;
    });
  }
  cancel(): void {
    const activeController = this.abortController;
    const wasRunning = this.state.running || activeController !== null;
    this.generation += 1;
    activeController?.abort();
    if (this.abortController === activeController) this.abortController = null;
    this.emit({ running: false });
    if (wasRunning) this.releaseRunLock(activeController ?? undefined);
  }
  async reload(): Promise<NovelProject | null> {
    const project = await this.options.repo.getProject(this.options.ownerUid, this.options.projectId);
    if (!project || this.options.getActiveProjectId() !== this.options.projectId) return null;
    this.options.onProjectUpdated(project);
    this.emit({ callBudget: project.v2Pipeline?.callBudget ?? null });
    return project;
  }
  private runnerOptions(signal: AbortSignal) {
    const byok = this.options.getByok?.() ?? this.options.byok ?? undefined;
    return { ownerUid: this.options.ownerUid, projectId: this.options.projectId, repo: this.options.repo, byok, signal };
  }
}
