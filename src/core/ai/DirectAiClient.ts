import { Capacitor } from '@capacitor/core';
import { resolveLoggedKeyName } from '../apiKeyNaming';
import { isSupportedApiManagerProvider } from '../apiManager';
import {
  recordProductionApiProcessResult,
  upsertProductionStreamingResult,
} from '../productionResultsStore';
import { sanitizeStreamPreview } from '../productionWebLogger';
import { getActiveAiSelection, getServerGatewayEnabled } from './activeSelectionStore';
import { getActiveBrowserLocalSessionOwnerUid, getActiveLocalSession } from '../localSession';
import {
  AiClientError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
  createAbortedRequestError,
  createMissingApiKeyError,
  scrubSecretsFromText,
} from './errors';
import { resolveProviderModel } from './models';
import { isNativeAiHttpAvailable, type NativeAiHttpPlugin } from './NativeAiHttpPlugin';
import { claudeClientAdapter } from './providers/claudeAdapter';
import { customOpenAiClientAdapter } from './providers/customOpenAiAdapter';
import { geminiClientAdapter } from './providers/geminiAdapter';
import { DEFAULT_HARD_DEADLINE_MS, createTwoPhaseTimeoutControl, readSseStream } from './providers/httpUtils';
import { openaiClientAdapter } from './providers/openaiAdapter';
import type {
  AiClientErrorCode,
  AiContentPart,
  AiGenerationResult,
  AiProviderId,
  ClientGenerationExecutionContext,
  ClientProviderExecutionRequest,
  DirectAiProviderAdapter,
  DirectAiTransportMode,
  DirectAiTransportRuntime,
  ModelDefinition,
  WorkflowErrorDetails,
} from './types';

export interface DirectAiGenerateRequest {
  userPrompt: string;
  systemInstruction?: string;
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
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: Parameters<typeof upsertProductionStreamingResult>[0]['pageScope'];
  operationLabel?: string;
  /** Optional hard cap measured from transport dispatch. */
  hardDeadlineMs?: number;
}

export interface DirectAiClientRuntimeOptions {
  transportMode?: DirectAiTransportMode;
  nativePlugin?: NativeAiHttpPlugin;
  nativeAvailable?: () => boolean;
  isNativePlatform?: () => boolean;
  fetchImpl?: typeof fetch;
  webGatewayUrl?: string;
  getAuthHeaders?: () => Promise<Record<string, string>> | Record<string, string>;
  ephemeralApiKey?: string;
  apiBaseUrl?: string | null;
  requestIdFactory?: () => string;
}

const KNOWN_ERROR_CODES = new Set<AiClientErrorCode>([
  'UNAUTHORIZED',
  'KEY_FORBIDDEN',
  'KEY_NOT_FOUND',
  'MISSING_API_KEY',
  'INVALID_API_KEY',
  'EXPIRED_OR_REVOKED_KEY',
  'UNSUPPORTED_MODEL',
  'INVALID_CUSTOM_URL',
  'PROVIDER_RATE_LIMITED',
  'INSUFFICIENT_CREDITS',
  'PROVIDER_UNAVAILABLE',
  'REQUEST_TIMEOUT',
  'REQUEST_ABORTED',
  'NETWORK_ERROR',
  'INVALID_REQUEST',
  'INVALID_PROVIDER_RESPONSE',
  'VAULT_NOT_CONFIGURED',
]);

function defaultRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `req_${globalThis.crypto.randomUUID()}`;
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function cleanJsonModelResponseText(rawText: string): string {
  return String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

export function buildJsonResponseDiagnostic(rawText: string, extraSecrets: Array<string | undefined | null> = []): string {
  const safe = scrubSecretsFromText(String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim(), extraSecrets);
  if (!safe) return '[empty response]';
  const first = safe.slice(0, 500);
  const last = safe.length > 500 ? safe.slice(-500) : '';
  return safe.length > 500 ? 'first 500 chars: ' + first + '\nlast 500 chars: ' + last : 'first 500 chars: ' + first;
}

export interface StructuredJsonResponseMetadata {
  responseType: 'ARRAY' | 'OBJECT' | 'STRING' | 'NUMBER' | 'BOOLEAN' | 'NULL' | 'INVALID';
  responseKeys: string[];
  expectedType: string | null;
  arrayLength: number | null;
  parserStatus: 'parsed' | 'rejected';
  parserRejectionReason: string | null;
  sanitizedSnippet: string;
}

export function buildStructuredJsonResponseMetadata(
  rawText: string,
  expectedType: string | null,
  parserStatus: 'parsed' | 'rejected',
  parserRejectionReason: string | null = null,
  extraSecrets: Array<string | undefined | null> = []
): StructuredJsonResponseMetadata {
  let parsed: unknown;
  let responseType: StructuredJsonResponseMetadata['responseType'] = 'INVALID';
  let responseKeys: string[] = [];
  let arrayLength: number | null = null;
  try {
    parsed = JSON.parse(cleanJsonModelResponseText(rawText));
    if (Array.isArray(parsed)) {
      responseType = 'ARRAY';
      arrayLength = parsed.length;
      const firstItem = parsed[0];
      if (firstItem && typeof firstItem === 'object' && !Array.isArray(firstItem)) {
        responseKeys = Object.keys(firstItem as Record<string, unknown>).slice(0, 40);
      }
    } else if (parsed === null) responseType = 'NULL';
    else if (typeof parsed === 'object') {
      responseType = 'OBJECT';
      responseKeys = Object.keys(parsed as Record<string, unknown>).slice(0, 40);
    } else if (typeof parsed === 'string') responseType = 'STRING';
    else if (typeof parsed === 'number') responseType = 'NUMBER';
    else if (typeof parsed === 'boolean') responseType = 'BOOLEAN';
  } catch {
    // Keep INVALID; parserRejectionReason carries the failure classification.
  }
  return {
    responseType,
    responseKeys,
    expectedType: expectedType?.toUpperCase() ?? null,
    arrayLength,
    parserStatus,
    parserRejectionReason,
    sanitizedSnippet: buildJsonResponseDiagnostic(rawText, extraSecrets).slice(0, 500),
  };
}

export function parseStructuredJsonText<T>(
  rawText: string,
  provider: AiProviderId,
  extraSecrets: Array<string | undefined | null> = [],
  finishReason: string | null = null,
  expectedType: string | null = null
): T {
  const cleaned = cleanJsonModelResponseText(rawText);
  const diagnostic = buildJsonResponseDiagnostic(rawText, extraSecrets);
  const finishReasonLabel = finishReason ? ` (finish_reason=${finishReason})` : '';
  const expectedRootType = expectedType?.toUpperCase() ?? null;
  const metadata = (status: 'parsed' | 'rejected', reason: string | null = null) =>
    JSON.stringify(buildStructuredJsonResponseMetadata(rawText, expectedRootType, status, reason, extraSecrets));
  if (finishReason && ['length', 'max_tokens'].includes(finishReason.toLowerCase())) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider,
      message: provider + ' returned truncated JSON' + finishReasonLabel + '. Refusing incomplete structured output. Diagnostic: ' + metadata('rejected', 'finish_reason indicates output truncation') + '. Sanitized raw response: ' + diagnostic,
    });
  }
  if (!cleaned) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider,
      message: provider + ' returned an empty JSON response' + finishReasonLabel + '. Diagnostic: ' + metadata('rejected', 'empty response text') + '. Sanitized raw response: ' + diagnostic,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned) as unknown;
  } catch (err) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider,
      message: provider + ' returned malformed JSON' + finishReasonLabel + ': ' + (err instanceof Error ? err.message : String(err)) + '. Diagnostic: ' + metadata('rejected', 'malformed JSON') + '. Sanitized raw response: ' + diagnostic,
    });
  }
  const actualType = Array.isArray(parsed) ? 'ARRAY' : parsed === null ? 'NULL' : typeof parsed === 'object' ? 'OBJECT' : typeof parsed === 'string' ? 'STRING' : typeof parsed === 'number' ? 'NUMBER' : 'BOOLEAN';
  if (expectedRootType && ['ARRAY', 'OBJECT'].includes(expectedRootType) && actualType !== expectedRootType) {
    const reason = `root type mismatch: expected ${expectedRootType}, received ${actualType}`;
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider,
      message: provider + ' returned structured JSON with the wrong root type. Diagnostic: ' + metadata('rejected', reason),
    });
  }
  return parsed as T;
}

export class DirectAiClient {
  private readonly adapters: Record<AiProviderId, DirectAiProviderAdapter>;
  private readonly defaults: DirectAiClientRuntimeOptions;

  constructor(
    options: DirectAiClientRuntimeOptions = {},
    adapters?: Partial<Record<AiProviderId, DirectAiProviderAdapter>>
  ) {
    this.defaults = options;
    this.adapters = {
      OpenAI: adapters?.OpenAI ?? openaiClientAdapter,
      Gemini: adapters?.Gemini ?? geminiClientAdapter,
      Claude: adapters?.Claude ?? claudeClientAdapter,
      Custom: adapters?.Custom ?? customOpenAiClientAdapter,
    };
  }

  getAdapter(provider: AiProviderId): DirectAiProviderAdapter {
    return this.adapters[provider];
  }

