import { isValidProcessStatusTransition } from '../notificationStages';
import {
  approveCompleteNovelTransaction,
  validateSelectedChapterForProcess02,
} from '../studioEngine';
import {
  getProcessExecutionState,
  validateApprovedNovelSnapshotForProcess02,
} from '../twoStageProcess';
import type { CheckpointRecoveryEngine } from './checkpointEngine';
import type { ProjectDataManager } from './projectDataManager';
import type { TaskScheduler } from './taskScheduler';
import type {
  AutomatedPipelineOptions,
  AutomatedPipelineResult,
  NovelProject,
  ProcessKind,
  WorkflowGateCheck,
} from './types';

export interface WorkflowEngineDependencies {
  taskScheduler: TaskScheduler;
  checkpointEngine: CheckpointRecoveryEngine;
  dataManager: ProjectDataManager;
}

export class WorkflowEngine {
  private readonly taskScheduler: TaskScheduler;
  private readonly checkpointEngine: CheckpointRecoveryEngine;
  private readonly dataManager: ProjectDataManager;

  constructor(deps: WorkflowEngineDependencies) {
    this.taskScheduler = deps.taskScheduler;
    this.checkpointEngine = deps.checkpointEngine;
    this.dataManager = deps.dataManager;
  }

  async canStartProcess(
    project: NovelProject,
    processKind: ProcessKind,
    isResume = false,
    chapterId?: string | null
  ): Promise<WorkflowGateCheck> {
    const run = getProcessExecutionState(project, processKind);

    if (run.status === 'RUNNING') {
      return {
        allowed: false,
        reason: `${processKind === 'process_01' ? 'Process 01' : 'Process 02'} is already running (Run ID: ${run.run_id ?? 'active'}).`,
        processKind,
        currentStatus: run.status,
      };
    }

    if (isResume) {
      const plan = this.checkpointEngine.planResume(project, processKind);
      if (!plan.canResume) {
        return {
          allowed: false,
          reason: plan.reason,
          processKind,
          currentStatus: run.status,
        };
      }
    } else if (!isValidProcessStatusTransition(run.status, 'RUNNING')) {
      return {
        allowed: false,
        reason: `Transition from "${run.status}" to "RUNNING" is not permitted for ${processKind}.`,
        processKind,
        currentStatus: run.status,
      };
    }

    if (processKind === 'process_02') {
      const gate = await validateApprovedNovelSnapshotForProcess02(project);
      if (!gate.valid) {
        return {
          allowed: false,
          reason: gate.reason,
          processKind,
          currentStatus: run.status,
        };
      }
      const resolvedChapterId =
        chapterId?.trim() ||
        (isResume
          ? run.selected_chapter_id?.trim() || run.checkpoint?.selected_chapter_id?.trim() || ''
          : '');
      const chapterGate = validateSelectedChapterForProcess02(project, resolvedChapterId);
      if (!chapterGate.valid) {
        return {
          allowed: false,
          reason: chapterGate.reason,
          processKind,
          currentStatus: run.status,
        };
      }
    }

    return {
      allowed: true,
      reason: 'Workflow gate satisfied.',
      processKind,
      currentStatus: run.status,
    };
  }

  /**
   * Executes Process 01 (Novel Creation) under TaskScheduler in sequential isolated mode.
   * Stops at AWAITING_USER_APPROVAL and NEVER auto-starts Process 02.
   */
  async executeProcess01(
    project: NovelProject,
    options: AutomatedPipelineOptions = {}
  ): Promise<AutomatedPipelineResult> {
    const isResume = Boolean(options.resumeFromCheckpoint);
    const gate = await this.canStartProcess(project, 'process_01', isResume);
    if (!gate.allowed) {
      throw new Error(gate.reason);
    }

    const scheduled = this.taskScheduler.enqueue<AutomatedPipelineResult>({
      name: isResume ? 'Process 01 Resume (Novel Creation)' : 'Process 01 Start (Novel Creation)',
      projectId: project.project.project_id,
      priority: 'high',
      mode: 'sequential',
      recoverable: true,
      checkpointTag: 'process_01',
      execute: async (ctx) => {
        const { runNovelCreationPipeline } = await import('../autoPipeline');
        const result = await runNovelCreationPipeline(project, {
          ...options,
          onProgress: async (event, snapshot) => {
            await ctx.yieldToMainThread();
            if (options.onProgress) {
              await options.onProgress(event, snapshot);
            }
          },
        });
        await this.dataManager.saveProject(result.project);
        return result;
      },
    });

    return scheduled.promise;
  }

  /**
   * Explicit human approval gate at the end of Process 01:
   * Seals an immutable, digest-verified ApprovedNovelSnapshot for Process 02.
   */
  async approveProcess01Novel(
    project: NovelProject,
    reviewNotes = ''
  ): Promise<NovelProject> {
    const approved = approveCompleteNovelTransaction(project, reviewNotes);
    const snap = approved.process_architecture?.process_02_source_snapshot;
    if (snap && !this.dataManager.verifySnapshotDigest(snap)) {
      throw new Error('Failed to verify sealed ApprovedNovelSnapshot digest.');
    }
    return this.dataManager.saveProject(approved);
  }

  /**
   * Executes Process 02 (Cinematic Production) independently on an ApprovedNovelSnapshot.
   */
  async executeProcess02(
    project: NovelProject,
    options: AutomatedPipelineOptions = {}
  ): Promise<AutomatedPipelineResult> {
    const projectId = project.project.project_id;
    const isResume = Boolean(options.resumeFromCheckpoint);
    const persistedProject = await this.dataManager.getProject(projectId);
    if (!persistedProject) {
      throw new Error(`Process 02 project "${projectId}" is no longer available in local storage.`);
    }
    const gate = await this.canStartProcess(persistedProject, 'process_02', isResume, options.chapterId);
    if (!gate.allowed) {
      throw new Error(gate.reason);
    }

    const scheduled = this.taskScheduler.enqueue<AutomatedPipelineResult>({
      name: isResume
        ? 'Process 02 Resume (Cinematic Production)'
        : 'Process 02 Start (Cinematic Production)',
      projectId,
      priority: 'high',
      mode: 'sequential',
      recoverable: true,
      checkpointTag: 'process_02',
      execute: async (ctx) => {
        const latestProject = await this.dataManager.getProject(projectId);
        if (!latestProject) {
          throw new Error(`Process 02 project "${projectId}" disappeared before execution.`);
        }
        const latestGate = await this.canStartProcess(
          latestProject,
          'process_02',
          isResume,
          options.chapterId
        );
        if (!latestGate.allowed) {
          throw new Error(latestGate.reason);
        }
        const { runCinematicProductionPipeline } = await import('../autoPipeline');
        const result = await runCinematicProductionPipeline(latestProject, {
          ...options,
          onProgress: async (event, snapshot) => {
            await ctx.yieldToMainThread();
            if (options.onProgress) {
              await options.onProgress(event, snapshot);
            }
          },
        });
        await this.dataManager.saveProject(result.project);
        return result;
      },
    });

    return scheduled.promise;
  }

  async pauseProcess(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const updated = await this.checkpointEngine.pauseWithCheckpoint(project, processKind, reasonTask);
    return this.dataManager.saveProject(updated);
  }

  async cancelProcess(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const updated = await this.checkpointEngine.cancelPreservingProgress(project, processKind, reasonTask);
    this.taskScheduler.cancelProjectTasks(project.project.project_id);
    return this.dataManager.saveProject(updated);
  }
}
