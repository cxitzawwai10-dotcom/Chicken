import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Film,
  FolderKanban,
  PauseCircle,
  RefreshCw,
} from 'lucide-react';
import {
  formatRelativeTime,
  getProjectStatusSummary,
  STUDIO_THUMBNAILS,
  type DashboardTargetSection,
} from '../core/dashboardMetrics';
import {
  computeHomeProjectsOverview,
  hasValidTimestamp,
  selectRecentProjectsForHome,
  type ProjectLibraryCardMeta,
  type ProjectLibraryCategory,
} from '../core/projectLibrary';
import { validateApprovedNovelSnapshotForProcess02Sync } from '../core/twoStageProcess';
import { deriveHomeQuickActionSummary } from '../core/workflowGuidance';
import type { NovelProject, ProcessKind } from '../core/types';
import { StudioCollapsible } from './ui/StudioPrimitives';

export type StudioSection = DashboardTargetSection;

interface DashboardPanelProps {
  projects: NovelProject[];
  activeProject: NovelProject | null;
  isBusy: boolean;
  isControlPending?: boolean;
  isLoading?: boolean;
  errorMsg?: string | null;
  onRetry?: () => void;
  onCreateProject: () => Promise<void>;
  onSelectProject: (projectId: string) => Promise<void>;
  onOpenProjectSection?: (
    projectId: string,
    target: StudioSection,
    sceneId?: string
  ) => Promise<void>;
  onLoadFullSample: () => Promise<void>;
  onLoadDemo400?: () => Promise<void>;
  onRequestResetDemo: () => void;
  onNavigate: (section: StudioSection) => void;
  onRunAutomatedPipeline: (options?: { topicHint?: string }) => Promise<void>;
  onStartProcess02?: () => Promise<void>;
  onPauseProduction?: () => Promise<void>;
  onResumeProduction?: () => Promise<void>;
  onRequestCancelProduction?: () => void;
  onOpenLiveProduction?: () => void;
  onPauseProcess?: (kind: ProcessKind) => Promise<void>;
  onResumeProcess?: (kind: ProcessKind) => Promise<void>;
  onRequestCancelProcess?: (kind: ProcessKind) => void;
  onOpenLiveProcess?: (kind: ProcessKind) => void;
}

function getCategoryStatusColor(category: ProjectLibraryCategory, isAwaitingApproval: boolean): string {
  if (category === 'COMPLETED') return 'text-[#4ADE80]';
  if (category === 'PAUSED') return 'text-[#F59E0B]';
  if (category === 'CANCELLED') return 'text-[#FCA5A5]';
  if (category === 'ACTIVE') return isAwaitingApproval ? 'text-[#FBBF24]' : 'text-[#E6C775]';
  return 'text-[#A1A1AA]';
}