  resolveTransportMode(override?: DirectAiClientRuntimeOptions): Exclude<DirectAiTransportMode, 'auto'> {
    const requested = override?.transportMode ?? this.defaults.transportMode ?? 'auto';
    let onNativePlatform = false;
    try {
      const platformCheck =
        override?.isNativePlatform ??
        this.defaults.isNativePlatform ??
        (() => Capacitor.isNativePlatform());
      onNativePlatform = Boolean(platformCheck());
    } catch {
      onNativePlatform = false;
    }

    if (getActiveBrowserLocalSessionOwnerUid()) {
      throw new AiClientError({
        code: 'PROVIDER_UNAVAILABLE',
        statusCode: 503,
        message:
          'Browser Preview Local Mode requires Android NativeAiHttp. Server Gateway and browser direct-fetch transports are unavailable.',
      });
    }

    if (getActiveLocalSession()) {
      // A LocalSession has no remote server credential. Preserve the stored Gateway
      // preference for later account sessions, but force every Local Mode AI request
      // through the native Android transport.
      if (requested === 'web_gateway' || requested === 'direct_fetch') {
        throw new AiClientError({
          code: 'PROVIDER_UNAVAILABLE',
          statusCode: 503,
          message:
            'Local Mode requires Native Direct. Server Gateway and browser direct-fetch transports are unavailable without a verified remote session.',
        });
      }
      const nativeCheck = override?.nativeAvailable ?? this.defaults.nativeAvailable ?? isNativeAiHttpAvailable;
      if (!nativeCheck()) {
        throw new AiClientError({
          code: 'PROVIDER_UNAVAILABLE',
          statusCode: 503,
          message:
            'Native Android HTTPS transport (NativeAiHttp) is unavailable. Local Mode refuses Gateway or browser fallback.',
        });
      }
      return 'native';
    }

    const nativeCheck = override?.nativeAvailable ?? this.defaults.nativeAvailable ?? isNativeAiHttpAvailable;

    // Android provider secrets must never be sent through JavaScript fetch.
    // Account sessions may use the explicitly enabled Server Gateway; Local Mode above never may.
    if (onNativePlatform) {
      if (requested === 'direct_fetch' || requested === 'web_gateway') {
        throw new AiClientError({
          code: 'PROVIDER_UNAVAILABLE',
          statusCode: 503,
          message:
            'Android requires NativeAiHttp for direct provider requests; JavaScript fetch and explicit web gateway overrides are blocked.',
        });
      }
      if (requested === 'auto' && getServerGatewayEnabled()) {
        return 'web_gateway';
      }
      if (!nativeCheck()) {
        throw new AiClientError({
          code: 'PROVIDER_UNAVAILABLE',
          statusCode: 503,
          message:
            'Native Android HTTPS transport (NativeAiHttp) is unavailable. Refusing JavaScript fetch fallback on Android.',
        });
      }
      return 'native';
    }

    if (requested !== 'auto') {
      return requested;
    }
    if (getServerGatewayEnabled()) {
      return 'web_gateway';
    }
    if (nativeCheck()) {
      return 'native';
    }
    const hasEphemeralKey = Boolean((override?.ephemeralApiKey ?? this.defaults.ephemeralApiKey)?.trim());
    if (hasEphemeralKey) {
      return 'direct_fetch';
    }
    return 'web_gateway';
  }

  private resolveExecutionContext(
    context: ClientGenerationExecutionContext,
    signal?: AbortSignal
  ): {
    keyId: string;
    keyName: string;
    provider: AiProviderId;
    model: ModelDefinition;
    requestId: string;
    effectiveSignal?: AbortSignal;
    apiBaseUrl: string | null;
  } {
    const keyId = typeof context?.keyId === 'string' ? context.keyId.trim() : '';
    const providerRaw = context?.provider;
    const effectiveSignal = signal ?? context?.signal;

    if (!keyId) {
      throw createMissingApiKeyError(isSupportedApiManagerProvider(providerRaw) ? providerRaw : undefined);
    }

    if (!isSupportedApiManagerProvider(providerRaw)) {
      throw new AiClientError({
        code: 'INVALID_REQUEST',
        statusCode: 400,
        message: 'A valid providerId (OpenAI, Gemini, Claude, or Custom) is required for AI generation.',
      });
    }

    if (effectiveSignal?.aborted) {
      throw createAbortedRequestError(providerRaw);
    }

    const model = resolveProviderModel(providerRaw, context.modelId, context.discoveredModels);
    const requestId =
      context.requestId?.trim() ||
      (this.defaults.requestIdFactory ? this.defaults.requestIdFactory() : defaultRequestId());

    let resolvedKeyName = 'Unknown';
    if (context.keyName !== undefined) {
      resolvedKeyName = resolveLoggedKeyName(context.keyName);
    } else if (context.ownerUid?.trim()) {
      const activeSel = getActiveAiSelection(context.ownerUid);
      if (activeSel && activeSel.keyId === keyId) {
        resolvedKeyName = resolveLoggedKeyName(activeSel.keyName);
      }
    }

    return {
      keyId,
      keyName: resolvedKeyName,
      provider: providerRaw,
      model,
      requestId,
      effectiveSignal,
      apiBaseUrl: context.apiBaseUrl ?? this.defaults.apiBaseUrl ?? null,
    };
  }

