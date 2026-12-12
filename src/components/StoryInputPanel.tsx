import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { resolveApprovedBlueprintVersion } from '../core/blueprintHash';
import {
  buildStoryDescriptionFromIdea,
  combineCreativeDirectionHint,
  filterNovelWritingInputs,
  resolveIdeaCardState,
  validateIdeaGenerationInput,
  type IdeaCardVisualState,
} from '../core/novelInputWorkflow';
import {
  CHAPTER_COUNT_OPTIONS,
  CHAPTER_WORD_COUNT_OPTIONS,
  extractWritingPreferences,
  GENRE_OPTIONS,
  THEME_OPTIONS,
  normalizeMyOwnStoryConfig,
  setFieldSource,
  syncConfigToStoryInput,
} from '../core/storyStudioConfig';
import type {
  ChatGptImportRecord,
  MyOwnStoryConfig,
  NovelProject,
  StoryCreationMode,
  StoryIdeaItem,
  StoryInputForm,
  StudioValueSource,
  VisualStyleConfig,
} from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { MyOwnStoryStudio } from './MyOwnStoryStudio';
import {
  StudioButton,
  StudioInput,
  StudioLoadingState,
  StudioModal,
  StudioNotice,
  StudioSelect,
  StudioTextarea,
} from './ui/StudioPrimitives';

