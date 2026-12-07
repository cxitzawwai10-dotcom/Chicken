import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Maximize2,
  Play,
  RotateCcw,
  Save,
  Users,
  X,
} from 'lucide-react';
import { canGenerateSingleChapter } from '../core/chapterGenerationEngine';
import {
  computeNovelReviewReport,
  computeReadingProgressPercent,
} from '../core/novelReviewMetrics';
import type { CinematicIntelligenceData, NovelProject } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { FullScreenReaderModal } from './NovelReviewModals';
import {
  StudioButton,
  StudioCard,
  StudioCollapsible,
} from './ui/StudioPrimitives';

interface FullNovelReviewViewProps {
  project: NovelProject;
  isBusy: boolean;
  onSwitchToPartEditor?: () => void;
  onNavigateSection: (section: StudioSection) => void;
  onGoToScreenplay: () => void;
  onGoToProcess02?: () => void;
  onStartProcess02?: () => void;
  onSaveCinematicIntelligence?: (
    data: CinematicIntelligenceData,
    reason?: string
  ) => Promise<boolean>;
  onApproveBlueprint?: (notes?: string) => Promise<void>;
  onRejectBlueprint?: (reason?: string) => Promise<void>;
  onGenerateSingleChapter?: (
    chapterId: string,
    mode?: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    options?: { resumeFromCheckpoint?: boolean; retryChunkIndex?: number }
  ) => Promise<void>;
  onCancelSingleChapter?: (chapterId: string) => Promise<void>;
  onSingleChapterAction?: (
    chapterId: string,
    action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { summary?: string; reason?: string; edited_text?: string; issue_id?: string }
  ) => Promise<void>;
  onCompleteNovelAction: (
    action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT',
    payload?: {
      review_notes?: string;
      reason?: string;
      chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string }>;
    }
  ) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean) => void;
}

