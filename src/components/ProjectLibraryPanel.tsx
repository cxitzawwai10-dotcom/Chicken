import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  CheckCircle2,
  Clapperboard,
  Film,
  FolderOpen,
  PauseCircle,
  Play,
  Plus,
  Search,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatRelativeTime,
  formatShortDate,
  type DashboardTargetSection,
} from '../core/dashboardMetrics';
import { StudioSelect } from './ui/StudioPrimitives';
import {
  computeProjectLibraryCounts,
  filterAndSortProjectLibrary,
  hasValidTimestamp,
  type ProjectLibraryCardMeta,
  type ProjectLibraryCategory,
  type ProjectLibraryFilter,
  type ProjectLibrarySortOption,
} from '../core/projectLibrary';
import type { NovelProject, ProcessKind } from '../core/types';

interface ProjectLibraryPanelProps {
  developerMode?: boolean;
  projects: NovelProject[];
  activeProjectId: string;
  isBusy: boolean;
  isControlPending?: boolean;
  initialFilter?: ProjectLibraryFilter;
  initialScrollTop?: number;
  onScrollPositionChange?: (scrollTop: number) => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onCreateProject: () => Promise<void>;
  onOpenProject: (projectId: string, targetSection: DashboardTargetSection) => Promise<void>;
  onConfirmResumeProject: (projectId: string, processKind: ProcessKind) => Promise<void>;
}

const CATEGORY_TABS: Array<{
  id: ProjectLibraryFilter;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'ALL', label: 'အားလုံး', icon: FolderOpen },
  { id: 'SAVED', label: 'သိမ်းဆည်းထား', icon: Bookmark },
  { id: 'PAUSED', label: 'ခေတ္တရပ်ထား', icon: PauseCircle },
  { id: 'ACTIVE', label: 'လုပ်ဆောင်နေ', icon: Activity },
  { id: 'CANCELLED', label: 'ဖျက်သိမ်းထား', icon: XCircle },
  { id: 'COMPLETED', label: 'ပြီးစီးပြီး', icon: CheckCircle2 },
];

const SORT_OPTIONS: Array<{ id: ProjectLibrarySortOption; label: string }> = [
  { id: 'updated_desc', label: 'နောက်ဆုံးပြင်ဆင်မှု' },
  { id: 'updated_asc', label: 'အစောဆုံးပြင်ဆင်မှု' },
  { id: 'title_asc', label: 'ခေါင်းစဉ်အလိုက်' },
  { id: 'progress_desc', label: 'ပြီးစီးမှု အများဆုံး' },
];

const EMPTY_STATE_COPY: Record<
  ProjectLibraryFilter,
  { title: string; description: string }
> = {
  ALL: {
    title: 'ပရောဂျက် မရှိသေးပါ',
    description:
      'မြန်မာဝတ္ထုနှင့် ရုပ်ရှင်ပရောဂျက်အသစ် တစ်ခု စတင်ဖန်တီးလိုက်ပါ။',
  },
  SAVED: {
    title: 'သိမ်းဆည်းထားသော ပရောဂျက် မရှိပါ',
    description:
      'မစတင်ရသေးသော ဇာတ်လမ်းမူကြမ်းများ ဤနေရာတွင် ပေါ်လာပါမည်။',
  },
  PAUSED: {
    title: 'ခေတ္တရပ်ထားသော ပရောဂျက် မရှိပါ',
    description:
      'ဆက်လက်လုပ်ဆောင်ရန် စောင့်ဆိုင်းနေသော ပရောဂျက်များ ဤနေရာတွင် ပေါ်လာပါမည်။',
  },
  ACTIVE: {
    title: 'လုပ်ဆောင်နေသော ပရောဂျက် မရှိပါ',
    description:
      'လက်ရှိဖန်တီးနေသော သို့မဟုတ် အတည်ပြုရန် စောင့်နေသော ပရောဂျက်များ ဤနေရာတွင် ပေါ်လာပါမည်။',
  },
  CANCELLED: {
    title: 'ဖျက်သိမ်းထားသော ပရောဂျက် မရှိပါ',
    description:
      'ဖျက်သိမ်းထားသော်လည်း မူကြမ်းသိမ်းဆည်းထားသော ပရောဂျက်များ ဤနေရာတွင် ပေါ်လာပါမည်။',
  },
  COMPLETED: {
    title: 'ပြီးစီးပြီး ပရောဂျက် မရှိသေးပါ',
    description:
      'ဝတ္ထုနှင့် Shot Prompt များ ထုတ်လုပ်ပြီးစီးသွားသော ပရောဂျက်များ ဤနေရာတွင် ပေါ်လာပါမည်။',
  },
};