interface StoryInputPanelProps {
  project: NovelProject;
  isBusy: boolean;
  onSaveInput: (
    input: StoryInputForm,
    myOwnStoryConfig?: MyOwnStoryConfig,
    visualStyleConfig?: VisualStyleConfig
  ) => Promise<void>;
  onLoadSample?: () => Promise<void>;
  /** Legacy compatibility only; demo sample actions are not rendered in the active modes. */
  onLoadFullSample?: () => Promise<void>;
  onLoadDemo400?: () => Promise<void>;
  onGenerateIdeas: (
    hint?: string,
    batchIndex?: number,
    visualStyleConfig?: VisualStyleConfig,
    selectedIdeaId?: string | null
  ) => Promise<void>;
  onIdeaAction: (
    ideaId: string,
    action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT',
    payload?: { patch?: Partial<StoryIdeaItem>; reason?: string }
  ) => Promise<void>;
  onConceptAction?: (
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
  onInterpret?: (
    input: StoryInputForm,
    visualStyleConfig?: VisualStyleConfig
  ) => Promise<void>;
  onBuildArchitecture?: (
    notes: string,
    visualStyleConfig?: VisualStyleConfig
  ) => Promise<void>;
  onGoToArchitecture?: () => void;
  onRunAutomatedPipeline: (options?: {
    topicHint?: string;
    inputMode?: StoryCreationMode;
    selectedIdeaId?: string;
    storyInput?: StoryInputForm;
    myOwnStoryConfig?: MyOwnStoryConfig;
    visualStyleConfig?: VisualStyleConfig;
    chatgptImport?: ChatGptImportRecord | null;
  }) => Promise<void>;
  onProceedToOutline?: (options?: {
    topicHint?: string;
    inputMode?: StoryCreationMode;
    selectedIdeaId?: string;
    storyInput?: StoryInputForm;
    myOwnStoryConfig?: MyOwnStoryConfig;
    visualStyleConfig?: VisualStyleConfig;
    chatgptImport?: ChatGptImportRecord | null;
  }) => Promise<void>;
  onUpdateProject?: (patch: Partial<NovelProject>) => Promise<void>;
  onSaveVisualStyle?: (projectId: string, visualStyleConfig: VisualStyleConfig) => Promise<void>;
  onOpenWorkflowActivity?: () => void;
  onGoToNovelDashboard?: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const StoryInputPanel: React.FC<StoryInputPanelProps> = ({
  project,
  isBusy,
  onSaveInput,
  onGenerateIdeas,
  onIdeaAction,
  onRunAutomatedPipeline,
  onProceedToOutline,
  onDirtyChange,
  onUpdateProject,
}) => {
  const hydrateStudioConfigForProject = React.useCallback((proj: NovelProject): MyOwnStoryConfig => {
    const norm = normalizeMyOwnStoryConfig(proj.my_own_story_config, proj.story_input);
    const isWordUser = norm.field_sources['writing_structure.chapter_word_count'] === 'user';
    const budgetWords = proj.generation_budget_settings?.target_chapter_length_words;
    if (isWordUser && typeof budgetWords === 'number' && budgetWords > 0 && budgetWords !== norm.writing_structure.chapter_word_count) {
      const wordSource: StudioValueSource = 'user';
      return {
        ...norm,
        writing_structure: {
          ...norm.writing_structure,
          chapter_word_count: budgetWords,
        },
        field_sources: {
          ...norm.field_sources,
          'writing_structure.chapter_word_count': wordSource,
        },
      };
    }
    return norm;
  }, []);

  const [productionMode, setProductionMode] = useState<'novel' | 'direct_video'>(project.production_mode ?? 'novel');
  React.useEffect(() => { setProductionMode(project.production_mode ?? 'novel'); }, [project.project.project_id, project.production_mode]);
  const [creationMode, setCreationMode] = useState<Extract<StoryCreationMode, 'generate_ideas' | 'ai_novel_creation'>>(
    project.story_creation_mode === 'ai_novel_creation' ? 'ai_novel_creation' : 'generate_ideas'
  );
  const [form, setForm] = useState<StoryInputForm>(project.story_input);
  const [studioConfig, setStudioConfig] = useState<MyOwnStoryConfig>(() =>
    hydrateStudioConfigForProject(project)
  );
  const [themeConstraint, setThemeConstraint] = useState(() => {
    const rawTheme = (project.story_input.theme || '').trim();
    const matched = THEME_OPTIONS.find((t) => t.toLowerCase() === rawTheme.toLowerCase());
    return matched ?? rawTheme;
  });
  const [themeCustomMode, setThemeCustomMode] = useState(() => {
    const rawTheme = (project.story_input.theme || '').trim();
    return Boolean(rawTheme) && !THEME_OPTIONS.some((t) => t.toLowerCase() === rawTheme.toLowerCase());
  });
  const [ideaBatch, setIdeaBatch] = useState(0);
  const [ideaGenState, setIdeaGenState] = useState<'idle' | 'generating' | 'regenerating'>('idle');
  const [requestedCardState, setRequestedCardState] = useState<IdeaCardVisualState>(() =>
    project.novel_ideas.length > 0 ? 'results' : 'generate'
  );
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(() => {
    const savedId = project.selected_idea_id;
    if (savedId && project.novel_ideas.some((i) => i.idea_id === savedId)) {
      return savedId;
    }
    return null;
  });
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingCanonAction, setPendingCanonAction] = useState<
    | { type: 'save_draft'; overrideInput?: StoryInputForm; overrideConfig?: MyOwnStoryConfig }
    | { type: 'generate_novel' }
    | null
  >(null);
  const inFlightIdeaGenRef = useRef(false);
  const pendingAutoSelectRef = useRef<{ previousIdeaIds: Set<string> } | null>(null);

  // Custom genre toggle when current genre is not in preset GENRE_OPTIONS
  const [genreCustomMode, setGenreCustomMode] = useState<boolean>(
    () =>
      Boolean(project.story_input.genre.trim()) &&
      !GENRE_OPTIONS.some(
        (g) => g.toLowerCase() === project.story_input.genre.trim().toLowerCase()
      )
  );
  const [chapterCountCustomMode, setChapterCountCustomMode] = useState<boolean>(() => {
    const cfg = hydrateStudioConfigForProject(project);
    const isUser = cfg.field_sources['writing_structure.chapter_count'] === 'user';
    return (
      isUser &&
      !CHAPTER_COUNT_OPTIONS.includes(
        Number(project.story_input.target_chapters) as (typeof CHAPTER_COUNT_OPTIONS)[number]
      )
    );
  });
  const [chapterCountCustomDraft, setChapterCountCustomDraft] = useState<string>(() =>
    String(project.story_input.target_chapters || 4)
  );
  const [chapterWordsCustomMode, setChapterWordsCustomMode] = useState<boolean>(() => {
    const cfg = hydrateStudioConfigForProject(project);
    const isUser = cfg.field_sources['writing_structure.chapter_word_count'] === 'user';
    const wc = cfg.writing_structure.chapter_word_count;
    return (
      isUser &&
      wc != null &&
      !CHAPTER_WORD_COUNT_OPTIONS.includes(wc as (typeof CHAPTER_WORD_COUNT_OPTIONS)[number])
    );
  });
  const [chapterWordsCustomDraft, setChapterWordsCustomDraft] = useState<string>(() => {
    const cfg = hydrateStudioConfigForProject(project);
    return String(cfg.writing_structure.chapter_word_count ?? 1500);
  });

  const lastSyncedProjectId = useRef<string>(project.project.project_id);
  const lastSyncedInput = useRef<StoryInputForm>(project.story_input);
  const lastSyncedConfigAt = useRef<string | null>(
    project.my_own_story_config?.updated_at ?? null
  );
  const lastSyncedIdeasSig = useRef<string>(
    project.novel_ideas.map((i) => i.idea_id).join(',')
  );
  const selectedIdeaIdRef = useRef<string | null>(selectedIdeaId);
  selectedIdeaIdRef.current = selectedIdeaId;
  const formRef = useRef(form);
  formRef.current = form;
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  const applyIdeaToForm = React.useCallback((idea: StoryIdeaItem) => {
    const populatedDescription = buildStoryDescriptionFromIdea(idea);
    setForm((prev) => ({
      ...prev,
      title: prev.title.trim() || idea.title,
      genre: prev.genre.trim() || idea.genre,
      raw_idea: populatedDescription || prev.raw_idea,
      setting_and_era: prev.setting_and_era.trim() || idea.setting_and_era,
      theme: prev.theme.trim() || idea.main_theme,
      main_characters: prev.main_characters.trim() || idea.main_character_concept,
      central_conflict: prev.central_conflict.trim() || idea.central_conflict,
      planned_ending: prev.planned_ending.trim() || idea.planned_ending,
    }));
    if (idea.genre) {
      const parsedGenres = idea.genre
        .split(/,|·/)
        .map((g) => g.trim())
        .filter(Boolean);
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        foundation: {
          ...prevCfg.foundation,
          genres:
            prevCfg.field_sources['foundation.genres'] === 'user' && prevCfg.foundation.genres.length > 0
              ? prevCfg.foundation.genres
              : parsedGenres,
        },
        field_sources: setFieldSource(
          prevCfg,
          'foundation.genres',
          prevCfg.field_sources['foundation.genres'] === 'user' && prevCfg.foundation.genres.length > 0
            ? 'user'
            : parsedGenres.length > 0 ? 'ai' : 'unset'
        ),
      }));
      setGenreCustomMode(
        !GENRE_OPTIONS.some((g) => g.toLowerCase() === idea.genre.trim().toLowerCase())
      );
    }
    if (idea.main_theme && !formRef.current.theme.trim()) {
      const rawTheme = idea.main_theme.trim();
      const parsedThemes = rawTheme
        .split(/,|·|၊/)
        .map((t) => t.trim())
        .filter(Boolean);
      const matchedThemes: string[] = [];
      const customThemes: string[] = [];
      for (const token of parsedThemes) {
        const preset = THEME_OPTIONS.find((opt) => opt.toLowerCase() === token.toLowerCase());
        if (preset) {
          if (!matchedThemes.includes(preset)) matchedThemes.push(preset);
        } else {
          customThemes.push(token);
        }
      }
      const exactPreset = THEME_OPTIONS.find((t) => t.toLowerCase() === rawTheme.toLowerCase());
      setThemeConstraint(exactPreset ?? rawTheme);
      setThemeCustomMode(Boolean(rawTheme) && !exactPreset);
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        foundation: {
          ...prevCfg.foundation,
          themes: matchedThemes,
          custom_theme: customThemes.join(', '),
        },
        field_sources: setFieldSource(
          prevCfg,
          'foundation.themes',
          parsedThemes.length > 0 ? 'ai' : 'unset'
        ),
      }));
    }
  }, []);

  React.useEffect(() => {
    const projectChanged = lastSyncedProjectId.current !== project.project.project_id;
    const externalInputChanged =
      JSON.stringify(lastSyncedInput.current) !== JSON.stringify(project.story_input);
    const localFormUntouched =
      JSON.stringify(formRef.current) === JSON.stringify(lastSyncedInput.current);
    const externalConfigChanged =
      lastSyncedConfigAt.current !== (project.my_own_story_config?.updated_at ?? null);
    const nextIdeasSig = project.novel_ideas.map((i) => i.idea_id).join(',');
    const ideasListChanged = nextIdeasSig !== lastSyncedIdeasSig.current;

    if (projectChanged) {
      setCreationMode(
        project.story_creation_mode === 'ai_novel_creation' ? 'ai_novel_creation' : 'generate_ideas'
      );
      const savedId = project.selected_idea_id;
      setSelectedIdeaId(
        savedId && project.novel_ideas.some((i) => i.idea_id === savedId) ? savedId : null
      );
      setIdeaGenState('idle');
      setRequestedCardState(project.novel_ideas.length > 0 ? 'results' : 'generate');
      setValidationError(null);
      const rawTheme = (project.story_input.theme || '').trim();
      const matchedTheme = THEME_OPTIONS.find((t) => t.toLowerCase() === rawTheme.toLowerCase());
      setThemeConstraint(matchedTheme ?? rawTheme);
      setThemeCustomMode(Boolean(rawTheme) && !matchedTheme);
      setGenreCustomMode(
        Boolean(project.story_input.genre.trim()) &&
          !GENRE_OPTIONS.some(
            (g) => g.toLowerCase() === project.story_input.genre.trim().toLowerCase()
          )
      );
      const nextNormCfg = hydrateStudioConfigForProject(project);
      const isChapUser = nextNormCfg.field_sources['writing_structure.chapter_count'] === 'user';
      setChapterCountCustomMode(
        isChapUser &&
          !CHAPTER_COUNT_OPTIONS.includes(
            Number(project.story_input.target_chapters) as (typeof CHAPTER_COUNT_OPTIONS)[number]
          )
      );
      setChapterCountCustomDraft(String(project.story_input.target_chapters || 4));
      const isWordsUser =
        nextNormCfg.field_sources['writing_structure.chapter_word_count'] === 'user';
      const nextWc = nextNormCfg.writing_structure.chapter_word_count;
      setChapterWordsCustomMode(
        isWordsUser &&
          nextWc != null &&
          !CHAPTER_WORD_COUNT_OPTIONS.includes(
            nextWc as (typeof CHAPTER_WORD_COUNT_OPTIONS)[number]
          )
      );
      setChapterWordsCustomDraft(String(nextWc ?? 1500));
    }

    if (projectChanged || (externalInputChanged && localFormUntouched)) {
      setForm(project.story_input);
      setStudioConfig(hydrateStudioConfigForProject(project));
      if (!projectChanged) {
        const rawTheme = (project.story_input.theme || '').trim();
        const matchedTheme = THEME_OPTIONS.find((t) => t.toLowerCase() === rawTheme.toLowerCase());
        setThemeConstraint(matchedTheme ?? rawTheme);
        setThemeCustomMode(Boolean(rawTheme) && !matchedTheme);
        setGenreCustomMode(
          Boolean(project.story_input.genre.trim()) &&
            !GENRE_OPTIONS.some(
              (g) => g.toLowerCase() === project.story_input.genre.trim().toLowerCase()
            )
        );
      }
    } else if (externalConfigChanged && project.my_own_story_config) {
      setStudioConfig(hydrateStudioConfigForProject(project));
    }

    const hadPendingAutoSelect = Boolean(pendingAutoSelectRef.current);
    if (pendingAutoSelectRef.current && ideasListChanged) {
      const newlyGeneratedIdea = project.novel_ideas.find(
        (idea) => !pendingAutoSelectRef.current?.previousIdeaIds.has(idea.idea_id)
      );
      if (newlyGeneratedIdea) {
        pendingAutoSelectRef.current = null;
        setSelectedIdeaId(newlyGeneratedIdea.idea_id);
        applyIdeaToForm(newlyGeneratedIdea);
      }
    }

    // A refreshed idea must be explicitly selected; never silently keep the previous selection.
    if (!projectChanged && ideasListChanged && !hadPendingAutoSelect) {
      setSelectedIdeaId(null);
    }

    if (!projectChanged && ideasListChanged) {
      const currentSelected = selectedIdeaIdRef.current;
      const stillExists =
        currentSelected !== null &&
        project.novel_ideas.some((idea) => idea.idea_id === currentSelected);
      if (!stillExists) {
        const savedId = project.selected_idea_id;
        setSelectedIdeaId(
          savedId && project.novel_ideas.some((i) => i.idea_id === savedId) ? savedId : null
        );
      }
    }

    lastSyncedProjectId.current = project.project.project_id;
    lastSyncedInput.current = project.story_input;
    lastSyncedConfigAt.current = project.my_own_story_config?.updated_at ?? null;
    lastSyncedIdeasSig.current = nextIdeasSig;
  }, [project]);

  const updateField = <K extends keyof StoryInputForm>(key: K, value: StoryInputForm[K]) => {
    setValidationError(null);
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === 'target_chapters') {
      const clampedChapters = Math.max(2, Math.min(200, Number(value) || 4));
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          custom_chapter_count: clampedChapters,
        },
        field_sources: {
          ...prevCfg.field_sources,
          'writing_structure.novel_length': 'user',
          'writing_structure.chapter_count': 'user',
        },
      }));
    } else if (key === 'genre' && typeof value === 'string') {
      const parsed = value
        .split(/,|·/)
        .map((g) => g.trim())
        .filter(Boolean);
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        foundation: {
          ...prevCfg.foundation,
          genres: parsed,
        },
        field_sources: setFieldSource(
          prevCfg,
          'foundation.genres',
          parsed.length > 0 ? 'user' : 'unset'
        ),
      }));
    } else if (key === 'theme' && typeof value === 'string') {
      const parsed = value
        .split(/,|·|၊/)
        .map((t) => t.trim())
        .filter(Boolean);
      const matchedThemes: string[] = [];
      const customThemes: string[] = [];
      for (const token of parsed) {
        const preset = THEME_OPTIONS.find((opt) => opt.toLowerCase() === token.toLowerCase());
        if (preset) {
          if (!matchedThemes.includes(preset)) matchedThemes.push(preset);
        } else {
          customThemes.push(token);
        }
      }
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        foundation: {
          ...prevCfg.foundation,
          themes: matchedThemes,
          custom_theme: customThemes.join(', '),
        },
        field_sources: setFieldSource(
          prevCfg,
          'foundation.themes',
          parsed.length > 0 ? 'user' : 'unset'
        ),
      }));
    } else if (key === 'language') {
      const mappedLang =
        value === 'english'
          ? 'English'
          : value === 'myanmar_english'
          ? 'Myanmar + English'
          : 'Myanmar';
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          story_language: mappedLang,
        },
        field_sources: setFieldSource(prevCfg, 'writing_structure.story_language', 'user'),
      }));
    }
  };

  const approvedCanon = useMemo(
    () => resolveApprovedBlueprintVersion(project.story_blueprint),
    [project.story_blueprint]
  );

  const hasSettingsDirty = useMemo(() => {
    const base = project.story_input;
    const baseNorm = hydrateStudioConfigForProject(project);
    const baseWordCount = baseNorm.writing_structure.chapter_word_count ?? null;
    return (
      form.raw_idea !== base.raw_idea ||
      (form.creative_direction ?? '') !== (base.creative_direction ?? '') ||
      form.title !== base.title ||
      form.genre !== base.genre ||
      form.theme !== base.theme ||
      form.setting_and_era !== base.setting_and_era ||
      Number(form.target_chapters) !== Number(base.target_chapters) ||
      (studioConfig.writing_structure.chapter_word_count ?? null) !== baseWordCount ||
      form.language !== base.language
    );
  }, [
    form,
    hydrateStudioConfigForProject,
    project,
    studioConfig.writing_structure.chapter_word_count,
  ]);

  React.useEffect(() => {
    onDirtyChangeRef.current?.(hasSettingsDirty);
    return () => {
      onDirtyChangeRef.current?.(false);
    };
  }, [hasSettingsDirty]);

  const executeSaveDraft = async (
    overrideInput?: StoryInputForm,
    overrideConfig?: MyOwnStoryConfig
  ) => {
    const nextConfig: MyOwnStoryConfig = {
      ...(overrideConfig ?? studioConfig),
      updated_at: new Date().toISOString(),
    };
    const mergedInput = overrideInput ?? syncConfigToStoryInput(nextConfig, form);
    const filtered = filterNovelWritingInputs(mergedInput, nextConfig, selectedIdea);
    setForm(filtered.storyInput);
    if (filtered.myOwnStoryConfig) setStudioConfig(filtered.myOwnStoryConfig);
    await onSaveInput(filtered.storyInput, filtered.myOwnStoryConfig ?? nextConfig);
    onDirtyChange?.(false);
  };

  const handleSaveDraft = async (
    overrideInput?: StoryInputForm,
    overrideConfig?: MyOwnStoryConfig
  ) => {
    if (approvedCanon && hasSettingsDirty) {
      setPendingCanonAction({ type: 'save_draft', overrideInput, overrideConfig });
      return;
    }
    await executeSaveDraft(overrideInput, overrideConfig);
  };

  const selectedIdea = useMemo(
    () =>
      project.novel_ideas.find(
        (item) => item.idea_id === (selectedIdeaId ?? project.selected_idea_id)
      ) ?? null,
    [project.novel_ideas, selectedIdeaId, project.selected_idea_id]
  );

  const isIdeaGenerating = isBusy || ideaGenState !== 'idle';

  const visibleIdeas = useMemo(() => project.novel_ideas.slice(0, 1), [project.novel_ideas]);
  const effectiveCardState = resolveIdeaCardState({
    ideaCount: visibleIdeas.length,
    requestedState: requestedCardState,
    ideaGenState,
  });

  const handleTriggerGenerateIdea = async (incrementBatch: boolean) => {
    if (isBusy || inFlightIdeaGenRef.current) return;
    const inputValidationError = validateIdeaGenerationInput(creationMode, form);
    if (inputValidationError) {
      setValidationError(inputValidationError);
      return;
    }
    inFlightIdeaGenRef.current = true;
    if (creationMode === 'ai_novel_creation') {
      pendingAutoSelectRef.current = {
        previousIdeaIds: new Set(project.novel_ideas.map((idea) => idea.idea_id)),
      };
    }
    setValidationError(null);
    setIdeaGenState(incrementBatch ? 'regenerating' : 'generating');
    const shouldAdvanceBatch = incrementBatch || project.novel_ideas.length > 0;
    const nextBatch = shouldAdvanceBatch ? ideaBatch + 1 : ideaBatch;
    setIdeaBatch(nextBatch);
    const baseHint = combineCreativeDirectionHint(
      '',
      form.genre.trim(),
      themeConstraint.trim()
    );
    const languageLabel =
      form.language === 'english'
        ? 'English'
        : form.language === 'myanmar_english'
        ? 'Myanmar + English'
        : 'Myanmar';
    const additionalDirection = [
      form.title.trim() ? `Working title / title direction: ${form.title.trim()}` : '',
      form.creative_direction?.trim()
        ? `User's creative direction (treat as a hard constraint): ${form.creative_direction.trim()}`
        : '',
      form.setting_and_era.trim() ? `Preferred setting and era: ${form.setting_and_era.trim()}` : '',
      form.main_characters.trim() ? `Character direction: ${form.main_characters.trim()}` : '',
      form.central_conflict.trim() ? `Conflict direction: ${form.central_conflict.trim()}` : '',
      form.planned_ending.trim() ? `Ending direction: ${form.planned_ending.trim()}` : '',
      form.tone_and_pov.trim() ? `Tone and point of view: ${form.tone_and_pov.trim()}` : '',
      form.target_audience.trim() ? `Intended target audience and content suitability: ${form.target_audience.trim()}` : '',
      Number.isFinite(form.target_chapters) && form.target_chapters > 0
        ? `Desired novel scale: approximately ${form.target_chapters} chapters; make the premise expandable to this scale without padding.`
        : '',
      `Requested output language: ${languageLabel}`,
      incrementBatch && project.novel_ideas.length > 0
        ? `Previously generated ideas — do not repeat, paraphrase, or reuse these premises; create a materially different concept while respecting the user's explicit constraints: ${JSON.stringify(project.novel_ideas.slice(0, 5).map((idea) => ({ title: idea.title, genre: idea.genre, premise: idea.core_premise, hook: idea.unique_hook })), null, 2)}`
        : '',
      `Advanced author preferences and constraints (respect these details): ${JSON.stringify(
        {
          writing_preferences: extractWritingPreferences(studioConfig, form),
          character_mode: studioConfig.characters_config.character_mode,
          character_development_focus: studioConfig.characters_config.development_focus,
          character_profiles: studioConfig.characters_config.profiles,
          character_relationship_notes: studioConfig.characters_config.relationship_notes,
          world_building: studioConfig.world_building,
        },
        null,
        2
      )}`,
    ].filter(Boolean).join('\n');
    const hint = [baseHint, additionalDirection].filter(Boolean).join('\n');
    try {
      await onGenerateIdeas(
        hint,
        nextBatch,
        undefined,
        creationMode === 'ai_novel_creation' ? null : selectedIdea?.idea_id ?? null
      );
      setRequestedCardState('results');
    } catch (error) {
      pendingAutoSelectRef.current = null;
      throw error;
    } finally {
      inFlightIdeaGenRef.current = false;
      setIdeaGenState('idle');
    }
  };

  const handleSelectIdea = (idea: StoryIdeaItem) => {
    setValidationError(null);
    if (selectedIdea?.idea_id === idea.idea_id) {
      return;
    }
    setSelectedIdeaId(idea.idea_id);
    applyIdeaToForm(idea);
  };

  const themeSelectValue = themeCustomMode
    ? '__custom__'
    : THEME_OPTIONS.find((t) => t.toLowerCase() === themeConstraint.trim().toLowerCase()) ??
      (themeConstraint.trim() ? '__custom__' : '');

  const handleThemeSelectChange = (val: string) => {
    setValidationError(null);
    if (val === '__custom__') {
      setThemeCustomMode(true);
      if (THEME_OPTIONS.some((t) => t.toLowerCase() === themeConstraint.trim().toLowerCase())) {
        setThemeConstraint('');
        updateField('theme', '');
      }
      return;
    }
    setThemeCustomMode(false);
    setThemeConstraint(val);
    updateField('theme', val);
  };

  const genreSelectValue = genreCustomMode
    ? '__custom__'
    : GENRE_OPTIONS.find((g) => g.toLowerCase() === form.genre.trim().toLowerCase()) ??
      (form.genre.trim() ? '__custom__' : '');

  const handleGenreSelectChange = (val: string) => {
    setValidationError(null);
    if (val === '__custom__') {
      setGenreCustomMode(true);
      if (GENRE_OPTIONS.some((g) => g.toLowerCase() === form.genre.trim().toLowerCase())) {
        updateField('genre', '');
      }
      return;
    }
    setGenreCustomMode(false);
    updateField('genre', val);
  };

  const isChapterCountUser =
    studioConfig.field_sources['writing_structure.chapter_count'] === 'user';
  const chapterCountSelectValue = chapterCountCustomMode
    ? '__custom__'
    : !isChapterCountUser
    ? 'ai'
    : CHAPTER_COUNT_OPTIONS.includes(
        Number(form.target_chapters) as (typeof CHAPTER_COUNT_OPTIONS)[number]
      )
    ? String(form.target_chapters)
    : '__custom__';

  const handleChapterCountSelectChange = (val: string) => {
    setValidationError(null);
    if (val === 'ai') {
      setChapterCountCustomMode(false);
      setChapterCountCustomDraft('4');
      setForm((prev) => ({ ...prev, target_chapters: 4 }));
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          custom_chapter_count: 4,
        },
        field_sources: {
          ...prevCfg.field_sources,
          'writing_structure.chapter_count': 'ai',
          'writing_structure.novel_length': 'ai',
        },
      }));
      return;
    }
    if (val === '__custom__') {
      setChapterCountCustomMode(true);
      const nextCount = Math.max(2, Math.min(200, Number(form.target_chapters) || 4));
      setChapterCountCustomDraft(String(nextCount));
      setForm((prev) => ({ ...prev, target_chapters: nextCount }));
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          custom_chapter_count: nextCount,
        },
        field_sources: {
          ...prevCfg.field_sources,
          'writing_structure.chapter_count': 'user',
          'writing_structure.novel_length': 'user',
        },
      }));
      return;
    }
    const parsed = Math.max(2, Math.min(200, Number(val) || 4));
    setChapterCountCustomMode(false);
    setChapterCountCustomDraft(String(parsed));
    updateField('target_chapters', parsed);
  };

  const isChapterWordsUser =
    studioConfig.field_sources['writing_structure.chapter_word_count'] === 'user' &&
    studioConfig.writing_structure.chapter_word_count != null;
  const chapterWordsSelectValue = chapterWordsCustomMode
    ? '__custom__'
    : !isChapterWordsUser
    ? 'ai'
    : CHAPTER_WORD_COUNT_OPTIONS.includes(
        Number(
          studioConfig.writing_structure.chapter_word_count
        ) as (typeof CHAPTER_WORD_COUNT_OPTIONS)[number]
      )
    ? String(studioConfig.writing_structure.chapter_word_count)
    : '__custom__';

  const handleChapterWordsSelectChange = (val: string) => {
    setValidationError(null);
    if (val === 'ai') {
      setChapterWordsCustomMode(false);
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          chapter_word_count: null,
          custom_chapter_length: '2 parts per chapter (Standard literary length)',
        },
        field_sources: setFieldSource(prevCfg, 'writing_structure.chapter_word_count', 'ai'),
      }));
      return;
    }
    if (val === '__custom__') {
      setChapterWordsCustomMode(true);
      const nextWords = studioConfig.writing_structure.chapter_word_count ?? 1500;
      setChapterWordsCustomDraft(String(nextWords));
      setStudioConfig((prevCfg) => ({
        ...prevCfg,
        writing_structure: {
          ...prevCfg.writing_structure,
          chapter_word_count: nextWords,
          custom_chapter_length: `တစ်ခန်းလျှင် စာလုံး ${nextWords} ခန့်`,
        },
        field_sources: setFieldSource(prevCfg, 'writing_structure.chapter_word_count', 'user'),
      }));
      return;
    }
    const parsed = Math.max(300, Math.min(10000, Number(val) || 1500));
    setChapterWordsCustomMode(false);
    setChapterWordsCustomDraft(String(parsed));
    setStudioConfig((prevCfg) => ({
      ...prevCfg,
      writing_structure: {
        ...prevCfg.writing_structure,
        chapter_word_count: parsed,
        custom_chapter_length: `တစ်ခန်းလျှင် စာလုံး ${parsed} ခန့်`,
      },
      field_sources: setFieldSource(prevCfg, 'writing_structure.chapter_word_count', 'user'),
    }));
  };

  const executeGenerateCompleteNovel = async () => {
    setValidationError(null);
    onDirtyChange?.(false);

    const inputValidationError = validateIdeaGenerationInput(creationMode, form);
    if (inputValidationError) {
      setValidationError(inputValidationError);
      return;
    }
    if (!selectedIdea) {
      setValidationError(
        creationMode === 'ai_novel_creation'
          ? 'AI Novel Creation ကို ဆက်ရန် AI က Story Idea တစ်ခု ဖန်တီးပြီး အလိုအလျောက်ရွေးချယ်ပေးသည်အထိ စောင့်ပါ။'
          : 'Story Outline သို့ မသွားမီ AI ဖန်တီးထားသော Story Idea ကို ရွေးချယ်ပါ။'
      );
      return;
    }

    const synced = syncConfigToStoryInput(studioConfig, form);
    const filtered = filterNovelWritingInputs(synced, studioConfig, selectedIdea);
    const proceed = onProceedToOutline ?? onRunAutomatedPipeline;

    if (selectedIdea) {
      const populatedDescription = buildStoryDescriptionFromIdea(selectedIdea);
      const needsIdeaSync =
        (filtered.storyInput.title && filtered.storyInput.title !== selectedIdea.title) ||
        (filtered.storyInput.raw_idea &&
          filtered.storyInput.raw_idea !== populatedDescription &&
          filtered.storyInput.raw_idea !== selectedIdea.core_premise) ||
        (filtered.storyInput.genre && filtered.storyInput.genre !== selectedIdea.genre) ||
        (filtered.storyInput.theme && filtered.storyInput.theme !== selectedIdea.main_theme);
      if (needsIdeaSync) {
        await onIdeaAction(selectedIdea.idea_id, 'EDIT', {
          patch: {
            title: filtered.storyInput.title || selectedIdea.title,
            core_premise: filtered.storyInput.raw_idea || selectedIdea.core_premise,
            genre: filtered.storyInput.genre || selectedIdea.genre,
            main_theme: filtered.storyInput.theme || selectedIdea.main_theme,
          },
        });
      }
      await proceed({
        inputMode: creationMode,
        selectedIdeaId: selectedIdea.idea_id,
        topicHint: filtered.storyInput.title || selectedIdea.title,
        storyInput: filtered.storyInput,
        myOwnStoryConfig: filtered.myOwnStoryConfig ?? studioConfig,
      });
      return;
    }

    if (filtered.storyInput.raw_idea) {
      await proceed({
        inputMode: creationMode,
        topicHint: filtered.storyInput.title || filtered.storyInput.raw_idea,
        storyInput: filtered.storyInput,
        myOwnStoryConfig: filtered.myOwnStoryConfig ?? studioConfig,
      });
      return;
    }

    const hint = combineCreativeDirectionHint(
      filtered.storyInput.title,
      filtered.storyInput.genre,
      themeConstraint.trim()
    );
    await proceed({
      inputMode: creationMode,
      topicHint: hint || filtered.storyInput.title || filtered.storyInput.genre,
      storyInput: filtered.storyInput,
      myOwnStoryConfig: filtered.myOwnStoryConfig ?? studioConfig,
    });
  };

  const handleGenerateCompleteNovel = async () => {
    if (approvedCanon && hasSettingsDirty) {
      setPendingCanonAction({ type: 'generate_novel' });
      return;
    }
    await executeGenerateCompleteNovel();
  };

  return (
    <div
      data-testid="story-input-studio"
      className="w-full min-w-0 space-y-1.5 sm:space-y-3.5 pb-0 xl:pb-8"
    >
      <div data-testid="production-mode-selector" className="rounded-xl border border-[#C9A24D]/20 bg-[#1D130D] p-3 space-y-2">
        <div className="text-xs font-semibold text-[#E8C875]">Output Mode</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button type="button" data-testid="production-mode-novel" aria-pressed={productionMode === 'novel'} disabled={isBusy}
            onClick={() => { setProductionMode('novel'); void onUpdateProject?.({ production_mode: 'novel' }); }}
            className={`rounded-lg border p-3 text-left ${productionMode === 'novel' ? 'border-[#C9A24D] bg-[#21190D]' : 'border-white/[0.10] bg-[#130C08]'}`}>
            <span className="block text-sm font-semibold text-[#F6E3A6]">Novel Mode</span>
            <span className="mt-1 block text-xs text-[#B5B9C6]">Blueprint → Novel Prose → Cinematic Metadata → Video Prompts</span>
          </button>
          <button type="button" data-testid="production-mode-direct-video" aria-pressed={productionMode === 'direct_video'} disabled={isBusy}
            onClick={() => { setProductionMode('direct_video'); void onUpdateProject?.({ production_mode: 'direct_video', process_architecture: project.process_architecture ? { ...project.process_architecture, process_02_entry_mode: 'direct_blueprint', process_02_source_snapshot: null } : undefined }); }}
            className={`rounded-lg border p-3 text-left ${productionMode === 'direct_video' ? 'border-[#C9A24D] bg-[#21190D]' : 'border-white/[0.10] bg-[#130C08]'}`}>
            <span className="block text-sm font-semibold text-[#F6E3A6]">Direct Video Mode</span>
            <span className="mt-1 block text-xs text-[#B5B9C6]">Blueprint → Cinematic Metadata → Video Prompts (skip novel generation)</span>
          </button>
        </div>
      </div>
      <div data-testid="story-creation-mode-selector" className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
        <button
          type="button"
          data-testid="mode-generate-idea"
          aria-pressed={creationMode === 'generate_ideas'}
          onClick={() => { setCreationMode('generate_ideas'); setValidationError(null); }}
          disabled={isBusy}
          className={`rounded-xl border p-3 sm:p-4 text-left transition-colors ${creationMode === 'generate_ideas' ? 'border-[#C9A24D] bg-[#21190D] ring-1 ring-[#C9A24D]/35' : 'border-white/[0.10] bg-[#1D130D] hover:border-[#C9A24D]/45'}`}
        >
          <span className="block text-sm font-semibold text-[#F6E3A6]">Generate Idea Mode</span>
          <span className="mt-1 block text-xs leading-relaxed text-[#B5B9C6]">Genre နဲ့ Creative Direction သတ်မှတ်ပြီး AI ကို Idea အသစ်ဖန်တီးခိုင်းမယ်။</span>
          <span className="mt-2 block text-[11px] text-[#E6C775]">Genre + Creative Direction လိုအပ်သည်</span>
        </button>
        <button
          type="button"
          data-testid="mode-ai-novel-creation"
          aria-pressed={creationMode === 'ai_novel_creation'}
          onClick={() => { setCreationMode('ai_novel_creation'); setValidationError(null); }}
          disabled={isBusy}
          className={`rounded-xl border p-3 sm:p-4 text-left transition-colors ${creationMode === 'ai_novel_creation' ? 'border-[#C9A24D] bg-[#21190D] ring-1 ring-[#C9A24D]/35' : 'border-white/[0.10] bg-[#1D130D] hover:border-[#C9A24D]/45'}`}
        >
          <span className="block text-sm font-semibold text-[#F6E3A6]">AI Novel Creation Mode</span>
          <span className="mt-1 block text-xs leading-relaxed text-[#B5B9C6]">Input မဖြည့်ဘဲ စနိုင်တယ်။ လိုချင်တဲ့ Preference တွေရှိမှသာ ထည့်ပါ။</span>
          <span className="mt-2 block text-[11px] text-[#86EFAC]">Input အားလုံး Optional</span>
        </button>
      </div>
      {/* 2-Column Studio Workbench (Compact Sequential Stack on Android/Mobile) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5 sm:gap-4 xl:gap-5 items-start">
        {/* Section 02 (Story Input) + Section 03 (Advanced Settings Mini Cards) + Main CTA */}
        <div className="order-2 xl:order-1 xl:col-span-5 xl:sticky xl:top-6 space-y-1.5 sm:space-y-3 min-w-0">
          <section
            data-testid="story-details-card"
            className="rounded-xl bg-[#1D130D] border border-white/[0.08] p-2.5 sm:p-4 space-y-1.5 sm:space-y-2.5 min-w-0 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
          >
            <div className="space-y-1.5 sm:space-y-2.5 min-w-0">
              {/* Full-Width Compact Story Title */}
              <div className="min-w-0">
                <label
                  htmlFor="story-title"
                  className="block text-[11px] sm:text-xs font-medium text-[#E4E4E7] mb-0.5 sm:mb-1"
                >
                  ဇာတ်လမ်းခေါင်းစဉ်
                </label>
                <StudioInput
                  id="story-title"
                  data-testid="story-title-input"
                  inputSize="sm"
                  type="text"
                  disabled={isBusy}
                  value={form.title}
                  onChange={(e) => updateField('title', e.target.value)}
                  placeholder="ဇာတ်လမ်းခေါင်းစဉ် ထည့်ပါ"
                  className="!min-h-[34px] sm:!min-h-[38px] !py-1 !px-2.5 sm:!px-3.5 !text-xs"
                />
              </div>

              {/* 2x2 Mini-Card Grid: (Row 1) Genre + Chapter Count | (Row 2) Main Theme + Per-Chapter Word Count */}
              <div className="grid grid-cols-2 gap-1.5 sm:gap-2.5 items-start min-w-0">
                {/* Row 1 Left: Genre Mini Card */}
                <div
                  data-testid="story-genre-row"
                  className="rounded-lg bg-[#150D09]/90 border border-white/[0.08] px-1.5 py-1 sm:p-2 min-w-0 space-y-0.5 sm:space-y-1"
                >
                  <label
                    htmlFor="story-genre-select"
                    className="block text-[9.5px] sm:text-[11px] font-medium text-[#E4E4E7] leading-[1.35] truncate"
                  >
                    အမျိုးအစား
                  </label>
                  <StudioSelect
                    id="story-genre-select"
                    data-testid="story-genre-select"
                    selectSize="sm"
                    disabled={isBusy}
                    value={genreSelectValue}
                    onChange={(e) => handleGenreSelectChange(e.target.value)}
                    className="!min-h-[30px] sm:!min-h-[36px] !py-0.5 !pl-2 !pr-6 !text-[11px] sm:!text-xs"
                  >
                    <option value="">အမျိုးအစား ရွေးချယ်...</option>
                    {GENRE_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                    <option value="__custom__">ကိုယ်တိုင်ရေး...</option>
                  </StudioSelect>
                  {genreSelectValue === '__custom__' && (
                    <StudioInput
                      id="story-genre-custom"
                      data-testid="story-genre-custom-input"
                      inputSize="sm"
                      type="text"
                      disabled={isBusy}
                      value={form.genre}
                      onChange={(e) => updateField('genre', e.target.value)}
                      placeholder="အမျိုးအစား ထည့်ပါ"
                      className="!min-h-[30px] sm:!min-h-[34px] !py-0.5 !px-2 !text-[11px] sm:!text-xs"
                    />
                  )}
                </div>

                {/* Row 1 Right: Chapter Count Mini Card (Default AI) */}
                <div
                  data-testid="story-chapter-count-card"
                  className="rounded-lg bg-[#150D09]/90 border border-white/[0.08] px-1.5 py-1 sm:p-2 min-w-0 space-y-0.5 sm:space-y-1"
                >
                  <label
                    htmlFor="story-chapter-count-select"
                    className="block text-[9.5px] sm:text-[11px] font-medium text-[#E4E4E7] leading-[1.35] truncate"
                  >
                    Chapter အရေအတွက်
                  </label>
                  <StudioSelect
                    id="story-chapter-count-select"
                    data-testid="story-chapter-count-select"
                    selectSize="sm"
                    disabled={isBusy}
                    value={chapterCountSelectValue}
                    onChange={(e) => handleChapterCountSelectChange(e.target.value)}
                    className="!min-h-[30px] sm:!min-h-[36px] !py-0.5 !pl-2 !pr-6 !text-[11px] sm:!text-xs"
                  >
                    <option value="ai">AI (အလိုအလျောက်)</option>
                    {CHAPTER_COUNT_OPTIONS.map((count) => (
                      <option key={count} value={String(count)}>
                        {count} ခန်း
                      </option>
                    ))}
                    <option value="__custom__">ကိုယ်တိုင်ထည့် (၂–၂၀၀)...</option>
                  </StudioSelect>
                  {chapterCountSelectValue === '__custom__' && (
                    <StudioInput
                      id="story-chapter-count-custom"
                      data-testid="story-chapter-count-custom-input"
                      inputSize="sm"
                      type="number"
                      min={2}
                      max={200}
                      disabled={isBusy}
                      value={chapterCountCustomDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setChapterCountCustomDraft(raw);
                        const parsed = Number(raw);
                        if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 200) {
                          updateField('target_chapters', Math.round(parsed));
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.max(
                          2,
                          Math.min(200, Math.round(Number(chapterCountCustomDraft) || 4))
                        );
                        setChapterCountCustomDraft(String(clamped));
                        updateField('target_chapters', clamped);
                      }}
                      placeholder="၂ - ၂၀၀ ခန်း"
                      className="tabular-nums !min-h-[30px] sm:!min-h-[34px] !py-0.5 !px-2 !text-[11px] sm:!text-xs"
                    />
                  )}
                </div>

                {/* Row 2 Left: Main Theme Mini Card */}
                <div
                  data-testid="story-theme-row"
                  className="rounded-lg bg-[#150D09]/90 border border-white/[0.08] px-1.5 py-1 sm:p-2 min-w-0 space-y-0.5 sm:space-y-1"
                >
                  <label
                    htmlFor="story-theme-select"
                    className="block text-[9.5px] sm:text-[11px] font-medium text-[#E4E4E7] leading-[1.35] truncate"
                  >
                    အဓိကအကြောင်းအရာ
                  </label>
                  <StudioSelect
                    id="story-theme-select"
                    data-testid="story-theme-select"
                    selectSize="sm"
                    disabled={isBusy}
                    value={themeSelectValue}
                    onChange={(e) => handleThemeSelectChange(e.target.value)}
                    className="!min-h-[30px] sm:!min-h-[36px] !py-0.5 !pl-2 !pr-6 !text-[11px] sm:!text-xs"
                  >
                    <option value="">အကြောင်းအရာ ရွေးချယ်...</option>
                    {THEME_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    <option value="__custom__">ကိုယ်တိုင်ရေး...</option>
                  </StudioSelect>
                  {themeSelectValue === '__custom__' && (
                    <StudioInput
                      id="story-theme-custom"
                      data-testid="story-theme-custom-input"
                      inputSize="sm"
                      type="text"
                      disabled={isBusy}
                      value={themeConstraint}
                      onChange={(e) => {
                        setThemeConstraint(e.target.value);
                        updateField('theme', e.target.value);
                      }}
                      placeholder="အကြောင်းအရာ ထည့်ပါ"
                      className="!min-h-[30px] sm:!min-h-[34px] !py-0.5 !px-2 !text-[11px] sm:!text-xs"
                    />
                  )}
                </div>

                {/* Row 2 Right: Per-Chapter Word Count Mini Card (Default AI) */}
                <div
                  data-testid="story-chapter-words-card"
                  className="rounded-lg bg-[#150D09]/90 border border-white/[0.08] px-1.5 py-1 sm:p-2 min-w-0 space-y-0.5 sm:space-y-1"
                >
                  <label
                    htmlFor="story-chapter-words-select"
                    className="block text-[9.5px] sm:text-[11px] font-medium text-[#E4E4E7] leading-[1.35] truncate"
                  >
                    တစ်ခန်းချင်း စာလုံးအရေအတွက်
                  </label>
                  <StudioSelect
                    id="story-chapter-words-select"
                    data-testid="story-chapter-words-select"
                    selectSize="sm"
                    disabled={isBusy}
                    value={chapterWordsSelectValue}
                    onChange={(e) => handleChapterWordsSelectChange(e.target.value)}
                    className="!min-h-[30px] sm:!min-h-[36px] !py-0.5 !pl-2 !pr-6 !text-[11px] sm:!text-xs"
                  >
                    <option value="ai">AI (အလိုအလျောက်)</option>
                    {CHAPTER_WORD_COUNT_OPTIONS.map((words) => (
                      <option key={words} value={String(words)}>
                        {words.toLocaleString()} လုံး
                      </option>
                    ))}
                    <option value="__custom__">ကိုယ်တိုင်ထည့်...</option>
                  </StudioSelect>
                  {chapterWordsSelectValue === '__custom__' && (
                    <StudioInput
                      id="story-chapter-words-custom"
                      data-testid="story-chapter-words-custom-input"
                      inputSize="sm"
                      type="number"
                      min={300}
                      max={10000}
                      step={100}
                      disabled={isBusy}
                      value={chapterWordsCustomDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setChapterWordsCustomDraft(raw);
                        const parsed = Number(raw);
                        if (Number.isFinite(parsed) && parsed >= 300 && parsed <= 10000) {
                          const words = Math.round(parsed);
                          setStudioConfig((prevCfg) => ({
                            ...prevCfg,
                            writing_structure: {
                              ...prevCfg.writing_structure,
                              chapter_word_count: words,
                              custom_chapter_length: `တစ်ခန်းလျှင် စာလုံး ${words} ခန့်`,
                            },
                            field_sources: setFieldSource(
                              prevCfg,
                              'writing_structure.chapter_word_count',
                              'user'
                            ),
                          }));
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.max(
                          300,
                          Math.min(10000, Math.round(Number(chapterWordsCustomDraft) || 1500))
                        );
                        setChapterWordsCustomDraft(String(clamped));
                        setStudioConfig((prevCfg) => ({
                          ...prevCfg,
                          writing_structure: {
                            ...prevCfg.writing_structure,
                            chapter_word_count: clamped,
                            custom_chapter_length: `တစ်ခန်းလျှင် စာလုံး ${clamped} ခန့်`,
                          },
                          field_sources: setFieldSource(
                            prevCfg,
                            'writing_structure.chapter_word_count',
                            'user'
                          ),
                        }));
                      }}
                      placeholder="၃၀၀ - ၁၀၀၀၀ လုံး"
                      className="tabular-nums !min-h-[30px] sm:!min-h-[34px] !py-0.5 !px-2 !text-[11px] sm:!text-xs"
                    />
                  )}
                </div>
              </div>

              {/* Compact Main Story Summary */}
              <div className="flex flex-col min-w-0">
                <label
                  htmlFor="creative-direction"
                  className="block text-[11px] sm:text-xs font-medium text-[#E4E4E7] mb-0.5 sm:mb-1"
                >
                  Creative Direction (ဇာတ်လမ်းဖန်တီးမှု ဦးတည်ချက်)
                  {creationMode === 'generate_ideas' ? (
                    <span className="ml-1 text-[#FCA5A5]">*</span>
                  ) : (
                    <span className="ml-1 text-[#A1A1AA]">(Optional)</span>
                  )}
                </label>
                <StudioTextarea
                  id="creative-direction"
                  data-testid="creative-direction-input"
                  rows={2}
                  autoExpand
                  disabled={isBusy}
                  value={form.creative_direction ?? ''}
                  onChange={(e) => updateField('creative_direction', e.target.value)}
                  placeholder={creationMode === "generate_ideas" ? "ဘယ်လိုဇာတ်လမ်းမျိုး ဖန်တီးစေချင်လဲ။ ဥပမာ - မှောင်မိုက်တဲ့ Fantasy ကမ္ဘာထဲက သစ္စာဖောက်မှုနဲ့ ရင်ဆိုင်ရတဲ့ ဇာတ်လမ်း..." : "မဖြည့်လည်းရပါတယ်။ လိုချင်တဲ့ ဇာတ်လမ်းဦးတည်ချက်ရှိရင်သာ ရေးပါ။"}
                  className="prose-burmese !py-1.5 sm:!py-2.5 !px-2.5 sm:!px-3.5 text-[12px] sm:text-[13.5px] leading-[1.48] sm:leading-[1.68] resize-none overflow-hidden min-h-[52px] sm:min-h-[114px]"
                />
              </div>
            </div>
          </section>

          {/* Section 03 — Advanced Settings Five Compact Mini Button Cards */}
          <MyOwnStoryStudio
            storyInput={form}
            config={studioConfig}
            isBusy={isBusy}
            wizardMode
            defaultCollapsedAll
            embedded
            compactMiniCards
            onChangeConfig={(nextCfg, syncedInput) => {
              setStudioConfig(nextCfg);
              const isChapUser = nextCfg.field_sources['writing_structure.chapter_count'] === 'user';
              const nextChap = Number(
                syncedInput?.target_chapters ?? nextCfg.writing_structure.custom_chapter_count ?? 4
              );
              setChapterCountCustomMode(
                isChapUser &&
                  !CHAPTER_COUNT_OPTIONS.includes(
                    nextChap as (typeof CHAPTER_COUNT_OPTIONS)[number]
                  )
              );
              setChapterCountCustomDraft(String(nextChap));

              const isWordsUser =
                nextCfg.field_sources['writing_structure.chapter_word_count'] === 'user';
              const nextWc = nextCfg.writing_structure.chapter_word_count;
              setChapterWordsCustomMode(
                isWordsUser &&
                  nextWc != null &&
                  !CHAPTER_WORD_COUNT_OPTIONS.includes(
                    nextWc as (typeof CHAPTER_WORD_COUNT_OPTIONS)[number]
                  )
              );
              setChapterWordsCustomDraft(String(nextWc ?? 1500));

              if (syncedInput) {
                setForm(syncedInput);
                const rawTheme = (syncedInput.theme || '').trim();
                const matchedTheme = THEME_OPTIONS.find(
                  (t) => t.toLowerCase() === rawTheme.toLowerCase()
                );
                setThemeConstraint(matchedTheme ?? rawTheme);
                setThemeCustomMode(Boolean(rawTheme) && !matchedTheme);
                setGenreCustomMode(
                  Boolean(syncedInput.genre.trim()) &&
                    !GENRE_OPTIONS.some(
                      (g) => g.toLowerCase() === syncedInput.genre.trim().toLowerCase()
                    )
                );
              }
            }}
            onSaveDraft={async (nextInput, nextCfg) => {
              await handleSaveDraft(nextInput, nextCfg);
            }}
            onStartProduction={async (nextInput, nextCfg) => {
              const inputValidationError = validateIdeaGenerationInput(creationMode, nextInput);
              if (inputValidationError) {
                setValidationError(inputValidationError);
                return;
              }
              if (!selectedIdea) {
                setValidationError('Story Outline သို့ မသွားမီ AI ဖန်တီးထားသော Story Idea ကို ရွေးချယ်ပါ။');
                return;
              }
              const filtered = filterNovelWritingInputs(nextInput, nextCfg, selectedIdea);
              const proceed = onProceedToOutline ?? onRunAutomatedPipeline;
              await proceed({
                inputMode: creationMode,
                selectedIdeaId: selectedIdea?.idea_id,
                topicHint: filtered.storyInput.title || filtered.storyInput.raw_idea,
                storyInput: filtered.storyInput,
                myOwnStoryConfig: filtered.myOwnStoryConfig ?? nextCfg,
              });
            }}
          />

          {approvedCanon && (
            <StudioNotice
              tone="info"
              role="status"
              testId="input-approved-canon-notice"
              icon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
            >
              Approved Story Blueprint (VER {approvedCanon.version_number}) ရှိနေပါသည်။ ဇာတ်လမ်းအခြေခံ ပြင်ဆင်မှုများသည် မူလ Canon ကို အလိုအလျောက် မဖျက်ပါ — ပြောင်းလဲမှုများကို Outline နှင့် Blueprint တွင် ပြန်လည်သုံးသပ်နိုင်ပါသည်။
            </StudioNotice>
          )}

          {validationError && (
            <StudioNotice
              tone="error"
              role="alert"
              testId="story-input-validation-error"
              icon={<AlertCircle className="w-4 h-4 shrink-0" />}
            >
              {validationError}
            </StudioNotice>
          )}

          {/* Main Generate Button */}
          <StudioButton
            variant="primary"
            size="lg"
            loading={isBusy && ideaGenState === 'idle'}
            data-testid="generate-complete-novel-btn"
            onClick={() => void handleGenerateCompleteNovel()}
            disabled={isBusy}
            className="w-full !min-h-[42px] sm:!min-h-[48px] !py-2 text-[13px] sm:text-sm font-semibold shadow-[0_8px_24px_rgba(201,162,77,0.22)]"
            leftIcon={<BookOpen className="w-4 h-4" strokeWidth={2} />}
          >
            Story Outline သို့ ဆက်သွားမည်
          </StudioButton>
        </div>

        {/* Section 01 — Unified Single-Card AI Story Idea Generator (State A: Generate / State B: Results) */}
        <div className="order-1 xl:order-2 xl:col-span-7 space-y-0 xl:space-y-3 min-w-0">
          <section
            data-testid="generate-idea-unified-card"
            data-card-state={effectiveCardState}
            className={`rounded-xl bg-gradient-to-br from-[#16130D] via-[#1D130D] to-[#19100B] border border-[#C9A24D]/35 flex flex-col justify-between studio-prose-enter studio-motion-safe shadow-[inset_0_1px_0_rgba(230,199,117,0.12),0_12px_32px_rgba(0,0,0,0.36)] sm:h-auto sm:min-h-[172px] min-w-0 ${
              effectiveCardState === 'results'
                ? 'min-h-[156px] h-auto px-2.5 py-2 sm:p-5 gap-1.5 sm:gap-3'
                : genreSelectValue === '__custom__' || themeSelectValue === '__custom__'
                ? 'min-h-[156px] h-auto px-2.5 py-2 sm:p-5 gap-1.5 sm:gap-3'
                : 'h-[156px] px-2.5 py-1.5 sm:p-5 gap-1.5 sm:gap-3'
            }`}
          >
            {effectiveCardState === 'generate' ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-[#C9A24D]/15 pb-1 sm:pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#1D180E] border border-[#C9A24D]/45 flex items-center justify-center text-[#E6C775] shrink-0">
                      <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5" strokeWidth={1.75} />
                    </span>
                    <label
                      htmlFor="generate-ideas-btn"
                      className="block text-[12.5px] sm:text-[14.5px] font-semibold text-[#F8EBCA] leading-tight truncate"
                    >
                      {creationMode === 'ai_novel_creation' ? 'AI Novel Idea ဖန်တီးရန်' : 'AI စိတ်ကူးထုတ်ရန်'}
                    </label>
                  </div>

                  {visibleIdeas.length > 0 && ideaGenState !== 'generating' && (
                    <button
                      type="button"
                      data-testid="switch-to-idea-results-btn"
                      onClick={() => setRequestedCardState('results')}
                      className="min-h-[22px] sm:min-h-[24px] px-1.5 py-0.5 rounded border border-[#C9A24D]/35 bg-[#1B160B] hover:bg-[#251E10] text-[10px] sm:text-[11px] font-medium text-[#E6C775] whitespace-nowrap transition-colors shrink-0"
                    >
                      ရလဒ် ({visibleIdeas.length})
                    </button>
                  )}
                </div>

                {ideaGenState === 'generating' ? (
                  <div className="flex-1 flex items-center min-h-0">
                    <StudioLoadingState
                      label="ဇာတ်လမ်းစိတ်ကူး ဖန်တီးနေသည်..."
                      detail="မြန်မာဝတ္ထုစိတ်ကူးများ ပြင်ဆင်နေပါသည်။"
                      className="w-full !py-2 !px-3"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <p className="text-[10px] sm:text-xs text-[#B5B9C6] leading-relaxed">
                      {creationMode === 'ai_novel_creation'
                        ? 'AI က Idea အသစ်ကို ဖန်တီးပြီး အလိုအလျောက်ရွေးချယ်ပေးမည်။ Genre၊ Theme နှင့် အခြား Preference များကို မဖြည့်လည်း ရသည်။'
                        : 'ဘယ်ဘက်ရှိ Genre၊ Theme နှင့် Creative Direction ကို အသုံးပြုပြီး Idea တစ်ခု ဖန်တီးမည်။'}
                    </p>
                    <StudioButton
                      variant="primary"
                      size="sm"
                      loading={false}
                      data-testid="generate-ideas-btn"
                      onClick={() => void handleTriggerGenerateIdea(false)}
                      disabled={isBusy || isIdeaGenerating}
                      className="w-full sm:w-auto shrink-0 !min-h-[34px] sm:!min-h-[38px] !px-3 sm:!px-4.5 !py-1 !text-xs ring-2 ring-[#FDE68A]/60 shadow-[0_0_20px_rgba(201,162,77,0.35)] font-semibold"
                      leftIcon={<Sparkles className="w-3.5 h-3.5 text-[#130C08]" strokeWidth={1.9} />}
                    >
                      {creationMode === 'ai_novel_creation' ? 'AI နဲ့ Idea ဖန်တီးမည်' : 'စိတ်ကူးထုတ်မည်'}
                    </StudioButton>
                  </div>
                )}
              </>
            ) : (
              <div
                data-testid="generated-ideas-section"
                aria-label="ထုတ်လုပ်ပြီး ဇာတ်လမ်းစိတ်ကူးများ"
                aria-busy={ideaGenState === 'regenerating'}
                className="flex-1 flex flex-col justify-between gap-1.5 sm:gap-2.5 min-w-0 min-h-0"
              >
                {/* Result State Header inside the SAME card */}
                <div className="flex items-center justify-between gap-1.5 pb-1 sm:pb-2 border-b border-[#C9A24D]/15 shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
                    <h2 className="text-[11px] sm:text-xs font-semibold text-[#DFC070] tabular-nums truncate">
                      <span className="sm:hidden">စိတ်ကူး ({visibleIdeas.length})</span>
                      <span className="hidden sm:inline">ရွေးချယ်နိုင်သော စိတ်ကူး ({visibleIdeas.length})</span>
                    </h2>
                  </div>

                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid="switch-to-idea-generator-btn"
                      disabled={isIdeaGenerating}
                      onClick={() => setRequestedCardState('generate')}
                      className="min-h-[24px] sm:min-h-[28px] px-1.5 sm:px-2 py-0.5 rounded-md border border-white/[0.1] bg-[#150D09] hover:border-[#C9A24D]/45 text-[10px] sm:text-[11px] font-medium text-[#B5B9C6] hover:text-[#F6E3A6] whitespace-nowrap transition-colors disabled:opacity-50"
                    >
                      Genre / Theme
                    </button>

                    <StudioButton
                      variant="ghost"
                      size="sm"
                      loading={ideaGenState === 'regenerating'}
                      data-testid="regenerate-ideas-btn"
                      onClick={() => void handleTriggerGenerateIdea(true)}
                      disabled={isIdeaGenerating}
                      className="!min-h-[24px] sm:!min-h-[28px] !px-2 sm:!px-2.5 !py-0.5 !text-[10px] sm:!text-xs text-[#ECCE82] hover:bg-white/[0.06] border border-[#C9A24D]/30 bg-[#1A160D]/70"
                      leftIcon={<RefreshCw className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
                    >
                      အသစ်ပြန်ထုတ်မည်
                    </StudioButton>
                  </div>
                </div>

                {/* Generated Idea Card (Auto-expands cleanly with content length) */}
                <div
                  className={`grid flex-1 min-h-0 gap-1.5 sm:gap-3 items-stretch ${
                    visibleIdeas.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                  } ${ideaGenState === 'regenerating' ? 'opacity-65 pointer-events-none transition-opacity' : ''}`}
                >
                  {visibleIdeas.map((idea, index) => {
                    const isSelected = selectedIdea?.idea_id === idea.idea_id;
                    const synopsisText = idea.short_synopsis?.trim() || idea.core_premise?.trim() || '';
                    const ideaIndexLabel = String(index + 1).padStart(2, '0');
                    return (
                      <button
                        key={idea.idea_id}
                        type="button"
                        data-testid={`idea-card-${idea.idea_id}`}
                        data-selected={isSelected ? 'true' : 'false'}
                        aria-pressed={isSelected}
                        disabled={isBusy || isIdeaGenerating}
                        onClick={() => handleSelectIdea(idea)}
                        className={`relative group w-full flex flex-col justify-between text-left rounded-lg sm:rounded-xl border px-2.5 py-1.5 sm:p-3.5 transition-all duration-150 min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-55 ${
                          isSelected
                            ? 'bg-[#17140D] border-[#C9A24D]/85 shadow-[0_8px_24px_rgba(201,162,77,0.14)] ring-1 ring-[#C9A24D]/35'
                            : 'bg-[#150D09] sm:bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45 hover:bg-[#261811]'
                        }`}
                      >
                        <div className="space-y-1 sm:space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <p className="text-[9.5px] sm:text-[11px] font-mono text-[#8E93A2] leading-snug break-words min-w-0">
                              <span className={isSelected ? 'text-[#E6C775] font-semibold' : 'text-[#DFC070]/85'}>
                                {ideaIndexLabel}
                              </span>
                              {idea.genre && (
                                <>
                                  <span className="mx-1 text-white/25" aria-hidden="true">·</span>
                                  <span>{idea.genre}</span>
                                </>
                              )}
                            </p>

                            <span
                              className={`inline-flex items-center gap-0.5 sm:gap-1 text-[9.5px] sm:text-[11px] leading-none font-medium shrink-0 whitespace-nowrap ${
                                isSelected
                                  ? 'text-[#4ADE80]'
                                  : 'text-[#8E93A2] group-hover:text-[#E6C775] transition-colors'
                              }`}
                            >
                              {isSelected && <CheckCircle2 className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 shrink-0" strokeWidth={2} />}
                              <span>{isSelected ? 'ရွေးပြီး' : 'ရွေးရန်'}</span>
                            </span>
                          </div>

                          <h3
                            className={`font-serif text-[12px] sm:text-[16px] font-semibold leading-[1.45] sm:leading-snug break-words ${
                              isSelected ? 'text-[#F6E3A6]' : 'text-[#F6F1E7]'
                            }`}
                          >
                            {idea.title}
                          </h3>

                          {synopsisText && (
                            <p className="font-sans sm:font-serif text-[10.5px] sm:text-[13px] text-[#CECBC4] leading-[1.62] sm:leading-[1.65] tracking-[0.01em] whitespace-pre-line break-words">
                              {synopsisText}
                            </p>
                          )}
                        </div>

                        {idea.unique_hook && (
                          <p className="mt-1 sm:mt-2 pt-1 sm:pt-2 border-t border-white/[0.06] text-[10px] sm:text-[11.5px] text-[#A4A19A] leading-[1.52] sm:leading-snug break-words">
                            <span className="text-[#E6C775] font-medium">ဆွဲဆောင်ချက်:</span>{' '}
                            {idea.unique_hook}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Confirmation modal before applying dirty Step 01 edits when an approved Blueprint canon exists */}
      <StudioModal
        isOpen={Boolean(pendingCanonAction)}
        onClose={() => setPendingCanonAction(null)}
        titleId="input-canon-confirm-title"
        title="Approved Story Canon ရှိနေပါသည်"
        testId="input-canon-confirm-modal"
        maxWidthClass="max-w-md"
        footer={
          <div className="flex items-center justify-end gap-2.5 w-full">
            <StudioButton
              variant="secondary"
              size="sm"
              data-testid="input-canon-confirm-cancel-btn"
              onClick={() => setPendingCanonAction(null)}
            >
              မလုပ်တော့ပါ
            </StudioButton>
            <StudioButton
              variant="primary"
              size="sm"
              data-testid="input-canon-confirm-proceed-btn"
              onClick={() => {
                const action = pendingCanonAction;
                setPendingCanonAction(null);
                if (!action) return;
                if (action.type === 'save_draft') {
                  void executeSaveDraft(action.overrideInput, action.overrideConfig);
                } else {
                  void executeGenerateCompleteNovel();
                }
              }}
            >
              သိမ်း၍ ဆက်လုပ်မည်
            </StudioButton>
          </div>
        }
      >
        <div className="p-5 sm:p-6">
          <p className="text-xs sm:text-sm text-[#B5B9C6] leading-relaxed">
            ဤပရောဂျက်တွင် အတည်ပြုပြီးသား Story Blueprint (VER {approvedCanon?.version_number ?? 1}) ရှိနေပါသည်။ ပြင်ဆင်ထားသော ဇာတ်လမ်းအချက်အလက်များကို သိမ်းဆည်း၍ ဆက်လက်လုပ်ဆောင်မည်လား။ (မူလ Canon ကို မဖျက်ဘဲ ထိန်းသိမ်းထားပါမည်။)
          </p>
        </div>
      </StudioModal>
    </div>
  );
};
