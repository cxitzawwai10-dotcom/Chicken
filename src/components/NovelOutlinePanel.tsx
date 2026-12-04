import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FastForward,
  ListTree,
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { resolveApprovedBlueprintVersion } from '../core/blueprintHash';
import {
  buildInitialNovelOutlineDraft,
  createEmptyChapterOutlineDraft,
  createEmptyPlotThreadDraft,
  removeChapterOutlineItem,
  reorderChapterOutlineItems,
  resolveNovelOutlineGateState,
  validateNovelOutlineDraft,
  type NovelOutlineChapterDraft,
  type NovelOutlineDraft,
} from '../core/novelOutlineEngine';
import type { NovelProject } from '../core/types';
import {
  StudioButton,
  StudioCard,
  StudioInput,
  StudioNotice,
  StudioTextarea,
} from './ui/StudioPrimitives';

interface NovelOutlinePanelProps {
  project: NovelProject;
  isBusy: boolean;
  isGeneratingOutline?: boolean;
  onSaveOutlineDraft: (draft: NovelOutlineDraft) => Promise<boolean | void>;
  onAiGenerateOutline: (currentDraft: NovelOutlineDraft, continuation?: { existingChapterCount: number }) => Promise<void>;
  onApproveAndStart02: (draft: NovelOutlineDraft) => Promise<boolean | void>;
  onSkipAndAuto: (draft: NovelOutlineDraft) => Promise<void>;
  onBackToInput?: (draft: NovelOutlineDraft) => Promise<boolean | void>;
  onDirtyChange?: (dirty: boolean) => void;
}

