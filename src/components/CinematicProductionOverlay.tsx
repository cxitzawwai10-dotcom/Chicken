import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clapperboard,
  Clock,
  FileText,
  Film,
  Loader2,
  Minimize2,
  Pause,
  PauseCircle,
  Play,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Wand2,
  XCircle,
} from 'lucide-react';
import backdropImg from '../assets/images/hollywood_studio_backdrop_1795109927121.jpg';
import literaryDeskImg from '../assets/images/studio_literary_desk_1795092930751.jpg';
import screenplayCameraImg from '../assets/images/env_screenplay_camera_1795109928104.jpg';
import gradingSuiteImg from '../assets/images/env_prompts_grading_1795109928167.jpg';
import screeningRoomImg from '../assets/images/env_final_premiere_1795109928601.jpg';
import filmstripRainImg from '../assets/images/filmstrip_frame_cinema_1795109928297.jpg';
import {
  buildProcessExecutionSnapshot,
  buildStudioProductionSnapshot,
  type StudioStageKey,
  type StudioVisualStatus,
} from '../core/studioProductionMapper';
import { validateApprovedNovelSnapshotForProcess02 } from '../core/twoStageProcess';
import type {
  AutomationRunState,
  NovelProject,
  ProcessExecutionState,
  ProcessKind,
} from '../core/types';

interface CinematicProductionOverlayProps {
  isOpen: boolean;
  project: NovelProject;
  automationRun: AutomationRunState;
  processKind?: ProcessKind;
  processRun?: ProcessExecutionState;
  process01Run?: ProcessExecutionState;
  process02Run?: ProcessExecutionState;
  isControlPending?: boolean;
  onSwitchProcessKind?: (kind: ProcessKind) => void;
  onStartProcess02?: () => void;
  onTransitionToOutput: () => void;
  onOpenNovelReview?: () => void;
  onExitToWorkspace: () => void;
  onRetryProduction: () => void;
  onPauseProduction?: () => void;
  onResumeProduction?: () => void;
  onRequestCancelProduction?: () => void;
}

const STAGE_ICON_MAP: Record<StudioStageKey, React.ComponentType<{ className?: string }>> = {
  story_development: BookOpen,
  novel_generation: FileText,
  screenplay_production: Film,
  scene_shot_design: Clapperboard,
  cinematic_prompt_creation: Wand2,
  quality_validation: ShieldCheck,
  final_output: Play,
};

const STAGE_ENVIRONMENT_IMAGE: Record<StudioStageKey, string> = {
  story_development: literaryDeskImg,
  novel_generation: literaryDeskImg,
  screenplay_production: screenplayCameraImg,
  scene_shot_design: screenplayCameraImg,
  cinematic_prompt_creation: gradingSuiteImg,
  quality_validation: gradingSuiteImg,
  final_output: screeningRoomImg,
};

const FILMSTRIP_FRAMES = [
  { id: 'FRAME_01', src: filmstripRainImg, caption: '01 · Opening' },
  { id: 'FRAME_02', src: literaryDeskImg, caption: '02 · Study' },
  { id: 'FRAME_03', src: screenplayCameraImg, caption: '03 · Camera' },
  { id: 'FRAME_04', src: gradingSuiteImg, caption: '04 · Grade' },
  { id: 'FRAME_05', src: screeningRoomImg, caption: '05 · Premiere' },
];

const WAVEFORM_WEIGHTS = [0.35, 0.72, 0.5, 0.92, 0.6, 0.85, 0.42, 0.96, 0.64, 0.78, 0.46, 0.88, 0.54, 0.38];

