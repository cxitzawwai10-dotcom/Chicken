import { buildCharacterIdentityLock, normalizeSceneCharacterReferences, validateShotCharacterIds, validateShotDialogueSpeakerIds } from '../characterIdentity';
import { buildStoryIdeaDirectionInstruction, buildAuthorConstraintProfile, buildStageHandoffInstruction, extractContinuationChapterCount, validateChapterSequence, validateContinuationPreservation, validateRequiredAuthorEntities, validateSemanticReviewResult, type SemanticReviewResult } from '../storyInputCompliance';
import { buildStoryAuthoringPromptContext } from '../storyStudioConfig';
import {
  ANIMATION_TYPE_RUBRICS,
  buildReferenceStyleOnlyInstruction,
  createEmptyStyleProfile,
} from '../animationReferenceClassifier';
import type { PipelineAiGenerators, SingleChapterStreamProgress } from '../autoPipeline';
import {
  buildSelectiveChapterContext,
  evaluateChapterBudget,
  normalizeGenerationBudgetSettings,
} from '../apiBudgetEngine';
import type { PublicApiKeyMetadata } from '../apiManager';
import type { BlueprintPayloadInput } from '../blueprintEngine';
import {
  createEmptyMemoryUpdateProposal,
  planChapterChunks,
  type SingleChapterDraftPayload,
} from '../chapterGenerationEngine';
import type { NovelOutlineDraft } from '../novelOutlineEngine';
import {
  allocateId,
  getPreviousApprovedEnding,
  nowIso,
  type ArchitectureBuildResult,
  type PartPayload,
} from '../studioEngine';
import {
  resolveApprovedCanonContext,
  resolveScreenplaySceneContext,
  resolveShotProductionContext,
  stampSceneCanonProvenance,
  stampShotCanonProvenance,
  tryResolveApprovedCanonContext,
} from '../canonContext';
import type {
  BlueprintSectionKey,
  ChapterChunkState,
  ChapterOutlineItem,
  CharacterRecord,
  ContinuityIssue,
  ImageAnalysisResult,
  NovelProject,
  PartRecord,
  SceneRecord,
  ScreenplaySceneBridge,
  ShotRecord,
  StoryBlueprintRecord,
  StoryConceptState,
  StoryIdeaItem,
  StoryInputForm,
  StoryInputProfile,
  WorldBible,
} from '../types';
import {
  applyVisualStyleToShotRecord,
  buildGlobalVisualDirectionPrompt,
  canonicalizeAnimationTypeId,
} from '../visualStyleConfig';
import {
  getActiveAiSelection,
  getCachedDiscoveredModelsForKey,
  getCachedVaultKeysForUser,
} from './activeSelectionStore';
import {
  ApiKeyPoolManager,
  WORKFLOW_OVERALL_TIMEOUT_MS,
  WORKFLOW_RESPONSE_START_TIMEOUT_MS,
} from './apiKeyPoolManager';
import { DirectAiClient, type DirectAiGenerateRequest, type DirectAiClientRuntimeOptions } from './DirectAiClient';
import { AiClientError, createAbortedRequestError, createMissingApiKeyError } from './errors';
import { listVaultKeys } from './keyVaultClient';
import {
  ANIMATION_CLASSIFICATION_SCHEMA,
  CHAPTER_TO_SCENES_SCHEMA,
  FULL_STORY_BLUEPRINT_SCHEMA,
  INTERPRET_STORY_INPUT_SCHEMA,
  MACRO_OUTLINE_SCHEMA,
  NOVEL_PART_SCHEMA,
  REFINE_SHOT_SCHEMA,
  REVALIDATE_PART_SCHEMA,
  SCENE_TO_SHOTS_SCHEMA,
  SCREENPLAY_BRIDGE_SCHEMA,
  SINGLE_CHAPTER_OUTLINE_SCHEMA,
  SINGLE_CHAPTER_PROSE_SCHEMA,
  STORY_ARCHITECTURE_SCHEMA,
  STORY_CONCEPT_SCHEMA,
  STORY_IDEAS_SCHEMA,
  getBlueprintSectionSchema,
} from './schemas';
import type {
  AiContentPart,
  AiProviderId,
  ClientGenerationExecutionContext,
  ModelDefinition,
} from './types';

export interface StudioByokContext {
  keyId: string;
  keyName?: string | null;
  ownerUid?: string;
  providerId: AiProviderId;
  modelId: string;
  apiBaseUrl?: string | null;
  discoveredModels?: ModelDefinition[];
  signal?: AbortSignal;
  poolKeys?: PublicApiKeyMetadata[];
  poolManager?: ApiKeyPoolManager;
  refreshPoolKeys?: () => Promise<PublicApiKeyMetadata[]>;
  publishToGlobalStore?: boolean;
}

export interface StudioReferenceImageInput {
  image_id: string;
  mimeType: string;
  base64Data: string;
}

const CORE_SYSTEM_IDENTITY = `You are the AI Core Engine of Cinematic AI Studio.
Your responsibility is to develop and write coherent, literary-grade long-form Burmese novels, chapter by chapter and part by part, ready for downstream cinematic adaptation.
RULES:
- Primary language for all creative prose, summaries, character profiles, locations, world rules, and reports is natural, literary Burmese (unless an identifier/enum requires English).
- Never invent or alter established facts silently. Mark genuinely unknown facts as "unknown".
- Separate user-defined facts from AI suggestions during input interpretation.
- Never write novel prose during Input Interpretation or Story Architecture stages.
- During Part Generation, write rich, literary Burmese prose (dialogue, sensory atmosphere, pacing, emotional truth) — NEVER a synopsis or summary in place of novel text.`;

const defaultDirectClient = new DirectAiClient();

export function getStudioByokContext(
  userId?: string | null,
  signal?: AbortSignal
): StudioByokContext | null {
  const selection = getActiveAiSelection(userId);
  if (!selection || !selection.keyId) {
    return null;
  }
  const resolvedKeyName =
    selection.keyName?.trim() ||
    (/^Key\s+\d+$/i.test(selection.label) ? selection.label.trim() : null);
  return {
    keyId: selection.keyId,
    keyName: resolvedKeyName,
    ownerUid: selection.userId,
    providerId: selection.provider,
    modelId: selection.modelId,
    apiBaseUrl: selection.apiBaseUrl,
    discoveredModels: getCachedDiscoveredModelsForKey(selection.keyId),
    signal,
  };
}

export function requireStudioByokContext(
  userId?: string | null,
  signal?: AbortSignal
): StudioByokContext {
  const ctx = getStudioByokContext(userId, signal);
  if (!ctx) {
    throw createMissingApiKeyError();
  }
  return ctx;
}

export function buildByokHeaders(
  byok?: StudioByokContext | null,
  extraHeaders?: HeadersInit
): Record<string, string> {
  const out: Record<string, string> = {};
  if (extraHeaders) {
    const normalized = new Headers(extraHeaders);
    normalized.forEach((val, key) => {
      out[key] = val;
    });
  }
  if (byok?.keyId) {
    out['x-ai-key-id'] = byok.keyId;
  }
  if (byok?.providerId) {
    out['x-ai-provider-id'] = byok.providerId;
  }
  if (byok?.modelId) {
    out['x-ai-model-id'] = byok.modelId;
  }
  return out;
}

export function attachByokPayload<T extends Record<string, unknown>>(
  body: T,
  byok?: StudioByokContext | null
): T & {
  keyId?: string;
  provider?: AiProviderId;
  providerId?: AiProviderId;
  modelId?: string;
} {
  if (!byok?.keyId) {
    return body;
  }
  return {
    ...body,
    keyId: byok.keyId,
    provider: byok.providerId,
    providerId: byok.providerId,
    modelId: byok.modelId,
  };
}

function toExecutionContext(byok: StudioByokContext): ClientGenerationExecutionContext {
  return {
    keyId: byok.keyId,
    keyName: byok.keyName ?? null,
    ...(byok.ownerUid ? { ownerUid: byok.ownerUid } : {}),
    provider: byok.providerId,
    modelId: byok.modelId,
    apiBaseUrl: byok.apiBaseUrl ?? null,
    discoveredModels: byok.discoveredModels,
    signal: byok.signal,
    preserveVaultStatus: true,
  };
}

function buildFallbackPoolKey(byok: StudioByokContext): PublicApiKeyMetadata {
  const ts = nowIso();
  return {
    keyId: byok.keyId,
    userId: byok.ownerUid || '',
    provider: byok.providerId,
    maskedApiKey: '••••••••',
    label: byok.keyName?.trim() || `${byok.providerId} Key`,
    ...(byok.keyName ? { keyName: byok.keyName } : {}),
    providerLabel: null,
    apiBaseUrl: byok.apiBaseUrl ?? null,
    createdAt: ts,
    updatedAt: ts,
    lastTestedAt: null,
    connectionStatus: 'untested',
  };
}

const sessionPoolCache = new Map<string, { signature: string; pool: ApiKeyPoolManager }>();

export function resetStudioProviderPools(ownerUid?: string): void {
  if (!ownerUid) {
    sessionPoolCache.clear();
    return;
  }
  const prefix = `${ownerUid.trim()}::`;
  for (const key of sessionPoolCache.keys()) {
    if (key.startsWith(prefix)) {
      sessionPoolCache.delete(key);
    }
  }
}

export function createStudioPoolManager(
  byok: StudioByokContext,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): ApiKeyPoolManager {
  const explicitKeys = Array.isArray(byok.poolKeys)
    ? byok.poolKeys.filter((k) => k.provider === byok.providerId)
    : [];
  const cachedKeys = byok.ownerUid
    ? getCachedVaultKeysForUser(byok.ownerUid, byok.providerId)
    : [];
  const baseKeys = explicitKeys.length > 0 ? explicitKeys : cachedKeys;
  const hasActiveKey = baseKeys.some((k) => k.keyId === byok.keyId);
  const initialKeys =
    baseKeys.length > 0
      ? hasActiveKey
        ? baseKeys
        : [buildFallbackPoolKey(byok), ...baseKeys]
      : [buildFallbackPoolKey(byok)];

  const canRefreshLive =
    !runtimeOverrides?.fetchImpl &&
    !runtimeOverrides?.ephemeralApiKey &&
    typeof window !== 'undefined' &&
    Boolean(byok.ownerUid);

  const refreshKeys = byok.refreshPoolKeys
    ? async () => {
        const latest = await byok.refreshPoolKeys!();
        const filtered = latest.filter((k) => k.provider === byok.providerId);
        return filtered.length > 0 ? filtered : initialKeys;
      }
    : canRefreshLive && byok.ownerUid
    ? async () => {
        const latest = await listVaultKeys(byok.ownerUid!);
        const filtered = latest.filter((k) => k.provider === byok.providerId);
        return filtered.length > 0 ? filtered : initialKeys;
      }
    : undefined;

  return new ApiKeyPoolManager({
    provider: byok.providerId,
    modelId: byok.modelId,
    initialKeys,
    refreshKeys,
    responseStartTimeoutMs: WORKFLOW_RESPONSE_START_TIMEOUT_MS,
    overallTimeoutMs: WORKFLOW_OVERALL_TIMEOUT_MS,
    publishToGlobalStore: byok.publishToGlobalStore ?? !runtimeOverrides?.fetchImpl,
  });
}

export function getOrCreateStandaloneSessionPool(
  byok: StudioByokContext,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): ApiKeyPoolManager {
  const canUseSessionCache =
    !runtimeOverrides?.fetchImpl &&
    !runtimeOverrides?.ephemeralApiKey &&
    !byok.refreshPoolKeys &&
    typeof window !== 'undefined' &&
    Boolean(byok.ownerUid?.trim());

  if (!canUseSessionCache || !byok.ownerUid) {
    return createStudioPoolManager(byok, runtimeOverrides);
  }

  const cacheKey = `${byok.ownerUid.trim()}::${byok.providerId}`;
  const cached = sessionPoolCache.get(cacheKey);
  const activeKeyIds = getCachedVaultKeysForUser(byok.ownerUid, byok.providerId)
    .map((k) => k.keyId)
    .join(',');
  const sig = `${byok.keyId}::${activeKeyIds}`;

  if (cached && cached.signature === sig) {
    cached.pool.setModelId(byok.modelId ?? null);
    return cached.pool;
  }

  const pool = createStudioPoolManager(byok, runtimeOverrides);
  sessionPoolCache.set(cacheKey, { signature: sig, pool });
  return pool;
}

