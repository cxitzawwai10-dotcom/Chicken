import { extractWritingPreferences } from './storyStudioConfig';
import type {
  MyOwnStoryConfig,
  NovelProject,
  StoryCreationMode,
  StoryIdeaItem,
  StoryInputForm,
  WritingPreferences,
} from './types';

export type WizardStepNumber = 1 | 2 | 3 | 4 | 5;

export interface WizardStepMeta {
  step: WizardStepNumber;
  shortLabel: string;
  title: string;
  instruction: string;
  whatHappensNext: string;
  optional?: boolean;
}

export const WIZARD_STEPS: Record<WizardStepNumber, WizardStepMeta> = {
  1: {
    step: 1,
    shortLabel: 'Method',
    title: 'Choose Story Creation Method',
    instruction:
      'Choose one of the two ways below to start your Burmese novel. You can return here anytime without losing saved work.',
    whatHappensNext:
      'Opens the dedicated input workspace for the creation method you selected.',
  },
  2: {
    step: 2,
    shortLabel: 'Story Input',
    title: 'Provide or Generate Your Story',
    instruction:
      'Complete the essential story details for your selected method before moving to optional styling and configuration.',
    whatHappensNext:
      'Advances to optional Story & Visual Style Configuration (Step 03), keeping all entered data intact.',
  },
  3: {
    step: 3,
    shortLabel: 'Configure',
    title: 'Story Configuration (Optional)',
    instruction:
      'Optionally customize your Visual Style and Advanced Story Settings, or click Continue right away to use smart defaults.',
    whatHappensNext:
      'Opens the final Review & Confirm summary (Step 04) before starting novel creation.',
    optional: true,
  },
  4: {
    step: 4,
    shortLabel: 'Review',
    title: 'Review & Confirm Story Blueprint',
    instruction:
      'Check your collected story details, preview the Story Bible or run AI Auto Configure if helpful, and confirm approval requirements.',
    whatHappensNext:
      'Unlocks Step 05 where you choose when to launch Process 01 Novel Creation.',
  },
  5: {
    step: 5,
    shortLabel: 'Start',
    title: 'Start Novel Creation',
    instruction:
      'Launch Process 01 when you are ready, save your draft to continue later, or build your Story Bible & Outline first.',
    whatHappensNext:
      'Starts Process 01 to automatically generate Story Bible, Chapter Outline, and the complete Burmese novel for your single Complete Novel Approval.',
  },
};

export const ACTIVE_NOVEL_INPUT_MODE_IDS: Array<Extract<StoryCreationMode, 'generate_ideas' | 'ai_novel_creation'>> = [
  'generate_ideas',
  'ai_novel_creation',
];

export interface NovelInputModeInfo {
  id: StoryCreationMode;
  optionLetter: 'A' | 'B' | 'C';
  title: string;
  burmeseTitle: string;
  englishLabel: string;
  shortExplanation: string;
  whatItDoes: string;
  whatUserProvides: string;
  whatHappensAfter: string;
  flowSummary: [string, string, string];
}

