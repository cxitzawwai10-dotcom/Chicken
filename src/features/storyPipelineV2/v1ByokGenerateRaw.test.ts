import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiKeyPoolManager } from '../../core/ai/apiKeyPoolManager';
import { DirectAiClient, type DirectAiGenerateRequest } from '../../core/ai/DirectAiClient';
import { AiClientError } from '../../core/ai/errors';
import type { AiGenerationResult, ClientGenerationExecutionContext } from '../../core/ai/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import {
  createStage1NoArgGenerateRaw,
  createV1ByokGenerateRaw,
  generateAndValidateStagePrompt,
  type V1GenerateClient,
} from './v1ByokGenerateRaw';

function makeResult(text: string): AiGenerationResult {
  return {
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    modelDisplayName: 'Gemini Test',
    text,
    finishReason: 'stop',
    usage: {} as AiGenerationResult['usage'],
    latencyMs: 1,
  };
}

function makeByok(signal?: AbortSignal): StudioByokContext {
  const poolManager = new ApiKeyPoolManager({
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    initialKeys: [{
      keyId: 'key_v2_adapter_test',
      userId: 'owner_v2_adapter_test',
      provider: 'Gemini',
      providerLabel: null,
      label: 'Adapter Test Key',
      maskedApiKey: '••••test',
      apiBaseUrl: null,
      connectionStatus: 'connected',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      lastTestedAt: '2026-01-01T00:00:00.000Z',
    }],
    publishToGlobalStore: false,
  });

  return {
    keyId: 'key_v2_adapter_test',
    ownerUid: 'owner_v2_adapter_test',
    providerId: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    signal,
    poolManager,
    publishToGlobalStore: false,
  };
}

function mockClient(
  implementation: (
    request: DirectAiGenerateRequest,
    context: ClientGenerationExecutionContext,
  ) => Promise<AiGenerationResult>,
): V1GenerateClient {
  return {
    generate: implementation as DirectAiClient['generate'],
  };
}

test('V1 BYOK adapter returns DirectAiClient result.text in TEXT mode', async () => {
  let receivedPrompt = '';
  let receivedContext: ClientGenerationExecutionContext | undefined;
  let receivedRequest: DirectAiGenerateRequest | undefined;
  const client = mockClient(async (request, context) => {
    receivedPrompt = request.userPrompt;
    receivedContext = context;
    receivedRequest = request;
    return makeResult('raw provider text');
  });

  const generateRaw = createV1ByokGenerateRaw(makeByok(), client);
  assert.equal(await generateRaw('Stage prompt only'), 'raw provider text');
  assert.equal(receivedPrompt, 'Stage prompt only');
  assert.equal(receivedRequest?.responseFormat, 'text');
  assert.equal(receivedRequest?.stream, false);
  assert.equal(receivedContext?.keyId, 'key_v2_adapter_test');
  assert.equal(receivedContext?.ownerUid, 'owner_v2_adapter_test');
  assert.equal(receivedPrompt.includes('key_v2_adapter_test'), false);
  assert.equal(receivedPrompt.includes('owner_v2_adapter_test'), false);
});

test('V1 BYOK adapter propagates AbortSignal into the transport attempt', async () => {
  const controller = new AbortController();
  let transportSignal: AbortSignal | undefined;
  const client = mockClient((request) => {
    transportSignal = request.signal;
    return new Promise<AiGenerationResult>((_resolve, reject) => {
      if (request.signal?.aborted) {
        reject(new Error('transport aborted'));
        return;
      }
      request.signal?.addEventListener('abort', () => reject(new Error('transport aborted')), { once: true });
    });
  });

  const pending = createV1ByokGenerateRaw(makeByok(controller.signal), client)('Abort this request');
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  controller.abort();
  await assert.rejects(pending, /transport aborted|cancelled/i);
  assert.ok(transportSignal);
  assert.equal(transportSignal?.aborted, true);
});

