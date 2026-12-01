import type express from 'express';
import type { WorkflowLiveSnapshot } from '../src/core/ai/apiKeyPoolManager';
import type { PipelineAiGenerators } from '../src/core/autoPipeline';
import { AiGatewayError } from './aiErrors';
import {
  buildStoryArchitecture,
  convertChapterToScenes,
  generateFullStoryBlueprint,
  generateNovelPartWithValidation,
  generateShotsForScene,
  generateSingleChapterStreamed,
  generateStoryConcept,
  generateStoryIdeas,
  interpretStoryInput,
  regenerateBlueprintSection,
  regenerateChapterOutline,
  type GatewayExecutionContext,
} from './geminiService';
import { SUPPORTED_API_KEY_PROVIDERS, type ApiKeyProvider } from './keyVaultStore';
import { createServerGatewayPoolManager } from './serverKeyPool';

const KEY_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function parseValidatedProviderId(rawProvider: unknown): {
  provider?: ApiKeyProvider;
  error?: string;
} {
  if (rawProvider === undefined || rawProvider === null || rawProvider === '') {
    return {};
  }
  if (typeof rawProvider !== 'string') {
    return { error: 'providerId must be a string.' };
  }
  const trimmed = rawProvider.trim();
  if (!trimmed) {
    return {};
  }
  const matched = SUPPORTED_API_KEY_PROVIDERS.find(
    (p) => p.toLowerCase() === trimmed.toLowerCase()
  );
  if (!matched) {
    return {
      error: `Unsupported providerId "${trimmed}". Expected one of: ${SUPPORTED_API_KEY_PROVIDERS.join(', ')}.`,
    };
  }
  return { provider: matched };
}

