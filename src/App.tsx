import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Clapperboard,
  Compass,
  Database,
  Film,
  FolderOpen,
  KeyRound,
  Layers,
  ListTree,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  allocateId,
  applyPartDraft,
  approvePartTransaction,
  buildNovelExport,
  canConvertChapterToScreenplay,
  canGeneratePart,
  createEmptyProject,
  normalizeProject,
  nowIso,
  updateCinematicIntelligenceTransaction,
  validateSelectedChapterForProcess02,
} from './core/studioEngine';
import {
  canGenerateSingleChapter,
  markChapterGenerationInterruptedOrFailed,
} from './core/chapterGenerationState';
import type {
  ProductionControlAction,
  ProductionControlSignal,
  SingleChapterStreamProgress,
} from './core/autoPipeline';
import { applyShotSequenceTransitionsToTargets } from './core/shotTransitionEngine';
import {
  getActiveAiSelection,
  reconcileActiveAiSelection,
  subscribeActiveAiSelection,
} from './core/ai/activeSelectionStore';
import {
  clearWorkflowHttp400Error,
  registerWorkflowRetryAfterFixHandler,
  workflowLiveStore,
  type WorkflowLiveSnapshot,
} from './core/ai/apiKeyPoolManager';
import {
  AiClientError,
  buildWorkflowErrorDetails,
  createAbortedRequestError,
  createMissingApiKeyError,
} from './core/ai/errors';
import { listVaultKeys } from './core/ai/keyVaultClient';
import {
  attachByokPayload,
  buildByokHeaders,
  ensureStudioS1S5CallBudget,
  getOrCreateStandaloneSessionPool,
  getStudioByokContext,
  requireStudioByokContext,
  resetStudioProviderPools,
  type StudioByokContext,
} from './core/ai/studioAiSession';
import { isNativeAiHttpAvailable } from './core/ai/NativeAiHttpPlugin';
import { isNativeKeyVaultAvailable } from './core/ai/NativeKeyVaultPlugin';
import { mergeStoryIdeaHistory } from './core/storyIdeaContract';
import { SessionEpochGuard } from './core/sessionEpochGuard';
import {
  getAuthSessionEpoch,
  isAuthSessionActive,
  registerAuthTransitionAbortHook,
  shouldPersistNativePipelineResult,
} from './core/authNativeLifecycle';
import {
  executeFetchWithProjectRecovery,
  isProjectNotFoundErrorPayload,
} from './core/projectRecovery';
import {
  getSharedStorageRepository,
  isDualModeNativeEnvironment,
  isNativeStorageAvailable,
  migrateLegacyStorageSafely,
} from './core/storage';
import {
  nativeAcknowledgeNotifications,
  nativeActivateProject,
  nativeApplyConceptNonAiAction,
  nativeApplyIdeaAction,
  nativeApplyPartNonAiAction,
  nativeApplySceneNonAiAction,
  nativeApplyScreenplayAction,
  nativeApplyShotNonAiAction,
  nativeApplySingleChapterAction,
  nativeApproveArchitecture,
  nativeApproveBlueprint,
  nativeApproveChapter,
  nativeCancelProcess,
  nativeClearActiveJob,
  nativeCompleteNovelAction,
  nativeCreateProject,
  nativeDeleteProject,
  nativeExportNovel,
  nativeImportProject,
  nativeLoadSampleProject,
  nativeLoadWorkspaceProjects,
  nativePauseProcess,
  nativeRejectArchitecture,
  nativeRejectBlueprint,
  nativeRejectChapter,
  nativeResetDemoProject,
  nativeSaveProjectPatch,
  nativeUpdateCinematicIntelligence,
  persistProcessCheckpointToRepo,
} from './core/storage/nativeStudioService';
type GenerationBudgetSettings = {
  target_chapter_length_words: number;
  output_token_budget: number;
  context_budget_tokens: number;
  streaming_speed: 'instant' | 'fast' | 'normal' | 'slow';
  retry_policy: 'standard' | 'conservative' | 'no_retry';
  auto_chunk_long_chapters: boolean;
};
const DEFAULT_GENERATION_BUDGET_SETTINGS: GenerationBudgetSettings = {
  target_chapter_length_words: 1500,
  output_token_budget: 6144,
  context_budget_tokens: 18000,
  streaming_speed: 'fast',
  retry_policy: 'standard',
  auto_chunk_long_chapters: true,
};
function normalizeGenerationBudgetSettings(raw?: Partial<GenerationBudgetSettings> | null): GenerationBudgetSettings {
  if (!raw) return { ...DEFAULT_GENERATION_BUDGET_SETTINGS };
  const bounded = (value: unknown, fallback: number, min: number, max: number) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : fallback;
  };
  return {
    target_chapter_length_words: bounded(raw.target_chapter_length_words, DEFAULT_GENERATION_BUDGET_SETTINGS.target_chapter_length_words, 300, 15000),
    output_token_budget: bounded(raw.output_token_budget, DEFAULT_GENERATION_BUDGET_SETTINGS.output_token_budget, 1024, 65536),
    context_budget_tokens: bounded(raw.context_budget_tokens, DEFAULT_GENERATION_BUDGET_SETTINGS.context_budget_tokens, 2000, 200000),
    streaming_speed: raw.streaming_speed && ['instant', 'fast', 'normal', 'slow'].includes(raw.streaming_speed) ? raw.streaming_speed : DEFAULT_GENERATION_BUDGET_SETTINGS.streaming_speed,
    retry_policy: raw.retry_policy && ['standard', 'conservative', 'no_retry'].includes(raw.retry_policy) ? raw.retry_policy : DEFAULT_GENERATION_BUDGET_SETTINGS.retry_policy,
    auto_chunk_long_chapters: typeof raw.auto_chunk_long_chapters === 'boolean' ? raw.auto_chunk_long_chapters : DEFAULT_GENERATION_BUDGET_SETTINGS.auto_chunk_long_chapters,
  };
}

