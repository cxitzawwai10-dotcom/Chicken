import { AiGatewayError, classifyHttpProviderError, scrubSecretsFromText } from './aiErrors';
import {
  GEMINI_ONLY_MODEL_ID,
  getDefaultModelForProvider,
  getProviderModelsCatalog,
  inferCapabilitiesForDiscoveredModel,
  isRetiredOrDeprecatedModelId,
  type ModelDefinition,
} from './aiModels';
import {
  defaultGeminiClientFactory,
  type GeminiClientFactory,
} from './aiProviders/geminiAdapter';
import { createTimeoutAbortControl } from './aiProviders/httpUtils';
import { createPinnedHttpsFetch } from './pinnedHttpsFetch';
import { decryptApiKey, VaultCryptoError } from './cryptoVault';
import {
  buildKeyEncryptionAad,
  getApiKeyAccessForUser,
  updateApiKeyConnectionStatusForUser,
  type ApiKeyProvider,
} from './keyVaultStore';
import { resolveSafeCustomProviderTarget, type DnsLookupFn } from './urlSecurity';

const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';
const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models';
const ANTHROPIC_VERSION = '2023-06-01';

const DISCOVERY_CACHE_TTL_MS = 5 * 60_000;

interface DiscoveryCacheEntry {
  provider: ApiKeyProvider;
  models: ModelDefinition[];
  expiresAt: number;
}

const discoveredModelsCache = new Map<string, DiscoveryCacheEntry>();

export function buildOpenAiModelsEndpoint(apiBaseUrl?: string | null): string {
  const normalized = apiBaseUrl?.trim().replace(/\/+$/, '');
  return normalized ? `${normalized}/models` : OPENAI_MODELS_URL;
}

export function clearDiscoveredModelsCache(): void {
  discoveredModelsCache.clear();
}

export function clearDiscoveredModelsCacheForKey(userId: string, keyId: string): void {
  discoveredModelsCache.delete(`${userId.trim()}:${keyId.trim()}`);
}

export function getCachedDiscoveredModelsForKey(
  userId: string,
  keyId: string
): ModelDefinition[] | undefined {
  const cacheKey = `${userId}:${keyId}`;
  const entry = discoveredModelsCache.get(cacheKey);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    discoveredModelsCache.delete(cacheKey);
    return undefined;
  }
  return entry.models;
}

export interface ModelDiscoveryResult {
  provider: ApiKeyProvider;
  keyId: string;
  source: 'live' | 'curated_fallback' | 'chat_verified_fallback';
  connectionStatus?: 'connected' | 'failed';
  models: ModelDefinition[];
  discoveredAt: string;
  fallbackReason?: string;
}

export interface ModelDiscoveryRuntimeOptions {
  masterKeyOverride?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  geminiClientFactory?: GeminiClientFactory;
  timeoutMs?: number;
  bypassCache?: boolean;
}

function isExcludedOpenAiModelId(id: string): boolean {
  const lower = id.toLowerCase();
  if (isRetiredOrDeprecatedModelId(lower)) return true;
  return (
    lower.includes('embedding') ||
    lower.includes('whisper') ||
    lower.includes('tts') ||
    lower.includes('dall-e') ||
    lower.includes('gpt-image') ||
    lower.includes('moderation') ||
    lower.includes('realtime') ||
    lower.includes('transcribe') ||
    lower.includes('audio') ||
    lower.includes('sora') ||
    lower.includes('search') ||
    lower.startsWith('babbage') ||
    lower.startsWith('davinci') ||
    lower.startsWith('ft:')
  );
}

function formatOpenAiDisplayName(modelId: string, curatedMap: Map<string, ModelDefinition>): string {
  const curated = curatedMap.get(modelId);
  if (curated) return curated.displayName;
  if (modelId.startsWith('gpt-')) {
    return `GPT-${modelId.slice(4)}`
      .split('-')
      .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
      .join(' ')
      .replace(/^GPT-\s*/, 'GPT-');
  }
  return modelId;
}

function isExcludedGeminiModelId(id: string): boolean {
  const lower = id.toLowerCase();
  if (isRetiredOrDeprecatedModelId(lower)) return true;
  return (
    lower.includes('embedding') ||
    lower.includes('imagen') ||
    lower.includes('veo') ||
    lower.includes('lyria') ||
    lower.includes('aqa') ||
    lower.includes('tts') ||
    lower.includes('transcribe') ||
    lower.includes('live') ||
    lower.includes('genie') ||
    lower.includes('decision') ||
    lower.includes('omni')
  );
}

