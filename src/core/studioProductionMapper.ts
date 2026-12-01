import type {
  AutomationRunState,
  CanonicalProcessStatus,
  NotificationStageId,
  NovelProject,
  ProcessExecutionState,
  ProcessKind,
  ProductionRunStatus,
  WorkflowNotificationEvent,
} from './types';

export type StudioStageKey =
  | 'story_development'
  | 'novel_generation'
  | 'screenplay_production'
  | 'scene_shot_design'
  | 'cinematic_prompt_creation'
  | 'quality_validation'
  | 'final_output';

export type StudioVisualStatus =
  | 'pending'
  | 'active'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed'
  | 'blocked';

export type CanonicalProductionStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'FAILED'
  | 'BLOCKED';

export interface StudioChecklistItem {
  id: string;
  label: string;
  mappedStageId: NotificationStageId;
  status: StudioVisualStatus;
}

export interface StudioStageSnapshot {
  key: StudioStageKey;
  stageNumber: number;
  displayNumber: string;
  title: string;
  activeHeadline: string;
  activeDescription: string;
  environmentTitle: string;
  environmentSubtitle: string;
  status: StudioVisualStatus;
  weight: number;
  mappedBackendStageIds: NotificationStageId[];
  checklist: StudioChecklistItem[];
}

export interface StudioProductionSnapshot {
  overallStatus: ProductionRunStatus;
  productionStatusLabel: CanonicalProductionStatus | CanonicalProcessStatus;
  processKind?: ProcessKind;
  runId?: string | null;
  progressPercent: number;
  stages: StudioStageSnapshot[];
  activeStage: StudioStageSnapshot;
  activeStageIndex: number;
  directorStatusLabel: string;
  estimatedTimeText: string;
  isCompleteRevealReady: boolean;
  isAwaitingUserApproval?: boolean;
  failureMessage: string | null;
  autoRepairsCount: number;
  pausedAt: string | null;
  cancelledAt: string | null;
  currentShotNumber: number | null;
  currentTask: string | null;
  lastCompletedStageLabel: string | null;
  checkpointId: string | null;
  checkpointSavedAt: string | null;
  pauseCount: number;
  generatedSummary: {
    chaptersCount: number;
    scenesCount: number;
    shotsCount: number;
  };
}

interface StudioStageBlueprint {
  key: StudioStageKey;
  stageNumber: number;
  title: string;
  activeHeadline: string;
  activeDescription: string;
  environmentTitle: string;
  environmentSubtitle: string;
  weight: number;
  checklistSpecs: Array<{
    id: string;
    label: string;
    mappedStageId: NotificationStageId;
  }>;
}

