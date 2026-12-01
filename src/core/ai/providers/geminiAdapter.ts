import {
  AiClientError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
  createAbortedRequestError,
  createMissingApiKeyError,
} from '../errors';
import { GEMINI_ONLY_MODEL_ID, toStandardJsonSchema } from '../models';
import type { NativeAiHttpPlugin } from '../NativeAiHttpPlugin';
import type {
  AiGenerationResult,
  ClientProviderExecutionRequest,
  DirectAiProviderAdapter,
  DirectAiTransportRuntime,
} from '../types';
import { createTwoPhaseTimeoutControl, readSseStream } from './httpUtils';
import {
  executeNativeBridgeHttpRequest,
  executeNativeBridgeStreamingRequest,
} from './nativeBridgeHelper';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiDirectRuntime extends DirectAiTransportRuntime {
  nativePlugin?: NativeAiHttpPlugin;
}

/**
 * Gemini REST API Schema rejects `additionalProperties` and `propertyOrdering`,
 * while accepting lowercase standard types (`object`, `string`, `array`, `integer`, `number`, `boolean`).
 */
export function toGeminiRestSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const std = toStandardJsonSchema(schema);
  const stripUnsupported = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(stripUnsupported);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'additionalProperties' || k === 'propertyOrdering') continue;
      out[k] = stripUnsupported(v);
    }
    return out;
  };
  return stripUnsupported(std) as Record<string, unknown>;
}

interface GeminiRestResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

