import React from 'react';
import { Check } from 'lucide-react';
import {
  WIZARD_STEPS,
  type WizardStepMeta,
  type WizardStepNumber,
} from '../../core/novelInputWorkflow';
import { StudioCard } from '../ui/StudioPrimitives';

interface WizardProgressHeaderProps {
  currentStep: WizardStepNumber;
  maxReachableStep: WizardStepNumber;
  stepMeta: WizardStepMeta;
  onSelectStep: (step: WizardStepNumber) => void;
}

const STEP_LIST: WizardStepNumber[] = [1, 2, 3, 4, 5];

export const WizardProgressHeader: React.FC<WizardProgressHeaderProps> = ({
  currentStep,
  maxReachableStep,
  stepMeta,
  onSelectStep,
}) => {
  const progressPercent = Math.round((currentStep / STEP_LIST.length) * 100);

  return (
    <StudioCard
      variant="surface"
      as="section"
      data-testid="novel-wizard-header"
      className="p-4 sm:p-6 space-y-4"
    >
      {/* Unified 5-Step Navigation + Linear Progress Bar */}
      <nav aria-label="Novel creation wizard steps" className="space-y-2.5">
        <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
          {STEP_LIST.map((num) => {
            const info = WIZARD_STEPS[num];
            const isActive = currentStep === num;
            const isCompleted = num < currentStep;
            const isReachable = num <= maxReachableStep || num <= currentStep;

            return (
              <li key={num} className="min-w-0">
                <button
                  type="button"
                  data-testid={`wizard-step-tab-${num}`}
                  disabled={!isReachable}
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => {
                    if (isReachable) onSelectStep(num);
                  }}
                  className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg border text-left transition-colors flex items-center justify-center sm:justify-start gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                    isActive
                      ? 'bg-[#291A12] border-[#C9A24D] text-[#F4F4F5]'
                      : isCompleted
                      ? 'bg-[#0F1812] border-[#4ADE80]/35 text-[#E4E4E7] hover:border-[#4ADE80]/60'
                      : isReachable
                      ? 'bg-[#130C08] border-white/[0.08] text-[#A1A1AA] hover:border-[#C9A24D]/45 hover:text-[#F4F4F5]'
                      : 'bg-[#130C08] border-white/[0.05] text-[#52525B] cursor-not-allowed'
                  }`}
                >
                  <span
                    className={`w-6 h-6 sm:w-5 sm:h-5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                      isActive
                        ? 'bg-[#C9A24D] text-[#130C08]'
                        : isCompleted
                        ? 'bg-[#22C55E]/20 text-[#4ADE80]'
                        : 'bg-[#291A12] text-[#8E8E98]'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3 h-3" strokeWidth={2.5} /> : num}
                  </span>
                  <span className="hidden sm:inline text-xs font-medium truncate">
                    {info.shortLabel}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div
          role="progressbar"
          aria-valuenow={currentStep}
          aria-valuemin={1}
          aria-valuemax={STEP_LIST.length}
          aria-label="Wizard completion progress"
          className="w-full h-1 rounded-full bg-white/[0.07] overflow-hidden"
        >
          <div
            className="h-full bg-[#C9A24D] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </nav>

      {/* Hierarchical Page Header & Main Instruction */}
      <div className="pt-3 border-t border-white/[0.07] space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-[#E6C775] tabular-nums">
              Step 0{currentStep} of 5
            </span>
            <span className="text-white/25 sm:hidden" aria-hidden="true">
              ·
            </span>
            <span className="text-[#E4E4E7] font-medium sm:hidden">
              {WIZARD_STEPS[currentStep].shortLabel}
            </span>
          </div>
          {stepMeta.optional && (
            <span className="text-[11px] font-mono text-[#A1A1AA]">Optional Step</span>
          )}
        </div>
        <h2 className="font-serif text-lg sm:text-xl font-semibold text-[#F4F4F5] leading-snug">
          {stepMeta.title}
        </h2>
        <p className="text-xs sm:text-sm text-[#D4D4D8] leading-relaxed max-w-3xl">
          {stepMeta.instruction}
        </p>
      </div>
    </StudioCard>
  );
};
