import type {
  ApprovedNovelSnapshot,
  CanonicalProcessStatus,
  ChapterRecord,
  CharacterRecord,
  CinematicIntelligenceData,
  NotificationStageId,
  NovelProject,
  ProcessExecutionState,
  ProcessKind,
  ProductionCheckpoint,
  SceneRecord,
  ShotRecord,
  StoryBible,
  WorldBible,
} from './types_reexports';

export type {
  ApprovedNovelSnapshot,
  AutomatedPipelineOptions,
  AutomatedPipelineResult,
  CanonicalProcessStatus,
  ChapterRecord,
  CharacterRecord,
  CinematicIntelligenceData,
  NotificationStageId,
  NovelProject,
  ProcessExecutionState,
  ProcessKind,
  ProductionCheckpoint,
  SceneRecord,
  ShotRecord,
  StoryBible,
  VisualStyleConfig,
  WorldBible,
} from './types_reexports';

export type HardwareThermalState = 'nominal' | 'fair' | 'serious' | 'critical';
export type ThrottleLevel = 'normal' | 'moderate' | 'constrained' | 'critical';

export interface HardwareTargetProfile {
  readonly socModel: 'Snapdragon 8 Elite Gen 5';
  readonly osTarget: 'Android 16';
  readonly totalSystemRamMb: 12288;
  readonly totalInternalStorageGb: 264;
  /**
   * Conservative per-app memory budget (never assumes full 12GB RAM is available).
   */
  readonly softHeapBudgetMb: number;
  readonly hardHeapBudgetMb: number;
  readonly maxCacheMemoryMb: number;
  readonly maxStorageReserveMb: number;
  readonly defaultConcurrencyLimit: number;
}

export interface TelemetrySample {
  runtime: 'node' | 'browser' | 'android-webview';
  usedHeapMb: number;
  heapLimitMb: number;
  freeSystemRamMb: number;
  totalSystemRamMb: number;
  cpuCores: number;
  freeStorageMb: number;
  batteryLevelPercent: number | null;
  isCharging: boolean | null;
  thermalState: HardwareThermalState;
  sampledAt: string;
}

export interface ExecutionProfile {
  throttleLevel: ThrottleLevel;
  concurrencyLimit: number;
  yieldIntervalMs: number;
  recommendedCacheLimitMb: number;
  allowBackgroundTasks: boolean;
  shouldPauseNonEssential: boolean;
  memoryPressureRatio: number;
  reasons: string[];
}

export type ThrottleControlMode = 'auto' | ThrottleLevel;

export interface LocalResourceControls {
  workerConcurrency: number;
  throttleMode: ThrottleControlMode;
  softHeapBudgetMb: number;
  hardHeapBudgetMb: number;
  cacheLimitMb: number;
  allowBackgroundTasks: boolean;
  backgroundConcurrencyCap: number;
  pauseBackgroundOnLowBattery: boolean;
}

export interface LocalResourceControlsValidation {
  valid: boolean;
  errors: string[];
  normalized: LocalResourceControls;
}

export interface LocalStorageStatsInfo {
  data_dir: string;
  db_bytes: number;
  backups_count: number;
  backups_bytes: number;
  projects_count: number;
}

export interface ResourceHealthSnapshot {
  hardwareTarget: HardwareTargetProfile;
  telemetry: TelemetrySample;
  executionProfile: ExecutionProfile;
}

export type TelemetrySampler = () => Promise<TelemetrySample> | TelemetrySample;

// ============================================================================
// CACHE MANAGER TYPES
// ============================================================================

export type CacheNamespace =
  | 'continuity_audit'
  | 'prompt_preview'
  | 'novel_digest'
  | 'scene_shot_index'
  | 'derived_metadata';

export interface CacheEntryMetadata {
  key: string;
  namespace: CacheNamespace;
  projectId: string | null;
  sizeBytes: number;
  createdAtMs: number;
  lastAccessedAtMs: number;
  expiresAtMs: number;
}

export interface CacheStats {
  entriesCount: number;
  usedBytes: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
  protectedRejections: number;
}

// ============================================================================
// TASK SCHEDULER TYPES
// ============================================================================

