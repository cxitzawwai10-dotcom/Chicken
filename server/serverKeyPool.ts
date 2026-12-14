import {
  ApiKeyPoolManager,
  type WorkflowLiveSnapshot,
  getWorkflowOverallTimeoutMs,
  getWorkflowResponseStartTimeoutMs,
} from '../src/core/ai/apiKeyPoolManager';
import { AiClientError } from '../src/core/ai/errors';
import type { PublicApiKeyMetadata as ClientPublicApiKeyMetadata } from '../src/core/apiManager';
import { AiGatewayError } from './aiErrors';
import { executeGatewayGeneration, type GatewayRuntimeOverrides } from './aiGateway';
import type { AiContentPart, AiGenerationResult } from './aiProviders/types';
import {
  getApiKeyAccessForUser,
  listApiKeyMetadataForUser,
  type ApiKeyProvider,
} from './keyVaultStore';

const serverStandalonePools = new Map<string, { sig: string; pool: ApiKeyPoolManager }>();
const activeWorkflowPoolsByUser = new Map<string, Set<ApiKeyPoolManager>>();

function registerActiveUserPool(userId: string, pool: ApiKeyPoolManager): () => void {
  let set = activeWorkflowPoolsByUser.get(userId);
  if (!set) {
    set = new Set();
    activeWorkflowPoolsByUser.set(userId, set);
  }
  set.add(pool);
  return () => {
    const current = activeWorkflowPoolsByUser.get(userId);
    if (!current) return;
    current.delete(pool);
    if (current.size === 0) {
      activeWorkflowPoolsByUser.delete(userId);
    }
  };
}

export function passActiveServerWorkflowAttempt(userId: string): boolean {
  const cleanUid = userId?.trim();
  if (!cleanUid) return false;
  const set = activeWorkflowPoolsByUser.get(cleanUid);
  if (!set || set.size === 0) return false;
  let passedAny = false;
  for (const pool of set) {
    if (pool.passActiveAttempt()) {
      passedAny = true;
    }
  }
  return passedAny;
}

export function resetServerProviderPoolsForUser(userId?: string): void {
  if (!userId) {
    serverStandalonePools.clear();
    return;
  }
  const prefix = `${userId.trim()}::`;
  for (const k of serverStandalonePools.keys()) {
    if (k.startsWith(prefix)) {
      serverStandalonePools.delete(k);
    }
  }
}

function toClientKeyMetadata(
  keys: ReturnType<typeof listApiKeyMetadataForUser>,
  provider: ApiKeyProvider
): ClientPublicApiKeyMetadata[] {
  return keys
    .filter((k) => k.provider === provider)
    .map((k) => ({
      keyId: k.keyId,
      userId: k.userId,
      provider: k.provider,
      maskedApiKey: k.maskedApiKey,
      label: k.label,
      keyName: k.keyName,
      providerLabel: k.providerLabel ?? null,
      apiBaseUrl: k.apiBaseUrl ?? null,
      createdAt: k.createdAt,
      updatedAt: k.updatedAt,
      lastTestedAt: k.lastTestedAt ?? null,
      connectionStatus: k.connectionStatus ?? 'untested',
    }));
}

export function toAiClientError(err: unknown, fallbackProvider?: ApiKeyProvider): AiClientError {
  if (err instanceof AiClientError) return err;
  if (err instanceof AiGatewayError) {
    return new AiClientError({
      code: err.code,
      statusCode: err.statusCode,
      httpStatus: err.httpStatus,
      provider: err.provider ?? fallbackProvider,
      retryable: err.retryable,
      retryAfterMs: err.retryAfterMs,
      retryResetKnown: err.retryResetKnown,
      errorDetails: err.errorDetails,
      timedOutPhase: err.timedOutPhase,
      message: err.message,
    });
  }
  return new AiClientError({
    code: 'PROVIDER_UNAVAILABLE',
    statusCode: 502,
    provider: fallbackProvider,
    message: err instanceof Error ? err.message : String(err),
  });
}

