import { resolveProviderModel } from './ai/models';
import { AiClientError } from './ai/errors';
import { resolveApprovedBlueprintVersion } from './blueprintHash';
import {
  createDefaultGenerationBudgetSettings,
  DEFAULT_GENERATION_BUDGET_SETTINGS,
  normalizeGenerationBudgetSettings,
} from './generationBudgetSettings';
export {
  createDefaultGenerationBudgetSettings,
  DEFAULT_GENERATION_BUDGET_SETTINGS,
  normalizeGenerationBudgetSettings,
} from './generationBudgetSettings';
import type { AiProviderId } from './ai/types';
import type {
  ChapterOutlineItem,
  GenerationBudgetSettings,
  NovelProject,
} from './types';

/**
 * Estimates tokens conservatively for Burmese Unicode + English/JSON mixed prompts.
 * Myanmar script has denser character-to-token ratios (~1.5–2 chars/token), while
 * English/JSON averages ~3.8 chars/token.
 */
export function estimateTokensForText(text: string): number {
  if (!text) return 0;
  let myanmarChars = 0;
  let otherChars = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x1000 && code <= 0x109f) || (code >= 0xaa60 && code <= 0xaa7f)) {
      myanmarChars += 1;
    } else {
      otherChars += 1;
    }
  }
  return Math.ceil(myanmarChars / 1.45 + otherChars / 3.6);
}

export interface ProviderBudgetLimits {
  provider: AiProviderId;
  modelId: string;
  contextWindowTokens: number;
  maxOutputTokensLimit: number;
  recommendedSingleCallOutputTokens: number;
}

export function getProviderBudgetLimits(
  provider: AiProviderId,
  modelId?: string | null
): ProviderBudgetLimits {
  const model = resolveProviderModel(provider, modelId);
  const maxOutputTokensLimit = model.capabilities.maxOutputTokensLimit || 8192;

  let contextWindowTokens = 128000;
  if (provider === 'Gemini') {
    contextWindowTokens = 1000000;
  } else if (provider === 'Claude') {
    contextWindowTokens = 200000;
  } else if (provider === 'OpenAI') {
    contextWindowTokens = 200000;
  } else {
    contextWindowTokens = 32768;
  }

  return {
    provider,
    modelId: model.modelId,
    contextWindowTokens,
    maxOutputTokensLimit,
    recommendedSingleCallOutputTokens: Math.min(maxOutputTokensLimit, 8192),
  };
}

export interface ChapterBudgetEvaluation {
  provider: AiProviderId;
  modelId: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  contextBudgetTokens: number;
  effectiveOutputBudgetTokens: number;
  contextWindowTokens: number;
  safetyMarginTokens: number;
  canFitSingleCall: boolean;
  shouldSplitIntoChunks: boolean;
  recommendedChunkCount: number;
  warnings: string[];
  actionableSuggestion: string | null;
}

export function estimateChapterOutputTokens(
  outline: ChapterOutlineItem | null | undefined,
  settings: GenerationBudgetSettings
): number {
  const targetWords =
    outline?.estimated_word_length && outline.estimated_word_length >= 300
      ? outline.estimated_word_length
      : settings.target_chapter_length_words;
  // Burmese literary prose + structured JSON wrapper (~2.6 tokens per target word + 700 schema overhead)
  return Math.round(targetWords * 2.6 + 700);
}

