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
  RelationshipRecord,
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
    clothing: string;
    relationships: RelationshipRecord[];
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
    current_condition: string;
    discovered_clues: string[];
  }>;
  relevantWorldRules: Array<{
    rule_id: string;
    title: string;
    description: string;
  }>;
  relevantObjects: Array<{
    object_id: string;
    name: string;
    description: string;
    narrative_role: string;
    current_owner_id: string | null;
    current_owner_name: string | null;
    current_location_id: string | null;
    current_location_name: string | null;
    status: string;
  }>;
  confirmedFacts: Array<{
    fact_id: string;
    fact: string;
    provenance: string;
    source_stage: string;
  }>;
  confirmedTimelineEvents: Array<{
    event_id: string;
    chapter_id: string | null;
    story_time: string;
    event_description: string;
    location_id: string | null;
    involved_characters: string[];
  }>;
  priorTimelineMemory: Array<{
    timeline_id: string;
    chapter_id: string | null;
    chapter_number: number | null;
    day_time_marker: string;
    elapsed_duration: string;
    event_summary: string;
  }>;
  priorApprovedParts: Array<{
    chapter_id: string;
    chapter_number: number;
    part_id: string;
    part_number: number;
    title: string;
    summary: string;
    ending_state: string;
    location_changes: Array<{
      location_id: string | null;
      name: string;
      atmosphere: string;
      visual_details: string;
    }>;
    object_changes: Array<{
      object_id: string | null;
      name: string;
      new_owner_id: string | null;
      new_location_id: string | null;
      note: string;
    }>;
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
  options?: { requireApprovedCanon?: boolean; targetPartNumber?: number }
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
  const approvedChapterNumbers = new Map(
    project.chapters
      .filter((chapter) => {
        if (chapter.approval_status !== 'approved') return false;
        if (!approvedVer) return true;
        return (
          chapter.chapter_lifecycle_status === 'APPROVED' &&
          chapter.explicitly_approved_by_user === true &&
          Boolean(chapter.approved_version_id) &&
          chapter.source_blueprint_version === approvedVer.version_number &&
          chapter.source_blueprint_version_id === approvedVer.version_id &&
          chapter.source_blueprint_hash === approvedVer.content_hash
        );
      })
      .map((chapter) => [chapter.chapter_id, chapter.chapter_number] as const)
  );

  type ApprovedPartSource = {
    chapter_id: string;
    chapter_number: number;
    part_id: string;
    part_number: number;
    title: string;
    summary: string;
    ending_state: string;
    part: NovelProject['chapters'][number]['parts'][number];
  };
  const approvedPartByKey = new Map<string, ApprovedPartSource>();
  const approvedPartById = new Map<string, ApprovedPartSource>();
  for (const chapter of project.chapters) {
    const hasMatchingBlueprintProvenance =
      !approvedVer ||
      (chapter.source_blueprint_version === approvedVer.version_number &&
        chapter.source_blueprint_version_id === approvedVer.version_id &&
        chapter.source_blueprint_hash === approvedVer.content_hash);
    if (!hasMatchingBlueprintProvenance) continue;
    for (const part of chapter.parts ?? []) {
      if (part.approval_status !== 'approved' || part.status !== 'approved') continue;
      const currentVersionApproved =
        !part.versions ||
        part.versions.length === 0 ||
        part.versions.some(
          (version) => version.version_id === part.version_id && version.status === 'approved'
        );
      if (!currentVersionApproved) continue;
      const source: ApprovedPartSource = {
        chapter_id: chapter.chapter_id,
        chapter_number: chapter.chapter_number,
        part_id: part.part_id,
        part_number: part.part_number,
        title: part.title,
        summary: part.part_summary,
        ending_state: part.ending_state,
        part,
      };
      approvedPartByKey.set(`${chapter.chapter_id}::${part.part_id}`, source);
      approvedPartById.set(part.part_id, source);
    }
  }

  const targetPartNumber =
    Number.isInteger(options?.targetPartNumber) && (options?.targetPartNumber ?? 0) > 0
      ? options!.targetPartNumber!
      : null;
  const isPriorApprovedPart = (
    sourceChapterId: string | null | undefined,
    sourcePartId: string | null | undefined
  ) => {
    if (!sourceChapterId || !sourcePartId) return false;
    const source = approvedPartByKey.get(`${sourceChapterId}::${sourcePartId}`);
    if (!source) return false;
    return (
      source.chapter_number < chapterNum ||
      (source.chapter_number === chapterNum &&
        targetPartNumber !== null &&
        source.part_number < targetPartNumber)
    );
  };
  const getPriorApprovedChapterNumber = (sourceChapterId: string | null | undefined) => {
    if (!sourceChapterId) return null;
    const sourceNumber = approvedChapterNumbers.get(sourceChapterId);
    return sourceNumber !== undefined && sourceNumber < chapterNum ? sourceNumber : null;
  };
  const isPriorApprovedChapter = (sourceChapterId: string | null | undefined) =>
    getPriorApprovedChapterNumber(sourceChapterId) !== null;
  const isBaselineOrPriorApproved = (sourceChapterId: string | null | undefined) =>
    !sourceChapterId || isPriorApprovedChapter(sourceChapterId);

  const prevApprovedChapter = project.chapters
    .filter((chapter) => getPriorApprovedChapterNumber(chapter.chapter_id) !== null)
    .sort((a, b) => b.chapter_number - a.chapter_number)[0];

  const prevSummaryEntry = project.story_memory.approved_chapter_summaries
    .filter((summary) =>
      approvedVer
        ? approvedChapterNumbers.get(summary.chapter_id) === summary.chapter_number &&
          summary.chapter_number < chapterNum
        : summary.chapter_number < chapterNum
    )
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
  const allCharacterMemory = project.story_memory.character_memory ?? [];
  const resolveVerifiedCharacterMemoryChapterNumber = (
    memory: (typeof allCharacterMemory)[number]
  ): number | undefined => {
    // A chapter number is descriptive metadata, not provenance. The chapter ID must
    // resolve to an explicitly approved chapter in the current approved Blueprint.
    if (!memory.last_updated_chapter_id) return undefined;
    const approvedNumber = approvedChapterNumbers.get(memory.last_updated_chapter_id);
    if (approvedNumber === undefined) return undefined;
    if (
      memory.last_updated_chapter_number !== null &&
      memory.last_updated_chapter_number !== undefined &&
      memory.last_updated_chapter_number !== approvedNumber
    ) {
      return undefined;
    }
    return approvedNumber;
  };
  const hasCharacterMemoryUpdateReference = (
    memory: (typeof allCharacterMemory)[number]
  ) =>
    Boolean(memory.last_updated_chapter_id) ||
    (memory.last_updated_chapter_number !== null &&
      memory.last_updated_chapter_number !== undefined);
  const charMemoryMap = new Map(
    allCharacterMemory
      .filter((memory) => {
        if (!approvedVer) return true;
        if (!hasCharacterMemoryUpdateReference(memory)) return true;
        const updatedNumber = resolveVerifiedCharacterMemoryChapterNumber(memory);
        if (updatedNumber === undefined) {
          referenceWarnings.push(
            `Character memory for "${memory.name}" has missing, unapproved, or conflicting chapter provenance and was excluded from Chapter ${chapterNum} context.`
          );
          return false;
        }
        return updatedNumber < chapterNum;
      })
      .map((memory) => [memory.character_id, memory])
  );
  const canonCharArchMap = new Map(
    (canonSource?.character_architecture ?? []).map((c) => [c.character_id, c])
  );

  const dynamicCharacterStates = project.story_memory.character_states ?? [];
  const dynamicCharStateMap = new Map<string, (typeof dynamicCharacterStates)[number]>();
  const targetPartOrder = targetPartNumber ?? 0;
  const resolveSnapshotOrder = (snapshot: (typeof dynamicCharacterStates)[number]['state_history'][number]) => {
    if (!snapshot.chapter_id) return null;
    if (snapshot.part_id) {
      const source = approvedPartByKey.get(`${snapshot.chapter_id}::${snapshot.part_id}`);
      return source
        ? { chapter_number: source.chapter_number, part_number: source.part_number }
        : null;
    }
    const sourceChapterNumber = approvedChapterNumbers.get(snapshot.chapter_id);
    return sourceChapterNumber !== undefined
      ? { chapter_number: sourceChapterNumber, part_number: 0 }
      : null;
  };
  const compareStoryOrder = (
    left: { chapter_number: number; part_number: number },
    right: { chapter_number: number; part_number: number }
  ) =>
    left.chapter_number === right.chapter_number
      ? left.part_number - right.part_number
      : left.chapter_number - right.chapter_number;

  for (const character of dynamicCharacterStates) {
    if (!approvedVer) {
      dynamicCharStateMap.set(character.character_id, character);
      continue;
    }
    const memory = allCharacterMemory.find((entry) => entry.character_id === character.character_id);
    const snapshots = character.state_history ?? [];
    const orderedSnapshots = snapshots
      .map((snapshot) => ({ snapshot, order: resolveSnapshotOrder(snapshot) }))
      .filter((entry): entry is { snapshot: typeof snapshots[number]; order: { chapter_number: number; part_number: number } } => Boolean(entry.order))
      .sort((a, b) => compareStoryOrder(a.order, b.order));
    const hasUnresolvedSnapshotProvenance = snapshots.some(
      (snapshot) => Boolean(snapshot.chapter_id) && !resolveSnapshotOrder(snapshot)
    );
    const targetOrder = { chapter_number: chapterNum, part_number: targetPartOrder };
    const boundarySnapshot =
      orderedSnapshots.find((entry) => compareStoryOrder(entry.order, targetOrder) === 0) ??
      (targetPartNumber === 1
        ? orderedSnapshots.find(
            (entry) =>
              entry.order.chapter_number === chapterNum && entry.order.part_number === 0
          )
        : targetPartNumber === null
          ? orderedSnapshots.find(
              (entry) =>
                entry.order.chapter_number === chapterNum && entry.order.part_number === 1
            )
          : undefined);
    if (boundarySnapshot) {
      dynamicCharStateMap.set(character.character_id, {
        ...character,
        current_state: boundarySnapshot.snapshot.state,
      });
      continue;
    }

    const futureBoundarySnapshot = orderedSnapshots.find(
      (entry) => compareStoryOrder(entry.order, targetOrder) > 0
    );
    if (futureBoundarySnapshot) {
      referenceWarnings.push(
        `Character state for "${character.character_name}" has no verified snapshot at the target Chapter ${chapterNum}${targetPartNumber === null ? '' : ` Part ${targetPartNumber}`} boundary; later snapshot "${futureBoundarySnapshot.snapshot.snapshot_id}" was excluded to prevent future-state leakage.`
      );
      continue;
    }

    const lastSnapshot = orderedSnapshots[orderedSnapshots.length - 1];
    const memoryHasUpdateReference = memory
      ? hasCharacterMemoryUpdateReference(memory)
      : false;
    const lastUpdatedNumber = memory
      ? resolveVerifiedCharacterMemoryChapterNumber(memory)
      : undefined;
    const memoryHasFutureOrUnverifiedUpdate =
      memoryHasUpdateReference &&
      (lastUpdatedNumber === undefined || lastUpdatedNumber >= chapterNum);
    if (!hasUnresolvedSnapshotProvenance && !memoryHasFutureOrUnverifiedUpdate) {
      // Every known state mutation is from a prior approved part/chapter (or this is baseline state).
      dynamicCharStateMap.set(character.character_id, character);
    }
    // Unknown/future state without an approved checkpoint at or after the target boundary is omitted rather than leaked into the prompt.
  }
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
            clothing: dynamicState?.current_state.clothing || character.clothing || '',
            relationships: dynamicState?.current_state.relationships ?? memory?.relationships_state ?? [],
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
            clothing: character.current_state.clothing || canonCharacter?.clothing || '',
            relationships: character.current_state.relationships ?? memory?.relationships_state ?? [],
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
  const locationMemoryMap = new Map(
    (project.story_memory.location_memory ?? []).map((entry) => [entry.location_id, entry])
  );
  const selectedLocations = locationCandidates
    .slice(0, 5)
    .map((location) => {
      const memory = locationMemoryMap.get(location.location_id);
      const safeMemory =
        memory && isBaselineOrPriorApproved(memory.last_visited_chapter_id) ? memory : null;
      if (memory?.last_visited_chapter_id && !safeMemory) {
        referenceWarnings.push(
          `Future or unverified location state for "${location.name}" was excluded from Chapter ${chapterNum} context.`
        );
      }
      return {
        location_id: location.location_id,
        name: location.name,
        atmosphere: location.atmosphere,
        visual_details: location.visual_details,
        current_condition:
          safeMemory?.current_condition || location.atmosphere || location.visual_details,
        discovered_clues: (safeMemory?.discovered_clues ?? []).slice(-6),
      };
    });

  const canonicalLocationMap = new Map(allLocations.map((location) => [location.location_id, location]));
  const canonicalCharacterMap = new Map(canonicalCharacters.map((character) => [character.character_id, character]));
  const canonicalObjects = canonSource?.world_building.important_objects ?? project.world.important_objects;
  const objectMemoryMap = new Map(
    (project.story_memory.object_memory ?? []).map((entry) => [entry.object_id, entry])
  );
  if (canonicalObjects.length > 12) {
    referenceWarnings.push(
      `Approved Blueprint contains ${canonicalObjects.length} important objects; the selective context limit is 12.`
    );
  }
  const relevantObjects = canonicalObjects.slice(0, 12).map((object) => {
    const memory = objectMemoryMap.get(object.object_id);
    const safeMemory =
      memory && isBaselineOrPriorApproved(memory.last_updated_chapter_id) ? memory : null;
    if (memory?.last_updated_chapter_id && !safeMemory) {
      referenceWarnings.push(
        `Future or unverified object state for "${object.name}" was excluded from Chapter ${chapterNum} context.`
      );
    }
    const ownerId = safeMemory?.current_owner ?? object.current_owner_id;
    const locationId = safeMemory?.current_location ?? object.current_location_id;
    return {
      object_id: object.object_id,
      name: object.name,
      description: object.description,
      narrative_role: object.narrative_role,
      current_owner_id: ownerId,
      current_owner_name: ownerId ? canonicalCharacterMap.get(ownerId)?.name ?? null : null,
      current_location_id: locationId,
      current_location_name: locationId ? canonicalLocationMap.get(locationId)?.name ?? null : null,
      status: safeMemory?.status ?? 'intact',
    };
  });

  const facts = project.story_memory.permanent_facts ?? [];
  const eligibleFacts = facts.filter((fact) => {
    if (fact.provenance !== 'approved_part') return true;
    const [sourceChapterId, sourcePartId] = fact.source_stage.split(':').map((value) => value?.trim());
    if (sourcePartId) {
      const included = isPriorApprovedPart(sourceChapterId, sourcePartId);
      if (!included && sourceChapterId) {
        referenceWarnings.push(
          `Approved fact "${fact.fact_id}" from part "${sourcePartId}" is not from a prior approved part and was excluded from Chapter ${chapterNum} context.`
        );
      }
      return included;
    }
    const sourceNumber = approvedChapterNumbers.get(sourceChapterId);
    if (sourceNumber !== undefined && sourceNumber < chapterNum) return true;
    if (sourceChapterId && !approvedChapterNumbers.has(sourceChapterId)) {
      referenceWarnings.push(
        `Approved fact "${fact.fact_id}" with an unmapped full-chapter source was excluded from Chapter ${chapterNum} context.`
      );
    }
    return false;
  });
  if (eligibleFacts.length > 15) {
    referenceWarnings.push(
      `Chapter context contains ${eligibleFacts.length} eligible confirmed facts; the selective context limit is 15.`
    );
  }
  const confirmedFacts = eligibleFacts.slice(-15).map((fact) => ({
    fact_id: fact.fact_id,
    fact: fact.fact,
    provenance: fact.provenance,
    source_stage: fact.source_stage,
  }));

  const timelineEvents = (project.story_memory.timeline ?? []).filter((event) => {
    if (event.event_status !== 'confirmed') return false;
    if (!event.chapter_id) return true;
    if (event.part_id) {
      return isPriorApprovedPart(event.chapter_id, event.part_id);
    }
    const sourceNumber = approvedChapterNumbers.get(event.chapter_id);
    return sourceNumber !== undefined && sourceNumber < chapterNum;
  });
  if (timelineEvents.length > 12) {
    referenceWarnings.push(
      `Chapter context contains ${timelineEvents.length} prior confirmed timeline events; the selective context limit is 12.`
    );
  }
  const confirmedTimelineEvents = timelineEvents.slice(-12).map((event) => {
    const unsupportedCharacterIds = event.involved_characters.filter(
      (id) => !canonicalCharacterMap.has(id)
    );
    if (unsupportedCharacterIds.length > 0) {
      referenceWarnings.push(
        `Confirmed timeline event "${event.event_id}" references Character ID(s) absent from the approved Blueprint (${unsupportedCharacterIds.join(', ')}); unsupported references were excluded.`
      );
    }
    const hasUnsupportedLocation =
      event.location_id !== null && !canonicalLocationMap.has(event.location_id);
    if (hasUnsupportedLocation) {
      referenceWarnings.push(
        `Confirmed timeline event "${event.event_id}" references Location ID "${event.location_id}" absent from the approved Blueprint; the unsupported location reference was excluded.`
      );
    }
    return {
      event_id: event.event_id,
      chapter_id: event.chapter_id,
      story_time: event.story_time,
      event_description: event.event_description,
      location_id: hasUnsupportedLocation ? null : event.location_id,
      involved_characters: event.involved_characters.filter((id) => canonicalCharacterMap.has(id)),
    };
  });

  const timelineMemory = (project.story_memory.timeline_memory ?? [])
    .filter((entry) => {
      if (!entry.chapter_id || entry.chapter_number === null) return false;
      const sourceNumber = approvedChapterNumbers.get(entry.chapter_id);
      return sourceNumber !== undefined && sourceNumber < chapterNum &&
        entry.chapter_number === sourceNumber;
    })
    .sort((a, b) => (a.chapter_number ?? 0) - (b.chapter_number ?? 0));
  if (timelineMemory.length > 12) {
    referenceWarnings.push(
      `Chapter context contains ${timelineMemory.length} prior timeline-memory records; the selective context limit is 12.`
    );
  }
  const priorTimelineMemory = timelineMemory.slice(-12).map((entry) => ({
    timeline_id: entry.timeline_id,
    chapter_id: entry.chapter_id,
    chapter_number: entry.chapter_number,
    day_time_marker: entry.day_time_marker,
    elapsed_duration: entry.elapsed_duration,
    event_summary: entry.event_summary,
  }));

  const eligiblePriorParts = Array.from(approvedPartByKey.values())
    .filter((source) => isPriorApprovedPart(source.chapter_id, source.part_id))
    .sort((a, b) =>
      a.chapter_number === b.chapter_number
        ? a.part_number - b.part_number
        : a.chapter_number - b.chapter_number
    );
  if (eligiblePriorParts.length > 12) {
    referenceWarnings.push(
      `Chapter context contains ${eligiblePriorParts.length} prior approved part records; the selective context limit is 12.`
    );
  }
  const priorApprovedParts = eligiblePriorParts.slice(-12).map((source) => ({
    chapter_id: source.chapter_id,
    chapter_number: source.chapter_number,
    part_id: source.part_id,
    part_number: source.part_number,
    title: source.title,
    summary: source.summary,
    ending_state: source.ending_state,
    location_changes: (source.part.memory_update_proposal?.location_changes ?? []).map((change) => ({
      location_id: change.location_id,
      name: change.name,
      atmosphere: change.atmosphere,
      visual_details: change.visual_details,
    })),
    object_changes: (source.part.memory_update_proposal?.object_changes ?? []).map((change) => ({
      object_id: change.object_id,
      name: change.name,
      new_owner_id: change.new_owner_id,
      new_location_id: change.new_location_id,
      note: change.note,
    })),
  }));

  const worldRules = (canonSource?.world_building.rules_and_constraints ?? project.world.rules)
    .slice(0, 6)
    .map((r) => ({
      rule_id: r.rule_id,
      title: r.title,
      description: r.description,
    }));

  const allActiveThreads = project.story_memory.active_plot_threads;
  const approvedSubplotsById = new Map(
    (canonSource?.plot_architecture.subplots ?? []).map((subplot) => [
      subplot.subplot_id,
      subplot,
    ])
  );
  const priorApprovedThreads = allActiveThreads.filter((thread) => {
    // A matching subplot in the immutable approved Blueprint is an approved
    // architecture-level thread. Do not let its mutable memory copy replace canon.
    if (approvedVer && approvedSubplotsById.has(thread.thread_id)) return true;
    if (!approvedVer) return true;
    const resolveThreadOriginIsPrior = (
      sourceChapterId: string | null | undefined,
      sourcePartId: string | null | undefined
    ) => {
      if (!sourceChapterId) return !sourcePartId;
      return sourcePartId
        ? isPriorApprovedPart(sourceChapterId, sourcePartId)
        : isPriorApprovedChapter(sourceChapterId);
    };

    const introducedBeforeTarget = resolveThreadOriginIsPrior(
      thread.introduced_in.chapter_id,
      thread.introduced_in.part_id
    );

    const legacyPartCommit = thread.last_updated_at
      ? project.revision_history?.find(
          (entry) =>
            entry.target_type === 'part' &&
            entry.timestamp === thread.last_updated_at &&
            entry.action === 'APPROVED_AND_COMMITTED'
        )
      : undefined;
    const lastUpdatedPartId = thread.last_updated_part_id ?? legacyPartCommit?.target_id ?? null;
    const snapshotChapterId = project.story_memory.continuity_snapshots?.find(
      (snapshot) => snapshot.committed_at === thread.last_updated_at
    )?.source_chapter_id;
    const revisionChapterId = project.revision_history?.find(
      (entry) =>
        entry.target_type === 'continuity_memory' &&
        entry.timestamp === thread.last_updated_at &&
        entry.action === 'CONTINUITY_MEMORY_COMMITTED'
    )?.target_id;
    const lastUpdatedChapterId =
      thread.last_updated_chapter_id ??
      snapshotChapterId ??
      revisionChapterId ??
      (lastUpdatedPartId ? approvedPartById.get(lastUpdatedPartId)?.chapter_id : null) ??
      (!thread.last_updated_at && !thread.introduced_in.part_id ? thread.introduced_in.chapter_id : null);
    const hasUnresolvedLastUpdate =
      Boolean(thread.last_updated_at) && !lastUpdatedChapterId && !lastUpdatedPartId;
    const lastUpdatedBeforeTarget = hasUnresolvedLastUpdate
      ? false
      : lastUpdatedChapterId || lastUpdatedPartId
      ? resolveThreadOriginIsPrior(lastUpdatedChapterId, lastUpdatedPartId)
      : resolveThreadOriginIsPrior(
          thread.introduced_in.chapter_id,
          thread.introduced_in.part_id
        );
    return introducedBeforeTarget && lastUpdatedBeforeTarget;
  });
  if (priorApprovedThreads.length < allActiveThreads.length) {
    referenceWarnings.push(
      `${allActiveThreads.length - priorApprovedThreads.length} plot thread(s) introduced in the current, future, or unapproved chapters were excluded from Chapter ${chapterNum} context because their introduction/update provenance is not prior-approved.`
    );
  }
  const activeThreads = priorApprovedThreads
    .slice(0, 6)
    .map((thread) => {
      const approvedSubplot = approvedSubplotsById.get(thread.thread_id);
      return {
        thread_id: thread.thread_id,
        title: approvedSubplot?.title ?? thread.title,
        description: (approvedSubplot?.description ?? thread.description).slice(0, 260),
      };
    });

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
    relevantObjects,
    confirmedFacts,
    confirmedTimelineEvents,
    priorTimelineMemory,
    priorApprovedParts,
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