export const NOVEL_INPUT_MODES: Record<StoryCreationMode, NovelInputModeInfo> = {
  generate_ideas: {
    id: 'generate_ideas',
    optionLetter: 'A',
    title: 'Generate a New Story with AI',
    burmeseTitle: 'AI နဲ့ ဇာတ်လမ်းစိတ်ကူးအသစ် ဖန်တီးမယ်',
    englishLabel: 'Generate Ideas Mode',
    shortExplanation:
      'Set a genre and creative direction; AI creates one fresh story idea that you can review before continuing.',
    whatItDoes:
      'Generates Burmese novel ideas with AI, develops a Story Concept, and automatically generates your Story Bible, Chapter Outline, and complete novel.',
    whatUserProvides:
      'Genre and creative direction are required. Theme, setting, tone, characters, and other preferences are optional.',
    whatHappensAfter:
      'Creates selectable story idea cards, seeds a Story Concept, and advances directly into Complete Novel Generation.',
    flowSummary: ['Direction & Preferences', 'Pick Story Idea', 'Generate Complete Novel'],
  },
  ai_novel_creation: {
    id: 'ai_novel_creation',
    optionLetter: 'B',
    title: 'Create a Novel with AI',
    burmeseTitle: 'AI ကို ဝတ္ထုတစ်ပုဒ်လုံး ဖန်တီးခိုင်းမယ်',
    englishLabel: 'AI Novel Creation Mode',
    shortExplanation:
      'Leave every preference blank or add a few optional preferences; AI creates the story idea and develops the shared story data.',
    whatItDoes:
      'AI creates a fresh story idea from optional preferences, then carries the generated story data through Outline, Blueprint, and Novel Generation.',
    whatUserProvides:
      'Nothing is required. Genre, mood, setting, length, and content boundaries are optional.',
    whatHappensAfter:
      'AI generates and selects a story idea, then continues through the shared Story Outline, Story Blueprint, and Novel Generation workflow.',
    flowSummary: ['Optional Preferences', 'AI Creates Story Idea', 'Continue to Novel'],
  },
  manual_story: {
    id: 'manual_story',
    optionLetter: 'B',
    title: 'Write / Provide My Own Story',
    burmeseTitle: 'ကိုယ်ပိုင်ဇာတ်လမ်း ရေးထည့်မယ်',
    englishLabel: 'My Own Story Mode',
    shortExplanation:
      'Write your own Burmese or English story description, characters, setting, and chapter plan.',
    whatItDoes:
      'Transforms your own story premise and optional world/character specs into a complete Story Bible and novel.',
    whatUserProvides:
      'Your main story description (required) plus optional title, genre, setting, and chapter count.',
    whatHappensAfter:
      'Proceeds to optional advanced story & visual customization, Story Bible preview, and Process 01.',
    flowSummary: ['Main Story Description', 'Optional Studio Settings', 'Review & Launch'],
  },
  chatgpt_assistant: {
    id: 'chatgpt_assistant',
    optionLetter: 'C',
    title: 'Import an Existing Structured Story',
    burmeseTitle: 'ChatGPT က ဖန်တီးထားတဲ့ ဇာတ်လမ်းကို ထည့်မယ်',
    englishLabel: 'ChatGPT Assistant / Import Mode',
    shortExplanation:
      'Follow the ChatGPT prompt guide or upload a structured .txt story export for review and confirmation.',
    whatItDoes:
      'Imports a structured .txt story created with ChatGPT after validating and previewing every parsed section.',
    whatUserProvides:
      'Animation Type selection, Part 1 & Part 2 prompts in ChatGPT, and the exported .txt story file.',
    whatHappensAfter:
      'Displays a full pre-import summary (title, chapters, characters, locations) for confirmation before continuing.',
    flowSummary: ['Select Animation Type', 'Copy Prompts & Upload .txt', 'Preview & Confirm Import'],
  },
};

export function validateIdeaGenerationInput(
  mode: StoryCreationMode,
  input: Partial<StoryInputForm>
): string | null {
  if (mode !== 'generate_ideas') return null;
  if (!(input.genre ?? '').trim()) {
    return 'Generate Idea Mode တွင် Genre ကို မဖြစ်မနေ ရွေးချယ်ပါ။';
  }
  if (!(input.creative_direction ?? '').trim()) {
    return 'Generate Idea Mode တွင် Creative Direction ကို မဖြစ်မနေ ဖြည့်ပါ။';
  }
  return null;
}

export function combineCreativeDirectionHint(
  topicFocus: string,
  genreConstraints: string,
  themeFocus: string
): string {
  const parts: string[] = [];
  const topic = topicFocus.trim();
  const genre = genreConstraints.trim();
  const theme = themeFocus.trim();
  if (topic) parts.push(topic);
  if (genre) parts.push(`Genre: ${genre}`);
  if (theme) parts.push(`Theme: ${theme}`);
  return parts.join(' | ');
}

export function buildStoryDescriptionFromIdea(idea: StoryIdeaItem): string {
  const parts: string[] = [];
  const synopsis = idea.short_synopsis?.trim() ?? '';
  const premise = idea.core_premise?.trim() ?? '';

  if (synopsis && premise && synopsis !== premise) {
    parts.push(synopsis);
    if (!premise.includes(synopsis)) {
      parts.push(premise);
    }
  } else if (premise || synopsis) {
    parts.push(premise || synopsis);
  }

  const details: string[] = [];
  if (idea.setting_and_era?.trim()) {
    details.push(`နေရာနှင့် ခေတ်ကာလ: ${idea.setting_and_era.trim()}`);
  }
  if (idea.main_character_concept?.trim()) {
    details.push(`အဓိကဇာတ်ကောင်: ${idea.main_character_concept.trim()}`);
  }
  if (idea.central_conflict?.trim()) {
    details.push(`အဓိကပဋိပက္ခ: ${idea.central_conflict.trim()}`);
  }
  if (details.length > 0) {
    parts.push(details.join('\n'));
  }

  return parts.join('\n\n').trim();
}