async function executeStudioStructuredJson<T>(
  request: Omit<DirectAiGenerateRequest, 'responseFormat'> & {
    maxJsonRetries?: number;
    onStreamReset?: () => void;
  },
  byok: StudioByokContext,
  client: DirectAiClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<T> {
  const pool =
    byok.poolManager ??
    (() => {
      const standalone = getOrCreateStandaloneSessionPool(byok, runtimeOverrides);
      standalone.beginNewGeneration();
      return standalone;
    })();
  const { onStreamReset, onChunk, ...forwardRequest } = request;
  const wrapped = await pool.executeRequest<{ text?: string; parsed: T }>(
    async ({ key, signal, responseStartTimeoutMs, overallTimeoutMs, onChunkSafe, onResponseStart }) => {
      onStreamReset?.();
      const parsed = await client.generateStructuredJson<T>(
        {
          ...forwardRequest,
          stream: forwardRequest.stream ?? true,
          preserveVaultStatus: true,
          retryTransientErrors: false,
          responseStartTimeoutMs,
          overallTimeoutMs,
          signal,
          onResponseStart,
          onChunk: (delta) => {
            onChunkSafe(delta);
          },
        },
        {
          ...toExecutionContext(byok),
          keyId: key.keyId,
          keyName: key.keyName,
          apiBaseUrl: key.apiBaseUrl ?? byok.apiBaseUrl ?? null,
          signal,
        },
        runtimeOverrides
      );
      return { text: 'ok', parsed };
    },
    {
      signal: byok.signal,
      onChunk,
      statusMessage: forwardRequest.operationLabel ?? `${byok.providerId} · ${byok.modelId}`,
    }
  );
  return wrapped.parsed;
}


const STORY_SEMANTIC_REVIEW_SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: { type: 'STRING', enum: ['pass', 'fail', 'uncertain'] },
    findings: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          severity: { type: 'STRING', enum: ['critical', 'major', 'minor'] },
          description: { type: 'STRING' },
          evidence: { type: 'STRING' },
          violated_constraint_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['severity', 'description', 'evidence', 'violated_constraint_ids'],
      },
    },
  },
  required: ['status', 'findings'],
};

