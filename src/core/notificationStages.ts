import type {
  AutomationRunState,
  CanonicalProcessStatus,
  NotificationStageId,
  ProcessExecutionState,
  ProcessKind,
  ProductionRunStatus,
} from './types';

export interface NotificationStageDefinition {
  stage_id: NotificationStageId;
  stage_number: number;
  label: string;
}

export const PROCESS_01_STAGES: NotificationStageDefinition[] = [
  { stage_id: 'analyzing_user_input', stage_number: 1, label: 'Analyzing User Input' },
  { stage_id: 'developing_story_concept', stage_number: 2, label: 'Developing Story Concept' },
  { stage_id: 'building_story_structure', stage_number: 3, label: 'Building Story Structure' },
  { stage_id: 'generating_novel', stage_number: 4, label: 'Generating Complete Novel' },
  { stage_id: 'checking_story_continuity', stage_number: 5, label: 'Checking Story Continuity' },
  { stage_id: 'creating_story_bible', stage_number: 6, label: 'Creating Story Bible' },
];

export const PROCESS_02_STAGES: NotificationStageDefinition[] = [
  {
    stage_id: 'converting_novel_into_screenplay',
    stage_number: 7,
    label: 'Converting Novel into Screenplay',
  },
  { stage_id: 'breaking_down_scenes', stage_number: 8, label: 'Breaking Down Scenes' },
  { stage_id: 'breaking_down_shots', stage_number: 9, label: 'Breaking Down Shots' },
  {
    stage_id: 'generating_first_frame_prompts',
    stage_number: 10,
    label: 'Generating First Frame Prompts',
  },
  {
    stage_id: 'generating_last_frame_prompts',
    stage_number: 11,
    label: 'Generating Last Frame Prompts',
  },
  {
    stage_id: 'generating_motion_cinematic_prompts',
    stage_number: 12,
    label: 'Generating Motion & Cinematic Prompts',
  },
  {
    stage_id: 'running_ai_quality_validation',
    stage_number: 13,
    label: 'Running AI Quality Validation',
  },
  {
    stage_id: 'automatically_approving_valid_outputs',
    stage_number: 14,
    label: 'Automatically Approving Valid Outputs',
  },
  {
    stage_id: 'preparing_final_production_package',
    stage_number: 15,
    label: 'Preparing Final Production Package',
  },
  { stage_id: 'final_output_ready', stage_number: 16, label: 'Final Output Ready' },
];

export const NOTIFICATION_STAGES: NotificationStageDefinition[] = [
  ...PROCESS_01_STAGES,
  ...PROCESS_02_STAGES,
];

export function getStageDefinitionsForProcess(kind: ProcessKind): NotificationStageDefinition[] {
  return kind === 'process_01' ? PROCESS_01_STAGES : PROCESS_02_STAGES;
}

export function createDefaultProcessExecutionState(
  kind: ProcessKind,
  timestamp = new Date().toISOString()
): ProcessExecutionState {
  const defs = getStageDefinitionsForProcess(kind);
  return {
    process_kind: kind,
    run_id: null,
    status: 'IDLE',
    progress_percent: 0,
    current_stage_id: null,
    current_stage_number: 0,
    current_shot_number: null,
    current_task: null,
    last_completed_stage_id: null,
    total_stages: defs.length,
    stages: defs.map((def) => ({
      id: `${kind.toUpperCase()}_STAGE_${String(def.stage_number).padStart(2, '0')}`,
      stage_id: def.stage_id,
      stage_number: def.stage_number,
      label: def.label,
      status: 'pending',
      detail: 'Waiting in pipeline queue',
      timestamp,
      acknowledged: false,
    })),
    issues: [],
    auto_repairs_count: 0,
    started_at: null,
    paused_at: null,
    resumed_at: null,
    cancelled_at: null,
    completed_at: null,
    error_message: null,
    checkpoint: null,
    pause_history: [],
    execution_history: [],
    ...(kind === 'process_02'
      ? {
          source_novel_snapshot_id: null,
          source_novel_version_id: null,
          selected_chapter_id: null,
          selected_chapter_number: null,
          selected_chapter_title: null,
        }
      : {}),
  };
}

