import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  Lock,
  Pause,
  Play,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { DashboardTargetSection } from '../core/dashboardMetrics';
import {
  deriveProcess02State,
  isFinalOutputAvailable,
} from '../core/twoStageProcess';
import type { NovelProject, VisualStyleConfig } from '../core/types';
import { normalizeVisualStyleConfig } from '../core/visualStyleConfig';
import { VisualStyleConfiguration } from './VisualStyleConfiguration';
import {
  StudioButton,
  StudioCard,
} from './ui/StudioPrimitives';

interface CinematicProductionDashboardProps {
  project: NovelProject;
  isBusy: boolean;
  isControlPending?: boolean;
  selectionResetKey?: number;
  onBack: () => void;
  onNavigate: (section: DashboardTargetSection) => void;
  onOpenSceneShots?: (sceneId: string) => void;
  onUpdateProject?: (patch: Partial<NovelProject>) => Promise<void>;
  onSaveVisualStyle?: (projectId: string, visualStyleConfig: VisualStyleConfig) => Promise<void>;
  onStartProcess02?: (chapterId?: string, visualStyleConfig?: VisualStyleConfig) => Promise<void>;
  onPauseProcess02?: () => Promise<void>;
  onResumeProcess02?: () => Promise<void>;
  onRequestCancelProcess02?: () => void;
  onOpenLiveProcess02?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const CinematicProductionDashboard: React.FC<
  CinematicProductionDashboardProps
> = ({
  project,
  isBusy,
  isControlPending = false,
  selectionResetKey = 0,
  onNavigate,
  onSaveVisualStyle,
  onStartProcess02,
  onPauseProcess02,
  onResumeProcess02,
  onRequestCancelProcess02,
}) => {
  const p2 = useMemo(() => deriveProcess02State(project), [project]);
  const p2Run = p2.executionState;
  const isP2Running = p2Run.status === 'RUNNING';
  const isP2Resumable = Boolean(
    (p2Run.status === 'PAUSED' || p2Run.status === 'CANCELLED' || p2Run.status === 'ERROR') &&
      p2Run.checkpoint
  );
  const [visualStyleConfig, setVisualStyleConfig] = useState<VisualStyleConfig>(() =>
    normalizeVisualStyleConfig(
      project.visualStyleConfig ?? p2.approvedNovelSnapshot?.visualStyleConfig
    )
  );

  useEffect(() => {
    setVisualStyleConfig(
      normalizeVisualStyleConfig(
        project.visualStyleConfig ?? p2.approvedNovelSnapshot?.visualStyleConfig
      )
    );
  }, [project.project.project_id, project.visualStyleConfig, p2.approvedNovelSnapshot?.visualStyleConfig]);

  const snapshotChapters = useMemo(
    () =>
      [...(p2.approvedNovelSnapshot?.chapters ?? [])].sort(
        (a, b) => a.chapter_number - b.chapter_number
      ),
    [p2.approvedNovelSnapshot]
  );

  // Start unselected so "Generate Final Output" stays disabled until user selects one chapter
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedChapterId('');
    setExpandedPreviewIds({});
  }, [project.project.project_id, selectionResetKey]);

  useEffect(() => {
    if (
      selectedChapterId &&
      !snapshotChapters.some((ch) => ch.chapter_id === selectedChapterId)
    ) {
      setSelectedChapterId('');
    }
  }, [snapshotChapters, selectedChapterId]);

  const selectedChapter =
    snapshotChapters.find((ch) => ch.chapter_id === selectedChapterId) ?? null;

  const novelTitle =
    p2.approvedNovelSnapshot?.novel_title ||
    project.project.title?.trim() ||
    project.story_input.title?.trim() ||
    'ခေါင်းစဉ်မတပ်ရသေးသော ဝတ္ထု';

  return (
    <div
      data-testid="cinematic-production-dashboard"
      className="w-full space-y-3.5 pb-8"
    >
      {p2.entryGateUnlocked && snapshotChapters.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums bg-[#1D130D] border border-white/[0.08] rounded-lg px-3 py-2 w-fit">
          <span className="font-medium text-[#F6F1E7] truncate max-w-[220px]">
            {novelTitle}
          </span>
          <span className="text-white/20" aria-hidden="true">·</span>
          <span className="font-mono text-[#ECCE82]">
            အတည်ပြုပြီး {snapshotChapters.length} ခန်း
          </span>
        </div>
      )}

      {!p2.entryGateUnlocked || snapshotChapters.length === 0 ? (
        <StudioCard
          variant="surface"
          data-testid="p2-chapter-selector-locked"
          className="!bg-[#1D130D] p-6 text-center space-y-3.5"
        >
          <Lock className="w-7 h-7 text-[#DFC070] mx-auto" />
          <div className="space-y-1">
            <h2 className="font-serif text-lg sm:text-xl font-medium text-[#F6F1E7]">
              အတည်ပြုပြီး အခန်း အနည်းဆုံး ၁ ခန်း လိုအပ်ပါသည်
            </h2>
            <p className="text-xs sm:text-sm text-[#A4A1AA] max-w-md mx-auto">
              Process 02 နောက်ဆုံးရလဒ် ထုတ်လုပ်မည့် အခန်းကို ရွေးချယ်နိုင်ရန် အဆင့် ၀၃ တွင် အခန်း ၁ ခန်းချင်းစီ (သို့မဟုတ် ဝတ္ထုတစ်ပုဒ်လုံး) ကို အတည်ပြုပေးပါ။
            </p>
          </div>
          <StudioButton
            variant="primary"
            size="md"
            data-testid="p2-goto-p1-review-btn"
            onClick={() => onNavigate('novel')}
            rightIcon={<ArrowRight className="w-4 h-4" />}
          >
            ဝတ္ထုစစ်ဆေးအတည်ပြုရန်သို့
          </StudioButton>
        </StudioCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Compact Chapter Selection List */}
          <div
            data-testid="p2-chapter-selector-section"
            role="radiogroup"
            aria-label="နောက်ဆုံးရလဒ် ထုတ်လုပ်ရန် အခန်းတစ်ခန်း ရွေးချယ်ပါ"
            className="lg:col-span-6 space-y-2.5"
          >
            {snapshotChapters.map((ch) => {
              const isSelected = selectedChapterId === ch.chapter_id;
              const alreadyGenerated = isFinalOutputAvailable(project, ch.chapter_id);
              const formattedNum = String(ch.chapter_number).padStart(2, '0');
              const isPreviewOpen = Boolean(expandedPreviewIds[ch.chapter_id]);
              const previewText =
                ch.summary?.trim() ||
                (ch.compiled_text?.trim()
                  ? `${ch.compiled_text.trim().slice(0, 200)}${
                      ch.compiled_text.trim().length > 200 ? '…' : ''
                    }`
                  : 'ဤအခန်းအတွက် အကျဉ်းချုပ် မရှိသေးပါ။');

              return (
                <div
                  key={ch.chapter_id}
                  className={`relative rounded-xl border overflow-hidden transition-all duration-150 ${
                    isSelected
                      ? 'bg-[#17140D] border-[#C9A24D]/80 shadow-[0_8px_24px_rgba(201,162,77,0.12)]'
                      : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pr-3 sm:pr-4">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-testid={`p2-select-chapter-${ch.chapter_id}`}
                      disabled={isP2Running || isBusy}
                      onClick={() => setSelectedChapterId(ch.chapter_id)}
                      className="flex-1 min-h-[56px] px-3.5 sm:px-4 py-2.5 text-left flex items-center justify-between gap-2.5 min-w-0 disabled:opacity-50"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg border font-mono text-[11px] font-semibold flex items-center justify-center shrink-0 tabular-nums transition-colors ${
                            isSelected
                              ? 'bg-[#C9A24D] border-[#DFC070] text-[#120A07]'
                              : 'bg-[#21150E] border-white/[0.10] text-[#DFC070]'
                          }`}
                        >
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                          ) : (
                            formattedNum
                          )}
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <p
                            className={`font-serif text-[15px] leading-snug truncate ${
                              isSelected
                                ? 'font-semibold text-[#F6E3A6]'
                                : 'font-medium text-[#F6F1E7]'
                            }`}
                          >
                            {ch.title || `အခန်း ${ch.chapter_number}`}
                          </p>
                          <p className="text-[11px] font-mono text-[#8E8B83] tabular-nums">
                            အခန်း {formattedNum}
                            {ch.word_count > 0 && (
                              <>
                                <span className="mx-1.5 text-white/25" aria-hidden="true">·</span>
                                <span>စကားလုံး {ch.word_count.toLocaleString()} လုံး</span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {alreadyGenerated && (
                        <span className="text-[11px] font-medium text-[#4ADE80]/95 inline-flex items-center gap-1 shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">ထုတ်လုပ်ပြီး</span>
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      aria-expanded={isPreviewOpen}
                      data-testid={`p2-preview-chapter-${ch.chapter_id}`}
                      onClick={() =>
                        setExpandedPreviewIds((prev) => ({
                          ...prev,
                          [ch.chapter_id]: !prev[ch.chapter_id],
                        }))
                      }
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#241710] hover:bg-[#322016] border border-white/[0.08] text-[11px] font-medium text-[#D4D0C8] hover:text-[#ECCE82] inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#DFC070]" />
                      <span className="hidden sm:inline">အကြိုကြည့်ရန်</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          isPreviewOpen ? 'rotate-180 text-[#DFC070]' : ''
                        }`}
                      />
                    </button>
                  </div>

                  {isPreviewOpen && (
                    <div
                      data-testid={`p2-preview-body-${ch.chapter_id}`}
                      className="px-4 pb-3 pt-2.5 border-t border-white/[0.06] bg-[#120A07]/60 space-y-1 studio-expand-reveal studio-motion-safe"
                    >
                      <p className="text-xs text-[#D4D0C8] leading-relaxed prose-burmese">
                        {previewText}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right Production Controls Column (Feature Switches + Custom Mode Styles + Generate CTA) */}
          <div className="lg:col-span-6 lg:sticky lg:top-6 space-y-3.5">
            {/* Optional Visual Style & Animation Settings for Video/Shot Generation */}
            <VisualStyleConfiguration
              embedded
              value={visualStyleConfig}
              projectId={project.project.project_id}
              isBusy={isBusy || isP2Running}
              onChange={(nextStyle) => {
                setVisualStyleConfig(nextStyle);
                if (onSaveVisualStyle) {
                  void onSaveVisualStyle(project.project.project_id, nextStyle);
                }
              }}
            />

            {/* Primary Production Console Card */}
            <StudioCard variant="accent" className="p-4 sm:p-5 space-y-3.5">
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-[#DFC070]">
                  ရွေးချယ်ထားသော အခန်း
                </p>
                {selectedChapter ? (
                  <p className="font-serif text-base font-medium text-[#F6F1E7] leading-snug">
                    အခန်း {String(selectedChapter.chapter_number).padStart(2, '0')} ·{' '}
                    {selectedChapter.title}
                  </p>
                ) : (
                  <p className="text-xs text-[#A4A19A]">
                    နောက်ဆုံးရလဒ် ထုတ်လုပ်ရန် ဘယ်ဘက်မှ အခန်းတစ်ခန်းကို ရွေးချယ်ပါ။
                  </p>
                )}
              </div>

              <StudioButton
                variant="primary"
                size="lg"
                data-testid="p2-start-btn"
                loading={isBusy || isP2Running}
                disabled={!selectedChapter || isBusy || isP2Running || !p2.entryGateUnlocked}
                onClick={() => {
                  if (selectedChapter && onStartProcess02) {
                    void onStartProcess02(
                      selectedChapter.chapter_id,
                      visualStyleConfig
                    );
                  }
                }}
                className="w-full min-h-[44px] text-sm font-semibold"
                leftIcon={<Sparkles className="w-4 h-4" strokeWidth={2} />}
              >
                နောက်ဆုံးရလဒ် ထုတ်လုပ်မည်
              </StudioButton>

              {(isP2Running || isP2Resumable) && (
                <div
                  data-testid="p2-checkpoint-controls"
                  className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center gap-2"
                >
                  {isP2Running && onPauseProcess02 && (
                    <StudioButton
                      variant="secondary"
                      size="sm"
                      data-testid="p2-pause-btn"
                      disabled={isControlPending}
                      onClick={() => void onPauseProcess02()}
                      leftIcon={<Pause className="w-3.5 h-3.5" />}
                    >
                      Pause
                    </StudioButton>
                  )}
                  {isP2Resumable && onResumeProcess02 && (
                    <StudioButton
                      variant="secondary"
                      size="sm"
                      data-testid="p2-resume-btn"
                      disabled={isBusy || isControlPending}
                      onClick={() => void onResumeProcess02()}
                      leftIcon={<Play className="w-3.5 h-3.5 text-[#4ADE80]" />}
                    >
                      Resume from Checkpoint
                    </StudioButton>
                  )}
                  {(isP2Running || p2Run.status === 'PAUSED') && onRequestCancelProcess02 && (
                    <StudioButton
                      variant="danger"
                      size="sm"
                      data-testid="p2-cancel-btn"
                      disabled={isControlPending}
                      onClick={onRequestCancelProcess02}
                      leftIcon={<XCircle className="w-3.5 h-3.5" />}
                    >
                      Cancel
                    </StudioButton>
                  )}
                </div>
              )}
            </StudioCard>
          </div>
        </div>
      )}
    </div>
  );
};
