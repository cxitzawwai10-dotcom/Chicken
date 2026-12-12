import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { formatShotThreeBoxes } from '../core/shotPromptFormatter';
import {
  deriveProcess02State,
  isFinalOutputAvailable,
} from '../core/twoStageProcess';
import type { NovelProject, ShotRecord } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import {
  StudioButton,
  StudioCard,
} from './ui/StudioPrimitives';

interface FlowExportPanelProps {
  project: NovelProject;
  isBusy?: boolean;
  isControlPending?: boolean;
  onExportNovel?: (format: 'json' | 'txt' | 'markdown') => Promise<{
    filename: string;
    mimeType: string;
    content: string;
  }>;
  onGoToStoryInput: () => void;
  onGoToCinematicDashboard?: () => void;
  onSelectAnotherChapter?: () => void;
  onPauseProcess02?: () => Promise<void>;
  onResumeProcess02?: () => Promise<void>;
  onRetryProcess02?: (chapterId: string) => Promise<void>;
  onBack?: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onFullOutputVisibilityChange?: (isOpen: boolean) => void;
}

async function copyTextReliably(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted clipboard permissions
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function formatCleanPreviewSnippet(raw: string): string {
  return raw
    .replace(/\[DEMO\s*\/\s*MOCK DATA\]\s*/gi, '')
    .replace(/\s*\(DEMO\s*\/\s*MOCK DATA\)/gi, '')
    .replace(/\[Visual Style:[^\]]*\]\s*/gi, '')
    .replace(/\[Animation Style:[^\]]*\]\s*/gi, '')
    .replace(/\[State:[^\]]*\]\s*/gi, '')
    .replace(/(?:Rendering|Line art|Palette|Shading|Material|Depth):[^.\n]+(?:;|\.)?/gi, '')
    .replace(/\(style reference only[^)]*\)/gi, '')
    .replace(/photorealistic cinematic CGI film look[^,.]*,?/gi, '')
    .replace(/\bno text\.?/gi, '')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s.]+|[,\s]+$/g, '')
    .trim();
}