export type TaskPriority = 'critical' | 'high' | 'normal' | 'background';
export type TaskExecutionMode = 'sequential' | 'parallel';
export type ScheduledTaskStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'recovered';

export interface TaskExecutionContext {
  taskId: string;
  signal: AbortSignal;
  yieldToMainThread: () => Promise<void>;
  reportProgress: (percent: number, message?: string) => void;
}

export interface ScheduledTaskDescriptor<T = unknown> {
  taskId?: string;
  name: string;
  projectId?: string;
  priority?: TaskPriority;
  mode?: TaskExecutionMode;
  recoverable?: boolean;
  checkpointTag?: string;
  execute: (ctx: TaskExecutionContext) => Promise<T>;
}

export interface ScheduledTaskRecord {
  taskId: string;
  name: string;
  projectId: string | null;
  priority: TaskPriority;
  mode: TaskExecutionMode;
  status: ScheduledTaskStatus;
  progressPercent: number;
  progressMessage: string | null;
  recoverable: boolean;
  checkpointTag: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
}

export interface SchedulerStats {
  isPaused: boolean;
  activeCount: number;
  queuedCount: number;
  completedCount: number;
  cancelledCount: number;
  failedCount: number;
  concurrencyCap: number;
}

// ============================================================================
// PROJECT & DATA MANAGER + ROLLBACK TYPES
// ============================================================================

export interface LocalProjectRepository {
  getProject(projectId: string): Promise<NovelProject | null>;
  saveProject(project: NovelProject): Promise<NovelProject>;
  listProjects(): Promise<NovelProject[]>;
}

export interface ProjectDomainSlices {
  projectId: string;
  title: string;
  storyBible: StoryBible;
  characters: CharacterRecord[];
  world: WorldBible;
  chapters: ChapterRecord[];
  scenes: SceneRecord[];
  shots: ShotRecord[];
  cinematicIntelligence: CinematicIntelligenceData | null;
  process01Run: ProcessExecutionState;
  process02Run: ProcessExecutionState;
  approvedSnapshot: ApprovedNovelSnapshot | null;
}

export interface RollbackPoint {
  rollbackId: string;
  projectId: string;
  label: string;
  createdAt: string;
  novelDigest: string;
  chaptersCount: number;
  scenesCount: number;
  shotsCount: number;
  snapshot: NovelProject;
}

export interface ProjectIntegrityReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

// ============================================================================
// PROMPT ASSEMBLY ENGINE TYPES
// ============================================================================

export type PromptTemplateKind =
  | 'box1_first_frame'
  | 'box2_last_frame'
  | 'box3_motion_cinematic'
  | 'story_bible_context'
  | 'screenplay_scene_cue';

export interface PromptTemplate {
  templateId: string;
  kind: PromptTemplateKind;
  name: string;
  version: number;
  templateBody: string;
  updatedAt: string;
  isCustom: boolean;
}

export interface PromptAssemblyVersion {
  versionId: string;
  targetId: string; // e.g. shot_id or project_id
  kind: PromptTemplateKind | 'shot_three_boxes';
  templateVersion: number;
  assembledAt: string;
  styleSignature: string;
  content: string;
  boxes?: {
    box1FirstFrame: string;
    box2LastFrame: string;
    box3CompleteMotionAndCinematic: string;
  };
}

export interface AssembledProjectPromptsPackage {
  projectId: string;
  assembledAt: string;
  styleSummary: string;
  shotCount: number;
  promptBoxesCount: number;
  shots: Array<{
    shotId: string;
    sceneId: string;
    shotNumber: number;
    box1FirstFrame: string;
    box2LastFrame: string;
    box3CompleteMotionAndCinematic: string;
    versionId: string;
  }>;
}

// ============================================================================
// RULE-BASED CONTINUITY CHECKER TYPES
// ============================================================================

export type ContinuityRuleSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export type ContinuityAuditCategory =
  | 'character_consistency'
  | 'world_consistency'
  | 'character_position'
  | 'scene_location'
  | 'timeline_sequence'
  | 'action_continuity'
  | 'camera_transition'
  | 'shot_sequence'
  | 'prompt_completeness'
  | 'snapshot_integrity';

