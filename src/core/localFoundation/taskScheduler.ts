import type { ResourceMonitor } from './resourceMonitor';
import type {
  ScheduledTaskDescriptor,
  ScheduledTaskRecord,
  SchedulerStats,
  TaskExecutionMode,
  TaskPriority,
} from './types';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  critical: 4,
  high: 3,
  normal: 2,
  background: 1,
};

interface InternalQueueItem<T = unknown> {
  record: ScheduledTaskRecord;
  descriptor: ScheduledTaskDescriptor<T>;
  abortController: AbortController;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

export class TaskCancelledError extends Error {
  constructor(taskId: string) {
    super(`Scheduled task "${taskId}" was cancelled.`);
    this.name = 'TaskCancelledError';
  }
}

export class TaskScheduler {
  private readonly resourceMonitor?: ResourceMonitor;
  private readonly queue: InternalQueueItem[] = [];
  private readonly active = new Map<string, InternalQueueItem>();
  private readonly history: ScheduledTaskRecord[] = [];
  private readonly maxHistoryEntries = 100;
  private sequenceCounter = 0;
  private paused = false;
  private completedCount = 0;
  private cancelledCount = 0;
  private failedCount = 0;
  private forcedConcurrencyCap?: number;
  private backgroundConcurrencyCap?: number;
  private backgroundAllowed = true;

  constructor(options: { resourceMonitor?: ResourceMonitor; concurrencyCap?: number } = {}) {
    this.resourceMonitor = options.resourceMonitor;
    this.forcedConcurrencyCap = options.concurrencyCap;
  }

  setConcurrencyCap(cap?: number): void {
    this.forcedConcurrencyCap =
      typeof cap === 'number' && Number.isFinite(cap) ? Math.max(1, Math.min(4, Math.round(cap))) : undefined;
    this.pumpQueue();
  }

  setBackgroundLimits(options: { allowBackgroundTasks?: boolean; backgroundConcurrencyCap?: number }): void {
    if (options.allowBackgroundTasks !== undefined) {
      this.backgroundAllowed = options.allowBackgroundTasks;
    }
    if (typeof options.backgroundConcurrencyCap === 'number' && Number.isFinite(options.backgroundConcurrencyCap)) {
      this.backgroundConcurrencyCap = Math.max(1, Math.min(4, Math.round(options.backgroundConcurrencyCap)));
    }
    this.pumpQueue();
  }

  private getEffectiveConcurrencyCap(nextMode?: TaskExecutionMode): number {
    if (nextMode === 'sequential') return 1;
    if (typeof this.forcedConcurrencyCap === 'number') {
      return Math.max(1, this.forcedConcurrencyCap);
    }
    if (this.resourceMonitor) {
      return Math.max(1, this.resourceMonitor.getCachedSnapshot().executionProfile.concurrencyLimit);
    }
    return 2;
  }

  private recordHistory(rec: ScheduledTaskRecord): void {
    this.history.unshift({ ...rec });
    if (this.history.length > this.maxHistoryEntries) {
      this.history.length = this.maxHistoryEntries;
    }
  }

