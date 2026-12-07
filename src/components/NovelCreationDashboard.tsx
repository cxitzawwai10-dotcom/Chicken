import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { DashboardTargetSection } from '../core/dashboardMetrics';
import { deriveNovelDashboardSummary } from '../core/novelDashboardViewModel';
import type { NovelProject } from '../core/types';
import {
  StudioButton,
  StudioCard,
} from './ui/StudioPrimitives';

interface NovelCreationDashboardProps {
  project: NovelProject;
  isBusy: boolean;
  isControlPending?: boolean;
  onNavigate: (section: DashboardTargetSection) => void;
  onStartProcess01?: () => Promise<void>;
  onStartChapter1?: () => Promise<void>;
  onPauseProcess01?: () => Promise<void>;
  onResumeProcess01?: () => Promise<void>;
  onRequestCancelProcess01?: () => void;
  onOpenLiveProcess01?: () => void;
}

export const NovelCreationDashboard: React.FC<NovelCreationDashboardProps> = ({
  project,
  isBusy,
  isControlPending = false,
  onNavigate,
  onStartProcess01,
  onStartChapter1,
  onPauseProcess01,
  onResumeProcess01,
  onRequestCancelProcess01,
}) => {
  const summary = useMemo(() => deriveNovelDashboardSummary(project), [project]);
  const {
    novelTitle,
    isRunning,
    isPaused,
    canResume,
    isError,
    isComplete,
    isBlueprintReviewReady,
    blueprintApproved,
    approvedChaptersCount,
    totalChapters,
    completedChapters,
    progressPercent,
    statusLabel,
    statusToneClass,
    shortStatusMessage,
    chapterProgressText,
  } = summary;

  return (
    <div
      data-testid="novel-creation-dashboard"
      className="w-full min-w-0 space-y-3 sm:space-y-4 pb-2 sm:pb-6"
    >
      {/* Card 1 — Novel Generation Status (Exactly 3 rows = 168px inner / 170px outer) */}
      <StudioCard
        variant="surface"
        data-testid="novel-generation-status-card"
        className="w-full min-w-0 !bg-[#1D130D] h-[170px] min-h-[170px] max-h-[170px] px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col justify-between overflow-hidden"
      >
        {/* Row 1 — Novel Title & Generation Status */}
        <div className="flex items-start justify-between gap-2 sm:gap-3 border-b border-white/[0.06] pb-1.5 sm:pb-2 shrink-0">
          <div className="flex-1 min-w-0">
            <h2
              data-testid="novel-generation-title"
              title={novelTitle}
              className="font-serif text-sm sm:text-base font-medium text-[#F6F1E7] leading-tight truncate"
            >
              {novelTitle}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
            {isRunning && (
              <Loader2 className="w-3.5 h-3.5 text-[#C9A24D] animate-spin shrink-0" strokeWidth={2} />
            )}
            {isComplete && (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" strokeWidth={2} />
            )}
            {isError && (
              <AlertCircle className="w-3.5 h-3.5 text-[#FCA5A5] shrink-0" strokeWidth={2} />
            )}
            <span
              data-testid="novel-generation-status-label"
              className={`text-[11px] sm:text-xs font-semibold whitespace-nowrap ${statusToneClass}`}
            >
              {statusLabel}
            </span>
          </div>
        </div>

        {/* Row 2 — Chapter Progress & Progress Bar */}
        <div className="space-y-1.5 shrink-0">
          <div className="flex items-baseline justify-between gap-2">
            <p
              data-testid="novel-generation-chapter-progress"
              title={chapterProgressText}
              className="text-[11px] sm:text-xs font-medium text-[#EDE8DF] tabular-nums truncate min-w-0"
            >
              {chapterProgressText}
            </p>
            <span
              data-testid="novel-generation-percent"
              className="text-[11px] sm:text-xs font-mono font-semibold text-[#E6C775] tabular-nums shrink-0"
            >
              {progressPercent}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="relative w-full h-1.5 sm:h-2 rounded-full bg-[#100906] border border-white/[0.07] overflow-hidden p-[1px]"
          >
            <div
              className={`h-full rounded-full bg-gradient-to-r from-[#B89038] via-[#DFC070] to-[#F3DA94] transition-all duration-500 ease-out shadow-[0_0_12px_rgba(223,192,112,0.38)] ${
                isRunning ? 'studio-progress-shimmer studio-motion-safe' : ''
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {(isError || isBlueprintReviewReady) && shortStatusMessage && (
            <p
              data-testid="novel-generation-short-message"
              title={shortStatusMessage}
              className={`text-[10.5px] leading-tight truncate ${
                isError ? 'text-[#FCA5A5]' : 'text-[#FDE68A]'
              }`}
            >
              {shortStatusMessage}
            </p>
          )}
        </div>

        {/* Row 3 — Bottom Controls: Review button bottom-left, Flow AI Prompt button bottom-right */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {isRunning && onPauseProcess01 && (
              <StudioButton
                variant="secondary"
                size="sm"
                data-testid="p1-pause-btn"
                onClick={() => void onPauseProcess01()}
                disabled={isControlPending}
                className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                leftIcon={<Pause className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#C9A24D] shrink-0" />}
              >
                {isControlPending ? 'ရပ်တန့်နေသည်...' : 'ခေတ္တရပ်မည်'}
              </StudioButton>
            )}

            {canResume && onResumeProcess01 && (
              <StudioButton
                variant="primary"
                size="sm"
                data-testid="p1-resume-btn"
                onClick={() => void onResumeProcess01()}
                disabled={isControlPending}
                className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                leftIcon={<Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current shrink-0" />}
              >
                {isControlPending ? 'ပြန်စနေသည်...' : 'ဆက်လက်ဖန်တီးမည်'}
              </StudioButton>
            )}

            {isError && onStartProcess01 && (
              <StudioButton
                variant="primary"
                size="sm"
                data-testid="p1-retry-btn"
                onClick={() => void onStartProcess01()}
                disabled={isBusy}
                className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                leftIcon={<RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
              >
                ပြန်လည်ကြိုးစားမည်
              </StudioButton>
            )}

            {isBlueprintReviewReady && !isRunning && !isPaused && !isError && (
              <StudioButton
                variant="primary"
                size="sm"
                data-testid="p1-goto-blueprint-review-btn"
                onClick={() => onNavigate('story_blueprint')}
                className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                rightIcon={<ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
              >
                1.6 Story Blueprint စစ်ဆေးအတည်ပြုရန်
              </StudioButton>
            )}

            {isComplete && (
              <StudioButton
                variant="primary"
                size="sm"
                data-testid="p1-goto-review-btn"
                onClick={() => onNavigate('novel')}
                className="h-8 sm:h-9 px-2 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                rightIcon={<ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
              >
                ဝတ္ထုစစ်ဆေးဖတ်ရှုရန်
              </StudioButton>
            )}

            {project.production_mode !== 'direct_video' &&
              !isRunning &&
              !isPaused &&
              !isError &&
              !isComplete &&
              !isBlueprintReviewReady &&
              blueprintApproved &&
              completedChapters === 0 &&
              onStartChapter1 && (
                <StudioButton
                  variant="primary"
                  size="sm"
                  data-testid="p1-start-ch1-btn"
                  onClick={() => void onStartChapter1()}
                  disabled={isBusy}
                  className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                  leftIcon={<Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current shrink-0" />}
                >
                  အခန်း (၁) စတင်ရေးသားမည်
                </StudioButton>
              )}
          </div>

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            {(isRunning || isPaused) && onRequestCancelProcess01 && (
              <StudioButton
                variant={isPaused ? 'secondary' : 'ghost'}
                size="sm"
                data-testid="p1-cancel-btn"
                onClick={onRequestCancelProcess01}
                disabled={isControlPending}
                className="h-8 sm:h-9 px-2.5 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
              >
                ဖျက်သိမ်းမည်
              </StudioButton>
            )}

            {!isRunning && !isPaused && approvedChaptersCount > 0 && !isError && (
              <StudioButton
                variant="secondary"
                size="sm"
                data-testid="p1-goto-process02-btn"
                onClick={() => onNavigate('cinematic_dashboard')}
                className="h-8 sm:h-9 px-2 sm:px-3.5 text-[10.5px] sm:text-xs whitespace-nowrap"
                rightIcon={<ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
              >
                Flow Ai Prompt ထုတ်ရန်နှိပ်ပါ
              </StudioButton>
            )}
          </div>
        </div>
      </StudioCard>
    </div>
  );
};