export function toAiGatewayError(err: unknown, fallbackProvider?: ApiKeyProvider): AiGatewayError {
  if (err instanceof AiGatewayError) return err;
  if (err instanceof AiClientError) {
    return new AiGatewayError({
      code: err.code,
      statusCode: err.statusCode,
      httpStatus: err.httpStatus,
      provider: err.provider ?? fallbackProvider,
      retryable: err.retryable,
      retryAfterMs: err.retryAfterMs,
      retryResetKnown: err.retryResetKnown,
      errorDetails: err.errorDetails,
      timedOutPhase: err.timedOutPhase,
      message: err.message,
    });
  }
  return new AiGatewayError({
    code: 'PROVIDER_UNAVAILABLE',
    statusCode: 502,
    provider: fallbackProvider,
    message: err instanceof Error ? err.message : String(err),
  });
}

export function resolveProviderForGatewayKey(
  userId: string,
  keyId: string,
  explicitProvider?: ApiKeyProvider
): ApiKeyProvider {
  if (explicitProvider) return explicitProvider;
  const access = getApiKeyAccessForUser(keyId, userId);
  if (access.status === 'ok') {
    return access.record.provider;
  }
  if (access.status === 'forbidden') {
    throw new AiGatewayError({
      code: 'KEY_FORBIDDEN',
      statusCode: 403,
      message: 'Forbidden: You do not have permission to use this API key.',
    });
  }
  throw new AiGatewayError({
    code: 'KEY_NOT_FOUND',
    statusCode: 404,
    message: 'Requested API key was not found in your vault.',
  });
}

export interface ServerApiAttemptEvent {
  id: string;
  attemptId: number;
  keyId: string | null;
  keyName: string | null;
  provider: ApiKeyProvider;
  modelId: string | null;
  status: 'RUNNING' | 'PASS' | 'FAIL' | 'CANCELLED' | 'BLOCKED';
  stage: string;
  durationMs: number;
  tokens?: number | null;
  summary: string;
  details?: string;
}

const poolApiAttemptHandlers = new WeakMap<
  ApiKeyPoolManager,
  (event: ServerApiAttemptEvent) => void
>();
const poolAttemptTracker = new WeakMap<
  ApiKeyPoolManager,
  {
    current: { attemptId: number; startedAt: number; keyId: string; keyName: string } | null;
    byId: Map<number, { startedAt: number; keyId: string; keyName: string }>;
  }
>();

