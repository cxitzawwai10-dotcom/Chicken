import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  RefreshCw,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {
  NOVEL_LENGTH_OPTIONS,
  STORY_TONE_OPTIONS,
  TIMELINE_ERA_OPTIONS,
  WRITING_STYLE_OPTIONS,
  GENRE_OPTIONS,
  THEME_OPTIONS,
  setFieldSource,
} from '../../core/storyStudioConfig';
import type {
  ActionMotionContinuitySettings,
  MyOwnStoryConfig,
  NovelProject,
  StoryIdeaItem,
  StoryInputForm,
  VisualRefinementConfig,
  VisualStyleConfig,
} from '../../core/types';
import {
  ANIMATION_TYPE_OPTIONS,
  CUSTOM_ANIMATION_TYPE_OPTION,
  SHARED_ANIMATION_STYLE_LIBRARY,
  SHARED_ART_STYLE_LIBRARY,
  VISUAL_REFINEMENT_CATEGORIES,
  applyVisualStylePatchWithCompatibility,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  resolveEffectiveVisualStyle,
} from '../../core/visualStyleConfig';
import {
  StudioButton,
  StudioCard,
  StudioCollapsible,
  StudioEmptyState,
  StudioFormField,
  StudioInput,
  StudioLoadingState,
  StudioNotice,
  StudioSectionHeader,
  StudioSelect,
  StudioSelectionChip,
  StudioStatusBadge,
  StudioTextarea,
  StudioToggle,
} from '../ui/StudioPrimitives';

interface GenerateIdeasCardProps {
  project: NovelProject;
  form: StoryInputForm;
  studioConfig: MyOwnStoryConfig;
  visualStyleConfig: VisualStyleConfig;
  genreConstraint: string;
  themeConstraint: string;
  selectedIdeaId: string | null;
  isBusy: boolean;
  isDirty: boolean;
  stepValidationError: string | null;
  stepValidationTarget: string | null;
  onChangeGenreConstraint: (next: string) => void;
  onChangeThemeConstraint: (next: string) => void;
  onSelectIdeaId: (ideaId: string | null) => void;
  onUpdateField: <K extends keyof StoryInputForm>(key: K, value: StoryInputForm[K]) => void;
  onChangeStudioConfig: (nextConfig: MyOwnStoryConfig) => void;
  onChangeVisualStyle: (nextStyle: VisualStyleConfig) => void;
  onGenerateIdeas: (incrementBatch: boolean) => Promise<void>;
  onSaveSettingsBeforeApprove: () => Promise<void>;
  onIdeaAction: (
    ideaId: string,
    action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT',
    payload?: { patch?: Partial<StoryIdeaItem>; reason?: string }
  ) => Promise<void>;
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
  onInlineDirtyChange?: (dirty: boolean) => void;
  onClearValidationError: () => void;
}

const CONTINUITY_FLAGS: Array<{
  key: keyof ActionMotionContinuitySettings;
  label: string;
  detail: string;
}> = [
  {
    key: 'actionDecomposition',
    label: 'Action Decomposition',
    detail: 'Breaks prose into physical prerequisite steps (stand -> walk -> grasp -> open).',
  },
  {
    key: 'characterStateTracking',
    label: 'Character State Tracking',
    detail: 'Tracks pose, hand/body position, orientation & movement direction.',
  },
  {
    key: 'objectStateTracking',
    label: 'Object & Door State Tracking',
    detail: 'Tracks door open/closed, held props & object condition.',
  },
  {
    key: 'environmentStateTracking',
    label: 'Environment & Lighting Continuity',
    detail: 'Locks location layout, weather & ambient lighting progression.',
  },
  {
    key: 'shotToShotInheritance',
    label: 'Shot-to-Shot State Inheritance',
    detail: 'Copies previous Shot End Frame state into next Shot Start Frame.',
  },
  {
    key: 'startEndFrameValidation',
    label: 'Start/End Frame Validation',
    detail: 'Verifies physical trajectory before Process 02 finalization.',
  },
  {
    key: 'autoRepairMissingSteps',
    label: 'Auto-Repair Missing Beats',
    detail: 'Inserts skipped physical steps automatically during QA.',
  },
];