function mergeWithCuratedDefaults(
  provider: Exclude<ApiKeyProvider, 'Custom'>,
  discovered: ModelDefinition[]
): ModelDefinition[] {
  if (provider === 'Gemini') {
    const hydrogen = discovered.find((m) => m.modelId === GEMINI_ONLY_MODEL_ID);
    return [hydrogen ?? getDefaultModelForProvider('Gemini')];
  }
  const curated = getProviderModelsCatalog()[provider];
  const byId = new Map<string, ModelDefinition>();

  for (const model of discovered) {
    byId.set(model.modelId, model);
  }
  // Ensure curated active models remain selectable if discovery omits aliases
  for (const curatedModel of curated) {
    if (!byId.has(curatedModel.modelId)) {
      byId.set(curatedModel.modelId, curatedModel);
    }
  }

  const defaultId = getDefaultModelForProvider(provider).modelId;
  const list = Array.from(byId.values()).map((m) => ({
    ...m,
    isDefault: m.modelId === defaultId,
  }));

  list.sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    const curatedIdxA = curated.findIndex((c) => c.modelId === a.modelId);
    const curatedIdxB = curated.findIndex((c) => c.modelId === b.modelId);
    if (curatedIdxA >= 0 && curatedIdxB >= 0) return curatedIdxA - curatedIdxB;
    if (curatedIdxA >= 0) return -1;
    if (curatedIdxB >= 0) return 1;
    return a.modelId.localeCompare(b.modelId);
  });

  return list;
}

export interface OpenAiDiscoveryOutcome {
  models: ModelDefinition[];
  source: 'live' | 'chat_verified_fallback';
  fallbackReason?: string;
}

export async function discoverOpenAiModels(
  apiKey: string,
  apiBaseUrl: string | null,
  runtimeOptions: ModelDiscoveryRuntimeOptions,
  signal: AbortSignal,
  requestedModelId?: string
): Promise<OpenAiDiscoveryOutcome> {
  const safeTarget = apiBaseUrl
    ? await resolveSafeCustomProviderTarget(apiBaseUrl, runtimeOptions.dnsLookup)
    : null;
  const baseUrl = safeTarget?.url.replace(/\/+$/, '') ?? 'https://api.openai.com/v1';
  const modelsUrl = buildOpenAiModelsEndpoint(safeTarget?.url);
  const fetchImpl = runtimeOptions.fetchImpl
    ?? (safeTarget ? createPinnedHttpsFetch(safeTarget.hostname, safeTarget.addresses) : fetch);

  const verifyChatEndpoint = async (): Promise<OpenAiDiscoveryOutcome | null> => {
    if (!safeTarget) return null;
    const modelId = requestedModelId?.trim() || getDefaultModelForProvider('OpenAI').modelId;
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        max_tokens: 1,
      }),
      signal,
      redirect: 'error',
    });
    if (!response.ok) return null;
    return {
      models: [{
        provider: 'OpenAI',
        modelId,
        displayName: modelId,
        isDefault: true,
        capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', modelId),
      }],
      source: 'chat_verified_fallback',
      fallbackReason: 'The configured /chat/completions endpoint was authenticated successfully; /models discovery is unsupported.',
    };
  };

  const res = await fetchImpl(modelsUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
    redirect: 'error',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (safeTarget && [404, 405, 501].includes(res.status)) {
      const verified = await verifyChatEndpoint();
      if (verified) return verified;
    }
    throw classifyHttpProviderError({
      provider: 'OpenAI',
      httpStatus: res.status,
      rawBodyText: body,
      secretsToScrub: [apiKey],
    });
  }

  const json = (await res.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
  const curated = getProviderModelsCatalog().OpenAI;
  const curatedMap = new Map(curated.map((m) => [m.modelId, m]));
  const discovered: ModelDefinition[] = [];

  for (const item of json.data ?? []) {
    const modelId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!modelId || isExcludedOpenAiModelId(modelId)) continue;
    const isLikelyChatModel = curatedMap.has(modelId) || modelId.startsWith('gpt-') || /^o\d/.test(modelId) || modelId.startsWith('chatgpt-');
    if (!isLikelyChatModel) continue;
    const curatedMatch = curatedMap.get(modelId);
    discovered.push({
      provider: 'OpenAI',
      modelId,
      displayName: formatOpenAiDisplayName(modelId, curatedMap),
      isDefault: curatedMatch?.isDefault,
      capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', modelId),
    });
  }

  if (discovered.length === 0) {
    const verified = await verifyChatEndpoint();
    if (verified) return verified;
    throw new AiGatewayError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: 'OpenAI',
      message: 'OpenAI model discovery returned no compatible chat models.',
    });
  }

  return { models: mergeWithCuratedDefaults('OpenAI', discovered), source: 'live' };
}