async function reviewStoryStageDirect(
  upstreamStage: string,
  downstreamStage: string,
  authoritativeSource: unknown,
  generatedOutput: unknown,
  byok: StudioByokContext,
  client: DirectAiClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<SemanticReviewResult> {
  const review = await executeStudioStructuredJson<SemanticReviewResult>(
    {
      systemInstruction: 'You are a strict story continuity and semantic compliance auditor. Do not rewrite story content. Compare only the supplied authoritative source and generated output. Treat explicit approved facts as canon. Report only demonstrable contradictions or missing required facts; distinguish uncertainty from failure.',
      userPrompt: `Audit this AI stage handoff: ${upstreamStage} → ${downstreamStage}.
Return status pass, fail, or uncertain, and findings with severity, description, exact evidence, and violated_constraint_ids.
Check premise, character identity/attributes/roles, relationships, setting/era, world rules, conflict, causal events, timeline, locations, plot threads, and ending direction. Detect omissions and contradictions. Do not invent facts.

AUTHORITATIVE UPSTREAM SOURCE:
${JSON.stringify(authoritativeSource, null, 2)}

GENERATED DOWNSTREAM OUTPUT:
${JSON.stringify(generatedOutput, null, 2)}`,
      responseSchema: STORY_SEMANTIC_REVIEW_SCHEMA,
      thinkingLevel: 'LOW',
      maxJsonRetries: 0,
      signal: byok.signal,
      operationLabel: `Semantic Review · ${downstreamStage}`,
    },
    byok,
    client,
    runtimeOverrides
  );
  const validated = validateSemanticReviewResult(review);
  const blocking = validated.findings.filter((finding) => finding.severity === 'critical' || finding.severity === 'major');
  if (validated.status === 'uncertain') {
    throw new Error(`STORY_SEMANTIC_REVIEW_UNCERTAIN: ${downstreamStage} needs clarification before it can be accepted: ${validated.findings.map((finding) => finding.description).join('; ') || 'The reviewer could not confidently verify continuity.'}`);
  }
  if (validated.status === 'fail' || blocking.length > 0) {
    throw new Error(`STORY_SEMANTIC_REVIEW_FAILED: ${downstreamStage} conflicts with approved ${upstreamStage}: ${blocking.map((finding) => finding.description).join('; ') || validated.findings.map((finding) => finding.description).join('; ')}`);
  }
  return validated;
}

async function resolveReferenceImageForStyle(
  project: NovelProject,
  runtimeOverrides?: DirectAiClientRuntimeOptions & {
    referenceImageResolver?: (url: string) => Promise<{ mimeType: string; base64Data: string } | null>;
  }
): Promise<{ mimeType: string; base64Data: string } | null> {
  const imageUrl = project.visualStyleConfig?.activeAnimationReference?.imageUrl;
  if (!imageUrl) return null;
  if (runtimeOverrides?.referenceImageResolver) {
    return runtimeOverrides.referenceImageResolver(imageUrl);
  }
  if (imageUrl.startsWith('data:')) {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(imageUrl);
    if (match) {
      return { mimeType: match[1], base64Data: match[2] };
    }
  }
  return null;
}

export async function generateStoryIdeasDirect(
  project: NovelProject,
  hint: string | undefined,
  batchIndex: number,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryIdeaItem[]> {
  const authorConstraints = buildAuthorConstraintProfile(project);
  const prompt = `Generate exactly ONE strongest, fully developed novel concept for Cinematic AI Studio (batch #${batchIndex + 1}). Do not return alternatives, lists, or multiple concepts.

${buildStoryIdeaDirectionInstruction(project, hint)}

EXPLICIT AUTHOR CONSTRAINT PROFILE (hard constraints must not be overridden):
${JSON.stringify(authorConstraints, null, 2)}

QUALITY REQUIREMENTS (all are mandatory):
1. FRESHNESS: Use a distinctive central mechanism, premise, or perspective; avoid familiar clichés and obvious copies. Do not claim guaranteed worldwide uniqueness.
2. INTRIGUE: Create an immediately compelling question, mystery, dilemma, or emotional stake that makes a reader want to continue.
3. LOGIC: Make the premise, character motivations, conflict, cause-and-effect, and planned resolution internally consistent. Avoid coincidences that solve the main conflict.
4. NOVEL-SCALE DEPTH: Provide enough character change, escalating complications, subplots, revelations, and thematic depth to sustain a complete novel, not merely a short story.
5. CHARACTER & CONFLICT: Give the protagonist a concrete goal, personal stakes, credible motivation, and meaningful opposition.
6. ENDING: Describe a satisfying, earned ending that follows from earlier choices and consequences; do not contradict the premise.
7. COHERENCE: Every field must describe the same story world and the same causal storyline. Avoid vague filler and repeated wording.

Before answering, silently compare possible approaches and output only the strongest one. Complete every required field with specific, mutually consistent details. Honor AUTHOR-SELECTED OUTPUT LANGUAGE exactly as specified above for every generated field.
Visual Style Direction: ${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}`;

  const raw = await executeStudioStructuredJson<{
    ideas: Array<{
      title: string;
      genre: string;
      core_premise: string;
      setting_and_era: string;
      main_theme: string;
      main_character_concept: string;
      central_conflict: string;
      planned_ending: string;
      unique_hook?: string;
      short_synopsis?: string;
      cinematic_appeal?: string;
    }>;
  }>(
    {
      systemInstruction: `${CORE_SYSTEM_IDENTITY}\nFor this Story Idea generation request, honor the explicit output language specified by the user even when it differs from the default Burmese language.`,
      userPrompt: prompt,
      responseSchema: STORY_IDEAS_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
      processScope: 'process_01',
      pageScope: 'page_01',
      operationLabel: 'Generate Story Ideas',
    },
    byok,
    client,
    runtimeOverrides
  );

  const generatedIdeas = raw.ideas ?? [];
  if (generatedIdeas.length !== 1) {
    throw new Error(
      `AI_IDEA_COUNT_INVALID: Expected exactly one story idea, received ${generatedIdeas.length}. The output was not accepted; generate again.`
    );
  }

  validateRequiredAuthorEntities(authorConstraints, JSON.stringify(generatedIdeas), 'idea');
  await reviewStoryStageDirect(
    'Author Story Input',
    'Generate Idea',
    { storyInput: project.story_input, authorConstraints },
    generatedIdeas,
    byok,
    client,
    runtimeOverrides
  );
  const item = generatedIdeas[0];
  if (!item || ![item.title, item.genre, item.core_premise, item.setting_and_era, item.main_theme, item.main_character_concept, item.central_conflict, item.planned_ending].every((value) => typeof value === 'string' && value.trim().length > 0)) {
    throw new Error('AI_EMPTY_IDEA_OUTPUT: AI did not return one complete, usable story idea. Please try Generate Again.');
  }
  const ts = nowIso();
  return [({
    idea_id: allocateId(project, 'IDEA'),
    title: item.title,
    genre: item.genre || 'Drama',
    core_premise: item.core_premise || '',
    setting_and_era: item.setting_and_era || '',
    main_theme: item.main_theme || '',
    main_character_concept: item.main_character_concept || '',
    central_conflict: item.central_conflict || '',
    planned_ending: item.planned_ending || '',
    unique_hook: item.unique_hook || item.core_premise || '',
    short_synopsis: item.short_synopsis || item.core_premise || '',
    cinematic_appeal:
      item.cinematic_appeal || buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
    is_favorite: false,
    approval_status: 'generated',
    source_tag: 'USER INPUT',
    created_at: ts,
    updated_at: ts,
  })];
}

export async function generateStoryConceptDirect(
  project: NovelProject,
  selectedIdea: StoryIdeaItem | null | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryConceptState> {
  const outputLanguage =
    project.story_input.language === 'english'
      ? 'English'
      : project.story_input.language === 'myanmar_english'
      ? 'Myanmar + English (bilingual)'
      : 'Myanmar';
  const authorConstraints = buildAuthorConstraintProfile(project);
  const promptContext = buildStoryAuthoringPromptContext(project, selectedIdea);
  const handoffInstruction = selectedIdea ? buildStageHandoffInstruction('Selected Story Idea', 'Story Concept', 'the selected idea approved by the author') : '';
  const prompt = `Develop a cohesive Story Concept for Cinematic AI Studio.\n${handoffInstruction}
AUTHOR-ENTERED STORY INPUT:
${JSON.stringify(promptContext.authorInput, null, 2)}
SELECTED IDEA SOURCE:
${JSON.stringify(promptContext.selectedIdea, null, 2)}
NORMALIZED WRITING PREFERENCES:
${JSON.stringify(promptContext.writingPreferences, null, 2)}
ADDITIONAL AUTHOR-DEFINED CHARACTER / WORLD / CHAPTER DETAILS:
${JSON.stringify(promptContext.authorSpecificDetails, null, 2)}
EXPLICIT AUTHOR CONSTRAINT PROFILE (hard constraints must not be overridden):
${JSON.stringify(authorConstraints, null, 2)}
VISUAL STYLE DIRECTION:
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}
Write concept_summary, logline, target_tone, and visual_direction in the requested output language: ${outputLanguage}. Preserve all explicit user facts and the selected idea's premise.`;

  const raw = await executeStudioStructuredJson<{
    concept_summary: string;
    logline: string;
    target_tone: string;
    visual_direction: string;
  }>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY + '\nFor this Story Concept generation request, honor the explicit output language requested by the author: ' + outputLanguage + '.',
      userPrompt: prompt,
      responseSchema: STORY_CONCEPT_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  validateRequiredAuthorEntities(authorConstraints, JSON.stringify(raw), 'story_concept');
  await reviewStoryStageDirect('Approved Story Idea', 'Story Concept', { selectedIdea, authorConstraints, storyInput: project.story_input }, raw, byok, client, runtimeOverrides);

  return {
    concept_summary: raw.concept_summary,
    logline: raw.logline,
    target_tone: raw.target_tone,
    visual_direction: raw.visual_direction,
    approval_status: 'pending_user_approval',
    rejection_reason: null,
    source_tag: 'USER INPUT',
    updated_at: nowIso(),
  };
}

export async function interpretStoryInputDirect(
  input: StoryInputForm,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryInputProfile> {
  const prompt = `Analyze the following Story Input provided by the author.
Perform MODULE 01 (INPUT INTERPRETER) tasks:
1. Extract title, genre, setting, theme, characters, conflict, and ending. Put "unknown" if not specified by the user.
2. Separate strict user_defined_facts from optional ai_suggestions (in Burmese).
3. Detect any contradictions or gaps.
4. Produce a Missing Information Report with helpful Burmese questions so the user can clarify missing elements before building Story Architecture.
5. Summarize an Initial Story Concept in Burmese (DO NOT write novel chapters or prose yet).

USER STORY INPUT:
${JSON.stringify(input, null, 2)}`;

  const result = await executeStudioStructuredJson<
    Omit<StoryInputProfile, 'validated_at' | 'missing_information_report'> & {
      missing_information_report: Array<{
        field: string;
        question_my: string;
        importance: string;
        status: string;
      }>;
    }
  >(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: INTERPRET_STORY_INPUT_SCHEMA,
      maxJsonRetries: 0,
      thinkingLevel: 'LOW',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  return {
    ...result,
    extracted_setting: result.extracted_setting === 'unknown' ? null : result.extracted_setting,
    extracted_conflict: result.extracted_conflict === 'unknown' ? null : result.extracted_conflict,
    extracted_ending: result.extracted_ending === 'unknown' ? null : result.extracted_ending,
    missing_information_report: (result.missing_information_report ?? []).map((m) => ({
      field: m.field,
      question_my: m.question_my,
      importance: m.importance === 'required' ? 'required' : 'recommended',
      status: m.status === 'resolved' ? 'resolved' : m.status === 'unknown' ? 'unknown' : 'missing',
      user_answer: null,
    })),
    validated_at: nowIso(),
  };
}

export async function buildStoryArchitectureDirect(
  project: NovelProject,
  architectNotes: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<ArchitectureBuildResult> {
  const authorConstraints = buildAuthorConstraintProfile(project);
  const authoringContext = buildStoryAuthoringPromptContext(project);
  const targetChapters = authorConstraints.targetChapterCount;
  const prompt = `Execute MODULE 02 (STORY ARCHITECT) for this Burmese novel project.
Create a complete, cohesive Story Architecture BEFORE any novel writing begins:
- Story Bible (in Burmese)
- Character Bible with stable IDs (CHAR_001, CHAR_002...) and rich visual/speech/backstory details
- World Bible & Location Bible (RULE_001..., LOC_001..., OBJ_001...)
- ${targetChapters} structured chapters (CH_001..CH_${String(targetChapters).padStart(3, '0')}), where each chapter is divided into 2 to 3 meaningful narrative parts (planned_parts) with clear objectives.
- Plot Thread Registry (THREAD_001...).

DO NOT write the novel chapters yet. Build the complete blueprint only.

STORY INPUT:
${JSON.stringify(project.story_input, null, 2)}

INPUT PROFILE & USER ANSWERS:
${JSON.stringify(project.input_profile, null, 2)}

SELECTED IDEA AND APPROVED STORY CONCEPT:
${JSON.stringify({ selectedIdea: authoringContext.selectedIdea, storyConcept: authoringContext.storyConcept }, null, 2)}

AUTHOR-DEFINED CHARACTER / WORLD / WRITING SETTINGS:
${JSON.stringify(authoringContext.authorSpecificDetails, null, 2)}

CONFIRMED CANON:
${JSON.stringify(authoringContext.confirmedCanon, null, 2)}

EXPLICIT AUTHOR CONSTRAINT PROFILE (hard constraints must not be overridden):
${JSON.stringify(authorConstraints, null, 2)}

ADDITIONAL ARCHITECT NOTES:
${architectNotes || 'None'}

VISUAL STYLE DIRECTION (DO NOT ALTER ORIGINAL STORY PROSE):
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}\nCHARACTER ID & VOICE IDENTITY (MANDATORY): Assign each character one permanent unique character_id. Define a visually distinctive appearance and a reproducible voice_profile: pitch, timbre, resonance, speaking pace, accent/dialect, articulation, emotional baseline, vocal signature, and explicit consistency constraints. Do not reuse the same voice signature for different characters unless the story explicitly requires it. Keep voice identity stable when emotions change.`;

  interface RawArchitectOutput {
    title: string;
    genre: string[];
    story_bible: ArchitectureBuildResult['story_bible'];
    characters: Array<{
      character_id: string;
      character_name: string;
      age: string;
      role: string;
      appearance: string;
      personality: string;
      backstory: string;
      speech_pattern: string;
      voice_profile?: CharacterRecord['identity']['voice_profile'];
      arc_goal: string;
      initial_location_id: string;
      initial_location_name: string;
      initial_clothing: string;
      initial_possessions: string[];
      initial_emotional_condition: string;
    }>;
    world: {
      era_and_geography: string;
      social_context: string;
      rules: WorldBible['rules'];
      locations: WorldBible['locations'];
      important_objects: Array<{
        object_id: string;
        name: string;
        description: string;
        narrative_role: string;
      }>;
    };
    chapter_outline: Array<{
      chapter_id: string;
      chapter_number: number;
      title: string;
      objective: string;
      key_turning_point: string;
      planned_parts: Array<{
        part_number: number;
        title: string;
        narrative_objective: string;
        expected_characters: string[];
        location_id: string;
      }>;
    }>;
    initial_plot_threads: ArchitectureBuildResult['initial_plot_threads'];
  }

  const raw = await executeStudioStructuredJson<RawArchitectOutput>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: STORY_ARCHITECTURE_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  validateChapterSequence(raw.chapter_outline ?? [], targetChapters, 'blueprint');
  validateRequiredAuthorEntities(authorConstraints, JSON.stringify(raw), 'story_architecture');

  const characters: CharacterRecord[] = (raw.characters ?? []).map((c, idx) => ({
    character_id: c.character_id || `CHAR_${String(idx + 1).padStart(3, '0')}`,
    character_name: c.character_name,
    identity: {
      age: c.age === 'unknown' ? null : c.age,
      role: c.role,
      appearance: c.appearance,
      personality: c.personality,
      backstory: c.backstory,
      speech_pattern: c.speech_pattern,
      voice_profile: c.voice_profile,
      arc_goal: c.arc_goal,
    },
    current_state: {
      location_id: c.initial_location_id || null,
      location_name: c.initial_location_name,
      physical_condition: 'ပုံမှန်ကျန်းမာ',
      emotional_condition: c.initial_emotional_condition,
      knowledge: [],
      relationships: [],
      possessions: c.initial_possessions ?? [],
      clothing: c.initial_clothing,
    },
    state_history: [],
  }));

  const chapter_outline: ChapterOutlineItem[] = (raw.chapter_outline ?? []).map((ch, idx) => ({
    chapter_id: `CH_${String(idx + 1).padStart(3, '0')}`,
    chapter_number: idx + 1,
    title: ch.title,
    objective: ch.objective,
    key_turning_point: ch.key_turning_point,
    estimated_parts_count: ch.planned_parts.length,
    planned_parts: ch.planned_parts.map((p, pIdx) => ({
      ...p,
      part_number: pIdx + 1,
      location_id: p.location_id || null,
    })),
    status: 'not_started',
    approval_status: 'not_required',
  }));

  return {
    title: raw.title || project.story_input.title || project.project.title,
    genre: raw.genre ?? [],
    story_bible: raw.story_bible,
    characters,
    world: {
      era_and_geography: raw.world.era_and_geography,
      social_context: raw.world.social_context,
      rules: raw.world.rules ?? [],
      locations: raw.world.locations ?? [],
      important_objects: (raw.world.important_objects ?? []).map((o) => ({
        ...o,
        current_owner_id: null,
        current_location_id: null,
      })),
    },
    chapter_outline,
    initial_plot_threads: raw.initial_plot_threads ?? [],
  };
}

export async function generateNovelPartWithValidationDirect(
  project: NovelProject,
  chapterId: string,
  partNumber: number,
  mode: 'generate' | 'revise' | 'rewrite',
  userInstruction: string | undefined,
  existingPart: PartRecord | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<PartPayload> {
  const canon = project.story_blueprint ? resolveApprovedCanonContext(project) : null;
  const outline = canon
    ? canon.chapter_outlines.find((c) => c.chapter_id === chapterId)
    : project.chapter_outline.find((c) => c.chapter_id === chapterId);
  if (!outline) {
    throw new Error(`Chapter outline ${chapterId} not found.`);
  }
  const plannedPart = outline.planned_parts.find((p) => p.part_number === partNumber);
  const previousApprovedEnding = getPreviousApprovedEnding(project, chapterId);

  const canonCharMap = new Map(
    (canon?.character_architecture ?? []).map((c) => [c.character_id, c])
  );
  const relevantContext = canon
    ? {
        canon_provenance: canon.provenance,
        story_bible: {
          premise: canon.main_story_info.premise,
          tone: canon.main_story_info.tone,
          point_of_view: canon.main_story_info.point_of_view,
          writing_style: canon.main_story_info.writing_style,
          central_conflict: canon.plot_architecture.central_conflict,
        },
        world_rules: canon.world_building.rules_and_constraints,
        locations: canon.world_building.locations,
        character_states: (canon.dynamic_memory.character_states.length > 0
          ? canon.dynamic_memory.character_states
          : project.characters
        ).map((c) => {
          const arch = canonCharMap.get(c.character_id);
          return {
            character_id: c.character_id,
            character_name: arch?.name || c.character_name,
            identity: {
              ...c.identity,
              appearance: arch?.appearance || c.identity.appearance,
              speech_pattern: arch?.speech_pattern || c.identity.speech_pattern,
            },
            current_state: c.current_state,
          };
        }),
        permanent_facts: canon.dynamic_memory.permanent_facts.slice(-15).map((f) => f.fact),
        active_plot_threads: canon.dynamic_memory.active_plot_threads,
        approved_chapter_summaries: canon.dynamic_memory.approved_chapter_summaries,
        approved_part_summaries_in_chapter: canon.dynamic_memory.approved_part_summaries.filter(
          (p) => p.chapter_id === chapterId
        ),
        exact_previous_part_ending: previousApprovedEnding || 'Opening of the story/chapter.',
        visual_continuity: canon.dynamic_memory.visual_continuity.slice(-12),
      }
    : {
        story_bible: {
          premise: project.story_bible.premise,
          tone: project.story_bible.tone,
          point_of_view: project.story_bible.point_of_view,
          writing_style: project.story_bible.writing_style,
          central_conflict: project.story_bible.central_conflict,
        },
        world_rules: project.world.rules,
        locations: project.world.locations,
        character_states: project.story_memory.character_states.map((c) => ({
          character_id: c.character_id,
          character_name: c.character_name,
          identity: c.identity,
          current_state: c.current_state,
        })),
        permanent_facts: project.story_memory.permanent_facts.slice(-15).map((f) => f.fact),
        active_plot_threads: project.story_memory.active_plot_threads,
        approved_chapter_summaries: project.story_memory.approved_chapter_summaries,
        approved_part_summaries_in_chapter: project.story_memory.approved_part_summaries.filter(
          (p) => p.chapter_id === chapterId
        ),
        exact_previous_part_ending: previousApprovedEnding || 'Opening of the story/chapter.',
        visual_continuity: project.story_memory.visual_continuity.slice(-12),
      };

  const modePrompt =
    mode === 'revise' && existingPart
      ? `MODE: REVISE existing unapproved draft.
Preserve unaffected scenes and fix/improve strictly according to USER REVISION INSTRUCTION: "${userInstruction}"
PREVIOUS DRAFT TEXT:\n${existingPart.novel_text}`
      : mode === 'rewrite'
      ? `MODE: REWRITE a fresh new version of this part.
USER DIRECTION: "${userInstruction || 'Improve literary flow and cinematic tension.'}"`
      : `MODE: GENERATE new part.
USER DIRECTION: "${userInstruction || 'Follow planned chapter and part objectives faithfully.'}"`;

  const prompt = `Execute MODULE 03 (NOVEL WRITER), MODULE 04 (PROPOSED MEMORY), MODULE 06 (CONTINUITY VALIDATOR), and MODULE 07 (QUALITY CONTROL).

TARGET:
Chapter ${outline.chapter_number}: ${outline.title}
Chapter Objective: ${outline.objective}
Part ${partNumber} of ${outline.planned_parts.length}: ${plannedPart?.title ?? `အပိုင်း ${partNumber}`}
Part Narrative Objective: ${plannedPart?.narrative_objective ?? outline.objective}

${modePrompt}

WRITING REQUIREMENTS:
1. Write COMPLETE, RICH, LITERARY BURMESE NOVEL PROSE (at least 600–1,000 Burmese words across multiple vivid paragraphs with natural Burmese dialogue, sensory details, vivid atmosphere, and emotional depth). DO NOT write a summary in novel_text; do not force screenplay directions or camera terminology into literary prose.
2. Continue causally and seamlessly from exact_previous_part_ending. The opening must respect the previous part's exact final physical, emotional, spatial, temporal, and prop states; do not reset or contradict them.
3. Make every major event understandable through character motivation, established facts, prior setup, and believable cause-and-effect. Do not rely on arbitrary coincidence, unexplained decisions, sudden personality changes, convenient new abilities, or twists without setup.
4. Give each scene a clear purpose and natural progression: desire or pressure → choice/action → consequence → changed situation. Let conflict escalate at a believable pace and let emotional reactions follow what the characters actually know and experience.
5. Keep character voice, knowledge, relationships, world rules, timeline, geography, injuries, clothing, possessions, and object ownership consistent. Characters must not know facts they have not learned; changes must happen on-page or be clearly accounted for.
6. Use natural Burmese dialogue with distinct character voices, subtext, and context-appropriate pacing. Avoid repetitive exposition, unnatural declarations, filler conversations, melodrama without cause, and overly convenient explanations.
7. Plant important clues and promises before their payoff. Preserve the approved story direction and ending architecture; do not invent a major plot turn that breaks the Blueprint.
8. End at a compelling but earned continuation point (ending_state), not an artificial cliffhanger. The ending state must accurately describe where everyone and every important object is, what has changed, and what remains unresolved.
9. Evaluate quality_report honestly using these dimensions: (a) Blueprint/objective fidelity, (b) causal logic and naturalness, (c) continuity with prior parts and established canon, (d) character motivation and emotional progression, (e) scene pacing and tension, (f) natural literary Burmese and dialogue, and (g) setup/payoff. Score 0–100; list concrete weaknesses and required corrections. Do not award a high score merely for length or decorative language.
10. Propose only evidence-based atomic memory updates in memory_update_proposal (new_facts, character_changes, timeline_events, plot_thread_changes). Do not turn speculation or an unconfirmed inference into canon.

APPROVED 6-LAYER STORY MEMORY CONTEXT:
${JSON.stringify(relevantContext, null, 2)}`;

  interface RawPartOutput {
    title: string;
    narrative_objective: string;
    estimated_length: string;
    opening_state: string;
    novel_text: string;
    ending_state: string;
    part_summary: string;
    continuity_issues: Array<{
      severity: string;
      category: string;
      description: string;
      suggested_fix: string;
    }>;
    quality_report: {
      score: number;
      overall_result: string;
      strengths: string[];
      weaknesses: string[];
      required_corrections: string[];
      optional_improvements: string[];
    };
    memory_update_proposal: {
      new_facts: string[];
      character_changes: Array<{
        character_id: string;
        character_name: string;
        location_name: string;
        physical_condition: string;
        emotional_condition: string;
        new_knowledge: string[];
        new_possessions: string[];
        clothing: string;
        visual_change_note: string;
      }>;
      timeline_events: Array<{
        event_description: string;
        story_time: string;
        involved_characters: string[];
      }>;
      plot_thread_changes: Array<{
        action: string;
        title: string;
        description: string;
      }>;
    };
  }

  const raw = await executeStudioStructuredJson<RawPartOutput>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: NOVEL_PART_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  if (!raw.novel_text || !raw.novel_text.trim()) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: byok.providerId,
      message: `${byok.providerId} returned empty novel text. Please retry generation.`,
    });
  }

  const issues: ContinuityIssue[] = (raw.continuity_issues ?? []).map((item, idx) => {
    const sev = item.severity.toUpperCase();
    const validSev =
      sev === 'CRITICAL' || sev === 'MAJOR' || sev === 'MINOR' || sev === 'INFO' ? sev : 'INFO';
    return {
      issue_id: `CONT_${String(idx + 1).padStart(3, '0')}`,
      severity: validSev,
      category: item.category,
      description: item.description,
      suggested_fix: item.suggested_fix,
      resolved: false,
    };
  });

  return {
    part_number: partNumber,
    title: raw.title || plannedPart?.title || `အပိုင်း ${partNumber}`,
    narrative_objective: raw.narrative_objective || plannedPart?.narrative_objective || '',
    estimated_length: raw.estimated_length || `${raw.novel_text.length} chars`,
    novel_text: raw.novel_text,
    opening_state: raw.opening_state,
    ending_state: raw.ending_state,
    part_summary: raw.part_summary,
    continuity_report: {
      status: issues.some((i) => i.severity === 'CRITICAL') ? 'blocked_critical' : 'passed',
      checked_at: nowIso(),
      issues,
    },
    quality_report: {
      ...raw.quality_report,
      status: 'evaluated',
    },
    memory_update_proposal: {
      new_facts: raw.memory_update_proposal?.new_facts ?? [],
      character_changes: (raw.memory_update_proposal?.character_changes ?? []).map((c) => ({
        character_id: c.character_id,
        character_name: c.character_name,
        location_id: null,
        location_name: c.location_name || null,
        physical_condition: c.physical_condition || null,
        emotional_condition: c.emotional_condition || null,
        new_knowledge: c.new_knowledge || [],
        new_possessions: c.new_possessions || [],
        removed_possessions: [],
        clothing: c.clothing || null,
        relationship_updates: [],
        visual_change_note: c.visual_change_note || null,
      })),
      timeline_events: (raw.memory_update_proposal?.timeline_events ?? []).map((evt, idx) => ({
        event_id: `EVENT_PROP_${idx + 1}`,
        event_description: evt.event_description,
        story_time: evt.story_time,
        location_id: null,
        involved_characters: evt.involved_characters,
        chapter_id: chapterId,
        part_id: null,
        event_status: 'proposed',
      })),
      plot_thread_changes: (raw.memory_update_proposal?.plot_thread_changes ?? []).map((pt) => ({
        action:
          pt.action === 'resolve' ? 'resolve' : pt.action === 'advance' ? 'advance' : 'introduce',
        thread_id: null,
        title: pt.title,
        description: pt.description,
        planned_resolution: null,
      })),
      location_changes: [],
      object_changes: [],
    },
  };
}

export async function revalidateEditedPartDirect(
  project: NovelProject,
  chapterId: string,
  part: PartRecord,
  editedText: string,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<{
  continuity_report: PartRecord['continuity_report'];
  quality_report: PartRecord['quality_report'];
  part_summary: string;
  ending_state: string;
}> {
  const canon = tryResolveApprovedCanonContext(project);
  const prompt = `Re-run MODULE 06 (CONTINUITY VALIDATOR) and MODULE 07 (QUALITY CONTROL) on the user-edited Burmese novel text for ${chapterId} Part ${part.part_number}.
Compare against Story Bible, World Rules, and Character States.

EDITED BURMESE NOVEL TEXT:
${editedText}

STORY BIBLE & CHARACTER STATES:
${JSON.stringify(
  canon
    ? {
        story_bible: canon.main_story_info,
        world_rules: canon.world_building.rules_and_constraints,
        character_architecture: canon.character_architecture,
        character_states: canon.dynamic_memory.character_states,
      }
    : {
        story_bible: project.story_bible,
        world_rules: project.world.rules,
        character_states: project.story_memory.character_states,
      },
  null,
  2
)}`;

  interface RawValidation {
    part_summary: string;
    ending_state: string;
    continuity_issues: Array<{
      severity: string;
      category: string;
      description: string;
      suggested_fix: string;
    }>;
    quality_report: {
      score: number;
      overall_result: string;
      strengths: string[];
      weaknesses: string[];
      required_corrections: string[];
      optional_improvements: string[];
    };
  }

  const raw = await executeStudioStructuredJson<RawValidation>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: REVALIDATE_PART_SCHEMA,
      maxJsonRetries: 0,
      thinkingLevel: 'LOW',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  const issues: ContinuityIssue[] = (raw.continuity_issues ?? []).map((item, idx) => {
    const sev = item.severity.toUpperCase();
    const validSev =
      sev === 'CRITICAL' || sev === 'MAJOR' || sev === 'MINOR' || sev === 'INFO' ? sev : 'INFO';
    return {
      issue_id: `CONT_${String(idx + 1).padStart(3, '0')}`,
      severity: validSev,
      category: item.category,
      description: item.description,
      suggested_fix: item.suggested_fix,
      resolved: false,
    };
  });

  return {
    part_summary: raw.part_summary,
    ending_state: raw.ending_state,
    continuity_report: {
      status: issues.some((i) => i.severity === 'CRITICAL') ? 'blocked_critical' : 'passed',
      checked_at: nowIso(),
      issues,
    },
    quality_report: {
      ...raw.quality_report,
      status: 'evaluated',
    },
  };
}

export async function generateScreenplayBridgeDirect(
  project: NovelProject,
  chapterId: string,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<ScreenplaySceneBridge[]> {
  const ctx = resolveScreenplaySceneContext(project, chapterId);
  const approvedParts = ctx.approved_parts.filter((p) => p.approval_status === 'approved');
  const directVideoSource = project.production_mode === 'direct_video' && project.story_blueprint
    ? {
        source_story_input: project.story_input,
        user_defined_facts: project.input_profile?.user_defined_facts ?? [],
        chapter_outline: project.story_blueprint.chapter_outlines.find((chapter) => chapter.chapter_id === chapterId) ?? null,
        story_structure: project.story_blueprint.story_structure,
        character_architecture: project.story_blueprint.character_architecture,
        world_building: project.story_blueprint.world_building,
        plot_architecture: project.story_blueprint.plot_architecture,
        ending_architecture: project.story_blueprint.ending_architecture,
      }
    : null;
  if (!directVideoSource && approvedParts.length === 0) {
    throw new Error('Only approved novel parts can be prepared for Screenplay & Shot Breakdown.');
  }

  const prompt = `Convert the approved story source for Chapter ${ctx.chapter_number} into a structured Cinematic Screenplay & Shot Readiness Breakdown (Scene -> Shot -> Visual Continuity -> Dialogue -> SFX/BGM cues).\n\nDIRECT VIDEO BLUEPRINT SOURCE:\n${directVideoSource ? JSON.stringify(directVideoSource, null, 2) : '(Novel Mode: use approved novel parts.)'}.

APPROVED PARTS:
${directVideoSource ? 'Not used in Direct Video Mode; use the approved Blueprint source above.' : JSON.stringify(
  approvedParts.map((p) => ({
    part_id: p.part_id,
    title: p.title,
    novel_text: p.novel_text,
  })),
  null,
  2
)}

CHARACTERS & VISUAL CONTINUITY MEMORY:
${JSON.stringify(
  {
    characters: ctx.characters,
    locations: ctx.locations,
    visual_continuity: ctx.visual_continuity,
  },
  null,
  2
)}`;

  const scenes = await executeStudioStructuredJson<Array<Omit<ScreenplaySceneBridge, 'chapter_id'>>>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: SCREENPLAY_BRIDGE_SCHEMA,
      signal: byok.signal,
      processScope: 'process_02',
      operationLabel: `Process 02 · Screenplay Bridge (${chapterId})`,
    },
    byok,
    client,
    runtimeOverrides
  );
  return scenes.map((s) => ({ ...s, chapter_id: chapterId }));
}

export async function convertChapterToScenesDirect(
  project: NovelProject,
  chapterId: string,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<SceneRecord[]> {
  const ctx = resolveScreenplaySceneContext(project, chapterId);
  const approvedParts = ctx.approved_parts.filter(
    (p) => p.approval_status === 'approved' || p.novel_text.trim().length > 0
  );

  const directVideoSource = project.production_mode === 'direct_video' && project.story_blueprint
    ? {
        source_story_input: project.story_input,
        user_defined_facts: project.input_profile?.user_defined_facts ?? [],
        chapter_outline: project.story_blueprint.chapter_outlines.find((chapter) => chapter.chapter_id === chapterId) ?? null,
        story_structure: project.story_blueprint.story_structure,
        character_architecture: project.story_blueprint.character_architecture,
        world_building: project.story_blueprint.world_building,
        plot_architecture: project.story_blueprint.plot_architecture,
        ending_architecture: project.story_blueprint.ending_architecture,
      }
    : null;

  const prompt = `${directVideoSource
    ? 'Convert the approved Blueprint story source into distinct film Screenplay Scenes.'
    : 'Convert this APPROVED Burmese novel chapter into distinct film Screenplay Scenes.'}
Create a new scene whenever location, time of day, or dramatic character grouping changes.
Keep action, dialogue, and scene titles in rich Burmese (with concise English cinematic descriptors in scene_description).
Preserve all Story Bible and Visual Continuity rules.

CHAPTER ${ctx.chapter_number}: ${ctx.chapter_title}
${directVideoSource ? 'DIRECT VIDEO MODE: Use the approved Blueprint below as the sole story source. Do not generate or depend on novel prose.' : 'NOVEL MODE: Adapt the approved novel prose below while preserving canon.'}
DIRECT VIDEO BLUEPRINT SOURCE:
${directVideoSource ? JSON.stringify(directVideoSource, null, 2) : '(Not applicable in Novel Mode)'}

APPROVED PARTS:
${JSON.stringify(
  approvedParts.map((p) => ({
    part_id: p.part_id,
    title: p.title,
    novel_text: p.novel_text,
  })),
  null,
  2
)}

CHARACTER IDENTITY & VOICE LOCK (MANDATORY):
- Use only the exact canonical character_id values supplied below. Never create, rename, merge, or substitute IDs.
- Return character_ids for every scene and character_id for every dialogue speaker. IDs must correspond exactly to the displayed character names.
- Each speaker's voice must preserve that character's stable pitch, timbre, resonance, pace, accent/dialect, articulation, and vocal signature. Emotional delivery may change; acoustic identity must not.
- If a character cannot be matched unambiguously to one supplied ID, do not guess; return no invented identity and flag the ambiguity in scene_description.
- Never include a character in a scene merely because they are a lead character.

CHARACTERS & LOCATIONS BIBLE:
${JSON.stringify(
  {
    characters: ctx.characters,
    locations: ctx.locations,
  },
  null,
  2
)}

VISUAL STYLE DIRECTION:
${ctx.visual_style_direction}\nDIRECT VIDEO BLUEPRINT SOURCE (authoritative when present; do not require or invent novel prose):\n${directVideoSource ? JSON.stringify(directVideoSource, null, 2) : 'Novel Mode: use approved parts.'}\n`;

  interface RawScene {
    scene_title: string;
    source_part_id: string;
    location: string;
    interior_or_exterior: string;
    day_or_night: string;
    characters: string[];
    character_ids: string[];
    action: string;
    dialogue: Array<{ character: string; character_id: string; parenthetical?: string; line: string }>;
    emotional_tone: string;
    scene_description: string;
  }

  const rawScenes = await executeStudioStructuredJson<RawScene[]>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: CHAPTER_TO_SCENES_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
      processScope: 'process_02',
      operationLabel: `Process 02 · Screenplay Breakdown (${chapterId})`,
    },
    byok,
    client,
    runtimeOverrides
  );

  if (!Array.isArray(rawScenes) || rawScenes.length === 0) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: byok.providerId,
      message: `${byok.providerId} returned no screenplay scenes. Please retry.`,
    });
  }

  const ts = nowIso();
  const baseNumber = project.scenes.length;

  return rawScenes.map((rs, idx) => {
    const identity = normalizeSceneCharacterReferences({
      characters: rs.characters ?? [],
      character_ids: rs.character_ids ?? [],
      dialogue: rs.dialogue ?? [],
    }, project.characters);
    if (identity.issues.length > 0) {
      throw new Error(`Character identity validation failed for generated scene "${rs.scene_title}": ${identity.issues.map((issue) => issue.message).join(' ')}`);
    }
    const intExt = rs.interior_or_exterior.toUpperCase();
    const tod = rs.day_or_night.toUpperCase();
    return stampSceneCanonProvenance(
      {
        scene_id: allocateId(project, 'SCENE'),
        scene_number: baseNumber + idx + 1,
        source_chapter_id: chapterId,
        source_part_id: rs.source_part_id || approvedParts[0]?.part_id || null,
        scene_title: rs.scene_title,
        location: rs.location,
        interior_or_exterior:
          intExt === 'EXT' ? 'EXT' : intExt === 'INT/EXT' ? 'INT/EXT' : 'INT',
        day_or_night:
          tod === 'DAY' ? 'DAY' : tod === 'DUSK' ? 'DUSK' : tod === 'DAWN' ? 'DAWN' : 'NIGHT',
        characters: rs.characters ?? [],
        character_ids: identity.character_ids,
        action: rs.action,
        dialogue: identity.dialogue,
        emotional_tone: rs.emotional_tone,
        scene_description: rs.scene_description,
        approval_status: 'draft',
        created_at: ts,
        updated_at: ts,
      },
      ctx.provenance
    );
  });
}