export function createServerGatewayPoolManager(params: {
  userId: string;
  keyId: string;
  provider?: ApiKeyProvider;
  modelId?: string | null;
  onStatusChange?: (snapshot: WorkflowLiveSnapshot) => void;
  onApiAttempt?: (event: ServerApiAttemptEvent) => void;
}): ApiKeyPoolManager {
  const provider = resolveProviderForGatewayKey(params.userId, params.keyId, params.provider);
  const allKeys = listApiKeyMetadataForUser(params.userId);
  const providerKeys = toClientKeyMetadata(allKeys, provider);

  const initialKeys: ClientPublicApiKeyMetadata[] =
    providerKeys.length > 0
      ? providerKeys
      : [
          {
            keyId: params.keyId,
            userId: params.userId,
            provider,
            maskedApiKey: '',
            label: 'Key 1',
            keyName: 'Key 1',
            providerLabel: null,
            apiBaseUrl: null,
            createdAt: new Date(0).toISOString(),
            updatedAt: new Date(0).toISOString(),
            lastTestedAt: null,
            connectionStatus: 'untested',
          },
        ];

  let lastKeyName = initialKeys[0]?.keyName ?? null;
  const skippedIds = new Set<string>();
  const coolingMap = new Map<string, number>();
  const tracker = {
    current: null as { attemptId: number; startedAt: number; keyId: string; keyName: string } | null,
    byId: new Map<number, { startedAt: number; keyId: string; keyName: string }>(),
  };

  const emitSnapshot = (partial: Partial<WorkflowLiveSnapshot> = {}) => {
    if (!params.onStatusChange) return;
    const keys = pool.getKeys();
    const active = pool.getActiveKey();
    params.onStatusChange({
      isRunning: true,
      provider,
      modelId: params.modelId ?? null,
      activeKeyId: active?.keyId ?? null,
      activeKeyName: partial.activeKeyName ?? lastKeyName ?? active?.keyName ?? null,
      poolSize: keys.length,
      skippedKeyNames: keys.filter((k) => skippedIds.has(k.keyId)).map((k) => k.keyName),
      coolingDownKeys: keys
        .filter((k) => !skippedIds.has(k.keyId) && (coolingMap.get(k.keyId) ?? 0) > Date.now())
        .map((k) => ({
          keyId: k.keyId,
          keyName: k.keyName,
          resetAtMs: coolingMap.get(k.keyId)!,
        })),
      autoPausedRateLimit: false,
      nextRecoveryCheckAtMs: null,
      earliestCooldownResetAtMs: null,
      canPass: false,
      canRetryAfterFix: false,
      activeAttemptId: null,
      statusMessage: null,
      http400Error: null,
      ...partial,
    });
  };

  const emitAttempt = (
    attemptId: number,
    fields: Omit<ServerApiAttemptEvent, 'id' | 'attemptId' | 'provider' | 'modelId'>
  ) => {
    const handler = params.onApiAttempt ?? poolApiAttemptHandlers.get(pool);
    if (!handler) return;
    handler({
      id: `ATT_${attemptId}`,
      attemptId,
      provider,
      modelId: params.modelId ?? null,
      ...fields,
    });
  };

  const pool = new ApiKeyPoolManager({
    provider,
    modelId: params.modelId ?? null,
    initialKeys,
    refreshKeys: async () => toClientKeyMetadata(listApiKeyMetadataForUser(params.userId), provider),
    responseStartTimeoutMs: getWorkflowResponseStartTimeoutMs(provider),
    overallTimeoutMs: getWorkflowOverallTimeoutMs(provider),
    publishToGlobalStore: false,
    onEvent: (event) => {
      if (event.type === 'attempt_start') {
        lastKeyName = event.keyName;
        const entry = {
          attemptId: event.attemptId,
          startedAt: Date.now(),
          keyId: event.keyId,
          keyName: event.keyName,
        };
        tracker.current = entry;
        tracker.byId.set(event.attemptId, entry);
        emitAttempt(event.attemptId, {
          keyId: event.keyId,
          keyName: event.keyName,
          status: 'RUNNING',
          stage: event.retryAttempt > 0 ? 'KEY_RETRY' : 'KEY_ATTEMPT',
          durationMs: 0,
          summary:
            event.retryAttempt > 0
              ? `Retrying ${provider} via ${event.keyName} (Attempt ${event.retryAttempt + 1}/3)...`
              : `Calling ${provider} via ${event.keyName}...`,
        });
        emitSnapshot({
          activeKeyId: event.keyId,
          activeKeyName: event.keyName,
          activeAttemptId: event.attemptId,
          canPass: true,
          autoPausedRateLimit: false,
          statusMessage:
            event.retryAttempt > 0
              ? `${provider} · ${event.keyName} (Retry ${event.retryAttempt}/2)`
              : `${provider} · ${event.keyName}`,
        });
      } else if (event.type === 'passed') {
        const meta = tracker.byId.get(event.attemptId);
        emitAttempt(event.attemptId, {
          keyId: event.skippedKeyId,
          keyName: event.skippedKeyName,
          status: 'CANCELLED',
          stage: 'KEY_PASSED',
          durationMs: meta ? Math.max(1, Date.now() - meta.startedAt) : 0,
          summary: `${event.skippedKeyName} passed by user — rotating to next key.`,
        });
      } else if (event.type === 'key_skipped_session') {
        skippedIds.add(event.keyId);
        const cur = tracker.current;
        if (cur && cur.keyId === event.keyId) {
          emitAttempt(cur.attemptId, {
            keyId: event.keyId,
            keyName: event.keyName,
            status: 'FAIL',
            stage: event.httpStatus ? `HTTP_${event.httpStatus}` : 'KEY_SKIPPED',
            durationMs: Math.max(1, Date.now() - cur.startedAt),
            summary: event.reason,
          });
        }
      } else if (event.type === 'key_cooling_down') {
        coolingMap.set(event.keyId, event.resetAtMs);
        const cur = tracker.current;
        if (cur && cur.keyId === event.keyId) {
          const waitSec = Math.max(1, Math.round(event.retryAfterMs / 1000));
          emitAttempt(cur.attemptId, {
            keyId: event.keyId,
            keyName: event.keyName,
            status: 'BLOCKED',
            stage: 'HTTP_429_COOLDOWN',
            durationMs: Math.max(1, Date.now() - cur.startedAt),
            summary: `${event.keyName} rate-limited (429) — cooling down ${waitSec}s, rotating key.`,
          });
        }
      } else if (event.type === 'transient_retry') {
        const cur = tracker.current;
        if (cur && cur.keyId === event.keyId) {
          emitAttempt(cur.attemptId, {
            keyId: event.keyId,
            keyName: event.keyName,
            status: 'BLOCKED',
            stage: 'TRANSIENT_RETRY',
            durationMs: Math.max(1, Date.now() - cur.startedAt),
            summary: `${event.keyName} transient error (${event.reason}) — retrying (${event.retryNumber}/2)...`,
          });
        }
        emitSnapshot({
          canPass: false,
          statusMessage: `${event.keyName} error — retrying (${event.retryNumber}/2) in ${Math.round(event.delayMs / 1000)}s...`,
        });
      } else if (event.type === 'auto_paused') {
        emitSnapshot({
          autoPausedRateLimit: true,
          canPass: false,
          nextRecoveryCheckAtMs: event.nextCheckAtMs,
          earliestCooldownResetAtMs: event.earliestResetAtMs,
          coolingDownKeys: event.coolingDownKeys,
          statusMessage: `All ${provider} keys cooling down. Auto-checking pool every 10s...`,
        });
      } else if (event.type === 'auto_resumed') {
        coolingMap.delete(event.keyId);
        lastKeyName = event.keyName;
        emitSnapshot({
          autoPausedRateLimit: false,
          activeKeyId: event.keyId,
          activeKeyName: event.keyName,
          statusMessage: `Resumed using ${event.keyName}`,
        });
      } else if (event.type === 'http_400_error') {
        const cur = tracker.current;
        if (cur) {
          emitAttempt(cur.attemptId, {
            keyId: cur.keyId,
            keyName: cur.keyName,
            status: 'FAIL',
            stage: `HTTP_${event.details.httpStatus || 400}`,
            durationMs: Math.max(1, Date.now() - cur.startedAt),
            summary: event.details.summary || `HTTP ${event.details.httpStatus || 400} Error`,
          });
        }
        emitSnapshot({
          isRunning: false,
          canPass: false,
          http400Error: event.details,
          statusMessage: `HTTP 400 Error (${lastKeyName ?? 'Key'})`,
        });
      } else if (event.type === 'cancelled') {
        const cur = tracker.current;
        if (cur) {
          emitAttempt(cur.attemptId, {
            keyId: cur.keyId,
            keyName: cur.keyName,
            status: 'CANCELLED',
            stage: 'CANCELLED',
            durationMs: Math.max(1, Date.now() - cur.startedAt),
            summary: `${cur.keyName} cancelled by user.`,
          });
        }
        emitSnapshot({
          isRunning: false,
          canPass: false,
          autoPausedRateLimit: false,
          statusMessage: null,
        });
      }
    },
  });

  if (params.onApiAttempt) {
    poolApiAttemptHandlers.set(pool, params.onApiAttempt);
  }
  poolAttemptTracker.set(pool, tracker);

  return pool;
}

