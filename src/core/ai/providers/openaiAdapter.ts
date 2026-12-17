import {
  AiClientError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
  createAbortedRequestError,
  createMissingApiKeyError,
} from '../errors';
import { isStrictOpenAiSchemaCompatible, toStandardJsonSchema } from '../models';
import { resolveOpenAiApiBaseUrl } from '../../apiManager';
import type { NativeAiHttpPlugin } from '../NativeAiHttpPlugin';
import type {
  AiGenerationResult,
  AiProviderId,
  ClientProviderExecutionRequest,
  DirectAiProviderAdapter,
  DirectAiTransportRuntime,
} from '../types';
import {
  buildOpenAiChatMessages,
  createTwoPhaseTimeoutControl,
  readSseStream,
} from './httpUtils';
import {
  executeNativeBridgeHttpRequest,
  executeNativeBridgeStreamingRequest,
} from './nativeBridgeHelper';

export function resolveOpenAiChatCompletionsUrl(baseUrl?: string | null): string {
  return `${resolveOpenAiApiBaseUrl(baseUrl)}/chat/completions`;
}

function extractCustomJsonResponse(text: string): string {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1]?.trim() || cleaned;
  const start = source.search(/[\[{]/);
  if (start < 0) {
    try { JSON.parse(source); return source; } catch { return cleaned; }
  }
  const opening = source[start];
  const closing = opening === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === opening) depth += 1;
    else if (char === closing) {
      depth -= 1;
      if (depth === 0) {
        const candidate = source.slice(start, index + 1);
        try { JSON.parse(candidate); return candidate; } catch { return cleaned; }
      }
    }
  }
  return cleaned;
}

export interface OpenAiDirectRuntime extends DirectAiTransportRuntime {
  nativePlugin?: NativeAiHttpPlugin;
}

function parseOpenAiCompletionJson(
  rawJson: {
    choices?: Array<{
      message?: { content?: string | null };
      finish_reason?: string | null;
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  },
  provider: AiProviderId,
  request: ClientProviderExecutionRequest,
  startedAt: number
): AiGenerationResult {
  const text = rawJson?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider,
      message: `${provider} returned an empty or malformed completion payload.`,
    });
  }

  return {
    provider,
    modelId: request.model.modelId,
    modelDisplayName: request.model.displayName,
    text: provider === 'Custom' && request.responseFormat === 'json' ? extractCustomJsonResponse(text) : text,
    finishReason: rawJson.choices?.[0]?.finish_reason ?? null,
    usage: {
      inputTokens: rawJson.usage?.prompt_tokens ?? null,
      outputTokens: rawJson.usage?.completion_tokens ?? null,
      totalTokens: rawJson.usage?.total_tokens ?? null,
    },
    latencyMs: Date.now() - startedAt,
    keyId: request.keyId,
    requestId: request.requestId,
  };
}