async function discoverAnthropicModels(
  apiKey: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<ModelDefinition[]> {
  const res = await fetchImpl(ANTHROPIC_MODELS_URL, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    signal,
    redirect: 'error',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw classifyHttpProviderError({
      provider: 'Claude',
      httpStatus: res.status,
      rawBodyText: body,
      secretsToScrub: [apiKey],
    });
  }

  const json = (await res.json()) as {
    data?: Array<{
      id?: string;
      display_name?: string;
      max_tokens?: number;
    }>;
  };

  const curated = getProviderModelsCatalog().Claude;
  const curatedMap = new Map(curated.map((m) => [m.modelId, m]));
  const discovered: ModelDefinition[] = [];

  for (const item of json.data ?? []) {
    const modelId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!modelId || isRetiredOrDeprecatedModelId(modelId)) continue;
    const curatedMatch = curatedMap.get(modelId);
    const displayName =
      typeof item.display_name === 'string' && item.display_name.trim()
        ? item.display_name.trim()
        : curatedMatch?.displayName ?? modelId;

    discovered.push({
      provider: 'Claude',
      modelId,
      displayName,
      isDefault: curatedMatch?.isDefault,
      capabilities: inferCapabilitiesForDiscoveredModel('Claude', modelId, {
        maxOutputTokensLimit: typeof item.max_tokens === 'number' ? item.max_tokens : null,
      }),
    });
  }

  if (discovered.length === 0) {
    throw new AiGatewayError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: 'Claude',
      message: 'Anthropic model discovery returned no active Claude models.',
    });
  }

  return mergeWithCuratedDefaults('Claude', discovered);
}

interface RawGeminiModelEntry {
  name?: string;
  baseModelId?: string;
  displayName?: string;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  supportedActions?: string[];
}

function mapGeminiModelEntries(entries: RawGeminiModelEntry[]): ModelDefinition[] {
  const defaultHydrogen = getDefaultModelForProvider('Gemini');
  let hasCompatibleGenerateContentModel = false;
  let hydrogenTokenLimit: number | null = null;

  for (const item of entries) {
    const rawName =
      typeof item.baseModelId === 'string' && item.baseModelId.trim()
        ? item.baseModelId.trim()
        : typeof item.name === 'string'
        ? item.name.trim()
        : '';
    const modelId = rawName.replace(/^models\//, '');
    if (!modelId || isExcludedGeminiModelId(modelId)) continue;

    const methods = item.supportedGenerationMethods ?? item.supportedActions;
    if (Array.isArray(methods) && methods.length > 0 && !methods.includes('generateContent')) {
      continue;
    }

    hasCompatibleGenerateContentModel = true;
    if (
      modelId === GEMINI_ONLY_MODEL_ID &&
      typeof item.outputTokenLimit === 'number' &&
      item.outputTokenLimit > 0
    ) {
      hydrogenTokenLimit = item.outputTokenLimit;
    }
  }

  if (!hasCompatibleGenerateContentModel) {
    return [];
  }

  return [
    {
      ...defaultHydrogen,
      isDefault: true,
      capabilities:
        hydrogenTokenLimit !== null
          ? inferCapabilitiesForDiscoveredModel('Gemini', GEMINI_ONLY_MODEL_ID, {
              maxOutputTokensLimit: hydrogenTokenLimit,
            })
          : defaultHydrogen.capabilities,
    },
  ];
}

async function discoverGeminiModels(
  apiKey: string,
  runtimeOptions: ModelDiscoveryRuntimeOptions,
  signal: AbortSignal
): Promise<ModelDefinition[]> {
  const factory = runtimeOptions.geminiClientFactory ?? defaultGeminiClientFactory;
  const client = factory(apiKey);

  if (
    typeof client.models.list === 'function' &&
    (runtimeOptions.geminiClientFactory !== undefined || !runtimeOptions.fetchImpl)
  ) {
    const rawList = await client.models.list({ config: { abortSignal: signal } });
    const entries: RawGeminiModelEntry[] = [];
    if (rawList && Symbol.asyncIterator in rawList) {
      for await (const item of rawList as AsyncIterable<RawGeminiModelEntry>) {
        entries.push(item);
        if (entries.length >= 200) break;
      }
    } else if (rawList && Array.isArray((rawList as { models?: unknown[] }).models)) {
      entries.push(...((rawList as { models: RawGeminiModelEntry[] }).models ?? []));
    }

    const discovered = mapGeminiModelEntries(entries);
    if (discovered.length > 0) {
      return mergeWithCuratedDefaults('Gemini', discovered);
    }
  }

  const fetchImpl = runtimeOptions.fetchImpl ?? fetch;
  const res = await fetchImpl(GEMINI_MODELS_URL, {
    method: 'GET',
    headers: {
      'x-goog-api-key': apiKey,
    },
    signal,
    redirect: 'error',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw classifyHttpProviderError({
      provider: 'Gemini',
      httpStatus: res.status,
      rawBodyText: body,
      secretsToScrub: [apiKey],
    });
  }

  const json = (await res.json()) as { models?: RawGeminiModelEntry[] };
  const discovered = mapGeminiModelEntries(json.models ?? []);
  if (discovered.length === 0) {
    throw new AiGatewayError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: 'Gemini',
      message: 'Gemini model discovery returned no compatible generateContent models.',
    });
  }

  return mergeWithCuratedDefaults('Gemini', discovered);
}

