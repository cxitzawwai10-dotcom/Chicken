import React from 'react';
import { Check, FileText, MessageCircle, Wand2 } from 'lucide-react';
import { NOVEL_INPUT_MODES } from '../../core/novelInputWorkflow';
import type { StoryCreationMode } from '../../core/types';

interface WizardMethodStepProps {
  selectedMode: StoryCreationMode;
  onSelectMode: (mode: StoryCreationMode) => void;
}

const MODE_ORDER: StoryCreationMode[] = [
  'generate_ideas',
  'manual_story',
  'chatgpt_assistant',
];

const MODE_VISUAL_ICONS: Record<StoryCreationMode, React.ReactNode> = {
  generate_ideas: <Wand2 className="w-5 h-5" strokeWidth={1.75} />,
  manual_story: <FileText className="w-5 h-5" strokeWidth={1.75} />,
  chatgpt_assistant: <MessageCircle className="w-5 h-5" strokeWidth={1.75} />,
};

export const WizardMethodStep: React.FC<WizardMethodStepProps> = ({
  selectedMode,
  onSelectMode,
}) => {
  return (
    <div data-testid="wizard-step-1-methods" className="space-y-4">
      <div
        role="radiogroup"
        aria-label="Story creation methods"
        className="grid grid-cols-1 lg:grid-cols-3 gap-4"
      >
        {MODE_ORDER.map((modeKey) => {
          const info = NOVEL_INPUT_MODES[modeKey];
          const isSelected = selectedMode === modeKey;
          const testId =
            modeKey === 'generate_ideas'
              ? 'input-mode-generate-ideas'
              : modeKey === 'manual_story'
              ? 'input-mode-manual-story'
              : 'input-mode-chatgpt-assistant';

          return (
            <button
              key={modeKey}
              type="button"
              role="radio"
              aria-checked={isSelected}
              data-testid={testId}
              onClick={() => onSelectMode(modeKey)}
              className={`rounded-xl p-4 sm:p-5 text-left flex flex-col justify-between gap-3.5 border transition-colors min-h-[200px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                isSelected
                  ? 'bg-[#16130B] border-[#C9A24D] ring-1 ring-[#C9A24D]/45'
                  : 'bg-[#1C120D] border-white/[0.08] hover:border-[#C9A24D]/45 hover:bg-[#241710]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        isSelected
                          ? 'bg-[#19150C] border-[#C9A24D]/60 text-[#E6C775]'
                          : 'bg-[#130C08] border-white/[0.08] text-[#A1A1AA]'
                      }`}
                    >
                      {MODE_VISUAL_ICONS[modeKey]}
                    </span>
                    <span className="text-xs font-mono uppercase tracking-wider text-[#E6C775]">
                      Option {info.optionLetter}
                    </span>
                  </div>

                  {isSelected ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E6C775]">
                      <span className="w-5 h-5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" strokeWidth={3} />
                      </span>
                      <span>Selected</span>
                    </span>
                  ) : (
                    <span
                      className="w-5 h-5 rounded-full border border-white/[0.22] bg-[#130C08] shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <h3 className="font-serif text-base sm:text-lg font-semibold text-[#F4F4F5] leading-snug">
                    {info.title}
                  </h3>
                  <p className="text-xs text-[#E6C775]/90 leading-relaxed">
                    {info.burmeseTitle}
                  </p>
                </div>

                <p className="text-xs sm:text-[13px] text-[#D4D4D8] leading-relaxed">
                  {info.shortExplanation}
                </p>
              </div>

              <div className="pt-3 border-t border-white/[0.07] space-y-1.5">
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#8E8E98]">
                  Step Flow
                </p>
                <ol className="space-y-1 text-xs text-[#A1A1AA]">
                  {info.flowSummary.map((stepText, idx) => (
                    <li key={stepText} className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-[#C9A24D] tabular-nums">
                        0{idx + 1}
                      </span>
                      <span>{stepText}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