export const STUDIO_STAGE_BLUEPRINTS: StudioStageBlueprint[] = [
  {
    key: 'story_development',
    stageNumber: 1,
    title: 'Story Development',
    activeHeadline: 'Developing Story Concept...',
    activeDescription:
      'AI is interpreting your premise, establishing core characters, and structuring the complete story blueprint.',
    environmentTitle: "Writers' Room & Study",
    environmentSubtitle: 'Premise Analysis & Story Architecture',
    weight: 15,
    checklistSpecs: [
      {
        id: 'task_input',
        label: 'Analyzing user story input and creative intent',
        mappedStageId: 'analyzing_user_input',
      },
      {
        id: 'task_concept',
        label: 'Developing dramatic concept, logline, and tone',
        mappedStageId: 'developing_story_concept',
      },
      {
        id: 'task_structure',
        label: 'Building narrative arc, cast, and chapter outline',
        mappedStageId: 'building_story_structure',
      },
    ],
  },
  {
    key: 'novel_generation',
    stageNumber: 2,
    title: 'Novel Generation',
    activeHeadline: 'Writing Your Burmese Novel...',
    activeDescription:
      'AI is authoring literary prose chapter by chapter while verifying continuity and locking the Story Bible.',
    environmentTitle: 'Literary Manuscript Desk',
    environmentSubtitle: 'Long-Form Burmese Prose & Continuity Memory',
    weight: 20,
    checklistSpecs: [
      {
        id: 'task_novel',
        label: 'Generating Burmese novel chapters part by part',
        mappedStageId: 'generating_novel',
      },
      {
        id: 'task_continuity',
        label: 'Checking character consistency and story continuity',
        mappedStageId: 'checking_story_continuity',
      },
      {
        id: 'task_bible',
        label: 'Creating Story Bible and committing memory states',
        mappedStageId: 'creating_story_bible',
      },
    ],
  },
  {
    key: 'screenplay_production',
    stageNumber: 3,
    title: 'Screenplay Production',
    activeHeadline: 'Creating Your Screenplay...',
    activeDescription:
      'AI is crafting a cinematic screenplay with visual scene headings, dramatic beats, and dialogue cues.',
    environmentTitle: 'Script Supervisor Table',
    environmentSubtitle: 'Literary Adaptation to Screenplay Format',
    weight: 12,
    checklistSpecs: [
      {
        id: 'task_screenplay',
        label: 'Converting approved novel chapters into screenplay',
        mappedStageId: 'converting_novel_into_screenplay',
      },
    ],
  },
  {
    key: 'scene_shot_design',
    stageNumber: 4,
    title: 'Scene & Shot Design',
    activeHeadline: 'Designing Scenes & Shots...',
    activeDescription:
      'AI is breaking down screenplay sequences into dramatic locations, camera angles, lenses, and shot coverage.',
    environmentTitle: "Director's Video Village",
    environmentSubtitle: 'Scene Breakdown & Cinema Camera Coverage',
    weight: 15,
    checklistSpecs: [
      {
        id: 'task_scenes',
        label: 'Breaking down dramatic scenes and lighting cues',
        mappedStageId: 'breaking_down_scenes',
      },
      {
        id: 'task_shots',
        label: 'Breaking down individual cinematic camera shots',
        mappedStageId: 'breaking_down_shots',
      },
    ],
  },
  {
    key: 'cinematic_prompt_creation',
    stageNumber: 5,
    title: 'Cinematic Prompt Creation',
    activeHeadline: 'Crafting Cinematic Prompts...',
    activeDescription:
      'AI is composing First Frame, Last Frame, and Complete Motion & Audio prompts with locked visual continuity.',
    environmentTitle: 'Color & Prompt Finishing Lab',
    environmentSubtitle: 'Visual Continuity & Motion Prompt Engineering',
    weight: 18,
    checklistSpecs: [
      {
        id: 'task_first_frame',
        label: 'Generating First Frame image prompts',
        mappedStageId: 'generating_first_frame_prompts',
      },
      {
        id: 'task_last_frame',
        label: 'Generating Last Frame continuity prompts',
        mappedStageId: 'generating_last_frame_prompts',
      },
      {
        id: 'task_motion',
        label: 'Compiling Complete Motion, Audio & Shot Transition prompts',
        mappedStageId: 'generating_motion_cinematic_prompts',
      },
    ],
  },
  {
    key: 'quality_validation',
    stageNumber: 6,
    title: 'Quality Validation',
    activeHeadline: 'Running Quality Validation...',
    activeDescription:
      'AI is auditing every scene, prompt, and continuity rule before automatically approving valid production outputs.',
    environmentTitle: 'Editorial Review Suite',
    environmentSubtitle: 'Automated Quality Control & Approval Gate',
    weight: 12,
    checklistSpecs: [
      {
        id: 'task_qa',
        label: 'Validating literary, visual & shot-to-shot continuity rules',
        mappedStageId: 'running_ai_quality_validation',
      },
      {
        id: 'task_approve',
        label: 'Automatically approving validated scenes and shots',
        mappedStageId: 'automatically_approving_valid_outputs',
      },
    ],
  },
  {
    key: 'final_output',
    stageNumber: 7,
    title: 'Final Output',
    activeHeadline: 'Preparing Final Production...',
    activeDescription:
      'AI is assembling the verified 3-box Flow AI shot package and complete Burmese novel for direct delivery.',
    environmentTitle: 'Private Screening Room',
    environmentSubtitle: 'Master Production Package & Delivery',
    weight: 8,
    checklistSpecs: [
      {
        id: 'task_package',
        label: 'Preparing final 3-box Flow AI production package',
        mappedStageId: 'preparing_final_production_package',
      },
      {
        id: 'task_ready',
        label: 'Verifying final studio release readiness',
        mappedStageId: 'final_output_ready',
      },
    ],
  },
];

