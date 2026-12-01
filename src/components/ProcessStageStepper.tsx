import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Lock,
} from 'lucide-react';
import type { DashboardTargetSection } from '../core/dashboardMetrics';
import type { ProcessStepSummary } from '../core/twoStageProcess';

interface ProcessStageStepperProps<T extends string> {
  processCode: 'PROCESS 01' | 'PROCESS 02';
  processTitle: string;
  pipelineSummary: string;
  progressPercent: number;
  steps: ProcessStepSummary<T>[];
  activeStepId?: T;
  onNavigate?: (section: DashboardTargetSection) => void;
  testId?: string;
}

export function ProcessStageStepper<T extends string>({
  processCode,
  processTitle,
  pipelineSummary,
  progressPercent,
  steps,
  activeStepId,
  onNavigate,
  testId,
}: ProcessStageStepperProps<T>) {
  const gridColsClass =
    steps.length === 3
      ? 'grid-cols-1 sm:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <section
      data-testid={testId || `process-stepper-${processCode.toLowerCase().replace(/\s+/g, '-')}`}
      aria-label={`${processCode} stage flow`}
      className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-[#19150C] border border-[#C9A24D]/40 text-[10px] font-mono font-bold tracking-wider text-[#E6C775] whitespace-nowrap">
              {processCode}
            </span>
            <h2 className="font-serif text-sm sm:text-base font-semibold text-[#F4F4F5] truncate">
              {processTitle}
            </h2>
          </div>
          <p className="text-[11px] sm:text-xs text-[#A1A1AA] leading-relaxed">
            {pipelineSummary}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-24 sm:w-32 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#C9A24D] transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, progressPercent))}%` }}
            />
          </div>
          <span className="font-mono text-xs font-semibold text-[#E6C775] tabular-nums">
            {progressPercent}%
          </span>
        </div>
      </div>

      <div className={`grid ${gridColsClass} gap-2.5`}>
        {steps.map((step, idx) => {
          const isCompleted = step.status === 'completed';
          const isCurrent = step.status === 'current' || step.stepId === activeStepId;
          const isLocked = step.status === 'locked';
          const isRevision = step.status === 'needs_revision';
          const clickable = Boolean(onNavigate && step.targetSection && !isLocked);

          return (
            <button
              key={step.stepId}
              type="button"
              disabled={!clickable}
              data-testid={`stepper-node-${step.stepId}`}
              onClick={() => clickable && step.targetSection && onNavigate?.(step.targetSection)}
              className={`relative min-h-[48px] text-left rounded-xl p-3 border transition-colors flex items-center justify-between gap-2 min-w-0 ${
                isCurrent
                  ? 'bg-[#291A12] border-[#C9A24D]'
                  : isCompleted
                  ? 'bg-[#130C08] border-[#4ADE80]/30 hover:border-[#4ADE80]/55'
                  : isRevision
                  ? 'bg-[#17130B] border-[#F59E0B]/40'
                  : isLocked
                  ? 'bg-[#130C08] border-white/[0.05] opacity-60 cursor-not-allowed'
                  : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/40'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 text-[11px] font-mono font-bold ${
                    isCompleted
                      ? 'bg-[#0F1812] border-[#4ADE80]/40 text-[#4ADE80]'
                      : isCurrent
                      ? 'bg-[#C9A24D] border-[#C9A24D] text-[#130C08]'
                      : isRevision
                      ? 'bg-[#17130B] border-[#F59E0B]/45 text-[#FDE68A]'
                      : isLocked
                      ? 'bg-white/[0.04] border-white/[0.08] text-[#71717A]'
                      : 'bg-white/[0.04] border-white/[0.10] text-[#A1A1AA]'
                  }`}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : isLocked ? (
                    <Lock className="w-3 h-3" strokeWidth={1.75} />
                  ) : isRevision ? (
                    <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    step.stepNumber
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F4F4F5] truncate">
                    {step.label}
                  </p>
                  <p className="text-[10.5px] text-[#A1A1AA] truncate">{step.sublabel}</p>
                </div>
              </div>

              {idx < steps.length - 1 && (
                <ChevronRight
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isCurrent || isCompleted ? 'text-[#C9A24D]' : 'text-[#52525B]'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
