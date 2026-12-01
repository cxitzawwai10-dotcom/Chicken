import React from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Compass,
  FileText,
  Layers,
  Lock,
  PenTool,
  Save,
} from 'lucide-react';
import {
  deriveNovelWorkspaceStages,
  formatNovelSaveStatus,
  resolveNovelWorkflowStatusText,
  type NovelStageStatus,
  type NovelWorkspaceStageId,
} from '../core/novelWorkspace';
import { deriveNovelStageGuide } from '../core/workflowGuidance';
import type { NovelProject } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { StudioWorkflowGuideBar } from './ui/StudioPrimitives';

interface NovelWorkspaceChromeProps {
  project: NovelProject;
  activeStage: NovelWorkspaceStageId;
  subtitle?: string;
  isDirty?: boolean;
  saveFeedback?: string | null;
  onBack?: () => void;
  backLabel?: string;
  onNavigate?: (section: StudioSection) => void;
  rightActions?: React.ReactNode;
  guideBar?: React.ReactNode;
  compact?: boolean;
  hideStageNav?: boolean;
}

const STAGE_ICONS: Record<NovelWorkspaceStageId, React.ComponentType<{ className?: string }>> = {
  novel_dashboard: BookOpen,
  new_story: PenTool,
  architect: Compass,
  bible: Layers,
  novel: FileText,
};

function getStatusTextColor(tone: ReturnType<typeof resolveNovelWorkflowStatusText>['tone']): string {
  if (tone === 'completed') return 'text-[#4ADE80]';
  if (tone === 'paused') return 'text-[#F59E0B]';
  if (tone === 'cancelled') return 'text-[#FCA5A5]';
  if (tone === 'active') return 'text-[#E6C775]';
  return 'text-[#A1A1AA]';
}

function getStageStatusMeta(status: NovelStageStatus): {
  cardClass: string;
  stepClass: string;
  labelClass: string;
  statusText: string;
  statusColor: string;
} {
  if (status === 'active') {
    return {
      cardClass: 'bg-[#291A12] border-[#C9A24D] text-[#F4F4F5]',
      stepClass: 'text-[#E6C775]',
      labelClass: 'text-[#F4F4F5] font-semibold',
      statusText: 'Active',
      statusColor: 'text-[#E6C775]',
    };
  }
  if (status === 'completed') {
    return {
      cardClass:
        'bg-[#19100B] border-white/[0.1] hover:border-[#C9A24D]/45 text-[#E4E4E7]',
      stepClass: 'text-[#4ADE80]',
      labelClass: 'text-[#F4F4F5] font-medium',
      statusText: 'Completed',
      statusColor: 'text-[#4ADE80]',
    };
  }
  if (status === 'locked') {
    return {
      cardClass:
        'bg-[#130C08] border-white/[0.05] hover:border-white/[0.12] text-[#71717A]',
      stepClass: 'text-[#52525B]',
      labelClass: 'text-[#71717A] font-medium',
      statusText: 'Locked',
      statusColor: 'text-[#71717A]',
    };
  }
  return {
    cardClass:
      'bg-[#130C08] border-white/[0.07] hover:border-white/[0.16] text-[#A1A1AA] hover:text-[#F4F4F5]',
    stepClass: 'text-[#71717A]',
    labelClass: 'text-[#D4D4D8] font-medium',
    statusText: 'Pending',
    statusColor: 'text-[#A1A1AA]',
  };
}