function getStatusTextClass(category: ProjectLibraryCategory, isAwaitingApproval: boolean): string {
  if (category === 'COMPLETED') return 'text-[#4ADE80]';
  if (category === 'PAUSED') return 'text-[#F59E0B]';
  if (category === 'CANCELLED') return 'text-[#FCA5A5]';
  if (category === 'ACTIVE') return isAwaitingApproval ? 'text-[#FBBF24]' : 'text-[#E6C775]';
  return 'text-[#A1A1AA]';
}

export const ProjectLibraryPanel: React.FC<ProjectLibraryPanelProps> = ({
  developerMode = true,
  projects,
  activeProjectId,
  isBusy,
  isControlPending = false,
  initialFilter = 'ALL',
  initialScrollTop = 0,
  onScrollPositionChange,
  onBack,
  onCreateProject,
  onOpenProject,
  onConfirmResumeProject,
}) => {
  const [activeFilter, setActiveFilter] = useState<ProjectLibraryFilter>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOption, setSortOption] = useState<ProjectLibrarySortOption>('updated_desc');
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [showScrollTopBtn, setShowScrollTopBtn] = useState(initialScrollTop > 220);
  const [resumeConfirmTarget, setResumeConfirmTarget] = useState<ProjectLibraryCardMeta | null>(
    null
  );

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const counts = useMemo(() => computeProjectLibraryCounts(projects), [projects]);

  const visibleCards = useMemo(
    () =>
      filterAndSortProjectLibrary(projects, {
        filter: activeFilter,
        query: searchQuery,
        sort: sortOption,
      }),
    [projects, activeFilter, searchQuery, sortOption]
  );

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (initialScrollTop > 0) {
      el.scrollTop = initialScrollTop;
      setShowScrollTopBtn(initialScrollTop > 220);
    }
  }, [initialScrollTop]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const top = el.scrollTop;
    onScrollPositionChange?.(top);
    setShowScrollTopBtn(top > 220);
  };

  const handleCategoryChange = (nextFilter: ProjectLibraryFilter) => {
    setActiveFilter(nextFilter);
    const el = scrollContainerRef.current;
    if (el && el.scrollTop > 120) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
      onScrollPositionChange?.(0);
    }
  };

  const handleOpenCard = async (card: ProjectLibraryCardMeta) => {
    const el = scrollContainerRef.current;
    if (el) {
      onScrollPositionChange?.(el.scrollTop);
    }
    await onOpenProject(card.projectId, card.openTargetSection);
  };

  const handleConfirmResume = async () => {
    const kind = resumeConfirmTarget?.pausedProcessKind;
    if (!resumeConfirmTarget || !kind) return;
    const projectId = resumeConfirmTarget.projectId;
    setResumeConfirmTarget(null);
    await onConfirmResumeProject(projectId, kind);
  };

  const hasActiveFilters = activeFilter !== 'ALL' || searchQuery.trim().length > 0;
  const emptyCopy = searchQuery.trim()
    ? {
        title: 'ကိုက်ညီသော ပရောဂျက် မတွေ့ပါ',
        description: `"${searchQuery.trim()}" နှင့် ကိုက်ညီသော ပရောဂျက် မတွေ့ရှိပါ။ ရှာဖွေမှုကို ရှင်းလင်းပြီး ပြန်ကြည့်ပါ။`,
      }
    : EMPTY_STATE_COPY[activeFilter];

  return (
    <div
      data-testid="project-library-page"
      className="w-full h-full min-h-0 flex flex-col gap-3 overflow-hidden relative"
    >
      {/* Explicit Confirmation Modal for Resuming a Paused Project */}
      {resumeConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="resume-project-modal-title"
          data-testid="project-library-resume-dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget) setResumeConfirmTarget(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/72"
        >
          <div className="bg-[#1C120D] border border-[#C9A24D]/45 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-[0_24px_70px_rgba(0,0,0,0.9)]">
            <div className="flex items-center gap-3 text-[#E6C775]">
              <PauseCircle className="w-6 h-6 shrink-0 text-[#F59E0B]" strokeWidth={1.75} />
              <h2 id="resume-project-modal-title" className="text-base font-semibold text-[#F4F4F5]">
                ခေတ္တရပ်ထားသော ပရောဂျက် ဆက်လုပ်မည်လား?
              </h2>
            </div>
            <div className="space-y-2.5 text-sm text-[#A1A1AA] leading-relaxed">
              <p>
                <strong className="text-[#F4F4F5]">{resumeConfirmTarget.title}</strong> ကို ပြီးစီးပြီးသား အဆင့်များ ပြန်မစဘဲ သိမ်းဆည်းထားသည့် နေရာမှ ဆက်လက်လုပ်ဆောင်ပါမည်။
              </p>
              <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-3 text-xs space-y-1">
                <p className="text-[#D4D4D8]">
                  လုပ်ငန်းစဉ်:{' '}
                  <span className="text-[#E6C775] font-semibold">
                    {resumeConfirmTarget.currentProcess}
                  </span>
                </p>
                <p className="text-[#A1A1AA]">
                  အဆင့်: <span className="text-[#F4F4F5]">{resumeConfirmTarget.currentStageLabel}</span>
                </p>
                {resumeConfirmTarget.checkpointId && (
                  <p className="font-mono text-[11px] text-[#C9A24D]">
                    Checkpoint: {resumeConfirmTarget.checkpointId}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2.5 pt-1">
              <button
                type="button"
                data-testid="cancel-resume-project-btn"
                onClick={() => setResumeConfirmTarget(null)}
                className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/10 rounded-xl transition-colors"
              >
                ရပ်ထားမြဲ ထားမည်
              </button>
              <button
                type="button"
                data-testid="confirm-resume-project-btn"
                onClick={() => void handleConfirmResume()}
                disabled={isControlPending || isBusy}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] rounded-xl flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>ဆက်လက်လုပ်ဆောင်မည်</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SECTIONS 1, 2 & 3: HEADER, CATEGORIES, SEARCH & SORT                 */}
      {/* ==================================================================== */}
      <div className="shrink-0 pt-1 space-y-2.5">
        {/* SECTION 1: Page Header */}
        <header
          data-testid="project-library-header"
          className="flex items-center justify-between gap-2.5 pb-3 border-b border-white/[0.08]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              data-testid="project-library-back-btn"
              aria-label="Back to previous screen"
              onClick={onBack}
              className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl bg-[#19100B] hover:bg-[#291A12] border border-white/[0.08] text-[#D4D4D8] hover:text-[#F4F4F5] flex items-center justify-center gap-1.5 shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              <span className="hidden sm:inline text-xs font-medium">နောက်သို့</span>
            </button>

            <div className="min-w-0 leading-tight">
              <h1 className="font-serif text-[17px] sm:text-xl font-semibold tracking-tight text-[#F6F1E7] truncate">
                ပရောဂျက်များ စာကြည့်တိုက်
              </h1>
              <p
                data-testid="project-library-total-count"
                className="text-[11px] font-mono tabular-nums text-[#8E8B83] truncate mt-0.5"
              >
                စုစုပေါင်း {counts.ALL} ခု
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="project-library-new-btn"
            onClick={() => void onCreateProject()}
            disabled={isBusy}
            className="min-h-[40px] px-3.5 sm:px-4 rounded-xl bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] text-xs sm:text-sm font-semibold whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-50"
          >
            <Plus className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="hidden sm:inline">ဝတ္ထုသစ် ဖန်တီးရန်</span>
            <span className="sm:hidden">အသစ်</span>
          </button>
        </header>

        {/* SECTION 2: Project Categories (All + 5 Status Categories with real counts) */}
        <div
          role="tablist"
          aria-label="Filter projects by category"
          data-testid="project-library-categories"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
        >
          {CATEGORY_TABS.map((tab) => {
            const Icon = tab.icon;
            const count = counts[tab.id];
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`library-filter-${tab.id.toLowerCase()}`}
                onClick={() => handleCategoryChange(tab.id)}
                className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                  isActive
                    ? 'bg-[#C9A24D] text-[#130C08] border-[#C9A24D] font-semibold'
                    : 'bg-[#1D130D] hover:bg-[#291A12] text-[#D4D4D8] border-white/[0.08]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-[#130C08]' : 'text-[#C9A24D]'
                  }`}
                  strokeWidth={1.75}
                />
                <span>{tab.label}</span>
                <span
                  data-testid={`library-count-${tab.id.toLowerCase()}`}
                  className={`font-mono text-[11px] tabular-nums ${
                    isActive ? 'text-[#130C08]/80 font-semibold' : 'text-[#71717A]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* SECTION 3: Search and Sorting */}
        <div
          data-testid="project-library-controls"
          className="flex items-center gap-2"
        >
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              data-testid="project-library-search-input"
              placeholder="ပရောဂျက် ရှာဖွေရန်..."
              aria-label="ပရောဂျက် ရှာဖွေရန်"
              className="w-full min-h-[38px] pl-9 pr-9 py-1.5 rounded-xl bg-[#1D130D] border border-white/[0.08] text-xs sm:text-sm text-[#F4F4F5] placeholder:text-[#71717A] focus:outline-none focus:border-[#C9A24D]/70 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="ရှာဖွေမှု ရှင်းလင်းရန်"
                data-testid="project-library-search-clear-btn"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center text-[#A1A1AA] hover:text-[#F4F4F5]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="relative shrink-0">
            <ArrowUpDown
              className="w-3.5 h-3.5 text-[#C9A24D] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none z-10"
              strokeWidth={1.75}
            />
            <StudioSelect
              aria-label="ပရောဂျက် စီစဉ်ရန်"
              data-testid="project-library-sort-select"
              selectSize="sm"
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as ProjectLibrarySortOption)}
              className="!w-[164px] sm:!w-auto !min-h-[38px] !pl-7 sm:!pl-8 !pr-7 !py-1.5 !rounded-xl !bg-[#1D130D] !border-white/[0.08] !text-xs font-medium !text-[#D4D4D8]"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </StudioSelect>
          </div>
        </div>

        {/* Result Summary Strip */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#71717A] px-0.5">
          <span className="tabular-nums truncate">
            ပရောဂျက် <strong className="font-medium text-[#D4D4D8]">{visibleCards.length}</strong> ခု ပြသထားသည်
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              data-testid="project-library-reset-filters-btn"
              onClick={() => {
                setActiveFilter('ALL');
                setSearchQuery('');
              }}
              className="text-xs font-medium text-[#C9A24D] hover:text-[#E6C775] whitespace-nowrap shrink-0"
            >
              စစ်ထုတ်မှု ပြန်ဖျက်ရန်
            </button>
          )}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* SECTIONS 4, 5 & 6: SCROLLABLE PROJECT CARDS & EMPTY STATES           */}
      {/* ==================================================================== */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="project-library-scroll-container"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-5 pr-0.5"
      >
        {visibleCards.length === 0 ? (
          <div
            data-testid="project-library-empty-state"
            className="rounded-xl bg-[#19100B] border border-dashed border-white/[0.14] px-6 py-9 text-center flex flex-col items-center justify-center gap-3 mt-1"
          >
            <span className="w-10 h-10 rounded-xl bg-[#291A12] border border-white/[0.08] flex items-center justify-center text-[#C9A24D]">
              <FolderOpen className="w-5 h-5" strokeWidth={1.75} />
            </span>
            <div className="space-y-1 max-w-sm">
              <h2 className="text-base font-semibold text-[#F4F4F5]">{emptyCopy.title}</h2>
              <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                {emptyCopy.description}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {hasActiveFilters && (
                <button
                  type="button"
                  data-testid="empty-state-show-all-btn"
                  onClick={() => {
                    setActiveFilter('ALL');
                    setSearchQuery('');
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-xs font-medium text-[#F4F4F5] transition-colors"
                >
                  ပရောဂျက်အားလုံး ပြရန်
                </button>
              )}
              <button
                type="button"
                onClick={() => void onCreateProject()}
                disabled={isBusy}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>ဝတ္ထုသစ် ဖန်တီးရန်</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {visibleCards.map((card) => {
              const isCurrentActive = card.projectId === activeProjectId;
              const thumbFailed = Boolean(failedThumbIds[card.projectId]);
              const statusColor = getStatusTextClass(card.category, card.isAwaitingApproval);
              const showUpdated = hasValidTimestamp(card.updatedAt);

              return (
                <article
                  key={card.projectId}
                  data-testid={`library-project-card-${card.projectId}`}
                  data-project-category={card.category}
                  className={`rounded-xl border p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-all duration-150 ${
                    isCurrentActive
                      ? 'bg-[#17140D] border-[#C9A24D]/70 shadow-[0_8px_24px_rgba(201,162,77,0.12)]'
                      : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45'
                  }`}
                >
                  {/* Top Info Row: Compact Square Poster + Full-width Details */}
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-14 h-14 rounded-lg overflow-hidden bg-[#130C08] border border-white/[0.08] shrink-0">
                      {!thumbFailed ? (
                        <img
                          src={card.thumbnail}
                          alt={card.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedThumbIds((prev) => ({
                              ...prev,
                              [card.projectId]: true,
                            }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#291A12] to-[#130C08] flex items-center justify-center text-[#C9A24D]/70">
                          <Film className="w-5 h-5" strokeWidth={1.75} />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <h2 className="font-serif text-[15px] font-semibold text-[#F6F1E7] leading-snug truncate min-w-0">
                          {card.title}
                        </h2>
                        {isCurrentActive && (
                          <span className="text-[11px] font-medium text-[#DFC070] shrink-0 whitespace-nowrap">
                            · လက်ရှိ
                          </span>
                        )}
                      </div>

                      {developerMode && <p
                        data-testid={`library-card-status-${card.projectId}`}
                        className="text-xs flex items-center gap-1.5 min-w-0 truncate"
                      >
                        {card.category !== 'SAVED' && (
                          <>
                            <span className={`font-medium shrink-0 ${statusColor}`}>
                              {card.statusLabel}
                            </span>
                            <span aria-hidden="true" className="text-[#52525B]">·</span>
                          </>
                        )}
                        <span className="text-[#D4D4D8] truncate">{card.currentStageLabel}</span>
                      </p>}

                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#A1A1AA] tabular-nums leading-snug">
                        {developerMode && <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          {card.currentProcessKind === 'process_02' ? (
                            <Clapperboard className="w-3 h-3 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                          ) : (
                            <Sparkles className="w-3 h-3 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                          )}
                          <span>{card.currentProcess}</span>
                        </span>}
                        <span className="whitespace-nowrap">အခန်း {card.chaptersCount}</span>
                        {developerMode && card.scenesCount > 0 && (
                          <>
                            <span aria-hidden="true" className="text-[#52525B]">·</span>
                            <span className="whitespace-nowrap">Scene {card.scenesCount}</span>
                          </>
                        )}
                        {developerMode && card.shotsCount > 0 && (
                          <>
                            <span aria-hidden="true" className="text-[#52525B]">·</span>
                            <span className="whitespace-nowrap">Shot {card.shotsCount}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Subtle Progress Hairline + Timestamp */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8E8E98]">
                      <span
                        title={showUpdated ? formatShortDate(card.updatedAt) : undefined}
                        className="truncate"
                      >
                        {showUpdated ? formatRelativeTime(card.updatedAt) : 'တိုးတက်မှု'}
                      </span>
                      <span className="text-[#C9A24D] shrink-0">{card.progressPercent}%</span>
                    </div>
                    <div className="h-[2px] w-full rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#C9A24D] transition-[width] duration-300"
                        style={{ width: `${Math.max(2, card.progressPercent)}%` }}
                      />
                    </div>
                  </div>

                  {/* Action Row (Open + Resume for Paused Projects) */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`library-open-btn-${card.projectId}`}
                      onClick={() => void handleOpenCard(card)}
                      disabled={isBusy}
                      aria-label={`${card.title} ဖွင့်ရန်`}
                      className={`flex-1 min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center justify-between gap-2 transition-colors disabled:opacity-50 ${
                        card.canResume
                          ? 'bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.12]'
                          : 'bg-[#291A12] hover:bg-[#C9A24D] text-[#E6C775] hover:text-[#130C08] border border-[#C9A24D]/35 hover:border-[#C9A24D]'
                      }`}
                    >
                      <span className="truncate">
                        {card.isCompleted
                          ? 'နောက်ဆုံးရလဒ် ကြည့်ရန်'
                          : card.isAwaitingApproval
                          ? 'စစ်ဆေးပြီး အတည်ပြုရန်'
                          : 'ဖွင့်မည်'}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>

                    {card.canResume && card.pausedProcessKind && (
                      <button
                        type="button"
                        data-testid={`library-resume-btn-${card.projectId}`}
                        onClick={() => setResumeConfirmTarget(card)}
                        disabled={isControlPending || isBusy}
                        className="min-h-[38px] px-3.5 rounded-lg bg-[#C9A24D] hover:bg-[#D6B15F] text-[#130C08] text-xs font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>ဆက်လုပ်မည်</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Back-to-Top Floating Button when scrolled down */}
      {showScrollTopBtn && (
        <button
          type="button"
          data-testid="project-library-scroll-top-btn"
          aria-label="အပေါ်သို့ ပြန်တက်ရန်"
          onClick={() => {
            scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            onScrollPositionChange?.(0);
          }}
          className="absolute right-3 bottom-3 z-20 min-w-[44px] min-h-[44px] px-3 rounded-full bg-[#1C120D]/95 hover:bg-[#291A12] border border-[#C9A24D]/55 text-[#E6C775] shadow-[0_8px_24px_rgba(0,0,0,0.75)] flex items-center justify-center gap-1 text-xs font-medium transition-colors"
        >
          <ArrowUp className="w-4 h-4" />
          <span className="hidden sm:inline">အပေါ်သို့</span>
        </button>
      )}
    </div>
  );
};