function extractGeminiCandidateText(raw: GeminiRestResponse): string {
  const parts = raw.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

export const geminiClientAdapter: DirectAiProviderAdapter = {
  provider: 'Gemini',
  async generate(
    request: ClientProviderExecutionRequest,
    runtime: GeminiDirectRuntime
  ): Promise<AiGenerationResult> {
    if (request.model.modelId !== GEMINI_ONLY_MODEL_ID) {
      throw new AiClientError({
        code: 'UNSUPPORTED_MODEL',
        statusCode: 400,
        provider: 'Gemini',
        message: `Gemini provider only supports model "${GEMINI_ONLY_MODEL_ID}".`,
      });
    }
    const fetchImpl = runtime.fetchImpl ?? fetch;
    const startedAt = Date.now();
    const timeoutCtrl = createTwoPhaseTimeoutControl({
      responseStartTimeoutMs: request.responseStartTimeoutMs,
      overallTimeoutMs: request.overallTimeoutMs,
      legacyTimeoutMs: request.timeoutMs,
      externalSignal: request.signal,
      onResponseStart: request.onResponseStart,
    });

    const parts: Array<Record<string, unknown>> = [];
    if (request.contentsParts && request.contentsParts.length > 0) {
      for (const part of request.contentsParts) {
        if (part.inlineData) {
          parts.push({
            inlineData: {
              mimeType: part.inlineData.mimeType,
              data: part.inlineData.data,
            },
          });
        } else if (part.text) {
          parts.push({ text: part.text });
        }
      }
    }
    if (request.userPrompt.trim()) {
      parts.push({ text: request.userPrompt.trim() });
    }
    if (parts.length === 0) {
      parts.push({ text: request.userPrompt });
    }

    const generationConfig: Record<string, unknown> = {};
    if (request.model.capabilities.supportsTemperature && typeof request.temperature === 'number') {
      generationConfig.temperature = Math.max(0, Math.min(2, request.temperature));
    }
    if (typeof request.maxTokens === 'number' && request.maxTokens > 0) {
      generationConfig.maxOutputTokens = Math.min(
        request.maxTokens,
        request.model.capabilities.maxOutputTokensLimit
      );
    }
    if (request.responseFormat === 'json') {
      generationConfig.responseMimeType = 'application/json';
      if (request.responseSchema && request.model.capabilities.supportsStructuredSchema) {
        generationConfig.responseSchema = toGeminiRestSchema(request.responseSchema);
      }
    }
    if (request.model.capabilities.supportsThinkingLevel && request.thinkingLevel) {
      generationConfig.thinkingConfig = {
        thinkingLevel: request.thinkingLevel,
      };
    }

    const payload: Record<string, unknown> = {
      contents: [{ role: 'user', parts }],
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
    if (request.systemInstruction?.trim()) {
      payload.systemInstruction = {
        parts: [{ text: request.systemInstruction.trim() }],
      };
    }

    const isNativeMode = runtime.mode === 'native';
    const wantsStream = Boolean(request.stream && request.model.capabilities.supportsStreaming);
    const modelPath = encodeURIComponent(request.model.modelId);
    const nonStreamingUrl = `${GEMINI_API_BASE}/${modelPath}:generateContent`;
    const endpointUrl = wantsStream
      ? `${GEMINI_API_BASE}/${modelPath}:streamGenerateContent?alt=sse`
      : nonStreamingUrl;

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
            provider: 'Gemini',
            requestId: request.requestId,
            keyId: request.keyId,
            ownerUid: request.ownerUid,
            url: endpointUrl,
            nonStreamingUrl,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            bodyJson: JSON.stringify(payload),
            responseStartTimeoutMs: request.responseStartTimeoutMs,
            overallTimeoutMs: request.overallTimeoutMs,
            timeoutMs: request.timeoutMs,
            signal: timeoutCtrl.signal,
            onResponseStart: () => timeoutCtrl.markResponseStarted(),
            onSsePayload: (dataPayload) => {
              if (timeoutCtrl.signal.aborted) return;
              try {
                const chunk = JSON.parse(dataPayload) as GeminiRestResponse & {
                  error?: { code?: number; message?: string; status?: string };
                };
                if (chunk.error) {
                  const status = typeof chunk.error.code === 'number' ? chunk.error.code : 502;
                  streamError = classifyHttpProviderError({
                    provider: 'Gemini',
                    httpStatus: status,
                    rawBodyText: dataPayload,
                  });
                  return;
                }
                const delta = extractGeminiCandidateText(chunk);
                if (delta) {
                  fullText += delta;
                  request.onChunk?.(delta);
                }
                const candFinish = chunk.candidates?.[0]?.finishReason;
                if (candFinish) finishReason = candFinish;
                if (chunk.usageMetadata) {
                  inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
                  outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
                  totalTokens = chunk.usageMetadata.totalTokenCount ?? totalTokens;
                }
              } catch {
                // ignore partial SSE events
              }
            },
          });

          if (timeoutCtrl.wasExternallyAborted()) {
            throw createAbortedRequestError('Gemini');
          }
          if (timeoutCtrl.didTimeout()) {
            throw new AiClientError({
              code: 'REQUEST_TIMEOUT',
              statusCode: 504,
              provider: 'Gemini',
              retryable: true,
              timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
              message: 'Gemini request timed out.',
            });
          }
          if (streamError) {
            throw streamError;
          }

          if (!nativeStreamRes.streamed) {
            const rawJson = JSON.parse(nativeStreamRes.response.body) as GeminiRestResponse;
            const fallbackText = extractGeminiCandidateText(rawJson);
            if (!fallbackText) {
              throw new AiClientError({
                code: 'INVALID_PROVIDER_RESPONSE',
                statusCode: 502,
                provider: 'Gemini',
                message: 'Gemini returned an empty response.',
              });
            }
            request.onChunk?.(fallbackText);
            return {
              provider: 'Gemini',
              modelId: request.model.modelId,
              modelDisplayName: request.model.displayName,
              text: fallbackText,
              finishReason: rawJson.candidates?.[0]?.finishReason ?? null,
              usage: {
                inputTokens: rawJson.usageMetadata?.promptTokenCount ?? null,
                outputTokens: rawJson.usageMetadata?.candidatesTokenCount ?? null,
                totalTokens: rawJson.usageMetadata?.totalTokenCount ?? null,
              },
              latencyMs: Date.now() - startedAt,
              keyId: request.keyId,
              requestId: request.requestId,
            };
          }

          if (!fullText.trim()) {
            throw new AiClientError({
              code: 'INVALID_PROVIDER_RESPONSE',
              statusCode: 502,
              provider: 'Gemini',
              message: 'Gemini returned an empty streaming response.',
            });
          }

          return {
            provider: 'Gemini',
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

        const nativeRes = await executeNativeBridgeHttpRequest({
          plugin: runtime.nativePlugin,
          provider: 'Gemini',
          requestId: request.requestId,
          keyId: request.keyId,
          ownerUid: request.ownerUid,
          url: nonStreamingUrl,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          bodyJson: JSON.stringify(payload),
          responseStartTimeoutMs: request.responseStartTimeoutMs,
          overallTimeoutMs: request.overallTimeoutMs,
          timeoutMs: request.timeoutMs,
          signal: timeoutCtrl.signal,
          onResponseStart: () => timeoutCtrl.markResponseStarted(),
        });

        const rawJson = JSON.parse(nativeRes.body) as GeminiRestResponse;
        const text = extractGeminiCandidateText(rawJson);
        if (!text) {
          throw new AiClientError({
            code: 'INVALID_PROVIDER_RESPONSE',
            statusCode: 502,
            provider: 'Gemini',
            message: 'Gemini returned an empty response.',
          });
        }

        return {
          provider: 'Gemini',
          modelId: request.model.modelId,
          modelDisplayName: request.model.displayName,
          text,
          finishReason: rawJson.candidates?.[0]?.finishReason ?? null,
          usage: {
            inputTokens: rawJson.usageMetadata?.promptTokenCount ?? null,
            outputTokens: rawJson.usageMetadata?.candidatesTokenCount ?? null,
            totalTokens: rawJson.usageMetadata?.totalTokenCount ?? null,
          },
          latencyMs: Date.now() - startedAt,
          keyId: request.keyId,
          requestId: request.requestId,
        };
      }

      if (!apiKey) {
        throw createMissingApiKeyError('Gemini');
      }

      const response = await fetchImpl(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
        signal: timeoutCtrl.signal,
        redirect: 'error',
      });
      timeoutCtrl.markResponseStarted();

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw classifyHttpProviderError({
          provider: 'Gemini',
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
            const chunk = JSON.parse(dataPayload) as GeminiRestResponse & {
              error?: { code?: number; message?: string; status?: string };
            };
            if (chunk.error) {
              const status = typeof chunk.error.code === 'number' ? chunk.error.code : 502;
              streamError = classifyHttpProviderError({
                provider: 'Gemini',
                httpStatus: status,
                rawBodyText: dataPayload,
                secretsToScrub: [apiKey],
                headers: response.headers,
              });
              return;
            }
            const delta = extractGeminiCandidateText(chunk);
            if (delta) {
              fullText += delta;
              request.onChunk?.(delta);
            }
            const candFinish = chunk.candidates?.[0]?.finishReason;
            if (candFinish) {
              finishReason = candFinish;
            }
            if (chunk.usageMetadata) {
              inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
              outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
              totalTokens = chunk.usageMetadata.totalTokenCount ?? totalTokens;
            }
          } catch {
            // ignore partial SSE events
          }
        });

        if (timeoutCtrl.wasExternallyAborted()) {
          throw createAbortedRequestError('Gemini');
        }
        if (timeoutCtrl.didTimeout()) {
          throw new AiClientError({
            code: 'REQUEST_TIMEOUT',
            statusCode: 504,
            provider: 'Gemini',
            retryable: true,
            timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
            message: 'Gemini request timed out.',
          });
        }
        if (streamError) {
          throw streamError;
        }

        if (!fullText.trim()) {
          throw new AiClientError({
            code: 'INVALID_PROVIDER_RESPONSE',
            statusCode: 502,
            provider: 'Gemini',
            message: 'Gemini returned an empty streaming response.',
          });
        }

        return {
          provider: 'Gemini',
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

      const rawJson = (await response.json()) as GeminiRestResponse;
      const text = extractGeminiCandidateText(rawJson);
      if (!text) {
        throw new AiClientError({
          code: 'INVALID_PROVIDER_RESPONSE',
          statusCode: 502,
          provider: 'Gemini',
          message: 'Gemini returned an empty response.',
        });
      }

      return {
        provider: 'Gemini',
        modelId: request.model.modelId,
        modelDisplayName: request.model.displayName,
        text,
        finishReason: rawJson.candidates?.[0]?.finishReason ?? null,
        usage: {
          inputTokens: rawJson.usageMetadata?.promptTokenCount ?? null,
          outputTokens: rawJson.usageMetadata?.candidatesTokenCount ?? null,
          totalTokens: rawJson.usageMetadata?.totalTokenCount ?? null,
        },
        latencyMs: Date.now() - startedAt,
        keyId: request.keyId,
        requestId: request.requestId,
      };
    } catch (err) {
      throw classifyUnknownProviderError({
        provider: 'Gemini',
        error: err,
        timedOut: timeoutCtrl.didTimeout(),
        timedOutPhase: timeoutCtrl.timedOutPhase(),
        aborted: timeoutCtrl.wasExternallyAborted(),
        secretsToScrub: [apiKey],
      });
    } finally {
      timeoutCtrl.cleanup();
    }
  },
};
