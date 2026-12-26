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
import { buildV2BurmesePromptInstructions, naturalizeV2DialogueLine } from './v2ProductionInfra';

export type V1GenerateClient = Pick<DirectAiClient, 'generate'>;
export type V2GenerateRaw = ((prompt: string) => Promise<string>) & { dispose?: () => void };

export interface V1ByokGenerateRawOptions {
  onPoolEvent?: (event: import('../../core/ai/apiKeyPoolManager').WorkflowPoolEvent) => void;
  /** Optional transport injection for deterministic adapter tests. */
  client?: V1GenerateClient;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Naturalizes only generated, not-yet-approved Stage 4 dialogue fields. */
export async function naturalizeV2Stage4DialogueJson(
  raw: string,
  naturalizeLine: (line: string) => Promise<string> = naturalizeV2DialogueLine,
): Promise<string> {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) return raw;
    try { parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)); } catch { return raw; }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.scenes)) return raw;
  for (const scene of parsed.scenes) {
    if (!isRecord(scene) || !Array.isArray(scene.dialogue)) continue;
    for (const line of scene.dialogue) {
      if (isRecord(line) && typeof line.line === 'string') line.line = await naturalizeLine(line.line);
    }
  }
  return JSON.stringify(parsed);
}

/**
 * Adapts the existing V1 BYOK key pool and transport to the V2 raw-text callback.
 * Key identifiers and owner identity are supplied only in the V1 execution context.
 */
export function createV1ByokGenerateRaw(
  byok: StudioByokContext,
  clientOrOptions: V1GenerateClient | V1ByokGenerateRawOptions = new DirectAiClient(),
  runtime?: DirectAiClientRuntimeOptions,
): V2GenerateRaw {
  const hasClient = typeof (clientOrOptions as V1GenerateClient).generate === 'function';
  const options = hasClient ? {} : clientOrOptions as V1ByokGenerateRawOptions;
  const client = hasClient ? clientOrOptions as V1GenerateClient : options.client ?? new DirectAiClient();
  const s1S5PolicyEnabled = byok.s1S5Policy === true;
  if (s1S5PolicyEnabled) byok.s1S5FailoverPolicy = true;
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
    if (suppliedPoolIsFailFast) {
      // Replace only a legacy fail-fast pool with the S1-S5 failover-enabled policy,
      // retaining every configured key's identity, provider, label, masked value, and API base URL.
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
  const unsubscribePoolEvents = options.onPoolEvent ? pool.subscribeEvents(options.onPoolEvent) : undefined;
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

  const generateRaw: V2GenerateRaw = async (prompt: string): Promise<string> => {
    const stage = byok.s1S5Stage;
    let effectivePrompt = prompt;
    if (s1S5PolicyEnabled && stage && [1, 2, 3, 4, 5].includes(stage)) {
      const instructions = await buildV2BurmesePromptInstructions();
      effectivePrompt = [prompt, instructions.characterEnglishCore, ...(stage === 4 ? [instructions.spokenDialogue] : [])].join('\\n\\n');
    }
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
          userPrompt: effectivePrompt,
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
              // This is a local policy rejection, not a provider HTTP 429.
              statusCode: 400,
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

    return s1S5PolicyEnabled && stage === 4
      ? naturalizeV2Stage4DialogueJson(result.text)
      : result.text;
  };
  generateRaw.dispose = () => { unsubscribePoolEvents?.(); };
  return generateRaw;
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