  enqueue<T>(descriptor: ScheduledTaskDescriptor<T>): {
    taskId: string;
    promise: Promise<T>;
  } {
    this.sequenceCounter += 1;
    const taskId = descriptor.taskId || `TASK_${String(this.sequenceCounter).padStart(5, '0')}`;
    const priority: TaskPriority = descriptor.priority ?? 'normal';
    const mode: TaskExecutionMode = descriptor.mode ?? 'parallel';
    const abortController = new AbortController();

    const record: ScheduledTaskRecord = {
      taskId,
      name: descriptor.name,
      projectId: descriptor.projectId ?? null,
      priority,
      mode,
      status: 'queued',
      progressPercent: 0,
      progressMessage: null,
      recoverable: descriptor.recoverable ?? true,
      checkpointTag: descriptor.checkpointTag ?? null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
    };

    let resolveFn!: (value: T) => void;
    let rejectFn!: (err: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const item: InternalQueueItem<T> = {
      record,
      descriptor,
      abortController,
      resolve: resolveFn,
      reject: rejectFn,
    };

    this.queue.push(item as InternalQueueItem);
    this.queue.sort((a, b) => {
      const diff = PRIORITY_WEIGHT[b.record.priority] - PRIORITY_WEIGHT[a.record.priority];
      if (diff !== 0) return diff;
      return a.record.taskId.localeCompare(b.record.taskId);
    });

    this.pumpQueue();
    return { taskId, promise };
  }

  pause(): void {
    this.paused = true;
    for (const item of this.queue) {
      if (item.record.status === 'queued') {
        item.record.status = 'paused';
      }
    }
  }

  resume(): void {
    this.paused = false;
    for (const item of this.queue) {
      if (item.record.status === 'paused') {
        item.record.status = 'queued';
      }
    }
    this.pumpQueue();
  }

  cancelTask(taskId: string): boolean {
    const queuedIdx = this.queue.findIndex((item) => item.record.taskId === taskId);
    if (queuedIdx >= 0) {
      const [item] = this.queue.splice(queuedIdx, 1);
      item.record.status = 'cancelled';
      item.record.finishedAt = new Date().toISOString();
      this.cancelledCount += 1;
      this.recordHistory(item.record);
      item.abortController.abort();
      item.reject(new TaskCancelledError(taskId));
      return true;
    }

    const activeItem = this.active.get(taskId);
    if (activeItem) {
      activeItem.abortController.abort();
      return true;
    }
    return false;
  }

  cancelProjectTasks(projectId: string): number {
    let count = 0;
    const queuedIds = this.queue
      .filter((i) => i.record.projectId === projectId)
      .map((i) => i.record.taskId);
    for (const id of queuedIds) {
      if (this.cancelTask(id)) count += 1;
    }
    for (const item of this.active.values()) {
      if (item.record.projectId === projectId) {
        if (this.cancelTask(item.record.taskId)) count += 1;
      }
    }
    return count;
  }

  getRecoverablePausedTasks(projectId?: string): ScheduledTaskRecord[] {
    return this.queue
      .filter(
        (i) =>
          i.record.recoverable &&
          (i.record.status === 'paused' || i.record.status === 'queued') &&
          (!projectId || i.record.projectId === projectId)
      )
      .map((i) => ({ ...i.record }));
  }

  getRecentTasks(limit = 20): ScheduledTaskRecord[] {
    const live = [
      ...Array.from(this.active.values()).map((i) => ({ ...i.record })),
      ...this.queue.map((i) => ({ ...i.record })),
    ];
    return [...live, ...this.history].slice(0, limit);
  }

  getStats(): SchedulerStats {
    return {
      isPaused: this.paused,
      activeCount: this.active.size,
      queuedCount: this.queue.length,
      completedCount: this.completedCount,
      cancelledCount: this.cancelledCount,
      failedCount: this.failedCount,
      concurrencyCap: this.getEffectiveConcurrencyCap(),
    };
  }

  private pumpQueue(): void {
    if (this.paused) return;

    while (this.queue.length > 0) {
      const next = this.queue[0];

      // Prevent background tasks when paused by settings or hardware pressure
      if (next.record.priority === 'background') {
        if (!this.backgroundAllowed) {
          break;
        }
        if (this.resourceMonitor) {
          const profile = this.resourceMonitor.getCachedSnapshot().executionProfile;
          if (!profile.allowBackgroundTasks || profile.shouldPauseNonEssential) {
            break;
          }
        }
        if (typeof this.backgroundConcurrencyCap === 'number') {
          const activeBg = Array.from(this.active.values()).filter(
            (i) => i.record.priority === 'background'
          ).length;
          if (activeBg >= this.backgroundConcurrencyCap) {
            break;
          }
        }
      }

      // If an active sequential task is running, wait for it
      const hasActiveSequential = Array.from(this.active.values()).some(
        (i) => i.record.mode === 'sequential'
      );
      if (hasActiveSequential) break;

      // If next is sequential, require zero active tasks
      if (next.record.mode === 'sequential' && this.active.size > 0) {
        break;
      }

      const cap = this.getEffectiveConcurrencyCap(next.record.mode);
      if (this.active.size >= cap) {
        break;
      }

      this.queue.shift();
      this.startItem(next);
    }
  }

  private startItem(item: InternalQueueItem): void {
    const { record, descriptor, abortController, resolve, reject } = item;
    record.status = 'running';
    record.startedAt = new Date().toISOString();
    this.active.set(record.taskId, item);

    const yieldToMainThread = async (): Promise<void> => {
      if (abortController.signal.aborted) {
        throw new TaskCancelledError(record.taskId);
      }
      if (this.resourceMonitor) {
        await this.resourceMonitor.cooperativeYield();
      } else {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
      if (abortController.signal.aborted) {
        throw new TaskCancelledError(record.taskId);
      }
    };

    const reportProgress = (percent: number, message?: string): void => {
      record.progressPercent = Math.max(0, Math.min(100, Math.round(percent)));
      if (message !== undefined) {
        record.progressMessage = message;
      }
    };

    Promise.resolve()
      .then(() =>
        descriptor.execute({
          taskId: record.taskId,
          signal: abortController.signal,
          yieldToMainThread,
          reportProgress,
        })
      )
      .then((result) => {
        if (abortController.signal.aborted) {
          record.status = 'cancelled';
          record.finishedAt = new Date().toISOString();
          this.cancelledCount += 1;
          this.recordHistory(record);
          reject(new TaskCancelledError(record.taskId));
          return;
        }
        record.status = 'completed';
        record.progressPercent = 100;
        record.finishedAt = new Date().toISOString();
        this.completedCount += 1;
        this.recordHistory(record);
        resolve(result);
      })
      .catch((err) => {
        if (err instanceof TaskCancelledError || abortController.signal.aborted) {
          record.status = 'cancelled';
          record.finishedAt = new Date().toISOString();
          record.errorMessage = err instanceof Error ? err.message : 'Cancelled';
          this.cancelledCount += 1;
          this.recordHistory(record);
          reject(err instanceof TaskCancelledError ? err : new TaskCancelledError(record.taskId));
          return;
        }
        record.status = 'failed';
        record.finishedAt = new Date().toISOString();
        record.errorMessage = err instanceof Error ? err.message : String(err);
        this.failedCount += 1;
        this.recordHistory(record);
        reject(err);
      })
      .finally(() => {
        this.active.delete(record.taskId);
        // Pump next items on microtask/macrotask boundary to avoid deep recursion
        setTimeout(() => this.pumpQueue(), 0);
      });
  }
}