export interface WizardGateResult {
  canAdvance: boolean;
  validationMessage: string | null;
  fieldTarget?: 'raw_idea' | 'ideas' | 'concept' | 'chatgpt_import' | 'review';
}

export function validateWizardStepAdvance(params: {
  step: WizardStepNumber;
  mode: StoryCreationMode;
  project: NovelProject;
  form: StoryInputForm;
  hasPendingChatGptReview: boolean;
  reviewConfirmed: boolean;
}): WizardGateResult {
  const { step, mode, project, form, hasPendingChatGptReview, reviewConfirmed } = params;

  if (step === 1) {
    return { canAdvance: true, validationMessage: null };
  }

  if (step === 2) {
    if (mode === 'generate_ideas' || mode === 'ai_novel_creation') {
      const hasIdeas = project.novel_ideas.length > 0;
      const conceptSummary = project.story_concept.concept_summary.trim();
      const hasLegacyOrManualArch = Boolean(project.story_bible.premise.trim());
      const hasRawIdea = Boolean(form.raw_idea.trim() || project.story_input.raw_idea.trim());

      if (!hasIdeas && !conceptSummary && !hasLegacyOrManualArch && !hasRawIdea) {
        return {
          canAdvance: false,
          fieldTarget: 'ideas',
          validationMessage:
            'Generate AI story ideas first and pick an idea to create your Story Concept before continuing.',
        };
      }
      if (hasIdeas && !conceptSummary && !hasLegacyOrManualArch && !hasRawIdea) {
        return {
          canAdvance: false,
          fieldTarget: 'ideas',
          validationMessage:
            'Select one of your generated story ideas to create your Story Concept before continuing.',
        };
      }
      return { canAdvance: true, validationMessage: null };
    }

    if (mode === 'manual_story') {
      if (!form.raw_idea.trim()) {
        return {
          canAdvance: false,
          fieldTarget: 'raw_idea',
          validationMessage:
            'Please write your main story description before continuing to configuration.',
        };
      }
      return { canAdvance: true, validationMessage: null };
    }

    // chatgpt_assistant
    if (hasPendingChatGptReview) {
      return {
        canAdvance: false,
        fieldTarget: 'chatgpt_import',
        validationMessage:
          'You have an unconfirmed import preview open. Review the parsed summary and click "Confirm Import" before continuing.',
      };
    }
    if (project.chatgpt_import?.confirmation_status !== 'confirmed') {
      return {
        canAdvance: false,
        fieldTarget: 'chatgpt_import',
        validationMessage:
          'Upload and confirm a structured .txt story file before continuing.',
      };
    }
    return { canAdvance: true, validationMessage: null };
  }

  if (step === 3) {
    // Step 3 (Story Configuration) is strictly optional and never blocks proceeding.
    return { canAdvance: true, validationMessage: null };
  }

  if (step === 4) {
    if (!reviewConfirmed) {
      return {
        canAdvance: false,
        fieldTarget: 'review',
        validationMessage:
          'Confirm that you have reviewed your story details and workflow approval requirements to continue.',
      };
    }
    return { canAdvance: true, validationMessage: null };
  }

  return { canAdvance: true, validationMessage: null };
}

export function getMaxReachableWizardStep(params: {
  mode: StoryCreationMode;
  project: NovelProject;
  form: StoryInputForm;
  hasPendingChatGptReview: boolean;
  reviewConfirmed: boolean;
}): WizardStepNumber {
  const step2Gate = validateWizardStepAdvance({
    step: 2,
    mode: params.mode,
    project: params.project,
    form: params.form,
    hasPendingChatGptReview: params.hasPendingChatGptReview,
    reviewConfirmed: params.reviewConfirmed,
  });
  if (!step2Gate.canAdvance) return 2;
  if (params.reviewConfirmed) return 5;
  return 4;
}