export const NovelWorkspaceChrome: React.FC<NovelWorkspaceChromeProps> = ({
  project,
  activeStage,
  subtitle,
  isDirty = false,
  saveFeedback = null,
  onBack,
  backLabel = 'Overview',
  onNavigate,
  rightActions,
  guideBar,
  compact = false,
  hideStageNav = false,
}) => {
  const workflowStatus = resolveNovelWorkflowStatusText(project);
  const saveStatus = formatNovelSaveStatus(isDirty, project.project.updated_at);
  const stages = deriveNovelWorkspaceStages(project, activeStage);
  const stageGuide = deriveNovelStageGuide(project, activeStage);

  return (
    <div
      data-testid="novel-workspace-chrome"
      className={compact ? 'space-y-2.5' : 'space-y-3'}
    >
      {/* SECTION 1: NOVEL HEADER */}
      <header className="rounded-xl bg-[#1C120D] border border-white/[0.08] px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              {onBack && (
                <button
                  type="button"
                  data-testid="novel-header-back-btn"
                  onClick={onBack}
                  className="min-h-[44px] -ml-1.5 px-2.5 rounded-lg text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-white/[0.04] inline-flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
                  <span>{backLabel}</span>
                </button>
              )}
              <span className={`font-medium ${getStatusTextColor(workflowStatus.tone)}`}>
                {workflowStatus.label}
              </span>
              <span className="text-white/20" aria-hidden="true">
                ·
              </span>
              <span
                data-testid="novel-save-status"
                className={`inline-flex items-center gap-1.5 ${
                  saveStatus.tone === 'dirty'
                    ? 'text-[#F59E0B] font-medium'
                    : saveFeedback
                    ? 'text-[#4ADE80] font-medium'
                    : 'text-[#8E8E98]'
                }`}
              >
                <Save className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                <span>{saveFeedback || saveStatus.label}</span>
              </span>
            </div>

            <h1 className="font-serif text-lg sm:text-2xl font-semibold text-[#F4F4F5] tracking-tight leading-relaxed pt-1 break-words">
              {project.project.title || 'Untitled Novel'}
            </h1>

            {subtitle && (
              <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>

          {rightActions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {rightActions}
            </div>
          )}
        </div>
      </header>

      {/* SECTION 6: INTERNAL STAGE WORKSPACE NAVIGATION */}
      {onNavigate && !hideStageNav && (
        <nav
          aria-label="Novel workspace stages"
          data-testid="novel-internal-stage-nav"
          className="rounded-xl bg-[#160E0A] border border-white/[0.07] p-1.5"
        >
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {stages.map((stage, idx) => {
              const Icon = STAGE_ICONS[stage.id];
              const meta = getStageStatusMeta(stage.status);
              const spanFullOnMobile = idx === stages.length - 1 ? 'col-span-2 sm:col-span-1' : '';
              return (
                <button
                  key={stage.id}
                  type="button"
                  data-testid={`novel-stage-nav-${stage.id}`}
                  aria-current={stage.status === 'active' ? 'step' : undefined}
                  title={stage.reason}
                  onClick={() => onNavigate(stage.id)}
                  className={`min-h-[44px] px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 ${spanFullOnMobile} ${meta.cardClass}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[11px] font-mono tabular-nums shrink-0 ${meta.stepClass}`}
                      >
                        {stage.stepNumber}
                      </span>
                      <span className={`text-xs whitespace-nowrap sm:whitespace-normal sm:truncate ${meta.labelClass}`}>
                        <span className="sm:hidden">{stage.shortLabel}</span>
                        <span className="hidden sm:inline">{stage.label}</span>
                      </span>
                    </div>
                    <p className={`text-[11px] mt-0.5 truncate ${meta.statusColor}`}>
                      {meta.statusText}
                    </p>
                  </div>

                  <span className="shrink-0">
                    {stage.status === 'completed' ? (
                      <Check className="w-3.5 h-3.5 text-[#4ADE80]" strokeWidth={2} />
                    ) : stage.status === 'locked' ? (
                      <Lock className="w-3.5 h-3.5 text-[#71717A]" strokeWidth={1.75} />
                    ) : (
                      <Icon
                        className={`w-3.5 h-3.5 ${
                          stage.status === 'active' ? 'text-[#C9A24D]' : 'text-[#71717A]'
                        }`}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {guideBar !== undefined ? (
        guideBar
      ) : onNavigate ? (
        <StudioWorkflowGuideBar
          testId={`novel-guide-bar-${activeStage}`}
          whereAmI={stageGuide.whereAmI}
          whatYouCanDo={stageGuide.whatYouCanDo}
          recommendedActionLabel={stageGuide.recommendedActionLabel}
          whatHappensNext={stageGuide.whatHappensNext}
          afterThatLabel={stageGuide.afterThatLabel}
          isLocked={stageGuide.isLocked}
          lockReason={stageGuide.lockReason}
          actionButtonLabel={
            stageGuide.recommendedTarget !== activeStage
              ? stageGuide.recommendedActionLabel
              : undefined
          }
          actionVariant={stageGuide.isLocked ? 'primary' : 'outline'}
          onAction={
            stageGuide.recommendedTarget !== activeStage
              ? () => onNavigate(stageGuide.recommendedTarget)
              : undefined
          }
          actionTestId={`novel-guide-action-${activeStage}`}
        />
      ) : null}
    </div>
  );
};