  async generate(
    request: DirectAiGenerateRequest,
    context: ClientGenerationExecutionContext,
    runtimeOverrides?: DirectAiClientRuntimeOptions
  ): Promise<AiGenerationResult> {
    const resolved = this.resolveExecutionContext(context, request.signal);
    const mergedRuntime: DirectAiClientRuntimeOptions = {
      ...this.defaults,
      ...runtimeOverrides,
    };
    const effectiveTransport = this.resolveTransportMode(mergedRuntime);
    const startedAt = Date.now();
    const operationLabel =
      request.operationLabel?.trim() || `${resolved.provider} · ${resolved.model.modelId}`;
    const shouldTrackStream = Boolean(request.stream || request.onChunk);
    const streamId = `PROD_STREAM_${resolved.requestId}`;
    let streamChunkCount = 0;
    let streamAccumulated = '';

    if (resolved.effectiveSignal?.aborted) {
      throw createAbortedRequestError(resolved.provider);
    }

    recordProductionApiProcessResult({
      id: `PROD_API_${resolved.requestId}`,
      ...(request.processScope ? { processScope: request.processScope } : {}),
      ...(request.pageScope ? { pageScope: request.pageScope } : {}),
      keyId: resolved.keyId,
      keyName: resolved.keyName,
      provider: resolved.provider,
      modelId: resolved.model.modelId,
      operation: operationLabel,
      stage: effectiveTransport.toUpperCase(),
      status: 'RUNNING',
      durationMs: 0,
      summary: `Running ${operationLabel} via ${resolved.provider} (${resolved.keyName})...`,
    });

    if (shouldTrackStream) {
      upsertProductionStreamingResult({
        id: streamId,
        ...(request.processScope ? { processScope: request.processScope } : {}),
        ...(request.pageScope ? { pageScope: request.pageScope } : {}),
        operation: operationLabel,
        chunksReceived: 0,
        totalChunks: 1,
        progressPercent: 5,
        status: 'STREAMING',
        previewSnippet: 'Connecting to live AI stream...',
      });
    }

    const wrappedOnChunk = (textDelta: string) => {
      if (shouldTrackStream && textDelta) {
        streamChunkCount += 1;
        streamAccumulated += textDelta;
        upsertProductionStreamingResult({
          id: streamId,
          ...(request.processScope ? { processScope: request.processScope } : {}),
          ...(request.pageScope ? { pageScope: request.pageScope } : {}),
          operation: operationLabel,
          chunksReceived: streamChunkCount,
          totalChunks: Math.max(streamChunkCount + 1, 1),
          progressPercent: Math.min(95, 10 + streamChunkCount * 5),
          status: 'STREAMING',
          previewSnippet: sanitizeStreamPreview(streamAccumulated, 190) || streamAccumulated.slice(-180),
        });
      }
      request.onChunk?.(textDelta);
    };

    const instrumentedRequest: DirectAiGenerateRequest = {
      ...request,
      ...(shouldTrackStream ? { onChunk: wrappedOnChunk } : {}),
    };

    const recordSuccess = (result: AiGenerationResult) => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const tokenSummary =
        result.usage?.totalTokens != null
          ? ` · ${result.usage.totalTokens} tokens`
          : '';
      if (shouldTrackStream) {
        upsertProductionStreamingResult({
          id: streamId,
          ...(request.processScope ? { processScope: request.processScope } : {}),
          ...(request.pageScope ? { pageScope: request.pageScope } : {}),
          operation: operationLabel,
          chunksReceived: Math.max(1, streamChunkCount),
          totalChunks: Math.max(1, streamChunkCount),
          progressPercent: 100,
          status: 'COMPLETED',
          previewSnippet:
            sanitizeStreamPreview(streamAccumulated || result.text || '', 190) ||
            (streamAccumulated || result.text || '').slice(0, 180),
        });
      }
      recordProductionApiProcessResult({
        id: `PROD_API_${resolved.requestId}`,
        ...(request.processScope ? { processScope: request.processScope } : {}),
        ...(request.pageScope ? { pageScope: request.pageScope } : {}),
        keyId: resolved.keyId,
        keyName: resolved.keyName,
        provider: resolved.provider,
        modelId: resolved.model.modelId,
        tokens: result.usage?.totalTokens ?? null,
        operation: operationLabel,
        stage: effectiveTransport.toUpperCase(),
        status: 'PASS',
        durationMs,
        summary: `Completed ${request.responseFormat === 'json' ? 'structured JSON' : 'text'} generation (${result.text.length} chars${tokenSummary}).`,
      });
    };

