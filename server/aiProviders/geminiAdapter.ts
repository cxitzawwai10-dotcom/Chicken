import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from '@google/genai';
import { AiGatewayError, classifyUnknownProviderError } from '../aiErrors';
import { GEMINI_ONLY_MODEL_ID } from '../aiModels';
import { createTwoPhaseTimeoutControl } from './httpUtils';
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProviderAdapter,
  ProviderAdapterRuntimeOptions,
} from './types';

export interface GeminiClientLike {
  models: {
    generateContent(params: Record<string, unknown>): Promise<GenerateContentResponse>;
    generateContentStream(
      params: Record<string, unknown>
    ): Promise<AsyncIterable<GenerateContentResponse>>;
    list?(params?: Record<string, unknown>): Promise<AsyncIterable<unknown> | { models?: unknown[] }>;
  };
}

export type GeminiClientFactory = (apiKey: string) => GeminiClientLike;

export const defaultGeminiClientFactory: GeminiClientFactory = (apiKey: string) =>
  new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  }) as unknown as GeminiClientLike;

function mapThinkingLevel(level?: 'LOW' | 'MEDIUM' | 'HIGH'): ThinkingLevel {
  if (level === 'HIGH') return ThinkingLevel.HIGH;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.LOW;
}

export interface GeminiAdapterRuntimeOptions extends ProviderAdapterRuntimeOptions {
  geminiClientFactory?: GeminiClientFactory;
}

export const geminiAdapter: AiProviderAdapter = {
  provider: 'Gemini',
  async generate(
    apiKey: string,
    request: AiGenerationRequest,
    runtimeOptions?: GeminiAdapterRuntimeOptions
  ): Promise<AiGenerationResult> {
    const startedAt = Date.now();
    if (request.model.modelId !== GEMINI_ONLY_MODEL_ID) {
      throw new AiGatewayError({
        code: 'UNSUPPORTED_MODEL',
        statusCode: 400,
        provider: 'Gemini',
        message: `Gemini provider only supports model "${GEMINI_ONLY_MODEL_ID}".`,
      });
    }
    const timeoutCtrl = createTwoPhaseTimeoutControl({
      responseStartTimeoutMs: request.responseStartTimeoutMs,
      overallTimeoutMs: request.overallTimeoutMs,
      legacyTimeoutMs: request.timeoutMs,
      externalSignal: request.signal,
      onResponseStart: request.onResponseStart,
    });
    const factory = runtimeOptions?.geminiClientFactory ?? defaultGeminiClientFactory;

    try {
      const ai = factory(apiKey);
      const config: Record<string, unknown> = {
        abortSignal: timeoutCtrl.signal,
      };

      if (request.systemInstruction?.trim()) {
        config.systemInstruction = request.systemInstruction.trim();
      }
      if (request.model.capabilities.supportsTemperature && typeof request.temperature === 'number') {
        config.temperature = Math.max(0, Math.min(2, request.temperature));
      }
      if (typeof request.maxTokens === 'number' && request.maxTokens > 0) {
        config.maxOutputTokens = Math.min(
          request.maxTokens,
          request.model.capabilities.maxOutputTokensLimit
        );
      }
      if (request.responseFormat === 'json') {
        config.responseMimeType = 'application/json';
        if (request.responseSchema && request.model.capabilities.supportsStructuredSchema) {
          config.responseSchema = request.responseSchema;
        }
      }
      if (request.model.capabilities.supportsThinkingLevel && request.thinkingLevel) {
        config.thinkingConfig = {
          thinkingLevel: mapThinkingLevel(request.thinkingLevel),
        };
      }

      const contents =
        request.contentsParts && request.contentsParts.length > 0
          ? request.userPrompt.trim()
            ? [...request.contentsParts, { text: request.userPrompt.trim() }]
            : request.contentsParts
          : request.userPrompt;

      const callParams: Record<string, unknown> = {
        model: request.model.modelId,
        contents,
        config,
      };

      const abortPromise = new Promise<never>((_resolve, reject) => {
        if (timeoutCtrl.signal.aborted) {
          reject(timeoutCtrl.signal.reason ?? new Error('Request aborted'));
          return;
        }
        timeoutCtrl.signal.addEventListener(
          'abort',
          () => reject(timeoutCtrl.signal.reason ?? new Error('Request aborted')),
          { once: true }
        );
      });

      if (request.stream && request.model.capabilities.supportsStreaming) {
        const streamIterable = await Promise.race([
          ai.models.generateContentStream(callParams),
          abortPromise,
        ]);

        let fullText = '';
        let finishReason: string | null = null;
        let inputTokens: number | null = null;
        let outputTokens: number | null = null;
        let totalTokens: number | null = null;

        for await (const chunk of streamIterable) {
          timeoutCtrl.markResponseStarted();
          const delta = chunk.text ?? '';
          if (delta) {
            fullText += delta;
            request.onChunk?.(delta);
          }
          const candFinish = chunk.candidates?.[0]?.finishReason;
          if (candFinish) {
            finishReason = String(candFinish);
          }
          if (chunk.usageMetadata) {
            inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
            outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
            totalTokens = chunk.usageMetadata.totalTokenCount ?? totalTokens;
          }
        }

        if (!fullText.trim()) {
          throw new AiGatewayError({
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
        };
      }

      const response = await Promise.race([
        ai.models.generateContent(callParams),
        abortPromise,
      ]);
      timeoutCtrl.markResponseStarted();

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new AiGatewayError({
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
        finishReason: response.candidates?.[0]?.finishReason
          ? String(response.candidates[0].finishReason)
          : null,
        usage: {
          inputTokens: response.usageMetadata?.promptTokenCount ?? null,
          outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
          totalTokens: response.usageMetadata?.totalTokenCount ?? null,
        },
        latencyMs: Date.now() - startedAt,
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