export interface WizardApprovalSummary {
  storyConceptStatusLabel: string;
  storyConceptApproved: boolean;
  storyBibleStatusLabel: string;
  storyBibleApproved: boolean;
  canBuildArchitectureManually: boolean;
  novelWritingUnlocked: boolean;
}

export function deriveWizardApprovalSummary(project: NovelProject): WizardApprovalSummary {
  const hasConcept = Boolean(
    project.story_concept.concept_summary.trim() || project.story_input.raw_idea.trim()
  );
  const conceptApproved = hasConcept;

  const storyConceptStatusLabel = hasConcept
    ? 'Ready (No Approval Gate Required)'
    : 'Not Generated Yet';

  const hasBible = Boolean(project.story_bible.premise.trim());
  const completeApproved = project.complete_novel_review.approval_status === 'approved';

  const storyBibleStatusLabel = completeApproved
    ? 'Included in Approved Novel Snapshot'
    : hasBible
    ? 'Built Automatically (Single Approval After Complete Novel)'
    : 'Generated Automatically During Process 01';

  return {
    storyConceptStatusLabel,
    storyConceptApproved: conceptApproved,
    storyBibleStatusLabel,
    storyBibleApproved: Boolean(hasBible || completeApproved),
    canBuildArchitectureManually: Boolean(
      hasConcept || project.input_profile || project.story_input.raw_idea.trim()
    ),
    novelWritingUnlocked: true,
  };
}

export function deriveStepContext(params: {
  step: WizardStepNumber;
  mode: StoryCreationMode;
  project: NovelProject;
}): WizardStepMeta {
  const base = WIZARD_STEPS[params.step];
  if (params.step !== 2) return base;

  if (params.mode === 'generate_ideas' || params.mode === 'ai_novel_creation') {
    const hasIdeas = params.project.novel_ideas.length > 0;
    const hasConcept = Boolean(params.project.story_concept.concept_summary.trim());
    return {
      ...base,
      title: params.mode === 'ai_novel_creation' ? 'Create a Novel with AI' : 'Generate a New Story with AI',
      instruction: hasConcept
        ? 'Your Story Concept is ready. Review or refine it below, then continue to optional Story Configuration.'
        : hasIdeas
        ? 'Select an idea card to seed your Story Concept, then continue into Complete Novel Generation.'
        : params.mode === 'ai_novel_creation'
        ? 'Optionally add preferences, or leave everything blank and let AI create a fresh story idea.'
        : 'Enter a genre and creative direction, then generate a new AI story idea.',
      whatHappensNext:
        'Step 03 lets you configure optional visual and writing styles before Process 01 generates the complete novel for your single approval.',
    };
  }

  if (params.mode === 'manual_story') {
    return {
      ...base,
      title: 'Write Your Own Story',
      instruction:
        'Enter your main story description below. Title, genre, setting, and chapter count help shape the Story Bible.',
      whatHappensNext:
        'Advances to Step 03 where optional Story & Visual Style settings live (you can skip with defaults).',
    };
  }

  return {
    ...base,
    title: 'Import a Structured Story',
    instruction:
      'Choose an Animation Type, generate prompts for ChatGPT if needed, upload your .txt file, and confirm the parsed summary.',
    whatHappensNext:
      'Once import is confirmed, Step 03 lets you refine optional visual/creative settings before final review.',
  };
}

export interface FilteredNovelWritingInputs {
  storyInput: StoryInputForm;
  myOwnStoryConfig?: MyOwnStoryConfig;
  writingPreferences?: WritingPreferences;
  targetChapterLengthWords?: number | null;
  hasCoreIdeaOrSelection: boolean;
}

/**
 * Filters and normalizes ONLY the inputs genuinely required for Novel Writing (Process 01),
 * stripping unused visual/cinematic properties and redundant duplicate whitespace/entries.
 */
