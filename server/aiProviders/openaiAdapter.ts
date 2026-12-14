import {
  AiGatewayError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
} from '../aiErrors';
import {
  isStrictOpenAiSchemaCompatible,
  toStandardJsonSchema,
} from '../aiModels';
import type { ApiKeyProvider } from '../keyVaultStore';
import {
  buildOpenAiChatMessages,
  createTwoPhaseTimeoutControl,
  readSseStream,
} from './httpUtils';
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProviderAdapter,
  ProviderAdapterRuntimeOptions,
} from './types';

const OPENAI_CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';

function extractCustomJsonResponse(text: string): string {
  const cleaned = text.replace(/<think>[\\s\\S]*?<\\/think>/gi, '').trim();
  const fenced = cleaned.match(/```(?:json)?\\s*([\\s\\S]*?)```/i);
  const source = fenced?.[1]?.trim() || cleaned;
  const start = source.search(/[\\[{]/);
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
      else if (char === '\\\\') escaped = true;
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

export async function executeOpenAiCompatibleChat(params: {
  provider: ApiKeyProvider;
  endpointUrl: string;
  apiKey: string;
  request: AiGenerationRequest;
  fetchImpl?: typeof fetch;
}): Promise<AiGenerationResult> {
  const { provider, endpointUrl, apiKey, request, fetchImpl = fetch } = params;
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

  const maxTokens =
    typeof request.maxTokens === 'number' && request.maxTokens > 0
      ? Math.min(request.maxTokens, request.model.capabilities.maxOutputTokensLimit)
      : request.model.capabilities.defaultMaxTokens;

  if (request.model.capabilities.supportsMaxTokens) {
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

  const wantsStream = Boolean(request.stream && request.model.capabilities.supportsStreaming);
  if (wantsStream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
  }

  try {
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

      await readSseStream(response.body, (dataPayload) => {
        try {
          const parsed = JSON.parse(dataPayload) as {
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
          // ignore malformed SSE keep-alive chunks
        }
      });

      if (!fullText.trim()) {
        throw new AiGatewayError({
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
      };
    }

    const rawJson = (await response.json()) as {
      choices?: Array<{
        message?: { content?: string | null };
        finish_reason?: string | null;
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    const text = rawJson?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) {
      throw new AiGatewayError({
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
    };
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

export const openaiAdapter: AiProviderAdapter = {
  provider: 'OpenAI',
  async generate(
    apiKey: string,
    request: AiGenerationRequest,
    runtimeOptions?: ProviderAdapterRuntimeOptions
  ): Promise<AiGenerationResult> {
    return executeOpenAiCompatibleChat({
      provider: 'OpenAI',
      endpointUrl: OPENAI_CHAT_COMPLETIONS_URL,
      apiKey,
      request,
      fetchImpl: runtimeOptions?.fetchImpl,
    });
  },
};