    const recordFailure = (err: unknown) => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const isAborted =
        Boolean(resolved.effectiveSignal?.aborted) ||
        (err instanceof AiClientError && err.code === 'REQUEST_ABORTED');
      const safeMsg = scrubSecretsFromText(
        err instanceof Error ? err.message : String(err)
      );
      if (shouldTrackStream) {
        upsertProductionStreamingResult({
          id: streamId,
          ...(request.processScope ? { processScope: request.processScope } : {}),
          ...(request.pageScope ? { pageScope: request.pageScope } : {}),
          operation: operationLabel,
          chunksReceived: streamChunkCount,
          totalChunks: Math.max(1, streamChunkCount),
          progressPercent: isAborted ? Math.min(99, streamChunkCount * 5) : 0,
          status: isAborted ? 'CANCELLED' : 'FAILED',
          previewSnippet: streamAccumulated.slice(0, 160) || safeMsg.slice(0, 160),
          errorMessage: safeMsg.slice(0, 180),
        });
      }
      recordProductionApiProcessResult({
        id: `PROD_API_${resolved.requestId}`,
        ...(request.processScope ? { processScope: request.processScope } : {}),
        ...(request.pageScope ? { pageScope: request.pageScope } : {}),
        keyId: resolved.keyId,
        keyName: resolved.keyName,
        provider: resolved.provider,
        modelId: resolved.model.modelId,
        operation: operationLabel,
        stage: effectiveTransport.toUpperCase(),
        status: isAborted ? 'CANCELLED' : 'FAIL',
        durationMs,
        summary: safeMsg.slice(0, 220),
      });
    };

    try {
      if (effectiveTransport === 'web_gateway') {
        const result = await this.executeViaWebGateway({
          request: instrumentedRequest,
          resolved,
          runtime: mergedRuntime,
        });
        recordSuccess(result);
        return result;
      }

      const adapter = this.getAdapter(resolved.provider);
      const providerRequest: ClientProviderExecutionRequest = {
        requestId: resolved.requestId,
        keyId: resolved.keyId,
        ...(context.ownerUid?.trim() ? { ownerUid: context.ownerUid.trim() } : {}),
        model: resolved.model,
        systemInstruction: instrumentedRequest.systemInstruction,
        userPrompt: instrumentedRequest.userPrompt,
        contentsParts: instrumentedRequest.contentsParts,
        temperature: instrumentedRequest.temperature,
        maxTokens: instrumentedRequest.maxTokens,
        responseFormat: instrumentedRequest.responseFormat,
        responseSchema: instrumentedRequest.responseSchema,
        thinkingLevel: instrumentedRequest.thinkingLevel,
        stream: instrumentedRequest.stream,
        onChunk: instrumentedRequest.onChunk,
        onResponseStart: instrumentedRequest.onResponseStart,
        responseStartTimeoutMs: instrumentedRequest.responseStartTimeoutMs,
        overallTimeoutMs: instrumentedRequest.overallTimeoutMs,
        timeoutMs: instrumentedRequest.timeoutMs ?? instrumentedRequest.hardDeadlineMs ?? DEFAULT_HARD_DEADLINE_MS,
        signal: resolved.effectiveSignal,
        preserveVaultStatus: instrumentedRequest.preserveVaultStatus ?? context.preserveVaultStatus,
      };

      if (effectiveTransport === 'native') {
        // Android native transport passes keyId ONLY; never expose stored API secrets to JS.
        const nativeRuntime: DirectAiTransportRuntime & { nativePlugin?: NativeAiHttpPlugin } = {
          mode: 'native',
          apiBaseUrl: resolved.apiBaseUrl,
          nativePlugin: mergedRuntime.nativePlugin,
          fetchImpl: mergedRuntime.fetchImpl,
        };
        const result = await adapter.generate(providerRequest, nativeRuntime);
        if (resolved.effectiveSignal?.aborted) {
          throw createAbortedRequestError(resolved.provider);
        }
        const finalRes: AiGenerationResult = {
          ...result,
          keyId: resolved.keyId,
          keyName: resolved.keyName,
          requestId: resolved.requestId,
        };
        recordSuccess(finalRes);
        return finalRes;
      }

      const ephemeralApiKey = mergedRuntime.ephemeralApiKey?.trim() || '';
      if (!ephemeralApiKey) {
        throw createMissingApiKeyError(resolved.provider);
      }

      const directRuntime: DirectAiTransportRuntime = {
        mode: 'direct_fetch',
        apiBaseUrl: resolved.apiBaseUrl,
        ephemeralApiKey,
        fetchImpl: mergedRuntime.fetchImpl,
      };
      const result = await adapter.generate(providerRequest, directRuntime);
      if (resolved.effectiveSignal?.aborted) {
        throw createAbortedRequestError(resolved.provider);
      }
      const finalRes: AiGenerationResult = {
        ...result,
        keyId: resolved.keyId,
        keyName: resolved.keyName,
        requestId: resolved.requestId,
      };
      recordSuccess(finalRes);
      return finalRes;
    } catch (err) {
      recordFailure(err);
      throw err;
    }
  }

  async generateStructuredJson<T>(
    request: Omit<DirectAiGenerateRequest, 'responseFormat'> & {
      maxJsonRetries?: number;
      retryTransientErrors?: boolean;
    },
    context: ClientGenerationExecutionContext,
    runtimeOverrides?: DirectAiClientRuntimeOptions
  ): Promise<T> {
    const resolved = this.resolveExecutionContext(context, request.signal);
    const customJsonRepair = resolved.provider === 'Custom';
    const maxRetries = customJsonRepair && request.maxJsonRetries == null
      ? 1
      : Math.max(0, Math.min(2, request.maxJsonRetries ?? 1));
    const retryTransient = request.retryTransientErrors ?? true;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (resolved.effectiveSignal?.aborted) {
        throw createAbortedRequestError(resolved.provider);
      }

      const correctionSuffix =
        attempt > 0
          ? `\n\n[STRICT JSON REPAIR: Your previous response was not valid JSON. Return ONLY one concise, minified JSON ${String(request.responseSchema?.type ?? '').toUpperCase() === 'ARRAY' ? 'array' : 'object'} matching the requested schema. Do not include Markdown, code fences, explanations, reasoning, or Burmese/English prose outside JSON. Keep every string field concise and complete.]`
          : '';
      const schemaGuard = customJsonRepair && request.responseSchema
        ? '\n\nRequired JSON schema (follow keys, types, and required fields exactly): ' + JSON.stringify(request.responseSchema)
        : '';
      const expectedJsonType = String(request.responseSchema?.type ?? '').toUpperCase();
      const jsonRootLabel = expectedJsonType === 'ARRAY' ? 'array' : 'object';
      const jsonOnlyGuard = customJsonRepair
        ? 'You are a JSON-only response engine. Output ONLY one syntactically valid, minified JSON ' + jsonRootLabel + ' matching the supplied schema. No Markdown, code fences, comments, explanations, reasoning, preamble, or trailing text in Burmese or English. Keep all string values concise (one short sentence or phrase where possible), preserve every required key, and finish the complete JSON ' + jsonRootLabel + '. Never exceed the requested output budget.' + schemaGuard
        : '';
      const attemptSystemInstruction = [request.systemInstruction?.trim(), jsonOnlyGuard].filter(Boolean).join('\n\n');

      const attemptPrompt = request.userPrompt.trim()
        ? `${request.userPrompt}${correctionSuffix}`
        : correctionSuffix.trim();

      const attemptParts =
        request.contentsParts && request.contentsParts.length > 0
          ? correctionSuffix
            ? [...request.contentsParts, { text: correctionSuffix.trim() }]
            : request.contentsParts
          : undefined;

      try {
        const result = await this.generate(
          {
            ...request,
            systemInstruction: attemptSystemInstruction || undefined,
            userPrompt: attemptPrompt,
            contentsParts: attemptParts,
            responseFormat: 'json',
          },
          context,
          runtimeOverrides
        );

        if (resolved.effectiveSignal?.aborted) {
          throw createAbortedRequestError(resolved.provider);
        }

        return parseStructuredJsonText<T>(
          result.text,
          resolved.provider,
          [runtimeOverrides?.ephemeralApiKey ?? this.defaults.ephemeralApiKey],
          result.finishReason,
          typeof request.responseSchema?.type === 'string' ? request.responseSchema.type : null
        );
      } catch (err) {
        lastError = err;
        if (err instanceof AiClientError) {
          if (err.code === 'REQUEST_ABORTED') {
            throw err;
          }
          if (customJsonRepair && attempt < maxRetries && err.code === 'INVALID_PROVIDER_RESPONSE' && /malformed JSON|empty JSON response/i.test(err.message)) {
            continue;
          }
          const retryMetadata = err as AiClientError & {
            requestDispatched?: unknown;
            safeToRetryBeforeSend?: unknown;
          };
          const definitelyNotSent =
            retryMetadata.requestDispatched === false ||
            (retryMetadata.requestDispatched !== true && retryMetadata.safeToRetryBeforeSend === true);
          if (attempt < maxRetries && retryTransient && err.retryable && definitelyNotSent) {
            continue;
          }
        }
        throw err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: resolved.provider,
          message: 'Structured JSON generation failed.',
        });
  }

  private async executeViaWebGateway(params: {
    request: DirectAiGenerateRequest;
    resolved: ReturnType<DirectAiClient['resolveExecutionContext']>;
    runtime: DirectAiClientRuntimeOptions;
  }): Promise<AiGenerationResult> {
    const { request, resolved, runtime } = params;
    // Use the configured web API client for gateway requests; native Local Mode uses Native Direct.
    const fetchImpl =
      runtime.fetchImpl ?? (await import('../../lib/apiClient')).apiFetch;
    const endpoint = runtime.webGatewayUrl || '/api/ai/generate';
    const authHeaders = runtime.getAuthHeaders ? await runtime.getAuthHeaders() : {};
    const startedAt = Date.now();

    if (resolved.effectiveSignal?.aborted) {
      throw createAbortedRequestError(resolved.provider);
    }

    const payload = {
      keyId: resolved.keyId,
      provider: resolved.provider,
      providerId: resolved.provider,
      modelId: resolved.model.modelId,
      systemInstruction: request.systemInstruction,
      prompt: request.userPrompt,
      contentsParts: request.contentsParts,
      responseSchema: request.responseSchema,
      thinkingLevel: request.thinkingLevel,
      temperature: request.temperature,
      maxTokens: request.maxTokens,
      responseFormat: request.responseFormat ?? 'text',
      stream: Boolean(request.stream),
      responseStartTimeoutMs: request.responseStartTimeoutMs,
      overallTimeoutMs: request.overallTimeoutMs,
      timeoutMs: request.timeoutMs,
      preserveVaultStatus: Boolean(request.preserveVaultStatus),
      requestId: resolved.requestId,
    };

    const timeoutCtrl = createTwoPhaseTimeoutControl({
      responseStartTimeoutMs: request.responseStartTimeoutMs,
      overallTimeoutMs: request.overallTimeoutMs,
      legacyTimeoutMs: request.timeoutMs,
      hardDeadlineMs: request.hardDeadlineMs ?? DEFAULT_HARD_DEADLINE_MS,
      externalSignal: resolved.effectiveSignal,
      onResponseStart: request.onResponseStart,
    });

    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ai-key-id': resolved.keyId,
          'x-ai-provider-id': resolved.provider,
          'x-ai-model-id': resolved.model.modelId,
          ...authHeaders,
        },
        body: JSON.stringify(payload),
        signal: timeoutCtrl.signal,
      });
      timeoutCtrl.markResponseStarted();

      if (!response.ok) {
        const rawText = await response.text().catch(() => '');
        throw mapGatewayErrorResponse(
          response.status,
          rawText,
          resolved.provider,
          response.headers,
          response.headers?.get?.('retry-after') ?? null
        );
      }

      if (resolved.effectiveSignal?.aborted) {
        throw createAbortedRequestError(resolved.provider);
      }

      const contentType = response.headers.get('content-type') || '';
      if (request.stream && contentType.includes('text/event-stream') && response.body) {
        let streamedText = '';
        let finalResult: AiGenerationResult | null = null;
        let streamError: AiClientError | null = null;

        await readSseStream(response.body, (dataPayload) => {
          if (timeoutCtrl.signal.aborted) return;
          let eventObj: {
            type?: string;
            text?: string;
            result?: AiGenerationResult;
            code?: string;
            statusCode?: number;
            httpStatus?: number;
            retryable?: boolean;
            retryAfterMs?: number;
            retryResetKnown?: boolean;
            errorDetails?: WorkflowErrorDetails;
            timedOutPhase?: 'response_start' | 'overall';
            error?: string;
          };
          try {
            eventObj = JSON.parse(dataPayload) as typeof eventObj;
          } catch {
            return;
          }
          if (eventObj.type === 'delta' && typeof eventObj.text === 'string') {
            streamedText += eventObj.text;
            request.onChunk?.(eventObj.text);
          } else if (eventObj.type === 'done' && eventObj.result) {
            finalResult = eventObj.result;
          } else if (eventObj.type === 'error') {
            const errStatus =
              typeof eventObj.httpStatus === 'number'
                ? eventObj.httpStatus
                : typeof eventObj.statusCode === 'number'
                ? eventObj.statusCode
                : 502;
            streamError = mapGatewayJsonError(
              errStatus,
              {
                code: eventObj.code,
                error: eventObj.error,
                retryable: eventObj.retryable,
                retryAfterMs: eventObj.retryAfterMs,
                retryResetKnown: eventObj.retryResetKnown,
                errorDetails: eventObj.errorDetails,
                timedOutPhase: eventObj.timedOutPhase,
              },
              resolved.provider,
              response.headers
            );
          }
        });

        if (timeoutCtrl.wasExternallyAborted() || resolved.effectiveSignal?.aborted) {
          throw createAbortedRequestError(resolved.provider);
        }
        if (timeoutCtrl.didTimeout()) {
          throw new AiClientError({
            code: 'REQUEST_TIMEOUT',
            statusCode: 504,
            provider: resolved.provider,
            retryable: true,
            timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
            message: `${resolved.provider} gateway stream timed out.`,
          });
        }
        if (streamError) {
          throw streamError;
        }
        if (finalResult) {
          return {
            ...(finalResult as AiGenerationResult),
            keyId: resolved.keyId,
            keyName: resolved.keyName,
            requestId: resolved.requestId,
          };
        }
        if (!streamedText.trim()) {
          throw new AiClientError({
            code: 'INVALID_PROVIDER_RESPONSE',
            statusCode: 502,
            provider: resolved.provider,
            message: `${resolved.provider} stream finished with empty text.`,
          });
        }

        return {
          provider: resolved.provider,
          modelId: resolved.model.modelId,
          modelDisplayName: resolved.model.displayName,
          text: streamedText,
          finishReason: 'stop',
          usage: { inputTokens: null, outputTokens: null, totalTokens: null },
          latencyMs: Date.now() - startedAt,
          keyId: resolved.keyId,
          keyName: resolved.keyName,
          requestId: resolved.requestId,
        };
      }

      const resultJson = (await response.json()) as Partial<AiGenerationResult> & {
        code?: string;
        error?: string;
      };
      if (resolved.effectiveSignal?.aborted) {
        throw createAbortedRequestError(resolved.provider);
      }
      if (typeof resultJson.text !== 'string' || !resultJson.text.trim()) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: resolved.provider,
          message: `${resolved.provider} gateway returned an empty response.`,
        });
      }

      return {
        provider: resolved.provider,
        modelId: resultJson.modelId || resolved.model.modelId,
        modelDisplayName: resultJson.modelDisplayName || resolved.model.displayName,
        text: resultJson.text,
        finishReason: resultJson.finishReason ?? null,
        usage: resultJson.usage ?? { inputTokens: null, outputTokens: null, totalTokens: null },
        latencyMs: typeof resultJson.latencyMs === 'number' ? resultJson.latencyMs : Date.now() - startedAt,
        keyId: resolved.keyId,
        keyName: resolved.keyName,
        requestId: resolved.requestId,
      };
    } catch (err) {
      throw classifyUnknownProviderError({
        provider: resolved.provider,
        error: err,
        timedOut: timeoutCtrl.didTimeout(),
        timedOutPhase: timeoutCtrl.timedOutPhase(),
        aborted: timeoutCtrl.wasExternallyAborted() || Boolean(resolved.effectiveSignal?.aborted),
      });
    } finally {
      timeoutCtrl.cleanup();
    }
  }
}