export const CinematicProductionOverlay: React.FC<CinematicProductionOverlayProps> = ({
  isOpen,
  project,
  automationRun,
  processKind,
  processRun,
  process01Run,
  process02Run,
  isControlPending = false,
  onSwitchProcessKind,
  onStartProcess02,
  onTransitionToOutput,
  onOpenNovelReview,
  onExitToWorkspace,
  onRetryProduction,
  onPauseProduction,
  onResumeProduction,
  onRequestCancelProduction,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [envImgFailed, setEnvImgFailed] = useState(false);
  const [failedStripIds, setFailedStripIds] = useState<Record<string, boolean>>({});
  const stageStripRef = React.useRef<HTMLDivElement | null>(null);

  const effectiveProcessRun = useMemo(() => {
    if (processRun) return processRun;
    if (processKind === 'process_01') return project.process_architecture?.process_01_run;
    if (processKind === 'process_02') return project.process_architecture?.process_02_run;
    return undefined;
  }, [processRun, processKind, project.process_architecture]);

  const effectiveProcessKind: ProcessKind | undefined =
    effectiveProcessRun?.process_kind ?? processKind;
  const isRunningProcess = effectiveProcessRun
    ? effectiveProcessRun.status === 'RUNNING'
    : automationRun.status === 'running';

  // Tick once per second while production is running so Elapsed/ETA stays accurate
  useEffect(() => {
    if (!isOpen || !isRunningProcess) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [isOpen, isRunningProcess]);

  const snapshot = useMemo(
    () =>
      effectiveProcessRun
        ? buildProcessExecutionSnapshot(effectiveProcessRun, project, nowMs)
        : buildStudioProductionSnapshot(automationRun, project, nowMs),
    [effectiveProcessRun, automationRun, project, nowMs]
  );

  // Auto-center active stage inside horizontal mobile timeline strip
  useEffect(() => {
    const strip = stageStripRef.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>(
      `[data-testid="studio-stage-${snapshot.activeStage.key}"]`
    );
    if (!activeEl) return;
    const targetLeft =
      activeEl.offsetLeft - strip.clientWidth / 2 + activeEl.clientWidth / 2;
    strip.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [snapshot.activeStage.key, prefersReducedMotion]);

  // Reset fallback image state when active stage switches
  useEffect(() => {
    setEnvImgFailed(false);
  }, [snapshot.activeStage.key]);

  // Only transition to Final Output when Process 02 Stage 16 completes (never for Process 01)
  useEffect(() => {
    if (!isOpen || !snapshot.isCompleteRevealReady || snapshot.isAwaitingUserApproval) return;
    if (effectiveProcessKind === 'process_01') return;
    const delayMs = prefersReducedMotion ? 1300 : 2200;
    const timer = setTimeout(() => {
      onTransitionToOutput();
    }, delayMs);
    return () => clearTimeout(timer);
  }, [
    isOpen,
    snapshot.isCompleteRevealReady,
    snapshot.isAwaitingUserApproval,
    effectiveProcessKind,
    prefersReducedMotion,
    onTransitionToOutput,
  ]);

  if (!isOpen) return null;

  const activeEnvSrc = STAGE_ENVIRONMENT_IMAGE[snapshot.activeStage.key];
  const ActiveStageIcon = STAGE_ICON_MAP[snapshot.activeStage.key];
  const isAwaitingApproval = Boolean(snapshot.isAwaitingUserApproval);
  const isHalted =
    !isAwaitingApproval &&
    (snapshot.overallStatus === 'failed' || snapshot.overallStatus === 'blocked');
  const isPaused = !isAwaitingApproval && snapshot.overallStatus === 'paused';
  const isCancelled = snapshot.overallStatus === 'cancelled';
  const isLive = snapshot.overallStatus === 'running';

  const formatTimestampDisplay = (iso: string | null) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="AI Cinematic Studio Film Production"
      data-testid="cinematic-production-overlay"
      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: prefersReducedMotion ? 0.08 : 0.32, ease: 'easeOut' }}
      className="fixed inset-0 z-50 overflow-y-auto bg-[#100906] text-[#F5F2EA]"
    >
      {/* Hollywood Soundstage Background Environment */}
      <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden">
        {!backdropFailed && (
          <img
            src={backdropImg}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="w-full h-full object-cover opacity-45 scale-105"
          />
        )}
        {/* Warm amber tungsten spotlight & subtle cool steel-blue studio rim haze */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 65% 55% at 22% 18%, rgba(218, 173, 74, 0.22), transparent 62%), radial-gradient(ellipse 55% 50% at 82% 28%, rgba(74, 128, 196, 0.16), transparent 60%), linear-gradient(180deg, rgba(7,8,12,0.72) 0%, rgba(8,9,14,0.48) 45%, rgba(6,7,11,0.92) 100%)',
          }}
        />
      </div>

      {/* Main Centered Floating Glass Studio Console */}
      <div className="relative min-h-full flex items-center justify-center p-3 sm:p-4 lg:p-5">
        <motion.section
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.985, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.08 : 0.36, ease: [0.16, 1, 0.3, 1] }}
          className="relative w-full max-w-[1180px] rounded-2xl bg-[#1C120D]/95 border border-[#C9A24D]/35 shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden"
        >
          {/* Subtle champagne-gold top hairline */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#E6C775]/65 to-transparent"
          />
          {!prefersReducedMotion && (
            <motion.div
              aria-hidden="true"
              animate={{ x: ['-30%', '130%'] }}
              transition={{ duration: 7.5, repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute top-0 left-0 w-1/3 h-[2px] bg-gradient-to-r from-transparent via-[#E6C775]/60 to-transparent"
            />
          )}

          <div className="p-4 sm:p-5 lg:p-6 space-y-4">
            {/* 1. HEADER SECTION */}
            <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-[#130C08] border border-[#C9A24D]/45 flex items-center justify-center shrink-0">
                  <Clapperboard className="w-5 h-5 text-[#E6C775]" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-serif text-lg sm:text-xl font-semibold tracking-wide text-[#F4F4F5] truncate">
                      AI Cinematic Studio
                    </h1>
                    {effectiveProcessKind && (
                      <span className="px-2 py-0.5 rounded bg-[#C9A24D]/15 border border-[#C9A24D]/40 text-[10px] font-mono font-semibold text-[#E6C775]">
                        {effectiveProcessKind === 'process_01'
                          ? 'PROCESS 01 · NOVEL CREATION'
                          : 'PROCESS 02 · CINEMATIC PRODUCTION'}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.1] text-[10px] font-mono text-[#A1A1AA]">
                      DEMO MODE · LOCAL MOCK AI
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] truncate">
                    {effectiveProcessKind === 'process_01'
                      ? 'Novel Writing & Story Bible Generation (Stops at Stage 6 for Human Approval)'
                      : effectiveProcessKind === 'process_02'
                      ? 'Screenplay, Scene, Shot & 3-Box Prompt Production'
                      : 'Turning Your Idea Into a Movie'}
                    {project.project.title && project.project.title !== 'Untitled Story'
                      ? ` · ${project.project.title}`
                      : ''}
                    {snapshot.runId ? ` · Run ${snapshot.runId}` : ''}
                  </p>
                </div>
              </div>

              {/* Upper-right live status badge & direct production controls */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onSwitchProcessKind &&
                  ((process01Run?.status && process01Run.status !== 'IDLE') ||
                    (process02Run?.status && process02Run.status !== 'IDLE')) && (
                    <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#130C08] border border-white/[0.1]">
                      {(
                        [
                          { id: 'process_01', label: 'P1 Novel' },
                          { id: 'process_02', label: 'P2 Cinema' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => onSwitchProcessKind(tab.id)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                            effectiveProcessKind === tab.id
                              ? 'bg-[#C9A24D] text-[#130C08]'
                              : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}

                {isLive && onPauseProduction && (
                  <button
                    type="button"
                    data-testid="studio-pause-btn"
                    onClick={onPauseProduction}
                    disabled={isControlPending}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#1C170D] hover:bg-[#272011] border border-[#C9A24D]/45 text-[#FDE68A] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>{isControlPending ? 'Pausing...' : 'Pause Production'}</span>
                  </button>
                )}

                {isPaused && onResumeProduction && (
                  <button
                    type="button"
                    data-testid="studio-resume-btn"
                    onClick={onResumeProduction}
                    disabled={isControlPending}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>{isControlPending ? 'Resuming...' : 'Resume Production'}</span>
                  </button>
                )}

                {(isLive || isPaused) && onRequestCancelProduction && (
                  <button
                    type="button"
                    data-testid="studio-cancel-btn"
                    onClick={onRequestCancelProduction}
                    disabled={isControlPending}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#251517] hover:bg-[#3A1E22] border border-[#EF4444]/45 text-[#FCA5A5] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel Production</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="studio-minimize-btn"
                  onClick={onExitToWorkspace}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#D4D4D8] text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-[#C9A24D]" />
                  <span>Dashboard</span>
                </button>

                <div
                  data-testid="studio-live-badge"
                  className={`px-3.5 py-1.5 rounded-lg border text-xs font-semibold tracking-wider uppercase flex items-center gap-2 shrink-0 ${
                    isHalted || isCancelled
                      ? 'bg-[#251517] border-[#EF4444]/45 text-[#FCA5A5]'
                      : isAwaitingApproval
                      ? 'bg-[#1D170C] border-[#C9A24D]/55 text-[#E6C775]'
                      : isPaused
                      ? 'bg-[#1D170C] border-[#F59E0B]/45 text-[#FDE68A]'
                      : snapshot.isCompleteRevealReady
                      ? 'bg-[#12241A] border-[#22C55E]/45 text-[#86EFAC]'
                      : 'bg-[#122219] border-[#22C55E]/40 text-[#86EFAC]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex rounded-full h-2 w-2 shrink-0 ${
                      isHalted || isCancelled
                        ? 'bg-[#EF4444]'
                        : isAwaitingApproval
                        ? 'bg-[#C9A24D]'
                        : isPaused
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#22C55E]'
                    }`}
                  />
                  <span className="whitespace-nowrap">
                    {isHalted
                      ? snapshot.overallStatus === 'blocked'
                        ? 'VALIDATION BLOCKED'
                        : 'PRODUCTION FAILED'
                      : isCancelled
                      ? 'CANCELLED'
                      : isAwaitingApproval
                      ? 'AWAITING APPROVAL'
                      : isPaused
                      ? 'PAUSED'
                      : snapshot.isCompleteRevealReady
                      ? 'COMPLETED'
                      : 'RUNNING'}
                  </span>
                </div>
              </div>
            </header>

            {/* 2. OVERALL PROGRESS SECTION */}
            <section aria-label="Overall Production Progress" className="space-y-2.5">
              <div className="flex items-end justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-xs sm:text-sm font-medium tracking-wide text-[#F4F4F5]">
                    Overall Progress
                  </p>
                  <p className="text-xs text-[#A1A1AA]">
                    Stage {snapshot.activeStage.displayNumber} of {String(snapshot.stages.length).padStart(2, '0')} · {snapshot.activeStage.title}
                    {snapshot.currentShotNumber ? ` · Shot #${snapshot.currentShotNumber}` : ''}
                    {snapshot.checkpointId ? ` · Checkpoint ${snapshot.checkpointId}` : ''}
                  </p>
                </div>
                <div
                  data-testid="studio-overall-percent"
                  className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-[#E6C775]"
                >
                  {snapshot.progressPercent}%
                </div>
              </div>

              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={snapshot.progressPercent}
                className="relative h-3 w-full rounded-full bg-[#130C08] border border-white/[0.1] overflow-hidden"
              >
                <div
                  className={`h-full w-full origin-left rounded-full transition-transform duration-300 ease-out ${
                    isHalted || isCancelled
                      ? 'bg-[#EF4444]'
                      : isPaused
                      ? 'bg-[#F59E0B]'
                      : 'bg-gradient-to-r from-[#A47A1E] via-[#C9A24D] to-[#E6C775]'
                  }`}
                  style={{ transform: `scaleX(${snapshot.progressPercent / 100})` }}
                />
              </div>

              {effectiveProcessRun?.intermediate_results && (
                <div
                  data-testid="overlay-intermediate-metrics"
                  className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono text-[#C8C2B4] tabular-nums"
                >
                  {effectiveProcessKind === 'process_01' ? (
                    <>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.chapters_count ?? project.chapters.length} Chapters
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.words_count ?? 0} Words
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.cinematic_environments_count ?? 0} Environments
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.cinematic_beats_count ?? 0} Atomic Beats
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.scenes_count ?? project.scenes.length} Scenes
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.shots_count ?? project.shots.length} Shots
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.prompts_count ?? project.shots.length * 3} Prompts
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10">
                        {effectiveProcessRun.intermediate_results.continuity_findings_count ?? 0} Continuity Findings
                      </span>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 3. PROCESS STAGE PIPELINE */}
            <section aria-label="Production stage timeline" className="pt-1">
              <div ref={stageStripRef} className="overflow-x-auto pb-2 -mx-1 px-1">
                <div
                  className={`grid gap-2 items-start relative ${
                    snapshot.stages.length === 2
                      ? 'min-w-[320px] grid-cols-2'
                      : snapshot.stages.length === 5
                      ? 'min-w-[540px] grid-cols-5'
                      : 'min-w-[680px] grid-cols-7'
                  }`}
                >
                  {snapshot.stages.map((st, idx) => {
                    const StageIcon = STAGE_ICON_MAP[st.key];
                    const isCompleted = st.status === 'completed';
                    const isActive = st.status === 'active';
                    const isStagePaused = st.status === 'paused';
                    const isStageCancelled = st.status === 'cancelled';
                    const isStageError = st.status === 'failed' || st.status === 'blocked';
                    const connectorFilled =
                      idx > 0 &&
                      (snapshot.stages[idx - 1].status === 'completed' || isCompleted || isActive);

                    return (
                      <div
                        key={st.key}
                        data-testid={`studio-stage-${st.key}`}
                        data-stage-status={st.status}
                        className="relative flex flex-col items-center text-center px-1"
                      >
                        {/* Horizontal connector from previous node */}
                        {idx > 0 && (
                          <div
                            aria-hidden="true"
                            className={`absolute top-6 right-1/2 w-full h-[2px] -translate-y-1/2 pointer-events-none ${
                              connectorFilled
                                ? 'bg-gradient-to-r from-[#C9A24D] to-[#E6C775]'
                                : 'bg-white/[0.12]'
                            }`}
                          />
                        )}

                        {/* Circular Stage Node */}
                        <div className="relative z-10 flex items-center justify-center w-12 h-12">
                          {/* Active concentric rotating gold ring */}
                          {isActive && !prefersReducedMotion && (
                            <motion.span
                              aria-hidden="true"
                              animate={{ rotate: 360 }}
                              transition={{ duration: 3.4, repeat: Infinity, ease: 'linear' }}
                              className="absolute -inset-1.5 rounded-full border-2 border-transparent border-t-[#E6C775] border-r-[#C9A24D]/45"
                            />
                          )}

                          <div
                            className={`relative flex items-center justify-center rounded-full border transition-colors duration-150 ${
                              isActive
                                ? 'w-12 h-12 bg-[#1B160B] border-[#C9A24D] text-[#E6C775] scale-105'
                                : isStagePaused
                                ? 'w-12 h-12 bg-[#1D160B] border-[#F59E0B] text-[#FDE68A]'
                                : isCompleted
                                ? 'w-11 h-11 bg-[#16130B] border-[#C9A24D]/75 text-[#E6C775]'
                                : isStageError || isStageCancelled
                                ? 'w-11 h-11 bg-[#241316] border-[#EF4444] text-[#FCA5A5]'
                                : 'w-11 h-11 bg-[#130C08] border-white/[0.12] text-[#71717A]'
                            }`}
                          >
                            <StageIcon className="w-4 h-4" />

                            {/* Small gold checkmark badge on completed stage */}
                            {isCompleted && (
                              <span
                                aria-label="Completed"
                                className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shadow-sm"
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                            {isStagePaused && (
                              <span
                                aria-label="Paused"
                                className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#F59E0B] text-[#130C08] flex items-center justify-center shadow-sm"
                              >
                                <Pause className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                            {(isStageError || isStageCancelled) && (
                              <span
                                aria-label={isStageCancelled ? 'Cancelled' : 'Error'}
                                className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#EF4444] text-white flex items-center justify-center shadow-sm"
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                        </div>

                        <span
                          className={`mt-2 text-[10px] font-mono tabular-nums tracking-wider ${
                            isActive || isCompleted || isStagePaused
                              ? 'text-[#C9A24D]'
                              : isStageError || isStageCancelled
                              ? 'text-[#FCA5A5]'
                              : 'text-[#71717A]'
                          }`}
                        >
                          {st.displayNumber}
                        </span>
                        <span
                          className={`mt-0.5 text-[11px] font-semibold leading-snug ${
                            isActive
                              ? 'text-[#E6C775]'
                              : isStagePaused
                              ? 'text-[#FDE68A]'
                              : isCompleted
                              ? 'text-[#E4E4E7]'
                              : isStageError || isStageCancelled
                              ? 'text-[#FCA5A5]'
                              : 'text-[#8E8E98]'
                          }`}
                        >
                          {st.title}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 4. CENTRAL THREE-PART PRODUCTION ACTIVITY AREA */}
            <section
              aria-label="Production stage workspace"
              className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch"
            >
              {/* LEFT PANEL — PRODUCTION ENVIRONMENT */}
              <div className="lg:col-span-4 rounded-xl bg-[#130C08] border border-white/[0.08] overflow-hidden flex flex-col">
                <div className="relative flex-1 min-h-[195px] sm:min-h-[225px] bg-[#100906] overflow-hidden">
                  {!envImgFailed ? (
                    <img
                      key={activeEnvSrc}
                      src={activeEnvSrc}
                      alt={snapshot.activeStage.environmentTitle}
                      referrerPolicy="no-referrer"
                      onError={() => setEnvImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#19150D] via-[#1C120D] to-[#100906] p-6 text-center">
                      <ActiveStageIcon className="w-9 h-9 text-[#C9A24D] mb-2" />
                      <p className="text-xs font-semibold text-[#F4F4F5]">
                        {snapshot.activeStage.environmentTitle}
                      </p>
                    </div>
                  )}

                  {/* Measured dark contrast scrim for crisp label legibility */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent"
                  />

                  <div className="absolute bottom-0 inset-x-0 p-4 space-y-0.5">
                    <p className="text-[11px] font-medium text-[#E6C775] tracking-wide">
                      Production Environment
                    </p>
                    <p className="font-serif text-sm font-semibold text-[#F4F4F5]">
                      {snapshot.activeStage.environmentTitle}
                    </p>
                    <p className="text-xs text-[#D4D4D8]">
                      {snapshot.activeStage.environmentSubtitle}
                    </p>
                  </div>
                </div>
              </div>

              {/* CENTER PANEL — LIVE PRODUCTION ACTIVITY */}
              <div className="lg:col-span-5 rounded-xl bg-[#130C08] border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
                {isAwaitingApproval ? (
                  <motion.div
                    data-testid="studio-awaiting-approval-panel"
                    initial={prefersReducedMotion ? false : { opacity: 1, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0.05 : 0.22 }}
                    className="my-auto space-y-4 py-2"
                  >
                    <div className="w-12 h-12 rounded-xl bg-[#C9A24D]/15 border border-[#C9A24D]/50 flex items-center justify-center text-[#E6C775]">
                      <BookOpen className="w-6 h-6" />
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-mono uppercase tracking-wider text-[#E6C775]">
                        Process 01 Stage 6 Complete · Human Approval Gate
                      </p>
                      <h2 className="font-serif text-xl sm:text-2xl font-semibold tracking-wide text-[#F4F4F5]">
                        PROCESS 01 COMPLETE — HUMAN APPROVAL REQUIRED
                      </h2>
                      <p className="text-sm text-[#D4D4D8] leading-relaxed">
                        The complete novel and Story Bible are ready. Process 02 remains locked until you review and explicitly approve the manuscript.
                      </p>
                      <p className="text-xs text-[#A1A1AA] tabular-nums">
                        {snapshot.generatedSummary.chaptersCount} Burmese chapters · Story Bible ready · Screenplay &amp; Production gated
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        data-testid="studio-open-novel-review-btn"
                        onClick={() => {
                          if (onOpenNovelReview) {
                            onOpenNovelReview();
                          } else {
                            onExitToWorkspace();
                          }
                        }}
                        className="min-h-[44px] px-5 py-2.5 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg transition-colors inline-flex items-center gap-2"
                      >
                        <span>Open Full Novel Review</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      {onStartProcess02 &&
                        validateApprovedNovelSnapshotForProcess02(project).valid && (
                          <button
                            type="button"
                            onClick={onStartProcess02}
                            className="min-h-[44px] px-4 py-2.5 text-xs font-semibold bg-[#22C55E] hover:bg-[#16A34A] text-[#130C08] rounded-lg inline-flex items-center gap-1.5"
                          >
                            <Clapperboard className="w-4 h-4" />
                            <span>Select One Chapter</span>
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={onExitToWorkspace}
                        className="min-h-[44px] px-4 py-2.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg"
                      >
                        Back to Studio
                      </button>
                    </div>
                  </motion.div>
                ) : snapshot.isCompleteRevealReady ? (
                  <motion.div
                    data-testid="studio-final-reveal"
                    initial={prefersReducedMotion ? false : { opacity: 1, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0.05 : 0.22 }}
                    className="my-auto space-y-4 py-2"
                  >
                    <div className="w-12 h-12 rounded-xl bg-[#C9A24D]/15 border border-[#C9A24D]/50 flex items-center justify-center text-[#E6C775]">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="font-serif text-xl sm:text-2xl font-semibold tracking-wide text-[#E6C775]">
                        FINAL PRODUCTION READY
                      </h2>
                      <p className="text-sm text-[#D4D4D8] leading-relaxed">
                        Your Cinematic Project Has Been Successfully Completed.
                      </p>
                      <p className="text-xs text-[#A1A1AA] tabular-nums">
                        {snapshot.generatedSummary.chaptersCount} Burmese chapters ·{' '}
                        {snapshot.generatedSummary.scenesCount} validated scenes ·{' '}
                        {snapshot.generatedSummary.shotsCount} 3-box Flow AI shots
                      </p>
                    </div>
                    <div className="pt-1">
                      <button
                        type="button"
                        data-testid="studio-open-output-btn"
                        onClick={onTransitionToOutput}
                        className="min-h-[44px] px-5 py-2.5 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg transition-colors inline-flex items-center gap-2"
                      >
                        <span>Open Final 3-Box Output</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  <>
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-[#1A160D] border border-[#C9A24D]/40 flex items-center justify-center text-[#E6C775] shrink-0">
                          <ActiveStageIcon className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-medium text-[#C9A24D]">
                          Stage {snapshot.activeStage.displayNumber} · {snapshot.activeStage.title}
                        </span>
                      </div>

                      <h2
                        data-testid="studio-active-headline"
                        className="font-serif text-lg sm:text-xl font-semibold text-[#F4F4F5] leading-snug text-balance"
                      >
                        {isHalted
                          ? 'Production Halted for Validation'
                          : isPaused
                          ? 'Production Paused — Checkpoint Saved'
                          : isCancelled
                          ? 'Production Cancelled Safely'
                          : snapshot.activeStage.activeHeadline}
                      </h2>

                      <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                        {isHalted && snapshot.failureMessage
                          ? snapshot.failureMessage
                          : isPaused
                          ? snapshot.currentTask ||
                            'Completed stages, story data, shots, and prompts are preserved. Resume anytime from this exact checkpoint.'
                          : isCancelled
                          ? 'Pending tasks have been stopped safely. All completed chapters, scenes, shots, and prompts remain preserved.'
                          : snapshot.currentTask || snapshot.activeStage.activeDescription}
                      </p>

                      {/* Checkpoint & Timestamp Telemetry Strip */}
                      {(snapshot.pausedAt ||
                        snapshot.cancelledAt ||
                        snapshot.checkpointId ||
                        snapshot.lastCompletedStageLabel) && (
                        <div
                          data-testid="studio-checkpoint-telemetry"
                          className="rounded-lg bg-[#1C120D] border border-white/[0.08] px-3 py-2 text-[11px] space-y-1 text-[#D4D4D8]"
                        >
                          {snapshot.lastCompletedStageLabel && (
                            <p className="truncate">
                              <span className="text-[#8E8E98]">Last Completed Stage: </span>
                              <span className="text-[#F4F4F5] font-medium">
                                {snapshot.lastCompletedStageLabel}
                              </span>
                            </p>
                          )}
                          {snapshot.checkpointId && (
                            <p className="truncate font-mono text-[10.5px] text-[#E6C775]">
                              Checkpoint {snapshot.checkpointId}
                              {snapshot.checkpointSavedAt
                                ? ` · Saved ${formatTimestampDisplay(snapshot.checkpointSavedAt)}`
                                : ''}
                            </p>
                          )}
                          {snapshot.pausedAt && (
                            <p
                              data-testid="studio-paused-timestamp"
                              className="truncate text-[#FDE68A]"
                            >
                              Paused at: {formatTimestampDisplay(snapshot.pausedAt)}
                              {snapshot.pauseCount > 1 ? ` · ${snapshot.pauseCount} pauses` : ''}
                            </p>
                          )}
                          {snapshot.cancelledAt && (
                            <p
                              data-testid="studio-cancelled-timestamp"
                              className="truncate text-[#FCA5A5]"
                            >
                              Cancelled at: {formatTimestampDisplay(snapshot.cancelledAt)}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live Checklist of Actual Stage Subtasks */}
                    <ul
                      aria-label="Active stage subtasks"
                      className="space-y-2.5 pt-2 border-t border-white/[0.08]"
                    >
                      {snapshot.activeStage.checklist.map((item) => {
                        const icon = renderChecklistIndicator(item.status, Boolean(prefersReducedMotion));
                        return (
                          <li
                            key={item.id}
                            data-testid={`studio-task-${item.id}`}
                            data-task-status={item.status}
                            className="flex items-center gap-3 text-xs sm:text-sm"
                          >
                            {icon}
                            <span
                              className={
                                item.status === 'completed'
                                  ? 'text-[#E4E4E7] font-medium'
                                  : item.status === 'active'
                                  ? 'text-[#E6C775] font-semibold'
                                  : item.status === 'paused'
                                  ? 'text-[#FDE68A] font-semibold'
                                  : item.status === 'failed' ||
                                    item.status === 'blocked' ||
                                    item.status === 'cancelled'
                                  ? 'text-[#FCA5A5] font-semibold'
                                  : 'text-[#71717A]'
                              }
                            >
                              {item.label}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {/* Action / Recovery Controls */}
                    {(snapshot.autoRepairsCount > 0 || isHalted || isPaused || isCancelled) && (
                      <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
                        {snapshot.autoRepairsCount > 0 && !isHalted && !isPaused && !isCancelled && (
                          <p className="text-xs text-[#C9A24D]">
                            {snapshot.autoRepairsCount} validation defect(s) automatically repaired
                          </p>
                        )}

                        {isPaused && (
                          <div className="flex flex-wrap items-center gap-2 w-full">
                            {onResumeProduction && (
                              <button
                                type="button"
                                onClick={onResumeProduction}
                                disabled={isControlPending}
                                className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                                <span>{isControlPending ? 'Resuming...' : 'Resume Production'}</span>
                              </button>
                            )}
                            {onRequestCancelProduction && (
                              <button
                                type="button"
                                onClick={onRequestCancelProduction}
                                disabled={isControlPending}
                                className="min-h-[40px] px-4 py-2 text-xs font-medium bg-[#251517] hover:bg-[#3A1E22] text-[#FCA5A5] border border-[#EF4444]/45 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Cancel Production</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={onExitToWorkspace}
                              className="min-h-[40px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg"
                            >
                              Return to Dashboard
                            </button>
                          </div>
                        )}

                        {isCancelled && (
                          <div className="flex flex-wrap items-center gap-2 w-full">
                            <button
                              type="button"
                              onClick={onRetryProduction}
                              className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Start New Production</span>
                            </button>
                            <button
                              type="button"
                              onClick={onExitToWorkspace}
                              className="min-h-[40px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg"
                            >
                              Return to Dashboard
                            </button>
                          </div>
                        )}

                        {isHalted && (
                          <div className="flex flex-wrap items-center gap-2 w-full">
                            <button
                              type="button"
                              onClick={onRetryProduction}
                              className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Retry Production</span>
                            </button>
                            <button
                              type="button"
                              onClick={onExitToWorkspace}
                              className="min-h-[40px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg"
                            >
                              Return to Workspace
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* RIGHT PANEL — CINEMATIC FILMSTRIP */}
              <div className="lg:col-span-3 rounded-xl bg-[#130C08] border border-white/[0.08] p-4 flex flex-col justify-between gap-3 overflow-hidden">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#E6C775] tracking-wide">
                    Cinematic Filmstrip
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#8E8E98]">
                    {snapshot.generatedSummary.shotsCount > 0
                      ? `${snapshot.generatedSummary.shotsCount} Shots`
                      : 'Story World'}
                  </span>
                </div>

                {/* 35mm Curved Filmstrip Frame Track */}
                <div className="relative flex-1 min-h-[160px] flex items-center overflow-hidden rounded-lg bg-[#100906] border border-white/[0.08] py-2.5 px-2">
                  {/* Top & Bottom Sprocket Perforations */}
                  <div
                    aria-hidden="true"
                    className="absolute top-1 inset-x-0 h-2 flex justify-around px-2 opacity-65"
                  >
                    {Array.from({ length: 10 }).map((_, i) => (
                      <span key={i} className="w-2.5 h-1.5 rounded-[2px] bg-[#362319] border border-white/[0.1]" />
                    ))}
                  </div>
                  <div
                    aria-hidden="true"
                    className="absolute bottom-1 inset-x-0 h-2 flex justify-around px-2 opacity-65"
                  >
                    {Array.from({ length: 10 }).map((_, i) => (
                      <span key={i} className="w-2.5 h-1.5 rounded-[2px] bg-[#362319] border border-white/[0.1]" />
                    ))}
                  </div>

                  {/* Floating Film Frames */}
                  <motion.div
                    animate={
                      prefersReducedMotion || !isLive
                        ? { x: 0 }
                        : { x: ['0%', '-8%', '0%'] }
                    }
                    transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
                    className="flex items-center gap-2.5 py-3 px-1.5"
                    style={{ transform: 'perspective(540px) rotateY(-4deg)' }}
                  >
                    {FILMSTRIP_FRAMES.map((frame, i) => {
                      const highlighted =
                        i === snapshot.activeStageIndex % FILMSTRIP_FRAMES.length;
                      return (
                        <div
                          key={frame.id}
                          className={`relative w-28 sm:w-32 h-24 rounded-md overflow-hidden shrink-0 border transition-all duration-300 ${
                            highlighted
                              ? 'border-[#C9A24D] scale-[1.03]'
                              : 'border-white/[0.12] opacity-80'
                          }`}
                        >
                          {!failedStripIds[frame.id] ? (
                            <img
                              src={frame.src}
                              alt={frame.caption}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedStripIds((prev) => ({ ...prev, [frame.id]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-gradient-to-br from-[#1B160B] to-[#1C120D] flex items-center justify-center">
                              <Film className="w-5 h-5 text-[#C9A24D]" />
                            </div>
                          )}
                          <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/90 to-transparent">
                            <p className="text-[10px] font-medium text-[#E4E4E7] truncate">
                              {frame.caption}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </motion.div>
                </div>

                <p className="text-[11px] text-[#8E8E98] leading-snug">
                  {snapshot.generatedSummary.shotsCount > 0
                    ? `Visual references synchronized across ${snapshot.generatedSummary.scenesCount} scenes.`
                    : 'Studio visual reference reel during pre-production.'}
                </p>
              </div>
            </section>

            {/* 5. BOTTOM PRODUCTION STATUS BAR */}
            <footer className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              {/* LEFT — AI DIRECTOR */}
              <div className="flex items-center gap-3 min-w-[180px]">
                <div className="w-9 h-9 rounded-lg bg-[#130C08] border border-white/[0.1] flex items-center justify-center text-[#C9A24D] shrink-0">
                  <Sliders className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-[#8E8E98]">
                    AI DIRECTOR
                  </p>
                    <p
                      data-testid="studio-director-status"
                      className={`text-xs font-semibold ${
                        isHalted || isCancelled
                          ? 'text-[#FCA5A5]'
                          : isPaused
                          ? 'text-[#FDE68A]'
                          : snapshot.isCompleteRevealReady
                          ? 'text-[#86EFAC]'
                          : 'text-[#F4F4F5]'
                      }`}
                    >
                      {snapshot.directorStatusLabel}
                    </p>
                  </div>
                </div>

                {/* CENTER — SUBTLE STUDIO AUDIO WAVEFORM AMBIENCE */}
                <div
                  aria-hidden="true"
                  className="flex items-center justify-center gap-1 h-7 px-3"
                >
                  {WAVEFORM_WEIGHTS.map((weight, idx) => (
                    <motion.span
                      key={idx}
                      animate={
                        prefersReducedMotion || !isLive
                          ? { scaleY: weight * 0.6 }
                          : {
                              scaleY: [
                                Math.max(0.25, weight * 0.45),
                                weight,
                                Math.max(0.25, weight * 0.5),
                              ],
                            }
                      }
                      transition={{
                        duration: 1.15 + (idx % 4) * 0.22,
                        repeat: Infinity,
                        ease: 'easeInOut',
                        delay: idx * 0.06,
                      }}
                      className="w-[3px] h-6 rounded-full bg-gradient-to-t from-[#8A6D2D] via-[#C9A24D] to-[#E6C775] origin-center opacity-85"
                    />
                  ))}
                </div>

                {/* RIGHT — ESTIMATED TIME + FAR RIGHT BRANDING */}
                <div className="flex flex-wrap items-center gap-4 ml-auto">
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-[#C9A24D] shrink-0" />
                    <div>
                      <p className="text-[10px] font-medium text-[#8E8E98]">Estimated Time</p>
                      <p
                        data-testid="studio-estimated-time"
                        className="text-xs font-mono tabular-nums font-semibold text-[#F4F4F5]"
                      >
                        {snapshot.estimatedTimeText}
                      </p>
                    </div>
                  </div>

                  <div className="px-3.5 py-1.5 rounded-lg border border-[#C9A24D]/35 bg-[#130C08] text-[11px] font-semibold tracking-wide text-[#E6C775] whitespace-nowrap">
                    Powered by Advanced AI
                  </div>
                </div>
              </footer>
            </div>
          </motion.section>
        </div>
      </motion.div>
    );
  };

function renderChecklistIndicator(status: StudioVisualStatus, reducedMotion: boolean) {
  if (status === 'completed') {
    return (
      <span className="w-5 h-5 rounded-full bg-[#C9A24D]/20 border border-[#C9A24D] text-[#E6C775] flex items-center justify-center shrink-0">
        <Check className="w-3 h-3 stroke-[2.75]" />
      </span>
    );
  }
  if (status === 'active') {
    return (
      <span className="w-5 h-5 rounded-full bg-[#C9A24D]/20 border border-[#C9A24D] text-[#E6C775] flex items-center justify-center shrink-0">
        <Loader2 className={`w-3 h-3 ${reducedMotion ? '' : 'animate-spin'}`} />
      </span>
    );
  }
  if (status === 'paused') {
    return (
      <span className="w-5 h-5 rounded-full bg-[#F59E0B]/20 border border-[#F59E0B] text-[#FDE68A] flex items-center justify-center shrink-0">
        <PauseCircle className="w-3 h-3" />
      </span>
    );
  }
  if (status === 'failed' || status === 'blocked' || status === 'cancelled') {
    return (
      <span className="w-5 h-5 rounded-full bg-[#EF4444]/20 border border-[#EF4444] text-[#FCA5A5] flex items-center justify-center shrink-0">
        <XCircle className="w-3 h-3" />
      </span>
    );
  }
  return (
    <span className="w-5 h-5 rounded-full bg-[#291A12] border border-white/[0.15] shrink-0" />
  );
}
