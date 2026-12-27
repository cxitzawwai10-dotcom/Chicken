import {
  assignSequentialKeyNames,
  scrubApiKeySecretPatterns,
} from '../apiKeyNaming';
import { isSupportedApiManagerProvider, type PublicApiKeyMetadata } from '../apiManager';
import {
  GEMINI_ONLY_MODEL_ID,
  getDefaultModelForProvider,
  resolveProviderModel,
} from './models';
import type { ActiveAiSelection, AiProviderId, ModelDefinition } from './types';

const STORAGE_KEY_PREFIX = 'cinematic_ai_active_byok_v1_';
const SERVER_GATEWAY_STORAGE_KEY = 'chicken_server_gateway_enabled_v1';

let cachedServerGatewayEnabled: boolean | null = null;

const memorySelections = new Map<string, ActiveAiSelection>();
const discoveredModelsByKeyId = new Map<string, ModelDefinition[]>();
const vaultKeysByUser = new Map<string, PublicApiKeyMetadata[]>();
const listeners = new Set<() => void>();

let storeVersion = 0;

function notifyListeners(): void {
  storeVersion += 1;
  for (const listener of listeners) {
    listener();
  }
}

/** Server Gateway is opt-in; Android defaults to Native Direct. */
export function getServerGatewayEnabled(): boolean {
  if (cachedServerGatewayEnabled !== null) return cachedServerGatewayEnabled;
  if (!canUseLocalStorage()) {
    cachedServerGatewayEnabled = false;
    return false;
  }
  try {
    cachedServerGatewayEnabled = window.localStorage.getItem(SERVER_GATEWAY_STORAGE_KEY) === 'true';
  } catch {
    cachedServerGatewayEnabled = false;
  }
  return cachedServerGatewayEnabled;
}

export function setServerGatewayEnabled(enabled: boolean): void {
  cachedServerGatewayEnabled = Boolean(enabled);
  if (canUseLocalStorage()) {
    try {
      window.localStorage.setItem(SERVER_GATEWAY_STORAGE_KEY, String(cachedServerGatewayEnabled));
    } catch {
      // Keep the in-memory preference when persistent storage is unavailable.
    }
  }
  notifyListeners();
}

function getStorageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${userId.trim()}`;
}

function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function sanitizeSelection(raw: unknown, expectedUserId?: string): ActiveAiSelection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const userId = typeof rec.userId === 'string' ? rec.userId.trim() : '';
  const keyId = typeof rec.keyId === 'string' ? rec.keyId.trim() : '';
  if (!userId || !keyId) return null;
  if (expectedUserId && userId !== expectedUserId.trim()) return null;
  if (!isSupportedApiManagerProvider(rec.provider)) return null;

  const defaultModel = getDefaultModelForProvider(rec.provider);
  const rawModelId = typeof rec.modelId === 'string' ? rec.modelId.trim() : '';
  let resolvedModelId =
    rec.provider === 'Custom' && (!rawModelId || rawModelId === 'default-custom-model')
      ? ''
      : rawModelId || defaultModel.modelId;
  if (resolvedModelId) {
    try {
      resolvedModelId = resolveProviderModel(
        rec.provider,
        resolvedModelId,
        discoveredModelsByKeyId.get(keyId)
      ).modelId;
    } catch {
      resolvedModelId = rec.provider === 'Custom' ? '' : defaultModel.modelId;
    }
  }

  const connectionStatus =
    rec.connectionStatus === 'connected' || rec.connectionStatus === 'failed'
      ? rec.connectionStatus
      : 'untested';

  const cleanLabel =
    typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : `${rec.provider} Key`;
  const rawKeyName =
    typeof rec.keyName === 'string' && rec.keyName.trim()
      ? scrubApiKeySecretPatterns(rec.keyName.trim())
      : '';
  const cleanKeyName =
    rawKeyName && !rawKeyName.includes('[REDACTED')
      ? rawKeyName
      : /^Key\s+\d+$/i.test(cleanLabel)
      ? cleanLabel
      : undefined;

  // Strictly retain non-secret metadata only; never persist or return raw keys
  return {
    userId,
    keyId,
    provider: rec.provider,
    modelId: resolvedModelId,
    label: cleanLabel,
    ...(cleanKeyName ? { keyName: cleanKeyName } : {}),
    maskedApiKey: typeof rec.maskedApiKey === 'string' ? rec.maskedApiKey : '••••••••',
    apiBaseUrl: typeof rec.apiBaseUrl === 'string' && rec.apiBaseUrl.trim() ? rec.apiBaseUrl.trim() : null,
    connectionStatus,
    updatedAt: typeof rec.updatedAt === 'string' && rec.updatedAt ? rec.updatedAt : new Date().toISOString(),
  };
}

export function subscribeActiveAiSelection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getActiveAiSelectionVersion(): number {
  return storeVersion;
}

export function getActiveAiSelection(userId?: string | null): ActiveAiSelection | null {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUid) return null;

  const fromMem = memorySelections.get(cleanUid);
  if (fromMem) {
    return sanitizeSelection(fromMem, cleanUid);
  }

  if (canUseLocalStorage()) {
    try {
      const raw = window.localStorage.getItem(getStorageKey(cleanUid));
      if (raw) {
        const parsed = sanitizeSelection(JSON.parse(raw), cleanUid);
        if (parsed) {
          memorySelections.set(cleanUid, parsed);
          return parsed;
        }
      }
    } catch {
      // Ignore malformed storage entry
    }
  }
  return null;
}

export function setActiveAiSelection(
  userId: string,
  input: {
    keyId: string;
    provider: AiProviderId;
    modelId?: string | null;
    label?: string;
    keyName?: string;
    maskedApiKey?: string;
    apiBaseUrl?: string | null;
    connectionStatus?: 'untested' | 'connected' | 'failed';
  }
): ActiveAiSelection {
  const cleanUid = userId.trim();
  if (!cleanUid) {
    throw new Error('User ID is required to set an active API selection.');
  }

  const normalized = sanitizeSelection(
    {
      ...input,
      userId: cleanUid,
      updatedAt: new Date().toISOString(),
    },
    cleanUid
  );
  if (!normalized) {
    throw new Error('Invalid API selection metadata.');
  }

  memorySelections.set(cleanUid, normalized);
  if (canUseLocalStorage()) {
    try {
      window.localStorage.setItem(getStorageKey(cleanUid), JSON.stringify(normalized));
    } catch {
      // Non-fatal in private browsing / quota limits
    }
  }
  notifyListeners();
  return normalized;
}

export function setActiveModelForCurrentSelection(
  userId: string,
  modelId: string
): ActiveAiSelection | null {
  const current = getActiveAiSelection(userId);
  if (!current) return null;
  const resolved = resolveProviderModel(
    current.provider,
    modelId,
    discoveredModelsByKeyId.get(current.keyId)
  );
  return setActiveAiSelection(userId, {
    ...current,
    modelId: resolved.modelId,
  });
}

export function setCachedVaultKeysForUser(
  userId: string,
  keys: readonly PublicApiKeyMetadata[]
): void {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUid) return;
  vaultKeysByUser.set(cleanUid, assignSequentialKeyNames(keys));
  notifyListeners();
}

export function getCachedVaultKeysForUser(
  userId?: string | null,
  provider?: AiProviderId
): PublicApiKeyMetadata[] {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUid) return [];
  const all = vaultKeysByUser.get(cleanUid) ?? [];
  return provider ? all.filter((k) => k.provider === provider) : [...all];
}

export function clearActiveAiSelection(userId?: string | null, persistRemoval = false): void {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUid) {
    memorySelections.clear();
    discoveredModelsByKeyId.clear();
    vaultKeysByUser.clear();
    notifyListeners();
    return;
  }

  memorySelections.delete(cleanUid);
  vaultKeysByUser.delete(cleanUid);
  if (persistRemoval && canUseLocalStorage()) {
    try {
      window.localStorage.removeItem(getStorageKey(cleanUid));
    } catch {
      // ignore
    }
  }
  notifyListeners();
}

export function reconcileActiveAiSelection(
  userId: string,
  keys: readonly PublicApiKeyMetadata[],
  preferredKeyId?: string | null
): ActiveAiSelection | null {
  const cleanUid = userId.trim();
  if (!cleanUid) return null;

  if (!Array.isArray(keys) || keys.length === 0) {
    clearActiveAiSelection(cleanUid, true);
    return null;
  }

  const numberedKeys = assignSequentialKeyNames(keys);
  vaultKeysByUser.set(cleanUid, numberedKeys);
  const current = getActiveAiSelection(cleanUid);
  const preferredMatch = preferredKeyId
    ? numberedKeys.find((k) => k.keyId === preferredKeyId)
    : undefined;
  const currentMatch = current ? numberedKeys.find((k) => k.keyId === current.keyId) : undefined;
  const connectedFallback = numberedKeys.find((k) => k.connectionStatus === 'connected');
  const chosen = preferredMatch ?? currentMatch ?? connectedFallback ?? numberedKeys[0];

  const preservedModelId =
    current && current.keyId === chosen.keyId && current.provider === chosen.provider
      ? current.modelId
      : getDefaultModelForProvider(chosen.provider).modelId;

  return setActiveAiSelection(cleanUid, {
    keyId: chosen.keyId,
    provider: chosen.provider,
    modelId: preservedModelId,
    label: chosen.label,
    keyName: chosen.keyName,
    maskedApiKey: chosen.maskedApiKey,
    apiBaseUrl: chosen.apiBaseUrl,
    connectionStatus: chosen.connectionStatus,
  });
}

export function setCachedDiscoveredModelsForKey(
  keyId: string,
  models: ModelDefinition[]
): void {
  const cleanKeyId = keyId.trim();
  if (!cleanKeyId) return;
  const normalizedModels = models.some((m) => m.provider === 'Gemini')
    ? [
        ...models.filter((m) => m.provider !== 'Gemini'),
        models.find((m) => m.provider === 'Gemini' && m.modelId === GEMINI_ONLY_MODEL_ID) ??
          getDefaultModelForProvider('Gemini'),
      ]
    : [...models];
  discoveredModelsByKeyId.set(cleanKeyId, normalizedModels);
  notifyListeners();
}

export function getCachedDiscoveredModelsForKey(keyId?: string | null): ModelDefinition[] {
  const cleanKeyId = typeof keyId === 'string' ? keyId.trim() : '';
  if (!cleanKeyId) return [];
  return discoveredModelsByKeyId.get(cleanKeyId) ?? [];
}

export function clearCachedDiscoveredModelsForKey(keyId?: string | null): void {
  const cleanKeyId = typeof keyId === 'string' ? keyId.trim() : '';
  if (!cleanKeyId) {
    discoveredModelsByKeyId.clear();
  } else {
    discoveredModelsByKeyId.delete(cleanKeyId);
  }
  notifyListeners();
}
