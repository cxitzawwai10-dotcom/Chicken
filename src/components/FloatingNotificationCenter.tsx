import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Compass,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Lightbulb,
  Loader2,
  PackageCheck,
  PauseCircle,
  Rocket,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AutomationRunState,
  NotificationStageId,
  NotificationStatus,
  ProcessExecutionState,
  ProcessKind,
  WorkflowNotificationEvent,
} from '../core/types';

export interface ActiveToastItem extends WorkflowNotificationEvent {
  dismissed?: boolean;
}

interface FloatingNotificationCenterProps {
  automationRun: AutomationRunState;
  processKind?: ProcessKind;
  processRun?: ProcessExecutionState;
  process01Run?: ProcessExecutionState;
  process02Run?: ProcessExecutionState;
  isSnapshotApproved?: boolean;
  isControlPending?: boolean;
  activeToasts: ActiveToastItem[];
  onDismissToast: (id: string) => void;
  onAcknowledgeError: (stageId: NotificationStageId) => void;
  onOpenFinalOutput?: () => void;
  onOpenNovelReview?: () => void;
  onStartProcess02?: () => void;
  onPauseProcess?: (kind: ProcessKind) => void;
  onResumeProcess?: (kind: ProcessKind) => void;
  onRequestCancelProcess?: (kind: ProcessKind) => void;
  hideIdlePill?: boolean;
  suppressAwaitingPill?: boolean;
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
}

const STAGE_ICON_MAP: Record<NotificationStageId, React.ComponentType<{ className?: string }>> = {
  analyzing_user_input: Search,
  developing_story_concept: Lightbulb,
  building_story_structure: Compass,
  generating_novel: BookOpen,
  checking_story_continuity: ShieldCheck,
  creating_story_bible: BookMarked,
  converting_novel_into_screenplay: Clapperboard,
  breaking_down_scenes: Layers,
  breaking_down_shots: Video,
  generating_first_frame_prompts: ImageIcon,
  generating_last_frame_prompts: ImagePlus,
  generating_motion_cinematic_prompts: Film,
  running_ai_quality_validation: Sparkles,
  automatically_approving_valid_outputs: CheckCircle2,
  preparing_final_production_package: PackageCheck,
  final_output_ready: Rocket,
};

const STATUS_META: Record<
  NotificationStatus,
  { label: string; badgeClass: string; borderClass: string; iconColor: string }
> = {
  pending: {
    label: 'Pending',
    badgeClass: 'bg-[#130C08] text-[#A1A1AA] border-white/[0.10]',
    borderClass: 'border-white/[0.10]',
    iconColor: 'text-[#A1A1AA]',
  },
  processing: {
    label: 'Processing',
    badgeClass: 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/45',
    borderClass: 'border-[#C9A24D]/55',
    iconColor: 'text-[#C9A24D]',
  },
  paused: {
    label: 'Paused',
    badgeClass: 'bg-[#17130B] text-[#FDE68A] border-[#F59E0B]/40',
    borderClass: 'border-[#F59E0B]/50',
    iconColor: 'text-[#F59E0B]',
  },
  cancelled: {
    label: 'Cancelled',
    badgeClass: 'bg-[#1A1014] text-[#FCA5A5] border-[#EF4444]/40',
    borderClass: 'border-[#EF4444]/50',
    iconColor: 'text-[#FCA5A5]',
  },
  completed: {
    label: 'Completed',
    badgeClass: 'bg-[#0F1812] text-[#4ADE80] border-[#4ADE80]/35',
    borderClass: 'border-[#4ADE80]/40',
    iconColor: 'text-[#4ADE80]',
  },
  failed: {
    label: 'Failed',
    badgeClass: 'bg-[#1A1014] text-[#FCA5A5] border-[#EF4444]/40',
    borderClass: 'border-[#EF4444]/60',
    iconColor: 'text-[#FCA5A5]',
  },
  blocked: {
    label: 'Blocked',
    badgeClass: 'bg-[#17130B] text-[#FDE68A] border-[#F59E0B]/40',
    borderClass: 'border-[#F59E0B]/60',
    iconColor: 'text-[#F59E0B]',
  },
};

