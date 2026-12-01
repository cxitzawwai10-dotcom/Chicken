import React from 'react';
import { ArrowRight, BookOpen, CheckCircle2, Compass } from 'lucide-react';
import {
  NOVEL_INPUT_MODES,
  deriveWizardApprovalSummary,
} from '../../core/novelInputWorkflow';
import type {
  NovelProject,
  StoryCreationMode,
  StoryInputForm,
  VisualStyleConfig,
} from '../../core/types';
import { resolveEffectiveVisualStyle } from '../../core/visualStyleConfig';
import {
  StudioButton,
  StudioCard,
  StudioFormField,
  StudioInput,
  StudioSectionHeader,
  StudioStatusBadge,
} from '../ui/StudioPrimitives';

interface WizardStartStepProps {
  project: NovelProject;
  mode: StoryCreationMode;
  form: StoryInputForm;
  visualStyleConfig: VisualStyleConfig;
  architectNotes: string;
  onChangeArchitectNotes: (notes: string) => void;
  isBusy: boolean;
  onBuildArchitecture: () => Promise<void>;
  onGoToArchitecture: () => void;
}

export const WizardStartStep: React.FC<WizardStartStepProps> = ({
  project,
  mode,
  form,
  visualStyleConfig,
  architectNotes,
  onChangeArchitectNotes,
  isBusy,
  onBuildArchitecture,
  onGoToArchitecture,
}) => {
  const modeInfo = NOVEL_INPUT_MODES[mode];
  const approval = deriveWizardApprovalSummary(project);
  const effStyle = resolveEffectiveVisualStyle(visualStyleConfig);
  const hasArchitecture = Boolean(project.story_bible.premise.trim());

  return (
    <div data-testid="wizard-step-5-start" className="space-y-4">
      {/* Ready Banner + Process 01 Overview */}
      <StudioCard
        variant="surface"
        as="section"
        className="p-4 sm:p-6 space-y-4 border-[#C9A24D]/40"
      >
        <div className="space-y-1.5 min-w-0">
          <StudioStatusBadge
            tone="success"
            icon={<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />}
            label="Ready to Start Novel Creation"
          />
          <h3 className="font-serif text-lg sm:text-xl font-semibold text-[#F4F4F5] leading-snug pt-0.5">
            {form.title.trim() || project.project.title || 'Untitled Burmese Novel'}
          </h3>
          <p className="text-xs sm:text-sm text-[#A1A1AA]">
            Method: <span className="text-[#E4E4E7]">{modeInfo.title}</span> ·{' '}
            <span className="tabular-nums">{form.target_chapters} chapters</span> · Visual Style:{' '}
            <span className="text-[#E6C775]">{effStyle.animationStyleLabel}</span>
          </p>
        </div>

        <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#E6C775]">
            What Happens When You Start Process 01
          </p>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <li className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 space-y-1">
              <span className="font-mono text-[#E6C775]">01 · Analyze &amp; Prepare</span>
              <p className="text-[#D4D4D8] leading-relaxed">
                Locks your confirmed input, character configs, and visual style preferences into project memory.
              </p>
            </li>
            <li className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 space-y-1">
              <span className="font-mono text-[#E6C775]">02 · Story Bible &amp; Outline</span>
              <p className="text-[#D4D4D8] leading-relaxed">
                Builds the complete Story Bible, World Rules, Character Arcs, Plot Threads, and Chapter Outline.
              </p>
            </li>
            <li className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 space-y-1">
              <span className="font-mono text-[#E6C775]">03 · Complete Novel &amp; Single Approval</span>
              <p className="text-[#D4D4D8] leading-relaxed">
                Generates all chapters with internal continuity &amp; quality auto-fixes, then pauses once for your Complete Novel Approval.
              </p>
            </li>
          </ol>
        </div>
      </StudioCard>

      {/* Optional Manual Story Architect Path */}
      <StudioCard variant="surface" as="section" className="p-4 sm:p-6 space-y-4">
        <StudioSectionHeader
          icon={<Compass className="w-4 h-4" strokeWidth={1.75} />}
          title="Prefer Manual Step-by-Step Story Architect?"
          subtitle="Build only the Story Bible & Chapter Outline first so you can review and approve every section in Story Architect before generating chapters."
        />

        <div className="space-y-3">
          <StudioFormField
            htmlFor="step5-architect-notes"
            label="Notes for Story Architect"
            requirement="optional"
            helperText="Optional pacing, twist timing, or structural guidance passed directly to Story Architect."
          >
            <StudioInput
              id="step5-architect-notes"
              type="text"
              value={architectNotes}
              onChange={(e) => onChangeArchitectNotes(e.target.value)}
              placeholder="e.g. Reveal the family secret in Chapter 3, keep ending bittersweet..."
            />
          </StudioFormField>

          <div className="flex flex-wrap items-center gap-2.5">
            {hasArchitecture && (
              <StudioButton
                variant="outline"
                size="md"
                data-testid="step5-open-architect-btn"
                onClick={onGoToArchitecture}
                leftIcon={<BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />}
              >
                Open Story Architect
              </StudioButton>
            )}
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="step5-build-architecture-btn"
              onClick={() => void onBuildArchitecture()}
              disabled={isBusy || !approval.canBuildArchitectureManually}
              leftIcon={<ArrowRight className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
            >
              {hasArchitecture ? 'Rebuild Story Bible & Outline' : 'Build Story Bible & Outline'}
            </StudioButton>
          </div>
        </div>
      </StudioCard>
    </div>
  );
};