export function evaluateChapterBudget(params: {
  promptText: string;
  outline?: ChapterOutlineItem | null;
  provider?: AiProviderId;
  modelId?: string | null;
  settings?: GenerationBudgetSettings | null;
}): ChapterBudgetEvaluation {
  const provider: AiProviderId = params.provider ?? 'Gemini';
  const settings = normalizeGenerationBudgetSettings(params.settings);
  const limits = getProviderBudgetLimits(provider, params.modelId);
  const estimatedInputTokens = estimateTokensForText(params.promptText);
  const estimatedOutputTokens = estimateChapterOutputTokens(params.outline, settings);
  const safetyMarginTokens = 1024;

  const effectiveContextCap = Math.min(
    settings.context_budget_tokens,
    Math.max(4096, limits.contextWindowTokens - settings.output_token_budget - safetyMarginTokens)
  );
  const effectiveOutputBudgetTokens = Math.min(
    settings.output_token_budget,
    limits.maxOutputTokensLimit
  );

  const warnings: string[] = [];
  if (estimatedInputTokens > effectiveContextCap) {
    warnings.push(
      `Estimated input context (${estimatedInputTokens} tokens) exceeds context budget (${effectiveContextCap} tokens). Selective context compression is active.`
    );
  }

  const singleCallOutputSoftCap = Math.min(effectiveOutputBudgetTokens, 6500);
  const exceedsOutputBudget = estimatedOutputTokens > singleCallOutputSoftCap;
  if (exceedsOutputBudget) {
    warnings.push(
      `Target chapter output (~${estimatedOutputTokens} tokens) exceeds single-request output budget (${singleCallOutputSoftCap} tokens).`
    );
  }

  const shouldSplitIntoChunks =
    settings.auto_chunk_long_chapters && exceedsOutputBudget;
  const recommendedChunkCount = exceedsOutputBudget
    ? Math.max(2, Math.min(6, Math.ceil(estimatedOutputTokens / 3200)))
    : 1;

  const canFitSingleCall =
    estimatedInputTokens <= effectiveContextCap && !exceedsOutputBudget;

  const actionableSuggestion = exceedsOutputBudget
    ? `Recommended: Split Chapter ${params.outline?.chapter_number ?? ''} into ${recommendedChunkCount} sequential chunks so Burmese prose finishes without token truncation.`
    : estimatedInputTokens > effectiveContextCap
    ? 'Trim optional world lore or reduce context budget overhead before executing.'
    : null;

  return {
    provider,
    modelId: limits.modelId,
    estimatedInputTokens,
    estimatedOutputTokens,
    contextBudgetTokens: effectiveContextCap,
    effectiveOutputBudgetTokens,
    contextWindowTokens: limits.contextWindowTokens,
    safetyMarginTokens,
    canFitSingleCall,
    shouldSplitIntoChunks,
    recommendedChunkCount,
    warnings,
    actionableSuggestion,
  };
}

export interface SelectiveChapterContext {
  blueprintSummary: {
    title: string;
    genre: string[];
    tone: string;
    point_of_view: string;
    writing_style: string;    central_conflict: string;
    planned_ending: string;
    blueprint_version: number;
  };
  chapterOutline: {
    chapter_id: string;
    chapter_number: number;
    title: string;
    objective: string;
    key_turning_point: string;
    purpose_in_story: string;
    key_events: string[];
    emotional_arc: string;
    ending_hook_or_transition: string;
  };
  relevantCharacters: Array<{
    character_id: string;
    name: string;
    status: string;
    current_location: string;
    emotional_state: string;
    physical_state: string;
    known_secrets_facts: string[];
    possessions: string[];
    appearance: string;
    speech_pattern: string;
  }>;
  relevantLocations: Array<{
    location_id: string;
    name: string;
    atmosphere: string;
    visual_details: string;
  }>;
  relevantWorldRules: Array<{
    rule_id: string;
    title: string;
    description: string;
  }>;
  activePlotThreads: Array<{
    thread_id: string;
    title: string;
    description: string;
  }>;
  previousChapterSummary: string | null;
  previousChapterEnding: string | null;
  estimatedContextTokens: number;
}

/**
 * Selective Context Loader:
 * Never dumps all previous chapters' full prose! Loads ONLY the approved Blueprint essentials,
 * target Chapter Outline, Continuity Memory entries relevant to characters/locations in this chapter,
 * active plot threads, and the immediately preceding approved chapter's summary + ending state.
 */
