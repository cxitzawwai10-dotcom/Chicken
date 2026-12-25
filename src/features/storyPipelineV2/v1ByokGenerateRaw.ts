import {
  getOrCreateStandaloneSessionPool,
  type StudioByokContext,
} from '../../core/ai/studioAiClient';
import {
  DirectAiClient,
  type DirectAiClientRuntimeOptions,
  type DirectAiGenerateRequest,
} from '../../core/ai/DirectAiClient';
import type { ClientGenerationExecutionContext, ModelDefinition } from '../../core/ai/types';
import { resolveProviderModel } from '../../core/ai/models';
import { ensureStudioS1S5CallBudget, STUDIO_S1S5_CALL_LIMIT } from '../../core/ai/studioAiSession';
import type { PublicApiKeyMetadata } from '../../core/apiManager';
import { AiClientError } from '../../core/ai/errors';

export type V1GenerateClient = Pick<DirectAiClient, 'generate'>;
export type V2GenerateRaw = (prompt: string) => Promise<string>;

/**
 * Adapts the existing V1 BYOK key pool and transport to the V2 raw-text callback.
 * Key identifiers and owner identity are supplied only in the V1 execution context.
 */
export function createV1ByokGenerateRaw(
  byok: StudioByokContext,
  client: V1GenerateClient = new DirectAiClient(),
  runtime?: DirectAiClientRuntimeOptions,
): V2GenerateRaw {
  const s1S5PolicyEnabled = byok.s1S5Policy === true;
  let pool = byok.poolManager ?? getOrCreateStandaloneSessionPool(byok, runtime);

  if (s1S5PolicyEnabled) {
    const stage = byok.s1S5Stage;
    if (!stage || ![1, 2, 3, 4, 5].includes(stage)) {
      throw new AiClientError({
        code: 'INVALID_REQUEST',
        statusCode: 400,
        provider: byok.providerId,
        message: 'S1-S5 policy requires an explicit stage number (1-5).',
      });
    }

    const suppliedPoolIsFailFast =
      (pool as unknown as { failFast?: boolean }).failFast === true;
    if (!suppliedPoolIsFailFast) {
      // Rebuild the pool with fail-fast semantics while retaining every configured
      // key's identity, provider, label, masked value, and API base URL.
      const existingKeys = pool.getKeys().map((key) => ({
        ...key,
        providerLabel: null,
        updatedAt: new Date().toISOString(),
        lastTestedAt: null,
        connectionStatus: 'connected' as const,
      })) as unknown as PublicApiKeyMetadata[];
      const policyContext = {
        ...byok,
        poolKeys: byok.poolKeys?.length ? byok.poolKeys : existingKeys,
        s1S5Policy: true,
      };
      pool = getOrCreateStandaloneSessionPool(policyContext, runtime);
      pool.beginNewGeneration();
      byok.poolManager = pool;
    }
  }

  const callBudget = s1S5PolicyEnabled ? ensureStudioS1S5CallBudget(byok) : null;
  const resolvePolicyMaxTokens = (): number => {
    const stage = byok.s1S5Stage;
    const stageTokenLimit = stage === 1 ? 8_192 : 16_384;
    const modelDefinition: ModelDefinition = resolveProviderModel(
      byok.providerId,
      byok.modelId,
      byok.discoveredModels,
    );
    const modelOutputLimit = modelDefinition.capabilities.maxOutputTokensLimit > 0
      ? modelDefinition.capabilities.maxOutputTokensLimit
      : modelDefinition.capabilities.defaultMaxTokens;
    return Math.max(1, Math.min(stageTokenLimit, modelOutputLimit || stageTokenLimit));
  };

  return async (prompt: string): Promise<string> => {
    const result = await pool.executeRequest(
      async ({ key, signal, responseStartTimeoutMs, overallTimeoutMs, onResponseStart }) => {
        const context: ClientGenerationExecutionContext = {
          keyId: key.keyId,
          keyName: key.keyName,
          ownerUid: key.userId,
          provider: key.provider,
          modelId: byok.modelId,
          apiBaseUrl: key.apiBaseUrl ?? byok.apiBaseUrl ?? null,
          discoveredModels: byok.discoveredModels,
          signal,
          preserveVaultStatus: true,
        };
        const request: DirectAiGenerateRequest = {
          userPrompt: prompt,
          responseFormat: 'text',
          ...(s1S5PolicyEnabled ? { maxTokens: resolvePolicyMaxTokens(), hardDeadlineMs: 180_000 } : {}),
          stream: false,
          signal,
          responseStartTimeoutMs,
          overallTimeoutMs,
          onResponseStart,
          preserveVaultStatus: true,
          operationLabel: s1S5PolicyEnabled
            ? `Story Pipeline V2 Stage ${byok.s1S5Stage} (S${byok.s1S5Stage})`
            : 'Story Pipeline V2',
        };
        if (callBudget) {
          if (!Number.isSafeInteger(callBudget.used) || callBudget.used < 0) {
            throw new AiClientError({
              code: 'INVALID_REQUEST',
              statusCode: 400,
              provider: byok.providerId,
              message: 'S1-S5 shared call-budget state is invalid; refusing network dispatch.',
            });
          }
          if (callBudget.used >= STUDIO_S1S5_CALL_LIMIT) {
            throw new AiClientError({
              code: 'INVALID_REQUEST',
              statusCode: 429,
              provider: byok.providerId,
              message: `S1-S5 shared call cap reached (${STUDIO_S1S5_CALL_LIMIT}/${STUDIO_S1S5_CALL_LIMIT}); call blocked before network dispatch.`,
            });
          }
          // Increment synchronously immediately before dispatch so all stage callbacks
          // sharing this context consume one common 20-call allowance.
          callBudget.used += 1;
        }
        return client.generate(request, context, runtime);
      },
      {
        signal: byok.signal,
        statusMessage: 'Story Pipeline V2 request active',
      },
    );

    return result.text;
  };
}

/** Binds a prompt to the no-argument callback used by Stage 1 Call A. */
export function createStage1NoArgGenerateRaw(
  generateRaw: V2GenerateRaw,
  prompt: string,
): () => Promise<string> {
  return () => generateRaw(prompt);
}

export type StagePromptValidationResult<T> =
  | { success: true; data: T; diagnostics: [] }
  | { success: false; diagnostics: Array<{ message: string }> };

/** Runs a Stage 3/4 prompt through the raw adapter and its existing validator. */
export async function generateAndValidateStagePrompt<T>(
  prompt: string,
  generateRaw: V2GenerateRaw,
  validate: (raw: string) => StagePromptValidationResult<T>,
): Promise<T> {
  const result = validate(await generateRaw(prompt));
  if (!result.success) {
    throw new Error(result.diagnostics.map((diagnostic) => diagnostic.message).join(' '));
  }
  return result.data;
}