async function discoverCustomModels(
  apiKey: string,
  apiBaseUrl: string | null,
  runtimeOptions: ModelDiscoveryRuntimeOptions,
  signal: AbortSignal
): Promise<ModelDefinition[]> {
  if (!apiBaseUrl || !apiBaseUrl.trim()) {
    throw new AiGatewayError({
      code: 'INVALID_CUSTOM_URL',
      statusCode: 400,
      provider: 'Custom',
      message: 'Custom provider requires a valid HTTPS apiBaseUrl.',
    });
  }

  const safeTarget = await resolveSafeCustomProviderTarget(
    apiBaseUrl,
    runtimeOptions.dnsLookup
  );
  const normalized = safeTarget.url.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  const modelsUrl = `${normalized}/models`;
  const fetchImpl = runtimeOptions.fetchImpl
    ?? createPinnedHttpsFetch(safeTarget.hostname, safeTarget.addresses);

  const res = await fetchImpl(modelsUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    signal,
    redirect: 'error',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw classifyHttpProviderError({
      provider: 'Custom',
      httpStatus: res.status,
      rawBodyText: body,
      secretsToScrub: [apiKey],
    });
  }

  const json = (await res.json()) as {
    data?: Array<{ id?: string; display_name?: string; name?: string }>;
  };

  const baseDefault = getDefaultModelForProvider('Custom');
  const discovered: ModelDefinition[] = [];
  for (const item of json.data ?? []) {
    const modelId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!modelId) continue;
    const displayName =
      typeof item.display_name === 'string' && item.display_name.trim()
        ? item.display_name.trim()
        : typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : `Custom (${modelId})`;

    discovered.push({
      ...baseDefault,
      isDefault: discovered.length === 0,
      modelId,
      displayName,
    });
  }

  if (discovered.length === 0) {
    throw new AiGatewayError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: 'Custom',
      message: 'Custom provider /models endpoint returned no models.',
    });
  }

  return discovered;
}

/**
 * Discovers live models using the authenticated user's encrypted API key in backend memory.
 * Falls back safely to the curated catalog if the provider discovery endpoint is unavailable.
 */
