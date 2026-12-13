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
    writing_style: string;
    central_conflict: string;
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
  referenceWarnings: string[];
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

  const characterLabels = (outline?.characters_involved ?? []).map((label) => label.trim()).filter(Boolean);
  const charFilterNames = new Set(characterLabels.map((label) => label.toLowerCase()));
  const canonicalCharacters = canonSource?.character_architecture ?? [];
  const characterLabelMatches = characterLabels.map((label) => ({
    label,
    matches: canonicalCharacters.filter(
      (character) =>
        character.name.trim().toLowerCase() === label.toLowerCase() ||
        character.character_id.trim().toLowerCase() === label.toLowerCase()
    ),
  }));
  const unresolvedCharacterLabels = characterLabelMatches.filter((entry) => entry.matches.length === 0);
  const ambiguousCharacterLabels = characterLabelMatches.filter((entry) => entry.matches.length > 1);
  const referenceWarnings: string[] = [];
  unresolvedCharacterLabels.forEach(({ label }) => {
    referenceWarnings.push(`Chapter character label "${label}" has no exact approved character name or ID match; full approved cast context is used to avoid silently dropping characters.`);
  });
  ambiguousCharacterLabels.forEach(({ label, matches }) => {
    referenceWarnings.push(`Chapter character label "${label}" matches multiple approved characters (${matches.map((character) => character.character_id).join(', ')}); full approved cast context is used until the reference is clarified.`);
  });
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
  const characterCandidateCount = approvedVer
    ? canonicalCharacters.filter(
        (character) =>
          charFilterNames.size === 0 ||
          unresolvedCharacterLabels.length > 0 ||
          ambiguousCharacterLabels.length > 0 ||
          charFilterNames.has(character.name.trim().toLowerCase()) ||
          charFilterNames.has(character.character_id.trim().toLowerCase())
      ).length
    : (dynamicCharacterStates.length > 0 ? dynamicCharacterStates : project.characters).filter(
        (character) =>
          charFilterNames.size === 0 ||
          charFilterNames.has(character.character_name.trim().toLowerCase()) ||
          charFilterNames.has(character.character_id.trim().toLowerCase())
      ).length;
  if (characterCandidateCount > 8) {
    referenceWarnings.push(`Chapter context includes ${characterCandidateCount} relevant characters but the selective context limit is 8; ${characterCandidateCount - 8} character(s) are omitted from this request.`);
  }
  const selectedChars = approvedVer
    ? (canonSource?.character_architecture ?? [])
        .filter(
          (character) =>
            charFilterNames.size === 0 ||
            unresolvedCharacterLabels.length > 0 ||
            ambiguousCharacterLabels.length > 0 ||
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
            current_location: dynamicState?.current_state.location_name || memory?.current_location || '',
            emotional_state: dynamicState?.current_state.emotional_condition || memory?.emotional_state || '',
            physical_state: dynamicState?.current_state.physical_condition || memory?.physical_state || '',
            known_secrets_facts: (dynamicState?.current_state.knowledge ?? memory?.known_secrets_facts ?? []).slice(-6),
            possessions: (dynamicState?.current_state.possessions ?? memory?.possessions ?? []).slice(0, 6),
            appearance: character.appearance || '',
            speech_pattern: character.speech_pattern || '',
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
            current_location: character.current_state.location_name || memory?.current_location || '',
            emotional_state: character.current_state.emotional_condition || memory?.emotional_state || '',
            physical_state: character.current_state.physical_condition || memory?.physical_state || '',
            known_secrets_facts: (character.current_state.knowledge ?? memory?.known_secrets_facts ?? []).slice(-6),
            possessions: (character.current_state.possessions ?? memory?.possessions ?? []).slice(0, 6),
            appearance: canonCharacter?.appearance || character.identity.appearance,
            speech_pattern: canonCharacter?.speech_pattern || character.identity.speech_pattern,
          };
        });

  const locationLabels = Array.from(new Set([
    ...(outline?.locations_used ?? []),
    ...(outline?.location ? [outline.location] : []),
  ].map((label) => label.trim()).filter(Boolean)));
  const locNames = new Set(locationLabels.map((label) => label.toLowerCase()));
  const allLocations = canonSource?.world_building.locations ?? project.world.locations;
  const locationLabelMatches = locationLabels.map((label) => ({
    label,
    matches: allLocations.filter(
      (location) =>
        location.name.trim().toLowerCase() === label.toLowerCase() ||
        location.location_id.trim().toLowerCase() === label.toLowerCase()
    ),
  }));
  const unresolvedLocationLabels = locationLabelMatches.filter((entry) => entry.matches.length === 0);
  const ambiguousLocationLabels = locationLabelMatches.filter((entry) => entry.matches.length > 1);
  unresolvedLocationLabels.forEach(({ label }) => {
    referenceWarnings.push(`Chapter location label "${label}" has no exact approved location name or ID match; full approved location context is used to avoid silently dropping locations.`);
  });
  ambiguousLocationLabels.forEach(({ label, matches }) => {
    referenceWarnings.push(`Chapter location label "${label}" matches multiple approved locations (${matches.map((location) => location.location_id).join(', ')}); full approved location context is used until the reference is clarified.`);
  });
  const locationCandidates = allLocations.filter(
    (l) =>
      locNames.size === 0 ||
      unresolvedLocationLabels.length > 0 ||
      ambiguousLocationLabels.length > 0 ||
      locNames.has(l.name.trim().toLowerCase()) ||
      locNames.has(l.location_id.trim().toLowerCase())
  );
  if (locationCandidates.length > 5) {
    referenceWarnings.push(`Chapter context includes ${locationCandidates.length} relevant locations but the selective context limit is 5; ${locationCandidates.length - 5} location(s) are omitted from this request.`);
  }
  const selectedLocations = locationCandidates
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
    chapterOutline: {
      chapter_id: outline?.chapter_id ?? chapterId,
      chapter_number: chapterNum,
      title: outline?.title || `Chapter ${chapterNum}`,
      objective: outline?.objective || '',
      key_turning_point: outline?.key_turning_point || '',
      purpose_in_story: outline?.purpose_in_story || outline?.objective || '',
      key_events: outline?.key_events ?? [],
      emotional_arc: outline?.emotional_arc || '',
      ending_hook_or_transition: outline?.ending_hook_or_transition || '',
    },
    relevantCharacters: selectedChars,
    relevantLocations: selectedLocations,
    relevantWorldRules: worldRules,
    activePlotThreads: activeThreads,
    referenceWarnings,
    previousChapterSummary:
      prevApprovedChapter?.chapter_summary || prevSummaryEntry?.summary || null,
    previousChapterEnding:
      prevApprovedChapter?.chapter_ending || prevSummaryEntry?.chapter_ending || null,
  };

  let est = estimateTokensForText(JSON.stringify(contextObj));
  if (est > maxContextTokens && contextObj.activePlotThreads.length > 3) {
    contextObj.activePlotThreads = contextObj.activePlotThreads.slice(0, 3);
    est = estimateTokensForText(JSON.stringify(contextObj));
  }
  if (est > maxContextTokens && contextObj.relevantWorldRules.length > 3) {
    contextObj.relevantWorldRules = contextObj.relevantWorldRules.slice(0, 3);
    est = estimateTokensForText(JSON.stringify(contextObj));
  }
  if (est > maxContextTokens) {
    contextObj.referenceWarnings.push(
      `Selective chapter context remains above the configured token budget (${est} > ${maxContextTokens}) after optional compression; generation should not treat this context as complete.`
    );
    est = estimateTokensForText(JSON.stringify(contextObj));
  }

  return {
    ...contextObj,
    estimatedContextTokens: est,
  };
}