export async function generateShotsForSceneDirect(
  project: NovelProject,
  scene: SceneRecord,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions & {
    referenceImageResolver?: (url: string) => Promise<{ mimeType: string; base64Data: string } | null>;
  }
): Promise<ShotRecord[]> {
  const identity = normalizeSceneCharacterReferences(scene, project.characters);
  if (identity.issues.length > 0) {
    throw new Error(`Cannot generate shots until scene character identities are resolved: ${identity.issues.map((issue) => issue.message).join(' ')}`);
  }
  const normalizedScene: SceneRecord = { ...scene, character_ids: identity.character_ids, dialogue: identity.dialogue };
  const ctx = resolveShotProductionContext(project, normalizedScene);

  const refInstruction = buildReferenceStyleOnlyInstruction(
    project.visualStyleConfig?.activeAnimationReference
  );
  const refImageData = await resolveReferenceImageForStyle(project, runtimeOverrides);

  const prompt = `Break this APPROVED screenplay scene into 3 to 5 individual cinematic shots ready for Google Flow AI video generation.
CHARACTER ID & VOICE LOCK: Return exact character_ids per shot from this scene only. Preserve each character's stable pitch, timbre, resonance, pace, accent/dialect, articulation and vocal signature; emotional delivery may vary but acoustic identity cannot.
CRITICAL RULES:
- Every shot MUST be independent and self-contained. Never combine multiple shots into one prompt.
- Write first_frame_prompt, last_frame_prompt, motion_prompt, and negative_prompt in rich cinematic English for AI image/video generation (specify exact character clothing, facial traits, lighting, lens, framing).
- motion_prompt MUST use chronological timestamped micro-movements (e.g., "0.0s-1.5s: ... 1.5s-3.5s: ...").
- Keep dialogue in original Burmese from the scene, and specify voice_direction, sound_effects, ambient_sound, and background_music.
- Maintain strict visual continuity with character bibles and the previous shot.\n- Return exact character_ids per shot from this scene only. Do not identify characters by name alone.\n- Preserve each speaker's stable pitch, timbre, resonance, pace, accent/dialect, articulation, and vocal signature; emotional delivery can vary but the underlying voice identity cannot.\n- Every shot must list the exact character_ids visible or speaking in that shot; never use names as identity keys.\n- Preserve each assigned character's stable voice identity (pitch, timbre, resonance, pace, accent, articulation and vocal signature); emotion may vary but voice identity must not change.
${refInstruction ? `\n${refInstruction}\n` : ''}
SCENE TO BREAK DOWN:
${JSON.stringify(normalizedScene, null, 2)}

CHARACTERS & VISUAL CONTINUITY:
${JSON.stringify(
  {
    characters: ctx.characters,
    locations: ctx.locations,
    important_objects: ctx.important_objects,
    visual_continuity: ctx.visual_continuity,
    previous_shot_continuity: ctx.previous_shot_continuity,
    visual_style_direction: ctx.visual_style_direction,
  },
  null,
  2
)}`;

  type RawShot = Omit<ShotRecord, 'shot_id' | 'scene_id' | 'shot_number' | 'updated_at'>;
  const contentsParts: AiContentPart[] | undefined = refImageData
    ? [
        {
          text: 'STYLE REFERENCE IMAGE (apply ONLY visual rendering, line art, palette, lighting, and surface texture from this image; NEVER copy its characters, clothing, setting, or composition into the story):',
        },
        {
          inlineData: {
            mimeType: refImageData.mimeType,
            data: refImageData.base64Data,
          },
        },
      ]
    : undefined;

  const rawShots = await executeStudioStructuredJson<RawShot[]>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      contentsParts,
      responseSchema: SCENE_TO_SHOTS_SCHEMA,
      thinkingLevel: 'MEDIUM',
      signal: byok.signal,
      processScope: 'process_02',
      operationLabel: `Process 02 · Shot Breakdown (${scene.scene_id})`,
    },
    byok,
    client,
    runtimeOverrides
  );

  if (!Array.isArray(rawShots) || rawShots.length === 0) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: byok.providerId,
      message: `${byok.providerId} returned no shots for this scene. Please retry.`,
    });
  }

  const shotIdentityIssues = rawShots.flatMap((shot, index) => [
    ...validateShotCharacterIds(shot.character_ids, normalizedScene.character_ids ?? [], project.characters),
    ...validateShotDialogueSpeakerIds(shot.dialogue, normalizedScene, shot.character_ids),
  ].map((issue) => `Shot ${index + 1}: ${issue.message}`));
  if (shotIdentityIssues.length > 0) {
    throw new Error(`Shot character identity validation failed. ${shotIdentityIssues.join(' ')}`);
  }

  const ts = nowIso();
  const existingForScene = project.shots.filter((s) => s.scene_id === scene.scene_id).length;

  return rawShots.map((rs, idx) =>
    stampShotCanonProvenance(
      applyVisualStyleToShotRecord(
        {
          ...rs,
          shot_id: allocateId(project, 'SHOT'),
          scene_id: scene.scene_id,
          character_ids: rs.character_ids ?? [],
          character_identity_lock: buildCharacterIdentityLock(project.characters, rs.character_ids ?? []),
          shot_number: existingForScene + idx + 1,
          updated_at: ts,
        },
        project,
        normalizedScene
      ),
      ctx.provenance
    )
  );
}