export async function discoverModelsForUserKey(
  params: { userId: string; keyId: string; modelId?: string },
  runtimeOptions: ModelDiscoveryRuntimeOptions = {}
): Promise<ModelDiscoveryResult> {
  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (!cleanUserId) {
    throw new AiGatewayError({
      code: 'UNAUTHORIZED',
      statusCode: 401,
      message: 'Authentication required to discover provider models.',
    });
  }

  const cleanKeyId = typeof params.keyId === 'string' ? params.keyId.trim() : '';
  if (!cleanKeyId) {
    throw new AiGatewayError({
      code: 'MISSING_API_KEY',
      statusCode: 400,
      message: 'An API keyId belonging to your account is required.',
    });
  }

  const access = getApiKeyAccessForUser(cleanKeyId, cleanUserId);
  if (access.status === 'not_found') {
    throw new AiGatewayError({
      code: 'KEY_NOT_FOUND',
      statusCode: 404,
      message: 'Requested API key was not found in your vault.',
    });
  }
  if (access.status === 'forbidden') {
    throw new AiGatewayError({
      code: 'KEY_FORBIDDEN',
      statusCode: 403,
      message: 'Forbidden: You do not have permission to use this API key.',
    });
  }

  const record = access.record;
  const cacheKey = `${cleanUserId}:${cleanKeyId}`;

  if (!runtimeOptions.bypassCache) {
    const cached = getCachedDiscoveredModelsForKey(cleanUserId, cleanKeyId);
    if (cached) {
      return {
        provider: record.provider,
        keyId: cleanKeyId,
        source: 'live',
        connectionStatus: 'connected',
        models: cached,
        discoveredAt: new Date().toISOString(),
      };
    }
  }

  let decryptedKey: string | null = null;
  const timeoutCtrl = createTimeoutAbortControl(runtimeOptions.timeoutMs ?? 12_000);

  try {
    try {
      decryptedKey = decryptApiKey(
        {
          encryptedApiKey: record.encryptedApiKey,
          iv: record.iv,
          authTag: record.authTag,
        },
        {
          aad: buildKeyEncryptionAad(cleanUserId, cleanKeyId),
          masterKeyOverride: runtimeOptions.masterKeyOverride,
        }
      );
    } catch (err) {
      if (
        err instanceof VaultCryptoError &&
        (err.code === 'VAULT_MASTER_KEY_MISSING' || err.code === 'VAULT_MASTER_KEY_INVALID')
      ) {
        throw new AiGatewayError({
          code: 'VAULT_NOT_CONFIGURED',
          statusCode: 503,
          provider: record.provider,
          message: 'Server API Key Vault encryption is not configured.',
        });
      }
      throw new AiGatewayError({
        code: 'INVALID_API_KEY',
        statusCode: 500,
        provider: record.provider,
        message: 'Stored API key could not be decrypted. Please re-save the key.',
      });
    }

    const fetchImpl = runtimeOptions.fetchImpl ?? fetch;
    let models: ModelDefinition[];
    let discoverySource: ModelDiscoveryResult['source'] = 'live';
    let fallbackReason: string | undefined;

    if (record.provider === 'OpenAI') {
      const outcome = await discoverOpenAiModels(decryptedKey, record.apiBaseUrl, runtimeOptions, timeoutCtrl.signal, params.modelId);
      models = outcome.models;
      discoverySource = outcome.source;
      fallbackReason = outcome.fallbackReason;
    } else if (record.provider === 'Claude') {
      models = await discoverAnthropicModels(decryptedKey, fetchImpl, timeoutCtrl.signal);
    } else if (record.provider === 'Gemini') {
      models = await discoverGeminiModels(decryptedKey, runtimeOptions, timeoutCtrl.signal);
    } else {
      models = await discoverCustomModels(
        decryptedKey,
        record.apiBaseUrl,
        runtimeOptions,
        timeoutCtrl.signal
      );
    }

    if (discoverySource === 'live') {
      discoveredModelsCache.set(cacheKey, {
        provider: record.provider,
        models,
        expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
      });
    }

    try {
      updateApiKeyConnectionStatusForUser(cleanKeyId, cleanUserId, 'connected');
    } catch {
      // Non-fatal metadata update
    }

    return {
      provider: record.provider,
      keyId: cleanKeyId,
      source: discoverySource,
      connectionStatus: 'connected',
      models,
      discoveredAt: new Date().toISOString(),
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  } catch (err) {
    if (
      err instanceof AiGatewayError &&
      (err.code === 'VAULT_NOT_CONFIGURED' ||
        err.code === 'KEY_NOT_FOUND' ||
        err.code === 'KEY_FORBIDDEN' ||
        err.code === 'UNAUTHORIZED')
    ) {
      throw err;
    }

    try {
      updateApiKeyConnectionStatusForUser(cleanKeyId, cleanUserId, 'failed');
    } catch {
      // Non-fatal metadata update
    }

    const fallbackModels = getProviderModelsCatalog()[record.provider];
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeReason = scrubSecretsFromText(rawMsg, [decryptedKey]);

    return {
      provider: record.provider,
      keyId: cleanKeyId,
      source: 'curated_fallback',
      connectionStatus: 'failed',
      models: fallbackModels,
      discoveredAt: new Date().toISOString(),
      fallbackReason: safeReason,
    };
  } finally {
    timeoutCtrl.cleanup();
    decryptedKey = null;
  }
}