export type FailureRecoveryKind =
  | 'rate_limited_retryable'
  | 'quota_exhausted_halt'
  | 'transient_retryable'
  | 'cancelled_user'
  | 'malformed_or_truncated'
  | 'terminal_error';

export interface FailureRecoveryDecision {
  kind: FailureRecoveryKind;
  shouldRetry: boolean;
  retryAfterMs: number;
  userMessage: string;
  preserveLocalState: boolean;
  allowsOfflineReadsAndProcess02: boolean;
}

export const WORKFLOW_TRANSIENT_RETRY_DELAYS_MS: readonly [number, number] = [1000, 2000];

export function classifyApiFailureForRecovery(
  err: unknown,
  attempt: number,
  retryPolicy: GenerationBudgetSettings['retry_policy'] = 'standard'
): FailureRecoveryDecision {
  const maxRetries =
    retryPolicy === 'no_retry' ? 0 : retryPolicy === 'conservative' ? 1 : 2;
  const canRetryMore = attempt < maxRetries;

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  const errObj =
    err && typeof err === 'object'
      ? (err as {
          code?: unknown;
          retryable?: unknown;
          retryAfterMs?: unknown;
          requestDispatched?: unknown;
          safeToRetryBeforeSend?: unknown;
        })
      : null;
  const errCode = typeof errObj?.code === 'string' ? errObj.code : '';
  const errRetryable =
    err instanceof AiClientError ? err.retryable : Boolean(errObj?.retryable);
  const errRetryAfterMs =
    err instanceof AiClientError
      ? err.retryAfterMs
      : typeof errObj?.retryAfterMs === 'number'
      ? errObj.retryAfterMs
      : undefined;
  const requestDefinitelyNotSent =
    errObj?.requestDispatched === false ||
    (errObj?.requestDispatched !== true && errObj?.safeToRetryBeforeSend === true);

  if (
    errCode === 'REQUEST_ABORTED' ||
    lower.includes('abort') ||
    lower.includes('cancelled')
  ) {
    return {
      kind: 'cancelled_user',
      shouldRetry: false,
      retryAfterMs: 0,
      userMessage: 'Generation paused or cancelled by user. Partial progress & approved state preserved.',
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  if (
    errCode === 'INSUFFICIENT_CREDITS' ||
    lower.includes('quota') ||
    lower.includes('insufficient_quota') ||
    lower.includes('billing') ||
    lower.includes('credit')
  ) {
    return {
      kind: 'quota_exhausted_halt',
      shouldRetry: false,
      retryAfterMs: 0,
      userMessage:
        'Provider quota or credits exhausted. Approved chapters, Blueprint, Continuity Memory, and Process 02 outputs remain safely accessible locally.',
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  if (
    errCode === 'PROVIDER_RATE_LIMITED' ||
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    const structuredRetryAfterMs =
      typeof errRetryAfterMs === 'number' && errRetryAfterMs > 0
        ? errRetryAfterMs
        : NaN;
    const retryAfterMatch = msg.match(/retry[- ]after[:\s]+(\d+)/i);
    const headerSeconds = retryAfterMatch ? Number(retryAfterMatch[1]) : NaN;
    const baseMs = Number.isFinite(structuredRetryAfterMs)
      ? Math.min(30000, structuredRetryAfterMs)
      : Number.isFinite(headerSeconds) && headerSeconds > 0
      ? Math.min(30000, headerSeconds * 1000)
      : Math.min(12000, 1200 * Math.pow(2, attempt));
    const jitter = Math.round(Math.random() * 450);

    return {
      kind: 'rate_limited_retryable',
      shouldRetry: canRetryMore,
      retryAfterMs: baseMs + jitter,
      userMessage: canRetryMore
        ? `Provider rate-limited (HTTP 429). Waiting ${Math.round((baseMs + jitter) / 1000)}s before bounded retry.`
        : 'Rate limit retry budget exhausted. Please wait briefly and retry manually; all approved data is preserved.',
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  if (errCode === 'INVALID_PROVIDER_RESPONSE') {
    return {
      kind: 'malformed_or_truncated',
      shouldRetry: false,
      retryAfterMs: 0,
      userMessage: msg,
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  if (errCode === 'REQUEST_TIMEOUT' && !requestDefinitelyNotSent) {
    return {
      kind: 'terminal_error',
      shouldRetry: false,
      retryAfterMs: 0,
      userMessage: msg,
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  if (errRetryable && requestDefinitelyNotSent) {
    const delayMs =
      WORKFLOW_TRANSIENT_RETRY_DELAYS_MS[attempt] ??
      WORKFLOW_TRANSIENT_RETRY_DELAYS_MS[WORKFLOW_TRANSIENT_RETRY_DELAYS_MS.length - 1];
    return {
      kind: 'transient_retryable',
      shouldRetry: canRetryMore,
      retryAfterMs: delayMs,
      userMessage: msg,
      preserveLocalState: true,
      allowsOfflineReadsAndProcess02: true,
    };
  }

  return {
    kind: 'terminal_error',
    shouldRetry: false,
    retryAfterMs: 0,
    userMessage: msg || 'AI generation failed.',
    preserveLocalState: true,
    allowsOfflineReadsAndProcess02: true,
  };
}

export async function executeWithRetryPolicy<T>(
  operation: (attempt: number) => Promise<T>,
  options: {
    retryPolicy?: GenerationBudgetSettings['retry_policy'];
    signal?: AbortSignal;
    onRetryWait?: (decision: FailureRecoveryDecision, attempt: number) => void;
    sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {}
): Promise<{ result: T; retryCount: number }> {
  const retryPolicy = options.retryPolicy ?? 'standard';
  const sleepFn =
    options.sleepImpl ??
    ((ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new AiClientError({ code: 'REQUEST_ABORTED', statusCode: 499, message: 'Aborted' }));
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new AiClientError({ code: 'REQUEST_ABORTED', statusCode: 499, message: 'Aborted' }));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      }));

  let attempt = 0;
  while (true) {
    try {
      const result = await operation(attempt);
      return { result, retryCount: attempt };
    } catch (err) {
      const decision = classifyApiFailureForRecovery(err, attempt, retryPolicy);
      if (!decision.shouldRetry || options.signal?.aborted) {
        throw err;
      }
      options.onRetryWait?.(decision, attempt + 1);
      await sleepFn(decision.retryAfterMs, options.signal);
      attempt += 1;
    }
  }
}