export const GenerateIdeasCard: React.FC<GenerateIdeasCardProps> = ({
  project,
  form,
  studioConfig,
  visualStyleConfig,
  genreConstraint,
  themeConstraint,
  selectedIdeaId,
  isBusy,
  isDirty,
  stepValidationError,
  stepValidationTarget,
  onChangeGenreConstraint,
  onChangeThemeConstraint,
  onSelectIdeaId,
  onUpdateField,
  onChangeStudioConfig,
  onChangeVisualStyle,
  onGenerateIdeas,
  onSaveSettingsBeforeApprove,
  onIdeaAction,
  onConceptAction,
  onInlineDirtyChange,
  onClearValidationError,
}) => {
  const [additionalOpen, setAdditionalOpen] = useState(false);
  const [visualCompatibilityNotice, setVisualCompatibilityNotice] = useState<string | null>(null);

  const [genreCustomMode, setGenreCustomMode] = useState<boolean>(
    () =>
      Boolean(genreConstraint.trim()) &&
      !GENRE_OPTIONS.some((g) => g.toLowerCase() === genreConstraint.trim().toLowerCase())
  );
  const [themeCustomMode, setThemeCustomMode] = useState<boolean>(
    () =>
      Boolean(themeConstraint.trim()) &&
      !THEME_OPTIONS.some((t) => t.toLowerCase() === themeConstraint.trim().toLowerCase())
  );

  const activeIdea = useMemo(() => {
    if (project.novel_ideas.length === 0) return null;
    const explicit = project.novel_ideas.find(
      (i) => i.idea_id === (selectedIdeaId ?? project.selected_idea_id)
    );
    if (explicit) return explicit;
    return (
      project.novel_ideas.find((i) => i.approval_status === 'approved') ??
      project.novel_ideas.find((i) => i.approval_status !== 'rejected') ??
      project.novel_ideas[0]
    );
  }, [project.novel_ideas, project.selected_idea_id, selectedIdeaId]);

  const [inlineDraft, setInlineDraft] = useState<{
    idea_id: string;
    title: string;
    core_premise: string;
    unique_hook: string;
  } | null>(null);

  useEffect(() => {
    if (!activeIdea) {
      setInlineDraft(null);
      return;
    }
    setInlineDraft({
      idea_id: activeIdea.idea_id,
      title: activeIdea.title,
      core_premise: activeIdea.core_premise,
      unique_hook: activeIdea.unique_hook,
    });
  }, [activeIdea?.idea_id, activeIdea?.updated_at, activeIdea?.title, activeIdea?.core_premise, activeIdea?.unique_hook]);

  const isInlineDirty = useMemo(() => {
    if (!activeIdea || !inlineDraft || inlineDraft.idea_id !== activeIdea.idea_id) return false;
    return (
      inlineDraft.title !== activeIdea.title ||
      inlineDraft.core_premise !== activeIdea.core_premise ||
      inlineDraft.unique_hook !== activeIdea.unique_hook
    );
  }, [activeIdea, inlineDraft]);

  useEffect(() => {
    onInlineDirtyChange?.(isInlineDirty);
  }, [isInlineDirty, onInlineDirtyChange]);

  useEffect(() => {
    return () => {
      onInlineDirtyChange?.(false);
    };
  }, [onInlineDirtyChange]);

  const conceptApproved = project.story_concept.approval_status === 'approved';
  const isIdeaAndConceptApproved = Boolean(
    activeIdea &&
      activeIdea.approval_status === 'approved' &&
      project.selected_idea_id === activeIdea.idea_id &&
      conceptApproved &&
      !isInlineDirty
  );

  const effVisual = resolveEffectiveVisualStyle(visualStyleConfig);

  const genreSelectValue = genreCustomMode
    ? '__custom__'
    : GENRE_OPTIONS.find((g) => g.toLowerCase() === genreConstraint.trim().toLowerCase()) ??
      (genreConstraint.trim() ? '__custom__' : '');

  const themeSelectValue = themeCustomMode
    ? '__custom__'
    : THEME_OPTIONS.find((t) => t.toLowerCase() === themeConstraint.trim().toLowerCase()) ??
      (themeConstraint.trim() ? '__custom__' : '');

  const handleGenreSelectChange = (val: string) => {
    onClearValidationError();
    if (val === '__custom__') {
      setGenreCustomMode(true);
      if (GENRE_OPTIONS.some((g) => g.toLowerCase() === genreConstraint.trim().toLowerCase())) {
        onChangeGenreConstraint('');
      }
      return;
    }
    setGenreCustomMode(false);
    onChangeGenreConstraint(val);
    onUpdateField('genre', val);
  };

  const handleThemeSelectChange = (val: string) => {
    onClearValidationError();
    if (val === '__custom__') {
      setThemeCustomMode(true);
      if (THEME_OPTIONS.some((t) => t.toLowerCase() === themeConstraint.trim().toLowerCase())) {
        onChangeThemeConstraint('');
      }
      return;
    }
    setThemeCustomMode(false);
    onChangeThemeConstraint(val);
    onUpdateField('theme', val);
    const nextCfg = structuredClone(studioConfig);
    nextCfg.foundation.themes = val ? [val] : [];
    nextCfg.field_sources = setFieldSource(nextCfg, 'foundation.themes', val ? 'user' : 'unset');
    nextCfg.updated_at = new Date().toISOString();
    onChangeStudioConfig(nextCfg);
  };

  const handleApproveIdea = async () => {
    if (!activeIdea || isBusy) return;
    onClearValidationError();

    if (isDirty) {
      await onSaveSettingsBeforeApprove();
    }

    if (isInlineDirty && inlineDraft) {
      await onIdeaAction(activeIdea.idea_id, 'EDIT', {
        patch: {
          title: inlineDraft.title.trim() || activeIdea.title,
          core_premise: inlineDraft.core_premise.trim() || activeIdea.core_premise,
          unique_hook: inlineDraft.unique_hook.trim() || activeIdea.unique_hook,
        },
      });
    }

    onSelectIdeaId(activeIdea.idea_id);
    await onIdeaAction(activeIdea.idea_id, 'APPROVE');
    await onConceptAction('APPROVE');
  };

  const commitStudioUpdate = (updater: (draft: MyOwnStoryConfig) => MyOwnStoryConfig) => {
    onClearValidationError();
    const next = updater(structuredClone(studioConfig));
    next.updated_at = new Date().toISOString();
    onChangeStudioConfig(next);
  };

  const commitVisualPatch = (patch: Partial<VisualStyleConfig>) => {
    const result = applyVisualStylePatchWithCompatibility(visualStyleConfig, patch);
    if (result.resetFields.length > 0) {
      const resetLabels = result.resetFields
        .map((field) => (field === 'animationStyle' ? 'Animation Style' : 'Art Style'))
        .join(' & ');
      const reasons = Object.values(result.resetReasons).filter(Boolean).join(' ');
      setVisualCompatibilityNotice(
        `${resetLabels} automatically reset to Auto for compatibility. ${reasons}`.trim()
      );
    } else if (
      patch.animationType !== undefined ||
      patch.animationStyle !== undefined ||
      patch.artStyle !== undefined
    ) {
      setVisualCompatibilityNotice(null);
    }
    onChangeVisualStyle(result.config);
  };

  const showValidationAlert =
    Boolean(stepValidationError) &&
    (stepValidationTarget === 'ideas' || stepValidationTarget === 'concept');

  return (
    <div data-testid="wizard-step-2-generate-ideas">
      <StudioCard
        variant="surface"
        as="section"
        data-testid="generate-idea-unified-card"
        className="p-4 sm:p-5 space-y-4"
      >
        {/* 1. Generate Idea Heading */}
        <StudioSectionHeader
          title="Generate Idea"
          subtitle="Pick optional Genre & Theme preferences, generate an AI Burmese story idea, edit directly if needed, and select it for your novel."
          badge={
            activeIdea ? (
              <StudioStatusBadge
                tone={isIdeaAndConceptApproved ? 'success' : 'active'}
                label={isIdeaAndConceptApproved ? 'Selected' : 'Generated'}
              />
            ) : undefined
          }
          className="pb-2.5"
        />

        {/* 2. Genre and Theme Selection Fields Side by Side */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <StudioFormField
            htmlFor="creative-genre-select"
            label="Genre"
            requirement="optional"
          >
            <div className="space-y-2">
              <StudioSelect
                id="creative-genre-select"
                data-testid="creative-genre-select"
                selectSize="sm"
                value={genreSelectValue}
                disabled={isBusy}
                onChange={(e) => handleGenreSelectChange(e.target.value)}
              >
                <option value="">Any / AI Adaptive</option>
                {GENRE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                <option value="__custom__">Custom Genre...</option>
              </StudioSelect>
              {genreSelectValue === '__custom__' && (
                <StudioInput
                  id="creative-genre-constraint"
                  data-testid="creative-genre-constraint-input"
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={genreConstraint}
                  onChange={(e) => {
                    onChangeGenreConstraint(e.target.value);
                    onUpdateField('genre', e.target.value);
                  }}
                  placeholder="e.g. Mystery Thriller, Historical Drama"
                />
              )}
            </div>
          </StudioFormField>

          <StudioFormField
            htmlFor="creative-theme-select"
            label="Theme"
            requirement="optional"
          >
            <div className="space-y-2">
              <StudioSelect
                id="creative-theme-select"
                data-testid="creative-theme-select"
                selectSize="sm"
                value={themeSelectValue}
                disabled={isBusy}
                onChange={(e) => handleThemeSelectChange(e.target.value)}
              >
                <option value="">Any / AI Adaptive</option>
                {THEME_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value="__custom__">Custom Theme...</option>
              </StudioSelect>
              {themeSelectValue === '__custom__' && (
                <StudioInput
                  id="creative-theme-constraint"
                  data-testid="creative-theme-constraint-input"
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={themeConstraint}
                  onChange={(e) => {
                    onChangeThemeConstraint(e.target.value);
                    onUpdateField('theme', e.target.value);
                  }}
                  placeholder="e.g. Family loyalty vs truth, Forgiveness"
                />
              )}
            </div>
          </StudioFormField>
        </div>

        {/* 3. Generate One Idea Button */}
        <div className="flex flex-wrap items-center gap-2.5">
          <StudioButton
            variant={project.novel_ideas.length === 0 ? 'outline' : 'secondary'}
            size="md"
            loading={isBusy}
            data-testid="generate-ideas-btn"
            onClick={() => void onGenerateIdeas(false)}
            disabled={isBusy}
            leftIcon={<Sparkles className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            Generate One Idea
          </StudioButton>

          {project.novel_ideas.length > 0 && (
            <StudioButton
              variant="tertiary"
              size="sm"
              data-testid="regenerate-ideas-btn"
              onClick={() => void onGenerateIdeas(true)}
              disabled={isBusy}
              leftIcon={<RefreshCw className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
            >
              Regenerate
            </StudioButton>
          )}
        </div>

        {showValidationAlert && stepValidationError && (
          <StudioNotice
            tone="error"
            role="alert"
            testId={stepValidationTarget === 'concept' ? 'concept-field-validation' : 'ideas-field-validation'}
            icon={<AlertCircle className="w-4 h-4 shrink-0" />}
          >
            {stepValidationError}
          </StudioNotice>
        )}

        {isBusy && (
          <StudioLoadingState
            label="Working with Burmese Story Engine..."
            detail="Generating or updating your story idea."
          />
        )}

        {/* 4. Generated Story Idea Result Area (Directly Editable, No Separate Edit Button) */}
        <div data-testid="generated-story-idea-area" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#E6C775]">
              Generated Story Idea
            </span>
            {project.novel_ideas.length > 1 && (
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Generated idea options">
                {project.novel_ideas.map((idea, index) => {
                  const isCurrent = activeIdea?.idea_id === idea.idea_id;
                  return (
                    <button
                      key={idea.idea_id}
                      type="button"
                      role="tab"
                      aria-selected={isCurrent}
                      data-testid={`idea-tab-${idea.idea_id}`}
                      onClick={() => onSelectIdeaId(idea.idea_id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                        isCurrent
                          ? 'bg-[#18140C] border-[#C9A24D] text-[#E6C775]'
                          : 'bg-[#130C08] border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F4F5] hover:border-white/[0.18]'
                      }`}
                    >
                      Option {index + 1}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!activeIdea || !inlineDraft ? (
            <StudioEmptyState
              icon={<Sparkles className="w-4 h-4" strokeWidth={1.75} />}
              title="No story idea generated yet"
              description="Click Generate One Idea above to create a Burmese story idea you can edit directly and approve."
              className="bg-[#130C08]"
            />
          ) : (
            <div
              data-testid={`idea-card-${activeIdea.idea_id}`}
              className={`rounded-xl border p-3.5 sm:p-4 space-y-3 transition-colors ${
                isIdeaAndConceptApproved
                  ? 'bg-[#0C130F] border-[#4ADE80]/45'
                  : 'bg-[#130C08] border-white/[0.08]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#A1A1AA] pb-2 border-b border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <span className="font-medium text-[#C9A24D]">{activeIdea.genre}</span>
                  <span className="text-white/25" aria-hidden="true">·</span>
                  <span className="truncate">{activeIdea.main_theme}</span>
                </div>
                {isInlineDirty && (
                  <span className="text-[11px] font-medium text-[#FBBF24]">
                    Edited · Click Use This Idea to save
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                <StudioFormField
                  htmlFor="generated-idea-title-input"
                  label="Title"
                >
                  <StudioInput
                    id="generated-idea-title-input"
                    data-testid="generated-idea-title-input"
                    inputSize="sm"
                    type="text"
                    disabled={isBusy}
                    value={inlineDraft.title}
                    onChange={(e) =>
                      setInlineDraft((prev) =>
                        prev ? { ...prev, title: e.target.value } : prev
                      )
                    }
                    className="bg-[#1C120D]"
                  />
                </StudioFormField>

                <StudioFormField
                  htmlFor="generated-idea-premise-input"
                  label="Core Premise"
                >
                  <StudioTextarea
                    id="generated-idea-premise-input"
                    data-testid="generated-idea-premise-input"
                    rows={3}
                    disabled={isBusy}
                    value={inlineDraft.core_premise}
                    onChange={(e) =>
                      setInlineDraft((prev) =>
                        prev ? { ...prev, core_premise: e.target.value } : prev
                      )
                    }
                    className="bg-[#1C120D]"
                  />
                </StudioFormField>

                <StudioFormField
                  htmlFor="generated-idea-hook-input"
                  label="Unique Hook"
                >
                  <StudioInput
                    id="generated-idea-hook-input"
                    data-testid="generated-idea-hook-input"
                    inputSize="sm"
                    type="text"
                    disabled={isBusy}
                    value={inlineDraft.unique_hook}
                    onChange={(e) =>
                      setInlineDraft((prev) =>
                        prev ? { ...prev, unique_hook: e.target.value } : prev
                      )
                    }
                    className="bg-[#1C120D]"
                  />
                </StudioFormField>
              </div>
            </div>
          )}
        </div>

        {/* 5. Approve Idea Button Only (No Separate Edit Button) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
          <StudioButton
            variant={isIdeaAndConceptApproved ? 'secondary' : 'outline'}
            size="md"
            data-testid={activeIdea ? `select-idea-btn-${activeIdea.idea_id}` : 'approve-idea-btn'}
            onClick={() => void handleApproveIdea()}
            disabled={!activeIdea || isBusy || isIdeaAndConceptApproved}
            className={
              isIdeaAndConceptApproved
                ? 'bg-[#0F1812] hover:bg-[#142219] border-[#4ADE80]/45 text-[#4ADE80]'
                : ''
            }
            leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
          >
            {isIdeaAndConceptApproved ? 'Selected Idea' : 'Use This Idea'}
          </StudioButton>

          {isIdeaAndConceptApproved && (
            <span className="text-xs text-[#86EFAC]">
              Selected — ready for Step 03 Configuration.
            </span>
          )}
        </div>

        {/* 6. Additional Settings — Collapsible Section (All 6 Groups Hidden by Default) */}
        <StudioCollapsible
          testId="generate-additional-settings"
          toggleTestId="generate-additional-settings-toggle"
          variant="well"
          open={additionalOpen}
          onOpenChange={setAdditionalOpen}
          icon={<Sliders className="w-4 h-4" strokeWidth={1.75} />}
          title="Additional Settings"
          summaryText="Optional · 6 setting groups"
          bodyClassName="px-3.5 sm:px-4 pb-4 pt-3 border-t border-white/[0.06] space-y-4"
        >
          {/* Group 1: Setting & Era */}
          <div
            data-testid="additional-setting-group-setting-era"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-2.5"
          >
            <h4 className="text-xs font-semibold text-[#E6C775]">
              1. Setting &amp; Era
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <StudioFormField
                htmlFor="additional-setting-input"
                label="Location & Setting"
                requirement="optional"
              >
                <StudioInput
                  id="additional-setting-input"
                  data-testid="additional-setting-input"
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={form.setting_and_era}
                  onChange={(e) => onUpdateField('setting_and_era', e.target.value)}
                  placeholder="e.g. 1998 Yangon, Monsoon Season"
                />
              </StudioFormField>

              <StudioFormField
                htmlFor="additional-timeline-era-select"
                label="Timeline & Era"
                requirement="optional"
              >
                <StudioSelect
                  id="additional-timeline-era-select"
                  data-testid="additional-timeline-era-select"
                  selectSize="sm"
                  disabled={isBusy}
                  value={studioConfig.writing_structure.timeline_era}
                  onChange={(e) =>
                    commitStudioUpdate((d) => {
                      d.writing_structure.timeline_era = e.target.value;
                      d.field_sources = setFieldSource(
                        d,
                        'writing_structure.timeline_era',
                        e.target.value ? 'user' : 'unset'
                      );
                      return d;
                    })
                  }
                >
                  <option value="">AI Adaptive</option>
                  {TIMELINE_ERA_OPTIONS.map((era) => (
                    <option key={era} value={era}>
                      {era}
                    </option>
                  ))}
                </StudioSelect>
              </StudioFormField>
            </div>
            {studioConfig.writing_structure.timeline_era === 'Custom Timeline' && (
              <StudioFormField
                htmlFor="additional-custom-timeline-input"
                label="Custom Timeline Details"
                requirement="optional"
              >
                <StudioInput
                  id="additional-custom-timeline-input"
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={studioConfig.writing_structure.custom_timeline}
                  onChange={(e) =>
                    commitStudioUpdate((d) => {
                      d.writing_structure.custom_timeline = e.target.value;
                      d.field_sources = setFieldSource(d, 'writing_structure.timeline_era', 'user');
                      return d;
                    })
                  }
                  placeholder="Specify Custom Timeline..."
                />
              </StudioFormField>
            )}
          </div>

          {/* Group 2: Story Length & Chapter Count */}
          <div
            data-testid="additional-setting-group-length-chapters"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-2.5"
          >
            <h4 className="text-xs font-semibold text-[#E6C775]">
              2. Story Length &amp; Chapter Count
            </h4>
            <div className="space-y-2.5">
              <StudioFormField label="Story Length" requirement="optional">
                <div className="flex flex-wrap gap-1.5">
                  {NOVEL_LENGTH_OPTIONS.map((len) => {
                    const active = studioConfig.writing_structure.novel_length === len;
                    return (
                      <StudioSelectionChip
                        key={len}
                        label={len}
                        active={active}
                        disabled={isBusy}
                        onClick={() => {
                          const chapterDefault =
                            len === 'Short Novel'
                              ? 2
                              : len === 'Standard Novel'
                              ? 4
                              : len === 'Long Novel'
                              ? 6
                              : 8;
                          commitStudioUpdate((d) => {
                            d.writing_structure.novel_length = len;
                            d.writing_structure.custom_chapter_count = chapterDefault;
                            d.field_sources = setFieldSource(
                              d,
                              'writing_structure.novel_length',
                              'user'
                            );
                            return d;
                          });
                          onUpdateField('target_chapters', chapterDefault);
                        }}
                      />
                    );
                  })}
                </div>
              </StudioFormField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StudioFormField
                  htmlFor="additional-chapter-count-input"
                  label="Chapter Count (2–12)"
                  requirement="optional"
                >
                  <StudioInput
                    id="additional-chapter-count-input"
                    data-testid="additional-chapter-count-input"
                    inputSize="sm"
                    type="number"
                    min={2}
                    max={200}
                    disabled={isBusy}
                    value={form.target_chapters}
                    onChange={(e) =>
                      onUpdateField(
                        'target_chapters',
                        Math.max(2, Math.min(200, Number(e.target.value) || 3))
                      )
                    }
                    className="tabular-nums"
                  />
                </StudioFormField>

                <StudioFormField
                  htmlFor="additional-chapter-length-note"
                  label="Chapter Length Note"
                  requirement="optional"
                >
                  <StudioInput
                    id="additional-chapter-length-note"
                    inputSize="sm"
                    type="text"
                    disabled={isBusy}
                    value={studioConfig.writing_structure.custom_chapter_length}
                    onChange={(e) =>
                      commitStudioUpdate((d) => {
                        d.writing_structure.custom_chapter_length = e.target.value;
                        d.field_sources = setFieldSource(d, 'writing_structure.novel_length', 'user');
                        return d;
                      })
                    }
                    placeholder="e.g. 2 parts per chapter"
                  />
                </StudioFormField>
              </div>
            </div>
          </div>

          {/* Group 3: Language */}
          <div
            data-testid="additional-setting-group-language"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-2.5"
          >
            <h4 className="text-xs font-semibold text-[#E6C775]">
              3. Language
            </h4>
            <StudioFormField
              htmlFor="additional-language-select"
              label="Primary Output Language"
              requirement="optional"
            >
              <StudioSelect
                id="additional-language-select"
                data-testid="additional-language-select"
                selectSize="sm"
                disabled={isBusy}
                value={form.language || 'myanmar'}
                onChange={(e) =>
                  onUpdateField('language', e.target.value as StoryInputForm['language'])
                }
              >
                <option value="myanmar">Myanmar (Burmese Primary)</option>
                <option value="myanmar_english">Myanmar + English Bilingual</option>
                <option value="english">English</option>
              </StudioSelect>
            </StudioFormField>
          </div>

          {/* Group 4: Tone & Writing Style */}
          <div
            data-testid="additional-setting-group-tone-style"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-3"
          >
            <h4 className="text-xs font-semibold text-[#E6C775]">
              4. Tone &amp; Writing Style
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <StudioFormField
                htmlFor="additional-story-tone-select"
                label="Story Tone"
                requirement="optional"
              >
                <StudioSelect
                  id="additional-story-tone-select"
                  data-testid="additional-story-tone-select"
                  selectSize="sm"
                  disabled={isBusy}
                  value={studioConfig.foundation.story_tone}
                  onChange={(e) => {
                    const nextTone = e.target.value;
                    commitStudioUpdate((d) => {
                      d.foundation.story_tone = nextTone;
                      d.field_sources = setFieldSource(
                        d,
                        'foundation.story_tone',
                        nextTone ? 'user' : 'unset'
                      );
                      return d;
                    });
                    if (nextTone) {
                      onUpdateField('tone_and_pov', nextTone);
                    }
                  }}
                >
                  <option value="">AI Adaptive</option>
                  {STORY_TONE_OPTIONS.map((tone) => (
                    <option key={tone} value={tone}>
                      {tone}
                    </option>
                  ))}
                </StudioSelect>
              </StudioFormField>

              <StudioFormField
                htmlFor="additional-writing-style-select"
                label="Writing Style"
                requirement="optional"
              >
                <StudioSelect
                  id="additional-writing-style-select"
                  data-testid="additional-writing-style-select"
                  selectSize="sm"
                  disabled={isBusy}
                  value={studioConfig.writing_structure.writing_style}
                  onChange={(e) =>
                    commitStudioUpdate((d) => {
                      d.writing_structure.writing_style = e.target.value;
                      d.field_sources = setFieldSource(
                        d,
                        'writing_structure.writing_style',
                        'user'
                      );
                      return d;
                    })
                  }
                >
                  {WRITING_STYLE_OPTIONS.map((style) => (
                    <option key={style} value={style}>
                      {style}
                    </option>
                  ))}
                </StudioSelect>
              </StudioFormField>
            </div>

            <StudioFormField
              htmlFor="additional-tone-pov-input"
              label="Tone & POV Notes"
              requirement="optional"
            >
              <StudioInput
                id="additional-tone-pov-input"
                inputSize="sm"
                type="text"
                disabled={isBusy}
                value={form.tone_and_pov}
                onChange={(e) => onUpdateField('tone_and_pov', e.target.value)}
                placeholder="e.g. Third-person limited, literary Burmese atmosphere"
              />
            </StudioFormField>
          </div>

          {/* Group 5: Art Style & Animation Style */}
          <div
            data-testid="additional-setting-group-art-animation"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-[#E6C775]">
                5. Art Style &amp; Animation Style
              </h4>
              <span className="text-[11px] text-[#A1A1AA]">
                {effVisual.animationStyleLabel} · {effVisual.artStyleLabel}
              </span>
            </div>

              {visualCompatibilityNotice && (
                <StudioNotice tone="gold" role="status">
                  <span className="text-[11px]">{visualCompatibilityNotice}</span>
                </StudioNotice>
              )}

              {/* Animation Style */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#E4E4E7]">Animation Style</span>
                <StudioSelectionChip
                  active={visualStyleConfig.animationStyle === 'Auto'}
                  label="AUTO"
                  showCheck
                  disabled={isBusy}
                  onClick={() => commitVisualPatch({ animationStyle: 'Auto' })}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:gap-2 min-w-0 w-full">
                {SHARED_ANIMATION_STYLE_LIBRARY.map((opt) => {
                  const selected = visualStyleConfig.animationStyle === opt.id;
                  const compat = getAnimationStyleCompatibility(
                    visualStyleConfig.animationType,
                    opt.id
                  );
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isBusy || !compat.compatible}
                      aria-disabled={!compat.compatible}
                      aria-pressed={selected}
                      data-compatible={compat.compatible ? 'true' : 'false'}
                      title={
                        !compat.compatible && compat.reason
                          ? `${opt.label} — ${compat.reason}`
                          : `${opt.label} — ${opt.description}`
                      }
                      onClick={() => {
                        if (!compat.compatible) return;
                        commitVisualPatch({ animationStyle: selected ? 'Auto' : opt.id });
                      }}
                      className={`group relative text-left rounded-lg p-1.5 sm:p-2 border transition-colors flex items-center gap-2 sm:gap-2.5 min-w-0 w-full overflow-hidden ${
                        !compat.compatible
                          ? 'bg-[#130C08] border-white/[0.04] opacity-40 grayscale cursor-not-allowed'
                          : selected
                          ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/55'
                          : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/45'
                      }`}
                    >
                      <div className="relative w-14 h-10 sm:w-20 sm:h-12 shrink-0 overflow-hidden rounded bg-[#100906]">
                        <img
                          src={opt.previewImage}
                          alt={opt.label}
                          className="w-full h-full object-cover"
                        />
                        {selected && compat.compatible && (
                          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-[11px] font-medium leading-tight line-clamp-1 min-w-0 flex-1 ${
                          !compat.compatible
                            ? 'text-[#71717A]'
                            : selected
                            ? 'text-[#E6C775]'
                            : 'text-[#F4F4F5]'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Art Style */}
            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#E4E4E7]">Art Style</span>
                <StudioSelectionChip
                  active={visualStyleConfig.artStyle === 'Auto'}
                  label="AUTO"
                  showCheck
                  disabled={isBusy}
                  onClick={() => commitVisualPatch({ artStyle: 'Auto' })}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:gap-2 min-w-0 w-full">
                {SHARED_ART_STYLE_LIBRARY.map((opt) => {
                  const selected = visualStyleConfig.artStyle === opt.id;
                  const compat = getArtStyleCompatibility(
                    visualStyleConfig.animationType,
                    visualStyleConfig.animationStyle,
                    opt.id
                  );
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isBusy || !compat.compatible}
                      aria-disabled={!compat.compatible}
                      aria-pressed={selected}
                      data-compatible={compat.compatible ? 'true' : 'false'}
                      title={
                        !compat.compatible && compat.reason
                          ? `${opt.label} — ${compat.reason}`
                          : `${opt.label} — ${opt.description}`
                      }
                      onClick={() => {
                        if (!compat.compatible) return;
                        commitVisualPatch({ artStyle: selected ? 'Auto' : opt.id });
                      }}
                      className={`group relative text-left rounded-lg p-1.5 sm:p-2 border transition-colors flex items-center gap-2 sm:gap-2.5 min-w-0 w-full overflow-hidden ${
                        !compat.compatible
                          ? 'bg-[#130C08] border-white/[0.04] opacity-40 grayscale cursor-not-allowed'
                          : selected
                          ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/55'
                          : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/45'
                      }`}
                    >
                      <div className="relative w-14 h-10 sm:w-20 sm:h-12 shrink-0 overflow-hidden rounded bg-[#100906]">
                        <img
                          src={opt.previewImage}
                          alt={opt.label}
                          className="w-full h-full object-cover"
                        />
                        {selected && compat.compatible && (
                          <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-[11px] font-medium leading-tight line-clamp-1 min-w-0 flex-1 ${
                          !compat.compatible
                            ? 'text-[#71717A]'
                            : selected
                            ? 'text-[#E6C775]'
                            : 'text-[#F4F4F5]'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Animation Medium / Type */}
            <div className="pt-2 border-t border-white/[0.06] space-y-2">
              <StudioFormField
                htmlFor="additional-animation-type-select"
                label="Animation Medium"
                requirement="optional"
              >
                <StudioSelect
                  id="additional-animation-type-select"
                  selectSize="sm"
                  disabled={isBusy}
                  value={visualStyleConfig.animationType}
                  onChange={(e) => commitVisualPatch({ animationType: e.target.value })}
                >
                  <option value="Auto">Auto (AI Adaptive)</option>
                  {ANIMATION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} — {opt.subtitle}
                    </option>
                  ))}
                  <option value={CUSTOM_ANIMATION_TYPE_OPTION.id}>
                    {CUSTOM_ANIMATION_TYPE_OPTION.label}
                  </option>
                </StudioSelect>
              </StudioFormField>

              {visualStyleConfig.animationType === 'Custom Description' && (
                <StudioInput
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={visualStyleConfig.customStyleValues.animationType ?? ''}
                  onChange={(e) =>
                    commitVisualPatch({
                      customStyleValues: {
                        ...visualStyleConfig.customStyleValues,
                        animationType: e.target.value,
                      },
                    })
                  }
                  placeholder="Describe custom animation medium..."
                />
              )}
            </div>
          </div>

          {/* Group 6: Visual Direction & Continuity Preferences */}
          <div
            data-testid="additional-setting-group-visual-continuity"
            className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3.5 space-y-3"
          >
            <h4 className="text-xs font-semibold text-[#E6C775]">
              6. Visual Direction &amp; Continuity Preferences
            </h4>

            <StudioFormField
              htmlFor="additional-visual-direction-notes"
              label="Director Visual Notes"
              requirement="optional"
            >
              <StudioTextarea
                id="additional-visual-direction-notes"
                rows={2}
                disabled={isBusy}
                value={visualStyleConfig.customInstructions ?? ''}
                onChange={(e) => commitVisualPatch({ customInstructions: e.target.value })}
                placeholder="e.g. Golden-hour amber street lamps, gentle rain bokeh, consistent character silhouettes..."
              />
            </StudioFormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {VISUAL_REFINEMENT_CATEGORIES.map((cat) => (
                <div key={cat.key} className="space-y-1.5">
                  <StudioFormField
                    htmlFor={`additional-refinement-${cat.key}`}
                    label={cat.title.replace(/^[A-E]\.\s*/, '')}
                  >
                    <StudioSelect
                      id={`additional-refinement-${cat.key}`}
                      selectSize="sm"
                      disabled={isBusy}
                      value={visualStyleConfig.visualRefinement[cat.key]}
                      onChange={(e) =>
                        commitVisualPatch({
                          visualRefinement: {
                            ...visualStyleConfig.visualRefinement,
                            [cat.key]: e.target.value,
                          } as VisualRefinementConfig,
                        })
                      }
                    >
                      {cat.options.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </StudioSelect>
                  </StudioFormField>

                  {visualStyleConfig.visualRefinement[cat.key] === 'Custom' && (
                    <StudioInput
                      inputSize="sm"
                      type="text"
                      disabled={isBusy}
                      value={visualStyleConfig.customStyleValues[cat.key] ?? ''}
                      onChange={(e) =>
                        commitVisualPatch({
                          customStyleValues: {
                            ...visualStyleConfig.customStyleValues,
                            [cat.key]: e.target.value,
                          },
                        })
                      }
                      placeholder={`Custom ${cat.title.replace(/^[A-E]\.\s*/, '').toLowerCase()}...`}
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
              <StudioToggle
                testId="additional-continuity-master-toggle"
                checked={visualStyleConfig.continuitySettings.enabled}
                disabled={isBusy}
                onChange={(enabled) =>
                  commitVisualPatch({
                    continuitySettings: {
                      ...visualStyleConfig.continuitySettings,
                      enabled,
                    },
                  })
                }
                label={
                  visualStyleConfig.continuitySettings.enabled
                    ? 'Motion & Frame Continuity Active'
                    : 'Motion & Frame Continuity Paused'
                }
                description="Tracks pose, objects, environment, and frame-to-frame state continuity."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {CONTINUITY_FLAGS.map((flag) => (
                  <StudioToggle
                    key={flag.key}
                    checked={Boolean(visualStyleConfig.continuitySettings[flag.key])}
                    disabled={isBusy || !visualStyleConfig.continuitySettings.enabled}
                    onChange={(checked) =>
                      commitVisualPatch({
                        continuitySettings: {
                          ...visualStyleConfig.continuitySettings,
                          [flag.key]: checked,
                        },
                      })
                    }
                    label={flag.label}
                    description={flag.detail}
                  />
                ))}
              </div>
            </div>
          </div>
        </StudioCollapsible>
      </StudioCard>
    </div>
  );
};
