import { BURMESE_LANGUAGE_PACK_URL, type BurmeseLanguagePack } from '../burmesePlotTranslator';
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
import { normalizeBlueprintSceneTimeCanon, type BlueprintPayloadInput } from '../blueprintEngine';
import { assertBlueprintPayloadSchema, assertBlueprintSectionSchema } from '../blueprintSchemaValidation';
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
  stampSceneCanonicalCharacterIds,
  stampShotCanonProvenance,
  stampShotCharacterIdentityLock,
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
import { requireQualityCheckedStoryIdea, STORY_IDEA_QUALITY_RULES } from '../storyIdeaContract';
import {
  getActiveAiSelection,
  getCachedDiscoveredModelsForKey,
  getCachedVaultKeysForUser,
} from './activeSelectionStore';
import {
  ApiKeyPoolManager,
  getWorkflowOverallTimeoutMs,
  getWorkflowResponseStartTimeoutMs,
} from './apiKeyPoolManager';
import { DirectAiClient, buildStructuredJsonResponseMetadata, type DirectAiGenerateRequest, type DirectAiClientRuntimeOptions } from './DirectAiClient';
import { AiClientError, createAbortedRequestError, createMissingApiKeyError } from './errors';
import { resolveProviderModel } from './models';
import { listVaultKeys } from './keyVaultClient';
import { DEFAULT_HARD_DEADLINE_MS } from './providers/httpUtils';
import {
  ensureStudioS1S5CallBudget,
  STUDIO_S1S5_CALL_LIMIT,
  type StudioS1S5CallBudgetState,
} from './studioAiSession';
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

export const BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES = `- Every important_scenes entry MUST contain exactly one explicit canonical time token: [DAY] or [NIGHT]. Never omit the token and never use DUSK, DAWN, morning/evening, or localized time words as substitutes.
- Preserve the original Burmese scene description and append the canonical token, for example "မနက်ပိုင်းတွင် စာအုပ်ဆိုင်သို့ ဝင်လာခြင်း [DAY]" or "ညဉ့်နက်တွင် ရုံဟောင်း၌ တွေ့ဆုံခြင်း [NIGHT]".
- Classify morning, dawn, sunrise, daytime, noon, afternoon, late afternoon, and Burmese မနက်/နံနက်/နေ့ခင်း/နေ့လယ်/မွန်းတည့်/မွန်းလွဲ/အရုဏ်/အရုဏ်တက်/ညနေ/ညနေခင်း/ညနေစောင်း as DAY. Classify night, evening, dusk, twilight, sunset, midnight, late night, and Burmese နေဝင်ရီတရော/ဆည်းဆာ/မှောင်ရီပျိုး/ညဉ့်/ညဉ့်/ညဘက်/ညပိုင်း/သန်းခေါင်/သန်းခေါင်ယံ as NIGHT. Map clock times 05:00–18:29 to DAY and 18:30–04:59 to NIGHT.
- If a scene's time is genuinely ambiguous or contains conflicting DAY and NIGHT cues, do not guess: the Blueprint must be repaired before approval.`;

export const BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES = `- Every important_scenes entry MUST contain exactly one explicit canonical weather token in the exact form [WEATHER: CLEAR], [WEATHER: OVERCAST], [WEATHER: RAIN], [WEATHER: STORM], [WEATHER: FOG], [WEATHER: SNOW], or [WEATHER: WINDY]. The token is mandatory even when the description is written in Burmese.
- Preserve the complete creative Burmese/English scene description and append its canonical weather token. Do not replace natural prose with the token.
- Classify clear/sunny/hot/dry skies and Burmese နေသာ/နေပူ/ပူပြင်း/တိမ်ကင်းစင်/ခြောက်သွေ့ as CLEAR; clouded/overcast skies and မိုးအုံ့/တိမ်ထူ/တိမ်ဖုံး as OVERCAST; rain/drizzle/showers and မိုးမှုန်/မိုးရွာ/မိုးဖွဲ/မိုးစို/မိုးသည်း/စိုစွတ် as RAIN; thunder/lightning/severe squalls and မိုးခြိမ်း/လျှပ်စီး/မိုးသက်လေပြင်း/မုန်တိုင်း as STORM; fog/mist and မြူ/မြူခိုး/မြူမှုန် as FOG; snow and နှင်း/နှင်းမှုန်/နှင်းကျ/ဆီးနှင်း as SNOW; strong/cold wind and လေပြင်း/လေတိုက်/လေအေး as WINDY.
- Use the strongest explicit weather condition when a storm cue coexists with rain. If cues imply incompatible canonical states or weather is genuinely absent/ambiguous, do not guess: the Blueprint must be repaired before approval.`;

function requireBlueprintSceneTimeCanon(schema: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(schema);
  const properties = next.properties as Record<string, unknown>;
  const outlineArray = properties.chapter_outlines as Record<string, unknown> | undefined;
  const itemSchema = outlineArray?.items as Record<string, unknown> | undefined;
  if (!itemSchema) return next;
  const itemProperties = itemSchema.properties as Record<string, unknown>;
  itemProperties.important_scenes = {
    type: 'ARRAY',
    minItems: 1,
    description: 'Every scene description must end with exactly one canonical [DAY] or [NIGHT] token and one canonical [WEATHER: ...] token.',
    items: { type: 'STRING', description: 'One scene with exactly one explicit [DAY] or [NIGHT] suffix and one [WEATHER: CLEAR|OVERCAST|RAIN|STORM|FOG|SNOW|WINDY] suffix.' },
  };
  const required = Array.isArray(itemSchema.required) ? itemSchema.required as string[] : [];
  itemSchema.required = Array.from(new Set([...required, 'important_scenes']));
  return next;
}

export const BLUEPRINT_SCENE_TIME_CANON_SCHEMA = requireBlueprintSceneTimeCanon(FULL_STORY_BLUEPRINT_SCHEMA);

function requireChapterOutlineSceneTimeCanon(schema: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(schema);
  const properties = next.properties as Record<string, unknown>;
  const scenes = properties.important_scenes as Record<string, unknown>;
  scenes.minItems = 1;
  scenes.description = 'Every scene description must end with exactly one canonical [DAY] or [NIGHT] token and one canonical [WEATHER: ...] token.';
  const required = Array.isArray(next.required) ? next.required as string[] : [];
  next.required = Array.from(new Set([...required, 'important_scenes']));
  return next;
}

const BLUEPRINT_CHAPTER_OUTLINE_SCENE_TIME_SCHEMA = requireChapterOutlineSceneTimeCanon(SINGLE_CHAPTER_OUTLINE_SCHEMA);

function requireProcess02SceneTimeCanon(schema: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(schema);
  const items = next.items as Record<string, unknown>;
  const properties = items.properties as Record<string, unknown>;
  properties.day_or_night = {
    type: 'STRING',
    enum: ['DAY', 'NIGHT'],
    description: 'Required exact canonical value DAY or NIGHT. Never return DUSK, DAWN, localized prose, or an empty value.',
  };
  return next;
}

export const PROCESS02_SCENE_TIME_CANON_SCHEMA = requireProcess02SceneTimeCanon(CHAPTER_TO_SCENES_SCHEMA);


function requireChapterOutlinesSectionSceneTimeCanon(schema: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(schema);
  const properties = next.properties as Record<string, unknown>;
  const sectionValue = properties.section_value as Record<string, unknown>;
  const itemSchema = sectionValue.items as Record<string, unknown>;
  const itemProperties = itemSchema.properties as Record<string, unknown>;
  itemProperties.important_scenes = {
    type: 'ARRAY',
    minItems: 1,
    description: 'Every scene description must end with exactly one canonical [DAY] or [NIGHT] token and one canonical [WEATHER: ...] token.',
    items: { type: 'STRING', description: 'One scene with exactly one explicit [DAY] or [NIGHT] suffix and one [WEATHER: CLEAR|OVERCAST|RAIN|STORM|FOG|SNOW|WINDY] suffix.' },
  };
  const required = Array.isArray(itemSchema.required) ? itemSchema.required as string[] : [];
  itemSchema.required = Array.from(new Set([...required, 'important_scenes']));
  return next;
}