export function getOrCreateStandaloneServerPool(params: {
  userId: string;
  keyId: string;
  provider?: ApiKeyProvider;
  modelId?: string | null;
}): ApiKeyPoolManager {
  const provider = resolveProviderForGatewayKey(params.userId, params.keyId, params.provider);
  const currentKeys = toClientKeyMetadata(listApiKeyMetadataForUser(params.userId), provider);
  const sig = `${params.keyId}::${currentKeys.map((k) => k.keyId).join(',')}`;
  const cacheKey = `${params.userId.trim()}::${provider}`;
  const existing = serverStandalonePools.get(cacheKey);
  if (existing && existing.sig === sig) {
    existing.pool.setModelId(params.modelId ?? null);
    return existing.pool;
  }
  const created = createServerGatewayPoolManager(params);
  serverStandalonePools.set(cacheKey, { sig, pool: created });
  return created;
}

export async function executePooledGatewayGeneration(params: {
  userId: string;
  keyId: string;
  provider?: ApiKeyProvider;
  modelId?: string | null;
  systemInstruction?: string;
  userPrompt: string;
  contentsParts?: AiContentPart[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json';
  responseSchema?: Record<string, unknown>;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  stream?: boolean;
  onChunk?: (textDelta: string) => void;
  onStreamReset?: () => void;
  onResponseStart?: () => void;
  signal?: AbortSignal;
  runtimeOverrides?: GatewayRuntimeOverrides;
  poolManager?: ApiKeyPoolManager;
  onStatusChange?: (snapshot: WorkflowLiveSnapshot) => void;
  onApiAttempt?: (event: ServerApiAttemptEvent) => void;
}): Promise<AiGenerationResult & { keyId: string; keyName: string; attemptId: number }> {
  const pool =
    params.poolManager ??
    (() => {
      const standalone = getOrCreateStandaloneServerPool({
        userId: params.userId,
        keyId: params.keyId,
        provider: params.provider,
        modelId: params.modelId,
      });
      standalone.beginNewGeneration();
      return standalone;
    })();

  const attemptHandler = params.onApiAttempt ?? poolApiAttemptHandlers.get(pool);
  const tracker = poolAttemptTracker.get(pool);
  const unregister = registerActiveUserPool(params.userId, pool);
  try {
    const result = await pool.executeRequest(
      async ({
        key,
        signal,
        responseStartTimeoutMs,
        overallTimeoutMs,
        onChunkSafe,
        onResponseStart,
      }) => {
        params.onStreamReset?.();
        try {
          return await executeGatewayGeneration(
            {
              userId: params.userId,
              keyId: key.keyId,
              provider: pool.provider,
              modelId: params.modelId,
              systemInstruction: params.systemInstruction,
              userPrompt: params.userPrompt,
              contentsParts: params.contentsParts,
              temperature: params.temperature,
              maxTokens: params.maxTokens,
              responseFormat: params.responseFormat,
              responseSchema: params.responseSchema,
              thinkingLevel: params.thinkingLevel,
              stream: params.stream ?? true,
              onChunk: (delta) => onChunkSafe(delta),
              onResponseStart,
              responseStartTimeoutMs,
              overallTimeoutMs,
              signal,
              preserveVaultStatus: true,
            },
            params.runtimeOverrides
          );
        } catch (err) {
          throw toAiClientError(err, pool.provider);
        }
      },
      {
        signal: params.signal,
        onChunk: params.onChunk,
      }
    );
    const meta = tracker?.byId.get(result.attemptId);
    const durationMs = meta ? Math.max(1, Date.now() - meta.startedAt) : 1;
    const tokenTotal = result.usage?.totalTokens ?? null;
    attemptHandler?.({
      id: `ATT_${result.attemptId}`,
      attemptId: result.attemptId,
      keyId: result.keyId,
      keyName: result.keyName,
      provider: pool.provider,
      modelId: params.modelId ?? null,
      status: 'PASS',
      stage: 'GATEWAY_COMPLETED',
      durationMs,
      tokens: tokenTotal,
      summary: `${result.keyName} completed (${result.text.length} chars${tokenTotal !== null ? `, ${tokenTotal} tokens` : ''}).`,
    });
    params.onStatusChange?.({
      isRunning: false,
      provider: pool.provider,
      modelId: params.modelId ?? null,
      activeKeyId: result.keyId,
      activeKeyName: result.keyName,
      poolSize: pool.getKeys().length,
      skippedKeyNames: [],
      coolingDownKeys: [],
      autoPausedRateLimit: false,
      nextRecoveryCheckAtMs: null,
      earliestCooldownResetAtMs: null,
      canPass: false,
      canRetryAfterFix: false,
      activeAttemptId: null,
      statusMessage: null,
      http400Error: null,
    });
    return result;
  } catch (err) {
    throw toAiGatewayError(err, pool.provider);
  } finally {
    unregister();
  }
}