type StudioAiModule = typeof import('./core/ai/studioAiClient');
const loadStudioAiClient = () => import('./core/ai/studioAiClient');
const buildStoryArchitectureDirect: StudioAiModule['buildStoryArchitectureDirect'] = (...args) => loadStudioAiClient().then((m) => m.buildStoryArchitectureDirect(...args));
const convertChapterToScenesDirect: StudioAiModule['convertChapterToScenesDirect'] = (...args) => loadStudioAiClient().then((m) => m.convertChapterToScenesDirect(...args));
const generateNovelPartWithValidationDirect: StudioAiModule['generateNovelPartWithValidationDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateNovelPartWithValidationDirect(...args));
const generateFullStoryBlueprintDirect: StudioAiModule['generateFullStoryBlueprintDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateFullStoryBlueprintDirect(...args));
const generateMacroOutlineDirect: StudioAiModule['generateMacroOutlineDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateMacroOutlineDirect(...args));
const generateShotsForSceneDirect: StudioAiModule['generateShotsForSceneDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateShotsForSceneDirect(...args));
const generateStoryConceptDirect: StudioAiModule['generateStoryConceptDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateStoryConceptDirect(...args));
const generateStoryIdeasDirect: StudioAiModule['generateStoryIdeasDirect'] = (...args) => loadStudioAiClient().then((m) => m.generateStoryIdeasDirect(...args));
const interpretStoryInputDirect: StudioAiModule['interpretStoryInputDirect'] = (...args) => loadStudioAiClient().then((m) => m.interpretStoryInputDirect(...args));
const refineShotPromptsDirect: StudioAiModule['refineShotPromptsDirect'] = (...args) => loadStudioAiClient().then((m) => m.refineShotPromptsDirect(...args));
const revalidateEditedPartDirect: StudioAiModule['revalidateEditedPartDirect'] = (...args) => loadStudioAiClient().then((m) => m.revalidateEditedPartDirect(...args));
const createDirectClientPipelineGenerators = (...args: Parameters<StudioAiModule['createDirectClientPipelineGenerators']>) =>
  loadStudioAiClient().then((m) => m.createDirectClientPipelineGenerators(...args));

type NovelOutlineEngineModule = typeof import('./core/novelOutlineEngine');
const loadNovelOutlineEngine = () => import('./core/novelOutlineEngine');
const applyNovelOutlineDraftToProject = (
  ...args: Parameters<NovelOutlineEngineModule['applyNovelOutlineDraftToProject']>
) => loadNovelOutlineEngine().then((m) => m.applyNovelOutlineDraftToProject(...args));
const mergePage01OptionsIntoProject = (
  ...args: Parameters<NovelOutlineEngineModule['mergePage01OptionsIntoProject']>
) => loadNovelOutlineEngine().then((m) => m.mergePage01OptionsIntoProject(...args));

type StoryBlueprintDraftModule = typeof import('./core/storyBlueprintDraft');
const loadStoryBlueprintDraft = () => import('./core/storyBlueprintDraft');
const applyStoryBlueprintDraftToProject = (
  ...args: Parameters<StoryBlueprintDraftModule['applyStoryBlueprintDraftToProject']>
) => loadStoryBlueprintDraft().then((m) => m.applyStoryBlueprintDraftToProject(...args));
import { applyGeneratedStoryBlueprint } from './core/blueprintEngine';
import type {
  NovelOutlineDraft,
  Page01ToOutlineOptions,
} from './core/novelOutlineEngine';
import type { StoryBlueprintDraft } from './core/storyBlueprintDraft';
import { extractWritingPreferences } from './core/storyStudioConfig';
import type { ActiveAiSelection, WorkflowErrorDetails } from './core/ai/types';
import type { PublicApiKeyMetadata } from './core/apiManager';
import {
  buildBackNavigationDecision,
  buildUrlForSection,
  createNavigationHistoryState,
  getCurrentSection,
  getSectionTitle,
  parseSectionFromLocationSearch,
  pushNavigationEntry,
  type NavigationHistoryState,
  type UnsavedChangesPromptContext,
} from './core/navigationHistory';
import { createDefaultProcessExecutionState } from './core/notificationStages';
import {
  createEmptyTwoStageProcessRecord,
  getProcessExecutionState,
  validateApprovedNovelSnapshotForProcess02,
} from './core/twoStageProcess';
import type {
  ChatGptImportRecord,
  CinematicIntelligenceData,
  LegacyMigrationStatus,
  MyOwnStoryConfig,
  NotificationStageId,
  NovelProject,
  ProcessExecutionState,
  ProcessKind,
  StoryCreationMode,
  StoryIdeaItem,
  StoryInputForm,
  VisualStyleConfig,
  WorkflowNotificationEvent,
} from './core/types';
import { normalizeVisualStyleConfig } from './core/visualStyleConfig';
type WorkspaceInspectorModule = typeof import('./core/localFoundation/workspaceInspector');
const loadWorkspaceInspector = () => import('./core/localFoundation/workspaceInspector');
const evaluateDownstreamEditImpact = (
  ...args: Parameters<WorkspaceInspectorModule['evaluateDownstreamEditImpact']>
): Promise<DownstreamEditImpact> =>
  loadWorkspaceInspector().then((module) => module.evaluateDownstreamEditImpact(...args));
import type {
  ContinuityNavigationSection,
  DownstreamEditImpact,
  InternalWorkspaceId,
} from './core/localFoundation/types';
import {
  recordProductionApiProcessResult,
  upsertProductionStreamingResult,
} from './core/productionResultsStore';
import {
  createWebStreamLogSession,
  recordChapterValidationTestingLogs,
  recordPartValidationTestingLogs,
  recordProcess02ValidationTestingLogs,
  type ServerAiChunkPayload,
  type ServerApiAttemptPayload,
} from './core/productionWebLogger';
import {
  computeSwipeRubberBandOffset,
  evaluateSwipeGesture,
  resolveNavigationSlideDirection,
  resolveSwipeTargetSection,
  shouldIgnoreSwipeTarget,
  type PageSlideDirection,
} from './core/swipeNavigation';
import { BaganAtmosphereBackdrop } from './components/BaganAtmosphereBackdrop';
import { type StudioSection } from './components/DashboardPanel';
import { StoryPipelineV2Panel } from './features/storyPipelineV2/StoryPipelineV2Panel';
import { V2StudioShell } from './features/storyPipelineV2/V2StudioShell';
import { createV2StudioRunMutex } from './features/storyPipelineV2/v2StandaloneController';
import { runV2S1S5Orchestration } from './features/storyPipelineV2/v2S1S5Orchestrator';
import type { V2PipelineRecord } from './core/types';
import type { ProcessCheckpointRecord } from './core/storage/StorageRepository';
import type { PipelineV2Stage, PipelineV2StageInput } from './features/storyPipelineV2/StoryPipelineV2Panel';
import type { PipelineV2ViewData } from './features/storyPipelineV2/pipelineV2Types';
import { createV1ByokGenerateRaw, createStage1NoArgGenerateRaw, generateAndValidateStagePrompt } from './features/storyPipelineV2/v1ByokGenerateRaw';
import { buildStage1IdeaPrompt, generateStage1Idea, type Stage1IdeaInput } from './core/stage1IdeaEngine';
import { generateStage2Outline, type Stage2OutlineInput } from './core/stage2OutlineEngine';
import { buildStage3ChapterBeatsPrompt, validateStage3ChapterBeatsJson, type Stage3ChapterBeatsInput } from './core/stage3ChapterBeatsEngine';
import { buildStage4ChapterBlueprintPrompt, validateStage4ChapterBlueprintJson, type Stage4ChapterBlueprintInput } from './core/stage4ChapterBlueprintEngine';
import { generateStage5ChapterShots, type Stage5SceneInputs } from './core/stage5ShotPromptEngine';
import { type ActiveToastItem } from './components/FloatingNotificationCenter';
import { WorkflowLiveControlBar } from './components/WorkflowLiveControlBar';
import { StudioWorkflowNav } from './components/StudioWorkflowNav';
import { StudioButton, StudioModal, StudioSelect } from './components/ui/StudioPrimitives';
import { UpdateBanner } from './components/UpdateBanner';
import {
  AppUpdater,
  isAppUpdaterAvailable,
  type AppUpdaterCheckResult,
  type AppUpdaterDownloadProgress,
  type InstalledAndroidVersion,
} from './core/updater/AppUpdaterPlugin';
import type { PluginListenerHandle } from '@capacitor/core';

const ApiManagerPanel = lazy(() => import('./components/ApiManagerPanel').then((module) => ({ default: module.ApiManagerPanel })));
const CinematicProductionDashboard = lazy(() => import('./components/CinematicProductionDashboard').then((module) => ({ default: module.CinematicProductionDashboard })));
const FlowExportPanel = lazy(() => import('./components/FlowExportPanel').then((module) => ({ default: module.FlowExportPanel })));
const GenerationGlassLogOverlay = lazy(() => import('./components/GenerationGlassLogOverlay').then((module) => ({ default: module.GenerationGlassLogOverlay })));
const NovelCreationDashboard = lazy(() => import('./components/NovelCreationDashboard').then((module) => ({ default: module.NovelCreationDashboard })));
const NovelOutlinePanel = lazy(() => import('./components/NovelOutlinePanel').then((module) => ({ default: module.NovelOutlinePanel })));
const ProjectLibraryPanel = lazy(() => import('./components/ProjectLibraryPanel').then((module) => ({ default: module.ProjectLibraryPanel })));
const ProjectSettingsPanel = lazy(() => import('./components/ProjectSettingsPanel').then((module) => ({ default: module.ProjectSettingsPanel })));
const StoryBlueprintPanel = lazy(() => import('./components/StoryBlueprintPanel').then((module) => ({ default: module.StoryBlueprintPanel })));
const StoryInputPanel = lazy(() => import('./components/StoryInputPanel').then((module) => ({ default: module.StoryInputPanel })));
const BurmesePlotReader = lazy(() => import('./components/BurmesePlotReader').then((module) => ({ default: module.BurmesePlotReader })));
const WritingStudioPanel = lazy(() => import('./components/WritingStudioPanel').then((module) => ({ default: module.WritingStudioPanel })));
import { useLocalSession } from './contexts/LocalSessionContext';

import { captureProcess02CasBaseline, saveProcess02ProjectWithCas, type Process02CasBaseline } from './core/process02NativeCas';

type ApiFetch = typeof import('./lib/apiClient').apiFetch;
const apiFetch: ApiFetch = (...args) =>
  import('./lib/apiClient').then(({ apiFetch: fetchApi }) => fetchApi(...args));

type AutoPipelineModule = typeof import('./core/autoPipeline');
const loadAutoPipeline = () => import('./core/autoPipeline');
const pauseProcessRunInProject = (
  ...args: Parameters<AutoPipelineModule['pauseProcessRunInProject']>
) => loadAutoPipeline().then((module) => module.pauseProcessRunInProject(...args));
const cancelProcessRunInProject = (
  ...args: Parameters<AutoPipelineModule['cancelProcessRunInProject']>
) => loadAutoPipeline().then((module) => module.cancelProcessRunInProject(...args));
const runNovelCreationPipeline: AutoPipelineModule['runNovelCreationPipeline'] = (...args) =>
  loadAutoPipeline().then((module) => module.runNovelCreationPipeline(...args));
const runCinematicProductionPipeline: AutoPipelineModule['runCinematicProductionPipeline'] = (...args) =>
  loadAutoPipeline().then((module) => module.runCinematicProductionPipeline(...args));
const runSingleChapterPipeline: AutoPipelineModule['runSingleChapterPipeline'] = (...args) =>
  loadAutoPipeline().then((module) => module.runSingleChapterPipeline(...args));

const LOCAL_STORAGE_KEY = 'cinematic_ai_studio_projects_v1';
const CHECKPOINT_STORAGE_KEY = 'cinematic_ai_studio_checkpoint_v1';
const DEVELOPER_MODE_STORAGE_KEY = 'chicken_developer_mode_v1';

function readDeveloperMode(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const WORKFLOW_PAGES: Array<{
  id: StudioSection;
  step: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'v2_preview',
    step: 'V2',
    label: 'Story Pipeline V2 Preview',
    shortLabel: 'V2 Preview',
    icon: Clapperboard,
  },
  {
    id: 'v2_studio',
    step: 'V2+',
    label: 'V2 Studio',
    shortLabel: 'V2 Studio',
    icon: Clapperboard,
  },
];
function resolveInitialWorkflowSection(): StudioSection {
  if (typeof window === 'undefined') return 'v2_studio';
  const params = new URLSearchParams(window.location.search);
  const hasExplicit = params.has('section') || /^#\/.+/.test(window.location.hash);
  if (!hasExplicit) return 'v2_studio';
  const parsed = parseSectionFromLocationSearch(window.location.search, window.location.hash);
  if (parsed === 'project_library' || parsed === 'settings' || parsed === 'api_manager') return parsed;
  if (parsed === 'v2_preview' && readDeveloperMode()) return 'v2_preview';
  return 'v2_studio';
}

export default function App() {
  const {
    ownerUid,
    isLocalMode,
    authLoading,
    nativeSessionReady,
    browserPreview,
    nativeSessionError,
    retryNativeSessionSync,
  } = useLocalSession();
  const useNativeStorage = isDualModeNativeEnvironment() || isNativeStorageAvailable();
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdaterCheckResult | null>(null);
  const [installedAndroidVersion, setInstalledAndroidVersion] = useState<InstalledAndroidVersion | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [isDownloadingUpdate, setIsDownloadingUpdate] = useState(false);
  const [isUpdateReadyToInstall, setIsUpdateReadyToInstall] = useState(false);
  const [isUpdateBannerDismissed, setIsUpdateBannerDismissed] = useState(false);
  const [isCheckingForUpdate, setIsCheckingForUpdate] = useState(false);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<string | null>(null);
  const [developerMode, setDeveloperMode] = useState<boolean>(() => readDeveloperMode());
  const initialSection: StudioSection = resolveInitialWorkflowSection();
  const [projects, setProjects] = useState<NovelProject[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [legacyMigration, setLegacyMigration] = useState<LegacyMigrationStatus | null>(null);
  const [isClaimingLegacy, setIsClaimingLegacy] = useState<boolean>(false);
  const [legacyNotice, setLegacyNotice] = useState<string | null>(null);
  const [navHistory, setNavHistory] = useState<NavigationHistoryState>(() =>
    createNavigationHistoryState(initialSection)
  );
  const navHistoryRef = useRef<NavigationHistoryState>(navHistory);
  const [section, setSection] = useState<StudioSection>(initialSection);
  const sectionRef = useRef<StudioSection>(initialSection);
  const [navTransitionDir, setNavTransitionDir] = useState<PageSlideDirection>('fade');
  const [swipeDragOffset, setSwipeDragOffset] = useState<number>(0);
  const swipeGestureRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
    lockedAxis: 'none' | 'horizontal' | 'vertical';
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTime: 0,
    lockedAxis: 'none',
  });
  const dirtySectionsRef = useRef<Set<StudioSection>>(new Set());
  const [pendingNavPrompt, setPendingNavPrompt] = useState<{
    nextState: NavigationHistoryState;
    nextSection: StudioSection;
    context: UnsavedChangesPromptContext;
  } | null>(null);
  const [selectedShotSceneId, setSelectedShotSceneId] = useState<string | null>(null);
  const [page4ResetKey, setPage4ResetKey] = useState<number>(0);
  const [isFinalOutputViewerOpen, setIsFinalOutputViewerOpen] = useState<boolean>(false);
  const libraryScrollTopRef = useRef<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNotifPopover, setShowNotifPopover] = useState(false);
  const [showProfilePopover, setShowProfilePopover] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [showResetModal, setShowResetModal] = useState(false);
  const [cancelTargetProcess, setCancelTargetProcess] = useState<ProcessKind | null>(null);
  const [pendingDownstreamEdit, setPendingDownstreamEdit] = useState<{
    workspaceId: InternalWorkspaceId;
    patch: Partial<NovelProject>;
    impact: DownstreamEditImpact;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isV2StageRunning, setIsV2StageRunning] = useState(false);
  const v2StudioRunMutexRef = useRef(createV2StudioRunMutex());
  const [v2RunStatus, setV2RunStatus] = useState<'idle' | 'running' | 'completed' | 'cancelled' | 'failed'>('idle');
  const [v2RunError, setV2RunError] = useState<string | null>(null);
  const [v2KeyRotations, setV2KeyRotations] = useState<NonNullable<V2PipelineRecord['keyRotations']>>([]);
  const [v2CallBudget, setV2CallBudget] = useState<V2PipelineRecord['callBudget'] | null>(null);
  const [v2LatestCheckpoint, setV2LatestCheckpoint] = useState<ProcessCheckpointRecord | null>(null);
  const v2OrchestrationAbortRef = useRef<AbortController | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  const activeV2RunProjectIdRef = useRef<string | null>(null);
  const [isGeneratingIdeas, setIsGeneratingIdeas] = useState<boolean>(false);
  const [isGeneratingOutline, setIsGeneratingOutline] = useState<boolean>(false);
  const [isGeneratingBlueprint, setIsGeneratingBlueprint] = useState<boolean>(false);
  const [isControlPending, setIsControlPending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isMissingKeyError, setIsMissingKeyError] = useState<boolean>(false);
  const [activeAiSelection, setActiveAiSelectionState] = useState<ActiveAiSelection | null>(() =>
    getActiveAiSelection(ownerUid)
  );
  const [lastRetryAction, setLastRetryAction] = useState<(() => Promise<unknown>) | null>(null);
  const [, setActiveToasts] = useState<ActiveToastItem[]>([]);
  const [, setWorkflowDrawerOpen] = useState(false);
  const [showProductionStudio, setShowProductionStudio] = useState(false);
  const [, setActiveOverlayProcess] = useState<ProcessKind>('process_01');
  const [, setActiveNotifProcess] = useState<ProcessKind>('process_01');
  const streamGenRef = useRef<{ process_01: number; process_02: number }>({
    process_01: 0,
    process_02: 0,
  });
  const singleStepAbortRef = useRef<AbortController | null>(null);
  const v2CallBudgetRef = useRef<{ ownerUid: string | null; budget: { used: number } }>({ ownerUid: ownerUid ?? null, budget: { used: 0 } });
  const runActionEpochRef = useRef(new SessionEpochGuard());
  const singleChapterRequestRef = useRef<{ signal: AbortSignal; suppressPersistOnAbort: boolean } | null>(null);
  const processAbortRefs = useRef<{
    process_01: AbortController | null;
    process_02: AbortController | null;
  }>({
    process_01: null,
    process_02: null,
  });
  const nativeControlRefs = useRef<{
    process_01: {
      action: ProductionControlAction;
      listeners: Set<() => void>;
      suppressPersistOnAbort?: boolean;
    } | null;
    process_02: {
      action: ProductionControlAction;
      listeners: Set<() => void>;
      suppressPersistOnAbort?: boolean;
    } | null;
  }>({
    process_01: null,
    process_02: null,
  });
  const lastProcess02ChapterIdRef = useRef<string | undefined>(undefined);
  const activeChapterGenIdRef = useRef<string | null>(null);
  const projectsRef = useRef<NovelProject[]>([]);
  const activeProjectRef = useRef<NovelProject | null>(null);
  const visualStyleSaveSeqRef = useRef<Map<string, number>>(new Map());
  const autoAdvanceFromP2Ref = useRef<boolean>(false);
  const prevP1StatusRef = useRef<string>('IDLE');
  const [lastProcess01Options, setLastProcess01Options] = useState<
    | {
        topicHint?: string;
        inputMode?: StoryCreationMode;
        selectedIdeaId?: string;
        storyInput?: StoryInputForm;
        myOwnStoryConfig?: MyOwnStoryConfig;
        visualStyleConfig?: VisualStyleConfig;
        chatgptImport?: ChatGptImportRecord | null;
      }
    | undefined
  >(undefined);

  useEffect(() => {
    if (!isAppUpdaterAvailable()) return;
    let active = true;
    const handles: PluginListenerHandle[] = [];
    void AppUpdater.getInstalledVersion()
      .then((version) => { if (active) setInstalledAndroidVersion(version); })
      .catch(() => {
        // Browser/web fallback and older native builds may not expose installed version metadata.
      });
    const listen = async () => {
      try {
        handles.push(await AppUpdater.addListener('downloadProgress', (event: AppUpdaterDownloadProgress) => {
          if (active) setUpdateProgress(event.progress >= 0 ? event.progress : null);
        }));
        handles.push(await AppUpdater.addListener('downloadComplete', () => {
          if (active) { setIsDownloadingUpdate(false); setIsUpdateReadyToInstall(true); setUpdateProgress(100); }
        }));
        handles.push(await AppUpdater.addListener('downloadCanceled', () => {
          if (active) { setIsDownloadingUpdate(false); setUpdateProgress(null); }
        }));
        handles.push(await AppUpdater.addListener('installPermissionChanged', (event) => {
          if (active && event.granted) setUpdateCheckStatus('Install permission ရရှိပါပြီ။ Update ရယူထားပါက Install Now ကို ထပ်နှိပ်ပါ။');
        }));
        const result = await AppUpdater.checkForUpdate();
        if (active) {
          setAvailableUpdate(result);
          setIsUpdateReadyToInstall(Boolean(result.available && result.downloaded));
        }
      } catch {
        // Background update discovery is fail-silent and never blocks Local-First startup.
      }
    };
    void listen();
    return () => { active = false; handles.forEach((handle) => void handle.remove()); };
  }, []);

  const handleCheckForUpdate = useCallback(async () => {
    if (!isAppUpdaterAvailable()) { setUpdateCheckStatus('App Update ကို Android App တွင်သာ အသုံးပြုနိုင်ပါသည်။'); return; }
    setIsCheckingForUpdate(true); setUpdateCheckStatus(null);
    try {
      const result = await AppUpdater.checkForUpdate({ force: true });
      setAvailableUpdate(result);
      if (result.available) {
        setIsUpdateBannerDismissed(false);
        setIsUpdateReadyToInstall(Boolean(result.downloaded));
        setUpdateCheckStatus('Update အသစ် ရရှိနိုင်ပါသည်။');
      } else {
        setIsUpdateReadyToInstall(false);
        setUpdateCheckStatus(result.updaterConfigured === false
          ? 'Signed updater ကို ဖွင့်ရန် GitHub Secrets နှစ်ခု ထည့်သွင်းရန် လိုအပ်ပါသည်။'
          : 'လက်ရှိအသုံးပြုနေသော Version သည် နောက်ဆုံးဖြစ်ပါသည်။');
      }
    } catch (error) {
      setUpdateCheckStatus(error instanceof Error ? error.message : 'Update စစ်ဆေးမရပါ။');
    } finally { setIsCheckingForUpdate(false); }
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setIsDownloadingUpdate(true); setUpdateProgress(0); setUpdateError(null);
    try {
      const result = await AppUpdater.downloadUpdate();
      if (result.canceled) setIsDownloadingUpdate(false);
      else { setIsDownloadingUpdate(false); setIsUpdateReadyToInstall(true); }
    } catch (error) {
      setIsDownloadingUpdate(false);
      setUpdateError(error instanceof Error ? error.message : 'Update download မအောင်မြင်ပါ။ Retry လုပ်ပါ။');
    }
  }, [availableUpdate]);

  const handleCancelUpdateDownload = useCallback(async () => {
    try { await AppUpdater.cancelDownload(); } finally { setIsDownloadingUpdate(false); setUpdateProgress(null); }
  }, []);


  const handleInstallUpdate = useCallback(async () => {
    if (!isUpdateReadyToInstall) return;
    setIsInstallingUpdate(true); setUpdateError(null);
    try {
      const result = await AppUpdater.installUpdate();
      if (result.permissionRequired) setUpdateCheckStatus('Android Settings တွင် Allow from this source ကို ဖွင့်ပြီးနောက် Install Now ကို ထပ်နှိပ်ပါ။');
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : 'Update install မအောင်မြင်ပါ။');
    } finally { setIsInstallingUpdate(false); }
  }, [isUpdateReadyToInstall]);

  useEffect(() => {
    navHistoryRef.current = navHistory;
  }, [navHistory]);

  useEffect(() => {
    if (section !== 'export') {
      setIsFinalOutputViewerOpen(false);
    }
  }, [section]);

  const setSectionDirty = useCallback((targetSection: StudioSection, dirty: boolean) => {
    if (dirty) {
      dirtySectionsRef.current.add(targetSection);
    } else {
      dirtySectionsRef.current.delete(targetSection);
    }
  }, []);

  const dirtyHandlers = useMemo(
    () => ({
      new_story: (dirty: boolean) => setSectionDirty('new_story', dirty),
      story_outline: (dirty: boolean) => setSectionDirty('story_outline', dirty),
      story_blueprint: (dirty: boolean) => setSectionDirty('story_blueprint', dirty),
      architect: (dirty: boolean) => setSectionDirty('architect', dirty),
      novel: (dirty: boolean) => setSectionDirty('novel', dirty),
      bible: (dirty: boolean) => setSectionDirty('bible', dirty),
      cinematic_dashboard: (dirty: boolean) => setSectionDirty('cinematic_dashboard', dirty),
      screenplay: (dirty: boolean) => setSectionDirty('screenplay', dirty),
      scenes: (dirty: boolean) => setSectionDirty('scenes', dirty),
      shots: (dirty: boolean) => setSectionDirty('shots', dirty),
    }),
    [setSectionDirty]
  );

  const commitNavigation = useCallback(
    (
      nextSection: StudioSection,
      nextState: NavigationHistoryState,
      historySync: 'push' | 'replace' | 'none' = 'push'
    ) => {
      const resolvedSection: StudioSection =
        nextSection === 'project_library' || nextSection === 'settings' || nextSection === 'api_manager'
          ? nextSection
          : nextSection === 'v2_preview' && developerMode
          ? 'v2_preview'
          : 'v2_studio';
      const resolvedState: NavigationHistoryState = {
        stack: nextState.stack.map((item) =>
          item === 'project_library' || item === 'settings' || item === 'api_manager'
            ? item
            : item === 'v2_preview' && developerMode
            ? item
            : 'v2_studio'
        ),
      };
      if (resolvedState.stack[resolvedState.stack.length - 1] !== resolvedSection) {
        resolvedState.stack.push(resolvedSection);
      }
      const prevSection = sectionRef.current;
      sectionRef.current = resolvedSection;
      setNavTransitionDir(resolveNavigationSlideDirection(prevSection, resolvedSection));
      setSwipeDragOffset(0);
      navHistoryRef.current = resolvedState;
      setNavHistory(resolvedState);
      setSection(resolvedSection);
      setMobileMenuOpen(false);
      setShowNotifPopover(false);
      setShowProfilePopover(false);
      if (typeof window !== 'undefined') {
        const nextUrl = buildUrlForSection(window.location.href, resolvedSection);
        const effectiveHistorySync = resolvedSection !== nextSection ? 'replace' : historySync;
        if (effectiveHistorySync === 'push') {
          window.history.pushState({ section: resolvedSection }, '', nextUrl);
        } else if (effectiveHistorySync === 'replace') {
          window.history.replaceState({ section: resolvedSection }, '', nextUrl);
        }
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    [developerMode]
  );

  const handleBackNavigation = useCallback(
    (source: 'in_app_back' | 'browser_popstate' | 'system_back' = 'in_app_back'): boolean => {
      const decision = buildBackNavigationDecision({
        historyState: navHistoryRef.current,
        dirtySections: dirtySectionsRef.current,
        source,
      });

      if (decision.outcome === 'noop') {
        return false;
      }

      if (decision.outcome === 'confirm_unsaved' && decision.promptContext) {
        if (source === 'browser_popstate' && typeof window !== 'undefined') {
          const currentSec = getCurrentSection(navHistoryRef.current);
          window.history.pushState(
            { section: currentSec },
            '',
            buildUrlForSection(window.location.href, currentSec)
          );
        }
        setPendingNavPrompt({
          nextState: decision.nextState,
          nextSection: decision.nextSection,
          context: decision.promptContext,
        });
        return true;
      }

      const historySync =
        source === 'browser_popstate'
          ? decision.nextSection === 'dashboard'
            ? 'replace'
            : 'none'
          : decision.nextSection === 'dashboard'
          ? 'replace'
          : 'push';
      commitNavigation(decision.nextSection, decision.nextState, historySync);
      return true;
    },
    [commitNavigation]
  );

  const navigateTo = useCallback(
    (requestedTarget: StudioSection, opts?: { skipDirtyCheck?: boolean }) => {
      const target: StudioSection = requestedTarget === 'project_library' || requestedTarget === 'settings' || requestedTarget === 'api_manager'
        ? requestedTarget
        : requestedTarget === 'v2_preview' && developerMode
        ? 'v2_preview'
        : 'v2_studio';
      const current = getCurrentSection(navHistoryRef.current);
      if (current === target) {
        setMobileMenuOpen(false);
        return;
      }

      if (!opts?.skipDirtyCheck && dirtySectionsRef.current.has(current)) {
        const nextState = pushNavigationEntry(navHistoryRef.current, target);
        setPendingNavPrompt({
          nextState,
          nextSection: target,
          context: {
            targetSection: target,
            source: 'route_switch',
            dirtySections: Array.from(dirtySectionsRef.current),
          },
        });
        return;
      }

      dirtySectionsRef.current.delete(current);
      const nextState = pushNavigationEntry(navHistoryRef.current, target);
      commitNavigation(target, nextState, target === 'dashboard' ? 'replace' : 'push');
    },
    [commitNavigation, developerMode]
  );

  useEffect(() => {
    if (!developerMode && section === 'v2_preview') {
      navigateTo('v2_studio', { skipDirtyCheck: true });
    }
  }, [developerMode, section, navigateTo]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hasExplicit = new URLSearchParams(window.location.search).has('section') || /^#\/.+/.test(window.location.hash);
    if (!hasExplicit) return;
    const parsed = parseSectionFromLocationSearch(window.location.search, window.location.hash);
    const isUtility = parsed === 'project_library' || parsed === 'settings' || parsed === 'api_manager';
    const allowedPreview = parsed === 'v2_preview' && developerMode;
    if (!isUtility && !allowedPreview && parsed !== 'v2_studio') {
      const nextUrl = buildUrlForSection(window.location.href, 'v2_studio');
      window.history.replaceState({ section: 'v2_studio' }, '', nextUrl);
    }
  }, [developerMode]);

  const handleWorkspaceTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1 || shouldIgnoreSwipeTarget(e.target)) {
      swipeGestureRef.current.active = false;
      return;
    }
    const touch = e.touches[0];
    swipeGestureRef.current = {
      active: true,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      startTime: Date.now(),
      lockedAxis: 'none',
    };
  }, []);

  const handleWorkspaceTouchMove = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const g = swipeGestureRef.current;
    if (!g.active) return;
    if (e.touches.length !== 1) {
      g.active = false;
      setSwipeDragOffset(0);
      return;
    }
    const touch = e.touches[0];
    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    g.lastX = touch.clientX;
    g.lastY = touch.clientY;

    if (g.lockedAxis === 'none') {
      if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) {
        g.lockedAxis = 'vertical';
        g.active = false;
        return;
      }
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        g.lockedAxis = 'horizontal';
      } else {
        return;
      }
    }

    if (g.lockedAxis === 'horizontal') {
      const dir = dx < 0 ? 'next' : 'prev';
      const hasTarget = Boolean(resolveSwipeTargetSection(sectionRef.current, dir));
      setSwipeDragOffset(computeSwipeRubberBandOffset(dx, hasTarget));
    }
  }, []);

  const handleWorkspaceTouchEnd = useCallback(() => {
    const g = swipeGestureRef.current;
    if (!g.active) {
      setSwipeDragOffset(0);
      return;
    }
    const wasHorizontal = g.lockedAxis === 'horizontal';
    const dx = g.lastX - g.startX;
    const dy = g.lastY - g.startY;
    const elapsedMs = Date.now() - g.startTime;
    g.active = false;
    g.lockedAxis = 'none';
    setSwipeDragOffset(0);

    if (!wasHorizontal) return;
    const swipeDir = evaluateSwipeGesture({
      deltaX: dx,
      deltaY: dy,
      elapsedMs,
    });
    if (!swipeDir) return;
    const target = resolveSwipeTargetSection(sectionRef.current, swipeDir);
    if (target) {
      navigateTo(target);
    }
  }, [navigateTo]);

  const handleConfirmLeaveDirty = () => {
    if (!pendingNavPrompt) return;
    const current = getCurrentSection(navHistoryRef.current);
    dirtySectionsRef.current.delete(current);
    const { nextSection, nextState, context } = pendingNavPrompt;
    setPendingNavPrompt(null);
    commitNavigation(
      nextSection,
      nextState,
      context.source === 'browser_popstate' || nextSection === 'dashboard' ? 'replace' : 'push'
    );
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.history.replaceState(
      { section: initialSection },
      '',
      buildUrlForSection(window.location.href, initialSection)
    );
  }, [initialSection]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    // Escape closes transient UI overlays/popovers (NOT back-history navigation)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNotifPopover(false);
        setShowProfilePopover(false);
        setShowResetModal(false);
        setCancelTargetProcess(null);
        setPendingNavPrompt(null);
        setMobileMenuOpen(false);
        setWorkflowDrawerOpen(false);
      }
    };
    const onPopState = () => {
      handleBackNavigation('browser_popstate');
    };
    // Android WebView / Capacitor / Cordova hardware Back key handler
    const onAndroidBackButton = (e: Event) => {
      e.preventDefault?.();
      if (pendingNavPrompt) {
        setPendingNavPrompt(null);
        return;
      }
      if (cancelTargetProcess) {
        setCancelTargetProcess(null);
        return;
      }
      if (showResetModal) {
        setShowResetModal(false);
        return;
      }
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        return;
      }
      if (showProductionStudio) {
        // Closing live overlay minimizes it safely without pausing/cancelling any running pipeline
        setShowProductionStudio(false);
        return;
      }
      handleBackNavigation('system_back');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('popstate', onPopState);
    document.addEventListener('backbutton', onAndroidBackButton, false);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('backbutton', onAndroidBackButton, false);
    };
  }, [
    handleBackNavigation,
    pendingNavPrompt,
    cancelTargetProcess,
    showResetModal,
    mobileMenuOpen,
    showProductionStudio,
  ]);

  const activeProject =
    projects.find((p) => p.project.project_id === activeId) ?? projects[0] ?? null;
  const activeProjectId = activeProject?.project.project_id ?? null;
  activeProjectIdRef.current = activeProjectId;
  activeProjectRef.current = activeProject;

  useEffect(() => {
    if (!activeProjectId) {
      setV2RunStatus('idle');
      setV2RunError(null);
      setV2KeyRotations([]);
      setV2CallBudget(null);
      setV2LatestCheckpoint(null);
      return;
    }

    const isRunningProject = activeV2RunProjectIdRef.current === activeProjectId;
    if (isRunningProject && v2OrchestrationAbortRef.current) {
      setV2RunStatus('running');
    } else if (!isRunningProject) {
      setV2RunStatus('idle');
      setV2RunError(null);
    }
    setV2KeyRotations(activeProjectRef.current?.v2Pipeline?.keyRotations ?? []);
    setV2CallBudget(activeProjectRef.current?.v2Pipeline?.callBudget ?? null);
    setV2LatestCheckpoint(null);

    let stale = false;
    const requestOwnerUid = ownerUid;
    if (!requestOwnerUid) {
      return () => { stale = true; };
    }

    void getSharedStorageRepository()
      .getLatestCheckpoint(requestOwnerUid, activeProjectId, 'process_02')
      .then((checkpoint) => {
        if (!stale && activeProjectIdRef.current === activeProjectId && ownerUid === requestOwnerUid) {
          setV2LatestCheckpoint(checkpoint);
        }
      })
      .catch(() => {
        if (!stale && activeProjectIdRef.current === activeProjectId && ownerUid === requestOwnerUid) {
          setV2LatestCheckpoint(null);
        }
      });

    return () => { stale = true; };
  }, [activeProjectId, ownerUid]);
  const plotReaderContent = useMemo(() => {
    if (!activeProject || !['new_story', 'story_outline', 'story_blueprint'].includes(section)) return null;
    const collectFields = (value: unknown, parent = ''): string[] => {
      if (typeof value === 'string') return value.trim() ? [`${parent ? `${parent}: ` : ''}${value.trim()}`] : [];
      if (Array.isArray(value)) return value.flatMap((entry) => collectFields(entry, parent));
      if (!value || typeof value !== 'object') return [];
      return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => {
        if (/(^|_)(id|status|version|hash|at|uid)$|^(id|status|source_tag|updated_at|created_at|versions)$/i.test(key)) return [];
        const label = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
        return collectFields(entry, label);
      });
    };
    const sourceSections = section === 'new_story'
      ? [activeProject.story_input, activeProject.story_concept, activeProject.novel_ideas]
      : section === 'story_outline'
        ? [activeProject.story_input, activeProject.chapter_outline]
        : [
          activeProject.story_input,
          activeProject.story_blueprint && {
            main_story_info: activeProject.story_blueprint.main_story_info,
            story_structure: activeProject.story_blueprint.story_structure,
            character_architecture: activeProject.story_blueprint.character_architecture,
            world_building: activeProject.story_blueprint.world_building,
            plot_architecture: activeProject.story_blueprint.plot_architecture,
            ending_architecture: activeProject.story_blueprint.ending_architecture,
            chapter_outlines: activeProject.story_blueprint.chapter_outlines,
          },
        ];
    const characterNames = new Set<string>();
    const collectNames = (value: unknown) => {
      if (Array.isArray(value)) { value.forEach(collectNames); return; }
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      for (const key of ['name', 'character_name', 'localized_name_my']) {
        const candidate = record[key];
        if (typeof candidate === 'string' && candidate.trim()) characterNames.add(candidate.trim());
      }
      Object.values(record).forEach(collectNames);
    };
    collectNames(activeProject.story_blueprint?.character_architecture);
    collectNames(activeProject.novel_ideas);
    collectNames(activeProject.characters);
    activeProject.story_input.main_characters
      .split(/[,،;\n]+/u)
      .map((name) => name.trim())
      .filter(Boolean)
      .forEach((name) => characterNames.add(name));
    return {
      ownerId: ownerUid || activeProject.owner_uid || `local-${activeProject.project.project_id}`,
      projectId: activeProject.project.project_id,
      targetId: `plot-reader-${section}`,
      text: sourceSections.flatMap((value) => collectFields(value)).join('\n'),
      characterNames: [...characterNames],
    };
  }, [activeProject, ownerUid, section]);
  projectsRef.current = projects;
  activeProjectRef.current = activeProject;

  const p1RunStatus = activeProject
    ? getProcessExecutionState(activeProject, 'process_01').status
    : 'IDLE';

  useEffect(() => {
    const prevStatus = prevP1StatusRef.current;
    prevP1StatusRef.current = p1RunStatus;
    if (
      section === 'novel_dashboard' &&
      (p1RunStatus === 'AWAITING_USER_APPROVAL' || p1RunStatus === 'COMPLETED') &&
      (prevStatus === 'RUNNING' || autoAdvanceFromP2Ref.current)
    ) {
      autoAdvanceFromP2Ref.current = false;
      navigateTo('novel');
    }
  }, [p1RunStatus, section, navigateTo]);

  const userStorageKey = ownerUid ? `${LOCAL_STORAGE_KEY}_${ownerUid}` : null;
  const userCheckpointStorageKey = ownerUid ? `${CHECKPOINT_STORAGE_KEY}_${ownerUid}` : null;

  useEffect(() => {
    // Native Android keeps project content, chapters, and checkpoints inside encrypted SQLCipher only.
    if (useNativeStorage) return;
    if (!userStorageKey || !userCheckpointStorageKey || projects.length === 0) return;
    try {
      localStorage.setItem(
        userStorageKey,
        JSON.stringify({ active_project_id: activeId, projects })
      );
      const checkpointsByProject = Object.fromEntries(
        projects
          .filter((p) => {
            const p1 = getProcessExecutionState(p, 'process_01');
            const p2 = getProcessExecutionState(p, 'process_02');
            return (
              p1.checkpoint ||
              p1.paused_at ||
              p1.cancelled_at ||
              p1.status === 'AWAITING_USER_APPROVAL' ||
              p2.checkpoint ||
              p2.paused_at ||
              p2.cancelled_at ||
              p.automation_run.production_checkpoint
            );
          })
          .map((p) => {
            const p1 = getProcessExecutionState(p, 'process_01');
            const p2 = getProcessExecutionState(p, 'process_02');
            return [
              p.project.project_id,
              {
                status: p.automation_run.status,
                paused_at: p.automation_run.paused_at,
                resumed_at: p.automation_run.resumed_at,
                cancelled_at: p.automation_run.cancelled_at,
                pause_history: p.automation_run.pause_history,
                production_checkpoint: p.automation_run.production_checkpoint,
                process_01_run: {
                  run_id: p1.run_id,
                  status: p1.status,
                  checkpoint: p1.checkpoint,
                  paused_at: p1.paused_at,
                  cancelled_at: p1.cancelled_at,
                },
                process_02_run: {
                  run_id: p2.run_id,
                  status: p2.status,
                  checkpoint: p2.checkpoint,
                  paused_at: p2.paused_at,
                  cancelled_at: p2.cancelled_at,
                },
              },
            ];
          })
      );
      localStorage.setItem(userCheckpointStorageKey, JSON.stringify(checkpointsByProject));
    } catch {
      // Ignore storage quota warnings
    }
  }, [projects, activeId, userStorageKey, userCheckpointStorageKey, useNativeStorage, false]);

  const refreshProjects = useCallback(async () => {
    
    const reqUid = ownerUid;
    if (!reqUid) return;
    const reqEpoch = getAuthSessionEpoch();

    if (useNativeStorage) {
      const repo = getSharedStorageRepository();
      const migrationRes = await migrateLegacyStorageSafely({
        ownerUid: reqUid,
        repository: repo,
      });
      const data = await nativeLoadWorkspaceProjects(reqUid, repo);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      setProjects(data.projects.map((p) => normalizeProject(p)));
      setActiveId(data.active_project_id);
      setLegacyMigration(null);
      if (migrationRes.migrated && migrationRes.migratedCount > 0) {
        setLegacyNotice(
          `ယခင် Cinematic AI Studio ပရောဂျက် ${migrationRes.migratedCount} ခုကို ဘေးကင်းစွာ Backup ယူပြီး စက်တွင်း လုံခြုံရေးသိုလှောင်မှုသို့ ပြောင်းရွှေ့ပြီးပါပြီ။`
        );
      }
      return;
    }

    try {
      const projRes = await apiFetch('/api/projects');
      if (!projRes.ok) throw new Error('Failed to load projects.');
      const data = (await projRes.json()) as {
        active_project_id: string;
        projects: NovelProject[];
        legacy_migration?: LegacyMigrationStatus;
      };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const normalized = data.projects.map((p) => normalizeProject(p));
      setProjects(normalized);
      setActiveId(data.active_project_id);
      setLegacyMigration(data.legacy_migration ?? null);
    } catch (err) {
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (userStorageKey) {
        try {
          const cachedRaw = localStorage.getItem(userStorageKey);
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw) as {
              active_project_id?: string;
              projects?: NovelProject[];
            };
            if (Array.isArray(cached.projects) && cached.projects.length > 0) {
              const normalized = cached.projects.map((p) => normalizeProject(p));
              setProjects(normalized);
              setActiveId(cached.active_project_id || normalized[0].project.project_id);
              return;
            }
          }
        } catch {
          // Ignore cache read error
        }
      }
      throw err;
    }
  }, [ownerUid, userStorageKey, useNativeStorage, false]);

  const abortAllInFlightAi = useCallback(() => {
    if (singleChapterRequestRef.current) singleChapterRequestRef.current.suppressPersistOnAbort = true;
    if (singleStepAbortRef.current && !singleStepAbortRef.current.signal.aborted) {
      singleStepAbortRef.current.abort();
    }
    singleStepAbortRef.current = null;
    (['process_01', 'process_02'] as const).forEach((kind) => {
      streamGenRef.current[kind] += 1;
      const nativeCtrl = nativeControlRefs.current[kind];
      if (nativeCtrl) {
        nativeCtrl.suppressPersistOnAbort = true;
        nativeCtrl.action = 'cancel';
        nativeCtrl.listeners.forEach((l) => l());
      }
      const procAbort = processAbortRefs.current[kind];
      if (procAbort && !procAbort.signal.aborted) {
        procAbort.abort();
      }
      processAbortRefs.current[kind] = null;
      nativeControlRefs.current[kind] = null;
    });
    activeChapterGenIdRef.current = null;
    workflowLiveStore.resetIdle();
    registerWorkflowRetryAfterFixHandler(null);
    resetStudioProviderPools();
  }, []);

  useEffect(() => {
    const unregister = registerAuthTransitionAbortHook(() => {
      abortAllInFlightAi();
    });
    return () => {
      unregister();
      abortAllInFlightAi();
    };
  }, [abortAllInFlightAi]);

  useEffect(() => {
    const syncSelection = () => {
      const next = getActiveAiSelection(ownerUid);
      setActiveAiSelectionState(next);
      if (next?.keyId) {
        setIsMissingKeyError(false);
      }
    };
    syncSelection();
    const unsub = subscribeActiveAiSelection(syncSelection);

    const activeUid = ownerUid;
    if (activeUid && nativeSessionReady && !nativeSessionError) {
      const reqEpoch = getAuthSessionEpoch();
      listVaultKeys(activeUid)
        .then((keys) => {
          if (!isAuthSessionActive(activeUid, reqEpoch)) return;
          reconcileActiveAiSelection(activeUid, keys);
        })
        .catch(() => {
          // Ignore hydration errors; explicit AI actions will enforce BYOK checks
        });
    }

    return unsub;
  }, [ownerUid, nativeSessionReady, nativeSessionError]);

  useEffect(() => {
    if (!ownerUid) {
      abortAllInFlightAi();
      setProjects([]);
      setActiveId('');
      setLegacyMigration(null);
      setLegacyNotice(null);
      setErrorMsg(null);
      setIsMissingKeyError(false);
      setShowProfilePopover(false);
      setIsLoading(false);
      return;
    }

    if (!nativeSessionReady || nativeSessionError) {
      setProjects([]);
      setActiveId('');
      setIsLoading(!nativeSessionError);
      return;
    }

    setIsLoading(true);
    refreshProjects()
      .catch((err) => setErrorMsg(err instanceof Error ? err.message : 'Initialization error.'))
      .finally(() => setIsLoading(false));
  }, [ownerUid, nativeSessionReady, nativeSessionError, refreshProjects, abortAllInFlightAi]);

  const handleClaimLegacyProjects = async () => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid || isClaimingLegacy) return;
    setIsClaimingLegacy(true);
    setErrorMsg(null);
    setIsMissingKeyError(false);
    setLegacyNotice(null);
    try {
      if (useNativeStorage) {
        const repo = getSharedStorageRepository();
        const mig = await migrateLegacyStorageSafely({
          ownerUid: reqUid,
          repository: repo,
        });
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        const wsState = await nativeLoadWorkspaceProjects(reqUid, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setProjects(wsState.projects.map((p) => normalizeProject(p)));
        setActiveId(wsState.active_project_id);
        setLegacyMigration(null);
        setLegacyNotice(
          `ယခင် Cinematic AI Studio ပရောဂျက် ${mig.migratedCount} ခုကို ဘေးကင်းစွာ Backup ယူပြီး သင့်အကောင့်နှင့် ချိတ်ဆက်ပြီးပါပြီ။`
        );
        return;
      }

      throw new Error('Legacy project migration requires Native Local Storage; remote auth endpoints are disabled.');
    } catch (err) {
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      setErrorMsg(
        err instanceof Error ? err.message : 'ယခင်ပရောဂျက်များ ချိတ်ဆက်ရာတွင် အမှားဖြစ်ပွားပါသည်။'
      );
    } finally {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setIsClaimingLegacy(false);
      }
    }
  };

  const upsertLocalProject = useCallback(
    (raw: NovelProject, switchActive = false) => {
      const updated = normalizeProject(
        raw
      );
      setProjects((prev) => {
        const exists = prev.some((p) => p.project.project_id === updated.project.project_id);
        const nextList = exists
          ? prev.map((p) =>
              p.project.project_id === updated.project.project_id ? updated : p
            )
          : [...prev, updated];
        projectsRef.current = nextList;
        return nextList;
      });
      if (switchActive) {
        activeProjectRef.current = updated;
        setActiveId(updated.project.project_id);
      } else if (activeProjectRef.current?.project.project_id === updated.project.project_id) {
        activeProjectRef.current = updated;
      }
    },
    [false]
  );

  const handleStartV2S1S5 = async () => {
    if (isV2StageRunning || v2OrchestrationAbortRef.current || !activeProject || !ownerUid || !v2StudioRunMutexRef.current.tryAcquire()) return;
    const projectId = activeProject.project.project_id;
    if (activeProjectIdRef.current !== projectId) { v2StudioRunMutexRef.current.release(); return; }
    const controller = new AbortController();
    v2OrchestrationAbortRef.current = controller;
    activeV2RunProjectIdRef.current = projectId;
    setIsV2StageRunning(true);
    if (activeProjectIdRef.current === projectId) {
      setV2RunStatus('running');
      setV2RunError(null);
      setV2KeyRotations(activeProject.v2Pipeline?.keyRotations ?? []);
      setV2CallBudget(activeProject.v2Pipeline?.callBudget ?? null);
    }
    try {
      const repo = getSharedStorageRepository();
      const workspace = await repo.getWorkspaceState(ownerUid);
      if (workspace?.active_project_id !== projectId) throw new Error('V2 S1-S5 မစတင်နိုင်ပါ။ Workspace active_project_id သည် ရွေးထားသော project နှင့် မကိုက်ညီပါ။ Project ကို အလိုအလျောက် မပြောင်းထားပါ။');
      const byok = getStudioByokContext(ownerUid, controller.signal);
      if (!byok) throw new Error('V2 S1-S5 အတွက် active BYOK API configuration မရှိပါ။');
      await runV2S1S5Orchestration({ ownerUid, projectId, byok, repo, signal: controller.signal }, {
        onKeyRotation: (rotation) => {
          if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
            setV2KeyRotations((previous) => [...previous, rotation]);
          }
        },
        onCallBudget: (budget) => {
          if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
            setV2CallBudget(budget);
          }
        },
      });
      if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
        setV2RunStatus('completed');
      }
    } catch (error) {
      const aborted = (error instanceof Error && error.name === 'AbortError') || (error instanceof AiClientError && error.code === 'REQUEST_ABORTED');
      if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
        setV2RunStatus(aborted ? 'cancelled' : 'failed');
        if (!aborted) setV2RunError(error instanceof Error ? error.message : 'V2 S1-S5 မအောင်မြင်ပါ။');
      }
    } finally {
      try {
        const repo = getSharedStorageRepository();
        const refreshed = await repo.getProject(ownerUid, projectId);
        if (refreshed) upsertLocalProject(refreshed, false);
        const checkpoint = await repo.getLatestCheckpoint(ownerUid, projectId, 'process_02');
        if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
          setV2LatestCheckpoint(checkpoint);
          setV2KeyRotations(refreshed?.v2Pipeline?.keyRotations ?? []);
          setV2CallBudget(refreshed?.v2Pipeline?.callBudget ?? null);
        }
      } catch (reloadError) {
        if (activeProjectIdRef.current === projectId && activeV2RunProjectIdRef.current === projectId) {
          setV2RunError((previous) => previous ?? (reloadError instanceof Error ? `Project reload failed: ${reloadError.message}` : 'Project reload failed.'));
          setV2RunStatus('failed');
        }
      } finally {
        if (v2OrchestrationAbortRef.current === controller) {
          v2OrchestrationAbortRef.current = null;
          activeV2RunProjectIdRef.current = null;
        }
        setIsV2StageRunning(false);
        v2StudioRunMutexRef.current.release();
      }
    }
  };
  const handleCancelV2S1S5 = () => v2OrchestrationAbortRef.current?.abort();

  const projectApiFetch = useCallback(
    async (
      projectId: string,
      url: string,
      init?: RequestInit,
      fallbackSnapshot?: NovelProject
    ): Promise<Response> => {
      return executeFetchWithProjectRecovery(projectId, url, init, {
        fetchFn: (nextUrl, nextInit) => apiFetch(nextUrl, nextInit),
        rehydrateFn: (id, snapshot) =>
          apiFetch(`/api/projects/${id}/rehydrate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(snapshot),
          }),
        importFn: (snapshot) =>
          apiFetch('/api/projects/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(snapshot),
          }),
        refreshProjectsFn: () => refreshProjects(),
        getLocalProject: (id) =>
          (fallbackSnapshot?.project.project_id === id ? fallbackSnapshot : null) ??
          projectsRef.current.find((p) => p.project.project_id === id) ??
          (activeProjectRef.current?.project.project_id === id
            ? activeProjectRef.current
            : null),
        onProjectSynced: (synced, switchedId) => {
          upsertLocalProject(synced, switchedId);
        },
      });
    },
    [refreshProjects, upsertLocalProject]
  );

  const persistNativeProjectUpdate = useCallback(
    async (
      updated: NovelProject,
      switchActive = false,
      sessionGuard?: { uid: string | null; epoch: number; isCurrent?: () => boolean },
      expectedUpdatedAt?: string
    ): Promise<NovelProject> => {
      

      const reqUid = sessionGuard ? sessionGuard.uid : ownerUid ?? null;
      const reqEpoch = sessionGuard ? sessionGuard.epoch : getAuthSessionEpoch();

      if (useNativeStorage) {
        if (!reqUid || !isAuthSessionActive(reqUid, reqEpoch) || (sessionGuard?.isCurrent && !sessionGuard.isCurrent())) {
          throw createAbortedRequestError();
        }
        const saved = await getSharedStorageRepository().saveProjectAtomic(
          reqUid,
          normalizeProject({
            ...updated,
            owner_uid: reqUid,
          }),
          expectedUpdatedAt ? { expectedUpdatedAt } : undefined
        );
        if (!isAuthSessionActive(reqUid, reqEpoch) || (sessionGuard?.isCurrent && !sessionGuard.isCurrent())) {
          throw createAbortedRequestError();
        }
        upsertLocalProject(saved, switchActive);
        return saved;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (expectedUpdatedAt) {
        headers['X-Expected-Updated-At'] = expectedUpdatedAt;
      }
      const res = await projectApiFetch(
        updated.project.project_id,
        `/api/projects/${updated.project.project_id}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(updated),
        },
        updated
      );
      const data = (await res.json().catch(() => ({}))) as NovelProject & { error?: string };
      if ((reqUid && !isAuthSessionActive(reqUid, reqEpoch)) || (sessionGuard?.isCurrent && !sessionGuard.isCurrent())) {
        throw createAbortedRequestError();
      }
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save project.');
      }
      const saved = normalizeProject(data);
      upsertLocalProject(saved, switchActive);
      return saved;
    },
    [false, projectApiFetch, upsertLocalProject, useNativeStorage, ownerUid]
  );

  const isAbortedError = (err: unknown): boolean => {
    if (err instanceof AiClientError && err.code === 'REQUEST_ABORTED') return true;
    if (err instanceof Error && err.name === 'AbortError') return true;
    return false;
  };

  const isMissingApiKeyErr = (err: unknown): boolean => {
    if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') return true;
    if (err && typeof err === 'object' && 'code' in err) {
      return (err as { code?: unknown }).code === 'MISSING_API_KEY';
    }
    return false;
  };

  const extractWorkflowErrorDetailsFromUnknown = (err: unknown): WorkflowErrorDetails | null => {
    if (!err || typeof err !== 'object') return null;
    const rec = err as {
      code?: unknown;
      httpStatus?: unknown;
      statusCode?: unknown;
      provider?: unknown;
      message?: unknown;
      errorDetails?: unknown;
    };
    if (rec.errorDetails && typeof rec.errorDetails === 'object') {
      return rec.errorDetails as WorkflowErrorDetails;
    }
    const status =
      typeof rec.httpStatus === 'number'
        ? rec.httpStatus
        : typeof rec.statusCode === 'number'
        ? rec.statusCode
        : null;
    const code = typeof rec.code === 'string' ? rec.code : '';
    const message =
      err instanceof Error ? err.message : typeof rec.message === 'string' ? rec.message : 'Bad request.';
    if (status === 404 && isProjectNotFoundErrorPayload(404, { error: message, code })) {
      return null;
    }
    const isHttp400Style =
      status === 400 ||
      status === 404 ||
      status === 422 ||
      code === 'INVALID_REQUEST' ||
      code === 'UNSUPPORTED_MODEL' ||
      code === 'INVALID_CUSTOM_URL';
    if (!isHttp400Style) return null;
    return buildWorkflowErrorDetails({
      provider:
        (typeof rec.provider === 'string'
          ? rec.provider
          : activeAiSelection?.provider || 'OpenAI') as NonNullable<WorkflowErrorDetails['provider']>,
      httpStatus: status ?? 400,
      code: (code || 'INVALID_REQUEST') as NonNullable<WorkflowErrorDetails['code']> as never,
      extractedMessage: message,
      scrubbedBody: message,
    });
  };

  const throwGatewayResponseError = async (res: Response, fallbackMsg: string): Promise<never> => {
    const raw = (await res.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      httpStatus?: number;
      retryResetKnown?: boolean;
      retryAfterMs?: number;
      errorDetails?: WorkflowErrorDetails;
      timedOutPhase?: 'response_start' | 'overall';
    };
    if (raw.code === 'MISSING_API_KEY') {
      throw createMissingApiKeyError({ message: raw.error });
    }
    const err = new Error(raw.error || fallbackMsg) as Error & {
      code?: string;
      httpStatus?: number;
      retryResetKnown?: boolean;
      retryAfterMs?: number;
      errorDetails?: WorkflowErrorDetails;
      timedOutPhase?: 'response_start' | 'overall';
    };
    if (raw.code) err.code = raw.code;
    err.httpStatus = typeof raw.httpStatus === 'number' ? raw.httpStatus : res.status;
    if (typeof raw.retryResetKnown === 'boolean') err.retryResetKnown = raw.retryResetKnown;
    if (typeof raw.retryAfterMs === 'number') err.retryAfterMs = raw.retryAfterMs;
    if (raw.errorDetails) err.errorDetails = raw.errorDetails;
    if (raw.timedOutPhase) err.timedOutPhase = raw.timedOutPhase;
    throw err;
  };

  const createSingleStepSignal = (): AbortSignal => {
    if (singleChapterRequestRef.current) singleChapterRequestRef.current.suppressPersistOnAbort = true;
    if (singleStepAbortRef.current && !singleStepAbortRef.current.signal.aborted) {
      singleStepAbortRef.current.abort(new Error('SUPERSEDED_BY_NEW_GENERATION'));
    }
    const controller = new AbortController();
    singleStepAbortRef.current = controller;
    return controller.signal;
  };

  const isCurrentSingleStepSignal = (signal: AbortSignal): boolean =>
    !signal.aborted && singleStepAbortRef.current?.signal === signal;


  const handleV2RunStage = async (
    stage: PipelineV2Stage,
    input: PipelineV2StageInput,
    panelSignal: AbortSignal,
  ): Promise<PipelineV2ViewData> => {
    if (!v2StudioRunMutexRef.current.tryAcquire()) throw new Error('Another V2 generation is already running.');
    let signal: AbortSignal;
    try { signal = createSingleStepSignal(); } catch (error) { v2StudioRunMutexRef.current.release(); throw error; }
    const controller = singleStepAbortRef.current;
    if (!controller) { v2StudioRunMutexRef.current.release(); throw new Error('Unable to create the active generation controller.'); }
    const abortFromPanel = () => {
      if (singleStepAbortRef.current === controller && !controller.signal.aborted) {
        controller.abort(panelSignal.reason);
      }
    };
    if (panelSignal.aborted) abortFromPanel();
    else panelSignal.addEventListener('abort', abortFromPanel, { once: true });
    setIsV2StageRunning(true);
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    try {
      if (v2CallBudgetRef.current.ownerUid !== reqUid || stage === 'stage1') {
        v2CallBudgetRef.current = { ownerUid: reqUid, budget: { used: 0 } };
      }
      const byok = requireStudioByokContext(ownerUid, signal);
      byok.s1S5Policy = true;
      byok.s1S5Stage = Number(stage.slice(-1)) as 1 | 2 | 3 | 4 | 5;
      byok.s1S5CallBudget = v2CallBudgetRef.current.budget;
      ensureStudioS1S5CallBudget(byok);
      const generateRaw = createV1ByokGenerateRaw(byok);
      let result: PipelineV2ViewData | null = null;
      switch (stage) {
        case 'stage1': {
          const stageInput = input as Stage1IdeaInput;
          const prompt = buildStage1IdeaPrompt(stageInput);
          result = { stage1: await generateStage1Idea(createStage1NoArgGenerateRaw(generateRaw, prompt)) };
          break;
        }
        case 'stage2': {
          result = { stage2: await generateStage2Outline(input as Stage2OutlineInput, generateRaw) };
          break;
        }
        case 'stage3': {
          const stageInput = input as Stage3ChapterBeatsInput;
          const prompt = buildStage3ChapterBeatsPrompt(stageInput);
          const data = await generateAndValidateStagePrompt(
            prompt,
            generateRaw,
            (raw) => validateStage3ChapterBeatsJson(raw, stageInput),
          );
          result = { stage3: data };
          break;
        }
        case 'stage4': {
          const stageInput = input as Stage4ChapterBlueprintInput;
          const prompt = buildStage4ChapterBlueprintPrompt(stageInput);
          const data = await generateAndValidateStagePrompt(
            prompt,
            generateRaw,
            (raw) => validateStage4ChapterBlueprintJson(raw, stageInput),
          );
          result = { stage4: data };
          break;
        }
        case 'stage5': {
          result = { stage5: await generateStage5ChapterShots(input as Stage5SceneInputs, generateRaw) };
          break;
        }
      }
      if (!isCurrentSingleStepSignal(signal) || (reqUid && !isAuthSessionActive(reqUid, reqEpoch))) {
        throw createAbortedRequestError();
      }
      if (!result) throw new Error(`Unsupported Story Pipeline V2 stage: ${stage}`);
      return result;
    } finally {
      panelSignal.removeEventListener('abort', abortFromPanel);
      if (singleStepAbortRef.current?.signal === signal) singleStepAbortRef.current = null;
      setIsV2StageRunning(false);
      v2StudioRunMutexRef.current.release();
    }
  };

  const handleV2Cancel = () => {
    if (singleStepAbortRef.current && !singleStepAbortRef.current.signal.aborted) {
      singleStepAbortRef.current.abort(new Error('STORY_PIPELINE_V2_CANCELLED'));
    }
  };

  const runAction = async <T,>(
    fn: () => Promise<T>,
    retryOverride?: () => Promise<unknown>,
    allowSupersede = false
  ): Promise<T | null> => {
    if (isBusy && !allowSupersede) return null;
    const actionEpoch = runActionEpochRef.current.begin();
    const isCurrentAction = () => runActionEpochRef.current.isCurrent(actionEpoch);
    const startUid = ownerUid ?? null;
    const startEpoch = getAuthSessionEpoch();
    setIsBusy(true);
    setErrorMsg(null);
    setIsMissingKeyError(false);
    clearWorkflowHttp400Error();
    const retryTarget = retryOverride ?? fn;
    setLastRetryAction(() => retryTarget);
    registerWorkflowRetryAfterFixHandler(async () => {
      await runAction(retryTarget, retryOverride, allowSupersede);
    });
    try {
      const result = await fn();
      if (!isCurrentAction()) return null;
      if (startUid && !isAuthSessionActive(startUid, startEpoch)) {
        setLastRetryAction(null);
        registerWorkflowRetryAfterFixHandler(null);
        workflowLiveStore.resetIdle();
        return null;
      }
      setLastRetryAction(null);
      registerWorkflowRetryAfterFixHandler(null);
      workflowLiveStore.resetIdle();
      return result;
    } catch (err) {
      if (!isCurrentAction()) return null;
      if (isAbortedError(err) || (startUid && !isAuthSessionActive(startUid, startEpoch))) {
        setLastRetryAction(null);
        registerWorkflowRetryAfterFixHandler(null);
        workflowLiveStore.resetIdle();
        return null;
      }
      workflowLiveStore.resetIdle({ keepHttp400Error: true });
      const missingKey = isMissingApiKeyErr(err);
      setIsMissingKeyError(missingKey);
      const http400Details = missingKey ? null : extractWorkflowErrorDetailsFromUnknown(err);
      if (http400Details) {
        workflowLiveStore.patch({ http400Error: http400Details });
        setErrorMsg(null);
      } else {
        clearWorkflowHttp400Error();
        setErrorMsg(err instanceof Error ? err.message : 'Operation failed.');
      }
      return null;
    } finally {
      if (isCurrentAction()) setIsBusy(false);
    }
  };

  const runGenerationAction = <T,>(
    fn: () => Promise<T>,
    retryOverride?: () => Promise<unknown>,
    allowSupersede = true
  ): Promise<T | null> => runAction(fn, retryOverride, allowSupersede);

  const handleNewProject = async () => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    abortAllInFlightAi();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const created = await nativeCreateProject(reqUid, getSharedStorageRepository());
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(created, true);
        navigateTo('new_story');
        return;
      }
      const res = await apiFetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to create project.');
      upsertLocalProject(data, true);
      navigateTo('new_story');
    });
  };

  const handleResetDemoProject = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    abortAllInFlightAi();
    setShowResetModal(false);
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const reset = await nativeResetDemoProject(
          reqUid,
          activeProject.project.project_id,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(reset, true);
        navigateTo('new_story');
        return;
      }
      throw new Error('Project reset requires Native Local Storage; remote reset-demo API is disabled.');
    });
  };

  const handleSelectProject = async (projectId: string) => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    abortAllInFlightAi();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const target = await nativeActivateProject(
          reqUid,
          projectId,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(target, true);
        return;
      }
      const res = await projectApiFetch(projectId, `/api/projects/${projectId}/activate`, {
        method: 'POST',
      });
      const data = (await res.json()) as NovelProject & { error?: string };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to switch project.');
      upsertLocalProject(data, true);
    });
  };

  const handleOpenProjectSection = async (
    projectId: string,
    target: StudioSection,
    sceneId?: string
  ) => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    if (activeProject?.project.project_id !== projectId) {
      await handleSelectProject(projectId);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
    }
    if (target === 'shots' && sceneId) {
      setSelectedShotSceneId(sceneId);
    }
    navigateTo(target);
  };

  const handleDeleteProject = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    abortAllInFlightAi();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const data = await nativeDeleteProject(
          reqUid,
          activeProject.project.project_id,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setProjects(data.projects.map((p) => normalizeProject(p)));
        setActiveId(data.active_project_id);
        navigateTo('new_story');
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await apiFetch(`/api/projects/${targetProj.project.project_id}`, {
        method: 'DELETE',
      });
      if (res.status === 404) {
        await refreshProjects();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        navigateTo('new_story');
        return;
      }
      const data = (await res.json()) as {
        active_project_id: string;
        projects: NovelProject[];
        legacy_migration?: LegacyMigrationStatus;
        error?: string;
      };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to delete project.');
      setProjects(data.projects.map((p) => normalizeProject(p)));
      setActiveId(data.active_project_id);
      if (data.legacy_migration !== undefined) {
        setLegacyMigration(data.legacy_migration);
      }
      navigateTo('new_story');
    });
  };

  const handleImportProject = async (rawJson: unknown) => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    abortAllInFlightAi();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const imported = await nativeImportProject(
          reqUid,
          rawJson as Partial<NovelProject>,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(imported, true);
        return;
      }
      const res = await apiFetch('/api/projects/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rawJson),
      });
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to import project.');
      upsertLocalProject(data, true);
    });
  };

  const handleSaveInput = async (
    story_input: StoryInputForm,
    my_own_story_config?: MyOwnStoryConfig,
    visualStyleConfig?: VisualStyleConfig
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const nextWritingPreferences = my_own_story_config
      ? extractWritingPreferences(my_own_story_config, story_input)
      : undefined;
    const wc = my_own_story_config?.writing_structure?.chapter_word_count;
    const nextBudgetSettings = my_own_story_config
      ? normalizeGenerationBudgetSettings({
          ...(activeProject.generation_budget_settings ?? {}),
          ...(typeof wc === 'number' && Number.isFinite(wc) && wc > 0
            ? { target_chapter_length_words: wc }
            : {}),
        })
      : undefined;
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeSaveProjectPatch(
          reqUid,
          activeProject.project.project_id,
          {
            story_input,
            ...(my_own_story_config ? { my_own_story_config } : {}),
            ...(nextWritingPreferences ? { writing_preferences: nextWritingPreferences } : {}),
            ...(nextBudgetSettings ? { generation_budget_settings: nextBudgetSettings } : {}),
            ...(visualStyleConfig ? { visualStyleConfig } : {}),
            project: {
              ...activeProject.project,
              title: story_input.title.trim() || activeProject.project.title,
            },
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/projects/${targetProj.project.project_id}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            story_input,
            ...(my_own_story_config ? { my_own_story_config } : {}),
            ...(nextWritingPreferences ? { writing_preferences: nextWritingPreferences } : {}),
            ...(nextBudgetSettings ? { generation_budget_settings: nextBudgetSettings } : {}),
            ...(visualStyleConfig ? { visualStyleConfig } : {}),
            project: {
              ...targetProj.project,
              title: story_input.title.trim() || targetProj.project.title,
            },
          }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to save draft.');
      upsertLocalProject(data);
    });
  };

  const handleLoadSample = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeLoadSampleProject(
          reqUid,
          targetProj.project.project_id,
          'input',
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/projects/${targetProj.project.project_id}/load-sample`,
        {
          method: 'POST',
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to load sample.');
      upsertLocalProject(data);
    });
  };

  const handleLoadFullSample = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeLoadSampleProject(
          reqUid,
          targetProj.project.project_id,
          'full',
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/projects/${targetProj.project.project_id}/load-full-sample`,
        { method: 'POST' },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to load sample studio project.');
      upsertLocalProject(data);
    });
  };

  const handleLoadDemo400 = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeLoadSampleProject(
          reqUid,
          targetProj.project.project_id,
          'demo_400',
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/projects/${targetProj.project.project_id}/load-demo-400`,
        { method: 'POST' },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to load 400-char demo project.');
      upsertLocalProject(data);
    });
  };

  const handleGenerateIdeas = async (
    hint?: string,
    batchIndex = 0,
    visualStyleConfig?: VisualStyleConfig,
    selectedIdeaId?: string | null
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      setIsGeneratingIdeas(true);
      const signal = createSingleStepSignal();
      try {
        

        const reqUid = ownerUid ?? null;
        const reqEpoch = getAuthSessionEpoch();
        const byok = requireStudioByokContext(ownerUid, signal);

        if (isNativeAiHttpAvailable()) {
          const ts = nowIso();
          const workingProject: NovelProject = visualStyleConfig
            ? {
                ...structuredClone(activeProject),
                visualStyleConfig: normalizeVisualStyleConfig({
                  ...visualStyleConfig,
                  updated_at: ts,
                }),
              }
            : structuredClone(activeProject);
          const generated = await generateStoryIdeasDirect(workingProject, hint, batchIndex, byok);
          if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(byok?.providerId);
          }

          const nextProject = structuredClone(workingProject);
          nextProject.novel_ideas = mergeStoryIdeaHistory(
            generated,
            nextProject.novel_ideas
          );
          nextProject.selected_idea_id = null;
          if (nextProject.workflow.current_stage === 'story_input') {
            nextProject.workflow.current_stage = 'story_idea';
          }
          nextProject.workflow.approval_status = 'pending_user_approval';
          nextProject.project.updated_at = nowIso();
          nextProject.revision_history.push({
            revision_id: allocateId(nextProject, 'REV'),
            timestamp: nowIso(),
            target_type: 'story_idea',
            target_id: nextProject.project.project_id,
            version_id: null,
            action: 'GENERATED_IDEAS_DIRECT_CLIENT',
            reason: hint?.trim()
              ? `Generated ideas with topic focus: ${hint.trim()}`
              : 'Generated initial Burmese story ideas',
          });
          await persistNativeProjectUpdate(nextProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => isCurrentSingleStepSignal(signal) });
          return;
        }

        const targetProj = activeProjectRef.current ?? activeProject;
        const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
        upsertLocalProject(data);
      } finally {
        if (!singleStepAbortRef.current || singleStepAbortRef.current.signal === signal) {
          if (singleStepAbortRef.current?.signal === signal) singleStepAbortRef.current = null;
          setIsGeneratingIdeas(false);
        }
      }
    });
  };

  const handleIdeaAction = async (
    ideaId: string,
    action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT',
    payload?: { patch?: Partial<StoryIdeaItem>; reason?: string }
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeApplyIdeaAction(
          reqUid,
          activeProject.project.project_id,
          ideaId,
          { action, ...payload },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/ideas/${ideaId}/action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...payload }),
        },
        targetProj
      );
      if (!res.ok) await throwGatewayResponseError(res, 'Idea action failed.');
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      upsertLocalProject(data);
    });
  };

  const handleConceptAction = async (
    action: 'GENERATE' | 'REGENERATE' | 'EDIT' | 'APPROVE' | 'REJECT',
    payload?: {
      concept_summary?: string;
      logline?: string;
      target_tone?: string;
      visual_direction?: string;
      reason?: string;
      visual_style_config?: VisualStyleConfig;
    }
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const needsAi = action === 'GENERATE' || action === 'REGENERATE';

      if (!needsAi && useNativeStorage && reqUid) {
        const saved = await nativeApplyConceptNonAiAction(
          reqUid,
          activeProject.project.project_id,
          {
            action,
            ...payload,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }

      const signal = needsAi ? createSingleStepSignal() : undefined;
      const byok = needsAi
        ? requireStudioByokContext(ownerUid, signal)
        : getStudioByokContext(ownerUid, signal);

      if (needsAi && isNativeAiHttpAvailable() && byok) {
        const ts = nowIso();
        const workingProject = structuredClone(activeProject);
        if (payload?.visual_style_config) {
          workingProject.visualStyleConfig = normalizeVisualStyleConfig({
            ...payload.visual_style_config,
            updated_at: ts,
          });
        }
        const selectedIdea = workingProject.novel_ideas.find(
          (i) => i.idea_id === workingProject.selected_idea_id
        );
        const generatedConcept = await generateStoryConceptDirect(workingProject, selectedIdea, byok);
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        workingProject.story_concept = generatedConcept;
        workingProject.workflow.current_stage = 'story_concept';
        workingProject.workflow.approval_status = 'pending_user_approval';
        workingProject.project.updated_at = ts;
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const execConceptRequest = async () => {
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/concept/action`,
          {
            method: 'POST',
            headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
            ...(signal ? { signal } : {}),
            body: JSON.stringify(attachByokPayload({ action, ...payload }, byok)),
          },
          targetProj
        );
        if (!res.ok) await throwGatewayResponseError(res, 'Concept action failed.');
        const parsed = (await res.json()) as NovelProject;
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        return parsed;
      };
      const data = needsAi
        ? await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'))
        : await execConceptRequest();
      upsertLocalProject(data);
    }, undefined, action === 'GENERATE' || action === 'REGENERATE');
  };

  const handleInterpret = async (
    story_input: StoryInputForm,
    visualStyleConfig?: VisualStyleConfig
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        if (!story_input?.raw_idea?.trim()) {
          throw new Error('ဇာတ်လမ်းအကြံဉာဏ် (Story Idea) ကို ဦးစွာ ထည့်သွင်းပါ။');
        }
        const workingProject = structuredClone(targetProj);
        const nextStyleConfig = visualStyleConfig
          ? normalizeVisualStyleConfig({ ...visualStyleConfig, updated_at: nowIso() })
          : workingProject.visualStyleConfig;
        workingProject.story_input = story_input;
        workingProject.visualStyleConfig = nextStyleConfig;

        const interpretPool = getOrCreateStandaloneSessionPool(byok);
        interpretPool.beginNewGeneration();
        const scopedByok = { ...byok, poolManager: interpretPool };

        const profile = await interpretStoryInputDirect(story_input, scopedByok);
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }

        const nextConcept = !workingProject.story_concept.concept_summary.trim()
          ? await generateStoryConceptDirect(workingProject, null, scopedByok)
          : workingProject.story_concept;
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }

        if (story_input.title.trim()) {
          workingProject.project.title = story_input.title.trim();
        } else if (profile.extracted_title !== 'unknown') {
          workingProject.project.title = profile.extracted_title;
        }
        if (story_input.genre.trim()) {
          workingProject.project.genre = story_input.genre
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean);
        }
        workingProject.input_profile = profile;
        workingProject.story_concept = nextConcept;
        workingProject.workflow.current_stage = 'story_concept';
        workingProject.workflow.generation_status = 'idle';
        workingProject.active_job = null;
        workingProject.project.updated_at = nowIso();
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      upsertLocalProject(data);
    });
  };

  const handleBuildArchitecture = async (
    notes: string,
    visualStyleConfig?: VisualStyleConfig
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        const workingProject = structuredClone(targetProj);
        const nextStyleConfig = visualStyleConfig
          ? normalizeVisualStyleConfig({ ...visualStyleConfig, updated_at: nowIso() })
          : workingProject.visualStyleConfig;
        workingProject.visualStyleConfig = nextStyleConfig;

        const arch = await buildStoryArchitectureDirect(workingProject, notes, byok);
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }

        const timestamp = nowIso();
        workingProject.project.title = arch.title;
        workingProject.project.genre = arch.genre;
        workingProject.story_bible = {
          ...arch.story_bible,
          status: 'draft',
          confirmed_facts: [],
          approved_at: null,
        };
        workingProject.characters = arch.characters;
        workingProject.world = {
          ...arch.world,
          status: 'draft',
        };
        workingProject.chapter_outline = arch.chapter_outline;
        workingProject.chapters = [];
        workingProject.complete_novel_review = {
          approval_status: 'not_required',
          review_notes: '',
          approved_at: null,
          rejected_reason: null,
        };
        workingProject.story_memory.active_plot_threads = arch.initial_plot_threads.map((t, idx) => ({
          thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
          title: t.title,
          description: t.description,
          introduced_in: { chapter_id: null, part_id: null },
          status: 'active',
          last_updated_at: timestamp,
          planned_resolution: t.planned_resolution,
          resolution_reference: null,
        }));
        workingProject.workflow.current_stage = 'story_bible_review';
        workingProject.workflow.approval_status = 'pending_user_approval';
        workingProject.workflow.architecture_approved = false;
        workingProject.workflow.outline_approved = false;
        workingProject.workflow.bible_rejection_reason = null;
        workingProject.workflow.outline_rejection_reason = null;
        workingProject.workflow.generation_status = 'idle';
        workingProject.active_job = null;
        workingProject.project.updated_at = timestamp;
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        navigateTo('architect');
        return;
      }

      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      upsertLocalProject(data);
      navigateTo('architect');
    });
  };

  const handleUpdateProject = async (patch: Partial<NovelProject>) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      const targetProj = activeProjectRef.current ?? activeProject;
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeSaveProjectPatch(
          reqUid,
          targetProj.project.project_id,
          patch,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/projects/${targetProj.project.project_id}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to update project.');
      upsertLocalProject(data);
    });
  };

  const persistFullProjectForOutline = useCallback(
    async (
      nextProj: NovelProject,
      sessionGuard?: { uid: string | null; epoch: number; isCurrent?: () => boolean },
      expectedUpdatedAt?: string
    ): Promise<NovelProject> => {
      const reqUid = sessionGuard ? sessionGuard.uid : ownerUid ?? null;
      const reqEpoch = sessionGuard ? sessionGuard.epoch : getAuthSessionEpoch();

      

      if (useNativeStorage && reqUid) {
        const saved = await persistNativeProjectUpdate(
          nextProj,
          false,
          {
            uid: reqUid,
            epoch: reqEpoch,
            isCurrent: sessionGuard?.isCurrent,
          },
          expectedUpdatedAt
        );
        return saved;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (expectedUpdatedAt) {
        headers['X-Expected-Updated-At'] = expectedUpdatedAt;
      }
      const res = await projectApiFetch(
        nextProj.project.project_id,
        `/api/projects/${nextProj.project.project_id}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(nextProj),
        },
        nextProj
      );
      const data = await res.json();
      if ((reqUid && !isAuthSessionActive(reqUid, reqEpoch)) || (sessionGuard?.isCurrent && !sessionGuard.isCurrent())) {
        throw createAbortedRequestError();
      }
      if (!res.ok) throw new Error(data.error || 'Failed to save Novel Outline.');
      const normalized = normalizeProject(data as NovelProject);
      upsertLocalProject(normalized);
      return normalized;
    },
    [false, persistNativeProjectUpdate, projectApiFetch, upsertLocalProject, useNativeStorage, ownerUid]
  );

  const handleProceedToOutline = async (options?: Page01ToOutlineOptions) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    setSectionDirty('new_story', false);
    setLastProcess01Options(options);
    await runAction(async () => {
      const currentProj = activeProjectRef.current ?? activeProject;
      const baseUpdatedAt = currentProj.project.updated_at ?? undefined;
      const merged = await mergePage01OptionsIntoProject(currentProj, options);
      await persistFullProjectForOutline(
        merged,
        { uid: reqUid, epoch: reqEpoch },
        baseUpdatedAt
      );
      setSectionDirty('new_story', false);
      setSectionDirty('story_outline', false);
      navigateTo('story_outline', { skipDirtyCheck: true });
      return true;
    });
  };

  const handleSaveOutlineDraft = async (draft: NovelOutlineDraft): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
    const result = await runAction(async () => {
      const updated = await applyNovelOutlineDraftToProject(activeProject, draft, {
        approve: false,
        sourceTag: 'USER INPUT',
      });
      await persistFullProjectForOutline(
        updated,
        { uid: reqUid, epoch: reqEpoch },
        baseUpdatedAt
      );
      setSectionDirty('story_outline', false);
      return true;
    });
    return result === true;
  };

  const handleAiGenerateOutline = async (
    currentDraft: NovelOutlineDraft,
    continuation?: { existingChapterCount: number }
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runGenerationAction(async () => {
      setIsGeneratingOutline(true);
      const signal = createSingleStepSignal();
      try {
        const working = await applyNovelOutlineDraftToProject(activeProject, currentDraft, {
          approve: false,
          sourceTag: 'USER INPUT',
        });
        const outlineNotes = continuation
          ? `CONTINUE THE EXISTING NOVEL. Preserve chapters CH_001 through CH_${String(continuation.existingChapterCount).padStart(3, '0')} exactly in their established order and causal events. Do not rewrite or summarize them. Develop only the newly added chapters CH_${String(continuation.existingChapterCount + 1).padStart(3, '0')} through CH_${String(currentDraft.chapters.length).padStart(3, '0')}, continuing directly from the last existing chapter's ending hook. Escalate the existing conflict and advance character arcs; do not introduce an unrelated new premise.`
          : '';

        

        const byok = requireStudioByokContext(ownerUid, signal);
        if (
          !working.story_input.raw_idea.trim() &&
          !working.story_concept.concept_summary.trim()
        ) {
          const fallbackHint =
            lastProcess01Options?.topicHint?.trim() || currentDraft.title.trim();
          if (fallbackHint) {
            working.story_input.raw_idea = fallbackHint;
          } else {
            throw new Error(
              'AI ဖြင့် Outline ထုတ်ရန် ဇာတ်လမ်းအကျဉ်း (Premise) သို့မဟုတ် Page 01 မှ ဇာတ်လမ်းအကြံဉာဏ်ကို ဦးစွာ ဖြည့်သွင်းပေးပါ။'
            );
          }
        }

        if (isNativeAiHttpAvailable()) {
          const macroDraft = await generateMacroOutlineDirect(working, outlineNotes, byok);
          if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(byok?.providerId);
          }
          const updated = await applyNovelOutlineDraftToProject(working, macroDraft, {
            approve: false,
            sourceTag: 'AI GENERATED',
            aiGenerated: true,
          });
          await persistFullProjectForOutline(updated, { uid: reqUid, epoch: reqEpoch, isCurrent: () => isCurrentSingleStepSignal(signal) });
          setSectionDirty('story_outline', false);
          return;
        }

        const savedDraft = await persistFullProjectForOutline(working, {
          uid: reqUid,
          epoch: reqEpoch,
        });
        const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
        upsertLocalProject(normalizeProject(data));
        setSectionDirty('story_outline', false);
      } finally {
        if (!singleStepAbortRef.current || singleStepAbortRef.current.signal === signal) {
          if (singleStepAbortRef.current?.signal === signal) singleStepAbortRef.current = null;
          setIsGeneratingOutline(false);
        }
      }
    });
  };

  const handleApproveOutlineAndStart02 = async (draft: NovelOutlineDraft): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
    const result = await runAction(async () => {
      const updated = await applyNovelOutlineDraftToProject(activeProject, draft, {
        approve: false,
        sourceTag: 'USER INPUT',
      });
      await persistFullProjectForOutline(
        updated,
        { uid: reqUid, epoch: reqEpoch },
        baseUpdatedAt
      );
      setSectionDirty('story_outline', false);
      setSectionDirty('story_blueprint', false);
      navigateTo('story_blueprint', { skipDirtyCheck: true });
      return true;
    });
    return result === true;
  };

  const handleSaveBlueprintDraft = async (draft: StoryBlueprintDraft): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
    const result = await runAction(async () => {
      const updated = await applyStoryBlueprintDraftToProject(activeProject, draft, {
        approve: false,
        sourceTag: 'USER INPUT',
      });
      await persistFullProjectForOutline(
        updated,
        { uid: reqUid, epoch: reqEpoch },
        baseUpdatedAt
      );
      setSectionDirty('story_blueprint', false);
      return true;
    });
    return result === true;
  };

  const handleAiGenerateBlueprint = async (currentDraft: StoryBlueprintDraft) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
    await runGenerationAction(async () => {
      setIsGeneratingBlueprint(true);
      const signal = createSingleStepSignal();
      try {
        const working = await applyStoryBlueprintDraftToProject(activeProject, currentDraft, {
          approve: false,
          sourceTag: 'USER INPUT',
        });

        

        const byok = requireStudioByokContext(ownerUid, signal);
        if (
          !working.story_input.raw_idea.trim() &&
          !working.story_concept.concept_summary.trim()
        ) {
          const fallbackHint =
            currentDraft.premise.trim() ||
            lastProcess01Options?.topicHint?.trim() ||
            currentDraft.title.trim();
          if (fallbackHint) {
            working.story_input.raw_idea = fallbackHint;
          } else {
            throw new Error(
              'AI ဖြင့် Blueprint ထုတ်ရန် ဇာတ်လမ်းအကျဉ်း (Premise) သို့မဟုတ် Page 01 မှ ဇာတ်လမ်းအကြံဉာဏ်ကို ဦးစွာ ဖြည့်သွင်းပေးပါ။'
            );
          }
        }

        if (isNativeAiHttpAvailable()) {
          const bpPayload = await generateFullStoryBlueprintDirect(working, '', byok);
          if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(byok?.providerId);
          }
          const updated = applyGeneratedStoryBlueprint(
            working,
            bpPayload,
            'Generated complete V5 Full Story Blueprint from Step 1.6 Blueprint workspace'
          );
          await persistFullProjectForOutline(
            updated,
            { uid: reqUid, epoch: reqEpoch, isCurrent: () => isCurrentSingleStepSignal(signal) },
            baseUpdatedAt
          );
          setSectionDirty('story_blueprint', false);
          return;
        }

        const savedDraft = await persistFullProjectForOutline(working, {
          uid: reqUid,
          epoch: reqEpoch,
        });
        const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
        upsertLocalProject(normalizeProject(data));
        setSectionDirty('story_blueprint', false);
      } finally {
        if (!singleStepAbortRef.current || singleStepAbortRef.current.signal === signal) {
          if (singleStepAbortRef.current?.signal === signal) singleStepAbortRef.current = null;
          setIsGeneratingBlueprint(false);
        }
      }
    });
  };

  const handleApproveBlueprintAndStart02 = async (draft: StoryBlueprintDraft): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
    const result = await runAction(async () => {
      const approved = await applyStoryBlueprintDraftToProject(activeProject, draft, {
        approve: true,
        sourceTag: 'USER INPUT',
      });
      await persistFullProjectForOutline(
        approved,
        { uid: reqUid, epoch: reqEpoch },
        baseUpdatedAt
      );
      setSectionDirty('story_blueprint', false);
      navigateTo('novel_dashboard', { skipDirtyCheck: true });
      return true;
    });
    return result === true;
  };

  const handleBackToOutlineFromBlueprint = async (draft: StoryBlueprintDraft): Promise<boolean> => {
    if (!activeProject) {
      navigateTo('story_outline', { skipDirtyCheck: true });
      return true;
    }
    if (dirtySectionsRef.current.has('story_blueprint')) {
      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
      const result = await runAction(async () => {
        const updated = await applyStoryBlueprintDraftToProject(activeProject, draft, {
          approve: false,
          sourceTag: 'USER INPUT',
        });
        await persistFullProjectForOutline(
          updated,
          { uid: reqUid, epoch: reqEpoch },
          baseUpdatedAt
        );
        return true;
      });
      if (result !== true) return false;
    }
    setSectionDirty('story_blueprint', false);
    navigateTo('story_outline', { skipDirtyCheck: true });
    return true;
  };

  const handleSkipOutlineAndAuto = async (draft: NovelOutlineDraft) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    let targetProject = activeProject;
    if (dirtySectionsRef.current.has('story_outline')) {
      const savedDraft = await runAction(async () => {
        const updated = await applyNovelOutlineDraftToProject(activeProject, draft, {
          approve: false,
          sourceTag: 'USER INPUT',
        });
        return await persistFullProjectForOutline(updated, { uid: reqUid, epoch: reqEpoch });
      });
      if (!savedDraft) return;
      targetProject = savedDraft;
    }
    setSectionDirty('story_outline', false);
    await handleStartProcess01({
      ...(lastProcess01Options ?? {}),
      projectOverride: targetProject,
    });
  };

  const handleBackToInputFromOutline = async (draft: NovelOutlineDraft): Promise<boolean> => {
    if (!activeProject) {
      navigateTo('new_story', { skipDirtyCheck: true });
      return true;
    }
    if (dirtySectionsRef.current.has('story_outline')) {
      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const baseUpdatedAt = activeProject.project.updated_at ?? undefined;
      const result = await runAction(async () => {
        const updated = await applyNovelOutlineDraftToProject(activeProject, draft, {
          approve: false,
          sourceTag: 'USER INPUT',
        });
        await persistFullProjectForOutline(
          updated,
          { uid: reqUid, epoch: reqEpoch },
          baseUpdatedAt
        );
        return true;
      });
      if (result !== true) return false;
    }
    setSectionDirty('story_outline', false);
    navigateTo('new_story', { skipDirtyCheck: true });
    return true;
  };

  const handleGuardedWorkspaceUpdate = async (
    patch: Partial<NovelProject>,
    workspaceId: InternalWorkspaceId = 'architect'
  ): Promise<boolean> => {
    if (!activeProject) return false;
    const impact = await evaluateDownstreamEditImpact(activeProject, workspaceId, patch);
    if (impact.blockedReadOnly) {
      setErrorMsg(
        impact.blockReason || 'This internal workspace is read-only while pipeline execution runs.'
      );
      return false;
    }
    if (impact.requiresConfirmation) {
      const confirmed = await new Promise<boolean>((resolve) => {
        setPendingDownstreamEdit({
          workspaceId,
          patch,
          impact,
          resolve,
        });
      });
      if (!confirmed) {
        return false;
      }
    }
    await handleUpdateProject(patch);
    return true;
  };

  const handleConfirmDownstreamEdit = () => {
    if (!pendingDownstreamEdit) return;
    const { resolve } = pendingDownstreamEdit;
    setPendingDownstreamEdit(null);
    resolve(true);
  };

  const handleCancelDownstreamEdit = () => {
    if (!pendingDownstreamEdit) return;
    const { resolve } = pendingDownstreamEdit;
    setPendingDownstreamEdit(null);
    resolve(false);
  };

  const handleRestoreBackupDatabase = (db: {
    active_project_id: string;
    projects: NovelProject[];
  }) => {
    abortAllInFlightAi();
    const normalized = db.projects.map((p) =>
      normalizeProject({
        ...p,
        project_mode: p.project_mode ?? 'production',
      })
    );
    const nextActiveId = db.active_project_id || normalized[0]?.project.project_id || '';
    setProjects(normalized);
    if (nextActiveId) {
      setActiveId(nextActiveId);
    }
  };

  const handleNavigateFromContinuity = (
    targetSection: ContinuityNavigationSection,
    sceneId?: string
  ) => {
    if (targetSection === 'shots' && sceneId) {
      setSelectedShotSceneId(sceneId);
    }
    navigateTo(targetSection);
  };

  const handleSaveVisualStyle = useCallback(
    async (projectId: string, nextStyle: VisualStyleConfig) => {
      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const normalizedStyle = normalizeVisualStyleConfig(nextStyle);
      const nextSeq = (visualStyleSaveSeqRef.current.get(projectId) ?? 0) + 1;
      visualStyleSaveSeqRef.current.set(projectId, nextSeq);

      setProjects((prev) =>
        prev.map((p) => {
          if (p.project.project_id !== projectId) return p;
          const arch = p.process_architecture;
          const nextArch =
            arch?.process_02_source_snapshot
              ? {
                  ...arch,
                  process_02_source_snapshot: {
                    ...arch.process_02_source_snapshot,
                    visualStyleConfig: normalizedStyle,
                  },
                }
              : arch;
          const nextProj = normalizeProject({
            ...p,
            visualStyleConfig: normalizedStyle,
            ...(nextArch ? { process_architecture: nextArch } : {}),
            
          });
          
          return nextProj;
        })
      );

      

      try {
        if (useNativeStorage && reqUid) {
          const saved = await nativeSaveProjectPatch(
            reqUid,
            projectId,
            { visualStyleConfig: normalizedStyle },
            getSharedStorageRepository()
          );
          if (
            !isAuthSessionActive(reqUid, reqEpoch) ||
            visualStyleSaveSeqRef.current.get(projectId) !== nextSeq
          ) {
            return;
          }
          upsertLocalProject(saved);
          return;
        }
        const res = await projectApiFetch(
          projectId,
          `/api/projects/${projectId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ visualStyleConfig: normalizedStyle }),
          }
        );
        if (!res.ok) return;
        const saved = (await res.json()) as NovelProject;
        if (
          !isAuthSessionActive(reqUid, reqEpoch) ||
          visualStyleSaveSeqRef.current.get(projectId) !== nextSeq
        ) {
          return;
        }
        upsertLocalProject(saved);
      } catch {
        // Keep local normalized style in state if offline or transient error
      }
    },
    [false, projectApiFetch, upsertLocalProject, useNativeStorage, ownerUid]
  );

  const handleApproveArchitecture = async (scope: 'story_bible' | 'chapter_outline' | 'all') => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeApproveArchitecture(
          reqUid,
          activeProject.project.project_id,
          scope,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/approve-architecture`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Approval failed.');
      upsertLocalProject(data);
    });
  };

  const handleRejectArchitecture = async (
    scope: 'story_bible' | 'chapter_outline',
    reason: string
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeRejectArchitecture(
          reqUid,
          activeProject.project.project_id,
          scope,
          reason,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/architecture/reject`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope, reason }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Rejection failed.');
      upsertLocalProject(data);
    });
  };

  const handleApproveBlueprint = async (notes?: string) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeApproveBlueprint(
          reqUid,
          activeProject.project.project_id,
          getSharedStorageRepository(),
          notes
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/blueprint/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approval_notes: notes }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Blueprint approval failed.');
      upsertLocalProject(data);
    });
  };

  const handleRejectBlueprint = async (reason?: string) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeRejectBlueprint(
          reqUid,
          activeProject.project.project_id,
          getSharedStorageRepository(),
          reason
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/blueprint/reject`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Blueprint rejection failed.');
      upsertLocalProject(data);
    });
  };

  const handleGenerateSingleChapter = async (
    chapterId: string,
    mode: 'generate' | 'revise' | 'rewrite' = 'generate',
    instruction?: string,
    genOptions?: { resumeFromCheckpoint?: boolean; retryChunkIndex?: number }
  ): Promise<boolean> => {
    const targetProj = activeProjectRef.current ?? activeProject;
    if (!targetProj) return false;
    const gate = canGenerateSingleChapter(targetProj, chapterId, mode);
    if (!gate.allowed) {
      setIsMissingKeyError(false);
      setErrorMsg(gate.reason || 'Chapter generation is locked.');
      return false;
    }

    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const retryFailedChunkOnly = async () => {
      const latestProj = activeProjectRef.current ?? targetProj;
      const latestCh = latestProj.chapters.find((c) => c.chapter_id === chapterId);
      const failedChunk = latestCh?.chunks?.find((ck) => ck.status === 'failed');
      const hasCompletedChunks = Boolean(
        latestCh?.chunks?.some((ck) => ck.status === 'completed' && ck.prose_text.trim().length > 0)
      );
      if (hasCompletedChunks || failedChunk) {
        await handleGenerateSingleChapter(chapterId, mode, instruction, {
          resumeFromCheckpoint: true,
          retryChunkIndex: failedChunk?.chunk_index,
        });
      } else {
        await handleGenerateSingleChapter(chapterId, mode, instruction, genOptions);
      }
    };

    const actionResult = await runGenerationAction(async () => {
      const currentProj = activeProjectRef.current ?? targetProj;
      activeChapterGenIdRef.current = chapterId;
      const signal = createSingleStepSignal();
      const chapterRequest = { signal, suppressPersistOnAbort: false };
      singleChapterRequestRef.current = chapterRequest;
      try {
        const byok = requireStudioByokContext(ownerUid, signal);

        const nativeStartedAt = Date.now();
        if (isNativeAiHttpAvailable()) {
          const result = await runSingleChapterPipeline(currentProj, {
            chapterId,
            mode,
            userInstruction: instruction,
            resumeFromCheckpoint: genOptions?.resumeFromCheckpoint,
            retryChunkIndex: genOptions?.retryChunkIndex,
            aiGenerators: await createDirectClientPipelineGenerators(byok),
            onProgress: async (event, snapshot) => {
              const isCurrentChapterRequest = singleChapterRequestRef.current === chapterRequest;
              const allowCancelledPersist = event.status === 'cancelled' && isCurrentChapterRequest && !chapterRequest.suppressPersistOnAbort;
              if (((isCurrentSingleStepSignal(signal) && isCurrentChapterRequest) || allowCancelledPersist) && isAuthSessionActive(reqUid, reqEpoch)) {
                upsertLocalProject(snapshot);
                if (useNativeStorage && reqUid) {
                  await persistNativeProjectUpdate(snapshot, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => singleChapterRequestRef.current === chapterRequest && (!signal.aborted || allowCancelledPersist) }).catch(
                    () => undefined
                  );
                }
              }
            },
          });
          if (result.cancelled && !chapterRequest.suppressPersistOnAbort && singleChapterRequestRef.current === chapterRequest && isAuthSessionActive(reqUid, reqEpoch)) {
            await persistNativeProjectUpdate(result.project, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => singleChapterRequestRef.current === chapterRequest && isCurrentSingleStepSignal(signal) });
            return false;
          }
          if (!isCurrentSingleStepSignal(signal) || singleChapterRequestRef.current !== chapterRequest || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(byok?.providerId);
          }
          await persistNativeProjectUpdate(result.project, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => singleChapterRequestRef.current === chapterRequest && isCurrentSingleStepSignal(signal) });
          recordChapterValidationTestingLogs(
            result.project,
            chapterId,
            'production',
            Date.now() - nativeStartedAt
          );
          if (result.blockedReason) {
            setErrorMsg(result.blockedReason);
          }
          return true;
        }

        throw new Error('Native Direct AI transport is unavailable. Chapter generation is fail-closed; no remote server fallback is permitted.');
      } finally {
        if (activeChapterGenIdRef.current === chapterId) activeChapterGenIdRef.current = null;
        if (singleStepAbortRef.current?.signal === signal) singleStepAbortRef.current = null;
        if (singleChapterRequestRef.current === chapterRequest) singleChapterRequestRef.current = null;
      }
    }, retryFailedChunkOnly);
    return Boolean(actionResult);
  };

  const handleCancelSingleChapter = async (chapterId: string) => {
    const currentProj = activeProjectRef.current ?? activeProject;
    if (!currentProj) return;
    const wasInFlight = Boolean(
      singleStepAbortRef.current &&
        !singleStepAbortRef.current.signal.aborted &&
        activeChapterGenIdRef.current === chapterId
    );
    if (singleStepAbortRef.current && !singleStepAbortRef.current.signal.aborted) {
      singleStepAbortRef.current.abort();
    }
    singleStepAbortRef.current = null;
    activeChapterGenIdRef.current = null;
    workflowLiveStore.resetIdle();

    

    if (useNativeStorage || isNativeAiHttpAvailable()) {
      const targetChapter = currentProj.chapters.find((c) => c.chapter_id === chapterId);
      if (
        !wasInFlight &&
        targetChapter &&
        (targetChapter.chapter_lifecycle_status === 'GENERATING' ||
          targetChapter.chapter_lifecycle_status === 'PAUSED' ||
          currentProj.active_job?.chapter_id === chapterId)
      ) {
        const cancelledProj = markChapterGenerationInterruptedOrFailed(
          structuredClone(currentProj),
          chapterId,
          'CANCELLED',
          'Chapter generation cancelled by user.',
          targetChapter.chunks
        );
        await persistNativeProjectUpdate(cancelledProj, false, {
          uid: ownerUid ?? null,
          epoch: getAuthSessionEpoch(),
        });
      }
      return;
    }

    try {
      const res = await apiFetch(
        `/api/studio/${currentProj.project.project_id}/chapters/${chapterId}/cancel`,
        { method: 'POST' }
      );
      if (res.ok) {
        const updated = (await res.json()) as NovelProject;
        upsertLocalProject(updated);
      }
    } catch {
      // ignore cancellation network errors after local abort
    }
  };

  const handleSingleChapterAction = async (
    chapterId: string,
    action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { summary?: string; reason?: string; edited_text?: string; issue_id?: string }
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const shouldNavigateToPage04 = await runAction(async () => {
      

      if (
        useNativeStorage &&
        reqUid &&
        (action === 'APPROVE' ||
          action === 'REJECT' ||
          action === 'RESOLVE_ISSUE' ||
          (action === 'EDIT' && !isNativeAiHttpAvailable()))
      ) {
        const saved = await nativeApplySingleChapterAction(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          {
            action,
            summary: payload?.summary,
            reason: payload?.reason,
            editedText: payload?.edited_text,
            issueId: payload?.issue_id,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
        upsertLocalProject(saved);
        return action === 'APPROVE';
      }

      const needsAi = action === 'EDIT';
      const signal = needsAi ? createSingleStepSignal() : undefined;
      const byok = needsAi ? getStudioByokContext(ownerUid, signal) : null;

      if (needsAi && isNativeAiHttpAvailable() && useNativeStorage && reqUid) {
        if (!payload?.edited_text?.trim()) {
          throw new Error('Edited Burmese novel text cannot be empty.');
        }
        const saved = await nativeApplySingleChapterAction(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          {
            action: 'EDIT',
            reason: payload.reason,
            editedText: payload.edited_text,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
        upsertLocalProject(saved);
        return false;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const execChapterAction = async () => {
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/chapters/${chapterId}/action`,
          {
            method: 'POST',
            headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
            ...(signal ? { signal } : {}),
            body: JSON.stringify(attachByokPayload({ action, ...payload }, byok)),
          },
          targetProj
        );
        if (!res.ok) await throwGatewayResponseError(res, 'Chapter action failed.');
        const parsed = (await res.json()) as NovelProject;
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        return parsed;
      };
      const tStart = Date.now();
      const data = needsAi
        ? await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'))
        : await execChapterAction();
      if (needsAi) {
        recordChapterValidationTestingLogs(data, chapterId, 'production', Date.now() - tStart);
      }
      upsertLocalProject(data);
      return action === 'APPROVE';
    });
    if (shouldNavigateToPage04 && sectionRef.current === 'novel') {
      setPage4ResetKey((k) => k + 1);
      navigateTo('cinematic_dashboard', { skipDirtyCheck: true });
    }
  };

  const handleGeneratePart = async (
    chapterId: string,
    partNumber: number,
    mode: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    streamHooks?: {
      signal?: AbortSignal;
      onChunk?: (chunk: string, accumulated: string, pct: number) => void;
    }
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        if (mode === 'generate') {
          const gate = canGeneratePart(activeProject, chapterId, partNumber);
          if (!gate.allowed) throw new Error(gate.reason || 'Part generation is locked.');
        }
        const chapter = activeProject.chapters.find((c) => c.chapter_id === chapterId);
        const existingPart = chapter?.parts.find((p) => p.part_number === partNumber);
        const payload = await generateNovelPartWithValidationDirect(
          activeProject,
          chapterId,
          partNumber,
          mode,
          instruction,
          existingPart,
          byok
        );
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        const applyMode =
          mode === 'revise' ? 'revised' : mode === 'rewrite' ? 'rewritten' : 'generated';
        const updated = applyPartDraft(
          activeProject,
          chapterId,
          payload,
          applyMode,
          instruction ?? null
        );
        updated.active_job = null;
        await persistNativeProjectUpdate(updated, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const partStart = Date.now();
      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      recordPartValidationTestingLogs(
        data,
        chapterId,
        partNumber,
        'production',
        Date.now() - partStart
      );
      upsertLocalProject(data);
    });
  };

  const handlePartAction = async (
    chapterId: string,
    partId: string,
    action: 'APPROVE' | 'APPROVE_AND_CONTINUE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { reason?: string; edited_text?: string; issue_id?: string }
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();

      if (
        useNativeStorage &&
        reqUid &&
        (action === 'APPROVE' || action === 'REJECT' || action === 'RESOLVE_ISSUE')
      ) {
        const saved = await nativeApplyPartNonAiAction(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          partId,
          {
            action,
            reason: payload?.reason,
            issue_id: payload?.issue_id,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }

      const needsAiRequired = action === 'EDIT';
      const needsAiForContinue = action === 'APPROVE_AND_CONTINUE';
      const signal = needsAiRequired || needsAiForContinue ? createSingleStepSignal() : undefined;
      const byok = needsAiRequired
        ? requireStudioByokContext(ownerUid, signal)
        : needsAiForContinue
        ? getStudioByokContext(ownerUid, signal)
        : null;

      if (isNativeAiHttpAvailable() && action === 'EDIT') {
        if (!payload?.edited_text?.trim()) {
          throw new Error('Edited Burmese novel text cannot be empty.');
        }
        const ch = activeProject.chapters.find((c) => c.chapter_id === chapterId);
        const pt = ch?.parts.find((p) => p.part_id === partId);
        if (!pt) throw new Error('Part not found.');
        const activeByok = byok ?? requireStudioByokContext(ownerUid, signal);
        const reval = await revalidateEditedPartDirect(
          activeProject,
          chapterId,
          pt,
          payload.edited_text,
          activeByok
        );
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(activeByok.providerId);
        }
        const updated = applyPartDraft(
          activeProject,
          chapterId,
          {
            part_number: pt.part_number,
            title: pt.title,
            narrative_objective: pt.narrative_objective,
            estimated_length: `${payload.edited_text.length} chars (Direct BYOK Validated)`,
            novel_text: payload.edited_text,
            opening_state: pt.opening_state,
            ending_state: reval.ending_state,
            part_summary: reval.part_summary,
            continuity_report: reval.continuity_report,
            quality_report: reval.quality_report,
            memory_update_proposal: pt.memory_update_proposal,
          },
          'edited',
          payload.reason || 'Manual author edit',
          pt.approval_status === 'approved'
        );
        await persistNativeProjectUpdate(updated, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      if (isNativeAiHttpAvailable() && action === 'APPROVE_AND_CONTINUE') {
        let updated = approvePartTransaction(activeProject, chapterId, partId);
        updated = await persistNativeProjectUpdate(updated, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        const ch = updated.chapters.find((c) => c.chapter_id === chapterId);
        const approvedCount = ch?.parts.filter((p) => p.approval_status === 'approved').length ?? 0;
        const nextPartNumber = approvedCount + 1;
        const gate = canGeneratePart(updated, chapterId, nextPartNumber);
        if (gate.allowed) {
          const activeByok = byok ?? requireStudioByokContext(ownerUid, signal);
          const nextPayload = await generateNovelPartWithValidationDirect(
            updated,
            chapterId,
            nextPartNumber,
            'generate',
            undefined,
            undefined,
            activeByok
          );
          if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(activeByok.providerId);
          }
          updated = applyPartDraft(updated, chapterId, nextPayload, 'generated');
          await persistNativeProjectUpdate(updated, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        }
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const execPartAction = async () => {
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/chapters/${chapterId}/parts/${partId}/action`,
          {
            method: 'POST',
            headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
            ...(signal ? { signal } : {}),
            body: JSON.stringify(attachByokPayload({ action, ...payload }, byok)),
          },
          targetProj
        );
        if (!res.ok) {
          const raw = (await res.json().catch(() => ({}))) as {
            error?: string;
            code?: string;
            project?: NovelProject;
          };
          if (action === 'APPROVE_AND_CONTINUE' && raw.project && isAuthSessionActive(reqUid, reqEpoch)) {
            // Current part approval succeeded even if next-part generation missed BYOK key
            upsertLocalProject(raw.project);
          }
          if (raw.code === 'MISSING_API_KEY') {
            throw createMissingApiKeyError({ message: raw.error });
          }
          throw new Error(raw.error || 'Part action failed.');
        }
        const parsed = (await res.json()) as NovelProject;
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        return parsed;
      };
      const data =
        needsAiRequired || needsAiForContinue
          ? await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'))
          : await execPartAction();
      upsertLocalProject(data);
    }, undefined, action === 'EDIT' || action === 'APPROVE_AND_CONTINUE');
  };

  const handleApproveChapter = async (chapterId: string, summary?: string) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const approved = await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeApproveChapter(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          summary,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
        upsertLocalProject(saved);
        return true;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/chapters/${chapterId}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ summary }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
      if (!res.ok) throw new Error(data.error || 'Chapter approval failed.');
      upsertLocalProject(data);
      return true;
    });
    if (approved && sectionRef.current === 'novel') {
      setPage4ResetKey((k) => k + 1);
      navigateTo('cinematic_dashboard', { skipDirtyCheck: true });
    }
  };

  const handleRejectChapter = async (chapterId: string, reason?: string) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeRejectChapter(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          reason,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/chapters/${chapterId}/reject`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Chapter rejection failed.');
      upsertLocalProject(data);
    });
  };

  const handleCompleteNovelAction = async (
    action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT',
    payload?: {
      review_notes?: string;
      reason?: string;
      chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string }>;
    }
  ): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const result = await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeCompleteNovelAction(
          reqUid,
          activeProject.project.project_id,
          { action, ...payload },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
        upsertLocalProject(saved);
        if (action === 'APPROVE') {
          setPage4ResetKey((k) => k + 1);
          navigateTo('cinematic_dashboard');
        }
        return true;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/novel/complete-action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...payload }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
      if (!res.ok) throw new Error(data.error || 'Complete novel action failed.');
      upsertLocalProject(data);
      if (action === 'APPROVE') {
        setPage4ResetKey((k) => k + 1);
        navigateTo('cinematic_dashboard');
      }
      return true;
    });
    return result === true;
  };

  const handleSaveCinematicIntelligence = async (
    cinematicIntelligence: CinematicIntelligenceData,
    reason?: string
  ): Promise<boolean> => {
    if (!activeProject) return false;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const result = await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeUpdateCinematicIntelligence(
          reqUid,
          activeProject.project.project_id,
          cinematicIntelligence,
          reason,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
        upsertLocalProject(saved);
        return true;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/cinematic-intelligence`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cinematic_intelligence: cinematicIntelligence, reason }),
        },
        targetProj
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return false;
      if (!res.ok) throw new Error(data.error || 'Failed to save Cinematic Intelligence.');
      upsertLocalProject(data);
      return true;
    });
    return result === true;
  };

  const getNativeProcess02View = (project: NovelProject): NovelProject => {
    const snapStyle = project.process_architecture?.process_02_source_snapshot?.visualStyleConfig;
    return snapStyle
      ? { ...project, visualStyleConfig: normalizeVisualStyleConfig(snapStyle) }
      : project;
  };

  const handleConvertChapterToScreenplay = async (chapterId: string) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        const gate = canConvertChapterToScreenplay(activeProject, chapterId);
        if (!gate.allowed) throw new Error(gate.reason || 'Screenplay conversion is locked.');
        const workingProject = structuredClone(activeProject);
        const styleView = getNativeProcess02View(workingProject);
        const newScenes = await convertChapterToScenesDirect(styleView, chapterId, byok);
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        const remaining = workingProject.scenes.filter(
          (s) => !(s.source_chapter_id === chapterId && s.approval_status !== 'approved')
        );
        workingProject.scenes = [...remaining, ...newScenes].map((s, idx) => ({
          ...s,
          scene_number: idx + 1,
        }));
        workingProject.workflow.current_stage = 'ready_for_screenplay';
        workingProject.workflow.screenplay_approval_status = 'pending_user_approval';
        workingProject.project.updated_at = nowIso();
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const spStart = Date.now();
      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      recordProcess02ValidationTestingLogs(data, 'production', Date.now() - spStart);
      upsertLocalProject(data);
    });
  };

  const handleScreenplayAction = async (
    chapterId: string,
    action: 'APPROVE' | 'REJECT',
    reason?: string
  ) => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeApplyScreenplayAction(
          reqUid,
          activeProject.project.project_id,
          chapterId,
          action,
          reason,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/chapters/${chapterId}/screenplay/action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, reason }),
        },
        targetProj
      );
      if (!res.ok) await throwGatewayResponseError(res, 'Screenplay action failed.');
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      upsertLocalProject(data);
    });
  };

  const handleSceneAction = async (
    sceneId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const needsAi = action === 'REGENERATE';

      if (!needsAi && useNativeStorage && reqUid) {
        const saved = await nativeApplySceneNonAiAction(
          reqUid,
          activeProject.project.project_id,
          sceneId,
          action,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }

      const signal = needsAi ? createSingleStepSignal() : undefined;
      const byok = needsAi ? requireStudioByokContext(ownerUid, signal) : null;

      if (needsAi && isNativeAiHttpAvailable() && byok) {
        const workingProject = structuredClone(activeProject);
        const sceneIdx = workingProject.scenes.findIndex((s) => s.scene_id === sceneId);
        if (sceneIdx < 0) throw new Error('Scene not found.');
        const target = workingProject.scenes[sceneIdx];
        const styleView = getNativeProcess02View(workingProject);
        const regenerated = await convertChapterToScenesDirect(
          styleView,
          target.source_chapter_id,
          byok
        );
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        const match = regenerated[0];
        const ts = nowIso();
        if (match) {
          workingProject.scenes[sceneIdx] = {
            ...match,
            scene_id: target.scene_id,
            scene_number: target.scene_number,
            approval_status: 'pending_user_approval',
            updated_at: ts,
          };
        }
        workingProject.project.updated_at = ts;
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const execSceneAction = async () => {
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/scenes/${sceneId}/action`,
          {
            method: 'POST',
            headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
            ...(signal ? { signal } : {}),
            body: JSON.stringify(attachByokPayload({ action }, byok)),
          },
          targetProj
        );
        if (!res.ok) await throwGatewayResponseError(res, 'Scene action failed.');
        const parsed = (await res.json()) as NovelProject;
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        return parsed;
      };
      const data = needsAi
        ? await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'))
        : await execSceneAction();
      upsertLocalProject(data);
    }, undefined, action === 'REGENERATE');
  };

  const handleApproveScene = async (sceneId: string) => {
    await handleSceneAction(sceneId, 'APPROVE');
  };

  const handleGenerateShotsForScene = async (sceneId: string) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        const workingProject = structuredClone(activeProject);
        const scene = workingProject.scenes.find((s) => s.scene_id === sceneId);
        if (!scene) throw new Error('Scene not found.');
        const styleView = getNativeProcess02View(workingProject);
        const generatedShots = await generateShotsForSceneDirect(styleView, scene, byok);
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        const generatedShotIds = new Set(generatedShots.map((shot) => shot.shot_id));
        workingProject.shots = applyShotSequenceTransitionsToTargets(
          styleView,
          [...workingProject.shots, ...generatedShots],
          workingProject.scenes,
          generatedShotIds
        );
        workingProject.project.updated_at = nowIso();
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const shotStart = Date.now();
      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      recordProcess02ValidationTestingLogs(data, 'production', Date.now() - shotStart);
      upsertLocalProject(data);
    });
  };

  const handleShotAction = async (
    shotId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const needsAi = action === 'REGENERATE';

      if (!needsAi && useNativeStorage && reqUid) {
        const saved = await nativeApplyShotNonAiAction(
          reqUid,
          activeProject.project.project_id,
          shotId,
          action,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }

      const signal = needsAi ? createSingleStepSignal() : undefined;
      const byok = needsAi ? requireStudioByokContext(ownerUid, signal) : null;

      if (needsAi && isNativeAiHttpAvailable() && byok) {
        const workingProject = structuredClone(activeProject);
        const shotIdx = workingProject.shots.findIndex((s) => s.shot_id === shotId);
        if (shotIdx < 0) throw new Error('Shot not found.');
        const target = workingProject.shots[shotIdx];
        const scene = workingProject.scenes.find((s) => s.scene_id === target.scene_id);
        const ts = nowIso();
        if (scene) {
          const styleView = getNativeProcess02View(workingProject);
          const refined = await refineShotPromptsDirect(
            styleView,
            target,
            'Regenerate the first_frame_prompt, last_frame_prompt, motion_prompt, and negative_prompt for this shot with fresh cinematic staging while preserving exact scene continuity.',
            byok
          );
          if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
            throw createAbortedRequestError(byok?.providerId);
          }
          workingProject.shots[shotIdx] = {
            ...target,
            ...refined,
            approval_status: 'pending_user_approval',
            updated_at: ts,
          };
          workingProject.shots = applyShotSequenceTransitionsToTargets(
            styleView,
            workingProject.shots,
            workingProject.scenes,
            [target.shot_id]
          );
        }
        workingProject.project.updated_at = ts;
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const execShotAction = async () => {
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/shots/${shotId}/action`,
          {
            method: 'POST',
            headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
            ...(signal ? { signal } : {}),
            body: JSON.stringify(attachByokPayload({ action }, byok)),
          },
          targetProj
        );
        if (!res.ok) await throwGatewayResponseError(res, 'Shot action failed.');
        const parsed = (await res.json()) as NovelProject;
        if (signal?.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        return parsed;
      };
      const data = needsAi
        ? await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'))
        : await execShotAction();
      upsertLocalProject(data);
    }, undefined, action === 'REGENERATE');
  };

  const handleRefineShot = async (shotId: string, instruction: string) => {
    if (!activeProject) return;
    await runGenerationAction(async () => {
      

      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      const signal = createSingleStepSignal();
      const byok = requireStudioByokContext(ownerUid, signal);

      if (isNativeAiHttpAvailable()) {
        if (!instruction.trim()) {
          throw new Error('Refinement instruction is required.');
        }
        const workingProject = structuredClone(activeProject);
        const shotIdx = workingProject.shots.findIndex((s) => s.shot_id === shotId);
        if (shotIdx < 0) throw new Error('Shot not found.');
        const styleView = getNativeProcess02View(workingProject);
        const refined = await refineShotPromptsDirect(
          styleView,
          workingProject.shots[shotIdx],
          instruction,
          byok
        );
        if (!isCurrentSingleStepSignal(signal) || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError(byok?.providerId);
        }
        const originalShot = workingProject.shots[shotIdx];
        workingProject.shots[shotIdx] = {
          ...originalShot,
          ...refined,
          ...(originalShot.approval_status === 'approved'
            ? { approval_status: 'pending_user_approval' as const }
            : {}),
          updated_at: nowIso(),
        };
        workingProject.shots = applyShotSequenceTransitionsToTargets(
          styleView,
          workingProject.shots,
          workingProject.scenes,
          [originalShot.shot_id]
        );
        workingProject.project.updated_at = nowIso();
        await persistNativeProjectUpdate(workingProject, false, { uid: reqUid, epoch: reqEpoch, isCurrent: () => !signal || isCurrentSingleStepSignal(signal) });
        return;
      }

      const targetProj = activeProjectRef.current ?? activeProject;
      const data = await Promise.reject(new Error('Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.'));
      upsertLocalProject(data);
    });
  };

  const handleExportNovel = async (format: 'json' | 'txt' | 'markdown') => {
    if (!activeProject) {
      throw new Error('No active project.');
    }
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const res = await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const { project: savedProj, exportResult } = await nativeExportNovel(
          reqUid,
          activeProject.project.project_id,
          format,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError();
        }
        upsertLocalProject(savedProj);
        return exportResult;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const r = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/export?format=${format}`,
        undefined,
        targetProj
      );
      const data = await r.json();
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) {
        throw createAbortedRequestError();
      }
      if (!r.ok) throw new Error(data.error || 'Export failed.');
      return data;
    });
    if (!res) throw new Error('Export failed.');
    return res;
  };

  const handleClearJob = async () => {
    if (!activeProject) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    await runAction(async () => {
      
      if (useNativeStorage && reqUid) {
        const saved = await nativeClearActiveJob(
          reqUid,
          activeProject.project.project_id,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(saved);
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/clear-job`,
        {
          method: 'POST',
        },
        targetProj
      );
      const data = await res.json();
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      if (res.ok) upsertLocalProject(data);
    });
  };

  const handleDismissToast = useCallback((id: string) => {
    setActiveToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, dismissed: true } : t))
    );
  }, []);

  const handleAcknowledgeError = useCallback(
    async (stageId: NotificationStageId) => {
      setActiveToasts((prev) =>
        prev.map((t) =>
          t.stage_id === stageId ? { ...t, acknowledged: true, dismissed: true } : t
        )
      );
      if (!activeProject) return;
      
      const reqUid = ownerUid ?? null;
      const reqEpoch = getAuthSessionEpoch();
      try {
        if (useNativeStorage && reqUid) {
          const saved = await nativeAcknowledgeNotifications(
            reqUid,
            activeProject.project.project_id,
            stageId,
            getSharedStorageRepository()
          );
          if (!isAuthSessionActive(reqUid, reqEpoch)) return;
          upsertLocalProject(saved);
          return;
        }
        const targetProj = activeProjectRef.current ?? activeProject;
        const res = await projectApiFetch(
          targetProj.project.project_id,
          `/api/studio/${targetProj.project.project_id}/notifications/acknowledge`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stage_id: stageId }),
          },
          targetProj
        );
        if (res.ok) {
          const data = await res.json();
          if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
          upsertLocalProject(data);
        }
      } catch {
        // Ignore network warning after local dismissal
      }
    },
    [activeProject, false, upsertLocalProject, useNativeStorage, ownerUid]
  );

  const consumeProcessStream = async (
    res: Response,
    processKind: ProcessKind,
    streamGen: number,
    signal?: AbortSignal,
    sessionGuard?: { uid: string | null; epoch: number }
  ) => {
    const reqUid = sessionGuard ? sessionGuard.uid : ownerUid ?? null;
    const reqEpoch = sessionGuard ? sessionGuard.epoch : getAuthSessionEpoch();
    if (!res.body) {
      throw new Error('Streaming response unavailable.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalBlockedReason: string | null = null;

    const streamByok = getStudioByokContext(reqUid);
    const pipelineLabel =
      processKind === 'process_01'
        ? 'Process 01 · Novel Pipeline Stream'
        : 'Process 02 · Cinematic Pipeline Stream';
    const streamSession = createWebStreamLogSession({
      sessionKey: `PIPE_${processKind}_${streamGen}`,
      operation: pipelineLabel,
      stage: processKind.toUpperCase(),
      processScope: processKind === 'process_02' ? 'process_02' : 'process_01',
      byok: streamByok as never,
      initialTotalChunks: processKind === 'process_01' ? 6 : 10,
    });

    const processLine = (line: string) => {
      if (signal?.aborted || (reqUid && !isAuthSessionActive(reqUid, reqEpoch))) {
        throw createAbortedRequestError();
      }
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed) as
        | {
            type: 'workflow_status';
            snapshot: Partial<WorkflowLiveSnapshot>;
          }
        | {
            type: 'api_attempt';
            attempt: ServerApiAttemptPayload;
          }
        | {
            type: 'ai_chunk';
            chunk: ServerAiChunkPayload;
          }
        | {
            type: 'progress';
            processKind?: ProcessKind;
            event: WorkflowNotificationEvent;
            project: NovelProject;
          }
        | { type: 'paused'; processKind?: ProcessKind; project: NovelProject }
        | { type: 'cancelled'; processKind?: ProcessKind; project: NovelProject }
        | {
            type: 'done';
            processKind?: ProcessKind;
            completed: boolean;
            awaitingUserApproval?: boolean;
            blockedReason: string | null;
            project: NovelProject;
          }
        | {
            type: 'error';
            error: string;
            code?: string;
            httpStatus?: number;
            retryResetKnown?: boolean;
            retryAfterMs?: number;
            errorDetails?: WorkflowErrorDetails;
            timedOutPhase?: 'response_start' | 'overall';
          };

      if (msg.type === 'workflow_status') {
        if (msg.snapshot) {
          workflowLiveStore.patch(msg.snapshot);
          streamSession.onWorkflowStatus(msg.snapshot);
        }
      } else if (msg.type === 'api_attempt') {
        if (msg.attempt) {
          streamSession.onApiAttempt(msg.attempt);
        }
      } else if (msg.type === 'ai_chunk') {
        if (msg.chunk) {
          streamSession.onAiChunk(msg.chunk);
        }
      } else if (msg.type === 'progress') {
        const ev = msg.event;
        const pState = getProcessExecutionState(msg.project, processKind);
        const totalStages = Math.max(1, pState.stages.length || 5);
        streamSession.onStageProgress(ev, pState.progress_percent ?? 0, totalStages);
        if (streamGen === streamGenRef.current[processKind]) {
          upsertLocalProject(msg.project);
        }
        setActiveToasts((prev) => {
          if (
            (msg.event.stage_id === 'final_output_ready' ||
              msg.event.stage_id === 'creating_story_bible') &&
            msg.event.status === 'completed'
          ) {
            const persistentErrors = prev.filter(
              (t) =>
                (t.status === 'failed' || t.status === 'blocked') && !t.acknowledged
            );
            return [...persistentErrors, { ...msg.event, dismissed: false }];
          }
          const withoutSameStage = prev.filter((t) => t.stage_id !== msg.event.stage_id);
          return [...withoutSameStage, { ...msg.event, dismissed: false }];
        });
      } else if (msg.type === 'paused' || msg.type === 'cancelled') {
        streamSession.pauseOrCancel(
          msg.type,
          msg.type === 'paused' ? 'Pipeline paused at checkpoint.' : 'Pipeline cancelled.'
        );
        upsertLocalProject(msg.project);
      } else if (msg.type === 'done') {
        streamSession.complete({
          summary:
            msg.blockedReason ||
            (msg.awaitingUserApproval
              ? 'Process 01 completed and awaiting user approval.'
              : 'Pipeline execution completed.'),
          previewSnippet:
            msg.blockedReason ||
            (msg.awaitingUserApproval
              ? 'Novel draft ready for user approval.'
              : processKind === 'process_02'
              ? `Generated ${msg.project.scenes.length} scene(s) and ${msg.project.shots.length} shot(s) (${msg.project.shots.length * 3} Flow AI prompts).`
              : 'Pipeline stream completed.'),
          blockedReason: msg.blockedReason,
        });
        if (processKind === 'process_02') {
          recordProcess02ValidationTestingLogs(
            msg.project,
            'production',
            Date.now() - streamSession.startedAt
          );
        } else {
          for (const ch of msg.project.chapters) {
            recordChapterValidationTestingLogs(
              msg.project,
              ch.chapter_id,
              'production',
              Date.now() - streamSession.startedAt
            );
          }
        }
        upsertLocalProject(msg.project);
        finalBlockedReason = msg.blockedReason;
      } else if (msg.type === 'error') {
        streamSession.fail(msg.error, { isCancelled: false });
        if (msg.code === 'MISSING_API_KEY') {
          throw createMissingApiKeyError({ message: msg.error });
        }
        const err = new Error(msg.error) as Error & {
          code?: string;
          httpStatus?: number;
          retryResetKnown?: boolean;
          retryAfterMs?: number;
          errorDetails?: WorkflowErrorDetails;
          timedOutPhase?: 'response_start' | 'overall';
        };
        if (msg.code) err.code = msg.code;
        if (typeof msg.httpStatus === 'number') err.httpStatus = msg.httpStatus;
        if (typeof msg.retryResetKnown === 'boolean') err.retryResetKnown = msg.retryResetKnown;
        if (typeof msg.retryAfterMs === 'number') err.retryAfterMs = msg.retryAfterMs;
        if (msg.errorDetails) err.errorDetails = msg.errorDetails;
        if (msg.timedOutPhase) err.timedOutPhase = msg.timedOutPhase;
        throw err;
      }
    };

    workflowLiveStore.registerActivePassHandler(() => {
      void apiFetch('/api/studio/workflow/pass', { method: 'POST' }).catch(() => undefined);
      return true;
    });

    try {
      while (true) {
        if (signal?.aborted || (reqUid && !isAuthSessionActive(reqUid, reqEpoch))) {
          throw createAbortedRequestError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (signal?.aborted || (reqUid && !isAuthSessionActive(reqUid, reqEpoch))) {
          throw createAbortedRequestError();
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      if (!signal?.aborted && !(reqUid && !isAuthSessionActive(reqUid, reqEpoch)) && buffer.trim()) {
        processLine(buffer);
      }
      if (!streamSession.isFinalized()) {
        streamSession.complete({ summary: `${pipelineLabel} finished.` });
      }
    } catch (err) {
      if (!streamSession.isFinalized()) {
        const cancelled = Boolean(signal?.aborted) || isAbortedError(err);
        streamSession.fail(
          err instanceof Error ? err.message : `${pipelineLabel} failed.`,
          { isCancelled: cancelled }
        );
      }
      throw err;
    } finally {
      workflowLiveStore.registerActivePassHandler(null);
      reader.releaseLock();
    }

    if (finalBlockedReason) {
      setErrorMsg(finalBlockedReason);
    }
  };

const executeNativePipeline = async (
    targetProject: NovelProject,
    processKind: ProcessKind,
    streamGen: number,
    abortController: AbortController,
    byok: ReturnType<typeof requireStudioByokContext>,
    pipelineOptions: {
      resumeFromCheckpoint: boolean;
      topicHint?: string;
      inputMode?: StoryCreationMode;
      selectedIdeaId?: string;
      storyInput?: StoryInputForm;
      myOwnStoryConfig?: MyOwnStoryConfig;
      visualStyleConfig?: VisualStyleConfig;
      chatgptImport?: ChatGptImportRecord | null;
      chapterId?: string;
    }
  ) => {
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    const actionEpoch = runActionEpochRef.current.current();
    const isCurrentAction = () => runActionEpochRef.current.isCurrent(actionEpoch);
    let executionProject = targetProject;
    let process02CasBaseline: Process02CasBaseline | null = null;
    const controlState: {
      action: ProductionControlAction;
      listeners: Set<() => void>;
      suppressPersistOnAbort: boolean;
    } = {
      action: 'none',
      listeners: new Set(),
      suppressPersistOnAbort: false,
    };
    nativeControlRefs.current[processKind] = controlState;

    const controlSignal: ProductionControlSignal = {
      getRequestedAction: () => controlState.action,
      subscribeInterrupt: (listener) => {
        controlState.listeners.add(listener);
        return () => {
          controlState.listeners.delete(listener);
        };
      },
    };

    const onAbort = () => {
      if (controlState.action === 'none') {
        controlState.action = 'cancel';
      }
      controlState.listeners.forEach((l) => l());
    };
    abortController.signal.addEventListener('abort', onAbort, { once: true });

    const nativeStartedAt = Date.now();
    const nativeStreamId = `PROD_NATIVE_${processKind}_${streamGen}`;
    const nativeLabel =
      processKind === 'process_01'
        ? 'Process 01 · Novel Pipeline (Native)'
        : 'Process 02 · Cinematic Pipeline (Native)';
    let nativeEventCount = 0;

    try {
      if (processKind === 'process_02') {
        if (!reqUid || !isAuthSessionActive(reqUid, reqEpoch)) {
          throw createAbortedRequestError();
        }
        const persistedProject = await getSharedStorageRepository().getProject(
          reqUid,
          targetProject.project.project_id
        );
        if (!isAuthSessionActive(reqUid, reqEpoch) || abortController.signal.aborted) {
          throw createAbortedRequestError();
        }
        if (!persistedProject) {
          throw new Error('Process 02 approval state could not be reloaded from local storage.');
        }
        const persistedGate = await validateApprovedNovelSnapshotForProcess02(persistedProject);
        const requestedGate = await validateApprovedNovelSnapshotForProcess02(targetProject);
        if (!isCurrentAction()) throw createAbortedRequestError();
        if (
          !persistedGate.valid ||
          !requestedGate.valid ||
          persistedGate.snapshot.version_id !== requestedGate.snapshot.version_id ||
          persistedGate.snapshot.content_digest !== requestedGate.snapshot.content_digest
        ) {
          throw new Error(
            persistedGate.valid
              ? 'Process 02 approval changed before native execution. Reload and approve the current content.'
              : persistedGate.reason
          );
        }
        process02CasBaseline = await captureProcess02CasBaseline(reqUid, persistedProject, validateApprovedNovelSnapshotForProcess02);
        if (!isCurrentAction()) throw createAbortedRequestError();
        executionProject = persistedProject;
      }

      const generators = await createDirectClientPipelineGenerators({
        ...byok,
        signal: abortController.signal,
      });

      const commonOptions = {
        resumeFromCheckpoint: pipelineOptions.resumeFromCheckpoint,
        topicHint: pipelineOptions.topicHint,
        inputMode: pipelineOptions.inputMode,
        selectedIdeaId: pipelineOptions.selectedIdeaId,
        storyInput: pipelineOptions.storyInput,
        myOwnStoryConfig: pipelineOptions.myOwnStoryConfig,
        visualStyleConfig: pipelineOptions.visualStyleConfig,
        chatgptImport: pipelineOptions.chatgptImport,
        chapterId: pipelineOptions.chapterId,
        stepDelayMs: 60,
        aiGenerators: generators,
        controlSignal,
        onProgress: async (event: WorkflowNotificationEvent, snapshot: NovelProject) => {
          if (streamGen !== streamGenRef.current[processKind] || abortController.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
          let checkpointProject = snapshot;
          if (processKind === 'process_02' && reqUid) {
            if (!process02CasBaseline) throw new Error('Process 02 CAS baseline is unavailable. Reload and revalidate before retrying.');
            const repo = getSharedStorageRepository();
            checkpointProject = await saveProcess02ProjectWithCas(repo, process02CasBaseline, normalizeProject({ ...snapshot, owner_uid: reqUid }), validateApprovedNovelSnapshotForProcess02, () => streamGen === streamGenRef.current[processKind] && !abortController.signal.aborted && controlState.action !== 'cancel' && isAuthSessionActive(reqUid, reqEpoch) && isCurrentAction());
            upsertLocalProject(checkpointProject);
          }
          nativeEventCount += 1;
          const pState = getProcessExecutionState(snapshot, processKind);
          const totalNativeStages = Math.max(1, pState.stages.length || (processKind === 'process_02' ? 10 : 6));
          const rawNativeStage = event.stage_number || nativeEventCount;
          const normalizedNativeStage =
            processKind === 'process_02' && rawNativeStage >= 7
              ? rawNativeStage - 6
              : rawNativeStage;
          upsertProductionStreamingResult({
            id: nativeStreamId,
            processScope: processKind === 'process_02' ? 'process_02' : 'process_01',
            operation: nativeLabel,
            chunksReceived: Math.min(totalNativeStages, Math.max(1, normalizedNativeStage)),
            totalChunks: totalNativeStages,
            progressPercent: Math.max(0, Math.min(100, pState.progress_percent ?? 0)),
            status: event.status === 'failed' ? 'FAILED' : 'STREAMING',
            previewSnippet: `${event.label}: ${event.detail}`,
          });
          if (
            event.status === 'completed' ||
            event.status === 'failed' ||
            event.status === 'blocked'
          ) {
            recordProductionApiProcessResult({
              id: `PROD_NATIVE_STAGE_${nativeStreamId}_${event.stage_id}_${event.status}`,
              processScope: processKind === 'process_02' ? 'process_02' : 'process_01',
              keyId: byok.keyId,
              keyName: byok.keyName ?? null,
              provider: byok?.providerId,
              modelId: byok.modelId,
              operation: event.label || nativeLabel,
              stage: String(event.stage_id || processKind).toUpperCase(),
              status:
                event.status === 'completed'
                  ? 'PASS'
                  : event.status === 'blocked'
                  ? 'BLOCKED'
                  : 'FAIL',
              durationMs: Date.now() - nativeStartedAt,
              summary: event.detail || event.label,
            });
          }
          if (
            !controlState.suppressPersistOnAbort &&
            streamGen === streamGenRef.current[processKind] &&
            !abortController.signal.aborted &&
            isAuthSessionActive(reqUid, reqEpoch)
          ) {
            if (processKind !== 'process_02') upsertLocalProject(snapshot);
            if (useNativeStorage && reqUid) {
              const repo = getSharedStorageRepository();
              if (controlState.suppressPersistOnAbort || streamGen !== streamGenRef.current[processKind] || abortController.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
              await persistProcessCheckpointToRepo(reqUid, checkpointProject, processKind, repo).catch(() => undefined);
            }
          }
          if (!controlState.suppressPersistOnAbort && streamGen === streamGenRef.current[processKind] && !abortController.signal.aborted && isAuthSessionActive(reqUid, reqEpoch)) {
            setActiveToasts((prev) => {
              const withoutSameStage = prev.filter((t) => t.stage_id !== event.stage_id);
              return [...withoutSameStage, { ...event, dismissed: false }];
            });
          }
        },
      };

      const result =
        processKind === 'process_01'
          ? await runNovelCreationPipeline(executionProject, commonOptions)
          : await runCinematicProductionPipeline(executionProject, commonOptions);

      if (controlState.action === 'cancel' || abortController.signal.aborted || (streamGen !== streamGenRef.current[processKind] && controlState.action !== 'pause') || !isAuthSessionActive(reqUid, reqEpoch)) {
        throw createAbortedRequestError(byok?.providerId);
      }

      upsertProductionStreamingResult({
        id: nativeStreamId,
        processScope: processKind === 'process_02' ? 'process_02' : 'process_01',
        operation: nativeLabel,
        chunksReceived: Math.max(1, nativeEventCount),
        totalChunks: Math.max(1, nativeEventCount),
        progressPercent: result.blockedReason ? 95 : 100,
        status: 'COMPLETED',
        previewSnippet: result.blockedReason || 'Native pipeline completed.',
      });
      recordProductionApiProcessResult({
        processScope: processKind === 'process_02' ? 'process_02' : 'process_01',
        keyId: byok.keyId,
        keyName: byok.keyName ?? null,
        provider: byok?.providerId,
        modelId: byok.modelId,
        operation: nativeLabel,
        stage: processKind.toUpperCase(),
        status: result.blockedReason ? 'BLOCKED' : 'PASS',
        durationMs: Date.now() - nativeStartedAt,
        summary: result.blockedReason || 'Native pipeline execution completed.',
      });

      if (
        !shouldPersistNativePipelineResult({
          expectedUid: reqUid,
          expectedEpoch: reqEpoch,
          suppressPersistOnAbort: controlState.suppressPersistOnAbort,
        })
      ) {
        throw createAbortedRequestError(byok?.providerId);
      }

      let saved: NovelProject;
      if (processKind === 'process_02' && useNativeStorage && reqUid) {
        if (!process02CasBaseline) throw new Error('Process 02 CAS baseline is unavailable. Reload and revalidate before retrying.');
        saved = await saveProcess02ProjectWithCas(getSharedStorageRepository(), process02CasBaseline, normalizeProject({ ...result.project, owner_uid: reqUid }), validateApprovedNovelSnapshotForProcess02, () => (streamGen === streamGenRef.current[processKind] || controlState.action === 'pause') && !abortController.signal.aborted && controlState.action !== 'cancel' && isAuthSessionActive(reqUid, reqEpoch) && isCurrentAction());
        upsertLocalProject(saved);
      } else {
        saved = await persistNativeProjectUpdate(result.project, false, {
          uid: reqUid,
          epoch: reqEpoch,
          isCurrent: () => (streamGen === streamGenRef.current[processKind] || controlState.action === 'pause') && !abortController.signal.aborted && controlState.action !== 'cancel',
        });
      }
      if (
        useNativeStorage &&
        reqUid &&
        shouldPersistNativePipelineResult({
          expectedUid: reqUid,
          expectedEpoch: reqEpoch,
          suppressPersistOnAbort: controlState.suppressPersistOnAbort,
        })
      ) {
        await persistProcessCheckpointToRepo(
          reqUid,
          saved,
          processKind,
          getSharedStorageRepository()
        ).catch(() => undefined);
      }
      if (result.blockedReason && isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorMsg(result.blockedReason);
      }
    } finally {
      abortController.signal.removeEventListener('abort', onAbort);
      if (nativeControlRefs.current[processKind] === controlState) {
        nativeControlRefs.current[processKind] = null;
      }
      if (processAbortRefs.current[processKind] === abortController) {
        processAbortRefs.current[processKind] = null;
      }
    }
  };

  const handleStartProcess01 = async (options?: {
    topicHint?: string;
    inputMode?: StoryCreationMode;
    selectedIdeaId?: string;
    storyInput?: StoryInputForm;
    myOwnStoryConfig?: MyOwnStoryConfig;
    visualStyleConfig?: VisualStyleConfig;
    chatgptImport?: ChatGptImportRecord | null;
    projectOverride?: NovelProject;
  }) => {
    const targetProject = options?.projectOverride ?? activeProject;
    if (!targetProject) return;
    if (getProcessExecutionState(targetProject, 'process_01').status === 'RUNNING') return;

    const controller = new AbortController();
    let byok: ReturnType<typeof requireStudioByokContext> | null = null;
    {
      try {
        byok = requireStudioByokContext(ownerUid, controller.signal);
      } catch (err) {
        setIsMissingKeyError(isMissingApiKeyErr(err));
        setErrorMsg(err instanceof Error ? err.message : 'API key is required.');
        return;
      }
    }

    if (processAbortRefs.current.process_01 && !processAbortRefs.current.process_01.signal.aborted) {
      processAbortRefs.current.process_01.abort();
    }
    processAbortRefs.current.process_01 = controller;

    dirtySectionsRef.current.delete('new_story');
    dirtySectionsRef.current.delete('story_outline');
    dirtySectionsRef.current.delete('story_blueprint');
    const streamGen = ++streamGenRef.current.process_01;
    const { projectOverride: _ignoredOverride, ...persistedOptions } = options ?? {};
    setLastProcess01Options(options ? persistedOptions : undefined);
    setActiveOverlayProcess('process_01');
    setActiveNotifProcess('process_01');
    autoAdvanceFromP2Ref.current = true;
    navigateTo('novel_dashboard', { skipDirtyCheck: true });

    const snapshotBeforeRun = targetProject;
    const effectiveVisualStyle = options?.visualStyleConfig ?? targetProject.visualStyleConfig;
    const baseArch = targetProject.process_architecture ?? createEmptyTwoStageProcessRecord();
    const freshP1 = createDefaultProcessExecutionState('process_01');
    const optimisticP1: ProcessExecutionState = {
      ...freshP1,
      status: 'RUNNING',
      started_at: nowIso(),
      current_stage_id: 'analyzing_user_input',
      current_stage_number: 1,
      current_task: 'Process 01: Initializing Novel Creation pipeline...',
      stages: freshP1.stages.map((st, idx) => ({
        ...st,
        status: idx === 0 ? 'processing' : 'pending',
        detail: idx === 0 ? 'Process 01: Analyzing user input...' : 'Waiting in Process 01 queue',
        acknowledged: false,
      })),
    };
    upsertLocalProject({
      ...targetProject,
      ...(options?.inputMode ? { story_creation_mode: options.inputMode } : {}),
      ...(options?.chatgptImport !== undefined ? { chatgpt_import: options.chatgptImport } : {}),
      ...(effectiveVisualStyle ? { visualStyleConfig: effectiveVisualStyle } : {}),
      process_architecture: {
        ...baseArch,
        process_01_status: 'in_progress',
        process_01_run: optimisticP1,
      },
    });

    await runAction(async () => {
      setActiveToasts([]);
      
      if (!byok) {
        throw createMissingApiKeyError();
      }
      if (isNativeAiHttpAvailable()) {
        await executeNativePipeline(
          snapshotBeforeRun,
          'process_01',
          streamGen,
          controller,
          byok as never,
          {
            resumeFromCheckpoint: false,
            topicHint: options?.topicHint,
            inputMode: options?.inputMode,
            selectedIdeaId: options?.selectedIdeaId,
            storyInput: options?.storyInput,
            myOwnStoryConfig: options?.myOwnStoryConfig,
            visualStyleConfig: effectiveVisualStyle,
            chatgptImport: options?.chatgptImport,
          }
        );
        return;
      }

      throw new Error('Native Direct AI transport is unavailable. Production pipelines are fail-closed; no remote server fallback is permitted.');
    }, async () => {
      const latest = activeProjectRef.current;
      const run = latest ? getProcessExecutionState(latest, 'process_01') : null;
      if (
        latest &&
        run?.checkpoint &&
        (run.status === 'ERROR' || run.status === 'PAUSED' || run.status === 'CANCELLED')
      ) {
        await resumeTargetProjectProcess(latest, 'process_01');
        return;
      }
      await handleStartProcess01(options);
    });
  };

  const handleStartProcess02 = async (chapterId?: string, visualStyleConfig?: VisualStyleConfig) => {
    if (!activeProject) return;
    if (getProcessExecutionState(activeProject, 'process_02').status === 'RUNNING') return;
    const validation = await validateApprovedNovelSnapshotForProcess02(activeProject);
    if (!validation.valid) {
      setIsMissingKeyError(false);
      setErrorMsg(
        validation.reason ||
          'Process 02 is locked until an approved complete novel snapshot is present.'
      );
      return;
    }

    if (!chapterId || !chapterId.trim()) {
      setShowProductionStudio(false);
      navigateTo('cinematic_dashboard');
      return;
    }

    const chapterCheck = validateSelectedChapterForProcess02(activeProject, chapterId);
    if (!chapterCheck.valid) {
      setIsMissingKeyError(false);
      setErrorMsg(
        chapterCheck.reason ||
          'Please select a valid chapter from the approved novel before starting Process 02.'
      );
      return;
    }

    const controller = new AbortController();
    let byok: ReturnType<typeof requireStudioByokContext> | null = null;
    {
      try {
        byok = requireStudioByokContext(ownerUid, controller.signal);
      } catch (err) {
        setIsMissingKeyError(isMissingApiKeyErr(err));
        setErrorMsg(err instanceof Error ? err.message : 'API key is required.');
        return;
      }
    }

    if (processAbortRefs.current.process_02 && !processAbortRefs.current.process_02.signal.aborted) {
      processAbortRefs.current.process_02.abort();
    }
    processAbortRefs.current.process_02 = controller;

    const selectedChapter = chapterCheck.chapter;
    lastProcess02ChapterIdRef.current = selectedChapter.chapter_id;

    const streamGen = ++streamGenRef.current.process_02;
    setActiveOverlayProcess('process_02');
    setActiveNotifProcess('process_02');
    navigateTo('export');

    const snapshotBeforeRun = activeProject;
    const baseArch = activeProject.process_architecture ?? createEmptyTwoStageProcessRecord();
    const freshP2 = createDefaultProcessExecutionState('process_02');
    const optimisticP2: ProcessExecutionState = {
      ...freshP2,
      status: 'RUNNING',
      started_at: nowIso(),
      selected_chapter_id: selectedChapter.chapter_id,
      selected_chapter_number: selectedChapter.chapter_number,
      selected_chapter_title: selectedChapter.title,
      current_stage_id: 'converting_novel_into_screenplay',
      current_stage_number: 7,
      current_task: `Process 02: Initializing Chapter ${selectedChapter.chapter_number} Screenplay & Shot Production...`,
      stages: freshP2.stages.map((st, idx) => ({
        ...st,
        status: idx === 0 ? 'processing' : 'pending',
        detail:
          idx === 0
            ? `Process 02: Converting Chapter ${selectedChapter.chapter_number} into screenplay...`
            : 'Waiting in Process 02 queue',
        acknowledged: false,
      })),
    };
    upsertLocalProject({
      ...activeProject,
      process_architecture: {
        ...baseArch,
        process_02_run: optimisticP2,
      },
    });

    await runAction(async () => {
      setActiveToasts([]);
      
      if (!byok) {
        throw createMissingApiKeyError();
      }
      if (isNativeAiHttpAvailable()) {
        await executeNativePipeline(
          snapshotBeforeRun,
          'process_02',
          streamGen,
          controller,
          byok as never,
          {
            resumeFromCheckpoint: false,
            chapterId: selectedChapter.chapter_id,
            visualStyleConfig,
          }
        );
        return;
      }

      throw new Error('Native Direct AI transport is unavailable. Production pipelines are fail-closed; no remote server fallback is permitted.');
    }, async () => {
      const latest = activeProjectRef.current;
      const run = latest ? getProcessExecutionState(latest, 'process_02') : null;
      if (
        latest &&
        run?.checkpoint &&
        (run.status === 'ERROR' || run.status === 'PAUSED' || run.status === 'CANCELLED')
      ) {
        await resumeTargetProjectProcess(latest, 'process_02');
        return;
      }
      await handleStartProcess02(chapterId, visualStyleConfig);
    });
  };

  const handlePauseProcess = async (kind: ProcessKind) => {
    if (!activeProject || isControlPending) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    setIsControlPending(true);
    setErrorMsg(null);
    setIsMissingKeyError(false);
    streamGenRef.current[kind] += 1;

    const nativeCtrl = nativeControlRefs.current[kind];
    if (nativeCtrl) {
      nativeCtrl.action = 'pause';
      nativeCtrl.listeners.forEach((l) => l());
      setIsControlPending(false);
      return;
    }

    const slug = kind === 'process_01' ? 'process-01' : 'process-02';
    try {
      
      if (useNativeStorage && reqUid) {
        const pausedProj = await nativePauseProcess(
          reqUid,
          activeProject,
          kind,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(pausedProj);
        return;
      }
      if (isNativeAiHttpAvailable()) {
        const pausedProj = await pauseProcessRunInProject(activeProject, kind);
        await persistNativeProjectUpdate(pausedProj, false, { uid: reqUid, epoch: reqEpoch });
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/${slug}/pause`,
        {
          method: 'POST',
        },
        targetProj
      );
      const data = await res.json();
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || `Failed to pause ${kind}.`);
      upsertLocalProject(data);
    } catch (err) {
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      setErrorMsg(err instanceof Error ? err.message : `Failed to pause ${kind}.`);
    } finally {
      setIsControlPending(false);
    }
  };

  const resumeTargetProjectProcess = async (
    targetProject: NovelProject,
    kind: ProcessKind
  ) => {
    if (isControlPending) return;
    const baseArch = targetProject.process_architecture ?? createEmptyTwoStageProcessRecord();
    const targetRun = getProcessExecutionState(targetProject, kind);
    if (targetRun.status === 'CANCELLED' && !targetRun.checkpoint) {
      setErrorMsg('Cancelled production has no saved checkpoint to resume.');
      return;
    }

    const controller = new AbortController();
    let byok: ReturnType<typeof requireStudioByokContext> | null = null;
    {
      try {
        byok = requireStudioByokContext(ownerUid, controller.signal);
      } catch (err) {
        setIsMissingKeyError(isMissingApiKeyErr(err));
        setErrorMsg(err instanceof Error ? err.message : 'API key is required to resume.');
        return;
      }
    }

    if (processAbortRefs.current[kind] && !processAbortRefs.current[kind]!.signal.aborted) {
      processAbortRefs.current[kind]!.abort();
    }
    processAbortRefs.current[kind] = controller;

    const streamGen = ++streamGenRef.current[kind];
    setIsControlPending(true);
    setErrorMsg(null);
    setIsMissingKeyError(false);
    setActiveOverlayProcess(kind);
    setActiveNotifProcess(kind);
    if (kind === 'process_01') {
      autoAdvanceFromP2Ref.current = true;
      navigateTo('novel_dashboard');
    } else {
      navigateTo('export');
    }

    const optimisticRun: ProcessExecutionState = {
      ...targetRun,
      status: 'RUNNING',
      resumed_at: nowIso(),
      cancelled_at: null,
      stages: targetRun.stages.map((st) =>
        st.status === 'paused' || st.status === 'cancelled' || st.status === 'failed'
          ? { ...st, status: 'processing' }
          : st
      ),
    };
    upsertLocalProject(
      {
        ...targetProject,
        process_architecture: {
          ...baseArch,
          ...(kind === 'process_01'
            ? { process_01_run: optimisticRun }
            : { process_02_run: optimisticRun }),
        },
      },
      true
    );

    setIsControlPending(false);
    try {
      await runAction(async () => {
      
      if (!byok) {
        throw createMissingApiKeyError();
      }
      if (isNativeAiHttpAvailable()) {
        await executeNativePipeline(
          targetProject,
          kind,
          streamGen,
          controller,
          byok as never,
          {
            resumeFromCheckpoint: true,
            chapterId:
              kind === 'process_02'
                ? targetRun.selected_chapter_id ?? targetRun.checkpoint?.selected_chapter_id ?? undefined
                : undefined,
          }
        );
        return;
      }

      throw new Error('Native Direct AI transport is unavailable. Process resume is fail-closed; no remote server fallback is permitted.');
      });
    } finally {
      if (processAbortRefs.current[kind] === controller) {
        processAbortRefs.current[kind] = null;
      }
    }
  };

  const handleResumeProcess = async (kind: ProcessKind) => {
    if (!activeProject) return;
    await resumeTargetProjectProcess(activeProject, kind);
  };

  const handleResumeProjectFromLibrary = async (
    projectId: string,
    kind: ProcessKind
  ) => {
    const target = projects.find((p) => p.project.project_id === projectId);
    if (!target) return;
    await handleSelectProject(projectId);
    await resumeTargetProjectProcess(target, kind);
  };

  const handleCancelProcess = async (kind: ProcessKind) => {
    if (!activeProject || isControlPending) return;
    const reqUid = ownerUid ?? null;
    const reqEpoch = getAuthSessionEpoch();
    setCancelTargetProcess(null);
    setIsControlPending(true);
    setErrorMsg(null);
    setIsMissingKeyError(false);
    streamGenRef.current[kind] += 1;

    const nativeCtrl = nativeControlRefs.current[kind];
    if (nativeCtrl) {
      const cancelStreamGen = streamGenRef.current[kind];
      nativeCtrl.action = 'cancel';
      nativeCtrl.suppressPersistOnAbort = true;
      nativeCtrl.listeners.forEach((l) => l());
      if (processAbortRefs.current[kind] && !processAbortRefs.current[kind]!.signal.aborted) {
        processAbortRefs.current[kind]!.abort();
      }
      const latest = activeProjectRef.current ?? activeProject;
      if (latest && isAuthSessionActive(reqUid, reqEpoch) && streamGenRef.current[kind] === cancelStreamGen) {
        const cancelledProject = await cancelProcessRunInProject(latest, kind);
        await persistNativeProjectUpdate(cancelledProject, false, {
          uid: reqUid,
          epoch: reqEpoch,
          isCurrent: () => streamGenRef.current[kind] === cancelStreamGen,
        }).catch(() => undefined);
      }
      setIsControlPending(false);
      return;
    }

    const slug = kind === 'process_01' ? 'process-01' : 'process-02';
    try {
      
      if (useNativeStorage && reqUid) {
        const cancelledProj = await nativeCancelProcess(
          reqUid,
          activeProject,
          kind,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        upsertLocalProject(cancelledProj);
        return;
      }
      if (isNativeAiHttpAvailable()) {
        const cancelledProj = await cancelProcessRunInProject(activeProject, kind);
        await persistNativeProjectUpdate(cancelledProj, false, { uid: reqUid, epoch: reqEpoch });
        return;
      }
      const targetProj = activeProjectRef.current ?? activeProject;
      const res = await projectApiFetch(
        targetProj.project.project_id,
        `/api/studio/${targetProj.project.project_id}/${slug}/cancel`,
        {
          method: 'POST',
        },
        targetProj
      );
      const data = await res.json();
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || `Failed to cancel ${kind}.`);
      upsertLocalProject(data);
    } catch (err) {
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      setErrorMsg(err instanceof Error ? err.message : `Failed to cancel ${kind}.`);
    } finally {
      if (processAbortRefs.current[kind] && !processAbortRefs.current[kind]!.signal.aborted) {
        processAbortRefs.current[kind]!.abort();
      }
      processAbortRefs.current[kind] = null;
      setIsControlPending(false);
    }
  };

  if ((authLoading || (Boolean(ownerUid) && !nativeSessionReady && !nativeSessionError))) {
    return (
      <div className="app-safe-area min-h-[100dvh] flex items-center justify-center bg-[#100906] text-[#F4F4F5]">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#C9A24D]" strokeWidth={1.75} />
          <span>Cinematic AI Studio ဖွင့်လှစ်နေသည်...</span>
        </div>
      </div>
    );
  }

  if (nativeSessionError && !false) {
    return (
      <div className="app-safe-area min-h-[100dvh] flex items-center justify-center bg-[#100906] text-[#F4F4F5] p-6">
        <div
          role="alert"
          data-testid="native-session-error-gate"
          className="max-w-md w-full rounded-2xl bg-[#1D130D] border border-[#EF4444]/40 p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#FCA5A5] shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-[#F6F1E7]">
                စက်တွင်း လုံခြုံရေးသိုလှောင်မှု အတည်မပြုနိုင်ပါ
              </h1>
              <p className="text-xs text-[#C7C2B6] leading-relaxed">{nativeSessionError}</p>
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <StudioButton
              variant="primary"
              size="sm"
              onClick={() => void retryNativeSessionSync()}
            >
              စက်တွင်းဝန်ဆောင်မှု ပြန်စစ်ရန်
            </StudioButton>
          </div>
        </div>
      </div>
    );
  }


  if (
    isLocalMode &&
    (!useNativeStorage || !isNativeAiHttpAvailable() || !isNativeKeyVaultAvailable())
  ) {
    return (
      <div className="app-safe-area min-h-[100dvh] flex items-center justify-center bg-[#100906] text-[#F4F4F5] p-6">
        <div role="alert" className="max-w-md w-full rounded-2xl bg-[#1D130D] border border-[#EF4444]/40 p-6 space-y-4">
          <h1 className="text-base font-semibold text-[#F6F1E7]">
            Local Mode Native Services မပြည့်စုံပါ
          </h1>
          <p className="text-xs text-[#C7C2B6] leading-relaxed">
            Local Mode တွင် SQLCipher Storage၊ Native Key Vault နှင့် Native Android AI HTTPS transport လိုအပ်သည်။ Gateway သို့မဟုတ် Browser API fallback မလုပ်ဘဲ လုံခြုံရေးအတွက် လုပ်ဆောင်မှုကို ရပ်ထားသည်။
          </p>
        </div>
      </div>
    );
  }

  if (!ownerUid && !browserPreview) {
    return (
      <div className="app-safe-area min-h-[100dvh] flex items-center justify-center bg-[#100906] text-[#F4F4F5] p-6">
        <div role="alert" className="max-w-md rounded-2xl border border-[#EF4444]/40 bg-[#1D130D] p-6">
          <h1 className="text-base font-semibold text-[#F6F1E7]">Local Device Identity မရရှိနိုင်ပါ</h1>
          <p className="mt-2 text-sm text-[#C7C2B6]">Account Login မရှိပါ။ Android Native Local Mode ကို စတင်နိုင်မှသာ ကိုယ်ပိုင်ဒေတာသိုလှောင်မှုကို ဖွင့်နိုင်ပါသည်။</p>
        </div>
      </div>
    );
  }


  if (isLoading || !activeProject) {
    return (
      <div className="app-safe-area min-h-[100dvh] flex items-center justify-center bg-[#100906] text-[#F4F4F5]">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#C9A24D]" strokeWidth={1.75} />
          <span>Cinematic AI Studio ဖွင့်လှစ်နေသည်...</span>
        </div>
      </div>
    );
  }

  const isZeroScrollViewport = section === 'project_library';

  const p1State = getProcessExecutionState(activeProject, 'process_01');
  const p2State = getProcessExecutionState(activeProject, 'process_02');
  const p1Approved = p1State.status === 'COMPLETED' || activeProject.complete_novel_review.approval_status === 'approved';
  const p1Complete = p1Approved || p1State.status === 'AWAITING_USER_APPROVAL';
  const p2Complete =
    p2State.status === 'COMPLETED' &&
    Boolean(p2State.selected_chapter_id) &&
    activeProject.shots.length > 0;

  return (
    <div
      className={`app-safe-area relative flex flex-col lg:flex-row bg-transparent text-[#F4F1EA] ${
        isZeroScrollViewport
          ? 'h-[100dvh] overflow-hidden'
          : 'min-h-[100dvh] overflow-x-clip lg:overflow-x-visible'
      }`}
    >
      {browserPreview && (
        <div
          role="status"
          data-testid="browser-preview-banner"
          className="fixed top-2 left-1/2 -translate-x-1/2 z-[100] max-w-[calc(100vw-1rem)] rounded-lg border border-amber-400/50 bg-[#1D130D]/95 px-4 py-2 text-center text-xs text-amber-100 shadow-xl"
        >
          Browser Preview — UI စမ်းသပ်ရန်သာ။ AI Generation နှင့် Native Storage အတွက် Android APK လိုအပ်သည်။
        </div>
      )}
      {/* Majestic Bagan Twilight Atmosphere & Ancient Temple Silhouette */}
      <BaganAtmosphereBackdrop />
      {/* Reset Demo Project Confirmation Modal */}
      <StudioModal
        isOpen={showResetModal}
        onClose={() => setShowResetModal(false)}
        titleId="reset-modal-title"
        title="ပရောဂျက်ကို အစမှ ပြန်စမည်လား?"
        icon={<AlertTriangle className="w-5 h-5 text-[#F59E0B]" strokeWidth={1.75} />}
        closeLabel="ပိတ်ရန်"
        maxWidthClass="max-w-md"
        footer={
          <>
            <StudioButton
              variant="secondary"
              size="md"
              onClick={() => setShowResetModal(false)}
            >
              မလုပ်တော့ပါ
            </StudioButton>
            <StudioButton
              variant="danger"
              size="md"
              onClick={handleResetDemoProject}
              disabled={isBusy}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              ပြန်စရန် အတည်ပြုမည်
            </StudioButton>
          </>
        }
      >
        <p className="text-sm text-[#A1A1AA] leading-relaxed">
          <strong className="text-[#F4F4F5]">{activeProject.project.title}</strong> ထဲမှ ဖန်တီးထားသော စိတ်ကူးများ၊ အခန်းများ၊ Scene နှင့် Shot များအားလုံးကို ရှင်းလင်းပြီး အစမှ ပြန်စပါမည်။
        </p>
      </StudioModal>

      {/* Cancel Production Confirmation Modal */}
      <StudioModal
        isOpen={Boolean(cancelTargetProcess)}
        onClose={() => setCancelTargetProcess(null)}
        titleId="cancel-production-modal-title"
        title={
          cancelTargetProcess === 'process_01'
            ? 'ဝတ္ထုဖန်တီးမှုကို ဖျက်သိမ်းမည်လား?'
            : 'နောက်ဆုံးရလဒ် ထုတ်လုပ်မှုကို ဖျက်သိမ်းမည်လား?'
        }
        icon={<XCircle className="w-5 h-5 text-[#FCA5A5]" strokeWidth={1.75} />}
        closeLabel="ပိတ်ရန်"
        maxWidthClass="max-w-md"
        zIndexClass="z-[60]"
        testId="cancel-production-dialog"
        footer={
          <>
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="cancel-dialog-keep-btn"
              onClick={() => setCancelTargetProcess(null)}
            >
              ဆက်လက်လုပ်ဆောင်မည်
            </StudioButton>
            <StudioButton
              variant="danger"
              size="md"
              data-testid="cancel-dialog-confirm-btn"
              onClick={() =>
                cancelTargetProcess && void handleCancelProcess(cancelTargetProcess)
              }
              disabled={isControlPending}
              leftIcon={<XCircle className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              {isControlPending ? 'ဖျက်သိမ်းနေသည်...' : 'ဖျက်သိမ်းရန် အတည်ပြုမည်'}
            </StudioButton>
          </>
        }
      >
        <p className="text-sm text-[#A1A1AA] leading-relaxed">
          <strong className="text-[#F4F4F5]">{activeProject.project.title}</strong> အတွက် ကျန်ရှိနေသော အဆင့်များကို ရပ်တန့်မည်ဖြစ်ပြီး ပြီးစီးထားသော မူကြမ်းများကို ဆက်လက်သိမ်းဆည်းထားပါမည်။
        </p>
      </StudioModal>

      {/* Unsaved Form Changes Confirmation Modal */}
      <StudioModal
        isOpen={Boolean(pendingNavPrompt)}
        onClose={() => setPendingNavPrompt(null)}
        titleId="unsaved-changes-modal-title"
        title="မသိမ်းရသေးသော ပြင်ဆင်မှုများဖြင့် ထွက်မည်လား?"
        icon={<AlertTriangle className="w-5 h-5 text-[#F59E0B]" strokeWidth={1.75} />}
        closeLabel="ပိတ်ရန်"
        maxWidthClass="max-w-md"
        zIndexClass="z-[60]"
        testId="unsaved-changes-dialog"
        footer={
          <>
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="unsaved-stay-btn"
              onClick={() => setPendingNavPrompt(null)}
            >
              ဆက်လက်တည်းဖြတ်မည်
            </StudioButton>
            <StudioButton
              variant="primary"
              size="md"
              data-testid="unsaved-discard-leave-btn"
              onClick={handleConfirmLeaveDirty}
              leftIcon={<ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              မသိမ်းဘဲ ထွက်မည်
            </StudioButton>
          </>
        }
      >
        <p className="text-sm text-[#A1A1AA] leading-relaxed">
          ဤစာမျက်နှာတွင် မသိမ်းဆည်းရသေးသော ပြင်ဆင်မှုများ ရှိနေပါသည်။{' '}
          <strong className="text-[#F4F4F5]">
            {pendingNavPrompt ? getSectionTitle(pendingNavPrompt.nextSection) : ''}
          </strong>{' '}
          သို့ သွားပါက ယခုပြင်ဆင်မှုများ ပျောက်ဆုံးပါမည်။
        </p>
      </StudioModal>

      {/* Downstream Production Impact Confirmation Modal */}
      <StudioModal
        isOpen={Boolean(pendingDownstreamEdit)}
        onClose={handleCancelDownstreamEdit}
        titleId="downstream-edit-modal-title"
        title="နောက်ဆက်တွဲ ထုတ်လုပ်မှုများကို သက်ရောက်နိုင်သော ပြင်ဆင်မှု"
        icon={<AlertTriangle className="w-5 h-5 text-[#F59E0B]" strokeWidth={1.75} />}
        closeLabel="ပိတ်ရန်"
        maxWidthClass="max-w-md"
        zIndexClass="z-[70]"
        testId="downstream-edit-confirm-dialog"
        footer={
          <>
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="downstream-edit-cancel-btn"
              onClick={handleCancelDownstreamEdit}
            >
              မလုပ်တော့ပါ
            </StudioButton>
            <StudioButton
              variant="primary"
              size="md"
              data-testid="downstream-edit-confirm-btn"
              onClick={handleConfirmDownstreamEdit}
              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              အတည်ပြုပြီး ပြင်ဆင်မည်
            </StudioButton>
          </>
        }
      >
        {pendingDownstreamEdit && (
          <div className="space-y-4">
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              {pendingDownstreamEdit.impact.impactSummary}
            </p>
            <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-1.5 text-xs">
              <p className="font-semibold text-[#F4F4F5]">
                သက်ရောက်မှုရှိနိုင်သော မှတ်တမ်းများ —
              </p>
              <ul className="space-y-1 text-[#E4E4E7]">
                {pendingDownstreamEdit.impact.affectedRecords.map((rec) => (
                  <li key={rec}>• {rec}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </StudioModal>

      {/* Studio Navigation Rail (Desktop Left Sidebar / Mobile Top Bar + Bottom Nav) */}
      <aside className="shrink-0 sticky top-0 z-30 lg:w-[272px] lg:h-[100dvh] lg:bg-[#170E0A]/95 lg:border-r border-white/[0.08] flex flex-col">
        {/* Brand & Project Header */}
        <header
          data-testid="studio-header"
          className="px-3 py-1.5 lg:px-4 lg:pt-4 lg:pb-3.5 bg-[#170E0A]/95 lg:bg-transparent border-b border-white/[0.08] lg:border-white/[0.07] flex lg:flex-col items-center lg:items-stretch justify-between gap-2 lg:gap-3"
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('new_story');
              }}
              className="flex items-center gap-2 min-w-0 group"
            >
              <span className="w-6 h-6 lg:w-7 lg:h-7 rounded-lg bg-[#1A160D] border border-[#C9A24D]/45 flex items-center justify-center shrink-0 group-hover:border-[#DFC070] transition-colors">
                <Film className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-[#DFC070]" strokeWidth={1.75} />
              </span>
              <span className="hidden lg:inline font-serif text-[16px] font-semibold tracking-tight text-[#F6F1E7] truncate whitespace-nowrap">
                Cinematic AI Studio
              </span>
            </a>

            {/* Studio Utility Popover Toggle (Desktop + Mobile) */}
            <button
              type="button"
              aria-label="စတူဒီယို ရွေးချယ်စရာများ ဖွင့်ရန်"
              aria-expanded={showProfilePopover}
              data-testid="header-profile-btn"
              onClick={() => setShowProfilePopover((v) => !v)}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-[#2C1C14] hover:bg-[#3B271C] border border-[#DFC070]/45 text-[#F6E3A6] hover:text-[#FFF5D6] transition-colors shrink-0"
            >
              <Settings className="w-4 h-4" strokeWidth={1.85} />
            </button>
          </div>

          {/* Mobile Quick New Story Action + Desktop Mode Switcher, Project Switcher & CTA */}
          <div className="flex lg:flex-col items-center lg:items-stretch gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowProfilePopover((v) => !v)}
              className="hidden lg:flex items-center justify-between gap-2 w-full min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#241710] hover:bg-[#2C1C14] border border-white/[0.08] hover:border-[#C9A24D]/35 text-xs text-[#E4DFD4] transition-colors text-left"
              title={activeProject.project.title}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Clapperboard className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.7} />
                <span className="truncate font-medium">{activeProject.project.title}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleNewProject()}
              disabled={isBusy}
              className="min-h-[36px] px-2.5 lg:px-3 py-1 rounded-xl bg-gradient-to-b from-[#E5C878] to-[#C49B3E] hover:from-[#EFD58D] hover:to-[#CFA84C] text-[#120A07] text-[11.5px] lg:text-xs font-semibold inline-flex items-center justify-center gap-1 lg:gap-1.5 transition-all disabled:opacity-45 whitespace-nowrap shadow-[0_4px_14px_rgba(201,162,77,0.18)]"
            >
              <Plus className="w-3 h-3 lg:w-3.5 lg:h-3.5" strokeWidth={2.25} />
              <span className="hidden sm:inline">ဇာတ်လမ်းသစ်</span>
              <span className="sm:hidden">အသစ်</span>
            </button>
          </div>
        </header>

        {/* Studio Utilities (Project Switcher / Library / Settings / Reset) */}
        {showProfilePopover && (
          <div
            role="dialog"
            aria-label="စတူဒီယို ရွေးချယ်စရာများ"
            className="fixed top-[54px] lg:top-[56px] right-3 lg:right-auto lg:left-4 z-50 w-[calc(100vw-24px)] max-w-xs lg:w-[236px] bg-[#20150E]/98 border border-white/[0.12] rounded-xl shadow-2xl p-3.5 space-y-2.5 studio-popover-enter studio-motion-safe"
          >
            <div className="flex items-center gap-2 rounded-lg bg-[#120B08] border border-white/[0.08] px-3 py-2">
              <Database className="w-4 h-4 text-[#DFC070]" strokeWidth={1.75} />
              <span className="text-xs font-semibold text-[#F6F1E7]">Device Local Mode</span>
              <span className="ml-auto text-[10px] text-[#86EFAC]">LOCAL</span>
            </div>

            <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#F6F1E7] truncate max-w-[180px]">
                  {activeProject.project.title}
                </p>
                <p className="text-[11px] flex items-center gap-1.5 mt-0.5 text-[#A4A19A]">
                  {isOnline ? (
                    <Wifi className="w-3 h-3 text-[#4ADE80] shrink-0" strokeWidth={1.75} />
                  ) : (
                    <WifiOff className="w-3 h-3 text-[#F59E0B] shrink-0" strokeWidth={1.75} />
                  )}
                  <span>{isOnline ? 'ချိတ်ဆက်ပြီး' : 'အော့ဖ်လိုင်း'}</span>
                </p>
              </div>
              <button
                type="button"
                aria-label="ပိတ်ရန်"
                onClick={() => setShowProfilePopover(false)}
                className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[#A4A19A] hover:text-[#F6F1E7] hover:bg-white/[0.05]"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            {projects.length > 0 && (
              <div className="space-y-1">
                <label htmlFor="popover-proj-select" className="block text-[11px] text-[#A4A19A]">
                  ပရောဂျက် ပြောင်းရန်
                </label>
                <StudioSelect
                  id="popover-proj-select"
                  selectSize="sm"
                  value={activeProject.project.project_id}
                  onChange={(e) => {
                    setShowProfilePopover(false);
                    void handleSelectProject(e.target.value);
                  }}
                  className="!min-h-[36px] !py-1 !pl-2.5 !text-xs !bg-[#120B08]"
                >
                  {projects.map((p) => (
                    <option key={p.project.project_id} value={p.project.project_id}>
                      {p.project.title}
                    </option>
                  ))}
                </StudioSelect>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <StudioButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowProfilePopover(false);
                  navigateTo('project_library');
                }}
                leftIcon={<FolderOpen className="w-3.5 h-3.5 text-[#DFC070]" />}
                className="w-full justify-start"
              >
                ပရောဂျက်များအားလုံး
              </StudioButton>
              <StudioButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowProfilePopover(false);
                  navigateTo('settings');
                }}
                leftIcon={<Settings className="w-3.5 h-3.5 text-[#DFC070]" />}
                className="w-full justify-start"
              >
                ပရောဂျက် ဆက်တင်များ
              </StudioButton>
              <StudioButton
                variant="danger"
                size="sm"
                onClick={() => {
                  setShowProfilePopover(false);
                  setShowResetModal(true);
                }}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                className="w-full justify-start"
              >
                လက်ရှိပရောဂျက် ပြန်စရန်
              </StudioButton>
              <StudioButton
                variant="secondary"
                size="sm"
                data-testid="popover-api-manager-btn"
                onClick={() => {
                  setShowProfilePopover(false);
                  navigateTo('api_manager');
                }}
                leftIcon={<KeyRound className="w-3.5 h-3.5 text-[#DFC070]" />}
                className="w-full justify-start"
              >
                API Manager
              </StudioButton>
            </div>
          </div>
        )}

        {/* Production Pipeline Navigation (7-Tab Horizontally Scrollable Bottom Bar on Mobile, Sidebar List on Desktop) */}
        <StudioWorkflowNav
          pages={WORKFLOW_PAGES.filter((page) => page.id === 'v2_studio' || (developerMode && page.id === 'v2_preview'))}
          activeSection={section}
          project={activeProject}
          p1Complete={p1Complete}
          p1Approved={p1Approved}
          p2Complete={p2Complete}
          onNavigate={navigateTo}
        />

        {/* Desktop Sidebar Bottom Quick Utilities (Always Visible, Easy Access) */}
        <div className="hidden lg:flex flex-col gap-1 px-3 py-3 border-t border-white/[0.07] bg-[#150D09]/60">
          <button
            type="button"
            onClick={() => navigateTo('project_library')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
              section === 'project_library'
                ? 'bg-[#C9A24D]/[0.12] border border-[#C9A24D]/35 text-[#F6E3A6]'
                : 'text-[#B5B9C6] hover:text-[#F6F1E7] hover:bg-white/[0.04] border border-transparent'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <FolderOpen className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
              <span className="truncate">ပရောဂျက် စာကြည့်တိုက်</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E93A2] tabular-nums shrink-0">
              {projects.length}
            </span>
          </button>

          <button
            type="button"
            data-testid="sidebar-settings-btn"
            onClick={() => navigateTo('settings')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
              section === 'settings'
                ? 'bg-[#C9A24D]/[0.12] border border-[#C9A24D]/35 text-[#F6E3A6]'
                : 'text-[#B5B9C6] hover:text-[#F6F1E7] hover:bg-white/[0.04] border border-transparent'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Settings className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
              <span className="truncate">စတူဒီယို ဆက်တင်များ</span>
            </span>
          </button>

          <button
            type="button"
            data-testid="sidebar-api-manager-btn"
            onClick={() => navigateTo('api_manager')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
              section === 'api_manager'
                ? 'bg-[#C9A24D]/[0.12] border border-[#C9A24D]/35 text-[#F6E3A6]'
                : 'text-[#B5B9C6] hover:text-[#F6F1E7] hover:bg-white/[0.04] border border-transparent'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <KeyRound className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
              <span className="truncate">API Manager</span>
            </span>
          </button>

          <div className="pt-2 mt-1 border-t border-white/[0.07] flex items-center gap-2 px-1.5 text-[11px] text-[#86EFAC]">
            <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Device Local Mode</span>
          </div>

          <div className="pt-1.5 mt-0.5 border-t border-white/[0.05] flex items-center justify-end px-2 text-[11px] text-[#7D8291]">
            <button
              type="button"
              onClick={() => setShowResetModal(true)}
              className="text-[#8E93A2] hover:text-[#FCA5A5] transition-colors"
            >
              ပြန်စရန်
            </button>
          </div>
        </div>
      </aside>

      {/* Main Single-Focus Studio Workspace (Touch Swipe Enabled) */}
      <div
        data-testid="studio-swipe-viewport"
        onTouchStart={handleWorkspaceTouchStart}
        onTouchMove={handleWorkspaceTouchMove}
        onTouchEnd={handleWorkspaceTouchEnd}
        onTouchCancel={handleWorkspaceTouchEnd}
        className={`flex-1 min-w-0 w-full touch-pan-y overflow-x-hidden ${
          isZeroScrollViewport
            ? 'h-full min-h-0 overflow-hidden px-3 sm:px-6 lg:px-8 pt-2.5 pb-[calc(60px+env(safe-area-inset-bottom,0px))] lg:py-5'
            : 'px-2.5 sm:px-6 lg:px-8 pt-2 sm:pt-3.5 pb-[calc(62px+env(safe-area-inset-bottom,0px))] lg:py-6'
        }`}
      >
        <main
          className={
            isZeroScrollViewport
              ? 'h-full min-h-0 max-w-[1260px] mx-auto flex flex-col overflow-hidden'
              : 'max-w-[1260px] mx-auto space-y-4'
          }
        >
          {availableUpdate?.available && !isUpdateBannerDismissed && (
            <UpdateBanner
              update={availableUpdate}
              progress={updateProgress}
              error={updateError}
              isDownloading={isDownloadingUpdate}
              isReadyToInstall={isUpdateReadyToInstall}
              isInstalling={isInstallingUpdate}
              onDownload={() => void handleDownloadUpdate()}
              onCancel={() => void handleCancelUpdateDownload()}
              onInstall={() => void handleInstallUpdate()}
              onLater={() => setIsUpdateBannerDismissed(true)}
            />
          )}
          <div className="shrink-0">
            <WorkflowLiveControlBar
              isBusy={isBusy}
              onOpenApiManager={() => navigateTo('api_manager')}
              onAfterRetryOrDismiss={() => {
                setErrorMsg(null);
                setIsMissingKeyError(false);
              }}
              onCancelActive={
                processAbortRefs.current.process_02
                  ? () => void handleCancelProcess('process_02')
                  : processAbortRefs.current.process_01
                  ? () => void handleCancelProcess('process_01')
                  : activeChapterGenIdRef.current
                  ? () => void handleCancelSingleChapter(activeChapterGenIdRef.current!)
                  : singleStepAbortRef.current
                  ? () => {
                      singleStepAbortRef.current?.abort();
                    }
                  : undefined
              }
            />
          </div>
          {plotReaderContent && plotReaderContent.text && (
            <Suspense
              fallback={
                <div role="status" aria-live="polite" className="flex min-h-[96px] items-center justify-center rounded-xl border border-[#E8C88A]/[0.12] bg-[#130C08] px-4 py-5 text-xs text-[#C8B9A6]">
                  Loading reader…
                </div>
              }
            >
              <BurmesePlotReader
                key={`${plotReaderContent.projectId}:${plotReaderContent.targetId}:${plotReaderContent.text}`}
                ownerId={plotReaderContent.ownerId}
                projectId={plotReaderContent.projectId}
                targetId={plotReaderContent.targetId}
                text={plotReaderContent.text}
                characterNames={plotReaderContent.characterNames}
              />
            </Suspense>
          )}
          {errorMsg && (
            <div
              role="alert"
              data-testid="studio-error-banner"
              className="bg-[#1A1014] border border-[#EF4444]/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-[#FCA5A5]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
                <div className="space-y-0.5">
                  <span>{errorMsg}</span>
                  {activeAiSelection && (
                    <p className="text-[11px] text-[#A1A1AA] font-mono">
                      Active BYOK: {activeAiSelection.provider} · {activeAiSelection.modelId}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isMissingKeyError && (
                  <StudioButton
                    variant="primary"
                    size="sm"
                    data-testid="error-open-api-manager-btn"
                    onClick={() => {
                      setErrorMsg(null);
                      setIsMissingKeyError(false);
                      navigateTo('api_manager');
                    }}
                    leftIcon={<KeyRound className="w-3 h-3" strokeWidth={1.75} />}
                  >
                    API Manager ဖွင့်မည်
                  </StudioButton>
                )}
                {lastRetryAction && !isMissingKeyError && (
                  <StudioButton
                    variant="danger"
                    size="sm"
                    onClick={() => runAction(lastRetryAction)}
                    disabled={isBusy}
                    leftIcon={<RefreshCw className="w-3 h-3" strokeWidth={1.75} />}
                  >
                    ပြန်ကြိုးစားမည်
                  </StudioButton>
                )}
                <StudioButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setErrorMsg(null);
                    setIsMissingKeyError(false);
                  }}
                >
                  ပိတ်မည်
                </StudioButton>
              </div>
            </div>
          )}


          {legacyNotice && (
            <div
              data-testid="legacy-migration-success"
              className="bg-[#0F2418] border border-[#4ADE80]/35 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#BBF7D0]"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" strokeWidth={1.75} />
                <span>{legacyNotice}</span>
              </div>
              <StudioButton variant="ghost" size="sm" onClick={() => setLegacyNotice(null)}>
                ပိတ်မည်
              </StudioButton>
            </div>
          )}

          {activeProject.active_job &&
            (activeProject.active_job.status === 'interrupted' ||
              activeProject.active_job.status === 'failed') && (
              <div className="bg-[#17130B] border border-[#F59E0B]/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs text-[#FDE68A]">
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    ဖန်တီးမှု ခေတ္တရပ်တန့်သွားသည်ကို တွေ့ရှိရသည်
                  </p>
                  <p>{activeProject.active_job.error_message || 'အတည်ပြုထားပြီးသော ဇာတ်လမ်းမှတ်ဉာဏ်များ မပျောက်ဆုံးဘဲ ကျန်ရှိနေပါသည်။'}</p>
                </div>
                <StudioButton
                  variant="outline"
                  size="sm"
                  onClick={handleClearJob}
                  leftIcon={<RotateCcw className="w-3 h-3" strokeWidth={1.75} />}
                >
                  ရှင်းလင်းပြီး ပြန်စမည်
                </StudioButton>
              </div>
            )}

          <div
            key={section}
            data-testid="studio-page-transition-stage"
            data-transition-dir={navTransitionDir}
            style={
              swipeDragOffset !== 0
                ? {
                    transform: `translate3d(${swipeDragOffset}px, 0, 0)`,
                    opacity: Math.max(0.82, 1 - Math.abs(swipeDragOffset) / 600),
                    transition: 'none',
                  }
                : undefined
            }
            className={
              isZeroScrollViewport
                ? `h-full min-h-0 flex flex-col overflow-hidden studio-motion-safe ${
                    navTransitionDir === 'forward'
                      ? 'studio-slide-forward'
                      : navTransitionDir === 'backward'
                      ? 'studio-slide-backward'
                      : 'studio-page-enter'
                  }`
                : `space-y-4 studio-motion-safe ${
                    navTransitionDir === 'forward'
                      ? 'studio-slide-forward'
                      : navTransitionDir === 'backward'
                      ? 'studio-slide-backward'
                      : 'studio-page-enter'
                  }`
            }
          >
          <Suspense
            fallback={
              <div role="status" aria-live="polite" className="flex min-h-[120px] items-center justify-center rounded-xl border border-[#E8C88A]/[0.12] bg-[#130C08] px-4 py-5 text-xs text-[#C8B9A6]">
                Loading studio view…
              </div>
            }
          >
          {developerMode && section === 'v2_preview' && (
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain">
              <StoryPipelineV2Panel
                onRunStage={handleV2RunStage}
                onCancel={handleV2Cancel}
                isRunning={isV2StageRunning}
              />
            </div>
          )}
          {section === 'v2_studio' && (
            <div className="w-full min-w-0 overflow-x-hidden">
              <V2StudioShell developerMode={developerMode} project={activeProject} onNavigate={navigateTo} onStart={handleStartV2S1S5} onCancel={handleCancelV2S1S5} isRunning={isV2StageRunning} runStatus={v2RunStatus} error={v2RunError} keyRotations={v2KeyRotations} callBudget={v2CallBudget ?? activeProject?.v2Pipeline?.callBudget ?? null} latestCheckpoint={v2LatestCheckpoint} ownerUid={ownerUid ?? ''} byok={ownerUid ? getStudioByokContext(ownerUid) : null} repo={getSharedStorageRepository()} getActiveProjectId={() => activeProjectRef.current?.project.project_id ?? null} onProjectUpdated={(updated) => upsertLocalProject(updated, false)} onRunningChange={(running) => { if (running) { const acquired = v2StudioRunMutexRef.current.tryAcquire(); if (acquired) setIsV2StageRunning(true); return acquired; } v2StudioRunMutexRef.current.release(); setIsV2StageRunning(false); }} />
            </div>
          )}
          {/* PAGE 01 — STORY INPUT */}
          {section === 'new_story' && (
            <>
              <StoryInputPanel
                project={activeProject}
                isBusy={isBusy}
                onSaveInput={handleSaveInput}
                onLoadSample={handleLoadSample}
                onLoadFullSample={handleLoadFullSample}
                onLoadDemo400={handleLoadDemo400}
                onGenerateIdeas={handleGenerateIdeas}
                onIdeaAction={handleIdeaAction}
                onConceptAction={handleConceptAction}
                onInterpret={handleInterpret}
                onBuildArchitecture={handleBuildArchitecture}
                onGoToArchitecture={() => navigateTo('story_outline')}
                onRunAutomatedPipeline={handleStartProcess01}
                onProceedToOutline={handleProceedToOutline}
                onUpdateProject={handleUpdateProject}
                onSaveVisualStyle={handleSaveVisualStyle}
                onGoToNovelDashboard={() => navigateTo('novel_dashboard')}
                onNavigateSection={navigateTo}
                onDirtyChange={dirtyHandlers.new_story}
              />
              <GenerationGlassLogOverlay
                isOpen={isGeneratingIdeas}
                pageScope="page_01"
                onCancel={() => singleStepAbortRef.current?.abort()}
                onOpenApiManager={() => navigateTo('api_manager')}
              />
            </>
          )}

          {/* PAGE 1.5 — STORY OUTLINE (BETWEEN PAGE 01 AND 1.6 BLUEPRINT) */}
          {section === 'story_outline' && (
            <>
              <NovelOutlinePanel
                project={activeProject}
                isBusy={isBusy}
                isGeneratingOutline={isGeneratingOutline}
                onSaveOutlineDraft={handleSaveOutlineDraft}
                onAiGenerateOutline={handleAiGenerateOutline}
                onApproveAndStart02={handleApproveOutlineAndStart02}
                onSkipAndAuto={handleSkipOutlineAndAuto}
                onBackToInput={handleBackToInputFromOutline}
                onDirtyChange={dirtyHandlers.story_outline}
              />
              <GenerationGlassLogOverlay
                isOpen={isGeneratingOutline}
                pageScope="page_1_5"
                onCancel={() => singleStepAbortRef.current?.abort()}
                onOpenApiManager={() => navigateTo('api_manager')}
              />
            </>
          )}

          {/* PAGE 1.6 — STORY BLUEPRINT (BETWEEN 1.5 OUTLINE AND PAGE 02) */}
          {section === 'story_blueprint' && (
            <>
              <StoryBlueprintPanel
                project={activeProject}
                isBusy={isBusy}
                isGeneratingBlueprint={isGeneratingBlueprint}
                onSaveBlueprintDraft={handleSaveBlueprintDraft}
                onAiGenerateBlueprint={handleAiGenerateBlueprint}
                onApproveAndStart02={handleApproveBlueprintAndStart02}
                onRejectBlueprint={handleRejectBlueprint}
                onBackToOutline={handleBackToOutlineFromBlueprint}
                onDirtyChange={dirtyHandlers.story_blueprint}
              />
              <GenerationGlassLogOverlay
                isOpen={isGeneratingBlueprint}
                pageScope="page_1_6"
                onCancel={() => singleStepAbortRef.current?.abort()}
                onOpenApiManager={() => navigateTo('api_manager')}
              />
            </>
          )}

          {/* PAGE 02 — NOVEL GENERATION */}
          {section === 'novel_dashboard' && (
            <>
              <NovelCreationDashboard
                project={activeProject}
                isBusy={isBusy}
                isControlPending={isControlPending}
                onNavigate={navigateTo}
                onStartProcess01={() => handleStartProcess01(lastProcess01Options)}
                onStartChapter1={async () => {
                  const ok = await handleGenerateSingleChapter('CH_001', 'generate');
                  if (ok) {
                    navigateTo('novel');
                  }
                }}
                onPauseProcess01={() => handlePauseProcess('process_01')}
                onResumeProcess01={() => handleResumeProcess('process_01')}
                onRequestCancelProcess01={() => setCancelTargetProcess('process_01')}
              />
              
            </>
          )}

          {/* PAGE 03 — NOVEL REVIEW & ONE-TIME APPROVAL */}
          {section === 'novel' && (
            <WritingStudioPanel
              project={activeProject}
              isBusy={isBusy}
              onGoToArchitecture={() => navigateTo('novel_dashboard')}
              onGoToScreenplay={() => navigateTo('cinematic_dashboard')}
              onNavigateSection={navigateTo}
              onStartProcess02={() => {
                setPage4ResetKey((k) => k + 1);
                navigateTo('cinematic_dashboard');
              }}
              onSaveCinematicIntelligence={handleSaveCinematicIntelligence}
              onInterpret={handleInterpret}
              onBuildArchitecture={handleBuildArchitecture}
              onApproveArchitecture={handleApproveArchitecture}
              onRejectArchitecture={handleRejectArchitecture}
              onApproveBlueprint={handleApproveBlueprint}
              onRejectBlueprint={handleRejectBlueprint}
              onGenerateSingleChapter={async (chapterId, mode, instruction, opts) => {
                await handleGenerateSingleChapter(chapterId, mode, instruction, opts);
              }}
              onCancelSingleChapter={handleCancelSingleChapter}
              onSingleChapterAction={handleSingleChapterAction}
              onGeneratePart={handleGeneratePart}
              onPartAction={handlePartAction}
              onApproveChapter={handleApproveChapter}
              onRejectChapter={handleRejectChapter}
              onCompleteNovelAction={handleCompleteNovelAction}
              onDirtyChange={dirtyHandlers.novel}
            />
          )}

          {/* PAGE 04 — CHAPTER SELECTION */}
          {section === 'cinematic_dashboard' && (
            <CinematicProductionDashboard
              project={activeProject}
              isBusy={isBusy}
              isControlPending={isControlPending}
              selectionResetKey={page4ResetKey}
              onBack={() => navigateTo('novel')}
              onNavigate={navigateTo}
              onUpdateProject={handleUpdateProject}
              onSaveVisualStyle={handleSaveVisualStyle}
              onStartProcess02={handleStartProcess02}
              onPauseProcess02={() => handlePauseProcess('process_02')}
              onResumeProcess02={() => handleResumeProcess('process_02')}
              onRequestCancelProcess02={() => setCancelTargetProcess('process_02')}
              onDirtyChange={dirtyHandlers.cinematic_dashboard}
            />
          )}

          {/* PAGE 05 — FINAL OUTPUT */}
          {section === 'export' && (
            <>
              <FlowExportPanel
                project={activeProject}
                isBusy={isBusy}
                isControlPending={isControlPending}
                onExportNovel={handleExportNovel}
                onGoToStoryInput={() => navigateTo('new_story')}
                onGoToCinematicDashboard={() => {
                  setPage4ResetKey((k) => k + 1);
                  navigateTo('cinematic_dashboard');
                }}
                onSelectAnotherChapter={() => {
                  setPage4ResetKey((k) => k + 1);
                  navigateTo('cinematic_dashboard');
                }}
                onPauseProcess02={() => handlePauseProcess('process_02')}
                onResumeProcess02={() => handleResumeProcess('process_02')}
                onRetryProcess02={(chapterId) => handleStartProcess02(chapterId)}
                onBack={() => {
                  setPage4ResetKey((k) => k + 1);
                  navigateTo('cinematic_dashboard');
                }}
                onNavigateSection={navigateTo}
                onFullOutputVisibilityChange={setIsFinalOutputViewerOpen}
              />

            </>
          )}

          {/* Utility Views (Only opened explicitly via Header Options Popover) */}
          {section === 'project_library' && (
            <ProjectLibraryPanel
              projects={projects}
              activeProjectId={activeProject.project.project_id}
              isBusy={isBusy}
              isControlPending={isControlPending}
              initialScrollTop={libraryScrollTopRef.current}
              onScrollPositionChange={(top) => {
                libraryScrollTopRef.current = top;
              }}
              onBack={() => navigateTo('new_story')}
              onOpenSettings={() => navigateTo('settings')}
              onCreateProject={handleNewProject}
              onOpenProject={(projectId, target) =>
                handleOpenProjectSection(projectId, target)
              }
              onConfirmResumeProject={handleResumeProjectFromLibrary}
            />
          )}

          {section === 'settings' && (
            <ProjectSettingsPanel
              developerMode={developerMode}
              onDeveloperModeChange={(enabled) => {
                try { window.localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, String(enabled)); } catch { /* Keep the in-memory preference for this session. */ }
                setDeveloperMode(enabled);
                if (!enabled && section === 'v2_preview') navigateTo('v2_studio', { skipDirtyCheck: true });
              }}
              project={activeProject}
              isBusy={isBusy}
              onUpdateProject={(patch, wsId) =>
                handleGuardedWorkspaceUpdate(patch, wsId ?? 'architect')
              }
              onOpenWorkspace={navigateTo}
              onNavigateToFinding={handleNavigateFromContinuity}
              onBeforeRestoreBackup={abortAllInFlightAi}
              onRestoreBackupDatabase={handleRestoreBackupDatabase}
              appUpdate={availableUpdate}
              installedAndroidVersion={installedAndroidVersion}
              updateProgress={updateProgress}
              updateError={updateError}
              isDownloadingUpdate={isDownloadingUpdate}
              isUpdateReadyToInstall={isUpdateReadyToInstall}
              isInstallingUpdate={isInstallingUpdate}
              isCheckingForUpdate={isCheckingForUpdate}
              updateCheckStatus={updateCheckStatus}
              onCheckForUpdate={() => void handleCheckForUpdate()}
              onDownloadUpdate={() => void handleDownloadUpdate()}
              onCancelUpdateDownload={() => void handleCancelUpdateDownload()}
              onInstallUpdate={() => void handleInstallUpdate()}
            />
          )}

          {section === 'api_manager' && (
            <ApiManagerPanel
              project={activeProject}
            />
          )}
          </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