function mapGatewayJsonError(
  httpStatus: number,
  parsed: {
    code?: string;
    error?: string;
    retryable?: boolean;
    retryAfterMs?: number;
    retryResetKnown?: boolean;
    errorDetails?: WorkflowErrorDetails;
    timedOutPhase?: 'response_start' | 'overall';
  },
  provider: AiProviderId,
  headers?: Headers | null,
  retryAfterHeader?: string | null
): AiClientError {
  const codeCandidate = parsed.code as AiClientErrorCode | undefined;
  const parsedRetryMs =
    typeof parsed.retryAfterMs === 'number' && parsed.retryAfterMs > 0
      ? parsed.retryAfterMs
      : undefined;
  if (codeCandidate && KNOWN_ERROR_CODES.has(codeCandidate)) {
    const fallbackClassified = classifyHttpProviderError({
      provider,
      httpStatus: httpStatus || 400,
      rawBodyText: parsed.error || '',
      headers,
      retryAfterHeader,
      retryAfterMs: parsedRetryMs,
      retryResetKnown: parsed.retryResetKnown,
    });
    return new AiClientError({
      code: codeCandidate,
      statusCode: httpStatus || 400,
      httpStatus: httpStatus || 400,
      provider,
      retryable: Boolean(parsed.retryable),
      retryAfterMs: parsedRetryMs ?? fallbackClassified.retryAfterMs,
      retryResetKnown: parsed.retryResetKnown ?? fallbackClassified.retryResetKnown,
      errorDetails: parsed.errorDetails ?? fallbackClassified.errorDetails,
      timedOutPhase: parsed.timedOutPhase,
      message: scrubSecretsFromText(parsed.error || `${provider} request failed (${codeCandidate}).`),
    });
  }
  return classifyHttpProviderError({
    provider,
    httpStatus: httpStatus || 502,
    rawBodyText: parsed.error || '',
    headers,
    retryAfterHeader,
    retryAfterMs: parsedRetryMs,
    retryResetKnown: parsed.retryResetKnown,
  });
}

function mapGatewayErrorResponse(
  httpStatus: number,
  rawText: string,
  provider: AiProviderId,
  headers?: Headers | null,
  retryAfterHeader?: string | null
): AiClientError {
  try {
    const parsed = JSON.parse(rawText) as {
      code?: string;
      error?: string;
      retryable?: boolean;
      retryAfterMs?: number;
      retryResetKnown?: boolean;
      errorDetails?: WorkflowErrorDetails;
      timedOutPhase?: 'response_start' | 'overall';
    };
    if (parsed && (parsed.code || parsed.error)) {
      return mapGatewayJsonError(httpStatus, parsed, provider, headers, retryAfterHeader);
    }
  } catch {
    // non-JSON
  }
  return classifyHttpProviderError({
    provider,
    httpStatus,
    rawBodyText: rawText,
    headers,
    retryAfterHeader,
  });
}