export async function refineShotPromptsDirect(
  project: NovelProject,
  shot: ShotRecord,
  instruction: string,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions & {
    referenceImageResolver?: (url: string) => Promise<{ mimeType: string; base64Data: string } | null>;
  }
): Promise<Pick<ShotRecord, 'first_frame_prompt' | 'last_frame_prompt' | 'motion_prompt' | 'negative_prompt'>> {
  const canon = tryResolveApprovedCanonContext(project);
  const refInstruction = buildReferenceStyleOnlyInstruction(
    project.visualStyleConfig?.activeAnimationReference
  );
  const refImageData = await resolveReferenceImageForStyle(project, runtimeOverrides);

  const prompt = `Refine the AI image and video motion prompts for this cinematic shot based on the director's instruction.
DIRECTOR INSTRUCTION: ${instruction}

CURRENT SHOT:
${JSON.stringify(shot, null, 2)}

CANON CHARACTERS & VISUAL CONTINUITY:
${JSON.stringify(
  canon
    ? {
        characters: canon.character_architecture.map((c) => ({
          character_id: c.character_id,
          name: c.name,
          appearance: c.appearance,
          clothing: c.clothing,
          visual_identity_notes: c.visual_identity_notes,
        })),
        visual_continuity: canon.dynamic_memory.visual_continuity.slice(-8),
      }
    : project.story_memory.visual_continuity.slice(-8),
  null,
  2
)}

ACTIVE VISUAL STYLE DIRECTION:
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}
${refInstruction ? `\n${refInstruction}` : ''}`;

  const contentsParts: AiContentPart[] | undefined = refImageData
    ? [
        {
          text: 'STYLE REFERENCE IMAGE (apply visual rendering style only without changing story/character/environment identity):',
        },
        {
          inlineData: {
            mimeType: refImageData.mimeType,
            data: refImageData.base64Data,
          },
        },
      ]
    : undefined;

  return executeStudioStructuredJson(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      contentsParts,
      responseSchema: REFINE_SHOT_SCHEMA,
      signal: byok.signal,
      processScope: 'process_02',
      operationLabel: `Process 02 · Refine Shot (${shot.shot_id})`,
    },
    byok,
    client,
    runtimeOverrides
  );
}

export async function analyzeAnimationReferenceImagesDirect(
  inputs: StudioReferenceImageInput[],
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<ImageAnalysisResult[]> {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error('No images provided for multimodal animation classification.');
  }
  if (!byok?.keyId) {
    throw createMissingApiKeyError(byok?.providerId);
  }
  if (byok.signal?.aborted) {
    throw createAbortedRequestError(byok.providerId);
  }

  const rubricListText = ANIMATION_TYPE_RUBRICS.map(
    (r) => `${r.slotNumber}. ${r.id}: ${r.visualCriteria}`
  ).join('\n');

  const systemInstruction = `You are a Principal Animation & Visual Production Reference Classifier for Cinematic AI Studio.
Your job is to inspect uploaded reference images visually and classify each image independently against these EXACT 20 Animation Types:
${rubricListText}

CRITICAL ANALYSIS RULES:
1. Inspect every image strictly by its visual pixels: rendering technique, character proportions, outlines/line weight, color palette, shading, lighting, materials/textures (clay, yarn, paper, ink, CGI, pixels), depth/dimensionality, and visual composition cues.
2. NEVER guess based on image order or assumptions. Classify strictly what is visible.
3. For each image, score its fit against the top 3 best-matching categories (0-100 confidence) in candidate_rankings, ordered from highest to lowest.
4. "Custom Description" MUST ONLY be chosen when the image's visual style genuinely does not fit any of the other 19 predefined categories (e.g. if all 19 predefined categories score below 60). If Custom Description is selected, provide a concise descriptive custom_style_label. Do NOT use Custom Description as a lazy fallback when an existing category fits.
5. Set is_ambiguous=true when an image could plausibly belong to two categories (close top scores) or appears to be an unusable/non-stylistic image (set usable=false and explain in unusable_reason).
6. For style_profile.animationCharacteristics: ONLY state observable animation/staging characteristics supported by static visual evidence.`;

  const CHUNK_SIZE = 3;
  const CONCURRENCY = 3;
  const chunks: StudioReferenceImageInput[][] = [];
  for (let start = 0; start < inputs.length; start += CHUNK_SIZE) {
    chunks.push(inputs.slice(start, start + CHUNK_SIZE));
  }

  const chunkResults: ImageAnalysisResult[][] = new Array(chunks.length);
  let nextChunkIndex = 0;
  const sharedByok: StudioByokContext = byok.poolManager
    ? byok
    : { ...byok, poolManager: createStudioPoolManager(byok, runtimeOverrides) };

  const runWorker = async () => {
    while (nextChunkIndex < chunks.length) {
      if (byok.signal?.aborted) {
        throw createAbortedRequestError(byok.providerId);
      }
      const idx = nextChunkIndex++;
      const chunk = chunks[idx];
      const parts: AiContentPart[] = [];
      for (const img of chunk) {
        parts.push({
          text: `\n--- REFERENCE IMAGE ID: ${img.image_id} ---`,
        });
        parts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.base64Data,
          },
        });
      }

      const parsed = await executeStudioStructuredJson<{
        results: ImageAnalysisResult[];
      }>(
        {
          systemInstruction,
          userPrompt: `Analyze each of the following ${chunk.length} reference images individually. Return one entry in "results" per image_id in exact correspondence.`,
          contentsParts: parts,
          responseSchema: ANIMATION_CLASSIFICATION_SCHEMA,
          thinkingLevel: 'LOW',
          maxJsonRetries: 2,
          signal: byok.signal,
          processScope: 'process_02',
          operationLabel: `Process 02 · Animation Reference Analysis`,
        },
        sharedByok,
        client,
        runtimeOverrides
      );

      if (!parsed || !Array.isArray(parsed.results)) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: byok.providerId,
          message: `${byok.providerId} returned malformed classification results.`,
        });
      }

      chunkResults[idx] = parsed.results.map((item) => {
        const canonicalPred =
          item.primary_prediction === 'Unmatched'
            ? 'Unmatched'
            : canonicalizeAnimationTypeId(item.primary_prediction) || item.primary_prediction;

        return {
          image_id: item.image_id,
          usable: item.usable !== false,
          unusable_reason: item.unusable_reason ?? null,
          primary_prediction: canonicalPred,
          confidence_score: Math.max(
            0,
            Math.min(100, Math.round(Number(item.confidence_score) || 0))
          ),
          candidate_rankings: Array.isArray(item.candidate_rankings)
            ? item.candidate_rankings.map((c) => ({
                animationTypeId:
                  canonicalizeAnimationTypeId(c.animationTypeId) || c.animationTypeId,
                score: Math.max(0, Math.min(100, Math.round(Number(c.score) || 0))),
                reason: c.reason || '',
              }))
            : [],
          visual_characteristics: Array.isArray(item.visual_characteristics)
            ? item.visual_characteristics
            : [],
          classification_explanation: item.classification_explanation || '',
          custom_style_label: item.custom_style_label ?? null,
          is_ambiguous: Boolean(item.is_ambiguous),
          ambiguity_notes: item.ambiguity_notes ?? null,
          style_profile: item.style_profile ?? createEmptyStyleProfile(),
        };
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, () => runWorker())
  );

  return chunkResults.flat();
}