export function extractGatewayContextFromRequest(
  req: express.Request,
  signal?: AbortSignal
): { context: GatewayExecutionContext | null; validationError?: string } {
  const uid = req.authUser?.uid;
  if (!uid) {
    return { context: null };
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const headerKeyId =
    typeof req.headers['x-ai-key-id'] === 'string' ? req.headers['x-ai-key-id'].trim() : '';
  const bodyKeyId =
    typeof body.keyId === 'string'
      ? body.keyId.trim()
      : typeof body.ai_key_id === 'string'
      ? body.ai_key_id.trim()
      : '';

  const rawKeyId = bodyKeyId || headerKeyId;

  const rawProvider =
    body.providerId !== undefined && body.providerId !== ''
      ? body.providerId
      : body.provider !== undefined && body.provider !== ''
      ? body.provider
      : body.ai_provider !== undefined && body.ai_provider !== ''
      ? body.ai_provider
      : typeof req.headers['x-ai-provider-id'] === 'string' && req.headers['x-ai-provider-id'].trim()
      ? req.headers['x-ai-provider-id'].trim()
      : typeof req.headers['x-ai-provider'] === 'string' && req.headers['x-ai-provider'].trim()
      ? req.headers['x-ai-provider'].trim()
      : undefined;

  const providerCheck = parseValidatedProviderId(rawProvider);
  if (providerCheck.error) {
    return { context: null, validationError: providerCheck.error };
  }

  if (!rawKeyId) {
    return { context: null };
  }

  if (!KEY_ID_REGEX.test(rawKeyId)) {
    return { context: null, validationError: 'Invalid keyId format.' };
  }

  const rawModelId =
    typeof body.modelId === 'string'
      ? body.modelId.trim()
      : typeof body.ai_model === 'string'
      ? body.ai_model.trim()
      : typeof req.headers['x-ai-model-id'] === 'string'
      ? req.headers['x-ai-model-id'].trim()
      : '';

  return {
    context: {
      userId: uid,
      keyId: rawKeyId,
      provider: providerCheck.provider,
      modelId: rawModelId || undefined,
      signal,
    },
  };
}

export function createGatewayPipelineGenerators(
  gatewayContext: GatewayExecutionContext,
  signal?: AbortSignal,
  onWorkflowStatus?: (snapshot: WorkflowLiveSnapshot) => void,
  telemetry?: {
    onApiAttempt?: GatewayExecutionContext['onApiAttempt'];
    onAiChunk?: GatewayExecutionContext['onAiChunk'];
  }
): PipelineAiGenerators {
  const effectiveOnStatus = onWorkflowStatus ?? gatewayContext.onWorkflowStatus;
  const effectiveOnAttempt = telemetry?.onApiAttempt ?? gatewayContext.onApiAttempt;
  const effectiveOnAiChunk = telemetry?.onAiChunk ?? gatewayContext.onAiChunk;
  const sessionPool =
    gatewayContext.poolManager ??
    createServerGatewayPoolManager({
      userId: gatewayContext.userId,
      keyId: gatewayContext.keyId,
      provider: gatewayContext.provider,
      modelId: gatewayContext.modelId,
      onStatusChange: effectiveOnStatus,
      onApiAttempt: effectiveOnAttempt,
    });
  const effectiveContext: GatewayExecutionContext = {
    ...gatewayContext,
    ...(signal ? { signal } : {}),
    poolManager: sessionPool,
    onWorkflowStatus: effectiveOnStatus,
    ...(effectiveOnAttempt ? { onApiAttempt: effectiveOnAttempt } : {}),
    ...(effectiveOnAiChunk ? { onAiChunk: effectiveOnAiChunk } : {}),
  };

  return {
    generateStoryIdeas: (project, hint, batchIndex = 0) =>
      generateStoryIdeas(project, hint, batchIndex, effectiveContext),
    interpretStoryInput: (input) => interpretStoryInput(input, effectiveContext),
    generateStoryConcept: (project, selectedIdea) =>
      generateStoryConcept(project, selectedIdea, effectiveContext),
    generateFullStoryBlueprint: (project, notes) =>
      generateFullStoryBlueprint(project, notes, effectiveContext),
    regenerateBlueprintSection: (project, sectionKey, instruction) =>
      regenerateBlueprintSection(project, sectionKey, instruction, effectiveContext),
    regenerateChapterOutline: (project, chapterId, instruction) =>
      regenerateChapterOutline(project, chapterId, instruction, effectiveContext),
    generateSingleChapterStreamed: (project, chapterId, mode, opts) =>
      generateSingleChapterStreamed(project, chapterId, mode, opts, effectiveContext),
    buildStoryArchitecture: (project, notes) =>
      buildStoryArchitecture(project, notes, effectiveContext),
    generateNovelPartWithValidation: (
      project,
      chapterId,
      partNumber,
      mode,
      instruction,
      existingPart
    ) =>
      generateNovelPartWithValidation(
        project,
        chapterId,
        partNumber,
        mode,
        instruction,
        existingPart,
        effectiveContext
      ),
    convertChapterToScenes: (project, chapterId) =>
      convertChapterToScenes(project, chapterId, effectiveContext),
    generateShotsForScene: (project, scene) =>
      generateShotsForScene(project, scene, effectiveContext),
  };
}

export function sendMissingApiKeyError(
  res: express.Response,
  provider?: ApiKeyProvider,
  extra?: Record<string, unknown>
): void {
  res.status(400).json({
    error:
      'No active BYOK API key is selected. Open API Manager to add, test, and select an OpenAI, Gemini, Claude, or Custom API key.',
    code: 'MISSING_API_KEY',
    ...(provider ? { provider } : {}),
    retryable: false,
    ...(extra ?? {}),
  });
}

export function sendStudioAiError(
  res: express.Response,
  err: unknown,
  fallbackMessage: string,
  extra?: Record<string, unknown>
): void {
  if (err instanceof AiGatewayError) {
    if (typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0) {
      res.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil(err.retryAfterMs / 1000)))
      );
    }
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      httpStatus: err.httpStatus ?? err.statusCode,
      provider: err.provider,
      retryable: err.retryable,
      retryResetKnown: err.retryResetKnown,
      ...(typeof err.retryAfterMs === 'number' ? { retryAfterMs: err.retryAfterMs } : {}),
      ...(err.errorDetails ? { errorDetails: err.errorDetails } : {}),
      ...(err.timedOutPhase ? { timedOutPhase: err.timedOutPhase } : {}),
      ...(extra ?? {}),
    });
    return;
  }
  res.status(500).json({
    error: err instanceof Error ? err.message : fallbackMessage,
    ...(extra ?? {}),
  });
}