export function createDefaultAutomationRun(timestamp = new Date().toISOString()): AutomationRunState {
  return {
    run_id: null,
    status: 'idle',
    started_at: null,
    completed_at: null,
    paused_at: null,
    resumed_at: null,
    cancelled_at: null,
    current_stage_id: null,
    current_stage_number: 0,
    current_shot_number: null,
    current_task: null,
    last_completed_stage_id: null,
    total_stages: NOTIFICATION_STAGES.length,
    stages: NOTIFICATION_STAGES.map((def) => ({
      id: `STAGE_${String(def.stage_number).padStart(2, '0')}`,
      stage_id: def.stage_id,
      stage_number: def.stage_number,
      label: def.label,
      status: 'pending',
      detail: 'Waiting in pipeline queue',
      timestamp,
      acknowledged: false,
    })),
    issues: [],
    auto_repairs_count: 0,
    pause_history: [],
    production_checkpoint: null,
  };
}

const VALID_STATUS_TRANSITIONS: Record<CanonicalProcessStatus, CanonicalProcessStatus[]> = {
  IDLE: ['IDLE', 'RUNNING', 'AWAITING_USER_APPROVAL', 'COMPLETED', 'ERROR'],
  RUNNING: ['RUNNING', 'PAUSED', 'AWAITING_USER_APPROVAL', 'CANCELLED', 'COMPLETED', 'ERROR'],
  PAUSED: ['PAUSED', 'RUNNING', 'AWAITING_USER_APPROVAL', 'CANCELLED', 'ERROR'],
  AWAITING_USER_APPROVAL: [
    'AWAITING_USER_APPROVAL',
    'COMPLETED',
    'RUNNING',
    'PAUSED',
    'CANCELLED',
    'ERROR',
  ],
  CANCELLED: ['CANCELLED', 'RUNNING', 'IDLE'],
  COMPLETED: ['COMPLETED', 'RUNNING', 'AWAITING_USER_APPROVAL', 'PAUSED'],
  ERROR: ['ERROR', 'RUNNING', 'PAUSED', 'CANCELLED', 'IDLE'],
};

export function isValidProcessStatusTransition(
  fromStatus: CanonicalProcessStatus,
  toStatus: CanonicalProcessStatus
): boolean {
  return VALID_STATUS_TRANSITIONS[fromStatus]?.includes(toStatus) ?? false;
}

export function mapCanonicalStatusToLegacyRunStatus(
  status: CanonicalProcessStatus
): ProductionRunStatus {
  switch (status) {
    case 'RUNNING':
      return 'running';
    case 'PAUSED':
      return 'paused';
    case 'CANCELLED':
      return 'cancelled';
    case 'COMPLETED':
      return 'completed';
    case 'AWAITING_USER_APPROVAL':
      return 'paused';
    case 'ERROR':
      return 'failed';
    case 'IDLE':
    default:
      return 'idle';
  }
}

export function mapLegacyRunStatusToCanonical(
  status: ProductionRunStatus | undefined,
  processKind: ProcessKind,
  stagesCompleted = 0,
  totalStages = 6,
  isApproved = false
): CanonicalProcessStatus {
  switch (status) {
    case 'running':
      return 'RUNNING';
    case 'paused':
      return processKind === 'process_01' && stagesCompleted >= totalStages && !isApproved
        ? 'AWAITING_USER_APPROVAL'
        : 'PAUSED';
    case 'cancelled':
      return 'CANCELLED';
    case 'completed':
      if (processKind === 'process_01' && !isApproved) return 'AWAITING_USER_APPROVAL';
      return 'COMPLETED';
    case 'failed':
    case 'blocked':
      return 'ERROR';
    case 'idle':
    default:
      return 'IDLE';
  }
}

