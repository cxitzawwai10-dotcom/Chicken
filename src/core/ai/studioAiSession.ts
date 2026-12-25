import type { PublicApiKeyMetadata } from '../apiManager';
import type { AiProviderId, ClientGenerationExecutionContext, ModelDefinition } from './types';
import { getActiveAiSelection, getCachedDiscoveredModelsForKey, getCachedVaultKeysForUser } from './activeSelectionStore';
import { ApiKeyPoolManager, getWorkflowOverallTimeoutMs, getWorkflowResponseStartTimeoutMs } from './apiKeyPoolManager';
import type { DirectAiClientRuntimeOptions } from './DirectAiClient';
import { createMissingApiKeyError } from './errors';
import { listVaultKeys } from './keyVaultClient';

export interface StudioS1S5CallBudgetState {
  used: number;
}

export const STUDIO_S1S5_CALL_LIMIT = 20;

export function ensureStudioS1S5CallBudget(
  byok: { s1S5CallBudget?: StudioS1S5CallBudgetState }
): StudioS1S5CallBudgetState {
  if (!byok.s1S5CallBudget) byok.s1S5CallBudget = { used: 0 };
  return byok.s1S5CallBudget;
}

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
  /** Explicitly enables the S1-S5 bounded execution policy for this generation. */
  s1S5Policy?: boolean;
  /** Required stage identity when S1-S5 policy is enabled (1 through 5). */
  s1S5Stage?: 1 | 2 | 3 | 4 | 5;
  /** Shared mutable call counter carried through standalone/session context copies. */
  s1S5CallBudget?: StudioS1S5CallBudgetState;
}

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

export function toExecutionContext(byok: StudioByokContext): ClientGenerationExecutionContext {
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
  const ts = new Date().toISOString();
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
    singleAttempt: s1S5PolicyEnabled,
    failFast: s1S5PolicyEnabled,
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
  const sig = `${byok.keyId}::${activeKeyIds}::s1s5=${byok.s1S5Policy === true}`;

  if (cached && cached.signature === sig) {
    cached.pool.setModelId(byok.modelId ?? null);
    return cached.pool;
  }

  const pool = createStudioPoolManager(byok, runtimeOverrides);
  sessionPoolCache.set(cacheKey, { signature: sig, pool });
  return pool;
}