function mapNotificationStatus(status: WorkflowNotificationEvent['status'] | undefined): StudioVisualStatus {
  if (status === 'completed') return 'completed';
  if (status === 'processing') return 'active';
  if (status === 'paused') return 'paused';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'failed') return 'failed';
  if (status === 'blocked') return 'blocked';
  return 'pending';
}

export function getCanonicalProductionStatus(
  status: AutomationRunState['status']
): CanonicalProductionStatus {
  if (status === 'running') return 'RUNNING';
  if (status === 'paused') return 'PAUSED';
  if (status === 'cancelled') return 'CANCELLED';
  if (status === 'completed') return 'COMPLETED';
  if (status === 'failed') return 'FAILED';
  if (status === 'blocked') return 'BLOCKED';
  return 'IDLE';
}

export function formatDurationCompact(totalSeconds: number): string {
  const safe = Math.max(1, Math.round(totalSeconds));
  if (safe < 60) {
    return `~${safe}s remaining`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs > 0 ? `~${mins}m ${secs}s remaining` : `~${mins}m remaining`;
}

export function calculateEstimatedRemainingTime(
  automationRun: AutomationRunState,
  progressPercent: number,
  nowMs: number = Date.now()
): string {
  if (automationRun.status === 'completed' && progressPercent >= 100) {
    return 'Completed';
  }
  if (automationRun.status === 'paused') {
    return 'Paused';
  }
  if (automationRun.status === 'cancelled') {
    return 'Cancelled';
  }
  if (automationRun.status === 'failed' || automationRun.status === 'blocked') {
    return 'Paused on issue';
  }
  if (automationRun.status !== 'running' || !automationRun.started_at) {
    return 'Awaiting start';
  }

  const startedMs = new Date(automationRun.started_at).getTime();
  if (!Number.isFinite(startedMs)) {
    return 'Calculating pace...';
  }

  const completedStagesCount = automationRun.stages.filter((s) => s.status === 'completed').length;
  const elapsedMs = Math.max(0, nowMs - startedMs);

  // Require at least 2 real completed stages and meaningful progress before projecting ETA
  if (completedStagesCount < 2 || progressPercent <= 10 || elapsedMs < 350) {
    return 'Calculating pace...';
  }

  if (progressPercent >= 100) {
    return 'Finalizing...';
  }

  const remainingMs = (elapsedMs * (100 - progressPercent)) / progressPercent;
  return formatDurationCompact(remainingMs / 1000);
}

export function buildStudioProductionSnapshot(
  automationRun: AutomationRunState,
  project?: Pick<NovelProject, 'chapters' | 'scenes' | 'shots'> | null,
  nowMs: number = Date.now()
): StudioProductionSnapshot {
  const stageMap = new Map<NotificationStageId, WorkflowNotificationEvent>();
  for (const st of automationRun.stages) {
    stageMap.set(st.stage_id, st);
  }

  let totalEarnedWeight = 0;

  const stages: StudioStageSnapshot[] = STUDIO_STAGE_BLUEPRINTS.map((bp) => {
    const checklist: StudioChecklistItem[] = bp.checklistSpecs.map((spec) => {
      const evt = stageMap.get(spec.mappedStageId);
      let mapped = mapNotificationStatus(evt?.status);
      if (automationRun.status === 'paused' && mapped === 'active') {
        mapped = 'paused';
      } else if (automationRun.status === 'cancelled' && (mapped === 'active' || mapped === 'paused')) {
        mapped = 'cancelled';
      }
      return {
        id: spec.id,
        label: spec.label,
        mappedStageId: spec.mappedStageId,
        status: mapped,
      };
    });

    const subWeight = bp.weight / checklist.length;
    for (const item of checklist) {
      if (item.status === 'completed') {
        totalEarnedWeight += subWeight;
      } else if (item.status === 'active' || item.status === 'paused' || item.status === 'cancelled') {
        totalEarnedWeight += subWeight * 0.45;
      }
    }

    let status: StudioVisualStatus = 'pending';
    if (checklist.some((c) => c.status === 'failed')) {
      status = 'failed';
    } else if (checklist.some((c) => c.status === 'blocked')) {
      status = 'blocked';
    } else if (checklist.every((c) => c.status === 'completed')) {
      status = 'completed';
    } else if (checklist.some((c) => c.status === 'cancelled')) {
      status = 'cancelled';
    } else if (checklist.some((c) => c.status === 'paused')) {
      status = 'paused';
    } else if (
      checklist.some((c) => c.status === 'active' || c.status === 'completed')
    ) {
      status = automationRun.status === 'paused'
        ? 'paused'
        : automationRun.status === 'cancelled'
        ? 'cancelled'
        : 'active';
    }

    return {
      key: bp.key,
      stageNumber: bp.stageNumber,
      displayNumber: String(bp.stageNumber).padStart(2, '0'),
      title: bp.title,
      activeHeadline: bp.activeHeadline,
      activeDescription: bp.activeDescription,
      environmentTitle: bp.environmentTitle,
      environmentSubtitle: bp.environmentSubtitle,
      status,
      weight: bp.weight,
      mappedBackendStageIds: bp.checklistSpecs.map((c) => c.mappedStageId),
      checklist,
    };
  });

  const finalBackendCompleted =
    stageMap.get('final_output_ready')?.status === 'completed' &&
    automationRun.status === 'completed';

  let progressPercent = Math.round(totalEarnedWeight);
  if (
    (automationRun.status === 'paused' || automationRun.status === 'cancelled') &&
    automationRun.production_checkpoint &&
    Number.isFinite(automationRun.production_checkpoint.progress_percent)
  ) {
    progressPercent = Math.max(
      progressPercent,
      automationRun.production_checkpoint.progress_percent
    );
  }
  if (finalBackendCompleted) {
    progressPercent = 100;
  } else {
    // Never report 100% until final output + quality validation genuinely finish
    progressPercent = Math.min(99, Math.max(0, progressPercent));
  }

  const failedIndex = stages.findIndex((s) => s.status === 'failed' || s.status === 'blocked');
  const activeOrPausedIndex = stages.findIndex(
    (s) => s.status === 'active' || s.status === 'paused' || s.status === 'cancelled'
  );

  let activeStageIndex = 0;
  if (failedIndex >= 0) {
    activeStageIndex = failedIndex;
  } else if (activeOrPausedIndex >= 0) {
    activeStageIndex = activeOrPausedIndex;
  } else if (finalBackendCompleted) {
    activeStageIndex = stages.length - 1;
  } else {
    const lastCompletedIdx = stages.reduce(
      (last, st, idx) => (st.status === 'completed' ? idx : last),
      -1
    );
    activeStageIndex = Math.max(0, lastCompletedIdx);
  }

  const activeStage = stages[activeStageIndex];
  const failedEvent = automationRun.stages.find(
    (s) => s.status === 'failed' || s.status === 'blocked'
  );

  let directorStatusLabel = 'Standby';
  if (automationRun.status === 'running') {
    if (activeStage.key === 'quality_validation') {
      directorStatusLabel = 'Validating Quality...';
    } else if (activeStage.key === 'final_output') {
      directorStatusLabel = 'Mastering Final Package...';
    } else {
      directorStatusLabel = 'In Production...';
    }
  } else if (automationRun.status === 'paused') {
    directorStatusLabel = 'Production Paused';
  } else if (automationRun.status === 'cancelled') {
    directorStatusLabel = 'Production Cancelled';
  } else if (finalBackendCompleted) {
    directorStatusLabel = 'Production Complete';
  } else if (automationRun.status === 'blocked') {
    directorStatusLabel = 'Validation Blocked';
  } else if (automationRun.status === 'failed') {
    directorStatusLabel = 'Production Failed';
  }

  const lastCompletedBackendStage = [...automationRun.stages]
    .reverse()
    .find((s) => s.status === 'completed');

  const checkpoint = automationRun.production_checkpoint ?? null;

  return {
    overallStatus: automationRun.status,
    productionStatusLabel: getCanonicalProductionStatus(automationRun.status),
    progressPercent,
    stages,
    activeStage,
    activeStageIndex,
    directorStatusLabel,
    estimatedTimeText: calculateEstimatedRemainingTime(automationRun, progressPercent, nowMs),
    isCompleteRevealReady: finalBackendCompleted,
    failureMessage: failedEvent?.detail ?? null,
    autoRepairsCount: automationRun.auto_repairs_count,
    pausedAt: automationRun.paused_at ?? checkpoint?.paused_at ?? null,
    cancelledAt: automationRun.cancelled_at ?? checkpoint?.cancelled_at ?? null,
    currentShotNumber: automationRun.current_shot_number ?? checkpoint?.current_shot_number ?? null,
    currentTask: automationRun.current_task ?? checkpoint?.current_task ?? null,
    lastCompletedStageLabel:
      checkpoint?.last_completed_stage_label ?? lastCompletedBackendStage?.label ?? null,
    checkpointId: checkpoint?.checkpoint_id ?? null,
    checkpointSavedAt: checkpoint?.saved_at ?? null,
    pauseCount: automationRun.pause_history?.length ?? 0,
    generatedSummary: {
      chaptersCount: project?.chapters.length ?? 0,
      scenesCount: project?.scenes.length ?? 0,
      shotsCount: project?.shots.length ?? 0,
    },
  };
}

const PROCESS_STAGE_BLUEPRINT_KEYS: Record<ProcessKind, StudioStageKey[]> = {
  process_01: ['story_development', 'novel_generation'],
  process_02: [
    'screenplay_production',
    'scene_shot_design',
    'cinematic_prompt_creation',
    'quality_validation',
    'final_output',
  ],
};

export function buildProcessExecutionSnapshot(
  processRun: ProcessExecutionState,
  project?: Pick<NovelProject, 'chapters' | 'scenes' | 'shots'> | null,
  nowMs: number = Date.now()
): StudioProductionSnapshot {
  const allowedKeys = PROCESS_STAGE_BLUEPRINT_KEYS[processRun.process_kind];
  const blueprints = STUDIO_STAGE_BLUEPRINTS.filter((bp) => allowedKeys.includes(bp.key));
  const stageMap = new Map<NotificationStageId, WorkflowNotificationEvent>();
  for (const st of processRun.stages) {
    stageMap.set(st.stage_id, st);
  }

  const totalBlueprintWeight = blueprints.reduce((sum, bp) => sum + bp.weight, 0) || 1;
  let earnedWeight = 0;

  const stages: StudioStageSnapshot[] = blueprints.map((bp, idx) => {
    const checklist: StudioChecklistItem[] = bp.checklistSpecs.map((spec) => {
      const evt = stageMap.get(spec.mappedStageId);
      let mapped = mapNotificationStatus(evt?.status);
      if (processRun.status === 'PAUSED' && mapped === 'active') {
        mapped = 'paused';
      } else if (processRun.status === 'CANCELLED' && (mapped === 'active' || mapped === 'paused')) {
        mapped = 'cancelled';
      }
      return {
        id: spec.id,
        label: spec.label,
        mappedStageId: spec.mappedStageId,
        status: mapped,
      };
    });

    const subWeight = bp.weight / checklist.length;
    for (const item of checklist) {
      if (item.status === 'completed') {
        earnedWeight += subWeight;
      } else if (item.status === 'active' || item.status === 'paused' || item.status === 'cancelled') {
        earnedWeight += subWeight * 0.45;
      }
    }

    let status: StudioVisualStatus = 'pending';
    if (checklist.some((c) => c.status === 'failed')) {
      status = 'failed';
    } else if (checklist.some((c) => c.status === 'blocked')) {
      status = 'blocked';
    } else if (checklist.every((c) => c.status === 'completed')) {
      status = 'completed';
    } else if (checklist.some((c) => c.status === 'cancelled')) {
      status = 'cancelled';
    } else if (checklist.some((c) => c.status === 'paused')) {
      status = 'paused';
    } else if (checklist.some((c) => c.status === 'active' || c.status === 'completed')) {
      status =
        processRun.status === 'PAUSED'
          ? 'paused'
          : processRun.status === 'CANCELLED'
          ? 'cancelled'
          : 'active';
    }

    const displayNum = idx + 1;
    return {
      key: bp.key,
      stageNumber: displayNum,
      displayNumber: String(displayNum).padStart(2, '0'),
      title: bp.title,
      activeHeadline: bp.activeHeadline,
      activeDescription: bp.activeDescription,
      environmentTitle: bp.environmentTitle,
      environmentSubtitle: bp.environmentSubtitle,
      status,
      weight: bp.weight,
      mappedBackendStageIds: bp.checklistSpecs.map((c) => c.mappedStageId),
      checklist,
    };
  });

  const isAwaitingUserApproval =
    processRun.process_kind === 'process_01' && processRun.status === 'AWAITING_USER_APPROVAL';
  const finalCompleted =
    processRun.status === 'COMPLETED' &&
    (processRun.process_kind === 'process_01' ||
      stageMap.get('final_output_ready')?.status === 'completed');

  let progressPercent = Math.round((earnedWeight / totalBlueprintWeight) * 100);
  if (
    (processRun.status === 'PAUSED' || processRun.status === 'CANCELLED') &&
    processRun.checkpoint &&
    Number.isFinite(processRun.checkpoint.progress_percent)
  ) {
    progressPercent = Math.max(progressPercent, processRun.checkpoint.progress_percent);
  }
  if (finalCompleted || isAwaitingUserApproval) {
    progressPercent = 100;
  } else {
    progressPercent = Math.min(99, Math.max(0, progressPercent));
  }

  const failedIndex = stages.findIndex((s) => s.status === 'failed' || s.status === 'blocked');
  const activeOrPausedIndex = stages.findIndex(
    (s) => s.status === 'active' || s.status === 'paused' || s.status === 'cancelled'
  );
  let activeStageIndex = 0;
  if (failedIndex >= 0) {
    activeStageIndex = failedIndex;
  } else if (activeOrPausedIndex >= 0) {
    activeStageIndex = activeOrPausedIndex;
  } else if (finalCompleted || isAwaitingUserApproval) {
    activeStageIndex = Math.max(0, stages.length - 1);
  } else {
    const lastCompletedIdx = stages.reduce(
      (last, st, idx) => (st.status === 'completed' ? idx : last),
      -1
    );
    activeStageIndex = Math.max(0, lastCompletedIdx);
  }

  const activeStage = stages[activeStageIndex];
  const failedEvent = processRun.stages.find(
    (s) => s.status === 'failed' || s.status === 'blocked'
  );

  const legacyStatus: ProductionRunStatus =
    processRun.status === 'RUNNING'
      ? 'running'
      : processRun.status === 'PAUSED'
      ? 'paused'
      : processRun.status === 'CANCELLED'
      ? 'cancelled'
      : processRun.status === 'COMPLETED'
      ? 'completed'
      : processRun.status === 'ERROR'
      ? failedEvent?.status === 'blocked'
        ? 'blocked'
        : 'failed'
      : isAwaitingUserApproval
      ? 'paused'
      : 'idle';

  let directorStatusLabel = 'Standby';
  if (processRun.status === 'RUNNING') {
    directorStatusLabel =
      processRun.process_kind === 'process_01'
        ? 'Writing Novel & Story Bible...'
        : activeStage.key === 'quality_validation'
        ? 'Validating Quality...'
        : activeStage.key === 'final_output'
        ? 'Mastering Final Package...'
        : 'In Cinematic Production...';
  } else if (isAwaitingUserApproval) {
    directorStatusLabel = 'Awaiting Human Approval';
  } else if (processRun.status === 'PAUSED') {
    directorStatusLabel =
      processRun.process_kind === 'process_01' ? 'Process 01 Paused' : 'Process 02 Paused';
  } else if (processRun.status === 'CANCELLED') {
    directorStatusLabel =
      processRun.process_kind === 'process_01' ? 'Process 01 Cancelled' : 'Process 02 Cancelled';
  } else if (finalCompleted) {
    directorStatusLabel =
      processRun.process_kind === 'process_01' ? 'Novel Approved' : 'Final Output Ready';
  } else if (processRun.status === 'ERROR') {
    directorStatusLabel =
      failedEvent?.status === 'blocked' ? 'Validation Blocked' : 'Process Halted';
  }

  const fakeRunForEta: AutomationRunState = {
    run_id: processRun.run_id,
    status: legacyStatus,
    started_at: processRun.started_at,
    completed_at: processRun.completed_at,
    paused_at: processRun.paused_at,
    resumed_at: processRun.resumed_at,
    cancelled_at: processRun.cancelled_at,
    current_stage_id: processRun.current_stage_id,
    current_stage_number: processRun.current_stage_number,
    current_shot_number: processRun.current_shot_number,
    current_task: processRun.current_task,
    last_completed_stage_id: processRun.last_completed_stage_id,
    total_stages: processRun.total_stages,
    stages: processRun.stages,
    issues: processRun.issues,
    auto_repairs_count: processRun.auto_repairs_count,
    pause_history: processRun.pause_history,
    production_checkpoint: processRun.checkpoint,
  };

  const estimatedTimeText = isAwaitingUserApproval
    ? 'Ready for Review'
    : calculateEstimatedRemainingTime(fakeRunForEta, progressPercent, nowMs);

  const lastCompletedBackendStage = [...processRun.stages]
    .reverse()
    .find((s) => s.status === 'completed');
  const checkpoint = processRun.checkpoint ?? null;

  return {
    overallStatus: legacyStatus,
    productionStatusLabel: processRun.status,
    processKind: processRun.process_kind,
    runId: processRun.run_id,
    progressPercent,
    stages,
    activeStage,
    activeStageIndex,
    directorStatusLabel,
    estimatedTimeText,
    isCompleteRevealReady:
      processRun.process_kind === 'process_02' && finalCompleted,
    isAwaitingUserApproval,
    failureMessage: processRun.error_message || failedEvent?.detail || null,
    autoRepairsCount: processRun.auto_repairs_count,
    pausedAt: processRun.paused_at ?? checkpoint?.paused_at ?? null,
    cancelledAt: processRun.cancelled_at ?? checkpoint?.cancelled_at ?? null,
    currentShotNumber: processRun.current_shot_number ?? checkpoint?.current_shot_number ?? null,
    currentTask: processRun.current_task ?? checkpoint?.current_task ?? null,
    lastCompletedStageLabel:
      checkpoint?.last_completed_stage_label ?? lastCompletedBackendStage?.label ?? null,
    checkpointId: checkpoint?.checkpoint_id ?? null,
    checkpointSavedAt: checkpoint?.saved_at ?? null,
    pauseCount: processRun.pause_history?.length ?? 0,
    generatedSummary: {
      chaptersCount: project?.chapters.length ?? 0,
      scenesCount: project?.scenes.length ?? 0,
      shotsCount: project?.shots.length ?? 0,
    },
  };
}