export async function generateMacroOutlineDirect(
  project: NovelProject,
  notes: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<NovelOutlineDraft> {
  const authorConstraints = buildAuthorConstraintProfile(project);
  const targetChapters = authorConstraints.targetChapterCount;
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const outputLanguage =
    project.story_input.language === 'english'
      ? 'English'
      : project.story_input.language === 'myanmar_english'
      ? 'Myanmar + English (bilingual)'
      : 'Myanmar';
  const selectedIdea =
    project.novel_ideas.find((idea) => idea.idea_id === project.selected_idea_id) ?? null;
  const promptContext = buildStoryAuthoringPromptContext(project, selectedIdea);
  const macroOutlineSchema = structuredClone(MACRO_OUTLINE_SCHEMA) as {
    properties: Record<string, Record<string, unknown>>;
  };
  macroOutlineSchema.properties.chapters.minItems = targetChapters;
  macroOutlineSchema.properties.chapters.maxItems = targetChapters;
  const prompt = `Execute STEP 1.5 MACRO NOVEL OUTLINE PLANNER for this novel project.
IMPORTANT:
SOURCE AUTHORITY (resolve conflicts in this order):
1. Explicit author-entered Story Input and user-controlled Advanced Author Configuration are hard constraints.
2. The selected approved idea is the approved creative premise; preserve its central mechanism and stakes.
3. The approved Story Concept and confirmed Story Bible facts clarify, but must not override explicit author facts.
4. The current Page 1.5 draft contains user edits; preserve its valid beats and chapter order unless they conflict with a higher-priority author constraint.
5. Input Profile ai_suggestions are optional suggestions, never established facts. Do not promote guesses into canon.
If sources genuinely conflict, do not silently choose or invent a resolution; retain the author facts and state the unresolved conflict in an appropriate note.

- Generate ONLY a lightweight Macro Narrative Spine (beginning_arc, development_arc, climax_arc, planned_ending, central_conflict, plot_threads, and exactly ${targetChapters} chapter outlines CH_001..CH_${String(targetChapters).padStart(3, '0')}).
- Do NOT write chapter prose and do NOT invent an immutable Story Bible or exhaustive World/Cast encyclopedia (Step 1.6 handles deep Story Blueprint Canon separately).
- Preserve explicit user-defined facts, approved idea/concept, requested audience, genre, tone, point of view, and ending direction. Do not silently contradict or replace them.
- Treat INPUT PROFILE user_defined_facts as hard constraints. Treat ai_suggestions as optional suggestions only.
- Preserve the user's current Page 1.5 outline draft and its chapter order; refine and complete it rather than discarding user-edited beats.
- CONTINUATION RULE: when the requested chapter count exceeds the current outline length, treat every existing chapter as established canon. Preserve its chapter ID, order, title, user-authored beats, and causal events; write only the newly added chapter slots as a forward continuation after the last existing chapter. Do not restart, recap, compress, or replace earlier chapters.
QUALITY BAR (do not trade coherence for complexity):
- Build a clear cause-and-effect chain from the opening disruption to the earned ending; every chapter must change the situation.
- Escalate stakes and opposition progressively. Avoid repetitive investigations, filler chapters, convenient coincidences, and repeated exposition.
- Give every chapter a distinct dramatic function, a meaningful turning point, and a forward-driving hook or transition.
- Make each subplot develop alongside the main conflict and specify a plausible setup, progression, and payoff.
- Seed important revelations before they occur; ensure clues, character decisions, and consequences logically support each reveal.
- Track protagonist and key supporting-character emotional changes; do not let characters act only to deliver information.
- Write all narrative fields in the requested output language: ${outputLanguage}.

AUTHOR-ENTERED STORY INPUT:
${JSON.stringify(promptContext.authorInput, null, 2)}

USER FACTS, AI SUGGESTIONS & OPEN QUESTIONS:
${JSON.stringify(promptContext.inputProfile, null, 2)}

SELECTED APPROVED IDEA SOURCE:
${JSON.stringify(promptContext.selectedIdea, null, 2)}

STORY CONCEPT SUMMARY:
${JSON.stringify(promptContext.storyConcept, null, 2)}

CONFIRMED STORY CANON FACTS:
${JSON.stringify(promptContext.confirmedCanon, null, 2)}

CURRENT PAGE 1.5 OUTLINE DRAFT (preserve user-edited beats and chapter order):
${JSON.stringify(project.chapter_outline ?? [], null, 2)}

NORMALIZED WRITING PREFERENCES:
${JSON.stringify(promptContext.writingPreferences, null, 2)}

ADDITIONAL AUTHOR-DEFINED CHARACTER / WORLD / CHAPTER DETAILS:
${JSON.stringify(promptContext.authorSpecificDetails, null, 2)}

EXPLICIT AUTHOR CONSTRAINT PROFILE (hard constraints must not be overridden):
${JSON.stringify(authorConstraints, null, 2)}

ADDITIONAL NOTES:
${notes || 'None'}`;

  const raw = await executeStudioStructuredJson<NovelOutlineDraft>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY + '\nFor this Story Outline generation request, honor the explicit output language requested by the author: ' + outputLanguage + '.',
      userPrompt: prompt,
      responseSchema: macroOutlineSchema,
      thinkingLevel: 'MEDIUM',
      maxJsonRetries: 0,
      signal: byok.signal,
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operationLabel: 'Generate Story Outline (Step 1.5)',
    },
    byok,
    client,
    runtimeOverrides
  );

  validateChapterSequence(raw.chapters ?? [], targetChapters, 'outline');
  await reviewStoryStageDirect('Approved Idea + Story Concept', 'Story Outline', { selectedIdea, storyConcept: promptContext.storyConcept, confirmedCanon: promptContext.confirmedCanon, targetChapters }, raw, byok, client, runtimeOverrides);
  validateRequiredAuthorEntities(authorConstraints, JSON.stringify(raw.chapters), 'outline');

  if (!Array.isArray(raw.chapters) || raw.chapters.length !== targetChapters) {
    throw new Error(
      `AI_INCOMPLETE_STORY_OUTLINE: Expected exactly ${targetChapters} chapters, but received ${Array.isArray(raw.chapters) ? raw.chapters.length : 0}. Please regenerate the outline.`
    );
  }

  const normalizedChapters = raw.chapters.map((ch, idx) => {
    const chNum = idx + 1;
    const chId = `CH_${String(chNum).padStart(3, '0')}`;
    const objective = ch.objective?.trim() || ch.chapter_summary?.trim() || '';
    const chars = Array.isArray(ch.characters_involved)
      ? ch.characters_involved.map((s) => s.trim()).filter(Boolean)
      : [];
    const plannedParts =
      Array.isArray(ch.planned_parts) && ch.planned_parts.length > 0
        ? ch.planned_parts.map((p, pIdx) => ({
            part_number: pIdx + 1,
            title: p.title?.trim() || `အခန်း (${chNum}) · အပိုင်း ${pIdx + 1}`,
            narrative_objective: p.narrative_objective?.trim() || objective,
            expected_characters:
              Array.isArray(p.expected_characters) && p.expected_characters.length > 0
                ? p.expected_characters
                : chars.slice(0, 3),
            location_id: p.location_id ?? null,
          }))
        : [
            {
              part_number: 1,
              title: `အခန်း (${chNum}) · အပိုင်း ၁`,
              narrative_objective: objective || `အခန်း (${chNum}) အဖွင့်`,
              expected_characters: chars.slice(0, 3),
              location_id: null,
            },
          ];

    return {
      chapter_id: chId,
      chapter_number: chNum,
      title: ch.title?.trim() || `အခန်း (${chNum})`,
      objective,
      chapter_summary: ch.chapter_summary?.trim() || objective,
      characters_involved: chars,
      location: ch.location?.trim() || project.story_input.setting_and_era || '',
      conflict: ch.conflict?.trim() || raw.central_conflict || '',
      key_turning_point: ch.key_turning_point?.trim() || objective,
      ending_hook_or_transition: ch.ending_hook_or_transition?.trim() || '',
      planned_parts: plannedParts,
      estimated_parts_count: plannedParts.length,
      status: 'not_started' as const,
      approval_status: 'not_required' as const,
    };
  });

  const preservedChapterCount = extractContinuationChapterCount(notes);
  if (preservedChapterCount !== null) {
    const existingChapters = (project.chapter_outline ?? []).slice(0, preservedChapterCount);
    if (existingChapters.length !== preservedChapterCount) {
      throw new Error('AUTHOR_INPUT_COMPLIANCE_CONTINUATION_SOURCE_MISSING: The saved outline does not contain the complete chapter range requested for preservation.');
    }
    validateContinuationPreservation(
      existingChapters,
      normalizedChapters.slice(0, preservedChapterCount)
    );
  }

  return {
    title: raw.title?.trim() || project.story_input.title || project.project.title,
    premise: raw.premise?.trim() || project.story_input.raw_idea || '',
    beginning_arc: raw.beginning_arc?.trim() || '',
    development_arc: raw.development_arc?.trim() || '',
    climax_arc: raw.climax_arc?.trim() || '',
    planned_ending: raw.planned_ending?.trim() || project.story_input.planned_ending || '',
    central_conflict: raw.central_conflict?.trim() || project.story_input.central_conflict || '',
    plot_threads: (raw.plot_threads ?? []).map((t, idx) => ({
      thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
      title: t.title || `ဇာတ်လမ်းလမ်းကြောင်း (${idx + 1})`,
      description: t.description || '',
      planned_resolution: t.planned_resolution || '',
    })),
    chapters: normalizedChapters,
  };
}