export const FloatingNotificationCenter: React.FC<FloatingNotificationCenterProps> = ({
  automationRun,
  processKind,
  processRun,
  process01Run,
  process02Run,
  isSnapshotApproved = false,
  isControlPending = false,
  activeToasts,
  onDismissToast,
  onAcknowledgeError,
  onOpenFinalOutput,
  onOpenNovelReview,
  onStartProcess02,
  onPauseProcess,
  onResumeProcess,
  onRequestCancelProcess,
  hideIdlePill = false,
  suppressAwaitingPill = false,
  drawerOpen: controlledDrawerOpen,
  onDrawerOpenChange,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [internalDrawerOpen, setInternalDrawerOpen] = useState(false);
  const [drawerFilter, setDrawerFilter] = useState<'all' | 'process_01' | 'process_02'>('all');
  const drawerOpen =
    controlledDrawerOpen !== undefined ? controlledDrawerOpen : internalDrawerOpen;
  const setDrawerOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(drawerOpen) : next;
    if (onDrawerOpenChange) {
      onDrawerOpenChange(resolved);
    }
    setInternalDrawerOpen(resolved);
  };

  const visibleToasts = useMemo(() => {
    return activeToasts
      .filter((t) => !t.dismissed && !(t.acknowledged && (t.status === 'failed' || t.status === 'blocked')))
      .slice(-2);
  }, [activeToasts]);

  // Auto-dismiss completed notifications after 3.5s, keeping errors/blocked visible until acknowledged
  useEffect(() => {
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    for (const toast of visibleToasts) {
      if (toast.status === 'completed') {
        const ageMs = Date.now() - new Date(toast.timestamp).getTime();
        const remainingMs = Math.max(1200, 3500 - Math.max(0, ageMs));
        const timer = setTimeout(() => {
          onDismissToast(toast.id);
        }, remainingMs);
        timers.push(timer);
      }
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [visibleToasts, onDismissToast]);

  const effectiveStages = processRun?.stages ?? automationRun.stages;
  const effectiveTotalStages = processRun?.total_stages ?? automationRun.total_stages;
  const effectiveIssues = processRun?.issues ?? automationRun.issues;
  const effectiveAutoRepairs = processRun?.auto_repairs_count ?? automationRun.auto_repairs_count;
  const effectiveProcessLabel = processRun
    ? processRun.process_kind === 'process_01'
      ? 'Process 01'
      : 'Process 02'
    : processKind === 'process_01'
    ? 'Process 01'
    : processKind === 'process_02'
    ? 'Process 02'
    : 'Studio Pipeline';

  const combinedDrawerStages = useMemo(() => {
    if (process01Run && process02Run) {
      return [
        ...process01Run.stages.map((st) => ({ ...st, processKind: 'process_01' as const })),
        ...process02Run.stages.map((st) => ({ ...st, processKind: 'process_02' as const })),
      ];
    }
    const fallbackKind: ProcessKind =
      processRun?.process_kind ?? processKind ?? 'process_01';
    return effectiveStages.map((st) => ({
      ...st,
      processKind: st.stage_number >= 7 ? ('process_02' as const) : fallbackKind,
    }));
  }, [process01Run, process02Run, processRun, processKind, effectiveStages]);

  const filteredDrawerStages = useMemo(() => {
    if (drawerFilter === 'all') return combinedDrawerStages;
    return combinedDrawerStages.filter((st) => st.processKind === drawerFilter);
  }, [combinedDrawerStages, drawerFilter]);

  const completedCount = effectiveStages.filter((s) => s.status === 'completed').length;
  const isRunning = processRun
    ? processRun.status === 'RUNNING'
    : automationRun.status === 'running';
  const isAwaitingApproval =
    process01Run?.status === 'AWAITING_USER_APPROVAL' ||
    processRun?.status === 'AWAITING_USER_APPROVAL';
  const isPaused = processRun
    ? processRun.status === 'PAUSED'
    : automationRun.status === 'paused';
  const isCancelled = processRun
    ? processRun.status === 'CANCELLED'
    : automationRun.status === 'cancelled';
  const isCompleted = processRun
    ? processRun.status === 'COMPLETED'
    : automationRun.status === 'completed';

  const focusedControlKind: ProcessKind =
    process02Run?.status === 'RUNNING' || process02Run?.status === 'PAUSED'
      ? 'process_02'
      : process01Run?.status === 'RUNNING' || process01Run?.status === 'PAUSED'
      ? 'process_01'
      : processRun?.process_kind ?? processKind ?? 'process_01';
  const focusedControlRun =
    focusedControlKind === 'process_02' ? process02Run ?? processRun : process01Run ?? processRun;

  const hasErrors = combinedDrawerStages.some(
    (s) => (s.status === 'failed' || s.status === 'blocked') && !s.acknowledged
  );
  const hasActivity =
    (processRun ? processRun.status !== 'IDLE' : automationRun.status !== 'idle') ||
    (process01Run ? process01Run.status !== 'IDLE' : false) ||
    (process02Run ? process02Run.status !== 'IDLE' : false) ||
    visibleToasts.length > 0 ||
    completedCount > 0 ||
    effectiveIssues.length > 0;

  if (!hasActivity) {
    return null;
  }

  if (
    hideIdlePill &&
    !isRunning &&
    (!isAwaitingApproval || suppressAwaitingPill) &&
    !hasErrors &&
    visibleToasts.length === 0 &&
    !drawerOpen
  ) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      aria-label="Automated workflow notifications"
      className={`fixed bottom-[68px] sm:bottom-[74px] right-3 sm:right-5 z-50 pointer-events-none flex flex-col items-end gap-2 ${
        drawerOpen || visibleToasts.length > 0
          ? 'left-3 sm:left-auto sm:w-[360px]'
          : 'left-auto w-auto max-w-[calc(100vw-24px)] sm:w-[360px]'
      }`}
    >
      {/* Stacked Floating Toasts */}
      <div className="w-full flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {visibleToasts.map((toast, idx) => {
            const StageIcon = STAGE_ICON_MAP[toast.stage_id] || Activity;
            const meta = STATUS_META[toast.status];
            const isError = toast.status === 'failed' || toast.status === 'blocked';
            const isProcessing = toast.status === 'processing';
            // On mobile (<sm) show only the single most recent toast unless error
            const hideOnTiny = visibleToasts.length > 1 && idx < visibleToasts.length - 1 && !isError;

            return (
              <motion.div
                key={toast.stage_id}
                initial={
                  prefersReducedMotion
                    ? { opacity: 1 }
                    : { opacity: 0.94, x: 24 }
                }
                animate={{ opacity: 1, x: 0 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0, transition: { duration: 0.05 } }
                    : { opacity: 0, x: 18, transition: { duration: 0.1 } }
                }
                transition={{ duration: prefersReducedMotion ? 0.04 : 0.14, ease: 'easeOut' }}
                role={isError ? 'alert' : 'status'}
                data-testid={`floating-toast-${toast.stage_id}`}
                data-toast-status={toast.status}
                className={`${
                  hideOnTiny ? 'hidden sm:block' : 'block'
                } pointer-events-auto w-full rounded-xl bg-[#1C120D] border ${
                  meta.borderClass
                } shadow-[0_14px_34px_rgba(0,0,0,0.85)] p-3 space-y-2`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#291A12] border border-white/[0.08] flex items-center justify-center shrink-0 relative">
                      <StageIcon className={`w-4 h-4 ${meta.iconColor}`} />
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono tabular-nums text-[#A1A1AA]">
                          {effectiveProcessLabel} · Stage {toast.stage_number} of {effectiveTotalStages}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border ${meta.badgeClass}`}
                        >
                          {isProcessing && (
                            <Loader2
                              className={`w-2.5 h-2.5 ${prefersReducedMotion ? '' : 'animate-spin'}`}
                            />
                          )}
                          {toast.status === 'completed' && <CheckCircle2 className="w-2.5 h-2.5" />}
                          {toast.status === 'paused' && <PauseCircle className="w-2.5 h-2.5" />}
                          {(toast.status === 'failed' || toast.status === 'cancelled') && (
                            <XCircle className="w-2.5 h-2.5" />
                          )}
                          {toast.status === 'blocked' && <ShieldAlert className="w-2.5 h-2.5" />}
                          <span>{meta.label}</span>
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#F4F4F5] mt-0.5 leading-snug">
                        {toast.label}
                      </p>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed line-clamp-2">
                        {toast.detail}
                      </p>
                    </div>
                  </div>

                  {!isError ? (
                    <button
                      type="button"
                      aria-label={`Dismiss ${toast.label} notification`}
                      onClick={() => onDismissToast(toast.id)}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-[#71717A] hover:text-[#F4F4F5] rounded-lg hover:bg-white/[0.05] shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  ) : null}
                </div>

                {/* Real step progress bar */}
                <div className="w-full h-1 bg-white/[0.08] rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      isError
                        ? 'bg-[#EF4444]'
                        : toast.status === 'completed'
                        ? 'bg-[#4ADE80]'
                        : 'bg-[#C9A24D]'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((toast.status === 'completed'
                            ? toast.stage_number
                            : Math.max(0.5, toast.stage_number - 0.5)) /
                            Math.max(1, effectiveTotalStages)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>

                {/* Explicit Acknowledge CTA for Failed / Blocked Errors or Review / Open Output CTA */}
                {isError && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onAcknowledgeError(toast.stage_id)}
                      className="min-h-[36px] px-3 py-1 text-[11px] font-semibold bg-[#EF4444]/15 hover:bg-[#EF4444]/25 text-[#FCA5A5] border border-[#EF4444]/40 rounded-lg transition-colors"
                    >
                      Acknowledge Issue
                    </button>
                  </div>
                )}

                {toast.stage_id === 'creating_story_bible' &&
                  toast.status === 'completed' &&
                  isAwaitingApproval &&
                  onOpenNovelReview && (
                    <div className="flex items-center justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={onOpenNovelReview}
                        className="min-h-[36px] px-3 py-1 text-[11px] font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg transition-colors"
                      >
                        Review &amp; Approve Novel
                      </button>
                    </div>
                  )}

                {toast.stage_id === 'final_output_ready' &&
                  toast.status === 'completed' &&
                  onOpenFinalOutput && (
                    <div className="flex items-center justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={onOpenFinalOutput}
                        className="min-h-[36px] px-3 py-1 text-[11px] font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg transition-colors"
                      >
                        View Final 3-Box Output
                      </button>
                    </div>
                  )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Expandable Recent Workflow Activity Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.section
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: prefersReducedMotion ? 0.05 : 0.16 }}
            aria-label="Recent Workflow Activity"
            data-testid="workflow-activity-drawer"
            className="pointer-events-auto w-full rounded-xl bg-[#1C120D] border border-white/[0.10] shadow-[0_18px_44px_rgba(0,0,0,0.88)] overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-white/[0.08] space-y-2 bg-[#130C08]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Activity className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                  <span className="text-xs font-semibold text-[#F4F4F5] truncate">
                    Workflow Activity ({filteredDrawerStages.filter((s) => s.status === 'completed').length}/
                    {filteredDrawerStages.length} Stages)
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Close Workflow Activity"
                  onClick={() => setDrawerOpen(false)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-white/[0.05] rounded-lg transition-colors"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              {/* Filter Pills + Quick Scoped Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-[#1C120D] p-0.5 rounded-lg border border-white/[0.08]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'process_01', label: 'Process 01' },
                      { id: 'process_02', label: 'Process 02' },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      data-testid={`drawer-filter-${pill.id}`}
                      onClick={() => setDrawerFilter(pill.id)}
                      className={`min-h-[28px] px-2.5 py-0.5 text-[10px] font-semibold rounded transition-colors ${
                        drawerFilter === pill.id
                          ? 'bg-[#C9A24D] text-[#130C08]'
                          : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  {focusedControlRun?.status === 'RUNNING' && onPauseProcess && (
                    <button
                      type="button"
                      disabled={isControlPending}
                      onClick={() => onPauseProcess(focusedControlKind)}
                      className="min-h-[28px] px-2.5 py-0.5 text-[10px] font-semibold rounded bg-[#291A12] border border-[#C9A24D]/45 text-[#E6C775] disabled:opacity-50"
                    >
                      Pause
                    </button>
                  )}
                  {focusedControlRun?.status === 'PAUSED' && onResumeProcess && (
                    <button
                      type="button"
                      disabled={isControlPending}
                      onClick={() => onResumeProcess(focusedControlKind)}
                      className="min-h-[28px] px-2.5 py-0.5 text-[10px] font-semibold rounded bg-[#C9A24D] text-[#130C08] disabled:opacity-50"
                    >
                      Resume
                    </button>
                  )}
                  {(focusedControlRun?.status === 'RUNNING' ||
                    focusedControlRun?.status === 'PAUSED') &&
                    onRequestCancelProcess && (
                      <button
                        type="button"
                        disabled={isControlPending}
                        onClick={() => onRequestCancelProcess(focusedControlKind)}
                        className="min-h-[28px] px-2.5 py-0.5 text-[10px] font-semibold rounded bg-[#1A1014] border border-[#EF4444]/40 text-[#FCA5A5] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    )}
                </div>
              </div>
            </div>

            {(process01Run?.intermediate_results || process02Run?.intermediate_results) && (
              <div className="px-4 py-2 bg-[#130C08] border-b border-white/[0.08] flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#A1A1AA] tabular-nums">
                {process01Run?.intermediate_results && (
                  <span>
                    P1: {process01Run.intermediate_results.chapters_count ?? 0} Ch ·{' '}
                    {process01Run.intermediate_results.cinematic_beats_count ?? 0} Beats
                  </span>
                )}
                {process02Run?.intermediate_results && (
                  <span>
                    P2: {process02Run.intermediate_results.scenes_count ?? 0} Sc ·{' '}
                    {process02Run.intermediate_results.shots_count ?? 0} Sh
                  </span>
                )}
              </div>
            )}

            {isAwaitingApproval && onOpenNovelReview && (
              <div className="px-4 py-2.5 bg-[#17130B] border-b border-[#C9A24D]/30 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#E6C775]">
                  Process 01 awaits human approval
                </span>
                <button
                  type="button"
                  onClick={onOpenNovelReview}
                  className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg"
                >
                  Open Review
                </button>
              </div>
            )}

            {isSnapshotApproved &&
              onStartProcess02 &&
              (!process02Run ||
                process02Run.status === 'IDLE' ||
                process02Run.status === 'CANCELLED') && (
                <div className="px-4 py-2.5 bg-[#0F1812] border-b border-[#4ADE80]/30 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#4ADE80]">
                    Complete novel approved · Ready to select one chapter
                  </span>
                  <button
                    type="button"
                    onClick={onStartProcess02}
                    className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg"
                  >
                    Select One Chapter
                  </button>
                </div>
              )}

            {effectiveIssues.length > 0 && (
              <div className="px-4 py-2.5 bg-[#291A12] border-b border-white/[0.08] space-y-1">
                <p className="text-[11px] font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" strokeWidth={1.75} />
                  <span className="studio-neon-log-heading">
                    Validation Log ({effectiveAutoRepairs} auto-repaired)
                  </span>
                </p>
                {effectiveIssues.slice(-3).map((iss) => (
                  <p key={iss.issue_id} className="text-[11px] studio-neon-log-text leading-snug">
                    [{iss.repaired ? 'REPAIRED' : iss.severity}] {iss.message}
                  </p>
                ))}
              </div>
            )}

            <div className="max-h-[300px] overflow-y-auto divide-y divide-white/[0.06]">
              {filteredDrawerStages.map((st, idx) => {
                const StageIcon = STAGE_ICON_MAP[st.stage_id] || Clock;
                const meta = STATUS_META[st.status];
                return (
                  <div
                    key={`${st.processKind}_${st.stage_id}`}
                    data-testid={`activity-stage-${st.stage_id}`}
                    className="px-4 py-2.5 flex items-start gap-2.5 bg-[#1C120D]"
                  >
                    <StageIcon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${meta.iconColor}`} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold border shrink-0 ${
                              st.processKind === 'process_01'
                                ? 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/35'
                                : 'bg-[#20150E] text-[#93C5FD] border-[#38BDF8]/30'
                            }`}
                          >
                            {st.processKind === 'process_01' ? 'P1' : 'P2'}
                          </span>
                          <p className="text-xs font-medium text-[#F4F4F5] truncate">
                            {idx + 1}. {st.label}
                          </p>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-snug">
                        {st.detail}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Compact Floating Activity Review Pill */}
      <button
        type="button"
        data-testid="workflow-activity-toggle"
        onClick={() => setDrawerOpen((v) => !v)}
        className="pointer-events-auto min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#1C120D]/95 border border-[#C9A24D]/45 hover:border-[#C9A24D]/80 shadow-[0_8px_24px_rgba(0,0,0,0.68)] flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-[#F4F4F5] transition-colors"
      >
        {isRunning ? (
          <Loader2
            className={`w-3.5 h-3.5 text-[#C9A24D] ${prefersReducedMotion ? '' : 'animate-spin'}`}
            strokeWidth={1.75}
          />
        ) : isAwaitingApproval ? (
          <Sparkles className="w-3.5 h-3.5 text-[#E6C775]" strokeWidth={1.75} />
        ) : isPaused ? (
          <PauseCircle className="w-3.5 h-3.5 text-[#F59E0B]" strokeWidth={1.75} />
        ) : isCancelled ? (
          <XCircle className="w-3.5 h-3.5 text-[#FCA5A5]" strokeWidth={1.75} />
        ) : hasErrors ? (
          <ShieldAlert className="w-3.5 h-3.5 text-[#FCA5A5]" strokeWidth={1.75} />
        ) : isCompleted ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80]" strokeWidth={1.75} />
        ) : (
          <Activity className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
        )}
        <span className="whitespace-nowrap tabular-nums">
          {effectiveProcessLabel} · {completedCount}/{effectiveTotalStages}
        </span>
        {drawerOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA]" strokeWidth={1.75} />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-[#A1A1AA]" strokeWidth={1.75} />
        )}
      </button>
    </div>
  );
};