export function buildSelectiveChapterContext(
  project: NovelProject,
  chapterId: string,
  maxContextTokens = 16000,
  options?: { requireApprovedCanon?: boolean }
): SelectiveChapterContext {
  const bp = project.story_blueprint;
  if (bp?.migration_review_required) {
    throw new Error(
      'Migrated Story Blueprint requires user review and explicit approval before AI generation.'
    );
  }
  const approvedVer = bp ? resolveApprovedBlueprintVersion(bp) : null;
  if (options?.requireApprovedCanon && !approvedVer) {
    throw new Error(
      bp
        ? 'Story Blueprint must be explicitly approved before generating chapters.'
        : 'Story Blueprint has not been created yet.'
    );
  }

  // When an approved Canon version exists, NEVER read unapproved working draft edits on `bp`
  const canonSource = approvedVer ?? bp ?? null;
  const outline =
    canonSource?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    (!approvedVer ? project.chapter_outline.find((c) => c.chapter_id === chapterId) : undefined);

  const chapterNum = outline?.chapter_number ?? 1;
  const prevApprovedChapter = project.chapters
    .filter((c) => c.chapter_number < chapterNum && c.approval_status === 'approved')
    .sort((a, b) => b.chapter_number - a.chapter_number)[0];

  const prevSummaryEntry = project.story_memory.approved_chapter_summaries
    .filter((s) => s.chapter_number < chapterNum)
    .sort((a, b) => b.chapter_number - a.chapter_number)[0];

  const charFilterNames = new Set(
    (outline?.characters_involved ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const charMemoryMap = new Map(
    (project.story_memory.character_memory ?? []).map((cm) => [cm.character_id, cm])
  );
  const canonCharArchMap = new Map(
    (canonSource?.character_architecture ?? []).map((c) => [c.character_id, c])
  );

  const dynamicCharacterStates = project.story_memory.character_states ?? [];
  const dynamicCharStateMap = new Map(
    dynamicCharacterStates.map((character) => [character.character_id, character])
  );
  const selectedChars = approvedVer
    ? (canonSource?.character_architecture ?? [])
        .filter(
          (character) =>
            charFilterNames.size === 0 ||
            charFilterNames.has(character.name.trim().toLowerCase()) ||
            charFilterNames.has(character.character_id.trim().toLowerCase())
        )
        .slice(0, 8)
        .map((character) => {
          const dynamicState = dynamicCharStateMap.get(character.character_id);
          const memory = charMemoryMap.get(character.character_id);
          return {
            character_id: character.character_id,
            name: character.name,
            status: memory?.status ?? character.status ?? 'alive',
            current_location:
              memory?.current_location || dynamicState?.current_state.location_name || '',
            emotional_state:
              memory?.emotional_state || dynamicState?.current_state.emotional_condition || '',
            physical_state:
              memory?.physical_state || dynamicState?.current_state.physical_condition || '',
            known_secrets_facts:
              (memory?.known_secrets_facts ?? dynamicState?.current_state.knowledge ?? []).slice(-6),
            possessions:
              (memory?.possessions ?? dynamicState?.current_state.possessions ?? []).slice(0, 6),
            appearance: character.appearance || dynamicState?.identity.appearance || '',
            speech_pattern: character.speech_pattern || dynamicState?.identity.speech_pattern || '',
          };
        })
    : (dynamicCharacterStates.length > 0 ? dynamicCharacterStates : project.characters)
        .filter(
          (character) =>
            charFilterNames.size === 0 ||
            charFilterNames.has(character.character_name.trim().toLowerCase()) ||
            charFilterNames.has(character.character_id.trim().toLowerCase())
        )
        .slice(0, 8)
        .map((character) => {
          const memory = charMemoryMap.get(character.character_id);
          const canonCharacter = canonCharArchMap.get(character.character_id);
          return {
            character_id: character.character_id,
            name: canonCharacter?.name || character.character_name,
            status: memory?.status ?? canonCharacter?.status ?? 'alive',
            current_location: memory?.current_location || character.current_state.location_name,
            emotional_state:
              memory?.emotional_state || character.current_state.emotional_condition,
            physical_state:
              memory?.physical_state || character.current_state.physical_condition,
            known_secrets_facts:
              (memory?.known_secrets_facts ?? character.current_state.knowledge).slice(-6),
            possessions: (memory?.possessions ?? character.current_state.possessions).slice(0, 6),
            appearance: canonCharacter?.appearance || character.identity.appearance,
            speech_pattern: canonCharacter?.speech_pattern || character.identity.speech_pattern,
          };
        });

  const locNames = new Set(
    (outline?.locations_used ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean)
  );
  const allLocations = canonSource?.world_building.locations ?? project.world.locations;
  const selectedLocations = allLocations
    .filter(
      (l) =>
        locNames.size === 0 ||
        locNames.has(l.name.trim().toLowerCase()) ||
        locNames.has(l.location_id.trim().toLowerCase())
    )
    .slice(0, 5)
    .map((l) => ({
      location_id: l.location_id,
      name: l.name,
      atmosphere: l.atmosphere,
      visual_details: l.visual_details,
    }));

  const worldRules = (canonSource?.world_building.rules_and_constraints ?? project.world.rules)
    .slice(0, 6)
    .map((r) => ({
      rule_id: r.rule_id,
      title: r.title,
      description: r.description,
    }));

  const activeThreads = project.story_memory.active_plot_threads
    .slice(0, 6)
    .map((t) => ({
      thread_id: t.thread_id,
      title: t.title,
      description: t.description.slice(0, 260),
    }));

  const contextObj: Omit<SelectiveChapterContext, 'estimatedContextTokens'> = {
    blueprintSummary: {
      title: canonSource?.main_story_info.title || project.project.title,
      genre: canonSource?.main_story_info.genre || project.project.genre,
      tone: canonSource?.main_story_info.tone || project.story_bible.tone,
      point_of_view:
        canonSource?.main_story_info.point_of_view || project.story_bible.point_of_view,
      writing_style:
        canonSource?.main_story_info.writing_style || project.story_bible.writing_style,
      central_conflict:
        canonSource?.plot_architecture.central_conflict || project.story_bible.central_conflict,
      planned_ending:
        canonSource?.ending_architecture.planned_ending || project.story_bible.planned_ending,
      blueprint_version:
        approvedVer?.version_number ?? bp?.approved_version_number ?? bp?.current_version_number ?? 1,
    },