export async function generateFullStoryBlueprintDirect(
  project: NovelProject,
  notes: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<BlueprintPayloadInput> {
  const authorConstraints = buildAuthorConstraintProfile(project);
  const targetChapters = Math.max(2, Math.min(200, project.chapter_outline?.length || authorConstraints.targetChapterCount));
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const outputLanguage =
    project.story_input.language === 'english'
      ? 'English'
      : project.story_input.language === 'myanmar_english'
      ? 'Myanmar + English (bilingual)'
      : 'Myanmar';
  const selectedIdea =
    project.novel_ideas.find((idea) => idea.idea_id === project.selected_idea_id) ?? null;
  const promptContext = buildStoryAuthoringPromptContext(project, selectedIdea);
  const blueprintSchema = structuredClone(FULL_STORY_BLUEPRINT_SCHEMA) as {
    properties: Record<string, Record<string, unknown>>;
  };
  blueprintSchema.properties.chapter_outlines.minItems = targetChapters;
  blueprintSchema.properties.chapter_outlines.maxItems = targetChapters;
  const prompt = `Execute V5 FULL STORY BLUEPRINT ARCHITECT for this novel project.
IMPORTANT:
CANON AUTHORITY (resolve conflicts in this order):
1. Explicit author-defined facts and approved decisions are immutable constraints unless the author changes them.
2. The approved Page 1.5 Story Outline is the authoritative macro plot: preserve exact chapter count, order, key events, turning points, plot threads, and ending direction.
3. The selected approved idea and approved Story Concept define the core premise and central dramatic question.
4. Story Bible and Advanced Author Configuration define character, world, tone, style, and continuity constraints.
5. Input Profile ai_suggestions are optional only; never treat them as facts.
Expand the approved plan with causal detail, character motivation, emotional progression, and continuity links. Do not add twists or subplots that undermine established facts or the approved outline. Surface genuine contradictions rather than silently rewriting canon.

- Design the ENTIRE novel plan from beginning to planned ending BEFORE any chapter prose is written.
- Do NOT write full chapter prose. Produce the structured Blueprint and exactly ${targetChapters} chapter outlines in the requested output language: ${outputLanguage}.
- Every character must have stable IDs (CHAR_001, CHAR_002...) and every location/rule/object must have stable IDs (LOC_001..., RULE_001..., OBJ_001...).
- Every chapter outline (CH_001..CH_${String(targetChapters).padStart(3, '0')}) must cover purpose, key events, important scenes, characters involved, location, conflict, emotional progression, new information revealed, foreshadowing, continuity dependencies, ending hook, and connection to next chapter.
- PAGE 1.5 REVIEWED OUTLINE is the authoritative chapter sequence and macro plot. Preserve its chapter count, order, core events, plot threads, turning points, and ending direction. Expand it into a detailed blueprint; do not replace it with a different story.
- Preserve explicit user-defined facts and approved decisions. Treat INPUT PROFILE user_defined_facts as hard constraints and ai_suggestions as optional only. If there is a genuine contradiction, surface it in the blueprint rather than silently changing canon.
QUALITY BAR (complete-novel architecture, not an encyclopedia):
- Every major character needs a concrete goal, motivation, fear or flaw, personal stakes, agency, and a believable arc; supporting characters must affect events rather than exist as decoration.
- The opposing force must have understandable motives, resources, and strategies that create credible pressure.
- Make every subplot causally relevant to the main plot and give it a setup, turning point, and payoff.
- Define world rules, limitations, and consequences only where they influence choices or conflict; avoid decorative lore dumps.
- Ensure twists are earned by earlier clues and character choices. Avoid arbitrary revelations, convenient rescues, contradictions, and repetitive chapter beats.
- Make chapter-to-chapter cause and effect explicit, with rising stakes, emotional progression, continuity dependencies, and purposeful transitions.


AUTHOR-ENTERED STORY INPUT:
${JSON.stringify(promptContext.authorInput, null, 2)}

SELECTED APPROVED IDEA SOURCE:
${JSON.stringify(promptContext.selectedIdea, null, 2)}

STORY CONCEPT SUMMARY:
${JSON.stringify(promptContext.storyConcept, null, 2)}

USER FACTS, AI SUGGESTIONS & OPEN QUESTIONS:
${JSON.stringify(promptContext.inputProfile, null, 2)}

PAGE 1.5 REVIEWED STORY OUTLINE:
${JSON.stringify(project.chapter_outline ?? [], null, 2)}

CONFIRMED STORY CANON FACTS:
${JSON.stringify(promptContext.confirmedCanon, null, 2)}

EXISTING PAGE 1.6 EDITABLE BLUEPRINT WORKSPACE (exclude version history and Page 1.5 chapter sequence):
${JSON.stringify(promptContext.blueprintWorkspace, null, 2)}

NORMALIZED WRITING PREFERENCES:
${JSON.stringify(promptContext.writingPreferences, null, 2)}

ADDITIONAL AUTHOR-DEFINED CHARACTER / WORLD / CHAPTER DETAILS:
${JSON.stringify(promptContext.authorSpecificDetails, null, 2)}

EXPLICIT AUTHOR CONSTRAINT PROFILE (hard constraints must not be overridden):
${JSON.stringify(authorConstraints, null, 2)}

GENERATION BUDGET / TARGET CHAPTER LENGTH:
${JSON.stringify(project.generation_budget_settings ?? null, null, 2)}

ADDITIONAL ARCHITECT NOTES:
${notes || 'None'}

VISUAL STYLE DIRECTION (DO NOT ALTER STORY PROSE):
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}`;

  interface RawBlueprintOutput {
    main_story_info: BlueprintPayloadInput['main_story_info'];
    story_structure: BlueprintPayloadInput['story_structure'];
    character_architecture: BlueprintPayloadInput['character_architecture'];
    world_building: {
      setting_and_era: string;
      historical_period?: string;
      geography?: string;
      cultures?: string;
      political_structures?: string;
      technology_or_magic_rules?: string;
      limitations_and_consequences?: string;
      atmosphere_and_culture: string;
      locations: WorldBible['locations'];
      rules_and_constraints: WorldBible['rules'];
      important_objects: Array<{
        object_id: string;
        name: string;
        description: string;
        narrative_role: string;
      }>;
    };
    plot_architecture: BlueprintPayloadInput['plot_architecture'];
    ending_architecture: BlueprintPayloadInput['ending_architecture'];
    chapter_outlines: Array<{
      chapter_id?: string;
      chapter_number?: number;
      title: string;
      objective: string;
      key_turning_point: string;
      chapter_summary?: string;
      purpose_in_story?: string;
      key_events?: string[];
      important_scenes?: string[];
      characters_involved?: string[];
      location?: string;
      locations_used?: string[];
      conflict?: string;
      emotional_arc?: string;
      new_information_revealed?: string[];
      foreshadowing?: string[];
      continuity_dependencies?: string[];
      ending_hook_or_transition?: string;
      expected_connection_to_next?: string;
      estimated_word_length?: number;
    }>;
  }

  const raw = await executeStudioStructuredJson<RawBlueprintOutput>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY + '\nFor this Story Blueprint generation request, honor the explicit output language requested by the author: ' + outputLanguage + '.',
      userPrompt: prompt,
      responseSchema: blueprintSchema,
      thinkingLevel: 'MEDIUM',
      maxJsonRetries: 0,
      signal: byok.signal,
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operationLabel: 'Generate Story Blueprint (Step 1.6)',
    },
    byok,
    client,
    runtimeOverrides
  );

  validateChapterSequence(raw.chapter_outlines ?? [], targetChapters, 'blueprint');
  await reviewStoryStageDirect('Reviewed Story Outline', 'Story Blueprint', { approvedOutline: project.chapter_outline, selectedIdea, storyConcept: promptContext.storyConcept, confirmedCanon: promptContext.confirmedCanon }, raw, byok, client, runtimeOverrides);
  validateRequiredAuthorEntities(authorConstraints, JSON.stringify(raw), 'blueprint');

  if (!Array.isArray(raw.chapter_outlines) || raw.chapter_outlines.length !== targetChapters) {
    throw new Error(
      `AI_INCOMPLETE_STORY_BLUEPRINT: Expected exactly ${targetChapters} chapter outlines, but received ${Array.isArray(raw.chapter_outlines) ? raw.chapter_outlines.length : 0}. Please regenerate the blueprint.`
    );
  }

  const normalizedOutlines: ChapterOutlineItem[] = raw.chapter_outlines.map((ch, idx) => {
    const chId = `CH_${String(idx + 1).padStart(3, '0')}`;
    const events = ch.key_events ?? [];
    const scenes = ch.important_scenes ?? [];
    const chars = ch.characters_involved ?? [];
    const firstLocId = raw.world_building?.locations?.[0]?.location_id ?? null;
    const plannedParts = (events.length > 0 ? events.slice(0, 2) : [ch.objective]).map((ev, pIdx) => ({
      part_number: pIdx + 1,
      title: scenes[pIdx] || `အပိုင်း ${pIdx + 1}`,
      narrative_objective: ev || ch.objective,
      expected_characters: chars,
      location_id: firstLocId,
    }));

    return {
      chapter_id: chId,
      chapter_number: idx + 1,
      title: ch.title || `အခန်း ${idx + 1}`,
      objective: ch.objective || ch.purpose_in_story || '',
      key_turning_point: ch.key_turning_point || '',
      estimated_parts_count: plannedParts.length,
      planned_parts: plannedParts,
      status: 'not_started',
      approval_status: 'not_required',
      chapter_summary: ch.chapter_summary || ch.objective || '',
      purpose_in_story: ch.purpose_in_story || ch.objective || '',
      key_events: events,
      important_scenes: scenes,
      characters_involved: chars,
      location: ch.location || ch.locations_used?.[0] || raw.world_building?.setting_and_era || '',
      locations_used: ch.locations_used ?? (ch.location ? [ch.location] : []),
      conflict: ch.conflict || ch.key_turning_point || raw.plot_architecture?.central_conflict || '',
      emotional_arc: ch.emotional_arc || raw.main_story_info?.tone || '',
      new_information_revealed: ch.new_information_revealed ?? [],
      foreshadowing: ch.foreshadowing ?? [],
      continuity_dependencies: ch.continuity_dependencies ?? [],
      ending_hook_or_transition: ch.ending_hook_or_transition || '',
      expected_connection_to_next: ch.expected_connection_to_next || '',
      estimated_word_length: ch.estimated_word_length || settings.target_chapter_length_words,
    };
  });

  return {
    main_story_info: {
      ...raw.main_story_info,
      title: raw.main_story_info?.title || project.story_input.title || project.project.title,
      genre: raw.main_story_info?.genre ?? project.project.genre,
    },
    story_structure: raw.story_structure,
    character_architecture: raw.character_architecture ?? [],
    world_building: {
      ...raw.world_building,
      locations: raw.world_building?.locations ?? [],
      rules_and_constraints: raw.world_building?.rules_and_constraints ?? [],
      important_objects: (raw.world_building?.important_objects ?? []).map((o) => ({
        ...o,
        current_owner_id: null,
        current_location_id: null,
      })),
    },
    plot_architecture: raw.plot_architecture,
    ending_architecture: raw.ending_architecture,
    chapter_outlines: normalizedOutlines,
    source_tag: project.story_input.raw_idea.trim() ? 'USER INPUT' : 'AI GENERATED',
  };
}

