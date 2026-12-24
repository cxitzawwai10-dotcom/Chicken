import {
  getOrCreateStandaloneSessionPool,
  type StudioByokContext,
} from '../../core/ai/studioAiClient';
import {
  DirectAiClient,
  type DirectAiClientRuntimeOptions,
  type DirectAiGenerateRequest,
} from '../../core/ai/DirectAiClient';
import type { ClientGenerationExecutionContext } from '../../core/ai/types';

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
  const pool = byok.poolManager ?? getOrCreateStandaloneSessionPool(byok, runtime);

  return async (prompt: string): Promise<string> => {
    const result = await pool.executeRequest(
      ({ key, signal, responseStartTimeoutMs, overallTimeoutMs, onResponseStart }) => {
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
          stream: false,
          signal,
          responseStartTimeoutMs,
          overallTimeoutMs,
          onResponseStart,
          preserveVaultStatus: true,
          operationLabel: 'Story Pipeline V2',
        };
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
