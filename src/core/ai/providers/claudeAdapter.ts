import {
  AiClientError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
  createAbortedRequestError,
  createMissingApiKeyError,
} from '../errors';
import { toStandardJsonSchema } from '../models';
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

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

export interface ClaudeDirectRuntime extends DirectAiTransportRuntime {
  nativePlugin?: NativeAiHttpPlugin;
}

function parseClaudeMessagesResponse(
  rawJson: {
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string | null;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
    };
  },
  request: ClientProviderExecutionRequest,
  startedAt: number
): AiGenerationResult {
  const text = (rawJson.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');

  if (!text.trim()) {
    throw new AiClientError({
      code: 'INVALID_PROVIDER_RESPONSE',
      statusCode: 502,
      provider: 'Claude',
      message: 'Claude returned an empty or malformed messages response.',
    });
  }

  const inputTokens = rawJson.usage?.input_tokens ?? null;
  const outputTokens = rawJson.usage?.output_tokens ?? null;
  const totalTokens =
    inputTokens !== null || outputTokens !== null
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : null;

  return {
    provider: 'Claude',
    modelId: request.model.modelId,
    modelDisplayName: request.model.displayName,
    text,
    finishReason: rawJson.stop_reason ?? null,
    usage: { inputTokens, outputTokens, totalTokens },
    latencyMs: Date.now() - startedAt,
    keyId: request.keyId,
    requestId: request.requestId,
  };
}

export const claudeClientAdapter: DirectAiProviderAdapter = {
  provider: 'Claude',
  async generate(
    request: ClientProviderExecutionRequest,
    runtime: ClaudeDirectRuntime
  ): Promise<AiGenerationResult> {
    const fetchImpl = runtime.fetchImpl ?? fetch;
    const startedAt = Date.now();
    const timeoutCtrl = createTwoPhaseTimeoutControl({
      responseStartTimeoutMs: request.responseStartTimeoutMs,
      overallTimeoutMs: request.overallTimeoutMs,
      legacyTimeoutMs: request.timeoutMs,
      externalSignal: request.signal,
      onResponseStart: request.onResponseStart,
    });

    const userContentBlocks: Array<Record<string, unknown>> = [];
    if (request.contentsParts && request.contentsParts.length > 0) {
      for (const part of request.contentsParts) {
        if (part.inlineData) {
          userContentBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: part.inlineData.mimeType,
              data: part.inlineData.data,
            },
          });
        } else if (part.text) {
          userContentBlocks.push({ type: 'text', text: part.text });
        }
      }
    }
    if (request.userPrompt.trim()) {
      userContentBlocks.push({ type: 'text', text: request.userPrompt.trim() });
    }
    if (userContentBlocks.length === 0) {
      userContentBlocks.push({ type: 'text', text: request.userPrompt });
    }

    const maxTokens =
      typeof request.maxTokens === 'number' && request.maxTokens > 0
        ? Math.min(request.maxTokens, request.model.capabilities.maxOutputTokensLimit)
        : request.model.capabilities.defaultMaxTokens;

    let systemText = request.systemInstruction?.trim() || '';
    if (request.responseFormat === 'json') {
      const jsonDirective =
        'Output ONLY valid JSON matching the requested schema without markdown code fences or extra commentary.';
      systemText = systemText ? `${systemText}\n\n${jsonDirective}` : jsonDirective;
    }

    const payload: Record<string, unknown> = {
      model: request.model.modelId,
      max_tokens: maxTokens,
      messages: [
        {
          role: 'user',
          content:
            userContentBlocks.length === 1 && userContentBlocks[0].type === 'text'
              ? userContentBlocks[0].text
              : userContentBlocks,
        },
      ],
    };

    if (systemText) {
      payload.system = systemText;
    }
    if (request.model.capabilities.supportsTemperature && typeof request.temperature === 'number') {
      payload.temperature = Math.max(0, Math.min(1, request.temperature));
    }
    if (
      request.responseFormat === 'json' &&
      request.responseSchema &&
      request.model.capabilities.supportsStructuredSchema
    ) {
      payload.output_config = {
        format: {
          type: 'json_schema',
          schema: toStandardJsonSchema(request.responseSchema),
        },
      };
    }

    const isNativeMode = runtime.mode === 'native';
    const wantsStream = Boolean(request.stream && request.model.capabilities.supportsStreaming);
    const nonStreamingPayload = { ...payload };
    if (wantsStream) {
      payload.stream = true;
    }

    const apiKey = runtime.ephemeralApiKey?.trim() || '';

    try {
      if (isNativeMode) {
        if (wantsStream) {
          let fullText = '';
          let finishReason: string | null = null;
          let inputTokens: number | null = null;
          let outputTokens: number | null = null;
          let streamError: AiClientError | null = null;

          const nativeStreamRes = await executeNativeBridgeStreamingRequest({
            plugin: runtime.nativePlugin,
            provider: 'Claude',
            requestId: request.requestId,
            keyId: request.keyId,
            ownerUid: request.ownerUid,
            url: ANTHROPIC_MESSAGES_URL,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'anthropic-version': ANTHROPIC_VERSION,
            },
            bodyJson: JSON.stringify(payload),
            nonStreamingBodyJson: JSON.stringify(nonStreamingPayload),
            responseStartTimeoutMs: request.responseStartTimeoutMs,
            overallTimeoutMs: request.overallTimeoutMs,
            timeoutMs: request.timeoutMs,
            signal: timeoutCtrl.signal,
            onResponseStart: () => timeoutCtrl.markResponseStarted(),
            onSsePayload: (dataPayload) => {
              if (timeoutCtrl.signal.aborted) return;
              try {
                const evt = JSON.parse(dataPayload) as {
                  type?: string;
                  error?: { type?: string; message?: string };
                  message?: { usage?: { input_tokens?: number } };
                  delta?: { type?: string; text?: string; stop_reason?: string | null };
                  usage?: { output_tokens?: number };
                };
                if (evt.type === 'error' || evt.error) {
                  const lowerType = (evt.error?.type || '').toLowerCase();
                  const inferredStatus =
                    lowerType === 'authentication_error'
                      ? 401
                      : lowerType === 'permission_error'
                      ? 403
                      : lowerType === 'rate_limit_error'
                      ? 429
                      : lowerType === 'overloaded_error'
                      ? 529
                      : 502;
                  streamError = classifyHttpProviderError({
                    provider: 'Claude',
                    httpStatus: inferredStatus,
                    rawBodyText: dataPayload,
                  });
                  return;
                }
                if (evt.type === 'message_start' && evt.message?.usage?.input_tokens !== undefined) {
                  inputTokens = evt.message.usage.input_tokens;
                } else if (evt.type === 'content_block_delta' && evt.delta?.text) {
                  fullText += evt.delta.text;
                  request.onChunk?.(evt.delta.text);
                } else if (evt.type === 'message_delta') {
                  if (evt.delta?.stop_reason) finishReason = evt.delta.stop_reason;
                  if (evt.usage?.output_tokens !== undefined) {
                    outputTokens = evt.usage.output_tokens;
                  }
                }
              } catch {
                // ignore non-JSON SSE events
              }
            },
          });

          if (timeoutCtrl.wasExternallyAborted()) {
            throw createAbortedRequestError('Claude');
          }
          if (timeoutCtrl.didTimeout()) {
            throw new AiClientError({
              code: 'REQUEST_TIMEOUT',
              statusCode: 504,
              provider: 'Claude',
              retryable: true,
              timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
              message: 'Claude request timed out.',
            });
          }
          if (streamError) {
            throw streamError;
          }

          if (!nativeStreamRes.streamed) {
            const parsedFallback = JSON.parse(nativeStreamRes.response.body) as Parameters<
              typeof parseClaudeMessagesResponse
            >[0];
            const resFallback = parseClaudeMessagesResponse(parsedFallback, request, startedAt);
            request.onChunk?.(resFallback.text);
            return resFallback;
          }

          if (!fullText.trim()) {
            throw new AiClientError({
              code: 'INVALID_PROVIDER_RESPONSE',
              statusCode: 502,
              provider: 'Claude',
              message: 'Claude returned an empty streaming response.',
            });
          }

          const totalTokens =
            inputTokens !== null || outputTokens !== null
              ? (inputTokens ?? 0) + (outputTokens ?? 0)
              : null;

          return {
            provider: 'Claude',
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
          provider: 'Claude',
          requestId: request.requestId,
          keyId: request.keyId,
          ownerUid: request.ownerUid,
          url: ANTHROPIC_MESSAGES_URL,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'anthropic-version': ANTHROPIC_VERSION,
          },
          bodyJson: JSON.stringify(nonStreamingPayload),
          responseStartTimeoutMs: request.responseStartTimeoutMs,
          overallTimeoutMs: request.overallTimeoutMs,
          timeoutMs: request.timeoutMs,
          signal: timeoutCtrl.signal,
          onResponseStart: () => timeoutCtrl.markResponseStarted(),
        });

        const parsed = JSON.parse(nativeRes.body) as Parameters<typeof parseClaudeMessagesResponse>[0];
        return parseClaudeMessagesResponse(parsed, request, startedAt);
      }

      if (!apiKey) {
        throw createMissingApiKeyError('Claude');
      }

      const response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: JSON.stringify(payload),
        signal: timeoutCtrl.signal,
        redirect: 'error',
      });
      timeoutCtrl.markResponseStarted();

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw classifyHttpProviderError({
          provider: 'Claude',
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

        let streamError: AiClientError | null = null;

        await readSseStream(response.body, (dataPayload) => {
          if (timeoutCtrl.signal.aborted) return;
          try {
            const evt = JSON.parse(dataPayload) as {
              type?: string;
              error?: { type?: string; message?: string };
              message?: { usage?: { input_tokens?: number } };
              delta?: { type?: string; text?: string; stop_reason?: string | null };
              usage?: { output_tokens?: number };
            };
            if (evt.type === 'error' || evt.error) {
              const lowerType = (evt.error?.type || '').toLowerCase();
              const inferredStatus =
                lowerType === 'authentication_error'
                  ? 401
                  : lowerType === 'permission_error'
                  ? 403
                  : lowerType === 'rate_limit_error'
                  ? 429
                  : lowerType === 'overloaded_error'
                  ? 529
                  : 502;
              streamError = classifyHttpProviderError({
                provider: 'Claude',
                httpStatus: inferredStatus,
                rawBodyText: dataPayload,
                secretsToScrub: [apiKey],
                headers: response.headers,
              });
              return;
            }
            if (evt.type === 'message_start' && evt.message?.usage?.input_tokens !== undefined) {
              inputTokens = evt.message.usage.input_tokens;
            } else if (evt.type === 'content_block_delta' && evt.delta?.text) {
              fullText += evt.delta.text;
              request.onChunk?.(evt.delta.text);
            } else if (evt.type === 'message_delta') {
              if (evt.delta?.stop_reason) {
                finishReason = evt.delta.stop_reason;
              }
              if (evt.usage?.output_tokens !== undefined) {
                outputTokens = evt.usage.output_tokens;
              }
            }
          } catch {
            // ignore non-JSON SSE events
          }
        });

        if (timeoutCtrl.wasExternallyAborted()) {
          throw createAbortedRequestError('Claude');
        }
        if (timeoutCtrl.didTimeout()) {
          throw new AiClientError({
            code: 'REQUEST_TIMEOUT',
            statusCode: 504,
            provider: 'Claude',
            retryable: true,
            timedOutPhase: timeoutCtrl.timedOutPhase() ?? undefined,
            message: 'Claude request timed out.',
          });
        }
        if (streamError) {
          throw streamError;
        }

        if (!fullText.trim()) {
          throw new AiClientError({
            code: 'INVALID_PROVIDER_RESPONSE',
            statusCode: 502,
            provider: 'Claude',
            message: 'Claude returned an empty streaming response.',
          });
        }

        const totalTokens =
          inputTokens !== null || outputTokens !== null
            ? (inputTokens ?? 0) + (outputTokens ?? 0)
            : null;

        return {
          provider: 'Claude',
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

      const rawJson = (await response.json()) as Parameters<typeof parseClaudeMessagesResponse>[0];
      return parseClaudeMessagesResponse(rawJson, request, startedAt);
    } catch (err) {
      throw classifyUnknownProviderError({
        provider: 'Claude',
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