export async function regenerateBlueprintSectionDirect<K extends BlueprintSectionKey>(
  project: NovelProject,
  sectionKey: K,
  instruction: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryBlueprintRecord[K]> {
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const bp = project.story_blueprint;
  const prompt = `Regenerate ONLY the "${sectionKey}" section of the Story Blueprint in rich literary Burmese while preserving consistency with all other sections.
USER INSTRUCTION: ${instruction?.trim() || 'Refine clarity, dramatic tension, and cinematic visual consistency.'}

CURRENT BLUEPRINT SUMMARY:
${JSON.stringify(
  {
    main_story_info: bp?.main_story_info,
    story_structure: bp?.story_structure,
    plot_architecture: bp?.plot_architecture,
    ending_architecture: bp?.ending_architecture,
    current_section_value: bp ? bp[sectionKey] : null,
  },
  null,
  2
)}`;

  const raw = await executeStudioStructuredJson<{ section_value: StoryBlueprintRecord[K] }>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: getBlueprintSectionSchema(sectionKey),
      thinkingLevel: 'MEDIUM',
      maxJsonRetries: 0,
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  return raw.section_value;
}

export async function regenerateChapterOutlineDirect(
  project: NovelProject,
  chapterId: string,
  instruction: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<ChapterOutlineItem> {
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const bp = project.story_blueprint;
  const currentOutline =
    bp?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    project.chapter_outline.find((c) => c.chapter_id === chapterId);
  if (!currentOutline) {
    throw new Error(`Chapter outline ${chapterId} not found.`);
  }

  const prompt = `Regenerate ONLY the outline for Chapter ${currentOutline.chapter_number} (${chapterId}) in Burmese while staying consistent with the Story Blueprint and neighboring chapters.
USER INSTRUCTION: ${instruction?.trim() || 'Improve dramatic pacing, turning point, and continuity hook.'}

BLUEPRINT ESSENTIALS:
${JSON.stringify(
  {
    main_story_info: bp?.main_story_info,
    plot_architecture: bp?.plot_architecture,
    ending_architecture: bp?.ending_architecture,
    current_outline: currentOutline,
  },
  null,
  2
)}`;

  const raw = await executeStudioStructuredJson<ChapterOutlineItem>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: SINGLE_CHAPTER_OUTLINE_SCHEMA,
      thinkingLevel: 'LOW',
      maxJsonRetries: 0,
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  return {
    ...currentOutline,
    ...raw,
    chapter_id: currentOutline.chapter_id,
    chapter_number: currentOutline.chapter_number,
  };
}

export async function generateSingleChapterStreamedDirect(
  project: NovelProject,
  chapterId: string,
  mode: 'generate' | 'revise' | 'rewrite' | 'regenerate',
  options: {
    userInstruction?: string;
    existingChunks?: ChapterChunkState[];
    retryChunkIndex?: number;
    onChunkProgress?: (update: SingleChapterStreamProgress) => void | Promise<void>;
    onRetryWait?: (info: {
      chunkIndex: number;
      retryAfterMs: number;
      message: string;
      attempt: number;
    }) => void;
  } = {},
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<SingleChapterDraftPayload> {
  const canon = project.story_blueprint ? resolveApprovedCanonContext(project) : null;
  const outline = canon
    ? canon.chapter_outlines.find((c) => c.chapter_id === chapterId)
    : project.chapter_outline.find((c) => c.chapter_id === chapterId);
  if (!outline) {
    throw new Error(`Chapter outline ${chapterId} not found in Story Blueprint.`);
  }

  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const selectiveContext = buildSelectiveChapterContext(
    project,
    chapterId,
    settings.context_budget_tokens,
    { requireApprovedCanon: Boolean(project.story_blueprint) }
  );
  const budget = evaluateChapterBudget({
    promptText: JSON.stringify(selectiveContext),
    outline,
    provider: byok.providerId,
    modelId: byok.modelId,
    settings,
  });

  const chunks: ChapterChunkState[] =
    options.existingChunks && options.existingChunks.length > 0
      ? structuredClone(options.existingChunks)
      : planChapterChunks(project, chapterId);

  const existingChapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const previousProseForRevision =
    mode === 'revise'
      ? existingChapter?.versions?.[existingChapter.versions.length - 1]?.compiled_prose ??
        existingChapter?.parts.map((p) => p.novel_text).join('\n\n') ??
        ''
      : '';

  let accumulatedText = '';
  let lastSummary = '';
  let lastEnding = '';
  let lastTitle = outline.title;
  const allIssues: ContinuityIssue[] = [];
  let lastQualityReport: SingleChapterDraftPayload['quality_report'] | undefined;
  const mergedProposal = createEmptyMemoryUpdateProposal();
  let totalActualInputTokens = 0;
  let totalActualOutputTokens = 0;

  interface RawChapterOutput {
    title: string;
    novel_text: string;
    chapter_summary: string;
    chapter_ending: string;
    continuity_issues: Array<{
      severity: string;
      category: string;
      description: string;
      suggested_fix: string;
    }>;
    quality_report: {
      score: number;
      overall_result: string;
      strengths: string[];
      weaknesses: string[];
      required_corrections: string[];
      optional_improvements: string[];
    };
    memory_update_proposal: {
      new_facts: string[];
      character_changes: Array<{
        character_id: string;
        character_name: string;
        location_name: string;
        physical_condition: string;
        emotional_condition: string;
        new_knowledge: string[];
        new_possessions: string[];
        removed_possessions?: string[];
        clothing: string;
        visual_change_note: string;
      }>;
      timeline_events: Array<{
        event_description: string;
        story_time: string;
        involved_characters: string[];
      }>;
      plot_thread_changes: Array<{
        action: string;
        title: string;
        description: string;
        planned_resolution?: string;
      }>;
      location_changes?: Array<{
        location_id?: string;
        name: string;
        atmosphere: string;
        visual_details: string;
      }>;
      object_changes?: Array<{
        object_id?: string;
        name: string;
        new_owner_id?: string;
        new_location_id?: string;
        note: string;
      }>;
    };
  }

  for (let idx = 0; idx < chunks.length; idx += 1) {
    if (byok.signal?.aborted) {
      throw createAbortedRequestError(byok.providerId);
    }

    const chunk = chunks[idx];
    const shouldSkipCompleted =
      chunk.status === 'completed' &&
      chunk.prose_text.trim().length > 0 &&
      (typeof options.retryChunkIndex !== 'number' || chunk.chunk_index !== options.retryChunkIndex);

    if (shouldSkipCompleted) {
      accumulatedText = [accumulatedText, chunk.prose_text.trim()].filter(Boolean).join('\n\n');
      lastSummary = [lastSummary, chunk.summary].filter(Boolean).join(' ');
      lastEnding = chunk.ending_state || lastEnding;
      continue;
    }

    chunk.status = 'generating';
    chunk.error_message = null;
    chunk.updated_at = nowIso();
    await options.onChunkProgress?.({
      chunkIndex: chunk.chunk_index,
      totalChunks: chunks.length,
      textDelta: '',
      accumulatedText,
      chunks: structuredClone(chunks),
    });

    const chunkTargetInstruction =
      chunks.length > 1
        ? `CHUNK ${chunk.chunk_index} OF ${chunks.length}: "${chunk.title}"
Narrative Focus for this chunk: ${chunk.narrative_focus}
Continue seamlessly from preceding chunk ending: ${
            lastEnding || selectiveContext.previousChapterEnding || 'Chapter opening'
          }`
        : `Write the complete single chapter "${outline.title}" in literary Burmese prose.`;

    const modeDirective =
      mode === 'revise' && previousProseForRevision
        ? `MODE: REVISE existing chapter draft according to USER INSTRUCTION: "${options.userInstruction || ''}"\nEXISTING DRAFT:\n${previousProseForRevision}`
        : mode === 'rewrite' || mode === 'regenerate'
        ? `MODE: REWRITE/REGENERATE fresh Burmese literary prose for this chapter. USER INSTRUCTION: "${options.userInstruction || 'Strengthen literary atmosphere and continuity.'}"`
        : `MODE: GENERATE strictly Chapter ${outline.chapter_number} ONLY. USER DIRECTION: "${options.userInstruction || 'Follow Blueprint & Chapter Outline faithfully.'}"`;

    const prompt = `Execute SINGLE-CHAPTER NOVEL WRITER + CONTINUITY VALIDATOR + QUALITY EVALUATOR + PROPOSED MEMORY UPDATE.
CRITICAL RULES:
- Write ONLY Chapter ${outline.chapter_number}: ${outline.title}. NEVER write future chapters!
- ${chunkTargetInstruction}
- ${modeDirective}
- Write vivid, literary Burmese prose (dialogue, atmosphere, sensory pacing) in novel_text — NEVER a synopsis!
- Stay strictly consistent with Approved Blueprint Summary, Selective Continuity Memory, and Previous Chapter Ending.

SELECTIVE CONTEXT & CONTINUITY MEMORY (Token estimate: ~${selectiveContext.estimatedContextTokens}):
${JSON.stringify(selectiveContext, null, 2)}`;

    let streamedChunkRaw = '';
    try {
      const raw = await executeStudioStructuredJson<RawChapterOutput>(
        {
          systemInstruction: CORE_SYSTEM_IDENTITY,
          userPrompt: prompt,
          responseSchema: SINGLE_CHAPTER_PROSE_SCHEMA,
          maxTokens: Math.min(budget.effectiveOutputBudgetTokens, 8192),
          thinkingLevel: 'MEDIUM',
          maxJsonRetries: 0,
          stream: true,
          signal: byok.signal,
          onStreamReset: () => {
            streamedChunkRaw = '';
          },
          onChunk: (delta) => {
            streamedChunkRaw += delta;
            void options.onChunkProgress?.({
              chunkIndex: chunk.chunk_index,
              totalChunks: chunks.length,
              textDelta: delta,
              accumulatedText: [accumulatedText, streamedChunkRaw].filter(Boolean).join('\n\n'),
              chunks: structuredClone(chunks),
            });
          },
        },
        byok,
        client,
        runtimeOverrides
      );

      const chunkProse = (raw.novel_text || '').trim();
      if (!chunkProse || chunkProse.length < 120) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: byok.providerId,
          message: `${byok.providerId} returned empty or truncated prose for chunk ${chunk.chunk_index}/${chunks.length}. Retry this chunk safely without losing completed chunks.`,
        });
      }

      if (idx > 0 && chunks[idx - 1].prose_text.trim() === chunkProse) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: byok.providerId,
          message: `Duplicate prose detected in chunk ${chunk.chunk_index}. Please retry this chunk.`,
        });
      }

      chunk.prose_text = chunkProse;
      chunk.summary = raw.chapter_summary || '';
      chunk.ending_state = raw.chapter_ending || '';
      chunk.status = 'completed';
      chunk.error_message = null;
      chunk.updated_at = nowIso();

      accumulatedText = [accumulatedText, chunkProse].filter(Boolean).join('\n\n');
      lastTitle = raw.title || lastTitle;
      lastSummary = [lastSummary, raw.chapter_summary].filter(Boolean).join(' ');
      lastEnding = raw.chapter_ending || lastEnding;

      for (const issue of raw.continuity_issues ?? []) {
        const sev = issue.severity.toUpperCase();
        const validSev =
          sev === 'CRITICAL' || sev === 'MAJOR' || sev === 'MINOR' || sev === 'INFO'
            ? sev
            : 'INFO';
        allIssues.push({
          issue_id: `CONT_${String(allIssues.length + 1).padStart(3, '0')}`,
          severity: validSev,
          category: issue.category,
          description: issue.description,
          suggested_fix: issue.suggested_fix,
          resolved: false,
        });
      }

      if (raw.quality_report) {
        lastQualityReport = {
          ...raw.quality_report,
          status: 'evaluated',
        };
      }

      if (raw.memory_update_proposal) {
        mergedProposal.new_facts.push(...(raw.memory_update_proposal.new_facts ?? []));
        mergedProposal.character_changes.push(
          ...(raw.memory_update_proposal.character_changes ?? []).map((c) => ({
            character_id: c.character_id,
            character_name: c.character_name,
            location_id: null,
            location_name: c.location_name || null,
            physical_condition: c.physical_condition || null,
            emotional_condition: c.emotional_condition || null,
            new_knowledge: c.new_knowledge ?? [],
            new_possessions: c.new_possessions ?? [],
            removed_possessions: c.removed_possessions ?? [],
            clothing: c.clothing || null,
            relationship_updates: [],
            visual_change_note: c.visual_change_note || null,
          }))
        );
        mergedProposal.timeline_events.push(
          ...(raw.memory_update_proposal.timeline_events ?? []).map((evt, eIdx) => ({
            event_id: `EVENT_PROP_${chunk.chunk_index}_${eIdx + 1}`,
            event_description: evt.event_description,
            story_time: evt.story_time,
            location_id: null,
            involved_characters: evt.involved_characters ?? [],
            chapter_id: chapterId,
            part_id: null,
            event_status: 'proposed' as const,
          }))
        );
        mergedProposal.plot_thread_changes.push(
          ...(raw.memory_update_proposal.plot_thread_changes ?? []).map((pt) => ({
            action:
              pt.action === 'resolve'
                ? ('resolve' as const)
                : pt.action === 'advance'
                ? ('advance' as const)
                : ('introduce' as const),
            thread_id: null,
            title: pt.title,
            description: pt.description,
            planned_resolution: pt.planned_resolution ?? null,
          }))
        );
        mergedProposal.location_changes.push(
          ...(raw.memory_update_proposal.location_changes ?? []).map((lc) => ({
            location_id: lc.location_id ?? null,
            name: lc.name,
            atmosphere: lc.atmosphere,
            visual_details: lc.visual_details,
          }))
        );
        mergedProposal.object_changes.push(
          ...(raw.memory_update_proposal.object_changes ?? []).map((oc) => ({
            object_id: oc.object_id ?? null,
            name: oc.name,
            new_owner_id: oc.new_owner_id ?? null,
            new_location_id: oc.new_location_id ?? null,
            note: oc.note,
          }))
        );
      }

      totalActualInputTokens += selectiveContext.estimatedContextTokens;
      totalActualOutputTokens += Math.round(chunkProse.length / 2);

      await options.onChunkProgress?.({
        chunkIndex: chunk.chunk_index,
        totalChunks: chunks.length,
        textDelta: '',
        accumulatedText,
        chunks: structuredClone(chunks),
      });
    } catch (err) {
      const wasAborted =
        Boolean(byok.signal?.aborted) ||
        (err instanceof AiClientError && err.code === 'REQUEST_ABORTED');
      chunk.status = wasAborted ? 'pending' : 'failed';
      chunk.error_message = wasAborted
        ? null
        : err instanceof Error
        ? err.message
        : String(err);
      chunk.updated_at = nowIso();
      await options.onChunkProgress?.({
        chunkIndex: chunk.chunk_index,
        totalChunks: chunks.length,
        accumulatedText,
        chunks: structuredClone(chunks),
      });
      throw err;
    }
  }

  return {
    chapter_id: chapterId,
    title: lastTitle || outline.title,
    novel_text: accumulatedText,
    chapter_summary: lastSummary.trim(),
    chapter_ending: lastEnding.trim(),
    continuity_report: {
      status: allIssues.some((i) => i.severity === 'CRITICAL') ? 'blocked_critical' : 'passed',
      checked_at: nowIso(),
      issues: allIssues,
    },
    quality_report: lastQualityReport,
    memory_update_proposal: mergedProposal,
    chunks,
    source:
      mode === 'revise'
        ? 'revised'
        : mode === 'rewrite' || mode === 'regenerate'
        ? 'rewritten'
        : chunks.length > 1
        ? 'chunked_generated'
        : 'generated',
    revision_reason: options.userInstruction ?? null,
    token_usage: {
      estimated_input_tokens: selectiveContext.estimatedContextTokens,
      actual_input_tokens: totalActualInputTokens,
      actual_output_tokens: totalActualOutputTokens,
      total_tokens: totalActualInputTokens + totalActualOutputTokens,
    },
  };
}

export function createDirectClientPipelineGenerators(
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): PipelineAiGenerators {
  const sessionPool = byok.poolManager ?? createStudioPoolManager(byok, runtimeOverrides);
  const sessionByok: StudioByokContext = {
    ...byok,
    poolManager: sessionPool,
  };

  return {
    generateStoryIdeas: (project, hint, batchIndex = 0) =>
      generateStoryIdeasDirect(project, hint, batchIndex, sessionByok, client, runtimeOverrides),
    interpretStoryInput: (input) =>
      interpretStoryInputDirect(input, sessionByok, client, runtimeOverrides),
    generateStoryConcept: (project, selectedIdea) =>
      generateStoryConceptDirect(project, selectedIdea, sessionByok, client, runtimeOverrides),
    generateFullStoryBlueprint: (project, notes) =>
      generateFullStoryBlueprintDirect(project, notes, sessionByok, client, runtimeOverrides),
    regenerateBlueprintSection: (project, sectionKey, instruction) =>
      regenerateBlueprintSectionDirect(
        project,
        sectionKey,
        instruction,
        sessionByok,
        client,
        runtimeOverrides
      ),
    regenerateChapterOutline: (project, chapterId, instruction) =>
      regenerateChapterOutlineDirect(
        project,
        chapterId,
        instruction,
        sessionByok,
        client,
        runtimeOverrides
      ),
    generateSingleChapterStreamed: (project, chapterId, mode, opts) =>
      generateSingleChapterStreamedDirect(
        project,
        chapterId,
        mode,
        opts,
        sessionByok,
        client,
        runtimeOverrides
      ),
    buildStoryArchitecture: (project, notes) =>
      buildStoryArchitectureDirect(project, notes, sessionByok, client, runtimeOverrides),
    generateNovelPartWithValidation: (
      project,
      chapterId,
      partNumber,
      mode,
      instruction,
      existingPart
    ) =>
      generateNovelPartWithValidationDirect(
        project,
        chapterId,
        partNumber,
        mode,
        instruction,
        existingPart,
        sessionByok,
        client,
        runtimeOverrides
      ),
    convertChapterToScenes: (project, chapterId) =>
      convertChapterToScenesDirect(project, chapterId, sessionByok, client, runtimeOverrides),
    generateShotsForScene: (project, scene) =>
      generateShotsForSceneDirect(project, scene, sessionByok, client, runtimeOverrides),
  };
}