export const DashboardPanel: React.FC<DashboardPanelProps> = ({
  projects,
  activeProject,
  isBusy,
  isLoading = false,
  errorMsg = null,
  onRetry,
  onCreateProject,
  onSelectProject,
  onOpenProjectSection,
  onNavigate,
  onRunAutomatedPipeline,
  onStartProcess02,
  onOpenLiveProduction,
  onOpenLiveProcess,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

  const overview = useMemo(() => computeHomeProjectsOverview(projects), [projects]);
  const recentProjects = useMemo(
    () => selectRecentProjectsForHome(projects, 6),
    [projects]
  );

  const p1Run = activeProject?.process_architecture?.process_01_run;
  const p2Run = activeProject?.process_architecture?.process_02_run;
  const activeControlProcess: ProcessKind | null = useMemo(() => {
    if (!activeProject) return null;
    if (p2Run && (p2Run.status === 'RUNNING' || p2Run.status === 'PAUSED' || p2Run.status === 'CANCELLED')) {
      return 'process_02';
    }
    if (
      p1Run &&
      (p1Run.status === 'RUNNING' ||
        p1Run.status === 'PAUSED' ||
        p1Run.status === 'AWAITING_USER_APPROVAL' ||
        p1Run.status === 'CANCELLED')
    ) {
      return 'process_01';
    }
    if (p2Run && p2Run.status !== 'IDLE') return 'process_02';
    if (p1Run && p1Run.status !== 'IDLE') return 'process_01';
    return null;
  }, [activeProject, p1Run, p2Run]);

  const activeControlState =
    activeControlProcess === 'process_02'
      ? p2Run
      : activeControlProcess === 'process_01'
      ? p1Run
      : undefined;

  const isActiveRunning = activeControlState
    ? activeControlState.status === 'RUNNING'
    : activeProject?.automation_run.status === 'running';
  const isActivePaused = activeControlState
    ? activeControlState.status === 'PAUSED'
    : activeProject?.automation_run.status === 'paused';
  const isAwaitingUserApproval = activeControlState?.status === 'AWAITING_USER_APPROVAL';

  const activeProgress = useMemo(
    () => (activeProject ? getProjectStatusSummary(activeProject) : null),
    [activeProject]
  );
  const homeQuickSummary = useMemo(
    () => (activeProject ? deriveHomeQuickActionSummary(activeProject) : null),
    [activeProject]
  );

  const handleStartProduction = async () => {
    if (!activeProject) {
      onNavigate('cinematic_dashboard');
      return;
    }

    if (isActiveRunning) {
      if (activeControlProcess && onOpenLiveProcess) {
        onOpenLiveProcess(activeControlProcess);
      } else if (onOpenLiveProduction) {
        onOpenLiveProduction();
      } else {
        onNavigate('cinematic_dashboard');
      }
      return;
    }

    const p2Gate = validateApprovedNovelSnapshotForProcess02Sync(activeProject);
    if (
      p2Gate.valid &&
      (!p2Run || p2Run.status === 'IDLE' || p2Run.status === 'CANCELLED')
    ) {
      onNavigate('cinematic_dashboard');
      return;
    }

    if (isActivePaused || activeProgress?.kind === 'completed') {
      onNavigate('cinematic_dashboard');
      return;
    }

    if (isAwaitingUserApproval) {
      onNavigate('novel');
      return;
    }

    await onRunAutomatedPipeline({
      topicHint: activeProject.story_input.raw_idea || activeProject.project.title,
    });
  };

  const handleOpenRecentProject = async (card: ProjectLibraryCardMeta) => {
    if (onOpenProjectSection) {
      await onOpenProjectSection(card.projectId, card.openTargetSection);
      return;
    }
    await onSelectProject(card.projectId);
    onNavigate(card.openTargetSection);
  };

  const summaryCards = [
    {
      id: 'total-projects',
      label: 'Total Projects',
      value: overview.totalProjects,
      icon: FolderKanban,
      iconColor: 'text-[#C9A24D]',
    },
    {
      id: 'active-projects',
      label: 'Active Projects',
      value: overview.activeProjects,
      icon: Activity,
      iconColor: 'text-[#E6C775]',
    },
    {
      id: 'completed-projects',
      label: 'Completed',
      value: overview.completedProjects,
      icon: CheckCircle2,
      iconColor: 'text-[#4ADE80]',
    },
    {
      id: 'paused-projects',
      label: 'Paused',
      value: overview.pausedProjects,
      icon: PauseCircle,
      iconColor: 'text-[#F59E0B]',
    },
  ] as const;

  return (
    <div
      data-testid="home-dashboard-root"
      className="w-full max-w-[1200px] mx-auto space-y-5 sm:space-y-8"
    >
      {/* Inline Error Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-[#FCA5A5]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#EF4444]/20 hover:bg-[#EF4444]/30 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SECTION 2: WELCOME SECTION                                           */}
      {/* ==================================================================== */}
      <section
        aria-label="Studio Welcome"
        data-testid="dashboard-welcome-section"
        className="relative overflow-hidden rounded-2xl bg-[#19100B] border border-white/[0.08] shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
      >
        {!heroImgFailed && (
          <img
            src={STUDIO_THUMBNAILS.backdrop}
            alt="Cinematic production studio stage"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-22"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#130C08] via-[#130C08]/88 to-[#130C08]/60"
        />

        <div className="relative z-10 px-4 py-4 sm:px-7 sm:py-6 flex flex-col gap-1.5 sm:gap-2 max-w-2xl">
          <p className="text-xs font-medium tracking-wider text-[#C9A24D]">
            Burmese Literary &amp; Film Production Workspace
          </p>
          <h1 className="font-serif text-xl sm:text-2xl lg:text-[28px] font-semibold tracking-tight text-[#F4F4F5] leading-snug text-balance">
            Welcome to Cinematic AI Studio
          </h1>
          <p className="text-[13px] sm:text-sm text-[#A1A1AA] leading-relaxed">
            Develop long-form Burmese novels with persistent story memory and adapt approved chapters into shot-by-shot cinematic production.
          </p>
        </div>
      </section>

      {/* COLLAPSIBLE STUDIO GUIDE FOR FIRST-TIME USERS */}
      <StudioCollapsible
        testId="home-how-it-works-collapsible"
        toggleTestId="home-how-it-works-toggle"
        title="How Cinematic AI Studio Works"
        summaryText="Process 01 (Novel) → Process 02 (Flow AI Video)"
        subtitle="New to the studio? Expand for a 20-second guide to the workflow."
        icon={<BookOpen className="w-4 h-4" strokeWidth={1.75} />}
        defaultOpen={false}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="rounded-lg bg-[#1C120D] border border-white/[0.06] p-3 space-y-1">
            <p className="text-xs font-semibold text-[#E6C775]">
              Process 01 · Burmese Novel Engine
            </p>
            <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
              1. Enter a story idea, own story, or ChatGPT outline → 2. AI builds the Story Bible, Outline, and Complete Novel automatically → 3. Approve the complete novel once.
            </p>
          </div>
          <div className="rounded-lg bg-[#1C120D] border border-white/[0.06] p-3 space-y-1">
            <p className="text-xs font-semibold text-[#E6C775]">
              Process 02 · Single-Chapter Flow AI Output
            </p>
            <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
              1. Select one approved chapter → 2. Generate screenplay, scenes, and 3-box Flow AI shots exclusively for that chapter → 3. Copy or download Final Output immediately.
            </p>
          </div>
        </div>
      </StudioCollapsible>

      {/* ==================================================================== */}
      {/* SECTION 3: QUICK ACTIONS                                             */}
      {/* ==================================================================== */}
      <section aria-label="Quick Actions" data-testid="dashboard-quick-actions" className="space-y-2.5 sm:space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-wide text-[#D4D4D8]">
            Quick Actions
          </h2>
          {homeQuickSummary && (
            <p className="text-xs text-[#A1A1AA] flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
              <span>
                Active project:{' '}
                <span className="font-medium text-[#F4F4F5]">{homeQuickSummary.activeTitle}</span>
              </span>
              <span className="text-white/45" aria-hidden="true">·</span>
              <span className="text-[#E6C775] font-medium">{homeQuickSummary.processSummary}</span>
            </p>
          )}
        </div>
        <div className="grid grid-cols-1 min-[460px]:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <button
              type="button"
              data-testid="quick-action-create-novel-btn"
              onClick={() => void onCreateProject()}
              disabled={isBusy}
              className="min-h-[50px] sm:min-h-[56px] w-full rounded-xl px-4 sm:px-5 py-3 bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] font-semibold text-sm flex items-center justify-between gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6C775] disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BookOpen className="w-[18px] h-[18px] shrink-0" />
                <span className="whitespace-nowrap">Create Novel</span>
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
            <p className="text-[11px] text-[#8E8E98] px-1 leading-snug">
              Starts a fresh story project and opens Story Input.
            </p>
          </div>

          <div className="space-y-1.5">
            <button
              type="button"
              data-testid="quick-action-start-production-btn"
              onClick={() => void handleStartProduction()}
              disabled={isBusy}
              className="min-h-[50px] sm:min-h-[56px] w-full rounded-xl px-4 sm:px-5 py-3 bg-[#21150E] hover:bg-[#2E1E15] text-[#F4F4F5] border border-[#C9A24D]/45 hover:border-[#C9A24D]/75 font-semibold text-sm flex items-center justify-between gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Clapperboard className="w-[18px] h-[18px] text-[#C9A24D] shrink-0" />
                <span className="truncate">
                  {isActiveRunning
                    ? 'Watch Live Progress'
                    : homeQuickSummary?.hasActiveProgress
                    ? `Continue: ${homeQuickSummary.continueButtonLabel}`
                    : 'Start Production'}
                </span>
              </span>
              <ArrowRight className="w-4 h-4 text-[#C9A24D] shrink-0" />
            </button>
            <p className="text-[11px] text-[#8E8E98] px-1 leading-snug">
              {isActiveRunning
                ? 'Opens the live background pipeline progress view for the active project.'
                : homeQuickSummary?.hasActiveProgress
                ? homeQuickSummary.continueOutcomeHint
                : 'Runs Process 01 on the active draft project to build your story & outline.'}
            </p>
          </div>
        </div>
      </section>

      {/* ==================================================================== */}
      {/* SECTION 4: PROJECTS OVERVIEW                                         */}
      {/* ==================================================================== */}
      <section aria-label="Projects Overview" data-testid="dashboard-projects-overview" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold tracking-wide text-[#D4D4D8]">
            Projects Overview
          </h2>
          <button
            type="button"
            data-testid="overview-library-link-btn"
            onClick={() => onNavigate('project_library')}
            className="min-h-[40px] px-2 -mr-2 text-xs font-medium text-[#C9A24D] hover:text-[#E6C775] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            <span>All Projects</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {isLoading
            ? Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-[#1C120D] border border-white/[0.08] p-4 h-[106px] animate-pulse space-y-3"
                >
                  <div className="w-8 h-8 rounded-lg bg-white/10" />
                  <div className="w-12 h-6 rounded bg-white/10" />
                  <div className="w-20 h-3 rounded bg-white/10" />
                </div>
              ))
            : summaryCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.id}
                    data-testid={`stat-card-${card.id}`}
                    className="rounded-2xl bg-[#1C120D] border border-white/[0.08] p-4 flex flex-col justify-between gap-3 min-w-0 shadow-[0_6px_18px_rgba(0,0,0,0.32)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="w-9 h-9 rounded-xl bg-[#291A12] border border-white/[0.08] flex items-center justify-center shrink-0">
                        <Icon className={`w-[18px] h-[18px] ${card.iconColor}`} />
                      </span>
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <p className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-[#F4F4F5] leading-none">
                        {card.value}
                      </p>
                      <p className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] truncate pt-1">
                        {card.label}
                      </p>
                    </div>
                  </div>
                );
              })}
        </div>
      </section>

      {/* ==================================================================== */}
      {/* SECTION 5: RECENT PROJECTS                                           */}
      {/* ==================================================================== */}
      <section aria-label="Recent Projects" data-testid="dashboard-recent-projects" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold tracking-wide text-[#D4D4D8]">
            Recent Projects
          </h2>
          {recentProjects.length > 0 && (
            <button
              type="button"
              data-testid="recent-projects-view-all-btn"
              onClick={() => onNavigate('project_library')}
              className="min-h-[40px] px-2 -mr-2 text-xs font-medium text-[#C9A24D] hover:text-[#E6C775] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            >
              <span>Manage Library</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-[#1C120D] border border-white/[0.08] overflow-hidden animate-pulse"
              >
                <div className="h-36 bg-white/5" />
                <div className="p-4 space-y-3">
                  <div className="h-5 w-3/4 rounded bg-white/10" />
                  <div className="h-3.5 w-1/2 rounded bg-white/10" />
                  <div className="h-11 w-full rounded-xl bg-white/10" />
                </div>
              </div>
            ))}
          </div>
        ) : recentProjects.length === 0 ? (
          <div
            data-testid="recent-projects-empty-state"
            className="rounded-2xl bg-[#1C120D] border border-dashed border-white/[0.14] px-6 py-10 text-center flex flex-col items-center justify-center gap-3"
          >
            <span className="w-11 h-11 rounded-2xl bg-[#291A12] border border-white/[0.08] flex items-center justify-center text-[#C9A24D]">
              <Film className="w-5 h-5" />
            </span>
            <div className="space-y-1 max-w-sm">
              <h3 className="text-base font-semibold text-[#F4F4F5]">No projects yet</h3>
              <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                Start your first Burmese novel project to organize your story bible, chapters, and cinematic shots.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onCreateProject()}
              disabled={isBusy}
              className="mt-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4" />
              <span>Create Novel</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {recentProjects.map((card) => {
              const thumbFailed = Boolean(failedThumbIds[card.projectId]);
              const isCurrent = activeProject?.project.project_id === card.projectId;
              const statusColor = getCategoryStatusColor(card.category, card.isAwaitingApproval);
              const showUpdated = hasValidTimestamp(card.updatedAt);

              return (
                <article
                  key={card.projectId}
                  data-testid={`recent-project-card-${card.projectId}`}
                  className={`rounded-2xl bg-[#1C120D] border transition-colors overflow-hidden flex flex-col shadow-[0_8px_24px_rgba(0,0,0,0.4)] ${
                    isCurrent
                      ? 'border-[#C9A24D]/45'
                      : 'border-white/[0.08] hover:border-[#C9A24D]/35'
                  }`}
                >
                  {/* Thumbnail */}
                  <div className="relative h-36 sm:h-40 w-full bg-[#130C08] overflow-hidden shrink-0">
                    {!thumbFailed ? (
                      <img
                        src={card.thumbnail}
                        alt={card.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedThumbIds((prev) => ({ ...prev, [card.projectId]: true }))
                        }
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#291A12] to-[#130C08] flex items-center justify-center text-[#C9A24D]/70">
                        <Film className="w-7 h-7" />
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-[#1C120D] via-transparent to-black/20"
                    />
                  </div>

                  {/* Card Body */}
                  <div className="p-4 flex-1 flex flex-col justify-between gap-4 min-w-0">
                    <div className="space-y-2 min-w-0">
                      <div className="flex items-baseline justify-between gap-2 min-w-0">
                        <h3 className="text-[15px] sm:text-base font-semibold text-[#F4F4F5] truncate leading-snug">
                          {card.title}
                        </h3>
                        {isCurrent && (
                          <span className="text-[11px] font-medium text-[#C9A24D] shrink-0">
                            Active
                          </span>
                        )}
                      </div>

                      <div className="space-y-1 text-xs text-[#A1A1AA] min-w-0">
                        <p className="flex items-center gap-1.5 min-w-0 truncate">
                          <span className={`font-semibold shrink-0 ${statusColor}`}>
                            {card.statusLabel}
                          </span>
                          {card.currentStageLabel && (
                            <>
                              <span aria-hidden="true" className="text-[#52525B]">·</span>
                              <span className="text-[#D4D4D8] truncate">
                                {card.currentStageLabel}
                              </span>
                            </>
                          )}
                        </p>

                        {showUpdated && (
                          <p className="text-[11.5px] text-[#71717A] tabular-nums truncate">
                            Updated {formatRelativeTime(card.updatedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      data-testid={`recent-project-open-btn-${card.projectId}`}
                      onClick={() => void handleOpenRecentProject(card)}
                      disabled={isBusy}
                      aria-label={`Open ${card.title}`}
                      className="min-h-[44px] w-full rounded-xl bg-[#291A12] hover:bg-[#C9A24D] text-[#E6C775] hover:text-[#130C08] border border-[#C9A24D]/35 hover:border-[#C9A24D] text-sm font-semibold px-4 flex items-center justify-between gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50"
                    >
                      <span>Open</span>
                      <ArrowRight className="w-4 h-4 shrink-0" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