function cleanFlowPromptOutput(raw: string): string {
  return raw
    .replace(/\[DEMO\s*\/\s*MOCK DATA\]\s*/gi, '')
    .replace(/\s*\(DEMO\s*\/\s*MOCK DATA\)/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function formatReadablePromptDisplay(raw: string): string {
  return cleanFlowPromptOutput(raw)
    .replace(/\s+(\d+\.\s+(?:Motion Prompt|Dialogue|Camera|Lighting|Sound Effects|Background Music|Shot Transition|Negative Prompt))/g, '\n\n$1')
    .replace(/\s+(\|\s+)/g, '\n')
    .trim();
}

export const FlowExportPanel: React.FC<FlowExportPanelProps> = ({
  project,
  isBusy = false,
  isControlPending = false,
  onGoToCinematicDashboard,
  onSelectAnotherChapter,
  onPauseProcess02,
  onResumeProcess02,
  onRetryProcess02,
  onFullOutputVisibilityChange,
}) => {
  const [sceneFilter, setSceneFilter] = useState<string>('ALL');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showFullOutput, setShowFullOutput] = useState(false);
  const [expandedShots, setExpandedShots] = useState<Record<string, boolean>>({});
  const fullOutputRef = useRef<HTMLDivElement | null>(null);

  const p2 = deriveProcess02State(project);
  const p2Run = p2.executionState;
  const selectedChapterId =
    p2.selectedChapterId || project.scenes[0]?.source_chapter_id || '';
  const selectedChapterObj =
    p2.approvedNovelSnapshot?.chapters.find((c) => c.chapter_id === selectedChapterId) ??
    project.chapters.find((c) => c.chapter_id === selectedChapterId);
  const resolvedChapterNumber =
    p2.selectedChapterNumber ??
    selectedChapterObj?.chapter_number ??
    (selectedChapterId.match(/(\d+)/)?.[1] ? Number(selectedChapterId.match(/(\d+)/)?.[1]) : null);
  const resolvedChapterName = p2.selectedChapterTitle || selectedChapterObj?.title || '';
  const selectedChapterTitle = resolvedChapterNumber
    ? `အခန်း ${String(resolvedChapterNumber).padStart(2, '0')}${
        resolvedChapterName ? ` — ${resolvedChapterName}` : ''
      }`
    : 'အခန်း မရွေးချယ်ရသေးပါ';

  const novelTitle =
    p2.approvedNovelSnapshot?.novel_title ||
    project.project.title?.trim() ||
    project.story_input.title?.trim() ||
    'ခေါင်းစဉ်မတပ်ရသေးသော ဝတ္ထု';

  const handleCopy = async (key: string, text: string) => {
    await copyTextReliably(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  };

  const scopedScenes = React.useMemo(() => {
    if (!selectedChapterId) return project.scenes;
    return project.scenes.filter((sc) => sc.source_chapter_id === selectedChapterId);
  }, [project.scenes, selectedChapterId]);

  const scopedSceneIds = React.useMemo(
    () => new Set(scopedScenes.map((sc) => sc.scene_id)),
    [scopedScenes]
  );

  const scopedShots = React.useMemo(
    () => project.shots.filter((sh) => scopedSceneIds.has(sh.scene_id)),
    [project.shots, scopedSceneIds]
  );

  const filteredShots: ShotRecord[] =
    sceneFilter === 'ALL'
      ? scopedShots
      : scopedShots.filter((sh) => sh.scene_id === sceneFilter);

  const finalOutputUnlocked = isFinalOutputAvailable(
    project,
    selectedChapterId || undefined
  );

  const isRunning = p2Run.status === 'RUNNING';
  const isPaused = p2Run.status === 'PAUSED';
  const isError = p2Run.status === 'ERROR';
  const isFullOutputVisible = finalOutputUnlocked && showFullOutput;

  useEffect(() => {
    setShowFullOutput(false);
  }, [project.project.project_id, selectedChapterId]);

  useEffect(() => {
    if (!finalOutputUnlocked && showFullOutput) {
      setShowFullOutput(false);
    }
  }, [finalOutputUnlocked, showFullOutput]);

  useEffect(() => {
    onFullOutputVisibilityChange?.(isFullOutputVisible);
  }, [isFullOutputVisible, onFullOutputVisibilityChange]);

  useEffect(() => {
    return () => {
      onFullOutputVisibilityChange?.(false);
    };
  }, [onFullOutputVisibilityChange]);

  const handleSelectAnother = () => {
    setShowFullOutput(false);
    if (onSelectAnotherChapter) {
      onSelectAnotherChapter();
    } else if (onGoToCinematicDashboard) {
      onGoToCinematicDashboard();
    }
  };

  const handleViewFinalOutput = () => {
    setShowFullOutput(true);
    setTimeout(() => {
      fullOutputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const firstShot = scopedShots[0];
  const firstShotScene = firstShot
    ? project.scenes.find((s) => s.scene_id === firstShot.scene_id)
    : undefined;
  const firstShotBoxes = firstShot
    ? formatShotThreeBoxes(firstShot, firstShotScene)
    : null;

  return (
    <div data-testid="flow-export-workspace" className="w-full space-y-3.5 pb-2">
      {/* Compact Final Output Status Strip */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums bg-[#1D130D] border border-white/[0.08] rounded-lg px-3 py-2">
        <p data-testid="final-output-novel-title" className="font-medium text-[#E4DFD4] truncate max-w-[180px]">
          {novelTitle}
        </p>
        <span className="text-white/20" aria-hidden="true">·</span>
        <p data-testid="final-output-chapter-title" className="text-[#ECCE82] truncate max-w-[200px]">
          {selectedChapterTitle}
        </p>
        <span className="text-white/20" aria-hidden="true">·</span>
        <span
          data-testid="final-output-status-label"
          className={`font-medium ${
            finalOutputUnlocked
              ? 'text-[#4ADE80]'
              : isRunning
              ? 'text-[#ECCE82]'
              : isError
              ? 'text-[#FCA5A5]'
              : 'text-[#A4A19A]'
          }`}
        >
          {finalOutputUnlocked
            ? 'ပြီးစီးပါပြီ'
            : isRunning
            ? 'ထုတ်လုပ်နေသည်'
            : isPaused
            ? 'ခေတ္တရပ်ထား'
            : isError
            ? 'အမှားဖြစ်ပေါ်သည်'
            : 'မထုတ်လုပ်ရသေး'}
        </span>
      </div>

      {/* Active Generation State (Running / Paused / Error) */}
      {!finalOutputUnlocked && (isRunning || isPaused || isError) && (
        <StudioCard
          variant="surface"
          data-testid="final-output-generating-card"
          className="!bg-[#1D130D] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {isRunning && (
                <Loader2 className="w-4 h-4 text-[#C9A24D] animate-spin" />
              )}
              {isError && (
                <AlertTriangle className="w-4 h-4 text-[#FCA5A5]" />
              )}
              <span className="text-sm font-medium text-[#F4F4F5]">
                {isRunning
                  ? 'ရွေးချယ်ထားသော အခန်းအတွက် နောက်ဆုံးရလဒ် ထုတ်လုပ်နေသည်...'
                  : isPaused
                  ? 'နောက်ဆုံးရလဒ် ထုတ်လုပ်မှု ခေတ္တရပ်ထားပါသည်။'
                  : 'ထုတ်လုပ်မှုတွင် အမှားတစ်ခု ဖြစ်ပေါ်ခဲ့ပါသည်။'}
              </span>
            </div>
            <span className="text-sm font-mono font-semibold text-[#E6C775] tabular-nums">
              {Math.max(0, Math.min(100, p2Run.progress_percent))}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={Math.max(0, Math.min(100, p2Run.progress_percent))}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full h-2 rounded-full bg-[#130C08] border border-white/[0.08] overflow-hidden"
          >
            <div
              className={`h-full rounded-full bg-gradient-to-r from-[#C9A24D] to-[#E6C775] transition-all duration-300 ease-out ${
                isRunning ? 'studio-progress-shimmer studio-motion-safe' : ''
              }`}
              style={{
                width: `${Math.max(0, Math.min(100, p2Run.progress_percent))}%`,
              }}
            />
          </div>

          <div className="pt-2 border-t border-white/[0.06] space-y-1">
            <p className="text-[11px] font-medium text-[#C9A24D]">
              လက်ရှိ လုပ်ဆောင်နေမှု
            </p>
            <p className="text-sm text-[#F4F4F5]">
              {(p2Run.current_task || 'ရွေးချယ်ထားသော အခန်းအတွက် Scene နှင့် Shot များ ပြင်ဆင်နေသည်...')
                .replace(/^Process\s*0?2\s*[:·-]\s*/i, '')}
            </p>
            {isError && p2Run.error_message && (
              <p className="text-xs text-[#FCA5A5] pt-1">{p2Run.error_message}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {isRunning && onPauseProcess02 && (
                <StudioButton
                  variant="secondary"
                  size="md"
                  onClick={() => void onPauseProcess02()}
                  disabled={isControlPending}
                  leftIcon={<Pause className="w-3.5 h-3.5 text-[#C9A24D]" />}
                >
                  ခေတ္တရပ်မည်
                </StudioButton>
              )}
              {isPaused && onResumeProcess02 && (
                <StudioButton
                  variant="primary"
                  size="md"
                  onClick={() => void onResumeProcess02()}
                  disabled={isControlPending}
                  leftIcon={<Play className="w-3.5 h-3.5 fill-current" />}
                >
                  ဆက်လက်ထုတ်လုပ်မည်
                </StudioButton>
              )}
              {isError && selectedChapterId && onRetryProcess02 && (
                <StudioButton
                  variant="primary"
                  size="md"
                  onClick={() => void onRetryProcess02(selectedChapterId)}
                  disabled={isBusy}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                >
                  ပြန်ကြိုးစားမည်
                </StudioButton>
              )}
            </div>

            <StudioButton
              variant="secondary"
              size="md"
              data-testid="select-another-chapter-btn"
              onClick={handleSelectAnother}
              disabled={isRunning}
              leftIcon={<ArrowLeft className="w-3.5 h-3.5 text-[#C9A24D]" />}
            >
              အခြားအခန်း ရွေးချယ်ရန်
            </StudioButton>
          </div>
        </StudioCard>
      )}

      {/* Empty State when no chapter Final Output has been generated yet */}
      {!finalOutputUnlocked && !isRunning && !isPaused && !isError && (
        <StudioCard
          variant="surface"
          data-testid="final-output-locked-card"
          className="!bg-[#1D130D] p-6 text-center space-y-3.5"
        >
          <Film className="w-7 h-7 text-[#C9A24D] mx-auto" />
          <div className="space-y-1">
            <h2 className="font-serif text-lg font-semibold text-[#F4F4F5]">
              နောက်ဆုံးရလဒ် မထုတ်လုပ်ရသေးပါ
            </h2>
            <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-md mx-auto">
              စာမျက်နှာ ၀၄ တွင် အခန်းတစ်ခန်း ရွေးချယ်ပြီး နောက်ဆုံးရလဒ် ထုတ်လုပ်မည်ကို နှိပ်၍ ဤနေရာတွင် ကြည့်ရှုနိုင်ပါသည်။
            </p>
          </div>
          <StudioButton
            variant="primary"
            size="md"
            data-testid="final-output-goto-p2-btn"
            onClick={handleSelectAnother}
            leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
          >
            အခန်းရွေးချယ်ရန်
          </StudioButton>
        </StudioCard>
      )}

      {/* Completed Final Output for the Selected Chapter ONLY */}
      {finalOutputUnlocked && (
        <>
          <StudioCard
            variant="accent"
            data-testid="final-output-result-card"
            className="h-[142px] min-h-[142px] max-h-[142px] !bg-[#21150E] px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col justify-between overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-1.5 min-w-0">
              <div className="flex items-center gap-1.5 text-[12.5px] sm:text-sm font-semibold text-[#4ADE80] min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">ထုတ်လုပ်မှု ရလဒ် အဆင်သင့်ဖြစ်ပါပြီ</span>
              </div>
              <span className="text-[10.5px] sm:text-xs font-mono text-[#E6C775] tabular-nums shrink-0 whitespace-nowrap">
                {scopedScenes.length} Sc · {scopedShots.length} Sh · {scopedShots.length * 3} Prompt
              </span>
            </div>

            {firstShot && firstShotBoxes ? (
              <p
                data-testid="final-output-preview-snippet"
                className="text-xs text-[#DED9CE] line-clamp-1 leading-snug"
              >
                <span className="font-mono font-semibold text-[#ECCE82] mr-1.5">
                  {firstShot.shot_id}
                </span>
                {formatCleanPreviewSnippet(firstShotBoxes.box1FirstFrame)}
              </p>
            ) : (
              <p
                data-testid="final-output-preview-snippet"
                className="text-xs text-[#DED9CE] line-clamp-1 leading-snug"
              >
                {selectedChapterTitle}
              </p>
            )}

            <StudioButton
              variant="primary"
              size="md"
              data-testid="view-final-output-btn"
              onClick={() => {
                if (showFullOutput) {
                  setShowFullOutput(false);
                } else {
                  handleViewFinalOutput();
                }
              }}
              className="w-full min-h-[38px] h-[38px]"
              leftIcon={<Eye className="w-4 h-4" />}
            >
              {showFullOutput ? 'ရလဒ် အပြည့်အစုံ ပိတ်ရန်' : 'နောက်ဆုံးရလဒ် ကြည့်ရန်'}
            </StudioButton>
          </StudioCard>

          {/* Full Shot-by-Shot 3-Box Generated Output Viewer */}
          {showFullOutput && (
            <div
              ref={fullOutputRef}
              data-testid="final-output-full-viewer"
              className="space-y-3 pt-0.5 studio-expand-reveal studio-motion-safe"
            >
              {scopedScenes.length > 0 && (
                <div className="bg-[#1D130D] border border-white/[0.08] rounded-xl p-1 overflow-x-auto no-scrollbar">
                  <div className="flex items-center gap-1 w-max">
                    <button
                      type="button"
                      onClick={() => setSceneFilter('ALL')}
                      className={`min-h-[36px] px-3 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                        sceneFilter === 'ALL'
                          ? 'bg-[#291A12] text-[#E6C775] border-[#C9A24D]/60 font-semibold'
                          : 'bg-transparent text-[#A1A1AA] border-transparent hover:text-[#F4F4F5]'
                      }`}
                    >
                      Shot အားလုံး ({scopedShots.length})
                    </button>
                    {scopedScenes.map((sc) => {
                      const count = scopedShots.filter(
                        (sh) => sh.scene_id === sc.scene_id
                      ).length;
                      return (
                        <button
                          key={sc.scene_id}
                          type="button"
                          onClick={() => setSceneFilter(sc.scene_id)}
                          className={`min-h-[36px] px-3 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                            sceneFilter === sc.scene_id
                              ? 'bg-[#291A12] text-[#E6C775] border-[#C9A24D]/60 font-semibold'
                              : 'bg-transparent text-[#A1A1AA] border-transparent hover:text-[#F4F4F5]'
                          }`}
                        >
                          {sc.scene_id} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {filteredShots.map((shot) => {
                  const scene = project.scenes.find((s) => s.scene_id === shot.scene_id);
                  const boxes = formatShotThreeBoxes(shot, scene);
                  const box1Text = cleanFlowPromptOutput(boxes.box1FirstFrame || '');
                  const box3Text = cleanFlowPromptOutput(boxes.box3CompleteMotionAndCinematic || '');
                  const box2Text = cleanFlowPromptOutput(boxes.box2LastFrame || '');
                  // Visual storyboard flow: 1. Start Frame -> 2. Motion & Audio -> 3. End Frame
                  // Keep Prompt text inside <pre> in English for Google Flow AI compatibility
                  const storyboardBoxes = [
                    {
                      boxNum: 1,
                      key: `${shot.shot_id}-box1`,
                      boxTitle: '1 · အဖွင့်ပုံရိပ် (START FRAME)',
                      content: box1Text || '(Empty First Frame Prompt)',
                      copyLabel: 'Box 1 ကူးမည်',
                      borderClass: 'border-[#C9A24D]/30',
                      titleClass: 'text-[#E6C775]',
                    },
                    {
                      boxNum: 3,
                      key: `${shot.shot_id}-box3`,
                      boxTitle: '2 · လှုပ်ရှားမှုနှင့် အသံ (MOTION & AUDIO)',
                      content: box3Text,
                      copyLabel: 'Box 3 ကူးမည်',
                      borderClass: 'border-white/[0.08]',
                      titleClass: 'text-[#C9A24D]',
                    },
                    {
                      boxNum: 2,
                      key: `${shot.shot_id}-box2`,
                      boxTitle: '3 · အပိတ်ပုံရိပ် (END FRAME)',
                      content: box2Text || '(Empty Last Frame Prompt)',
                      copyLabel: 'Box 2 ကူးမည်',
                      borderClass: 'border-[#60A5FA]/30',
                      titleClass: 'text-[#93C5FD]',
                    },
                  ];
                  const combinedShotText = [
                    `=== ${shot.shot_id} · START FRAME ===\n${box1Text}`,
                    `=== ${shot.shot_id} · MOTION & AUDIO ===\n${box3Text}`,
                    `=== ${shot.shot_id} · END FRAME ===\n${box2Text}`,
                  ].join('\n\n');
                  const isExpanded = Boolean(expandedShots[shot.shot_id]);

                  return (
                    <article
                      key={shot.shot_id}
                      data-testid={`final-shot-card-${shot.shot_id}`}
                      data-prompt-box-count={storyboardBoxes.length}
                      className={`rounded-xl border transition-all duration-150 overflow-hidden ${
                        isExpanded
                          ? 'bg-[#261811] border-[#C9A24D]/55'
                          : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/40'
                      }`}
                    >
                      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-xs sm:text-sm font-semibold text-[#E6C775]">
                              {shot.shot_id}
                            </span>
                            {scene && (
                              <span className="text-xs text-[#D4D4D8] truncate">
                                {scene.scene_id} · {scene.interior_or_exterior}. {scene.location} ({scene.day_or_night})
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-[#8E8E98] truncate tabular-nums">
                            {shot.shot_duration} · {shot.shot_type} · {shot.camera_angle} ·{' '}
                            {shot.camera_movement} · {shot.lens}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`copy-all-shot-${shot.shot_id}`}
                            onClick={() => void handleCopy(`${shot.shot_id}-all`, combinedShotText)}
                            className="min-h-[34px] px-2.5 py-1 text-xs font-medium bg-[#241710] hover:bg-[#342218] text-[#D4D4D8] border border-white/[0.08] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            {copiedKey === `${shot.shot_id}-all` ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#4ADE80] studio-check-pop studio-motion-safe" />
                                <span className="text-[#4ADE80]">ကူးပြီးပါပြီ</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-[#C9A24D]" />
                                <span>အကုန်ကူးမည်</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            data-testid={`toggle-shot-${shot.shot_id}`}
                            onClick={() =>
                              setExpandedShots((prev) => ({
                                ...prev,
                                [shot.shot_id]: !prev[shot.shot_id],
                              }))
                            }
                            className="min-h-[34px] px-3 py-1 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <span>{isExpanded ? 'ပိတ်ရန်' : 'ဖွင့်ကြည့်ရန်'}</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="px-3.5 pb-3.5 pt-2.5 border-t border-white/[0.06] grid grid-cols-1 lg:grid-cols-3 gap-2.5 studio-expand-reveal studio-motion-safe">
                          {storyboardBoxes.map((box) => (
                            <div
                              key={box.key}
                              data-testid={`shot-box-${box.boxNum}-${shot.shot_id}`}
                              className={`bg-[#130C08] border ${box.borderClass} rounded-xl p-3 space-y-2 flex flex-col`}
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5">
                                <span
                                  className={`text-[11px] font-medium tracking-wide ${box.titleClass}`}
                                >
                                  {box.boxTitle}
                                </span>
                                <button
                                  type="button"
                                  data-testid={`copy-btn-box-${box.boxNum}-${shot.shot_id}`}
                                  onClick={() => void handleCopy(box.key, box.content)}
                                  className="min-h-[32px] px-2 py-1 text-[11px] font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.08] rounded-lg inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors"
                                >
                                  {copiedKey === box.key ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-[#4ADE80] studio-check-pop studio-motion-safe" />
                                      <span className="text-[#4ADE80]">ကူးပြီး</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-[#C9A24D]" />
                                      <span>{box.copyLabel}</span>
                                    </>
                                  )}
                                </button>
                              </div>
                              <pre className="text-xs font-mono text-[#EDE8DF] whitespace-pre-wrap break-words leading-relaxed max-h-[240px] overflow-y-auto pr-1">
                                {formatReadablePromptDisplay(box.content)}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