test('V1 BYOK adapter preserves AiClientError fields and cause through the V1 pool', async () => {
  const invalidRequest = new AiClientError({
    code: 'INVALID_REQUEST',
    statusCode: 400,
    httpStatus: 400,
    provider: 'Gemini',
    retryable: false,
    message: 'Provider rejected the request',
  });
  const invalidRequestClient = mockClient(async () => {
    throw invalidRequest;
  });

  await assert.rejects(
    createV1ByokGenerateRaw(makeByok(), invalidRequestClient)('Invalid request'),
    (error: unknown) => {
      assert.ok(error instanceof AiClientError);
      assert.equal(error.code, 'INVALID_REQUEST');
      assert.equal(error.statusCode, 400);
      assert.equal(error.httpStatus, 400);
      assert.equal(error.provider, 'Gemini');
      assert.equal(error.retryable, false);
      assert.equal(error.retryAfterMs, undefined);
      assert.equal(error.timedOutPhase, undefined);
      assert.equal(error.message, 'Provider rejected the request');
      assert.ok(error.errorDetails);
      return true;
    },
  );

  const cause = new Error('provider transport root cause');
  const transportError = new AiClientError({
    code: 'PROVIDER_UNAVAILABLE',
    statusCode: 502,
    httpStatus: 502,
    provider: 'Gemini',
    retryable: false,
    retryAfterMs: 1_500,
    timedOutPhase: 'overall',
    message: 'Provider transport failed',
  });
  Object.defineProperty(transportError, 'cause', { value: cause, configurable: true });
  const transportClient = mockClient(async () => {
    throw transportError;
  });

  await assert.rejects(
    createV1ByokGenerateRaw(makeByok(), transportClient)('Transport failure'),
    (error: unknown) => {
      assert.ok(error instanceof AiClientError);
      assert.equal(error.code, 'PROVIDER_UNAVAILABLE');
      assert.equal(error.statusCode, 502);
      assert.equal(error.httpStatus, 502);
      assert.equal(error.provider, 'Gemini');
      assert.equal(error.retryable, false);
      assert.equal(error.retryAfterMs, 1_500);
      assert.equal(error.timedOutPhase, 'overall');
      assert.equal(error.message, 'Provider transport failed');
      assert.equal((error as Error & { cause?: unknown }).cause, cause);
      return true;
    },
  );
});

test('V1 BYOK adapter adds no retry loop around a non-retryable provider error', async () => {
  let attempts = 0;
  const client = mockClient(async () => {
    attempts += 1;
    throw new AiClientError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      provider: 'Gemini',
      retryable: false,
      message: 'Do not retry this request',
    });
  });

  await assert.rejects(
    createV1ByokGenerateRaw(makeByok(), client)('Single attempt'),
    (error: unknown) => error instanceof AiClientError && error.code === 'INVALID_REQUEST',
  );
  assert.equal(attempts, 1);
});

test('Stage 1 no-argument helper binds the selected prompt without changing it', async () => {
  const prompts: string[] = [];
  const generateRaw = async (prompt: string) => {
    prompts.push(prompt);
    return 'stage 1 response';
  };
  const stage1Call = createStage1NoArgGenerateRaw(generateRaw, 'selected Stage 1 prompt');

  assert.equal(await stage1Call(), 'stage 1 response');
  assert.deepEqual(prompts, ['selected Stage 1 prompt']);
});

test('Stage 3/4 helper returns validated data and blocks failed validation', async () => {
  const generateRaw = async (prompt: string) => `raw:${prompt}`;
  const data = await generateAndValidateStagePrompt(
    'Stage 3 prompt',
    generateRaw,
    (raw) => ({ success: true as const, data: raw, diagnostics: [] as [] }),
  );
  assert.equal(data, 'raw:Stage 3 prompt');

  await assert.rejects(
    generateAndValidateStagePrompt(
      'Stage 4 prompt',
      generateRaw,
      () => ({ success: false as const, diagnostics: [{ message: 'Stage 4 schema invalid' }] }),
    ),
    /Stage 4 schema invalid/,
  );
});