export const BLUEPRINT_CHAPTER_OUTLINES_SECTION_TIME_SCHEMA = requireChapterOutlinesSectionSceneTimeCanon(
  getBlueprintSectionSchema('chapter_outlines')
);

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
  /** Explicit opt-in; absent/false preserves existing Studio and V1 behavior. */
  s1S5Policy?: boolean;
  /** Enables pool key failover only for the V2 raw BYOK adapter. */
  s1S5FailoverPolicy?: boolean;
  /** Required stage identity when the S1-S5 policy is enabled. */
  s1S5Stage?: 1 | 2 | 3 | 4 | 5;
  /** Shared call counter carried by the session context and its pool. */
  s1S5CallBudget?: StudioS1S5CallBudgetState;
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
  const s1S5PolicyEnabled = byok.s1S5Policy === true;
  const s1S5FailoverEnabled = s1S5PolicyEnabled && byok.s1S5FailoverPolicy === true;
  if (s1S5PolicyEnabled) ensureStudioS1S5CallBudget(byok);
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
    responseStartTimeoutMs: getWorkflowResponseStartTimeoutMs(byok.providerId),
    overallTimeoutMs: getWorkflowOverallTimeoutMs(byok.providerId),
    // Keep legacy S1-S5 single-attempt behavior unless the V2 raw adapter opts in.
    singleAttempt: s1S5PolicyEnabled && !s1S5FailoverEnabled,
    failFast: s1S5PolicyEnabled && !s1S5FailoverEnabled,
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
  const sig = `${byok.keyId}::${activeKeyIds}::s1s5=${byok.s1S5Policy === true}::s1s5Failover=${byok.s1S5FailoverPolicy === true}`;

  if (cached && cached.signature === sig) {
    cached.pool.setModelId(byok.modelId ?? null);
    return cached.pool;
  }

  const pool = createStudioPoolManager(byok, runtimeOverrides);
  sessionPoolCache.set(cacheKey, { signature: sig, pool });
  return pool;
}

function resolveS1S5Stage(
  byok: StudioByokContext,
  request: { operationLabel?: string }
): 1 | 2 | 3 | 4 | 5 {
  if (byok.s1S5Stage && [1, 2, 3, 4, 5].includes(byok.s1S5Stage)) {
    return byok.s1S5Stage;
  }
  const match = /(?:\bStage\s*|\bS)([1-5])\b/i.exec(request.operationLabel ?? '');
  if (match) return Number(match[1]) as 1 | 2 | 3 | 4 | 5;
  throw new AiClientError({
    code: 'INVALID_REQUEST',
    statusCode: 400,
    provider: byok.providerId,
    message: 'S1-S5 policy requires an explicit stage number (1-5) in StudioByokContext or operationLabel.',
  });
}

