import React, { useEffect } from 'react';
import {
  AlertTriangle,
  BookCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FileText,
  Save,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { ChapterReaderItem, NovelReviewReport } from '../core/novelReviewMetrics';

interface FullScreenReaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: NovelReviewReport;
  activeChapterId: string;
  onSelectChapter: (chapterId: string) => void;
}

export const FullScreenReaderModal: React.FC<FullScreenReaderModalProps> = ({
  isOpen,
  onClose,
  report,
  activeChapterId,
  onSelectChapter,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeIdx = Math.max(
    0,
    report.chapters.findIndex((c) => c.chapterId === activeChapterId)
  );
  const activeChapter: ChapterReaderItem | undefined = report.chapters[activeIdx];
  const prevChapter = activeIdx > 0 ? report.chapters[activeIdx - 1] : null;
  const nextChapter =
    activeIdx >= 0 && activeIdx < report.chapters.length - 1
      ? report.chapters[activeIdx + 1]
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fullscreen-reader-title"
      data-testid="fullscreen-reader-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/82 flex flex-col p-2 sm:p-5"
    >
      <div className="max-w-4xl w-full mx-auto flex-1 min-h-0 bg-[#1C120D] border border-white/[0.1] rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#130C08]">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#E6C775] truncate">
              {report.projectTitle} · ဝတ္ထုအပြည့်အစုံ ဖတ်ရှုစင်
            </p>
            <h2
              id="fullscreen-reader-title"
              className="font-serif text-base sm:text-lg font-semibold text-[#F4F4F5] truncate mt-0.5"
            >
              {activeChapter
                ? `အခန်း ${activeChapter.chapterNumber} — ${activeChapter.title}`
                : 'အခန်းများ မဖန်တီးရသေးပါ'}
            </h2>
          </div>
          <button
            type="button"
            aria-label="ဖတ်ရှုစင် ပိတ်ရန်"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#E4E4E7] hover:text-[#E6C775] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Chapter Switcher Strip */}
        {report.chapters.length > 0 && (
          <div className="shrink-0 px-4 sm:px-6 py-2.5 border-b border-white/[0.07] bg-[#160E0A] flex items-center gap-2 overflow-x-auto no-scrollbar">
            {report.chapters.map((ch) => {
              const selected = activeChapter?.chapterId === ch.chapterId;
              return (
                <button
                  key={ch.chapterId}
                  type="button"
                  onClick={() => onSelectChapter(ch.chapterId)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors border ${
                    selected
                      ? 'bg-[#C9A24D] text-[#130C08] border-[#C9A24D] font-semibold'
                      : 'bg-[#291A12] text-[#D4D4D8] border-white/[0.08] hover:border-[#C9A24D]/45'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>အခန်း {ch.chapterNumber}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Complete Untruncated Prose */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-5 sm:py-7 space-y-6">
          {activeChapter ? (
            <>
              <div className="pb-4 border-b border-white/[0.08] space-y-1">
                <p className="text-xs font-mono text-[#E6C775]">
                  အခန်း {activeChapter.chapterNumber} / {report.totalChapters} ·{' '}
                  အပိုင်း {activeChapter.parts.length} ပိုင်း
                </p>
                <h3 className="font-serif text-lg sm:text-2xl font-semibold text-[#F4F4F5]">
                  {activeChapter.title}
                </h3>
              </div>

              {activeChapter.parts.length === 0 ? (
                <p className="text-sm text-[#A1A1AA] py-8 text-center">
                  ဤအခန်းအတွက် အပိုင်းများ မဖန်တီးရသေးပါ။
                </p>
              ) : (
                <div className="space-y-7 max-w-[70ch]">
                  {activeChapter.parts.map((part) => (
                    <article
                      key={part.partId}
                      className="space-y-3 pb-6 border-b border-white/[0.07] last:border-b-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs sm:text-sm font-semibold text-[#E6C775]">
                          အပိုင်း {part.partNumber}: {part.title}
                        </h4>
                        <span className="text-xs font-mono text-[#8E8E98] tabular-nums">
                          {part.charCount.toLocaleString()} စာလုံး
                        </span>
                      </div>
                      <div className="prose-burmese text-[16px] sm:text-[17px] text-[#F4F4F5] whitespace-pre-wrap leading-[1.92]">
                        {part.novelText}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-sm text-[#A1A1AA]">
              ဝတ္ထုအပြည့်အစုံ ဖတ်ရှုနိုင်ရန် ဝတ္ထုဖန်တီးမှုကို ဦးစွာလုပ်ဆောင်ပါ။
            </div>
          )}
        </div>

        {/* Footer Chapter Prev/Next */}
        {report.chapters.length > 0 && (
          <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-white/[0.08] bg-[#130C08] flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!prevChapter}
              onClick={() => prevChapter && onSelectChapter(prevChapter.chapterId)}
              className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-medium bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#F4F4F5] disabled:opacity-40 flex items-center gap-1.5 transition-colors"
            >
              <ChevronLeft className="w-4 h-4 text-[#C9A24D]" />
              <span>ရှေ့အခန်း</span>
            </button>
            <span className="text-xs font-mono text-[#D4D4D8] tabular-nums">
              အခန်း {activeChapter?.chapterNumber ?? 0} / {report.totalChapters}
            </span>
            <button
              type="button"
              disabled={!nextChapter}
              onClick={() => nextChapter && onSelectChapter(nextChapter.chapterId)}
              className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-medium bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#F4F4F5] disabled:opacity-40 flex items-center gap-1.5 transition-colors"
            >
              <span>နောက်အခန်း</span>
              <ChevronRight className="w-4 h-4 text-[#C9A24D]" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface FullAnalysisReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: NovelReviewReport;
  reviewNotes: string;
  onChangeReviewNotes: (value: string) => void;
  isBusy: boolean;
  rejectedReason: string | null;
  onSaveNotes: () => Promise<boolean | void>;
  onRejectNovel: () => Promise<boolean | void>;
  onApproveNovel: () => Promise<boolean | void>;
  onGoToScreenplay: () => void;
}

export const FullAnalysisReportModal: React.FC<FullAnalysisReportModalProps> = ({
  isOpen,
  onClose,
  report,
  reviewNotes,
  onChangeReviewNotes,
  isBusy,
  rejectedReason,
  onSaveNotes,
  onRejectNovel,
  onApproveNovel,
  onGoToScreenplay,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toneTextClass = (tone: 'emerald' | 'gold' | 'amber' | 'slate') => {
    if (tone === 'emerald') return 'text-[#4ADE80]';
    if (tone === 'gold') return 'text-[#E6C775]';
    if (tone === 'amber') return 'text-[#F59E0B]';
    return 'text-[#A1A1AA]';
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="full-analysis-report-title"
      data-testid="full-analysis-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2.5 sm:p-5"
    >
      <div className="max-w-3xl w-full max-h-[92dvh] bg-[#1C120D] border border-white/[0.1] rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#130C08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="w-4 h-4 text-[#C9A24D] shrink-0" />
            <div className="min-w-0">
              <h2
                id="full-analysis-report-title"
                className="font-serif text-base sm:text-lg font-semibold text-[#F4F4F5] truncate"
              >
                Novel Continuity &amp; Quality Report
              </h2>
              <p className="text-xs text-[#A1A1AA] truncate">
                {report.projectTitle} · {report.totalChapters} Chapters · {report.totalParts} Parts ·{' '}
                {report.totalCharCount.toLocaleString()} chars
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close analysis report modal"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#E4E4E7] hover:text-[#E6C775] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Report Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Score Summary Banner */}
          <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-[#A1A1AA]">
                ဇာတ်လမ်းစုစုပေါင်း ရမှတ်
              </p>
              <div className="flex items-baseline gap-2.5 mt-1">
                <span className="text-2xl font-semibold text-[#4ADE80] tabular-nums">
                  {report.overallScore}%
                </span>
                <span className="text-sm font-semibold text-[#E6C775]">{report.ratingLabel}</span>
              </div>
              <p className="text-xs text-[#D4D4D8] mt-1">{report.summaryLine}</p>
            </div>
            <div className="text-left sm:text-right text-xs text-[#A1A1AA] space-y-1 tabular-nums">
              <p>
                အတည်ပြုပြီး အခန်းများ:{' '}
                <strong className="text-[#F4F4F5] font-mono">
                  {report.approvedChaptersCount}/{report.totalChapters}
                </strong>
              </p>
              <p>
                မဖြေရှင်းရသေးသည့် အခက်အခဲများ:{' '}
                <strong
                  className={`font-mono ${
                    report.unresolvedIssuesCount > 0 ? 'text-[#F59E0B]' : 'text-[#4ADE80]'
                  }`}
                >
                  {report.unresolvedIssuesCount}
                </strong>
              </p>
            </div>
          </div>

          {/* Five Dimensions */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#E6C775]">
              အသေးစိတ် ခွဲခြမ်းစိတ်ဖြာချက်
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {report.dimensions.map((dim) => (
                <div
                  key={dim.key}
                  className="rounded-xl bg-[#130C08] border border-white/[0.07] p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F4F4F5]">{dim.label}</span>
                    <span className={`text-xs font-semibold tabular-nums ${toneTextClass(dim.tone)}`}>
                      {dim.rating} ({dim.score}%)
                    </span>
                  </div>
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">{dim.detail}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Issues List */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#E6C775] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>ဇာတ်လမ်းဆက်စပ်မှုနှင့် တည်းဖြတ်မှုဆိုင်ရာ တွေ့ရှိချက်များ ({report.unresolvedIssuesCount})</span>
            </h3>
            {report.criticalIssues.filter((i) => !i.resolved).length === 0 ? (
              <div className="rounded-xl bg-[#0B1410] border border-[#4ADE80]/30 px-4 py-3 text-xs text-[#86EFAC] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>ဝတ္ထုတစ်ခုလုံးတွင် မဖြေရှင်းရသေးသည့် ဆက်စပ်မှုကွဲလွဲချက် မတွေ့ရှိပါ။</span>
              </div>
            ) : (
              <div className="space-y-2">
                {report.criticalIssues
                  .filter((i) => !i.resolved)
                  .map((issue) => (
                    <div
                      key={issue.id}
                      className={`rounded-xl bg-[#130C08] border p-3.5 space-y-1 ${
                        issue.severity === 'CRITICAL'
                          ? 'border-[#EF4444]/40'
                          : 'border-[#F59E0B]/35'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            issue.severity === 'CRITICAL' ? 'text-[#FCA5A5]' : 'text-[#F59E0B]'
                          }`}
                        >
                          {issue.severity} · အခန်း {issue.chapterNumber}
                          {issue.partNumber ? ` အပိုင်း ${issue.partNumber}` : ''}
                        </span>
                        <span className="font-mono text-[#A1A1AA]">{issue.category}</span>
                      </div>
                      <p className="text-xs text-[#F4F4F5] leading-relaxed">{issue.description}</p>
                      <p className="text-xs text-[#A1A1AA]">ပြင်ဆင်ရန်: {issue.suggestedFix}</p>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* Editorial Notes from Quality Reports */}
          {report.editorialNotes.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#D4D4D8]">
                အပိုင်းအလိုက် တည်းဖြတ်မှတ်စုများ ({report.editorialNotes.length})
              </h3>
              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                {report.editorialNotes.slice(0, 12).map((note) => (
                  <div
                    key={note.id}
                    className="rounded-lg bg-[#130C08] border border-white/[0.07] px-3 py-2 text-xs text-[#D4D4D8]"
                  >
                    <span className="font-mono text-[#E6C775] mr-2">
                      ခန်း.{note.chapterNumber} ပိုင်း.{note.partNumber}:
                    </span>
                    <span>{note.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Author Review Notes & Approval Controls */}
          <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 space-y-3.5">
            {rejectedReason && (
              <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/35 px-3 py-2 text-xs text-[#FCA5A5]">
                Revision Requested: {rejectedReason}
              </div>
            )}
            <div className="space-y-1.5">
              <label
                htmlFor="novel-review-notes-modal"
                className="block text-xs font-medium text-[#D4D4D8]"
              >
                Complete Novel Review Notes (အယ်ဒီတာမှတ်ချက်)
              </label>
              <textarea
                id="novel-review-notes-modal"
                rows={3}
                value={reviewNotes}
                onChange={(e) => onChangeReviewNotes(e.target.value)}
                placeholder="ဝတ္ထုတစ်ပုဒ်လုံး၏ ဇာတ်အိမ်၊ အဆက်အစပ်နှင့် မြန်မာစာပေအရည်အသွေး စစ်ဆေးချက်မှတ်စု..."
                className="w-full rounded-lg border border-white/[0.1] focus:border-[#C9A24D] bg-[#1C120D] px-3.5 py-2.5 text-sm text-[#F4F4F5] outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onSaveNotes()}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-medium bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] text-[#F4F4F5] hover:border-[#C9A24D]/45 flex items-center gap-1.5 transition-colors"
                >
                  <Save className="w-3.5 h-3.5 text-[#C9A24D]" />
                  <span>Save Notes</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onRejectNovel()}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#EF4444]/10 border border-[#EF4444]/35 text-[#FCA5A5] hover:bg-[#EF4444]/20 flex items-center gap-1.5 transition-colors"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Request Revision</span>
                </button>
              </div>
              {report.isCompleteNovelApproved ? (
                <button
                  type="button"
                  data-testid="modal-proceed-process-02-btn"
                  onClick={() => {
                    onClose();
                    onGoToScreenplay();
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] flex items-center gap-1.5 transition-colors"
                >
                  <Clapperboard className="w-4 h-4" />
                  <span>Open Cinematic Production</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy || !report.canApprove}
                  onClick={() => void onApproveNovel()}
                  className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] disabled:opacity-45 flex items-center gap-1.5 transition-colors"
                >
                  <BookCheck className="w-4 h-4" />
                  <span>Approve Complete Novel</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
