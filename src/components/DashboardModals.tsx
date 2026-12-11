import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Film,
  FolderOpen,
  PauseCircle,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  formatRelativeTime,
  formatShortDate,
  getProjectStatusSummary,
  getProjectThumbnail,
  type DashboardTargetSection,
  type MixedTimelineItem,
  type TimelineContentType,
} from '../core/dashboardMetrics';
import {
  getProcessExecutionState,
  validateApprovedNovelSnapshotForProcess02Sync,
} from '../core/twoStageProcess';
import type { NovelProject, ProcessKind } from '../core/types';
import { StudioButton, StudioInput, StudioModal } from './ui/StudioPrimitives';

interface AllProjectsModalProps {
  isOpen: boolean;
  projects: NovelProject[];
  activeProjectId: string;
  onClose: () => void;
  onSelectAndOpen: (projectId: string) => Promise<void>;
}

export const AllProjectsModal: React.FC<AllProjectsModalProps> = ({
  isOpen,
  projects,
  activeProjectId,
  onClose,
  onSelectAndOpen,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'completed' | 'in_progress' | 'draft'
  >('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...projects]
      .sort(
        (a, b) =>
          new Date(b.project.updated_at).getTime() - new Date(a.project.updated_at).getTime()
      )
      .filter((p) => {
        const st = getProjectStatusSummary(p);
        if (statusFilter !== 'all') {
          if (
            statusFilter === 'in_progress' &&
            st.kind !== 'in_progress' &&
            st.kind !== 'needs_revision'
          ) {
            return false;
          }
          if (statusFilter !== 'in_progress' && st.kind !== statusFilter) {
            return false;
          }
        }
        if (!q) return true;
        return (
          p.project.title.toLowerCase().includes(q) ||
          p.project.genre.join(' ').toLowerCase().includes(q) ||
          p.story_bible.premise.toLowerCase().includes(q)
        );
      });
  }, [projects, query, statusFilter]);

  return (
    <StudioModal
      isOpen={isOpen}
      onClose={onClose}
      titleId="all-projects-modal-title"
      title={`All Studio Projects (${projects.length})`}
      icon={<FolderOpen className="w-5 h-5 text-[#C9A24D]" strokeWidth={1.75} />}
      closeLabel="Close all projects modal"
      maxWidthClass="max-w-3xl"
      maxHeightClass="max-h-[86dvh]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-white/[0.08]">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <StudioInput
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects by title or genre..."
              aria-label="Search studio projects"
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#130C08] border border-white/[0.08] rounded-lg overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'in_progress', label: 'Active' },
                { id: 'completed', label: 'Completed' },
                { id: 'draft', label: 'Draft' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-[#C9A24D] text-[#130C08] font-semibold'
                    : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#A1A1AA]">
              No matching projects found.
            </div>
          ) : (
            filtered.map((p) => {
              const st = getProjectStatusSummary(p);
              const isCurrent = p.project.project_id === activeProjectId;
              return (
                <button
                  key={p.project.project_id}
                  type="button"
                  onClick={async () => {
                    await onSelectAndOpen(p.project.project_id);
                    onClose();
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                    isCurrent
                      ? 'bg-[#291A12] border-[#C9A24D]/50'
                      : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/40 hover:bg-[#291A12]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={getProjectThumbnail(p)}
                      alt={p.project.title}
                      referrerPolicy="no-referrer"
                      className="w-16 h-11 rounded-lg object-cover shrink-0 border border-white/[0.08]"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-[#F4F4F5] truncate">
                          {p.project.title}
                        </p>
                        {isCurrent && (
                          <span className="text-[11px] font-medium text-[#E6C775]">
                            · Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#A1A1AA] mt-0.5 tabular-nums truncate">
                        {st.label} · {p.chapters.length} Ch. · {p.scenes.length} Sc. ·{' '}
                        {p.shots.length} Sh. · Updated {formatShortDate(p.project.updated_at)}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-[#E6C775] whitespace-nowrap shrink-0 flex items-center gap-1">
                    <span>Open</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </StudioModal>
  );
};

interface AllTimelineModalProps {
  isOpen: boolean;
  items: MixedTimelineItem[];
  onClose: () => void;
  onOpenItem: (item: MixedTimelineItem) => Promise<void>;
}

export const AllTimelineModal: React.FC<AllTimelineModalProps> = ({
  isOpen,
  items,
  onClose,
  onOpenItem,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | TimelineContentType>('all');

  const filtered = useMemo(() => {
    if (typeFilter === 'all') return items;
    return items.filter((item) => item.contentType === typeFilter);
  }, [items, typeFilter]);

  const filterTypes: Array<{ id: 'all' | TimelineContentType; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'Generated Image', label: 'Images' },
    { id: 'Novel Chapter', label: 'Chapters' },
    { id: 'Generated Scene', label: 'Scenes' },
    { id: 'Generated Shot', label: 'Shots' },
    { id: 'AI Prompt', label: 'Prompts' },
    { id: 'Final Export', label: 'Exports' },
  ];

  return (
    <StudioModal
      isOpen={isOpen}
      onClose={onClose}
      titleId="all-timeline-modal-title"
      title={`Recently Generated Timeline (${items.length})`}
      icon={<Clock className="w-5 h-5 text-[#C9A24D]" strokeWidth={1.75} />}
      closeLabel="Close timeline modal"
      maxWidthClass="max-w-3xl"
      maxHeightClass="max-h-[86dvh]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-white/[0.08]">
          {filterTypes.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap border ${
                typeFilter === tab.id
                  ? 'bg-[#C9A24D] text-[#130C08] border-[#C9A24D] font-semibold'
                  : 'bg-[#130C08] text-[#A1A1AA] hover:text-[#F4F4F5] border-white/[0.08]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#A1A1AA]">
              No generated records match this filter.
            </div>
          ) : (
            filtered.slice(0, 60).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={async () => {
                  await onOpenItem(item);
                  onClose();
                }}
                className="w-full text-left p-3 rounded-xl bg-[#130C08] hover:bg-[#291A12] border border-white/[0.08] hover:border-[#C9A24D]/40 transition-colors flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-14 h-11 rounded-lg object-cover shrink-0 border border-white/[0.08]"
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono text-[#E6C775] truncate">
                      {item.contentType} · {item.projectTitle} ·{' '}
                      {formatRelativeTime(item.timestamp)}
                    </p>
                    <p className="text-sm font-medium text-[#F4F4F5] truncate mt-0.5">
                      {item.title}
                    </p>
                    <p className="text-xs text-[#71717A] truncate">{item.subtitle}</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
              </button>
            ))
          )}
        </div>
      </div>
    </StudioModal>
  );
};

interface ActivityHistoryModalProps {
  isOpen: boolean;
  project: NovelProject;
  onClose: () => void;
  onNavigate: (target: DashboardTargetSection) => void;
  onStartProcess02?: () => void;
  onPauseProcess?: (kind: ProcessKind) => void;
  onResumeProcess?: (kind: ProcessKind) => void;
}

export const ActivityHistoryModal: React.FC<ActivityHistoryModalProps> = ({
  isOpen,
  project,
  onClose,
  onNavigate,
  onStartProcess02,
  onPauseProcess,
  onResumeProcess,
}) => {
  const [processFilter, setProcessFilter] = useState<'all' | 'process_01' | 'process_02'>('all');

  const p1Run = getProcessExecutionState(project, 'process_01');
  const p2Run = getProcessExecutionState(project, 'process_02');
  const p2Gate = validateApprovedNovelSnapshotForProcess02Sync(project);

  const taggedStages = [
    ...p1Run.stages.map((st) => ({ ...st, processKind: 'process_01' as const })),
    ...p2Run.stages.map((st) => ({ ...st, processKind: 'process_02' as const })),
  ];
  const visibleStages =
    processFilter === 'all'
      ? taggedStages
      : taggedStages.filter((st) => st.processKind === processFilter);

  const allIssues = [...p1Run.issues, ...p2Run.issues];
  const fallbackIssues = allIssues.length > 0 ? allIssues : project.automation_run.issues;
  const totalAutoRepairs =
    p1Run.auto_repairs_count + p2Run.auto_repairs_count ||
    project.automation_run.auto_repairs_count;

  const revisions = [...project.revision_history].reverse();

  const renderProcessSummaryCard = (kind: ProcessKind, run: typeof p1Run) => {
    const isP1 = kind === 'process_01';
    const inter = run.intermediate_results;
    const statusBadgeClass =
      run.status === 'RUNNING'
        ? 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/45'
        : run.status === 'AWAITING_USER_APPROVAL'
        ? 'bg-[#1B160B] text-[#FDE68A] border-[#C9A24D]/55'
        : run.status === 'COMPLETED'
        ? 'bg-[#0F1812] text-[#4ADE80] border-[#4ADE80]/35'
        : run.status === 'PAUSED'
        ? 'bg-[#17130B] text-[#FDE68A] border-[#F59E0B]/40'
        : run.status === 'CANCELLED' || run.status === 'ERROR'
        ? 'bg-[#1A1014] text-[#FCA5A5] border-[#EF4444]/40'
        : 'bg-[#130C08] text-[#A1A1AA] border-white/[0.10]';

    return (
      <div
        key={kind}
        data-testid={`activity-modal-${kind}-card`}
        className="rounded-xl bg-[#130C08] border border-white/[0.08] p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#E6C775] truncate">
              {isP1
                ? 'Process 01 · Novel Creation (1–6)'
                : 'Process 02 · Cinematic Production (7–16)'}
            </p>
            <p className="text-[11px] font-mono text-[#71717A] tabular-nums truncate">
              {run.run_id ? `Run ${run.run_id}` : 'No active run yet'} · {run.progress_percent}%
            </p>
          </div>
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold shrink-0 ${statusBadgeClass}`}
          >
            {run.status}
          </span>
        </div>

        <p className="text-xs text-[#D4D4D8] truncate">
          {run.current_task ||
            (isP1
              ? 'Novel writing, Story Bible & Cinematic Intelligence Engine'
              : p2Gate.valid
              ? 'Ready to convert approved snapshot into screenplay & 3-box shots'
              : 'Locked until Complete Novel is explicitly approved')}
        </p>

        {inter && (
          <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-mono text-[#A1A1AA] tabular-nums">
            {isP1 ? (
              <>
                <span>{inter.chapters_count ?? project.chapters.length} Ch</span>
                <span>·</span>
                <span>{inter.words_count ?? 0} Words</span>
                <span>·</span>
                <span>{inter.story_bible_facts_count ?? 0} Bible Facts</span>
                <span>·</span>
                <span>{inter.cinematic_beats_count ?? 0} Beats</span>
              </>
            ) : (
              <>
                <span>{inter.scenes_count ?? project.scenes.length} Sc</span>
                <span>·</span>
                <span>{inter.shots_count ?? project.shots.length} Sh</span>
                <span>·</span>
                <span>{inter.prompts_count ?? project.shots.length * 3} Prompts</span>
                <span>·</span>
                <span>{inter.continuity_findings_count ?? 0} Findings</span>
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
          <span className="text-[10.5px] font-mono text-[#71717A] truncate">
            {run.checkpoint
              ? `Checkpoint ${run.checkpoint.checkpoint_id} · ${run.checkpoint.progress_percent}%`
              : run.completed_at
              ? `Completed ${formatRelativeTime(run.completed_at)}`
              : run.paused_at
              ? `Paused ${formatRelativeTime(run.paused_at)}`
              : 'Standby'}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {run.status === 'RUNNING' && onPauseProcess && (
              <StudioButton
                variant="outline"
                size="sm"
                onClick={() => onPauseProcess(kind)}
              >
                Pause
              </StudioButton>
            )}
            {run.status === 'PAUSED' && onResumeProcess && (
              <StudioButton
                variant="primary"
                size="sm"
                onClick={() => onResumeProcess(kind)}
              >
                Resume
              </StudioButton>
            )}
            {isP1 && run.status === 'AWAITING_USER_APPROVAL' && (
              <StudioButton
                variant="primary"
                size="sm"
                onClick={() => {
                  onClose();
                  onNavigate('novel');
                }}
              >
                Review Novel
              </StudioButton>
            )}
            {!isP1 &&
              onStartProcess02 &&
              p2Gate.valid &&
              (run.status === 'IDLE' || run.status === 'CANCELLED') && (
                <StudioButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onStartProcess02();
                  }}
                >
                  Select One Chapter
                </StudioButton>
              )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <StudioModal
      isOpen={isOpen}
      onClose={onClose}
      titleId="activity-history-modal-title"
      title={`Workflow Activity History — ${project.project.title}`}
      icon={<Activity className="w-5 h-5 text-[#C9A24D]" strokeWidth={1.75} />}
      closeLabel="Close activity history modal"
      maxWidthClass="max-w-3xl"
      maxHeightClass="max-h-[86dvh]"
      footer={
        <StudioButton
          variant="primary"
          size="md"
          onClick={() => {
            onClose();
            onNavigate('export');
          }}
        >
          Open Final Output
        </StudioButton>
      }
    >
      <div className="space-y-5">
        {/* Independent Background Processing Engines Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {renderProcessSummaryCard('process_01', p1Run)}
          {renderProcessSummaryCard('process_02', p2Run)}
        </div>

        {fallbackIssues.length > 0 && (
          <div className="rounded-xl bg-[#130C08] border border-[#22D3EE]/30 p-4 space-y-2">
            <p className="text-xs font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-[#22D3EE] shrink-0" strokeWidth={1.75} />
              <span className="studio-neon-log-heading">
                Automated Quality &amp; Repair Log ({totalAutoRepairs} repaired)
              </span>
            </p>
            <div className="space-y-1.5">
              {fallbackIssues.map((iss) => (
                <p key={iss.issue_id} className="text-xs">
                  <span className="font-mono studio-neon-log-heading">
                    [{iss.repaired ? 'REPAIRED' : iss.severity}]
                  </span>{' '}
                  <span className="studio-neon-log-text">{iss.message} · </span>
                  <span className="studio-neon-log-text">{formatRelativeTime(iss.recorded_at)}</span>
                </p>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#A1A1AA] tracking-wide tabular-nums">
              Pipeline Stages ({visibleStages.filter((s) => s.status === 'completed').length}/
              {visibleStages.length})
            </h3>
            <div className="flex items-center gap-1 p-1 bg-[#130C08] border border-white/[0.08] rounded-lg overflow-x-auto no-scrollbar max-w-full">
              {(
                [
                  { id: 'all', label: `All (${taggedStages.length})` },
                  { id: 'process_01', label: 'Process 01 (1–6)' },
                  { id: 'process_02', label: 'Process 02 (7–16)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setProcessFilter(tab.id)}
                  className={`min-h-[34px] px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    processFilter === tab.id
                      ? 'bg-[#C9A24D] text-[#130C08] font-semibold'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {visibleStages.map((st) => (
              <div
                key={`${st.processKind}_${st.stage_id}`}
                className="p-3 rounded-xl bg-[#130C08] border border-white/[0.08] flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {st.status === 'completed' ? (
                    <CheckCircle2
                      className="w-4 h-4 text-[#4ADE80] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  ) : st.status === 'paused' ? (
                    <PauseCircle
                      className="w-4 h-4 text-[#F59E0B] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  ) : st.status === 'cancelled' ? (
                    <XCircle
                      className="w-4 h-4 text-[#FCA5A5] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  ) : st.status === 'failed' || st.status === 'blocked' ? (
                    <ShieldAlert
                      className="w-4 h-4 text-[#FCA5A5] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  ) : st.status === 'processing' ? (
                    <Film
                      className="w-4 h-4 text-[#C9A24D] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <Clock
                      className="w-4 h-4 text-[#71717A] mt-0.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                          st.processKind === 'process_01'
                            ? 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/35'
                            : 'bg-[#20150E] text-[#93C5FD] border-[#38BDF8]/30'
                        }`}
                      >
                        {st.processKind === 'process_01' ? 'P1' : 'P2'}
                      </span>
                      <p className="text-xs font-semibold text-[#F4F4F5]">
                        {st.stage_number}. {st.label}
                      </p>
                    </div>
                    <p className="text-xs text-[#A1A1AA] mt-0.5">{st.detail}</p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#291A12] border border-white/[0.08] text-[#D4D4D8]">
                    {st.status}
                  </span>
                  <span className="text-[11px] font-mono text-[#71717A] whitespace-nowrap">
                    {st.status === 'pending' ? 'Pending' : formatRelativeTime(st.timestamp)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {revisions.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold studio-neon-log-heading tracking-wide">
              Recent Revisions &amp; Approvals ({revisions.length})
            </h3>
            <div className="space-y-2">
              {revisions.slice(0, 12).map((rev) => (
                <div
                  key={rev.revision_id}
                  className="p-3 rounded-xl bg-[#130C08] border border-white/[0.07] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium studio-neon-log-heading truncate">
                      {rev.action} · {rev.target_type}
                    </p>
                    <p className="text-xs studio-neon-log-text truncate">{rev.reason}</p>
                  </div>
                  <span className="text-[11px] font-mono studio-neon-log-text whitespace-nowrap shrink-0">
                    {formatRelativeTime(rev.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </StudioModal>
  );
};
