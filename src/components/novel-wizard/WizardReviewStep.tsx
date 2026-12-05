import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Eye,
  ShieldCheck,
  Sliders,
  Wand2,
} from 'lucide-react';
import {
  NOVEL_INPUT_MODES,
  deriveWizardApprovalSummary,
  type WizardStepNumber,
} from '../../core/novelInputWorkflow';
import { computeStudioConfigProgress } from '../../core/storyStudioConfig';
import type {
  MyOwnStoryConfig,
  NovelProject,
  StoryCreationMode,
  StoryInputForm,
  VisualStyleConfig,
} from '../../core/types';
import { resolveEffectiveVisualStyle } from '../../core/visualStyleConfig';
import {
  StudioButton,
  StudioCard,
  StudioCheckboxCard,
  StudioCollapsible,
  StudioNotice,
  StudioSectionHeader,
  StudioStatusBadge,
} from '../ui/StudioPrimitives';
import { StoryBiblePreviewModal } from './StoryBiblePreviewModal';

interface WizardReviewStepProps {
  project: NovelProject;
  mode: StoryCreationMode;
  form: StoryInputForm;
  studioConfig: MyOwnStoryConfig;
  visualStyleConfig: VisualStyleConfig;
  isBusy: boolean;
  reviewConfirmed: boolean;
  validationError: string | null;
  onToggleConfirmReview: (confirmed: boolean) => void;
  onJumpToStep: (step: WizardStepNumber) => void;
  onRunAiAutoConfigure: () => Promise<void>;
  onInterpret: (input: StoryInputForm, visualStyle: VisualStyleConfig) => Promise<void>;
  onConceptAction: (
    action: 'GENERATE' | 'REGENERATE' | 'EDIT' | 'APPROVE' | 'REJECT',
    payload?: {
      concept_summary?: string;
      logline?: string;
      target_tone?: string;
      visual_direction?: string;
      reason?: string;
      visual_style_config?: VisualStyleConfig;
    }
  ) => Promise<void>;
}