export const FullNovelReviewView: React.FC<FullNovelReviewViewProps> = ({
  project,
  isBusy,
  onNavigateSection,
  onApproveBlueprint,
  onRejectBlueprint,
  onGenerateSingleChapter,
  onCancelSingleChapter,
  onSingleChapterAction,
  onCompleteNovelAction,
  onDirtyChange,
}) => {
  const report = useMemo(() => computeNovelReviewReport(project), [project]);
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    report.chapters[0]?.chapterId || ''
  );
  const [showFullReaderModal, setShowFullReaderModal] = useState(false);
  const [mobileChapterListOpen, setMobileChapterListOpen] = useState(false);
  const [isEditingChapter, setIsEditingChapter] = useState(false);
  const [partTextDrafts, setPartTextDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setIsEditingChapter(false);
    setPartTextDrafts({});
    setMobileChapterListOpen(false);
  }, [project.project.project_id]);

  useEffect(() => {
    if (
      report.chapters.length > 0 &&
      !report.chapters.some((c) => c.chapterId === selectedChapterId)
    ) {
      setSelectedChapterId(report.chapters[0].chapterId);
    }
  }, [report.chapters, selectedChapterId]);

  useEffect(() => {
    onDirtyChange?.(isEditingChapter);
  }, [isEditingChapter, onDirtyChange]);

  const activeChapter =
    report.chapters.find((c) => c.chapterId === selectedChapterId) ??
    report.chapters[0] ??
    null;

  const activeChapterIndex = activeChapter
    ? report.chapters.findIndex((c) => c.chapterId === activeChapter.chapterId)
    : -1;

  const prevChapter =
    activeChapterIndex > 0 ? report.chapters[activeChapterIndex - 1] : null;
  const nextChapter =
    activeChapterIndex >= 0 && activeChapterIndex < report.chapters.length - 1
      ? report.chapters[activeChapterIndex + 1]
      : null;

  const readingProgressPercent = computeReadingProgressPercent(
    activeChapterIndex,
    report.totalChapters
  );

  const unresolvedCriticalIssues = useMemo(
    () => report.criticalIssues.filter((i) => !i.resolved && i.severity === 'CRITICAL'),
    [report.criticalIssues]
  );

  const beginEditActiveChapter = () => {
    if (!activeChapter) return;
    const drafts: Record<string, string> = {};
    for (const part of activeChapter.parts) {
      drafts[part.partId] = part.novelText;
    }
    setPartTextDrafts(drafts);
    setIsEditingChapter(true);
  };

  const saveEditedActiveChapter = async () => {
    if (!activeChapter) return;
    const chapter_edits = activeChapter.parts.map((part) => ({
      chapter_id: activeChapter.chapterId,
      part_id: part.partId,
      novel_text: partTextDrafts[part.partId] ?? part.novelText,
    }));
    const ok = await onCompleteNovelAction('EDIT', {
      chapter_edits,
      review_notes: project.complete_novel_review.review_notes || '',
    });
    if (ok) {
      setIsEditingChapter(false);
      setPartTextDrafts({});
    }
  };

  const novelTitle =
    project.project.title?.trim() ||
    project.story_input.title?.trim() ||
    'ခေါင်းစဉ်မတပ်ရသေးသော ဝတ္ထု';

  const completionLabel = report.isCompleteNovelApproved
    ? 'အတည်ပြုပြီး ဝတ္ထု'
    : report.totalChapters > 0
    ? 'ဝတ္ထုအပြည့်အစုံ ပြီးစီး'
    : 'မဖန်တီးရသေးပါ';

  const storyBlueprint = project.story_blueprint ?? null;
  const blueprintApproved = Boolean(
    storyBlueprint?.status === 'approved' ||
      (project.workflow.architecture_approved && project.workflow.outline_approved)
  );
  const blueprintAwaitingApproval = Boolean(
    !blueprintApproved && (storyBlueprint || project.story_bible.premise.trim())
  );
  const outlines =
    storyBlueprint?.chapter_outlines && storyBlueprint.chapter_outlines.length > 0
      ? storyBlueprint.chapter_outlines
      : project.chapter_outline;
  const nextChapterOutline = useMemo(() => {
    for (const co of outlines) {
      const ch = project.chapters.find((c) => c.chapter_id === co.chapter_id);
      const hasProse = Boolean(
        ch?.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
      );
      if (!ch || ch.approval_status !== 'approved' || !hasProse) {
        return { outline: co, chapter: ch ?? null, hasProse };
      }
    }
    return null;
  }, [outlines, project.chapters]);
  const approvedChaptersCount = project.chapters.filter(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  ).length;
  const activeProjectChapter = activeChapter
    ? project.chapters.find((c) => c.chapter_id === activeChapter.chapterId) ?? null
    : null;
  const nextGenGate = nextChapterOutline
    ? canGenerateSingleChapter(project, nextChapterOutline.outline.chapter_id, 'generate')
    : { allowed: false, reason: '' };

  return (
    <div data-testid="full-novel-review-view" className="w-full space-y-3.5 pb-8">
      {/* Compact Novel Status Strip */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums bg-[#1D130D] border border-white/[0.08] rounded-lg px-3 py-2">
        <span data-testid="review-novel-title" className="font-medium text-[#F6F1E7] truncate max-w-[220px]">
          {novelTitle}
        </span>
        <span className="text-white/20" aria-hidden="true">·</span>
        <span data-testid="review-novel-chapter-count" className="font-mono text-[#ECCE82]">
          {report.totalChapters} ခန်း
        </span>
        <span className="text-white/20" aria-hidden="true">·</span>
        <span
          data-testid="review-novel-status"
          className={`font-medium ${
            report.isCompleteNovelApproved ? 'text-[#4ADE80]' : 'text-[#ECCE82]'
          }`}
        >
          {completionLabel}
        </span>
      </div>

      {/* V5 Story Blueprint Approval & Chapter-by-Chapter Controls */}
      {!report.isCompleteNovelApproved && (blueprintAwaitingApproval || outlines.length > 0) && (
        <StudioCard
          variant="surface"
          data-testid="v5-blueprint-chapter-controls"
          className="!bg-[#1D130D] p-4 sm:p-5 space-y-3 border border-[#C9A24D]/25"
        >
          {blueprintAwaitingApproval ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#E6C775]">
                    Full Story Blueprint စစ်ဆေးအတည်ပြုရန် (Step 3)
                  </p>
                  <p className="text-xs text-[#A4A1AA]">
                    Story Bible, ဇာတ်ကောင် {project.characters.length} ဦး, နေရာ {project.world.locations.length} ခု နှင့် အခန်း {outlines.length} ခန်း စီမံချက်ကို စစ်ဆေးအတည်ပြုပြီးမှ အခန်း (၁) စတင်ရေးသားနိုင်ပါမည်။
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StudioButton
                    variant="secondary"
                    size="md"
                    data-testid="v5-open-blueprint-page-btn"
                    disabled={isBusy}
                    onClick={() => onNavigateSection('story_blueprint')}
                    rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
                  >
                    1.6 Blueprint တွင် ပြင်ဆင်ရန်
                  </StudioButton>
                  {onApproveBlueprint && (
                    <StudioButton
                      variant="primary"
                      size="md"
                      data-testid="v5-approve-blueprint-btn"
                      disabled={isBusy}
                      onClick={() => void onApproveBlueprint('User approved Full Story Blueprint')}
                      leftIcon={<Check className="w-4 h-4" />}
                    >
                      Story Blueprint အတည်ပြုမည်
                    </StudioButton>
                  )}
                  {onRejectBlueprint && (
                    <StudioButton
                      variant="secondary"
                      size="md"
                      data-testid="v5-reject-blueprint-btn"
                      disabled={isBusy}
                      onClick={() => void onRejectBlueprint('Revision requested by user')}
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    >
                      ပြန်လည်ပြင်ဆင်မည်
                    </StudioButton>
                  )}
                </div>
              </div>

              {(storyBlueprint?.main_story_info.premise ||
                storyBlueprint?.plot_architecture.main_plot ||
                project.story_bible.premise) && (
                <p className="text-xs text-[#E4DFD4] bg-[#120B08] border border-white/[0.06] rounded-lg p-3 leading-relaxed">
                  {storyBlueprint?.main_story_info.premise ||
                    storyBlueprint?.plot_architecture.main_plot ||
                    project.story_bible.premise}
                </p>
              )}

              {outlines.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {outlines.slice(0, 6).map((co) => (
                    <div
                      key={co.chapter_id}
                      className="rounded-lg bg-[#120B08] border border-white/[0.07] px-3 py-2 text-xs space-y-0.5"
                    >
                      <p className="font-semibold text-[#ECCE82]">
                        အခန်း {co.chapter_number}: {co.title}
                      </p>
                      <p className="text-[11px] text-[#A1A1AA] line-clamp-2">{co.objective}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-semibold text-[#E6C775]">
                  တစ်ခန်းချင်း ဖန်တီး/အတည်ပြုစနစ် ({approvedChaptersCount}/{outlines.length} ခန်း အတည်ပြုပြီး)
                </p>
                <p className="text-xs text-[#A4A1AA]">
                  အခန်းတစ်ခန်း အတည်ပြုပြီးတိုင်း Complete Novel Approval မစောင့်ဘဲ ထိုအခန်းအတွက် Process 02 ကို ချက်ချင်းစတင်နိုင်ပါသည်။
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {nextChapterOutline &&
                  nextChapterOutline.chapter?.chapter_lifecycle_status === 'GENERATING' &&
                  onCancelSingleChapter && (
                    <StudioButton
                      variant="danger"
                      size="md"
                      data-testid="v5-cancel-chapter-btn"
                      onClick={() => void onCancelSingleChapter(nextChapterOutline.outline.chapter_id)}
                      leftIcon={<X className="w-3.5 h-3.5" />}
                    >
                      အခန်း {nextChapterOutline.outline.chapter_number} ရပ်တန့်မည်
                    </StudioButton>
                  )}

                {nextChapterOutline &&
                  !nextChapterOutline.hasProse &&
                  (nextChapterOutline.chapter?.chapter_lifecycle_status === 'PAUSED' ||
                    nextChapterOutline.chapter?.chapter_lifecycle_status === 'CANCELLED' ||
                    nextChapterOutline.chapter?.chapter_lifecycle_status === 'FAILED') &&
                  onGenerateSingleChapter && (
                    <StudioButton
                      variant="primary"
                      size="md"
                      data-testid="v5-resume-chapter-btn"
                      disabled={isBusy}
                      onClick={() =>
                        void onGenerateSingleChapter(
                          nextChapterOutline.outline.chapter_id,
                          'generate',
                          undefined,
                          { resumeFromCheckpoint: true }
                        )
                      }
                      leftIcon={<Play className="w-3.5 h-3.5" />}
                    >
                      အခန်း {nextChapterOutline.outline.chapter_number} ဆက်လက်ရေးသားမည်
                    </StudioButton>
                  )}

                {nextChapterOutline &&
                  !nextChapterOutline.hasProse &&
                  nextChapterOutline.chapter?.chapter_lifecycle_status !== 'GENERATING' &&
                  nextChapterOutline.chapter?.chapter_lifecycle_status !== 'PAUSED' &&
                  nextChapterOutline.chapter?.chapter_lifecycle_status !== 'CANCELLED' &&
                  nextChapterOutline.chapter?.chapter_lifecycle_status !== 'FAILED' &&
                  onGenerateSingleChapter && (
                    <StudioButton
                      variant="primary"
                      size="md"
                      data-testid="v5-generate-chapter-btn"
                      disabled={isBusy || !nextGenGate.allowed}
                      onClick={() =>
                        void onGenerateSingleChapter(nextChapterOutline.outline.chapter_id, 'generate')
                      }
                      leftIcon={<Play className="w-3.5 h-3.5" />}
                    >
                      အခန်း {nextChapterOutline.outline.chapter_number} ရေးသားမည်
                    </StudioButton>
                  )}

                {activeProjectChapter &&
                  activeProjectChapter.approval_status !== 'approved' &&
                  activeProjectChapter.parts.some((p) => p.novel_text.trim().length > 0) &&
                  onSingleChapterAction && (
                    <>
                      <StudioButton
                        variant="primary"
                        size="md"
                        data-testid="v5-approve-chapter-btn"
                        disabled={isBusy}
                        onClick={() =>
                          void onSingleChapterAction(activeProjectChapter.chapter_id, 'APPROVE')
                        }
                        leftIcon={<CheckCircle2 className="w-4 h-4" />}
                      >
                        အခန်း {activeProjectChapter.chapter_number} အတည်ပြုမည်
                      </StudioButton>
                      <StudioButton
                        variant="secondary"
                        size="md"
                        data-testid="v5-reject-chapter-btn"
                        disabled={isBusy}
                        onClick={() =>
                          void onSingleChapterAction(activeProjectChapter.chapter_id, 'REJECT', {
                            reason: 'Needs chapter revision',
                          })
                        }
                      >
                        ပြင်ဆင်ရန် ငြင်းပယ်မည်
                      </StudioButton>
                    </>
                  )}

              </div>
            </div>
          )}
        </StudioCard>
      )}

      {report.chapters.length === 0 ? (
        <StudioCard variant="surface" className="!bg-[#1D130D] p-6 text-center space-y-3.5">
          <BookOpen className="w-7 h-7 text-[#C9A24D] mx-auto" />
          <div className="space-y-1">
            <h2 className="font-serif text-lg font-semibold text-[#F4F4F5]">
              {blueprintApproved
                ? 'အခန်း (၁) ရေးသားရန် အသင့်ဖြစ်နေပါပြီ'
                : blueprintAwaitingApproval
                ? 'Story Blueprint အတည်ပြုချက် စောင့်ဆိုင်းနေပါသည်'
                : 'အခန်းများ မဖန်တီးရသေးပါ'}
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-md mx-auto">
              {blueprintApproved
                ? 'အထက်ပါ "အခန်း ၁ ရေးသားမည်" ခလုတ်ကို နှိပ်၍ ပထမဆုံးအခန်းကို စတင်ဖန်တီးနိုင်ပါသည်။'
                : blueprintAwaitingApproval
                ? 'အထက်တွင် Story Blueprint ကို စစ်ဆေးအတည်ပြုပြီးမှ အခန်း (၁) ရေးသားမှု စတင်ပါမည်။'
                : 'ဝတ္ထုအပြည့်အစုံကို ဖတ်ရှုစစ်ဆေးနိုင်ရန် ဇာတ်လမ်းထည့်သွင်းပြီး Story Blueprint ဖန်တီးမှုကို ဦးစွာလုပ်ဆောင်ပါ။'}
            </p>
          </div>
          {!blueprintAwaitingApproval && !blueprintApproved && (
            <StudioButton
              variant="primary"
              size="md"
              onClick={() => onNavigateSection('new_story')}
            >
              ဇာတ်လမ်းထည့်သွင်းရန်သို့
            </StudioButton>
          )}
        </StudioCard>
      ) : (
        <>
          {/* Complete Chapter List + Editorial Chapter Reading Pane */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Complete Chapter List — Editorial Table of Contents */}
            <aside
              aria-label="အခန်းစာရင်း အပြည့်အစုံ"
              data-testid="review-chapter-list"
              className="lg:col-span-4 lg:sticky lg:top-6 rounded-xl bg-[#1D130D] border border-white/[0.08] overflow-hidden"
            >
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-white/[0.06]">
                <button
                  type="button"
                  data-testid="mobile-chapter-list-toggle"
                  aria-expanded={mobileChapterListOpen}
                  onClick={() => setMobileChapterListOpen((v) => !v)}
                  className="lg:hidden flex-1 min-h-[36px] text-left flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0">
                    <span className="block text-[10.5px] font-medium text-[#DFC070]">
                      အခန်းစာရင်း ({report.totalChapters})
                    </span>
                    {activeChapter && (
                      <span className="block text-xs text-[#E4DFD4] truncate">
                        အခန်း {String(activeChapter.chapterNumber).padStart(2, '0')} — {activeChapter.title}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#DFC070] shrink-0">
                    <span>{mobileChapterListOpen ? 'ပိတ်ရန်' : 'အခန်းများ'}</span>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        mobileChapterListOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                <h2 className="hidden lg:block text-[11px] font-medium text-[#DFC070]">
                  အခန်းစာရင်း ({report.totalChapters})
                </h2>

                <button
                  type="button"
                  data-testid="open-fullscreen-reader-btn"
                  onClick={() => setShowFullReaderModal(true)}
                  className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11.5px] font-medium text-[#ECCE82] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>မျက်နှာပြင်အပြည့်</span>
                </button>
              </div>

              <div
                className={`${
                  mobileChapterListOpen
                    ? 'block studio-expand-reveal studio-motion-safe'
                    : 'hidden lg:block'
                } max-h-[260px] lg:max-h-[540px] overflow-y-auto divide-y divide-white/[0.05]`}
              >
                {report.chapters.map((ch) => {
                  const selected = activeChapter?.chapterId === ch.chapterId;
                  const chNum = String(ch.chapterNumber).padStart(2, '0');
                  return (
                    <button
                      key={ch.chapterId}
                      type="button"
                      data-testid={`review-chapter-item-${ch.chapterId}`}
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => {
                        setSelectedChapterId(ch.chapterId);
                        setIsEditingChapter(false);
                        setMobileChapterListOpen(false);
                      }}
                      className={`w-full min-h-[42px] px-3.5 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                        selected
                          ? 'bg-[#C9A24D]/[0.12] text-[#F6E3A6] font-medium'
                          : 'text-[#B8B4AC] hover:text-[#F6F1E7] hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="flex items-baseline gap-2.5 min-w-0">
                        <span
                          className={`font-mono text-[11px] shrink-0 tabular-nums ${
                            selected ? 'text-[#DFC070]' : 'text-[#7D7A73]'
                          }`}
                        >
                          {chNum}
                        </span>
                        <span className="line-clamp-1 leading-snug">{ch.title}</span>
                      </span>
                      {selected && (
                        <ChevronRight className="w-3.5 h-3.5 text-[#DFC070] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Chapter Reading Frame — Illuminated Script Desk */}
            <section
              aria-label="အခန်း ဖတ်ရှုရန်"
              data-testid="read-full-novel-panel"
              className="lg:col-span-8 rounded-xl bg-[#1D130D] studio-desk-lamp border border-white/[0.08] p-4 sm:p-6 space-y-4"
            >
              {activeChapter && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3">
                    <div className="space-y-1 min-w-0">
                      <p className="text-[11px] font-mono text-[#DFC070] tabular-nums">
                        အခန်း {String(activeChapter.chapterNumber).padStart(2, '0')} /{' '}
                        {String(report.totalChapters).padStart(2, '0')}
                      </p>
                      <h2 className="font-serif text-lg sm:text-xl font-medium text-[#F6F1E7] leading-snug">
                        {activeChapter.title}
                      </h2>
                    </div>

                    {!report.isCompleteNovelApproved && activeChapter.parts.length > 0 && (
                      <button
                        type="button"
                        data-testid="full-novel-edit-chapter-btn"
                        onClick={() =>
                          isEditingChapter ? setIsEditingChapter(false) : beginEditActiveChapter()
                        }
                        disabled={isBusy}
                        className="min-h-[34px] px-3 rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.08] text-xs font-medium text-[#E4E4E7] inline-flex items-center gap-1.5"
                      >
                        {isEditingChapter ? (
                          <>
                            <X className="w-3.5 h-3.5 text-[#FCA5A5]" />
                            <span>မလုပ်တော့ပါ</span>
                          </>
                        ) : (
                          <>
                            <Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" />
                            <span>စာသားပြင်မည်</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <div
                    key={activeChapter.chapterId}
                    data-testid="novel-reader-scroll-pane"
                    className="space-y-5 studio-prose-enter studio-motion-safe"
                  >
                    {isEditingChapter ? (
                      <div className="space-y-4" data-testid="full-novel-inline-editor">
                        {activeChapter.parts.map((part) => (
                          <div key={part.partId} className="space-y-1.5">
                            <label className="block text-xs font-medium text-[#E6C775]">
                              အပိုင်း {part.partNumber}: {part.title}
                            </label>
                            <textarea
                              rows={6}
                              value={partTextDrafts[part.partId] ?? part.novelText}
                              onChange={(e) =>
                                setPartTextDrafts((prev) => ({
                                  ...prev,
                                  [part.partId]: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-white/[0.1] focus:border-[#C9A24D] bg-[#130C08] p-3 prose-burmese text-[15px] leading-[1.85] text-[#EDE8DF] outline-none"
                            />
                          </div>
                        ))}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <StudioButton
                            variant="primary"
                            size="md"
                            data-testid="full-novel-save-edits-btn"
                            onClick={() => void saveEditedActiveChapter()}
                            disabled={isBusy}
                            leftIcon={<Save className="w-3.5 h-3.5" />}
                          >
                            ပြင်ဆင်မှု သိမ်းမည်
                          </StudioButton>
                          <StudioButton
                            variant="secondary"
                            size="md"
                            onClick={() => setIsEditingChapter(false)}
                          >
                            မလုပ်တော့ပါ
                          </StudioButton>
                        </div>
                      </div>
                    ) : (
                      activeChapter.parts.map((part) => (
                        <article
                          key={part.partId}
                          className="space-y-2 pb-4 border-b border-white/[0.06] last:border-b-0 last:pb-0"
                        >
                          {activeChapter.parts.length > 1 && (
                            <p className="text-xs font-medium text-[#E6C775]">
                              အပိုင်း {part.partNumber}: {part.title}
                            </p>
                          )}
                          <div className="prose-burmese text-[15.5px] sm:text-[16px] leading-[1.9] text-[#EDE8DF] whitespace-pre-wrap max-w-[64ch]">
                            {part.novelText}
                          </div>
                        </article>
                      ))
                    )}
                  </div>

                  {/* Chapter Paging Controls */}
                  <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!prevChapter}
                      onClick={() => prevChapter && setSelectedChapterId(prevChapter.chapterId)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.08] text-xs font-medium text-[#F4F4F5] disabled:opacity-35 inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-4 h-4 text-[#C9A24D]" />
                      <span>ရှေ့အခန်း</span>
                    </button>

                    <span className="text-xs font-mono text-[#A1A1AA] tabular-nums">
                      {activeChapter.chapterNumber} / {report.totalChapters} ({readingProgressPercent}%)
                    </span>

                    <button
                      type="button"
                      disabled={!nextChapter}
                      onClick={() => nextChapter && setSelectedChapterId(nextChapter.chapterId)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.08] text-xs font-medium text-[#F4F4F5] disabled:opacity-35 inline-flex items-center gap-1"
                    >
                      <span>နောက်အခန်း</span>
                      <ChevronRight className="w-4 h-4 text-[#C9A24D]" />
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>

          {unresolvedCriticalIssues.length > 0 && !report.isCompleteNovelApproved && (
            <div
              role="alert"
              className="rounded-xl bg-[#171014] border border-[#EF4444]/40 p-3.5 flex items-start gap-2.5 text-xs text-[#FECACA]"
            >
              <AlertTriangle className="w-4 h-4 text-[#FCA5A5] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-[#FCA5A5]">
                  အရေးကြီး ဇာတ်လမ်းအဆက်အစပ် ကွဲလွဲချက် တွေ့ရှိရသည် — အတည်မပြုမီ သက်ဆိုင်ရာအခန်းကို ပြင်ဆင်ပါ —
                </p>
                <p>{unresolvedCriticalIssues[0]?.description}</p>
              </div>
            </div>
          )}

          {/* Optional Story & Character Quick Summary Expand Card */}
          <StudioCollapsible
            variant="surface"
            defaultOpen={false}
            testId="review-story-reference-card"
            toggleTestId="review-story-reference-toggle"
            className="!bg-[#1D130D]"
            icon={<Users className="w-4 h-4" strokeWidth={1.75} />}
            title="ဇာတ်လမ်းနှင့် ဇာတ်ကောင် အကိုးအကား"
            summaryText={`ဇာတ်ကောင် ${project.characters.length} ဦး · နေရာ ${project.world.locations.length} ခု`}
            subtitle="ဝတ္ထုအပြည့်အစုံကို အတည်မပြုမီ အချက်အလက်များ ကိုက်ညီမှု ရှိ/မရှိ စစ်ဆေးနိုင်ပါသည်။"
            bodyClassName="px-4 sm:px-5 pb-4 pt-3 border-t border-white/[0.06] space-y-3 text-xs"
          >
            {(project.story_bible.premise || project.story_input.raw_idea) && (
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-[#E6C775]">
                  ဇာတ်လမ်းအကျဉ်း (Premise)
                </p>
                <p className="text-[#D4D4D8] leading-relaxed">
                  {project.story_bible.premise || project.story_input.raw_idea}
                </p>
              </div>
            )}

            {project.characters.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#E6C775]">
                  ဇာတ်ကောင်များ ({project.characters.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {project.characters.map((char) => (
                    <div
                      key={char.character_id}
                      className="rounded-lg bg-[#130C08] border border-white/[0.07] px-3 py-2 space-y-0.5"
                    >
                      <p className="font-semibold text-[#F4F4F5]">{char.character_name}</p>
                      {char.identity.personality && (
                        <p className="text-[11px] text-[#A1A1AA] line-clamp-2">
                          {char.identity.personality}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {project.world.locations.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#E6C775]">
                  အဓိက နေရာဒေသများ ({project.world.locations.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {project.world.locations.map((loc) => (
                    <span
                      key={loc.location_id}
                      className="px-2.5 py-1 rounded-md bg-[#130C08] border border-white/[0.08] text-[11px] text-[#D4D4D8]"
                    >
                      {loc.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </StudioCollapsible>
        </>
      )}

      <FullScreenReaderModal
        isOpen={showFullReaderModal}
        onClose={() => setShowFullReaderModal(false)}
        report={report}
        activeChapterId={activeChapter?.chapterId || ''}
        onSelectChapter={setSelectedChapterId}
      />
    </div>
  );
};
