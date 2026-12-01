import { AiGatewayError, scrubSecretsFromText } from './aiErrors';
import { getCachedDiscoveredModelsForKey } from './aiModelDiscovery';
import { resolveProviderModel, type ModelDefinition } from './aiModels';
import { claudeAdapter } from './aiProviders/claudeAdapter';
import { customOpenAiAdapter } from './aiProviders/customOpenAiAdapter';
import { geminiAdapter, type GeminiClientFactory } from './aiProviders/geminiAdapter';
import { openaiAdapter } from './aiProviders/openaiAdapter';
import type {
  AiContentPart,
  AiGenerationResult,
  AiProviderAdapter,
} from './aiProviders/types';
import { decryptApiKey, VaultCryptoError } from './cryptoVault';
import {
  buildKeyEncryptionAad,
  getApiKeyAccessForUser,
  updateApiKeyConnectionStatusForUser,
  type ApiKeyProvider,
} from './keyVaultStore';
import type { DnsLookupFn } from './urlSecurity';

const ADAPTER_REGISTRY: Record<ApiKeyProvider, AiProviderAdapter> = {
  OpenAI: openaiAdapter,
  Gemini: geminiAdapter,
  Claude: claudeAdapter,
  Custom: customOpenAiAdapter,
};

export interface GatewayRuntimeOverrides {
  masterKeyOverride?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  geminiClientFactory?: GeminiClientFactory;
  adapters?: Partial<Record<ApiKeyProvider, AiProviderAdapter>>;
}

export interface GatewayExecutionRequest {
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
  onResponseStart?: () => void;
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  preserveVaultStatus?: boolean;
}

export interface GatewayExecutionResponse extends AiGenerationResult {
  keyId: string;
}

export function getProviderAdapter(
  provider: ApiKeyProvider,
  overrides?: Partial<Record<ApiKeyProvider, AiProviderAdapter>>
): AiProviderAdapter {
  const adapter = overrides?.[provider] ?? ADAPTER_REGISTRY[provider];
  if (!adapter) {
    throw new AiGatewayError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      message: `Unsupported provider: ${String(provider)}.`,
    });
  }
  return adapter;
}

/**
 * Centralized AI Gateway:
 * 1. Verifies authenticated user ownership of keyId (never falls back across users or globals).
 * 2. Validates requested model compatibility for the key's provider.
 * 3. Decrypts the stored API key exclusively in backend memory inside try/finally.
 * 4. Dispatches via the matching provider adapter and scrubs secrets from any errors.
 */
export async function executeGatewayGeneration(
  request: GatewayExecutionRequest,
  runtimeOverrides?: GatewayRuntimeOverrides
): Promise<GatewayExecutionResponse> {
  const cleanUserId = typeof request.userId === 'string' ? request.userId.trim() : '';
  if (!cleanUserId) {
    throw new AiGatewayError({
      code: 'UNAUTHORIZED',
      statusCode: 401,
      message: 'Authentication required to execute AI gateway requests.',
    });
  }

  const cleanKeyId = typeof request.keyId === 'string' ? request.keyId.trim() : '';
  if (!cleanKeyId) {
    throw new AiGatewayError({
      code: 'MISSING_API_KEY',
      statusCode: 400,
      message: 'An API keyId belonging to your account is required.',
    });
  }

  const hasPromptText = typeof request.userPrompt === 'string' && request.userPrompt.trim().length > 0;
  const hasContentParts = Array.isArray(request.contentsParts) && request.contentsParts.length > 0;
  if (!hasPromptText && !hasContentParts) {
    throw new AiGatewayError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      message: 'A prompt or multimodal content input is required.',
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
  if (request.provider && request.provider !== record.provider) {
    throw new AiGatewayError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      provider: record.provider,
      message: `Selected key "${record.label}" is configured for ${record.provider}, not ${request.provider}.`,
    });
  }

  const cachedDiscovered = getCachedDiscoveredModelsForKey(cleanUserId, cleanKeyId);
  const resolvedModel: ModelDefinition = resolveProviderModel(
    record.provider,
    request.modelId,
    cachedDiscovered
  );
  const adapter = getProviderAdapter(record.provider, runtimeOverrides?.adapters);

  let decryptedKey: string | null = null;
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
          masterKeyOverride: runtimeOverrides?.masterKeyOverride,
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

    const result = await adapter.generate(
      decryptedKey,
      {
        model: resolvedModel,
        systemInstruction: request.systemInstruction,
        userPrompt: request.userPrompt,
        contentsParts: request.contentsParts,
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        responseFormat: request.responseFormat,
        responseSchema: request.responseSchema,
        thinkingLevel: request.thinkingLevel,
        stream: request.stream,
        onChunk: request.onChunk,
        onResponseStart: request.onResponseStart,
        responseStartTimeoutMs: request.responseStartTimeoutMs,
        overallTimeoutMs: request.overallTimeoutMs,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
      },
      {
        apiBaseUrl: record.apiBaseUrl,
        fetchImpl: runtimeOverrides?.fetchImpl,
        dnsLookup: runtimeOverrides?.dnsLookup,
        geminiClientFactory: runtimeOverrides?.geminiClientFactory,
      } as Record<string, unknown>
    );

    try {
      updateApiKeyConnectionStatusForUser(cleanKeyId, cleanUserId, 'connected');
    } catch {
      // Non-fatal metadata update
    }

    return {
      ...result,
      keyId: cleanKeyId,
    };
  } catch (err) {
    if (
      !request.preserveVaultStatus &&
      err instanceof AiGatewayError &&
      (err.code === 'INVALID_API_KEY' || err.code === 'EXPIRED_OR_REVOKED_KEY')
    ) {
      try {
        updateApiKeyConnectionStatusForUser(cleanKeyId, cleanUserId, 'failed');
      } catch {
        // Non-fatal metadata update
      }
    }
    if (err instanceof AiGatewayError) {
      throw new AiGatewayError({
        code: err.code,
        statusCode: err.statusCode,
        httpStatus: err.httpStatus,
        provider: err.provider ?? record.provider,
        retryable: err.retryable,
        retryAfterMs: err.retryAfterMs,
        retryResetKnown: err.retryResetKnown,
        errorDetails: err.errorDetails,
        timedOutPhase: err.timedOutPhase,
        message: scrubSecretsFromText(err.message, [decryptedKey]),
      });
    }
    throw new AiGatewayError({
      code: 'PROVIDER_UNAVAILABLE',
      statusCode: 502,
      provider: record.provider,
      message: scrubSecretsFromText(
        err instanceof Error ? err.message : String(err),
        [decryptedKey]
      ),
    });
  } finally {
    // Drop plaintext API key reference immediately after adapter execution
    decryptedKey = null;
  }
}