export const WizardReviewStep: React.FC<WizardReviewStepProps> = ({
  project,
  mode,
  form,
  studioConfig,
  visualStyleConfig,
  isBusy,
  reviewConfirmed,
  validationError,
  onToggleConfirmReview,
  onJumpToStep,
  onRunAiAutoConfigure,
  onInterpret,
  onConceptAction,
}) => {
  const [showBibleModal, setShowBibleModal] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const modeInfo = NOVEL_INPUT_MODES[mode];
  const approval = deriveWizardApprovalSummary(project);
  const effStyle = resolveEffectiveVisualStyle(visualStyleConfig);
  const studioProgress = computeStudioConfigProgress(studioConfig, form);

  const confirmedImport = project.chatgpt_import;
  const concept = project.story_concept;
  const hasConcept = Boolean(concept.concept_summary.trim());

  const displayTitle =
    mode === 'chatgpt_assistant' && confirmedImport
      ? confirmedImport.edited_metadata.title || confirmedImport.parsed_data.title
      : form.title.trim() || project.project.title || 'Untitled Burmese Novel';

  const displayPremise =
    mode === 'chatgpt_assistant' && confirmedImport
      ? confirmedImport.edited_metadata.synopsis || confirmedImport.parsed_data.synopsis
      : (mode === 'generate_ideas' || mode === 'ai_novel_creation') && hasConcept
      ? concept.concept_summary
      : form.raw_idea.trim() || 'No description provided yet.';

  return (
    <div data-testid="wizard-step-4-review" className="space-y-4">
      {/* Collected Story Information */}
      <StudioCard variant="surface" as="section" className="p-4 sm:p-6 space-y-4">
        <StudioSectionHeader
          title="Collected Story Information"
          subtitle="Review all details below. Jump back to any earlier step to make edits without losing data."
          actions={
            <>
              <StudioButton
                variant="secondary"
                size="md"
                data-testid="review-ai-auto-configure-btn"
                onClick={async () => {
                  await onRunAiAutoConfigure();
                  setAiMessage('Optional empty settings populated from your story premise.');
                }}
                disabled={isBusy}
                leftIcon={<Wand2 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
              >
                AI Auto Configure
              </StudioButton>
              <StudioButton
                variant="outline"
                size="md"
                data-testid="review-story-bible-preview-btn"
                onClick={() => setShowBibleModal(true)}
                leftIcon={<Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
              >
                Preview Story Bible
              </StudioButton>
            </>
          }
        />

        {aiMessage && (
          <StudioNotice
            tone="gold"
            role="status"
            testId="review-ai-feedback"
            icon={<Wand2 className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            {aiMessage}
          </StudioNotice>
        )}

        {/* 01 · Creation Method */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-3 border-b border-white/[0.07]">
          <div className="space-y-0.5 min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#E6C775]">
              01 · Selected Method
            </p>
            <p className="text-sm font-semibold text-[#F4F4F5]">
              {modeInfo.title}{' '}
              <span className="text-xs font-normal text-[#A1A1AA]">({modeInfo.burmeseTitle})</span>
            </p>
          </div>
          <StudioButton
            variant="secondary"
            size="md"
            data-testid="review-edit-step-1-btn"
            onClick={() => onJumpToStep(1)}
            leftIcon={<Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            Change Method
          </StudioButton>
        </div>

        {/* 02 · Story Core & Content */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 py-3 border-b border-white/[0.07]">
          <div className="space-y-2 flex-1 min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#E6C775]">
              02 · Story Core &amp; Content
            </p>
            <p className="font-serif text-base font-semibold text-[#F4F4F5]">{displayTitle}</p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A1A1AA] tabular-nums">
              <span>Genre: {form.genre || 'AI Adaptive'}</span>
              <span aria-hidden="true">·</span>
              <span>Setting: {form.setting_and_era || 'To be developed'}</span>
              <span aria-hidden="true">·</span>
              <span>{form.target_chapters} Chapters</span>
              <span aria-hidden="true">·</span>
              <span>Language: {studioConfig.writing_structure.story_language}</span>
            </div>
            <p className="text-xs sm:text-sm text-[#D4D4D8] whitespace-pre-wrap leading-relaxed bg-[#130C08] border border-white/[0.08] rounded-lg p-3.5">
              {displayPremise}
            </p>

            {mode === 'generate_ideas' && hasConcept && (
              <p className="text-xs text-[#A1A1AA]">
                <strong className="text-[#E6C775] font-medium">Concept Logline:</strong>{' '}
                {concept.logline}
              </p>
            )}

            {mode === 'chatgpt_assistant' && confirmedImport && (
              <div className="flex flex-wrap gap-3 text-xs text-[#86EFAC] tabular-nums">
                <span>File: {confirmedImport.original_filename}</span>
                <span>{confirmedImport.parsed_data.characters.length} characters</span>
                <span>{confirmedImport.parsed_data.environments_locations.length} locations</span>
                <span>{confirmedImport.parsed_data.props.length} props</span>
              </div>
            )}
          </div>
          <StudioButton
            variant="secondary"
            size="md"
            data-testid="review-edit-step-2-btn"
            onClick={() => onJumpToStep(2)}
            leftIcon={<Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            Edit Story Input
          </StudioButton>
        </div>

        {/* 03 · Configuration & Visual Style */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
          <div className="space-y-1 min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#E6C775]">
              03 · Configuration &amp; Visual Style
            </p>
            <p className="text-xs text-[#D4D4D8] leading-relaxed">
              Animation: <strong className="text-[#F4F4F5]">{effStyle.animationStyleLabel}</strong>{' '}
              · Art: <strong className="text-[#F4F4F5]">{effStyle.artStyleLabel}</strong> · Medium:{' '}
              <strong className="text-[#F4F4F5]">{effStyle.animationTypeLabel}</strong>
            </p>
            <p className="text-xs text-[#A1A1AA] tabular-nums">
              Advanced Story Settings: {studioProgress.completedCount} / {studioProgress.totalSections}{' '}
              sections customized (defaults apply to any blank optional fields).
            </p>
          </div>
          <StudioButton
            variant="secondary"
            size="md"
            data-testid="review-edit-step-3-btn"
            onClick={() => onJumpToStep(3)}
            leftIcon={<Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            Edit Settings
          </StudioButton>
        </div>
      </StudioCard>

      {/* Unified Single-Approval Workflow */}
      <StudioCard
        variant="surface"
        as="section"
        data-testid="wizard-approval-gates-card"
        className="p-4 sm:p-6 space-y-4"
      >
        <StudioSectionHeader
          icon={<ShieldCheck className="w-4 h-4" strokeWidth={1.75} />}
          title="Unified Single-Approval Workflow"
          subtitle={
            <>
              After you start novel creation, AI automatically builds the Story Concept, Story Bible, Chapter Outline, and Complete Novel with internal continuity checks. <strong className="text-[#E4E4E7]">Only ONE user approval</strong> is required once the complete novel is ready.
            </>
          }
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#E6C775]">1. Automatic Complete Novel Build</span>
              <StudioStatusBadge
                tone="success"
                label="Automatic"
                className="whitespace-nowrap"
              />
            </div>
            <p className="text-[#A1A1AA] leading-relaxed">
              Concept analysis, Story Bible, cast, outlines, all chapters, and internal quality auto-repairs run continuously without interrupting you.
            </p>
          </div>

          <div className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#E6C775]">2. Complete Novel Approval → Select One Chapter</span>
              <StudioStatusBadge
                tone="active"
                label="1 Approval Total"
                className="whitespace-nowrap"
              />
            </div>
            <p className="text-[#A1A1AA] leading-relaxed">
              Approve the complete novel once, then pick a single chapter to generate its Final Output without any second approval gate.
            </p>
          </div>
        </div>

        {(mode === 'manual_story' || mode === 'chatgpt_assistant') && (
          <StudioCollapsible
            variant="well"
            icon={<Sliders className="w-4 h-4" strokeWidth={1.75} />}
            title="Optional: Manually Interpret Input or Inspect Story Concept"
            subtitle="Inspect or pre-generate the Story Concept before starting Process 01."
            defaultOpen={false}
          >
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {mode === 'manual_story' && (
                <StudioButton
                  variant="secondary"
                  size="md"
                  data-testid="review-interpret-manual-btn"
                  onClick={() => onInterpret(form, visualStyleConfig)}
                  disabled={isBusy || !form.raw_idea.trim()}
                >
                  Interpret Manual Story
                </StudioButton>
              )}
              <StudioButton
                variant="secondary"
                size="md"
                data-testid="review-generate-concept-btn"
                onClick={() =>
                  onConceptAction(hasConcept ? 'REGENERATE' : 'GENERATE', {
                    visual_style_config: visualStyleConfig,
                  })
                }
                disabled={isBusy}
              >
                {hasConcept ? 'Regenerate Story Concept' : 'Generate Story Concept'}
              </StudioButton>
              {hasConcept && !approval.storyConceptApproved && (
                <StudioButton
                  variant="outline"
                  size="md"
                  data-testid="review-approve-concept-btn"
                  onClick={() => onConceptAction('APPROVE')}
                  disabled={isBusy}
                  leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80]" />}
                >
                  Approve Story Concept
                </StudioButton>
              )}
            </div>
          </StudioCollapsible>
        )}
      </StudioCard>

      {/* Explicit Confirmation Control */}
      <StudioCheckboxCard
        id="wizard-confirm-review-checkbox"
        testId="wizard-confirm-review-checkbox"
        checked={reviewConfirmed}
        onChange={onToggleConfirmReview}
        title="I confirm these story details and am ready to generate the complete novel."
        description="Checking this box unlocks Step 05 (Start Novel Creation). It does not start AI generation yet."
      />

      {validationError && (
        <StudioNotice
          tone="error"
          testId="wizard-step-4-validation"
          icon={<AlertCircle className="w-4 h-4 shrink-0" />}
        >
          {validationError}
        </StudioNotice>
      )}

      <StoryBiblePreviewModal
        isOpen={showBibleModal}
        onClose={() => setShowBibleModal(false)}
        studioConfig={studioConfig}
        storyInput={form}
        titleId="review-bible-preview-title"
        doneTestId="close-review-bible-preview-btn"
        mode="review"
      />
    </div>
  );
};