export function filterNovelWritingInputs(
  rawInput: Partial<StoryInputForm>,
  rawConfig?: MyOwnStoryConfig | null,
  selectedIdea?: StoryIdeaItem | null
): FilteredNovelWritingInputs {
  const cleanStr = (val: unknown): string => (typeof val === 'string' ? val.trim() : '');
  const lang =
    rawInput.language === 'english' || rawInput.language === 'myanmar_english'
      ? rawInput.language
      : 'myanmar';
  const rawChapters = Number(
    rawInput.target_chapters ?? rawConfig?.writing_structure?.custom_chapter_count ?? 4
  );
  const targetChapters = Math.max(2, Math.min(200, Number.isFinite(rawChapters) ? rawChapters : 4));

  const title = cleanStr(rawInput.title) || cleanStr(selectedIdea?.title);
  const genre = cleanStr(rawInput.genre) || cleanStr(selectedIdea?.genre);
  const rawIdea =
    cleanStr(rawInput.raw_idea) ||
    (selectedIdea ? buildStoryDescriptionFromIdea(selectedIdea) : '');
  const theme = cleanStr(rawInput.theme) || cleanStr(selectedIdea?.main_theme);
  const settingAndEra = cleanStr(rawInput.setting_and_era) || cleanStr(selectedIdea?.setting_and_era);
  const mainCharacters =
    cleanStr(rawInput.main_characters) || cleanStr(selectedIdea?.main_character_concept);
  const centralConflict =
    cleanStr(rawInput.central_conflict) || cleanStr(selectedIdea?.central_conflict);
  const plannedEnding = cleanStr(rawInput.planned_ending) || cleanStr(selectedIdea?.planned_ending);

  const storyInput: StoryInputForm = {
    title,
    raw_idea: rawIdea,
    creative_direction: cleanStr(rawInput.creative_direction),
    genre,
    setting_and_era: settingAndEra,
    main_characters: mainCharacters,
    central_conflict: centralConflict,
    tone_and_pov: cleanStr(rawInput.tone_and_pov),
    theme,
    target_audience: cleanStr(rawInput.target_audience),
    language: lang,
    planned_ending: plannedEnding,
    target_chapters: targetChapters,
  };

  let filteredConfig: MyOwnStoryConfig | undefined;
  if (rawConfig) {
    const parsedGenres = genre
      ? genre
          .split(/,|·/)
          .map((g) => g.trim())
          .filter(Boolean)
      : rawConfig.foundation.genres;

    filteredConfig = {
      ...rawConfig,
      foundation: {
        ...rawConfig.foundation,
        story_source: rawConfig.foundation.story_source,
        genres: parsedGenres,
        themes: theme
          ? theme
              .split(/,|၊/)
              .map((t) => t.trim())
              .filter(Boolean)
          : rawConfig.foundation.themes,
        custom_theme: theme || rawConfig.foundation.custom_theme.trim(),
        custom_conflict: rawConfig.foundation.custom_conflict.trim(),
      },
      world_building: {
        ...rawConfig.world_building,
        locations: rawConfig.world_building.locations.filter(
          (l) => l.name.trim() || l.description.trim()
        ),
      },
      characters_config: {
        ...rawConfig.characters_config,
        character_mode:
          rawConfig.characters_config.profiles.some((p) => p.name.trim())
            ? 'Custom Character Profiles'
            : rawConfig.characters_config.character_mode,
        profiles: rawConfig.characters_config.profiles.filter((p) => p.name.trim()),
        development_focus: [...rawConfig.characters_config.development_focus],
      },
      writing_structure: {
        ...rawConfig.writing_structure,
        custom_chapter_count: targetChapters,
      },
    };
  }

  const writingPreferences = filteredConfig
    ? extractWritingPreferences(filteredConfig, storyInput)
    : undefined;
  const targetChapterLengthWords =
    filteredConfig?.writing_structure?.chapter_word_count ?? null;

  return {
    storyInput,
    myOwnStoryConfig: filteredConfig,
    writingPreferences,
    targetChapterLengthWords,
    hasCoreIdeaOrSelection: Boolean(rawIdea || selectedIdea),
  };
}

export type IdeaCardVisualState = 'generate' | 'results';

export function resolveIdeaCardState(params: {
  ideaCount: number;
  requestedState: IdeaCardVisualState;
  ideaGenState: 'idle' | 'generating' | 'regenerating';
}): IdeaCardVisualState {
  const { ideaCount, requestedState, ideaGenState } = params;
  if (ideaGenState === 'generating') return 'generate';
  if (ideaCount <= 0) return 'generate';
  if (ideaGenState === 'regenerating') return 'results';
  return requestedState;
}
