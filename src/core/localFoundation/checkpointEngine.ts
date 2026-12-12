import { getStageDefinitionsForProcess } from '../notificationStages';
import { getProcessExecutionState, normalizeTwoStageProcessRecord } from '../twoStageProcess';
import type {
  CheckpointResumePlan,
  NovelProject,
  ProcessKind,
  ProductionCheckpoint,
} from './types';

export class CheckpointRecoveryEngine {
  /**
   * Inspects a project's process state and builds a deterministic resume plan
   * skipping already-completed stages, parts, scenes, and shots.
   */
  planResume(project: NovelProject, processKind: ProcessKind): CheckpointResumePlan {
    const run = getProcessExecutionState(project, processKind);
    const label = processKind === 'process_01' ? 'Process 01' : 'Process 02';

    if (run.status === 'CANCELLED' && !run.checkpoint) {
      return {
        processKind,
        canResume: false,
        reason: `${label} run was cancelled before any checkpoint was saved. Start a fresh run.`,
        checkpointId: null,
        resumeFromStageId: null,
        resumeFromStageNumber: 0,
        completedStageIds: [],
        completedPartKeys: [],
        completedSceneIds: [],
        completedShotIds: [],
      };
    }

    if (run.status === 'COMPLETED') {
      return {
        processKind,
        canResume: false,
        reason: `${label} has already completed.`,
        checkpointId: run.checkpoint?.checkpoint_id ?? null,
        resumeFromStageId: null,
        resumeFromStageNumber: run.total_stages,
        completedStageIds: run.stages.filter((s) => s.status === 'completed').map((s) => s.stage_id),
        completedPartKeys: run.checkpoint?.completed_part_keys ?? [],
        completedSceneIds: run.checkpoint?.completed_shot_scene_ids ?? [],
        completedShotIds: run.checkpoint?.completed_motion_shot_ids ?? [],
      };
    }

    if (run.status === 'AWAITING_USER_APPROVAL') {
      return {
        processKind,
        canResume: false,
        reason: `${label} is waiting for explicit user approval in Full Novel Review.`,
        checkpointId: run.checkpoint?.checkpoint_id ?? null,
        resumeFromStageId: null,
        resumeFromStageNumber: run.current_stage_number,
        completedStageIds: run.stages.filter((s) => s.status === 'completed').map((s) => s.stage_id),
        completedPartKeys: run.checkpoint?.completed_part_keys ?? [],
        completedSceneIds: run.checkpoint?.completed_shot_scene_ids ?? [],
        completedShotIds: run.checkpoint?.completed_motion_shot_ids ?? [],
      };
    }

    const cp = run.checkpoint;
    if (!cp) {
      return {
        processKind,
        canResume: false,
        reason: `No checkpoint has been recorded yet for ${label}.`,
        checkpointId: null,
        resumeFromStageId: null,
        resumeFromStageNumber: 0,
        completedStageIds: [],
        completedPartKeys: [],
        completedSceneIds: [],
        completedShotIds: [],
      };
    }

    const expectedStages = getStageDefinitionsForProcess(processKind);
    const completedSet = new Set(cp.completed_stage_ids);
    const nextStage =
      expectedStages.find((def) => !completedSet.has(def.stage_id)) ??
      expectedStages.find((def) => def.stage_id === cp.current_stage_id) ??
      expectedStages[0];

    return {
      processKind,
      canResume: true,
      reason: `Checkpoint ${cp.checkpoint_id} valid — ready to resume at Stage ${nextStage.stage_number} (${nextStage.label}).`,
      checkpointId: cp.checkpoint_id,
      resumeFromStageId: nextStage.stage_id,
      resumeFromStageNumber: nextStage.stage_number,
      completedStageIds: [...cp.completed_stage_ids],
      completedPartKeys: [...cp.completed_part_keys],
      completedSceneIds: [...cp.completed_shot_scene_ids],
      completedShotIds: [...cp.completed_motion_shot_ids],
    };
  }

  validateCheckpoint(checkpoint: ProductionCheckpoint | null | undefined): {
    valid: boolean;
    reason: string;
  } {
    if (!checkpoint) {
      return { valid: false, reason: 'Checkpoint is missing.' };
    }
    if (!checkpoint.checkpoint_id?.trim()) {
      return { valid: false, reason: 'Checkpoint ID is empty.' };
    }
    if (!Array.isArray(checkpoint.completed_stage_ids)) {
      return { valid: false, reason: 'Checkpoint completed_stage_ids is malformed.' };
    }
    return { valid: true, reason: 'Checkpoint validated cleanly.' };
  }

  async pauseWithCheckpoint(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const { pauseProcessRunInProject } = await import('../autoPipeline');
    return pauseProcessRunInProject(
      project,
      processKind,
      reasonTask ? { currentTask: reasonTask } : undefined
    );
  }

  async cancelPreservingProgress(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const { cancelProcessRunInProject } = await import('../autoPipeline');
    return cancelProcessRunInProject(
      project,
      processKind,
      reasonTask ? { currentTask: reasonTask } : undefined
    );
  }

  getLatestCheckpoint(
    project: NovelProject,
    processKind: ProcessKind
  ): ProductionCheckpoint | null {
    const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
    const run = processKind === 'process_01' ? arch.process_01_run : arch.process_02_run;
    return run?.checkpoint ? structuredClone(run.checkpoint) : null;
  }
}