export type ContinuityNavigationSection =
  | 'architect'
  | 'novel'
  | 'bible'
  | 'screenplay'
  | 'scenes'
  | 'shots';

export interface ContinuityAuditFinding {
  findingId: string;
  category: ContinuityAuditCategory;
  severity: ContinuityRuleSeverity;
  code: string;
  targetId: string;
  message: string;
  suggestion: string;
  navigationSection?: ContinuityNavigationSection;
  sceneId?: string;
}

export interface ContinuityAuditReport {
  projectId: string;
  auditedAt: string;
  passed: boolean;
  score: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  findings: ContinuityAuditFinding[];
}

// ============================================================================
// CHECKPOINT & RECOVERY ENGINE TYPES
// ============================================================================

export interface CheckpointResumePlan {
  processKind: ProcessKind;
  canResume: boolean;
  reason: string;
  checkpointId: string | null;
  resumeFromStageId: NotificationStageId | null;
  resumeFromStageNumber: number;
  completedStageIds: NotificationStageId[];
  completedPartKeys: string[];
  completedSceneIds: string[];
  completedShotIds: string[];
}

// ============================================================================
// WORKFLOW ENGINE & LOCAL PROCESSING ENGINE TYPES
// ============================================================================

export interface WorkflowGateCheck {
  allowed: boolean;
  reason: string;
  processKind: ProcessKind;
  currentStatus: CanonicalProcessStatus;
}

export interface LocalEngineStatusReport {
  mode: 'LOCAL_FIRST_ONLY';
  cloudAiStatus: 'INACTIVE_LOCAL_ONLY';
  resourceHealth: ResourceHealthSnapshot;
  resourceControls: LocalResourceControls;
  cacheStats: CacheStats;
  schedulerStats: SchedulerStats;
  recentTasks: ScheduledTaskRecord[];
  activeRuns: Array<{
    projectId: string;
    processKind: ProcessKind;
    runId: string | null;
    status: CanonicalProcessStatus;
  }>;
  storage?: LocalStorageStatsInfo;
}

// ============================================================================
// 6-LAYER STORY MEMORY AUDIT & INTERNAL STAGE WORKSPACE INSPECTORS
// ============================================================================

export type MemoryLayerAuditStatus = 'pass' | 'warning' | 'failed';

export interface MemoryLayerIssue {
  code: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  message: string;
}

export interface MemoryLayerAuditItem {
  layerNumber: 1 | 2 | 3 | 4 | 5 | 6;
  layerKey:
    | 'project_memory'
    | 'permanent_story_memory'
    | 'dynamic_story_memory'
    | 'narrative_memory'
    | 'visual_continuity_memory'
    | 'approval_version_memory';
  title: string;
  status: MemoryLayerAuditStatus;
  recordCount: number;
  summary: string;
  highlights: string[];
  issues: MemoryLayerIssue[];
}

export interface SixLayerMemoryAuditReport {
  projectId: string;
  memoryVersion: number;
  auditedAt: string;
  overallStatus: MemoryLayerAuditStatus;
  criticalCount: number;
  warningCount: number;
  layers: MemoryLayerAuditItem[];
}

export type InternalWorkspaceId =
  | 'architect'
  | 'novel'
  | 'bible'
  | 'screenplay'
  | 'scenes'
  | 'shots';

export type WorkspaceEditPermission = 'editable' | 'guarded_editable' | 'read_only';

export interface InternalWorkspaceRecordPreview {
  id: string;
  label: string;
  detail: string;
  readOnly: boolean;
}

export interface InternalWorkspaceSummary {
  id: InternalWorkspaceId;
  title: string;
  shortDescription: string;
  recordCountLabel: string;
  totalRecords: number;
  editPermission: WorkspaceEditPermission;
  editPermissionReason: string;
  readOnlyFields: string[];
  editableFields: string[];
  previews: InternalWorkspaceRecordPreview[];
}

export interface DownstreamEditImpact {
  requiresConfirmation: boolean;
  blockedReadOnly: boolean;
  blockReason: string | null;
  impactSummary: string;
  affectedRecords: string[];
}