export async function executeOpenAiCompatibleChat(params: {
  provider: AiProviderId;
  endpointUrl: string;
  request: ClientProviderExecutionRequest;
  runtime: OpenAiDirectRuntime;
}): Promise<AiGenerationResult> {
  const { provider, endpointUrl, request, runtime } = params;
  const fetchImpl = runtime.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const timeoutCtrl = createTwoPhaseTimeoutControl({
    responseStartTimeoutMs: request.responseStartTimeoutMs,
    overallTimeoutMs: request.overallTimeoutMs,
    legacyTimeoutMs: request.timeoutMs,
    externalSignal: request.signal,
    onResponseStart: request.onResponseStart,
  });

  const messages = buildOpenAiChatMessages({
    systemInstruction: request.systemInstruction,
    userPrompt: request.userPrompt,
    contentsParts: request.contentsParts,
    supportsMultimodal: request.model.capabilities.supportsMultimodal,
  });

  const payload: Record<string, unknown> = {
    model: request.model.modelId,
    messages,
  };

  if (request.model.capabilities.supportsTemperature && typeof request.temperature === 'number') {
    payload.temperature = Math.max(0, Math.min(2, request.temperature));
  }

  const hasExplicitMaxTokens = typeof request.maxTokens === 'number' && request.maxTokens > 0;
  const maxTokens = hasExplicitMaxTokens
    ? Math.min(request.maxTokens as number, request.model.capabilities.maxOutputTokensLimit)
    : request.model.capabilities.defaultMaxTokens;

  if (request.model.capabilities.supportsMaxTokens && (provider !== 'Custom' || hasExplicitMaxTokens)) {
    if (request.model.capabilities.usesMaxCompletionTokens) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
  }

  if (request.responseFormat === 'json' && (provider === 'Custom' || request.model.capabilities.supportsJsonOutput)) {
    if (provider === 'Custom') {
      payload.response_format = { type: 'json_object' };
    } else if (request.responseSchema && request.model.capabilities.supportsStructuredSchema) {
      const standardSchema = toStandardJsonSchema(request.responseSchema);
      payload.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'studio_structured_output',
          strict: isStrictOpenAiSchemaCompatible(standardSchema),
          schema: standardSchema,
        },
      };
    } else {
      payload.response_format = { type: 'json_object' };
    }
  }

  const isNativeMode = runtime.mode === 'native';
  const wantsStream = Boolean(request.stream && request.model.capabilities.supportsStreaming);
  const nonStreamingPayload = { ...payload };
  if (wantsStream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
  }

  const apiKey = runtime.ephemeralApiKey?.trim() || '';

  try {
    if (isNativeMode) {
      if (wantsStream) {
        let fullText = '';
        let finishReason: string | null = null;
        let inputTokens: number | null = null;
        let outputTokens: number | null = null;
        let totalTokens: number | null = null;
        let streamError: AiClientError | null = null;

        const nativeStreamRes = await executeNativeBridgeStreamingRequest({
          plugin: runtime.nativePlugin,
          provider,
          requestId: request.requestId,
          keyId: request.keyId,
          ownerUid: request.ownerUid,
          url: endpointUrl,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          bodyJson: JSON.stringify(payload),
          nonStreamingBodyJson: JSON.stringify(nonStreamingPayload),
          responseStartTimeoutMs: request.responseStartTimeoutMs,
          overallTimeoutMs: request.overallTimeoutMs,
          timeoutMs: request.timeoutMs,
          customBaseUrl: runtime.apiBaseUrl ?? null,
          signal: timeoutCtrl.signal,
          onResponseStart: () => timeoutCtrl.markResponseStarted(),
          onSsePayload: (dataPayload) => {
            if (timeoutCtrl.signal.aborted) return;
            try {
              const parsed = JSON.parse(dataPayload) as {
                error?: { message?: string; status?: number; code?: string } | string;
                choices?: Array<{
                  delta?: { content?: string };
                  finish_reason?: string | null;
                }>;
                usage?: {
                  prompt_tokens?: number;
                  completion_tokens?: number;
                  total_tokens?: number;
                };
              };
              if (parsed.error) {
                const status =
                  typeof parsed.error === 'object' && typeof parsed.error.status === 'number'
                    ? parsed.error.status
                    : 502;
                streamError = classifyHttpProviderError({
                  provider,
                  httpStatus: status,
                  rawBodyText: dataPayload,
                });
                return;
              }
              const choice = parsed.choices?.[0];
              const deltaText = choice?.delta?.content;
              if (typeof deltaText === 'string' && deltaText.length > 0) {
                fullText += deltaText;
                request.onChunk?.(deltaText);
              }
              if (choice?.finish_reason) {
                finishReason = choice.finish_reason;
              }
              if (parsed.usage) {
                inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
                outputTokens = parsed.usage.completion_tokens ?? outputTokens;
                totalTokens = parsed.usage.total_tokens ?? totalTokens;
              }
            } catch {
              // ignore keep-alive chunks
            }
          },
        });

        if (timeoutCtrl.wasExternallyAborted()) {
          throw createAbortedRequestError(provider);
        }
        if (timeoutCtrl.didTimeout()) {
          throw new AiClientError({
            code: 'REQUEST_TIMEOUT',
            statusCode: 504,
            provider,
            retryable: true,
            timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
            message: `${provider} request timed out.`,
          });
        }
        if (streamError) {
          throw streamError;
        }

        if (!nativeStreamRes.streamed) {
          const parsedFallback = JSON.parse(nativeStreamRes.response.body) as Parameters<
            typeof parseOpenAiCompletionJson
          >[0];
          const resFallback = parseOpenAiCompletionJson(parsedFallback, provider, request, startedAt);
          request.onChunk?.(resFallback.text);
          return resFallback;
        }

        if (!fullText.trim()) {
          throw new AiClientError({
            code: 'INVALID_PROVIDER_RESPONSE',
            statusCode: 502,
            provider,
            message: `${provider} returned an empty streaming response.`,
          });
        }

        return {
          provider,
          modelId: request.model.modelId,
          modelDisplayName: request.model.displayName,
          text: provider === 'Custom' && request.responseFormat === 'json' ? extractCustomJsonResponse(fullText) : fullText,
          finishReason,
          usage: { inputTokens, outputTokens, totalTokens },
          latencyMs: Date.now() - startedAt,
          keyId: request.keyId,
          requestId: request.requestId,
        };
      }

      const nativeRes = await executeNativeBridgeHttpRequest({
        plugin: runtime.nativePlugin,
        provider,
        requestId: request.requestId,
        keyId: request.keyId,
        ownerUid: request.ownerUid,
        url: endpointUrl,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        bodyJson: JSON.stringify(nonStreamingPayload),
        responseStartTimeoutMs: request.responseStartTimeoutMs,
        overallTimeoutMs: request.overallTimeoutMs,
        timeoutMs: request.timeoutMs,
        customBaseUrl: runtime.apiBaseUrl ?? null,
        signal: timeoutCtrl.signal,
        onResponseStart: () => timeoutCtrl.markResponseStarted(),
      });

      const parsed = JSON.parse(nativeRes.body) as Parameters<typeof parseOpenAiCompletionJson>[0];
      return parseOpenAiCompletionJson(parsed, provider, request, startedAt);
    }

    if (!apiKey) {
      throw createMissingApiKeyError(provider);
    }

    const response = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: timeoutCtrl.signal,
      redirect: 'error',
    });
    timeoutCtrl.markResponseStarted();

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw classifyHttpProviderError({
        provider,
        httpStatus: response.status,
        rawBodyText: errorText,
        secretsToScrub: [apiKey],
        headers: response.headers,
        retryAfterHeader: response.headers?.get?.('retry-after') ?? null,
      });
    }

    if (wantsStream && response.body) {
      let fullText = '';
      let finishReason: string | null = null;
      let inputTokens: number | null = null;
      let outputTokens: number | null = null;
      let totalTokens: number | null = null;

      let streamError: AiClientError | null = null;

      await readSseStream(response.body, (dataPayload) => {
        if (timeoutCtrl.signal.aborted) return;
        try {
          const parsed = JSON.parse(dataPayload) as {
            error?: { message?: string; status?: number; code?: string } | string;
            choices?: Array<{
              delta?: { content?: string };
              finish_reason?: string | null;
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };
          if (parsed.error) {
            const status =
              typeof parsed.error === 'object' && typeof parsed.error.status === 'number'
                ? parsed.error.status
                : 502;
            streamError = classifyHttpProviderError({
              provider,
              httpStatus: status,
              rawBodyText: dataPayload,
              secretsToScrub: [apiKey],
              headers: response.headers,
            });
            return;
          }
          const choice = parsed.choices?.[0];
          const deltaText = choice?.delta?.content;
          if (typeof deltaText === 'string' && deltaText.length > 0) {
            fullText += deltaText;
            request.onChunk?.(deltaText);
          }
          if (choice?.finish_reason) {
            finishReason = choice.finish_reason;
          }
          if (parsed.usage) {
            inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
            outputTokens = parsed.usage.completion_tokens ?? outputTokens;
            totalTokens = parsed.usage.total_tokens ?? totalTokens;
          }
        } catch {
          // ignore keep-alive chunks
        }
      });

      if (timeoutCtrl.wasExternallyAborted()) {
        throw createAbortedRequestError(provider);
      }
      if (timeoutCtrl.didTimeout()) {
        throw new AiClientError({
          code: 'REQUEST_TIMEOUT',
          statusCode: 504,
          provider,
          retryable: true,
          timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
          message: `${provider} request timed out.`,
        });
      }
      if (streamError) {
        throw streamError;
      }

      if (!fullText.trim()) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider,
          message: `${provider} returned an empty streaming response.`,
        });
      }

      return {
        provider,
        modelId: request.model.modelId,
        modelDisplayName: request.model.displayName,
        text: fullText,
        finishReason,
        usage: { inputTokens, outputTokens, totalTokens },
        latencyMs: Date.now() - startedAt,
        keyId: request.keyId,
        requestId: request.requestId,
      };
    }

    const rawJson = (await response.json()) as Parameters<typeof parseOpenAiCompletionJson>[0];
    return parseOpenAiCompletionJson(rawJson, provider, request, startedAt);
  } catch (err) {
    throw classifyUnknownProviderError({
      provider,
      error: err,
      timedOut: timeoutCtrl.didTimeout(),
      timedOutPhase: timeoutCtrl.timedOutPhase(),
      aborted: timeoutCtrl.wasExternallyAborted(),
      secretsToScrub: [apiKey],
    });
  } finally {
    timeoutCtrl.cleanup();
  }
}

export const openaiClientAdapter: DirectAiProviderAdapter = {
  provider: 'OpenAI',
  async generate(request, runtime) {
    return executeOpenAiCompatibleChat({
      provider: 'OpenAI',
      endpointUrl: resolveOpenAiChatCompletionsUrl(runtime.apiBaseUrl),
      request,
      runtime,
    });
  },
};