function parseCharactersInput(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const NovelOutlinePanel: React.FC<NovelOutlinePanelProps> = ({
  project,
  isBusy,
  isGeneratingOutline = false,
  onSaveOutlineDraft,
  onAiGenerateOutline,
  onApproveAndStart02,
  onSkipAndAuto,
  onDirtyChange,
}) => {
  const [draft, setDraft] = useState<NovelOutlineDraft>(() =>
    buildInitialNovelOutlineDraft(project)
  );
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>(() => {
    const firstId = buildInitialNovelOutlineDraft(project).chapters[0]?.chapter_id;
    return firstId ? { [firstId]: true } : {};
  });
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const outlineGate = useMemo(() => resolveNovelOutlineGateState(project), [project]);
  const isLockedBeforeAiGenerate = outlineGate.isLockedBeforeAiGenerate;

  const projectSyncKey = useMemo(
    () =>
      [
        project.project.project_id,
        project.project.updated_at,
        project.story_blueprint?.current_version_number ?? 0,
        project.story_blueprint?.approved_version_id ?? '',
        project.story_blueprint?.migration_review_required ? '1' : '0',
        project.story_blueprint?.status ?? 'none',
        outlineGate.isUnlocked ? '1' : '0',
        project.chapter_outline.length,
        project.story_bible.premise.slice(0, 32),
      ].join('|'),
    [
      project.project.project_id,
      project.project.updated_at,
      project.story_blueprint?.current_version_number,
      project.story_blueprint?.approved_version_id,
      project.story_blueprint?.migration_review_required,
      project.story_blueprint?.status,
      outlineGate.isUnlocked,
      project.chapter_outline.length,
      project.story_bible.premise,
    ]
  );

  useEffect(() => {
    const nextDraft = buildInitialNovelOutlineDraft(project);
    setDraft(nextDraft);
    setValidationErrors([]);
    onDirtyChange?.(false);
    if (nextDraft.chapters.length > 0) {
      setExpandedChapters((prev) => {
        const hasOpen = nextDraft.chapters.some((c) => prev[c.chapter_id]);
        if (hasOpen) return prev;
        return { [nextDraft.chapters[0].chapter_id]: true };
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSyncKey]);

  const markDirty = (updater: (prev: NovelOutlineDraft) => NovelOutlineDraft) => {
    setValidationErrors([]);
    setSavedNotice(null);
    setDraft((prev) => updater(prev));
    onDirtyChange?.(true);
  };

  const toggleChapter = (chapterId: string) => {
    setExpandedChapters((prev) => ({
      ...prev,
      [chapterId]: !prev[chapterId],
    }));
  };

  const toggleParts = (chapterId: string) => {
    setExpandedParts((prev) => ({
      ...prev,
      [chapterId]: !prev[chapterId],
    }));
  };

  const handleAddChapter = () => {
    if (isLockedBeforeAiGenerate || draft.chapters.length >= 200) return;
    const newChapter = createEmptyChapterOutlineDraft(draft.chapters, {
      location:
        draft.chapters[draft.chapters.length - 1]?.location ||
        project.story_input.setting_and_era ||
        '',
      characters: draft.chapters[0]?.characters_involved ?? [],
    });
    markDirty((prev) => ({
      ...prev,
      chapters: [...prev.chapters, newChapter],
    }));
    setExpandedChapters((prev) => ({
      ...prev,
      [newChapter.chapter_id]: true,
    }));
  };

  const handleContinueStory = async () => {
    if (isLockedBeforeAiGenerate || isBusy || draft.chapters.length >= 200) return;
    const addCount = Math.min(5, 200 - draft.chapters.length);
    let nextChapters = [...draft.chapters];
    let firstNewChapterId = '';
    for (let index = 0; index < addCount; index += 1) {
      const nextChapter = createEmptyChapterOutlineDraft(nextChapters, {
        location:
          nextChapters[nextChapters.length - 1]?.location ||
          project.story_input.setting_and_era ||
          '',
        characters: nextChapters[0]?.characters_involved ?? [],
      });
      if (!firstNewChapterId) firstNewChapterId = nextChapter.chapter_id;
      nextChapters = [...nextChapters, nextChapter];
    }
    const extendedDraft = { ...draft, chapters: nextChapters };
    setDraft(extendedDraft);
    setValidationErrors([]);
    setSavedNotice(null);
    onDirtyChange?.(true);
    if (firstNewChapterId) {
      setExpandedChapters((prev) => ({ ...prev, [firstNewChapterId]: true }));
    }
    const firstIncompleteChapter = draft.chapters.findIndex(
      (chapter) => !chapter.title.trim() || !(chapter.objective.trim() || chapter.chapter_summary.trim())
    );
    const existingChapterCount =
      firstIncompleteChapter === -1 ? draft.chapters.length : firstIncompleteChapter;
    await onAiGenerateOutline(extendedDraft, { existingChapterCount });
  };

  const handleMoveChapter = (idx: number, direction: -1 | 1) => {
    if (isLockedBeforeAiGenerate) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= draft.chapters.length) return;
    markDirty((prev) => ({
      ...prev,
      chapters: reorderChapterOutlineItems(prev.chapters, idx, targetIdx),
    }));
  };

  const handleRemoveChapter = (chapterId: string) => {
    if (isLockedBeforeAiGenerate || draft.chapters.length <= 2) return;
    markDirty((prev) => ({
      ...prev,
      chapters: removeChapterOutlineItem(prev.chapters, chapterId),
    }));
  };

  const updateChapterField = <K extends keyof NovelOutlineChapterDraft>(
    chapterId: string,
    key: K,
    value: NovelOutlineChapterDraft[K]
  ) => {
    markDirty((prev) => ({
      ...prev,
      chapters: prev.chapters.map((ch) =>
        ch.chapter_id === chapterId ? { ...ch, [key]: value } : ch
      ),
    }));
  };

  const handleAddThread = () => {
    if (isLockedBeforeAiGenerate) return;
    const newThread = createEmptyPlotThreadDraft(draft.plot_threads);
    markDirty((prev) => ({
      ...prev,
      plot_threads: [...prev.plot_threads, newThread],
    }));
  };

  const handleRemoveThread = (threadId: string) => {
    if (isLockedBeforeAiGenerate) return;
    markDirty((prev) => ({
      ...prev,
      plot_threads: prev.plot_threads.filter((t) => t.thread_id !== threadId),
    }));
  };

  const handleSaveDraftClick = async () => {
    if (isLockedBeforeAiGenerate) return;
    if (draft.chapters.length < 2 || draft.chapters.length > 200) {
      setValidationErrors([
        'Novel Outline တွင် အခန်းအရေအတွက်ကို အနည်းဆုံး (၂) ခန်းမှ အများဆုံး (၂၀၀) ခန်းအတွင်း ထားပေးပါ။',
      ]);
      return;
    }
    setValidationErrors([]);
    const ok = await onSaveOutlineDraft(draft);
    if (ok !== false) {
      onDirtyChange?.(false);
      setSavedNotice('Novel Outline မူကြမ်းကို သိမ်းဆည်းပြီးပါပြီ။');
    }
  };

  const handleApproveClick = async () => {
    if (isLockedBeforeAiGenerate) return;
    const check = validateNovelOutlineDraft(draft);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors([]);
    const ok = await onApproveAndStart02(draft);
    if (ok !== false) {
      onDirtyChange?.(false);
    }
  };

  const handleSkipClick = async () => {
    if (draft.chapters.length < 2 || draft.chapters.length > 200) {
      setValidationErrors([
        'အလိုအလျောက်ဆက်လုပ်ရန် Outline တွင် အခန်း (၂) ခန်းမှ (၂၀၀) ခန်းအထိ ရှိရပါမည်။',
      ]);
      return;
    }
    onDirtyChange?.(false);
    await onSkipAndAuto(draft);
  };

  const approvedCanon = useMemo(
    () => resolveApprovedBlueprintVersion(project.story_blueprint),
    [project.story_blueprint]
  );
  const isApproved =
    project.workflow.outline_approved && project.story_blueprint?.status === 'approved';
  const totalPartsCount = draft.chapters.reduce((sum, ch) => sum + ch.planned_parts.length, 0);

  return (
    <div
      data-testid="novel-outline-panel"
      className="relative w-full min-w-0 space-y-4 sm:space-y-5 pb-6"
    >
      {/* Compact Outline Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-3">
        <p className="text-xs text-[#B5B0A3] tabular-nums flex flex-wrap items-center gap-2">
          <span>{draft.chapters.length} ခန်း</span>
          <span aria-hidden="true" className="text-white/25">·</span>
          <span>{totalPartsCount} ပိုင်း</span>
          <span aria-hidden="true" className="text-white/25">·</span>
          <span className={isApproved ? 'text-[#4ADE80]' : 'text-[#DFC070]'}>
            {isApproved ? 'အတည်ပြုပြီး' : 'ပြင်ဆင်စစ်ဆေးနေဆဲ'}
          </span>
          {approvedCanon && (
            <>
              <span aria-hidden="true" className="text-white/25">·</span>
              <span
                data-testid="outline-canon-status-badge"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-[#4ADE80]/30 bg-[#0E1914] text-[#86EFAC] font-mono text-[10.5px]"
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                Canon v{approvedCanon.version_number} ({approvedCanon.version_id})
              </span>
            </>
          )}
        </p>

        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <StudioButton
            variant="primary"
            size="sm"
            loading={isGeneratingOutline}
            disabled={isBusy}
            data-testid="outline-ai-generate-btn"
            onClick={() => void onAiGenerateOutline(draft)}
            leftIcon={<Sparkles className="w-3.5 h-3.5 text-[#130C08]" strokeWidth={1.9} />}
            className={`min-h-[40px] sm:min-h-[36px] ring-2 ring-[#FDE68A]/60 shadow-[0_0_20px_rgba(201,162,77,0.35)] font-semibold ${
              isLockedBeforeAiGenerate ? 'studio-lock-cta-bob studio-motion-safe' : ''
            }`}
          >
            <span>AI ဖြင့် Outline ထုတ်မည်</span>
            {isLockedBeforeAiGenerate && (
              <span
                data-testid="outline-press-first-badge"
                aria-label="အရင်နှိပ်"
                title="အရင်နှိပ်"
                className="ml-1 inline-flex items-center justify-center rounded bg-[#130C08] px-1.5 py-0.5 border border-[#EF4444]/60"
              >
                <Bell
                  className="w-3.5 h-3.5 text-[#EF4444] fill-[#EF4444]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </span>
            )}
          </StudioButton>
          <StudioButton
            variant="outline"
            size="sm"
            disabled={isBusy || isLockedBeforeAiGenerate || draft.chapters.length >= 200}
            data-testid="outline-continue-story-btn"
            onClick={() => void handleContinueStory()}
            leftIcon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.9} />}
            className="min-h-[40px] sm:min-h-[36px]"
          >
            နောက်ထပ် အခန်း (၅) ခန်း ဆက်ထုတ်မည်
          </StudioButton>
          <StudioButton
            variant="outline"
            size="sm"
            disabled={isBusy || isLockedBeforeAiGenerate || draft.chapters.length >= 200}
            data-testid="outline-add-chapter-btn"
            onClick={handleAddChapter}
            leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
            className="min-h-[40px] sm:min-h-[36px]"
          >
            အခန်းသစ်ထည့်မည်
          </StudioButton>
        </div>
      </div>

      {isLockedBeforeAiGenerate && (
        <StudioNotice
          tone="gold"
          role="status"
          testId="outline-ai-required-lock-banner"
          icon={<Lock className="w-4 h-4 shrink-0 text-[#E6C775]" />}
          className="shadow-[0_0_24px_rgba(201,162,77,0.12)]"
        >
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-[#FDE68A]">
              Step 1 — “AI ဖြင့် Outline ထုတ်မည်” ကို အရင်နှိပ်ပေးပါ
            </p>
            <p className="text-[#E5DEC9]/90 leading-relaxed">
              ဇာတ်လမ်းဦးတည်ချက်နှင့် အခန်းအစီအစဉ်များကို စစ်ဆေးပြင်ဆင်ပြီး 1.6 Blueprint သို့ ဆက်သွားနိုင်ရန် အပေါ်ရှိ “AI ဖြင့် Outline ထုတ်မည်” ခလုတ်ကို အရင်နှိပ်ရပါမည်။ အလိုအလျောက် ဆက်သွားလိုပါက အောက်ပါ “Skip &amp; Auto” ကို တိုက်ရိုက်သုံးနိုင်ပါသည်။
            </p>
          </div>
        </StudioNotice>
      )}

      <div className="relative min-w-0 rounded-xl">
        <fieldset
          disabled={isLockedBeforeAiGenerate}
          aria-disabled={isLockedBeforeAiGenerate}
          data-testid="outline-sections-fieldset"
          data-locked={isLockedBeforeAiGenerate ? 'true' : 'false'}
          className={`min-w-0 border-0 p-0 m-0 space-y-4 sm:space-y-5 transition-opacity ${
            isLockedBeforeAiGenerate ? 'opacity-45 select-none pointer-events-none' : ''
          }`}
        >
      {/* Section 1 — Overall Story Arc */}
      <StudioCard
        variant="surface"
        as="section"
        data-testid="outline-story-arc-card"
        className="!bg-[#1D130D] p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <ListTree className="w-4 h-4 text-[#DFC070] shrink-0" strokeWidth={1.75} />
            <h2 className="font-serif text-sm sm:text-base font-semibold text-[#F6F1E7] truncate">
              ဇာတ်လမ်း ဦးတည်ချက်
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <label
              htmlFor="outline-title-input"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              ဝတ္ထုခေါင်းစဉ်
            </label>
            <StudioInput
              id="outline-title-input"
              data-testid="outline-title-input"
              value={draft.title}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="ဥပမာ - မြူနှင်းကြားက အိပ်မက်"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="outline-conflict-input"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              အဓိက ပဋိပက္ခ (Central Conflict)
            </label>
            <StudioInput
              id="outline-conflict-input"
              data-testid="outline-conflict-input"
              value={draft.central_conflict}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, central_conflict: e.target.value }))
              }
              placeholder="ဇာတ်ကောင်ရင်ဆိုင်ရမည့် အဓိကအခက်အခဲ"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="outline-premise-textarea"
            className="block text-xs font-medium text-[#C7C2B6]"
          >
            ဇာတ်လမ်းအကျဉ်း (Premise)
          </label>
          <StudioTextarea
            id="outline-premise-textarea"
            data-testid="outline-premise-textarea"
            autoExpand
            rows={2}
            value={draft.premise}
            onChange={(e) =>
              markDirty((prev) => ({ ...prev, premise: e.target.value }))
            }
            placeholder="ဝတ္ထုတစ်ပုဒ်လုံး၏ အခြေခံအကြောင်းအရာကို ရေးသားပါ..."
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1 border-t border-white/[0.06]">
          <div className="space-y-1.5">
            <label
              htmlFor="outline-beginning-arc"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              01. Beginning (အစပိုင်း)
            </label>
            <StudioTextarea
              id="outline-beginning-arc"
              autoExpand
              rows={2}
              value={draft.beginning_arc}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, beginning_arc: e.target.value }))
              }
              placeholder="ဇာတ်လမ်းအဖွင့်နှင့် စတင်ဖြစ်ပွားပုံ"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="outline-development-arc"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              02. Development (အလယ်တိုးတက်မှု)
            </label>
            <StudioTextarea
              id="outline-development-arc"
              autoExpand
              rows={2}
              value={draft.development_arc}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, development_arc: e.target.value }))
              }
              placeholder="စိန်ခေါ်မှုများ တိုးမြင့်လာပုံနှင့် အလှည့်အပြောင်း"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="outline-climax-arc"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              03. Climax (အထွတ်အထိပ်)
            </label>
            <StudioTextarea
              id="outline-climax-arc"
              autoExpand
              rows={2}
              value={draft.climax_arc}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, climax_arc: e.target.value }))
              }
              placeholder="အပြင်းထန်ဆုံး ထိပ်တိုက်ရင်ဆိုင်မှု"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="outline-ending-arc"
              className="block text-xs font-medium text-[#C7C2B6]"
            >
              04. Ending (မျှော်မှန်းဇာတ်သိမ်း)
            </label>
            <StudioTextarea
              id="outline-ending-arc"
              data-testid="outline-ending-textarea"
              autoExpand
              rows={2}
              value={draft.planned_ending}
              onChange={(e) =>
                markDirty((prev) => ({ ...prev, planned_ending: e.target.value }))
              }
              placeholder="ဇာတ်လမ်း၏ နောက်ဆုံးအဖြေနှင့် ခံစားချက်"
            />
          </div>
        </div>

        {/* Plot Threads Subsection */}
        <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#EDE8DF]">
              Active Plot Threads · ဇာတ်လမ်းလမ်းကြောင်းများ ({draft.plot_threads.length})
            </p>
            <StudioButton
              variant="ghost"
              size="sm"
              data-testid="outline-add-thread-btn"
              onClick={handleAddThread}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              လမ်းကြောင်းသစ်ထည့်မည်
            </StudioButton>
          </div>

          {draft.plot_threads.length === 0 ? (
            <p className="text-xs text-[#8E93A2] py-1">
              Plot Thread မထည့်ရသေးပါ။ လိုအပ်ပါက အထက်ပါခလုတ်မှ ထည့်သွင်းနိုင်ပါသည်။
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {draft.plot_threads.map((thread, tIdx) => (
                <div
                  key={thread.thread_id}
                  data-testid={`outline-thread-row-${thread.thread_id}`}
                  className="py-2.5 first:pt-1 last:pb-0 grid grid-cols-1 md:grid-cols-12 gap-2 items-start"
                >
                  <div className="md:col-span-3">
                    <StudioInput
                      inputSize="sm"
                      aria-label={`Plot thread ${tIdx + 1} title`}
                      value={thread.title}
                      onChange={(e) =>
                        markDirty((prev) => ({
                          ...prev,
                          plot_threads: prev.plot_threads.map((t) =>
                            t.thread_id === thread.thread_id
                              ? { ...t, title: e.target.value }
                              : t
                          ),
                        }))
                      }
                      placeholder="လမ်းကြောင်းခေါင်းစဉ်"
                    />
                  </div>
                  <div className="md:col-span-5">
                    <StudioInput
                      inputSize="sm"
                      aria-label={`Plot thread ${tIdx + 1} description`}
                      value={thread.description}
                      onChange={(e) =>
                        markDirty((prev) => ({
                          ...prev,
                          plot_threads: prev.plot_threads.map((t) =>
                            t.thread_id === thread.thread_id
                              ? { ...t, description: e.target.value }
                              : t
                          ),
                        }))
                      }
                      placeholder="အကြောင်းအရာ"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <StudioInput
                      inputSize="sm"
                      aria-label={`Plot thread ${tIdx + 1} resolution`}
                      value={thread.planned_resolution}
                      onChange={(e) =>
                        markDirty((prev) => ({
                          ...prev,
                          plot_threads: prev.plot_threads.map((t) =>
                            t.thread_id === thread.thread_id
                              ? { ...t, planned_resolution: e.target.value }
                              : t
                          ),
                        }))
                      }
                      placeholder="ဖြေရှင်းမည့်အဆင့်"
                    />
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    <button
                      type="button"
                      aria-label={`Remove plot thread ${thread.title || tIdx + 1}`}
                      onClick={() => handleRemoveThread(thread.thread_id)}
                      className="min-h-[44px] sm:min-h-[34px] min-w-[44px] sm:min-w-[34px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#FCA5A5] hover:bg-[#EF4444]/10 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </StudioCard>

      {/* Section 2 — Chapter-by-Chapter Outline Cards */}
      <section className="space-y-3" aria-label="Chapter-by-Chapter Outline Cards">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="font-serif text-sm sm:text-base font-semibold text-[#F6F1E7]">
            02. အခန်းအလိုက် အသေးစိတ်အစီအစဉ် (Chapter Outlines)
          </h2>
          <span className="text-xs font-mono text-[#A1A1AA] tabular-nums">
            {draft.chapters.length} Chapters
          </span>
        </div>

        <div className="space-y-3">
          {draft.chapters.map((chapter, idx) => {
            const isExpanded = Boolean(expandedChapters[chapter.chapter_id]);
            const isPartsOpen = Boolean(expandedParts[chapter.chapter_id]);
            const chLabel = String(chapter.chapter_number).padStart(2, '0');

            return (
              <StudioCard
                key={chapter.chapter_id}
                variant="surface"
                data-testid={`outline-chapter-card-${chapter.chapter_id}`}
                className="!bg-[#1D130D] overflow-hidden"
              >
                {/* Chapter Card Header */}
                <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    data-testid={`outline-chapter-toggle-${chapter.chapter_id}`}
                    onClick={() => toggleChapter(chapter.chapter_id)}
                    className="flex-1 min-w-0 min-h-[44px] sm:min-h-[36px] flex items-center gap-2.5 text-left group"
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4 text-[#DFC070] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[#8E93A2] group-hover:text-[#F6F1E7] shrink-0" />
                    )}
                    <span className="font-mono text-xs font-semibold text-[#DFC070] tabular-nums shrink-0">
                      CH {chLabel}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#F6F1E7] truncate">
                        {chapter.title || `အခန်း (${chapter.chapter_number})`}
                      </p>
                      {!isExpanded && (
                        <p className="text-xs text-[#8E93A2] truncate">
                          {chapter.objective || chapter.chapter_summary || 'ရည်ရွယ်ချက် ဖြည့်သွင်းရန်'}
                        </p>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={`Move Chapter ${chapter.chapter_number} up`}
                      data-testid={`outline-move-up-${chapter.chapter_id}`}
                      onClick={() => handleMoveChapter(idx, -1)}
                      className="min-h-[44px] sm:min-h-[32px] min-w-[44px] sm:min-w-[32px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#F6F1E7] hover:bg-white/[0.05] disabled:opacity-30 disabled:pointer-events-none transition-colors"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.chapters.length - 1}
                      aria-label={`Move Chapter ${chapter.chapter_number} down`}
                      data-testid={`outline-move-down-${chapter.chapter_id}`}
                      onClick={() => handleMoveChapter(idx, 1)}
                      className="min-h-[44px] sm:min-h-[32px] min-w-[44px] sm:min-w-[32px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#F6F1E7] hover:bg-white/[0.05] disabled:opacity-30 disabled:pointer-events-none transition-colors"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={draft.chapters.length <= 2}
                      aria-label={`Delete Chapter ${chapter.chapter_number}`}
                      data-testid={`outline-delete-chapter-${chapter.chapter_id}`}
                      onClick={() => handleRemoveChapter(chapter.chapter_id)}
                      className="min-h-[44px] sm:min-h-[32px] min-w-[44px] sm:min-w-[32px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#FCA5A5] hover:bg-[#EF4444]/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Chapter Expanded Body */}
                {isExpanded && (
                  <div className="px-3.5 pb-4 pt-3 sm:px-4 sm:pb-4 border-t border-white/[0.07] space-y-3.5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`ch-title-${chapter.chapter_id}`}
                          className="block text-xs font-medium text-[#C7C2B6]"
                        >
                          အခန်းခေါင်းစဉ်
                        </label>
                        <StudioInput
                          id={`ch-title-${chapter.chapter_id}`}
                          data-testid={`outline-ch-title-${chapter.chapter_id}`}
                          value={chapter.title}
                          onChange={(e) =>
                            updateChapterField(chapter.chapter_id, 'title', e.target.value)
                          }
                          placeholder={`အခန်း (${chapter.chapter_number}) ခေါင်းစဉ်`}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`ch-loc-${chapter.chapter_id}`}
                          className="block text-xs font-medium text-[#C7C2B6]"
                        >
                          တည်နေရာ (Location)
                        </label>
                        <StudioInput
                          id={`ch-loc-${chapter.chapter_id}`}
                          value={chapter.location}
                          onChange={(e) =>
                            updateChapterField(chapter.chapter_id, 'location', e.target.value)
                          }
                          placeholder="ဥပမာ - ပုဂံဘုရားပုထိုးဝင်း / မြို့ဟောင်း"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={`ch-obj-${chapter.chapter_id}`}
                        className="block text-xs font-medium text-[#C7C2B6]"
                      >
                        အဓိက ရည်ရွယ်ချက်နှင့် အနှစ်ချုပ် (Objective / Summary)
                      </label>
                      <StudioTextarea
                        id={`ch-obj-${chapter.chapter_id}`}
                        data-testid={`outline-ch-objective-${chapter.chapter_id}`}
                        autoExpand
                        rows={2}
                        value={chapter.objective}
                        onChange={(e) => {
                          const val = e.target.value;
                          markDirty((prev) => ({
                            ...prev,
                            chapters: prev.chapters.map((ch) =>
                              ch.chapter_id === chapter.chapter_id
                                ? { ...ch, objective: val, chapter_summary: val }
                                : ch
                            ),
                          }));
                        }}
                        placeholder="ဤအခန်းတွင် ဖြစ်ပျက်မည့် အဓိကအဖြစ်အပျက်များ..."
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`ch-chars-${chapter.chapter_id}`}
                          className="block text-xs font-medium text-[#C7C2B6]"
                        >
                          ပါဝင်မည့် ဇာတ်ကောင်များ (ကော်မာဖြင့် ခွဲရေးပါ)
                        </label>
                        <StudioInput
                          id={`ch-chars-${chapter.chapter_id}`}
                          value={chapter.characters_involved.join(', ')}
                          onChange={(e) =>
                            updateChapterField(
                              chapter.chapter_id,
                              'characters_involved',
                              parseCharactersInput(e.target.value)
                            )
                          }
                          placeholder="မောင်မင်းသူ, မေသူဇာ"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`ch-turn-${chapter.chapter_id}`}
                          className="block text-xs font-medium text-[#C7C2B6]"
                        >
                          ပဋိပက္ခနှင့် အလှည့်အပြောင်း (Conflict / Turning Point)
                        </label>
                        <StudioInput
                          id={`ch-turn-${chapter.chapter_id}`}
                          value={chapter.key_turning_point || chapter.conflict}
                          onChange={(e) => {
                            const val = e.target.value;
                            markDirty((prev) => ({
                              ...prev,
                              chapters: prev.chapters.map((ch) =>
                                ch.chapter_id === chapter.chapter_id
                                  ? { ...ch, key_turning_point: val, conflict: val }
                                  : ch
                              ),
                            }));
                          }}
                          placeholder="ဤအခန်း၏ အဓိကအလှည့်အပြောင်း"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={`ch-hook-${chapter.chapter_id}`}
                        className="block text-xs font-medium text-[#C7C2B6]"
                      >
                        အခန်းအဆုံး ချိတ်ဆက်ချက် (Ending Hook / Transition)
                      </label>
                      <StudioInput
                        id={`ch-hook-${chapter.chapter_id}`}
                        value={chapter.ending_hook_or_transition}
                        onChange={(e) =>
                          updateChapterField(
                            chapter.chapter_id,
                            'ending_hook_or_transition',
                            e.target.value
                          )
                        }
                        placeholder="နောက်အခန်းသို့ ဆက်လက်ဆွဲဆောင်မည့် အဆုံးသတ်အခြေအနေ"
                      />
                    </div>

                    {/* Collapsible Planned Parts */}
                    <div className="pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        aria-expanded={isPartsOpen}
                        onClick={() => toggleParts(chapter.chapter_id)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-medium text-[#DFC070] hover:text-[#F6E3A6] transition-colors tabular-nums"
                      >
                        {isPartsOpen ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                        <span>
                          အပိုင်းခွဲ အသေးစိတ် (Planned Parts · {chapter.planned_parts.length})
                        </span>
                      </button>

                      {isPartsOpen && (
                        <div className="mt-2.5 space-y-2.5 pl-3 border-l border-white/[0.08]">
                          {chapter.planned_parts.map((part, pIdx) => (
                            <div
                              key={`${chapter.chapter_id}_P_${part.part_number}`}
                              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-start"
                            >
                              <div className="md:col-span-4">
                                <StudioInput
                                  inputSize="sm"
                                  aria-label={`Chapter ${chapter.chapter_number} Part ${part.part_number} title`}
                                  value={part.title}
                                  onChange={(e) => {
                                    const nextTitle = e.target.value;
                                    markDirty((prev) => ({
                                      ...prev,
                                      chapters: prev.chapters.map((ch) =>
                                        ch.chapter_id === chapter.chapter_id
                                          ? {
                                              ...ch,
                                              planned_parts: ch.planned_parts.map((pp, i) =>
                                                i === pIdx ? { ...pp, title: nextTitle } : pp
                                              ),
                                            }
                                          : ch
                                      ),
                                    }));
                                  }}
                                  placeholder={`အပိုင်း ${part.part_number} ခေါင်းစဉ်`}
                                />
                              </div>
                              <div className="md:col-span-8">
                                <StudioInput
                                  inputSize="sm"
                                  aria-label={`Chapter ${chapter.chapter_number} Part ${part.part_number} objective`}
                                  value={part.narrative_objective}
                                  onChange={(e) => {
                                    const nextObj = e.target.value;
                                    markDirty((prev) => ({
                                      ...prev,
                                      chapters: prev.chapters.map((ch) =>
                                        ch.chapter_id === chapter.chapter_id
                                          ? {
                                              ...ch,
                                              planned_parts: ch.planned_parts.map((pp, i) =>
                                                i === pIdx
                                                  ? { ...pp, narrative_objective: nextObj }
                                                  : pp
                                              ),
                                            }
                                          : ch
                                      ),
                                    }));
                                  }}
                                  placeholder={`အပိုင်း ${part.part_number} ဇာတ်လမ်းရည်ရွယ်ချက်`}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </StudioCard>
            );
          })}
        </div>
      </section>
        </fieldset>
      </div>

      {validationErrors.length > 0 && (
        <StudioNotice
          tone="error"
          role="alert"
          testId="outline-validation-error"
          icon={<AlertCircle className="w-4 h-4 shrink-0" />}
        >
          <ul className="list-disc pl-4 space-y-0.5 text-xs">
            {validationErrors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </StudioNotice>
      )}

      {savedNotice && validationErrors.length === 0 && (
        <StudioNotice
          tone="success"
          testId="outline-saved-notice"
          icon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
        >
          {savedNotice}
        </StudioNotice>
      )}

      {/* Bottom Transition Action Bar */}
      <footer
        data-testid="outline-footer-actions"
        className="pt-3 border-t border-white/[0.08] grid grid-cols-[minmax(0,1.12fr)_minmax(0,0.9fr)_minmax(0,1.08fr)] sm:flex sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2.5"
      >
        <StudioButton
          variant="outline"
          size="md"
          disabled={isBusy || isLockedBeforeAiGenerate}
          data-testid="outline-save-draft-btn"
          onClick={() => void handleSaveDraftClick()}
          leftIcon={<Save className="w-3.5 h-3.5 shrink-0" />}
          className="min-w-0 min-h-[42px] sm:min-h-[40px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs"
        >
          <span className="truncate">မူကြမ်းသိမ်းမည်</span>
        </StudioButton>

        <StudioButton
          variant="secondary"
          size="md"
          disabled={isBusy}
          data-testid="outline-skip-auto-btn"
          onClick={() => void handleSkipClick()}
          leftIcon={<FastForward className="w-3.5 h-3.5 text-[#DFC070] shrink-0" />}
          className="min-w-0 min-h-[42px] sm:min-h-[40px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs"
        >
          <span className="truncate">Skip &amp; Auto</span>
        </StudioButton>

        <StudioButton
          variant="primary"
          size="md"
          loading={isBusy && !isGeneratingOutline}
          disabled={isBusy || isLockedBeforeAiGenerate}
          data-testid="outline-approve-start-btn"
          onClick={() => void handleApproveClick()}
          rightIcon={<ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />}
          className={`min-w-0 min-h-[42px] sm:min-h-[42px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs font-semibold sm:ml-auto ${
            !isLockedBeforeAiGenerate
              ? 'ring-2 ring-[#FDE68A]/60 shadow-[0_0_20px_rgba(201,162,77,0.35)]'
              : ''
          }`}
        >
          <span className="sm:hidden truncate">Save &amp; 1.6</span>
          <span className="hidden sm:inline">Save &amp; 1.6 Blueprint သို့ ဆက်သွားမည်</span>
        </StudioButton>
      </footer>
    </div>
  );
};