function resolveS1S5OutputTokenBudget(
  byok: StudioByokContext,
  stage: 1 | 2 | 3 | 4 | 5,
  requestedMaxTokens?: number
): number {
  const stageLimit = stage === 1 ? 8_192 : 16_384;
  const model = resolveProviderModel(byok.providerId, byok.modelId, byok.discoveredModels);
  const modelLimit =
    model.capabilities.maxOutputTokensLimit > 0
      ? model.capabilities.maxOutputTokensLimit
      : model.capabilities.defaultMaxTokens;
  const requestLimit =
    typeof requestedMaxTokens === 'number' && Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
      ? Math.floor(requestedMaxTokens)
      : stageLimit;
  return Math.max(1, Math.min(stageLimit, modelLimit > 0 ? modelLimit : stageLimit, requestLimit));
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
  const s1S5PolicyEnabled = byok.s1S5Policy === true;
  const s1S5Stage = s1S5PolicyEnabled ? resolveS1S5Stage(byok, request) : null;
  const s1S5CallBudget = s1S5PolicyEnabled ? ensureStudioS1S5CallBudget(byok) : null;
  const suppliedPoolIsFailFast =
    (byok.poolManager as unknown as { failFast?: boolean } | undefined)?.failFast === true;
  const pool =
    byok.poolManager && (!s1S5PolicyEnabled || suppliedPoolIsFailFast)
      ? byok.poolManager
      : (() => {
          const standalone = getOrCreateStandaloneSessionPool(byok, runtimeOverrides);
          standalone.beginNewGeneration();
          if (s1S5PolicyEnabled) byok.poolManager = standalone;
          return standalone;
        })();
  const { onStreamReset, onChunk, ...forwardRequest } = request;
  // Preserve the legacy bounded JSON behavior unless the caller explicitly opts into S1-S5.
  const boundedRequest = s1S5PolicyEnabled
    ? {
        ...forwardRequest,
        stream: false,
        maxJsonRetries: 0,
        maxTokens: resolveS1S5OutputTokenBudget(byok, s1S5Stage!, forwardRequest.maxTokens),
        hardDeadlineMs: DEFAULT_HARD_DEADLINE_MS,
      }
    : {
        ...forwardRequest,
        maxJsonRetries: forwardRequest.maxJsonRetries ?? (byok.providerId === 'Custom' ? 1 : 0),
      };
  const wrapped = await pool.executeRequest<{ text?: string; parsed: T }>(
    async ({ key, signal, responseStartTimeoutMs, overallTimeoutMs, onChunkSafe, onResponseStart }) => {
      if (s1S5CallBudget) {
        if (!Number.isSafeInteger(s1S5CallBudget.used) || s1S5CallBudget.used < 0) {
          throw new AiClientError({
            code: 'INVALID_REQUEST',
            statusCode: 400,
            provider: byok.providerId,
            message: 'S1-S5 shared call-budget state is invalid; refusing network dispatch.',
          });
        }
        if (s1S5CallBudget.used >= STUDIO_S1S5_CALL_LIMIT) {
          throw new AiClientError({
            code: 'INVALID_REQUEST',
            statusCode: 429,
            provider: byok.providerId,
            message: `S1-S5 shared call cap reached (${STUDIO_S1S5_CALL_LIMIT}/${STUDIO_S1S5_CALL_LIMIT}); call blocked before network dispatch.`,
          });
        }
        // JavaScript's synchronous increment makes concurrent attempts share one atomic counter.
        s1S5CallBudget.used += 1;
      }
      onStreamReset?.();
      const parsed = await client.generateStructuredJson<T>(
        {
          ...boundedRequest,
          stream: s1S5PolicyEnabled ? false : boundedRequest.stream ?? true,
          preserveVaultStatus: true,
          maxJsonRetries: s1S5PolicyEnabled ? 0 : boundedRequest.maxJsonRetries ?? 0,
          retryTransientErrors: false,
          responseStartTimeoutMs,
          overallTimeoutMs,
          signal,
          onResponseStart,
          onChunk: s1S5PolicyEnabled ? undefined : (delta) => onChunkSafe(delta),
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

let spokenDialogueLanguagePackPromise: Promise<BurmeseLanguagePack> | null = null;

function isValidSpokenDialogueLanguagePack(value: unknown): value is BurmeseLanguagePack {
  if (!value || typeof value !== 'object') return false;
  const pack = value as Partial<BurmeseLanguagePack>;
  return typeof pack.packVersion === 'string' &&
    Array.isArray(pack.proseNaturalizationRules) &&
    Boolean(pack.categorizedGlossary) &&
    typeof pack.categorizedGlossary === 'object';
}

export function resetSpokenDialogueLanguagePackForTests(): void {
  spokenDialogueLanguagePackPromise = null;
}

export async function loadSpokenDialogueLanguagePack(): Promise<BurmeseLanguagePack> {
  if (!spokenDialogueLanguagePackPromise) {
    const load = async (): Promise<BurmeseLanguagePack> => {
      const nodeRuntime = typeof process !== 'undefined' && Boolean(process.versions?.node);
      if (nodeRuntime) {
        // Vite must leave this Node-only import for the E2E/tsx runtime.
        const fs = await import(/* @vite-ignore */ 'node:fs/promises');
        const candidates: Array<string | URL> = [
          `${process.cwd().replace(/[\\/]$/u, '')}/public${BURMESE_LANGUAGE_PACK_URL}`,
          new URL('../../../public/assets/burmese-language-pack.json', import.meta.url),
        ];
        for (const candidate of candidates) {
          try {
            const raw = await fs.readFile(candidate, 'utf8');
            const parsed: unknown = JSON.parse(raw);
            if (isValidSpokenDialogueLanguagePack(parsed)) return parsed;
          } catch {
            // Try the next known repository/bundled asset location.
          }
        }
        throw new Error(`Unable to load required Burmese language pack from Node filesystem: ${BURMESE_LANGUAGE_PACK_URL}`);
      }
      const response = await fetch(BURMESE_LANGUAGE_PACK_URL, { method: 'GET' });
      if (!response.ok) throw new Error(`Unable to load required Burmese language pack: HTTP ${response.status}`);
      const pack: unknown = await response.json();
      if (!isValidSpokenDialogueLanguagePack(pack)) {
        throw new Error('The Burmese language pack is malformed or missing required naturalization data.');
      }
      return pack;
    };
    spokenDialogueLanguagePackPromise = load().catch((error: unknown) => {
      spokenDialogueLanguagePackPromise = null;
      throw error;
    });
  }
  return spokenDialogueLanguagePackPromise;
}
export function buildBurmeseSpokenDialogueInstruction(pack: BurmeseLanguagePack): string {
  const anchors = Object.entries(pack.spokenDialogueExamples ?? {})
    .flatMap(([genre, lines]) => lines.slice(0, 2).map((line) => `- [${genre}] ${line}`))
    .slice(0, 8);
  return `SPOKEN DIALOGUE & VOICE DIRECTION — NATURAL BURMESE (စကားပြောဟန်):
- Generate every spoken character dialogue and voiceover/narration line directly in natural, performable Burmese script. Do not translate English sentence structure literally.
- Match honorifics and pronouns to established relationships and social register (ကို/မ/ဦး/ဟေ့ကောင်/ငါ/နင်/ခင်ဗျား); use context-appropriate spoken endings (လေ/ပေါ့/နော်/ကွာ/ဗျ/ရှင့်), never force them mechanically.
- Avoid stiff literary/translation phrasing, especially ကျွန်ုပ်/သင့်အား/ဖြစ်ပွားခဲ့သည်/၎င်း၏. Keep voice_direction in concise English describing pitch, timbre, pace, and emotional delivery; spoken words themselves remain Burmese.
- Curated language-pack examples below are style anchors only, not story facts or lines to copy:
${anchors.length ? anchors.join('\n') : '- Use idiomatic everyday Burmese speech with relationship-appropriate register.'}
- Keep all visual, camera, lighting, environment, and Three-Box prompt instructions in clean canonical English. Burmese localized_name_my is permitted only as an approved character identity label.`;
}

export function naturalizeBurmeseDialogueLine(line: string, pack: BurmeseLanguagePack): string {
  if (!/[\u1000-\u109F]/u.test(line)) return line;
  const prefix = /^([^:\n]{1,80}:\s*)/u.exec(line)?.[0] ?? '';
  const spokenText = line.slice(prefix.length);
  const naturalized = pack.proseNaturalizationRules.reduce((result, rule) => {
    try {
      return result.replace(new RegExp(rule.pattern, rule.flags || 'g'), rule.replacement);
    } catch {
      return result;
    }
  }, spokenText);
  return prefix + naturalized;
}

export function buildBurmeseCharacterEnglishCoreInstruction(): string {
  return `CHARACTER NAME & LANGUAGE CONTRACT (mandatory):
- Give every named character a stable character_id (CHAR_001, CHAR_002, ...) and preserve that same ID across Idea, Concept, Macro Outline, Full Blueprint, Screenplay, and Shots.
- Keep character_name as the canonical English identity name; never translate, transliterate, or overwrite it.
- Provide localized_name_my as the character's natural, culturally plausible Burmese display name (for example: ကိုဘော်သာ, မစန္ဒာ). It must be attached to the same character_id and character_name, not placed in unrelated prose.
- Return character_architecture entries with stable character_id, the canonical English name field (character_name; use the existing name field in Blueprint character records), and localized_name_my; reuse existing IDs and names when supplied. Never create duplicate identities for the same character.
ENGLISH-CORE STRUCTURE & VISUAL CONTRACT (mandatory):
- Write plot beats, premise, synopsis, conflict, chapter objectives/summaries, key events, scene action, scene descriptions, and structural/cinematic directions in concise, clean canonical English.
- Write first_frame_prompt, last_frame_prompt, motion_prompt, camera, composition, lens, lighting, and other visual-generation instructions in clean cinematic English. Burmese localized names may appear only as identity labels.
- Keep spoken dialogue in natural Burmese when the source/story calls for Burmese dialogue. Do not translate dialogue into English or mix Burmese prose into structural/visual fields.
- Do not alter approved canon, invent story facts, or replace missing canon with generic assumptions.`;
}

function deriveStoryIdeaToneAndPov(genre: string, audience: string): string {
  const normalizedGenre = genre.trim() || 'Drama';
  const normalizedAudience = audience.trim() || 'general adult audience';
  const genreTone: Record<string, string> = {
    mystery: 'atmospheric, suspenseful, clue-driven',
    thriller: 'tense, urgent, high-stakes',
    romance: 'emotionally intimate, character-led',
    comedy: 'warm, witty, and character-led',
    horror: 'ominous, restrained, psychologically unsettling',
    fantasy: 'wonder-filled, immersive, and emotionally grounded',
    drama: 'nuanced, emotionally grounded, character-led',
    action: 'propulsive, visceral, and consequence-focused',
  };
  const key = Object.keys(genreTone).find((candidate) => normalizedGenre.toLowerCase().includes(candidate));
  const tone = key ? genreTone[key] : 'cinematic, emotionally grounded, and genre-consistent';
  return `${tone}; third-person limited point of view, calibrated for ${normalizedAudience}`;
}

function normalizeStoryIdeaLocation(title: string, premise: string, setting: string): string {
  const source = `${title} ${premise}`;
  const namedPlace = /\b(Thanlyin|Yangon|Mandalay|Bagan|Inle Lake|Naypyidaw|Mawlamyine|Pathein|Taunggyi)\b/i.exec(source)?.[1];
  if (!namedPlace) return setting.trim();
  const cleanSetting = setting.trim().replace(new RegExp(`\\b${namedPlace}[- ]inspired\\b`, 'ig'), namedPlace);
  const withoutContradictoryQualifier = cleanSetting.replace(/\binspired\s+(?:by|version\s+of)\s+/ig, '');
  return new RegExp(`\\b${namedPlace}\\b`, 'i').test(withoutContradictoryQualifier)
    ? withoutContradictoryQualifier
    : `Grounded in the real-world location of ${namedPlace}; ${withoutContradictoryQualifier}`;
}

export function normalizeStoryIdeaDecisionTiming(premise: string, ending: string, conflict: string): {
  premise: string; ending: string; conflict: string;
} {
  const trimmedEnding = ending.trim();
  const normalizedEnding = /^\s*at the climax\b/i.test(trimmedEnding)
    ? trimmedEnding
    : `At the climax, ${trimmedEnding.replace(/^[,:\s]+/, '')}`;
  const explicitlyUnresolvedBeforeClimax =
    /\b(has not decided|hasn't decided|remains undecided|is still undecided)\b/i.test(premise) &&
    /\bacts?\s*1\s*[–-]\s*2\b/i.test(premise);
  const climaxResolvesChoice =
    /^\s*at the climax\b/i.test(trimmedEnding) &&
    /\b(chooses?|decides?|reveals?|exposes?|refuses?|accepts?|commits?|terminates?|revokes?|cancels?)\b/i.test(trimmedEnding);
  const normalizedPremise = explicitlyUnresolvedBeforeClimax && climaxResolvesChoice &&
    !/\bunresolved until the climax\b/i.test(premise)
      ? `${premise.trim()} The central decision remains unresolved until the climax.`
      : premise;
  const conflictTerms = new Set((conflict.toLowerCase().match(/[a-z]{5,}/g) ?? []));
  const sharedCausalTerms = [...conflictTerms].filter((term) => trimmedEnding.toLowerCase().includes(term)).length;
  const conflictHasGoal = /\b(wants? to|seeks? to|plans? to|intends? to|must)\b/i.test(conflict);
  const conflictHasDeadline = /\b(before|by|until|deadline|next storm)\b/i.test(conflict);
  const endingResolvesConflict = /\b(terminates?|revokes?|cancels?|exposes?|reveals?|proves?|abandons?|withdraws?)\b/i.test(trimmedEnding);
  const normalizedConflict = explicitlyUnresolvedBeforeClimax && climaxResolvesChoice &&
    conflictHasGoal && conflictHasDeadline && endingResolvesConflict && sharedCausalTerms >= 2 &&
    !/same immediate threat/i.test(conflict)
      ? `${conflict.trim()} The story-clock deadline culminates in the same immediate threat resolved by the protagonist's climactic decision.`
      : conflict;
  // Semantic clarification is limited to an explicit Act 1–2 undecided state and a
  // matching climax resolution/deadline. Early-decision contradictions remain untouched.
  return { premise: normalizedPremise, ending: normalizedEnding, conflict: normalizedConflict };
}

export function assertStoryInputQualityGate(profile: unknown): void {
  const candidate = profile && typeof profile === 'object'
    ? profile as Record<string, unknown>
    : null;
  const report = Array.isArray(candidate?.missing_information_report)
    ? candidate.missing_information_report
    : null;
  const contradictions = Array.isArray(candidate?.contradictions_detected)
    ? candidate.contradictions_detected
    : null;
  const validReport = report?.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const entry = item as Record<string, unknown>;
    return typeof entry.field === 'string' && entry.field.trim().length > 0 &&
      typeof entry.question_my === 'string' &&
      (entry.importance === 'required' || entry.importance === 'recommended') &&
      (entry.status === 'missing' || entry.status === 'resolved' || entry.status === 'unknown');
  });
  if (!report || !contradictions || !validReport || !contradictions.every((item) => typeof item === 'string')) {
    throw new Error('Story Input report blocked: missing-information or contradiction report is unavailable or malformed.');
  }
  // Narrative contradictions and unresolved required facts are carried as story context.
  // Only malformed report structure is a technical integrity failure at this boundary.
}

export function buildStoryInputProfilePromptContext(profile: StoryInputProfile | null | undefined): string {
  return JSON.stringify(profile ?? null, null, 2);
}

export const BOUNDED_CAUSAL_RESOLUTION_CONTRACT = `BOUNDED CAUSAL RESOLUTION CONTRACT (MANDATORY FOR CONCEPT, MACRO OUTLINE, AND FULL BLUEPRINT):
- Lock these immutable core facts exactly as supplied by the author/profile: protagonist identity, setting, central_conflict, planned_ending, and every user_defined_fact. Do not rename, replace, reverse, dilute, or silently reinterpret them.
- Treat open_plot_hooks and narrative_questions in INPUT PROFILE as required causal story obligations, not optional decoration. Preserve each hook/question and give it an explicit investigation or development path across concrete story beats and chapter outlines.
- For every hook/question, identify the evidence or event that advances it, the character action that responds to it, the causal consequence, and the chapter/beat where it is resolved or explicitly answered.
- The chain of beats and chapter payoffs must lead to the immutable planned_ending; do not resolve a hook by changing a locked fact or introducing an unrelated subplot.
- Use the existing protagonist and established/user-specified cast to investigate and resolve hooks. Do not invent unrelated characters, owners, creditors, motives, permissions, resources, or off-screen events to patch causal gaps.
- If an essential causal fact is absent, contradictory, or cannot be resolved without inventing facts, preserve the missing/contradiction finding and stop at the existing fail-closed Story Input Quality Gate. Never infer a generic answer or waive the gate.`;
const STORY_INPUT_FACT_PRESERVATION_RULES = `AUTHOR FACT PRESERVATION (MANDATORY):
- Treat extracted facts and user_defined_facts from INPUT PROFILE as authoritative user-provided facts; preserve meaning and causal relationships through Concept, Macro Outline, and Blueprint.
- Preserve stated funding/resource source, legal asset ownership and shares, transfer/consent authority, debt/lien status, antagonist/buyer motive, intended action, constraints, and causal climax resolution.
- AI suggestions are not user-confirmed canon. Never promote them to facts.
- Never invent missing funding, ownership rights, debt/lien status, motives, permissions, or causal outcomes. Keep unknowns unresolved and do not contradict the Interpreter report.
${BOUNDED_CAUSAL_RESOLUTION_CONTRACT}`;


export async function generateStoryIdeasDirect(
  project: NovelProject,
  hint: string | undefined,
  batchIndex: number,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryIdeaItem[]> {
  const prompt = `Generate exactly ONE compelling, original cinematic story concept for Cinematic AI Studio (request #${batchIndex + 1}). Do not provide alternatives or multiple concepts.
Topic focus / hint from user: ${hint?.trim() || 'Original Myanmar literary cinema drama or mystery'}.
${buildBurmeseCharacterEnglishCoreInstruction()}
QUALITY ACCEPTANCE RULES (all are mandatory):
${STORY_IDEA_QUALITY_RULES}
FIELD REQUIREMENTS:
- core_premise: a specific, original central idea with clear cause and effect; keep unresolved moral/strategic decisions genuinely unresolved in the premise and reserve the actual choice for the climax/ending.
- tone_and_pov: mandatory, never empty; explicitly state narrative tone AND point of view, aligned with the requested genre and target audience. Prefer a clear POV (normally third-person limited) and a concrete tonal register.
- setting_and_era: a concrete, internally consistent world, place, and time. If title or premise names a real place, setting_and_era must identify that same real place directly and must not call it "-inspired"; if the setting is fictional/inspired, title and premise must label it consistently as fictional/inspired.
- main_character_concept: protagonist identity, goal, motivation, and agency.
- central_conflict: the main obstacle, stakes, opposing forces, and an explicit story-clock deadline whose consequence is the same threat faced in the climax.
- planned_ending: MUST begin with the exact format "At the climax, ...". It describes the final climax/ending resolution of the premise's unresolved dilemma, not an earlier decision; keep the protagonist's choice genuinely unresolved through Acts 1–2 and state the actual choice only at the climax.
- self_contained_backstory_accounting: explicitly establish the exact source and ownership of every sum of money, funding, tools, transport, property, or other resource used by any character; never introduce unexplained funds/resources later. If an asset is disputed, state its legal owner, ownership shares, transfer/consent authority, and any relevant debt or lien status. State the antagonist/buyer's concrete motive, intended action, constraints, and the causal reason their plan succeeds, fails, or is abandoned in the ending. Do not leave the ending dependent on an unexplained buyer withdrawal or unexplained change of motive.
- legal_financial_chain: whenever a loan, debt, lien, or property deed is part of the conflict, include ONE plain, direct sentence in the premise or central_conflict that explicitly states who holds legal title, who owes whom, and why the debt/deed is disputed or enforceable (including who has authority to pledge or transfer it). Avoid convoluted multi-party debt/deed triangles, implied ownership transfers, and unstated creditor/debtor relationships; if a fact is unknown, state it as unknown rather than inventing it.
- unique_hook: the distinctive element that makes this story unlike a generic genre template.
- short_synopsis: beginning, development, climax direction, and ending in a concise arc.
- cinematic_appeal: specific filmable environments, actions, visual moments, and atmosphere.
Visual Style Direction: ${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}
Write structural plot fields in concise canonical English. Put natural Burmese character display names only in localized_name_my. All required fields must be meaningful and non-empty.`;

  const ideaResponseSchema = structuredClone(STORY_IDEAS_SCHEMA) as Record<string, unknown>;
  const ideaItems = (ideaResponseSchema.properties as Record<string, unknown>).ideas as Record<string, unknown>;
  const ideaItemSchema = ideaItems.items as Record<string, unknown>;
  const ideaProperties = ideaItemSchema.properties as Record<string, unknown>;
  ideaProperties.tone_and_pov = {
    type: 'STRING',
    description: 'Mandatory narrative tone and explicit point of view calibrated to genre and target audience.',
  };

  const raw = await executeStudioStructuredJson<{
    ideas: Array<{
      title: string;
      genre: string;
      tone_and_pov?: string;
      core_premise: string;
      setting_and_era: string;
      main_theme: string;
      main_character_concept: string;
      central_conflict: string;
      planned_ending: string;
      unique_hook: string;
      short_synopsis: string;
      cinematic_appeal: string;
      character_id?: string;
      character_name?: string;
      localized_name_my?: string;
      character_architecture?: StoryIdeaItem['character_architecture'];
    }>;
  }>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: ideaResponseSchema,
      thinkingLevel: 'LOW',
      signal: byok.signal,
      processScope: 'process_01',
      pageScope: 'page_01',
      operationLabel: 'Generate Story Ideas',
    },
    byok,
    client,
    runtimeOverrides
  );

  const ts = nowIso();
  const item = requireQualityCheckedStoryIdea(raw.ideas);
  const audience = project.story_input.target_audience?.trim() || 'general adult audience';
  const toneAndPov = item.tone_and_pov?.trim() || deriveStoryIdeaToneAndPov(item.genre, audience);
  const decision = normalizeStoryIdeaDecisionTiming(item.core_premise, item.planned_ending, item.central_conflict);
  const normalizedSetting = normalizeStoryIdeaLocation(item.title, decision.premise, item.setting_and_era);
  if (!project.story_input.tone_and_pov?.trim()) project.story_input.tone_and_pov = toneAndPov;
  return [({
    idea_id: allocateId(project, 'IDEA'),
    title: item.title || 'Burmese Story Idea',
    genre: item.genre || 'Drama',
    core_premise: decision.premise,
    setting_and_era: normalizedSetting,
    tone_and_pov: toneAndPov,
    main_theme: item.main_theme || '',
    main_character_concept: item.main_character_concept || '',
    central_conflict: decision.conflict,
    planned_ending: decision.ending,
    unique_hook: item.unique_hook || item.core_premise || '',
    short_synopsis: item.short_synopsis || item.core_premise || '',
    cinematic_appeal:
      item.cinematic_appeal || buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
    character_id: item.character_id,
    character_name: item.character_name,
    localized_name_my: item.localized_name_my,
    character_architecture: item.character_architecture,
    is_favorite: false,
    approval_status: 'generated',
    source_tag: 'USER INPUT',
    created_at: ts,
    updated_at: ts,
  } as StoryIdeaItem)];
}

export async function generateStoryConceptDirect(
  project: NovelProject,
  selectedIdea: StoryIdeaItem | null | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<StoryConceptState> {
  const prompt = `Develop a cohesive Story Concept for Cinematic AI Studio.
${buildBurmeseCharacterEnglishCoreInstruction()}
${STORY_INPUT_FACT_PRESERVATION_RULES}
STORY INPUT:
${JSON.stringify(project.story_input, null, 2)}
INPUT PROFILE & USER-DEFINED FACTS:
${buildStoryInputProfilePromptContext(project.input_profile)}
SELECTED IDEA:
${JSON.stringify(selectedIdea ?? null, null, 2)}
VISUAL STYLE DIRECTION:
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}
Write concept_summary, logline, target_tone, and visual_direction in concise canonical English. Return natural Burmese character names only in character_architecture.localized_name_my.`;

  const raw = await executeStudioStructuredJson<{
    concept_summary: string;
    logline: string;
    target_tone: string;
    visual_direction: string;
    character_architecture?: StoryConceptState['character_architecture'];
  }>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: STORY_CONCEPT_SCHEMA,
      thinkingLevel: 'LOW',
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  return {
    concept_summary: raw.concept_summary,
    logline: raw.logline,
    target_tone: raw.target_tone,
    visual_direction: raw.visual_direction,
    character_architecture: raw.character_architecture,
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
3. Preserve mysteries, disputes, competing claims, apparent contradictions, and unresolved facts as supplied narrative context. Extract supported mysteries into open_plot_hooks and narrative_questions; retain competing statements in contradictions_detected without classifying them as errors. Do not invent explanations, owners, motives, causal links, or resolutions. Treat an unresolved-to-resolved timeline as a normal dramatic arc. Never convert uncertainty into an asserted fact.
4. When the plot depends on money, funding, tools, transport, property, or other resources, preserve stated sources and ownership claims exactly. Record absent or ambiguous details in missing_information_report with stable field names such as funding_source, asset_legal_ownership, asset_transfer_authority, debt_or_lien_status, and antagonist_motive_and_outcome. Do not infer missing values or require irrelevant fields.
5. Produce a Missing Information Report with helpful Burmese questions before Story Architecture. Keep unresolved required facts explicitly marked missing or unknown and carry them forward unchanged; this report is informational and must not block Concept/Outline.
6. Summarize an Initial Story Concept in Burmese (DO NOT write novel chapters or prose yet).\n7. Every open_plot_hook and narrative_question must retain its source discrepancy. Do not fabricate an investigation path or payoff; preserve absent causal details as unresolved report entries and carry them forward.

USER STORY INPUT:
${JSON.stringify(input, null, 2)}`;

  const result = await executeStudioStructuredJson<
    Omit<StoryInputProfile, 'validated_at' | 'missing_information_report' | 'open_plot_hooks' | 'narrative_questions'> & {
      open_plot_hooks: string[];
      narrative_questions: string[];
      missing_information_report: Array<{
        field: string;
        question_my: string;
        importance: 'required' | 'recommended';
        status: 'missing' | 'resolved' | 'unknown';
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

  assertStoryInputQualityGate(result);

  return {
    ...result,
    open_plot_hooks: Array.isArray(result.open_plot_hooks) ? result.open_plot_hooks.filter((hook) => typeof hook === 'string' && hook.trim().length > 0) : [],
    narrative_questions: Array.isArray(result.narrative_questions) ? result.narrative_questions.filter((question) => typeof question === 'string' && question.trim().length > 0) : [],
    extracted_setting: result.extracted_setting === 'unknown' ? null : result.extracted_setting,
    extracted_conflict: result.extracted_conflict === 'unknown' ? null : result.extracted_conflict,
    extracted_ending: result.extracted_ending === 'unknown' ? null : result.extracted_ending,
    missing_information_report: (result.missing_information_report ?? []).map((m) => ({
      field: m.field,
      question_my: m.question_my,
      importance: m.importance,
      status: m.status,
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
  const targetChapters = resolveApprovedTargetChapterCount(project, 'Build Story Architecture');
  const prompt = `Execute MODULE 02 (STORY ARCHITECT) for this Burmese novel project.
Create a complete, cohesive Story Architecture BEFORE any novel writing begins:
- Story Bible (in Burmese)
- Character Bible with stable IDs (CHAR_001, CHAR_002...) and rich visual/speech/backstory details
- World Bible & Location Bible (RULE_001..., LOC_001..., OBJ_001...)
- ${targetChapters} structured chapters (CH_001..CH_00${targetChapters}), where each chapter is divided into 2 to 3 meaningful narrative parts (planned_parts) with clear objectives.
- Plot Thread Registry (THREAD_001...).

DO NOT write the novel chapters yet. Build the complete blueprint only.

STORY INPUT:
${JSON.stringify(project.story_input, null, 2)}

INPUT PROFILE & USER ANSWERS:
${JSON.stringify(project.input_profile, null, 2)}

ADDITIONAL ARCHITECT NOTES:
${architectNotes || 'None'}

VISUAL STYLE DIRECTION (DO NOT ALTER ORIGINAL STORY PROSE):
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}`;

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
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const selectedChapterContext = canon
    ? buildSelectiveChapterContext(project, chapterId, settings.context_budget_tokens, {
        requireApprovedCanon: true,
        targetPartNumber: partNumber,
      })
    : null;
  const previousPartInChapter = selectedChapterContext?.priorApprovedParts
    .filter((part) => part.chapter_id === chapterId)
    .sort((a, b) => b.part_number - a.part_number)[0];
  const previousApprovedPart =
    previousPartInChapter ??
    (selectedChapterContext
      ? selectedChapterContext.priorApprovedParts[
          selectedChapterContext.priorApprovedParts.length - 1
        ]
      : undefined);
  const previousApprovedEnding = selectedChapterContext
    ? previousApprovedPart?.ending_state || selectedChapterContext.previousChapterEnding
    : getPreviousApprovedEnding(project, chapterId);
  const priorApprovedChapterIds = new Set(
    project.chapters
      .filter(
        (chapter) =>
          chapter.chapter_number < outline.chapter_number &&
          chapter.approval_status === 'approved' &&
          chapter.chapter_lifecycle_status === 'APPROVED' &&
          chapter.explicitly_approved_by_user === true &&
          chapter.source_blueprint_version === canon?.provenance.blueprint_version_number &&
          chapter.source_blueprint_version_id === canon?.provenance.blueprint_version_id &&
          chapter.source_blueprint_hash === canon?.provenance.blueprint_content_hash
      )
      .map((chapter) => chapter.chapter_id)
  );
  const priorApprovedPartKeys = new Set(
    (selectedChapterContext?.priorApprovedParts ?? []).map(
      (part) => `${part.chapter_id}::${part.part_id}`
    )
  );
  const priorVisualContinuity = canon && selectedChapterContext
    ? canon.dynamic_memory.visual_continuity
        .filter((entry) => {
          if (!entry.source_chapter_id) return false;
          return entry.source_part_id
            ? priorApprovedPartKeys.has(`${entry.source_chapter_id}::${entry.source_part_id}`)
            : priorApprovedChapterIds.has(entry.source_chapter_id);
        })
        .slice(-12)
    : [];

  const canonCharMap = new Map(
    (canon?.character_architecture ?? []).map((c) => [c.character_id, c])
  );
  const relevantContext = canon && selectedChapterContext
    ? {
        canon_provenance: canon.provenance,
        story_bible: {
          premise: canon.main_story_info.premise,
          tone: canon.main_story_info.tone,
          point_of_view: canon.main_story_info.point_of_view,
          writing_style: canon.main_story_info.writing_style,
          central_conflict: canon.plot_architecture.central_conflict,
        },
        world_rules: selectedChapterContext.relevantWorldRules,
        locations: selectedChapterContext.relevantLocations,
        character_states: selectedChapterContext.relevantCharacters.map((character) => {
          const canonicalCharacter = canon.character_architecture.find(
            (entry) => entry.character_id === character.character_id
          );
          return {
            character_id: character.character_id,
            character_name: character.name,
            status: character.status,
            identity: {
              age: canonicalCharacter?.age ?? null,
              role: canonicalCharacter?.role ?? '',
              appearance: character.appearance,
              clothing: character.clothing || canonicalCharacter?.clothing || '',
              speech_pattern: character.speech_pattern,
              background: canonicalCharacter?.background ?? '',
              personality: canonicalCharacter?.personality ?? '',
              motivation_goal: canonicalCharacter?.motivation_goal ?? '',
              strengths: canonicalCharacter?.strengths ?? '',
              weaknesses: canonicalCharacter?.weaknesses ?? '',
              internal_conflict: canonicalCharacter?.internal_conflict ?? '',
              character_arc: canonicalCharacter?.character_arc ?? '',
              relationships: canonicalCharacter?.relationships ?? [],
              visual_identity_notes: canonicalCharacter?.visual_identity_notes ?? '',
            },
            current_state: {
              location_name: character.current_location,
              emotional_condition: character.emotional_state,
              physical_condition: character.physical_state,
              clothing: character.clothing,
              relationships: character.relationships,
              knowledge: character.known_secrets_facts,
              possessions: character.possessions,
            },
          };
        }),
        permanent_facts: selectedChapterContext.confirmedFacts.map((fact) => fact.fact),
        active_plot_threads: selectedChapterContext.activePlotThreads,
        approved_chapter_summaries: selectedChapterContext.previousChapterSummary
          ? [{
              summary: selectedChapterContext.previousChapterSummary,
              chapter_ending: selectedChapterContext.previousChapterEnding,
            }]
          : [],
        approved_part_summaries_in_chapter: selectedChapterContext.priorApprovedParts.filter(
          (part) => part.chapter_id === chapterId
        ),
        prior_timeline_events: selectedChapterContext.confirmedTimelineEvents,
        prior_timeline_memory: selectedChapterContext.priorTimelineMemory,
        relevant_objects: selectedChapterContext.relevantObjects,
        visual_continuity: priorVisualContinuity,
        exact_previous_part_ending: previousApprovedEnding || 'Opening of the story/chapter.',
        context_warnings: selectedChapterContext.referenceWarnings,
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
          (p) => p.chapter_id === chapterId && p.part_number < partNumber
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
1. Write COMPLETE, RICH, LITERARY BURMESE NOVEL PROSE (at least 600–1,000 Burmese words across multiple vivid paragraphs with natural Burmese dialogue, sensory details, cinematic framing, and emotional depth). DO NOT write a summary in novel_text!
2. Continue seamlessly from exact_previous_part_ending.
3. End at a compelling, natural continuation point (ending_state).
4. Evaluate your own output honestly in continuity_issues (CRITICAL / MAJOR / MINOR / INFO) and quality_report (0–100 score + Burmese strengths/weaknesses).
5. Propose atomic memory updates in memory_update_proposal (new_facts, character_changes, timeline_events, plot_thread_changes).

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
  if (approvedParts.length === 0) {
    throw new Error('Only approved novel parts can be prepared for Screenplay & Shot Breakdown.');
  }

  const prompt = `Convert the APPROVED Burmese novel parts of Chapter ${ctx.chapter_number} into a structured Cinematic Screenplay & Shot Readiness Breakdown (Scene -> Shot -> Visual Continuity -> Dialogue -> SFX/BGM cues).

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

CHARACTERS & VISUAL CONTINUITY MEMORY:
${JSON.stringify(
  {
    characters: ctx.characters,
    character_ids: ctx.character_ids,
    dialogue_character_ids: ctx.dialogue_character_ids,
    canonical_character_identity_lock: ctx.character_identity_lock,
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


export function assertStage7ScenePayload(rawScenes: unknown, provider: AiProviderId): void {
  const reject = (reason: string): never => {
    const metadata = buildStructuredJsonResponseMetadata(JSON.stringify(rawScenes), 'ARRAY', 'rejected', reason);
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE', statusCode: 502, provider,
      message: `Stage 7 screenplay response rejected. Diagnostic: ${JSON.stringify(metadata)}`,
    });
  };
  const sceneArray: unknown[] = Array.isArray(rawScenes) ? rawScenes : reject('expected root ARRAY');
  if (sceneArray.length === 0) reject('empty scene array');
  const requiredFields = ['scene_title', 'source_part_id', 'location', 'interior_or_exterior', 'day_or_night', 'characters', 'action', 'dialogue', 'emotional_tone', 'scene_description'];
  sceneArray.forEach((scene: unknown, index: number) => {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) reject(`scene[${index}] is not an object`);
    const record = scene as Record<string, unknown>;
    const missingFields = requiredFields.filter(field => !Object.prototype.hasOwnProperty.call(record, field) || record[field] === null || record[field] === undefined);
    if (missingFields.length) reject(`scene[${index}] missing required fields: ${missingFields.join(', ')}`);
    if (typeof record.interior_or_exterior !== 'string' || !record.interior_or_exterior.trim()) reject(`scene[${index}] interior_or_exterior must be a non-empty string`);
    if (typeof record.day_or_night !== 'string' || !['DAY', 'NIGHT'].includes(record.day_or_night.trim().toUpperCase())) reject(`scene[${index}] day_or_night must be explicit DAY or NIGHT`);
  });
}

export async function convertChapterToScenesDirect(
  project: NovelProject,
  chapterId: string,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<SceneRecord[]> {
  const ctx = resolveScreenplaySceneContext(project, chapterId);
  const dialogueLanguagePack = await loadSpokenDialogueLanguagePack();
  const approvedParts = ctx.approved_parts.filter(
    (p) => p.approval_status === 'approved' || p.novel_text.trim().length > 0
  );

  const sourceBrief = ctx.direct_video_context
    ? `APPROVED BLUEPRINT CONTEXT (authoritative; do not invent missing story events):
${JSON.stringify(
  {
    ...ctx.direct_video_context,
    approved_part_metadata: approvedParts.map((p) => ({
      part_id: p.part_id,
      title: p.title,
      narrative_objective: p.narrative_objective,
      part_summary: p.part_summary,
    })),
  },
  null,
  2
)}`
    : `APPROVED NOVEL PARTS:
${JSON.stringify(
  approvedParts.map((p) => ({
    part_id: p.part_id,
    title: p.title,
    novel_text: p.novel_text,
  })),
  null,
  2
)}`;

  const prompt = `Convert this ${ctx.direct_video_context ? 'APPROVED STORY BLUEPRINT' : 'APPROVED Burmese novel chapter'} into distinct film Screenplay Scenes.
${buildBurmeseCharacterEnglishCoreInstruction()}
${buildBurmeseSpokenDialogueInstruction(dialogueLanguagePack)}
Create a new scene whenever location, time of day, dramatic character grouping, or a major action beat changes.
For Direct Video mode, every scene MUST inherit the single matching [DAY] or [NIGHT] token from its Approved Blueprint important_scenes entry. Return day_or_night as exactly DAY or NIGHT; do not substitute localized prose, DUSK, DAWN, or a guess. For Novel mode, derive DAY/NIGHT only from unambiguous approved prose cues; ambiguous or missing time must trigger a repair error, never default to NIGHT.
Keep scene action, scene descriptions, and structural fields in concise canonical English. Use localized_name_my as the Burmese character display label; keep spoken dialogue in natural Burmese.
CHARACTER ID OUTPUT IS STRICT: In the scene cast array (characters or characters_present, according to the response schema), output ONLY the exact canonical character_id from the Approved Blueprint (for example, CHAR_001) for each character. For every dialogue speaker, set character_id to ONLY that exact canonical ID when the schema exposes the field; when the schema uses a character speaker field, put ONLY the exact canonical ID there. NEVER concatenate an ID with a character name (for example, never output "CHAR_001 Ma Thiri Aung", "CHAR_001: Ma Thiri Aung", or "CHAR_001 (Ma Thiri Aung)"). Do not emit partial names, aliases, inferred IDs, or display names in character-reference fields.
Preserve all approved Story Bible, character, world, and visual continuity rules.
${ctx.direct_video_context ? 'Carry forward the previous approved chapter summary and ending as continuity context. Do not replay resolved events or contradict its established ending.' : ''}
${ctx.direct_video_context ? 'Direct Video mode: novel prose is intentionally absent. Use chapter objective, summary, key events, important scenes, emotional arc, characters, locations, conflict, and ending hook from the approved Blueprint as the complete source. Do not fabricate dialogue or events not supported by that source.' : 'Novel mode: preserve the approved prose faithfully.'}

CHAPTER ${ctx.chapter_number}: ${ctx.chapter_title}
${sourceBrief}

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
${ctx.visual_style_direction}`;

  interface RawScene {
    scene_title: string;
    source_part_id: string;
    location: string;
    interior_or_exterior: string;
    day_or_night: string;
    characters: string[];
    action: string;
    dialogue: Array<{ character: string; parenthetical?: string; line: string }>;
    emotional_tone: string;
    scene_description: string;
  }

  let rawScenes: RawScene[];
  try {
    rawScenes = await executeStudioStructuredJson<RawScene[]>(
      {
        systemInstruction: CORE_SYSTEM_IDENTITY,
        userPrompt: prompt,
        responseSchema: PROCESS02_SCENE_TIME_CANON_SCHEMA,
        thinkingLevel: 'MEDIUM',
        signal: byok.signal,
        processScope: 'process_02',
        operationLabel: `Process 02 · Screenplay Breakdown (${chapterId})`,
      },
      byok,
      client,
      runtimeOverrides
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: byok.providerId,
      message: `Stage 7 screenplay response rejected: ${reason}`,
    });
  }

  assertStage7ScenePayload(rawScenes, byok.providerId);

  const ts = nowIso();
  const baseNumber = project.scenes.length;

  return rawScenes.map((rs, idx) => {
    const intExt = rs.interior_or_exterior.trim().toUpperCase();
    const tod = rs.day_or_night.trim().toUpperCase() as SceneRecord['day_or_night'];
    return stampSceneCanonProvenance(
      stampSceneCanonicalCharacterIds(project, {
        scene_id: allocateId(project, 'SCENE'),
        scene_number: baseNumber + idx + 1,
        source_chapter_id: chapterId,
        source_part_id: rs.source_part_id || approvedParts[0]?.part_id || null,
        scene_title: rs.scene_title,
        location: rs.location,
        interior_or_exterior:
          intExt === 'EXT' ? 'EXT' : intExt === 'INT/EXT' ? 'INT/EXT' : 'INT',
        day_or_night: tod,
        characters: rs.characters ?? [],
        action: rs.action,
        dialogue: (rs.dialogue ?? []).map((line) => ({ ...line, line: naturalizeBurmeseDialogueLine(line.line, dialogueLanguagePack) })),
        emotional_tone: rs.emotional_tone,
        scene_description: rs.scene_description,
        approval_status: 'draft',
        created_at: ts,
        updated_at: ts,
      }),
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
  const ctx = resolveShotProductionContext(project, scene);
  const dialogueLanguagePack = await loadSpokenDialogueLanguagePack();

  const refInstruction = buildReferenceStyleOnlyInstruction(
    project.visualStyleConfig?.activeAnimationReference
  );
  const refImageData = await resolveReferenceImageForStyle(project, runtimeOverrides);

  const prompt = `Break this APPROVED screenplay scene into 3 to 5 individual cinematic shots ready for Google Flow AI video generation.
CRITICAL RULES:
${buildBurmeseCharacterEnglishCoreInstruction()}
${buildBurmeseSpokenDialogueInstruction(dialogueLanguagePack)}
- Every shot MUST be independent and self-contained. Never combine multiple shots into one prompt.
- Write first_frame_prompt, last_frame_prompt, motion_prompt, and negative_prompt in clean canonical cinematic English for AI image/video generation (specify exact character clothing, facial traits, lighting, lens, framing); Burmese character names are allowed only as identity labels.
- motion_prompt MUST use chronological timestamped micro-movements (e.g., "0.0s-1.5s: ... 1.5s-3.5s: ...").
- Keep dialogue in original Burmese from the scene, and specify voice_direction, sound_effects, ambient_sound, and background_music.
- Maintain strict visual continuity with character bibles and the previous shot.
- Use only canonical character_ids supplied below; never identify characters by substring, order, or guesswork.
- Repeat the exact same immutable appearance and voice identity lock in first_frame_prompt, motion_prompt, and last_frame_prompt. Clothing, pose, expression, and location may change only when explicitly supported by the scene action.
- Treat STRUCTURED CONTINUITY CONTEXT as the deterministic source of established timeline, environment, prop, and frame state. Never infer an unlisted prop or invent an unexplained state transition.
- Continue from the preceding approved shot's end state and do not contradict the following approved shot's opening state. Do not modify either approved shot.
- Apply only explicit scene actions or director-authorized changes to mutable clothing, prop ownership/state, location, and visual direction.
${refInstruction ? `\n${refInstruction}\n` : ''}
SCENE TO BREAK DOWN:
${JSON.stringify(ctx.scene, null, 2)}

CHARACTERS, TIMELINE, PROPS & VISUAL CONTINUITY (STRUCTURED CONTINUITY CONTEXT):
${JSON.stringify(
  {
    characters: ctx.characters,
    character_ids: ctx.character_ids,
    dialogue_character_ids: ctx.dialogue_character_ids,
    canonical_character_identity_lock: ctx.character_identity_lock,
    locations: ctx.locations,
    important_objects: ctx.important_objects,
    visual_continuity: ctx.visual_continuity,
    previous_shot_continuity: ctx.previous_shot_continuity,
    visual_style_direction: ctx.visual_style_direction,
    continuity_context: ctx.continuity_context,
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

  const ts = nowIso();
  const existingForScene = project.shots.filter((s) => s.scene_id === scene.scene_id).length;

  return rawShots.map((rs, idx) =>
    stampShotCanonProvenance(
      stampShotCharacterIdentityLock(
        applyVisualStyleToShotRecord(
          {
            ...rs,
            dialogue: naturalizeBurmeseDialogueLine(rs.dialogue ?? '', dialogueLanguagePack),
            shot_id: allocateId(project, 'SHOT'),
            scene_id: scene.scene_id,
            shot_number: existingForScene + idx + 1,
            updated_at: ts,
        },
          project,
          ctx.scene
        ),
        ctx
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
  const targetScene = project.scenes.find((entry) => entry.scene_id === shot.scene_id);
  const shotContext = targetScene
    ? resolveShotProductionContext(project, targetScene, shot.shot_id)
    : null;
  const refInstruction = buildReferenceStyleOnlyInstruction(
    project.visualStyleConfig?.activeAnimationReference
  );
  const refImageData = await resolveReferenceImageForStyle(project, runtimeOverrides);

  const prompt = `Refine the AI image and video motion prompts for this cinematic shot based on the director's instruction.
DIRECTOR INSTRUCTION: ${instruction}

IDENTITY CONSTRAINT: Preserve shot.character_identity_lock exactly in all three returned prompt fields. Never alter canonical appearance or voice; only change mutable state when the instruction explicitly supports it.
CONTINUITY CONSTRAINT: Preserve the target shot's scene/time/location, approved preceding/following shot handoffs, confirmed story timeline, established prop states, and current visual style. Only apply a prop or costume transition when supported by the scene action or explicit director instruction. This refinement may change only the four requested prompt fields for this shot.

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
        continuity_context: shotContext?.continuity_context ?? null,
        previous_shot_continuity: shotContext?.previous_shot_continuity ?? '',
      }
    : {
        visual_continuity: project.story_memory.visual_continuity.slice(-8),
        continuity_context: shotContext?.continuity_context ?? null,
        previous_shot_continuity: shotContext?.previous_shot_continuity ?? '',
      },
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

  const refined = await executeStudioStructuredJson<
    Pick<ShotRecord, 'first_frame_prompt' | 'last_frame_prompt' | 'motion_prompt' | 'negative_prompt'>
  >(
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
  const lock = shot.character_identity_lock;
  if (!lock) return refined;
  const appendLock = (value: string) =>
    value.includes('[CANONICAL CHARACTER IDENTITY LOCK') ? value : `${value.trim()}\n\n${lock}`;
  return {
    ...refined,
    first_frame_prompt: appendLock(refined.first_frame_prompt),
    motion_prompt: appendLock(refined.motion_prompt),
    last_frame_prompt: appendLock(refined.last_frame_prompt),
  };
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

export function resolveApprovedTargetChapterCount(project: NovelProject, operationLabel: string): number {
  const requested = project.story_input.target_chapters ?? 4;
  if (!Number.isInteger(requested) || requested < 2 || requested > 12) {
    throw new Error(`${operationLabel}: target_chapters must be an integer between 2 and 12; received ${String(requested)}.`);
  }
  return requested;
}

export async function generateMacroOutlineDirect(
  project: NovelProject,
  notes: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions
): Promise<NovelOutlineDraft> {
  const targetChapters = resolveApprovedTargetChapterCount(project, 'Generate Story Outline (Step 1.5)');
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const prompt = `Execute STEP 1.5 MACRO NOVEL OUTLINE PLANNER for this story project.
${buildBurmeseCharacterEnglishCoreInstruction()}
IMPORTANT:
- Generate ONLY a lightweight Macro Narrative Spine (beginning_arc, development_arc, climax_arc, planned_ending, central_conflict, plot_threads, and ${targetChapters} chapter outlines CH_001..CH_${String(targetChapters).padStart(3, '0')}).
- Do NOT write chapter prose and do NOT invent an immutable Story Bible or exhaustive World/Cast encyclopedia (Step 1.6 handles deep Story Blueprint Canon separately).
- Write all structural narrative fields in concise canonical English; place Burmese character display names in character_identities.localized_name_my only.

STORY INPUT & PREFERENCES:
${JSON.stringify(project.story_input, null, 2)}

${STORY_INPUT_FACT_PRESERVATION_RULES}
INPUT PROFILE & USER-DEFINED FACTS:
${buildStoryInputProfilePromptContext(project.input_profile)}

WRITING PREFERENCES:
${JSON.stringify(project.writing_preferences ?? null, null, 2)}

STORY CONCEPT:
${JSON.stringify(project.story_concept ?? null, null, 2)}

ADDITIONAL NOTES:
${notes || 'None'}`;

  const raw = await executeStudioStructuredJson<NovelOutlineDraft>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: MACRO_OUTLINE_SCHEMA,
      thinkingLevel: 'LOW',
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

  const normalizedChapters = (raw.chapters ?? []).map((ch, idx) => {
    const chNum = idx + 1;
    const chId = `CH_${String(chNum).padStart(3, '0')}`;
    const objective = ch.objective?.trim() || ch.chapter_summary?.trim() || '';
    const chapterIdentities = (ch as typeof ch & {
      character_identities?: Array<{ character_id: string; character_name: string; localized_name_my?: string }>;
    }).character_identities;
    const chars = chapterIdentities?.length
      ? chapterIdentities.map((identity) => identity.localized_name_my?.trim() || identity.character_name.trim()).filter(Boolean)
      : Array.isArray(ch.characters_involved)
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
    };
  });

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

export function resolveBlueprintOutputTokenBudget(model: ModelDefinition): number {
  const providerLimit = model.capabilities.maxOutputTokensLimit;
  return Math.max(1, Math.min(16_384, providerLimit > 0 ? providerLimit : model.capabilities.defaultMaxTokens));
}

export async function generateFullStoryBlueprintDirect(
  project: NovelProject,
  notes: string | undefined,
  byok: StudioByokContext,
  client: DirectAiClient = defaultDirectClient,
  runtimeOverrides?: DirectAiClientRuntimeOptions,
  repairFeedback?: string
): Promise<BlueprintPayloadInput> {
  const targetChapters = resolveApprovedTargetChapterCount(project, 'Generate Full Story Blueprint');
  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const blueprintModel = resolveProviderModel(byok.providerId, byok.modelId, byok.discoveredModels);
  const maxTokens = resolveBlueprintOutputTokenBudget(blueprintModel);
  const prompt = `Execute V5 FULL STORY BLUEPRINT ARCHITECT for this story project.
${buildBurmeseCharacterEnglishCoreInstruction()}
IMPORTANT:
- Design the ENTIRE novel plan from beginning to planned ending BEFORE any chapter prose is written.
- Do NOT write full chapter prose. Produce the structured Blueprint and ALL ${targetChapters} chapter outlines in concise canonical English, except natural Burmese localized character names in localized_name_my.
- Every character must have stable IDs (CHAR_001, CHAR_002...) and every location/rule/object must have stable IDs (LOC_001..., RULE_001..., OBJ_001...).
- Every chapter outline (CH_001..CH_${String(targetChapters).padStart(3, '0')}) must include concise purpose, 2–4 key events, 1–3 scenes, involved Character IDs, location ID, conflict, emotional change, one reveal/foreshadowing item where relevant, continuity dependency, and ending hook/next-chapter link.
- SCENE TIME STATE IS A HARD CANON RULE: every scene must resolve to one canonical DAY or NIGHT state. By default, split ordinary day-to-night or night-to-day story progression into sequential scenes, preserving the approved chronology and events. A single scene may contain an intentional transition only when its narrative explicitly identifies a time-lapse, day-to-night/night-to-day transition, eclipse, flashback, or memory-of sequence; for such a scene, its canonical state must represent the primary/resulting visible state, not treat transient transition cues as an unexplained contradiction. Keep time fields, summaries, and scene actions consistent with that result. DAY cues include morning, sunrise, daytime, noon, and afternoon; NIGHT cues include evening, dusk, sunset, night, and midnight. Never invent a transition or alter approved story facts to satisfy this rule.
${STORY_INPUT_FACT_PRESERVATION_RULES}
${BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES}
${BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES}
- Keep every string short (one concise sentence or phrase); use compact arrays and IDs. Do not repeat story input or outline text. Complete all chapters and close the JSON object.
- REQUIRED: populate main_story_info.art_visual_style with explicit, concrete production art direction, separate from main_story_info.writing_style (which describes literary prose only). Include the medium (for example, live-action cinema, 2D animation, 3D CGI, anime, watercolor, or stop-motion), a recognizable visual treatment (for example, photorealistic, film noir, or hand-painted), lighting approach, camera/film aesthetic or lens character, and a coherent color palette.
- Align the style with project.visualStyleConfig and the VISUAL STYLE DIRECTION below, plus story_input.creative_direction when supplied. Preserve explicit user choices; when the configured style is Auto/empty, select a specific story-appropriate visual treatment rather than returning Auto, blank text, or prose-only writing style. Do not invent story facts or change story prose.

STORY INPUT:
${JSON.stringify(project.story_input, null, 2)}

STORY CONCEPT:
${JSON.stringify(project.story_concept ?? null, null, 2)}

INPUT PROFILE:
${JSON.stringify(project.input_profile, null, 2)}

ADDITIONAL ARCHITECT NOTES:
${notes || 'None'}

CANON REPAIR FEEDBACK (when supplied, resolve this exact validation defect without changing approved story facts):
${repairFeedback?.trim() || 'None. Generate a canon-consistent first draft.'}

VISUAL STYLE DIRECTION (DO NOT ALTER STORY PROSE):
${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}
USER CREATIVE DIRECTION:
${project.story_input.creative_direction?.trim() || 'None supplied.'}`;

  interface RawBlueprintOutput {
    main_story_info: BlueprintPayloadInput['main_story_info'] & {
      art_visual_style: string;
      visual_style?: string;
      art_style?: string;
      animation_style?: string;
    };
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
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: BLUEPRINT_SCENE_TIME_CANON_SCHEMA,
      thinkingLevel: 'MEDIUM',
      maxTokens,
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

  const normalizedOutlines: ChapterOutlineItem[] = (raw.chapter_outlines ?? []).map((ch, idx) => {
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

  let payload: BlueprintPayloadInput = {
    main_story_info: {
      ...raw.main_story_info,
      art_visual_style: raw.main_story_info?.art_visual_style?.trim()
        || raw.main_story_info?.visual_style?.trim()
        || raw.main_story_info?.art_style?.trim()
        || raw.main_story_info?.animation_style?.trim()
        || '',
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
  payload.world_building.atmosphere_and_culture = [
    payload.world_building.atmosphere_and_culture.trim(),
    'Blueprint scene time canon required: true',
    'Blueprint scene weather canon required: true',
  ].filter(Boolean).join('\n');
  payload = normalizeBlueprintSceneTimeCanon(payload);
  assertBlueprintPayloadSchema(payload, 'AI-generated Story Blueprint');
  return payload;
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
${sectionKey === 'chapter_outlines' ? BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES : ''}
${sectionKey === 'chapter_outlines' ? BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES : ''}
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

  const sectionResponseSchema = sectionKey === 'chapter_outlines'
    ? BLUEPRINT_CHAPTER_OUTLINES_SECTION_TIME_SCHEMA
    : getBlueprintSectionSchema(sectionKey);
  const raw = await executeStudioStructuredJson<{ section_value: StoryBlueprintRecord[K] }>(
    {
      systemInstruction: CORE_SYSTEM_IDENTITY,
      userPrompt: prompt,
      responseSchema: sectionResponseSchema,
      thinkingLevel: 'MEDIUM',
      maxJsonRetries: 0,
      signal: byok.signal,
    },
    byok,
    client,
    runtimeOverrides
  );

  if (sectionKey !== 'chapter_outlines') {
    assertBlueprintSectionSchema(sectionKey, raw.section_value, 'AI-regenerated Blueprint section ' + sectionKey);
  }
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
${BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES}
${BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES}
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
      responseSchema: BLUEPRINT_CHAPTER_OUTLINE_SCENE_TIME_SCHEMA,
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
    generateFullStoryBlueprint: (project, notes, repairFeedback) =>
      generateFullStoryBlueprintDirect(project, notes, sessionByok, client, runtimeOverrides, repairFeedback),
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
