import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiKeyPoolManager } from '../../core/ai/apiKeyPoolManager';
import type { PublicApiKeyMetadata } from '../../core/apiManager';
import { DirectAiClient, type DirectAiGenerateRequest } from '../../core/ai/DirectAiClient';
import { AiClientError } from '../../core/ai/errors';
import type { AiGenerationResult, ClientGenerationExecutionContext } from '../../core/ai/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { ModelDefinition } from '../../core/ai/types';
import {
  createStage1NoArgGenerateRaw,
  createV1ByokGenerateRaw,
  generateAndValidateStagePrompt,
  naturalizeV2Stage4DialogueJson,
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


test('S1-S5 policy OFF preserves the existing raw adapter request and pool', async () => {
  const byok = makeByok();
  let receivedRequest: DirectAiGenerateRequest | undefined;
  const client = mockClient(async (request) => {
    receivedRequest = request;
    return makeResult('policy-off raw text');
  });

  const generateRaw = createV1ByokGenerateRaw(byok, client);
  assert.equal(await generateRaw('legacy prompt'), 'policy-off raw text');
  assert.equal(receivedRequest?.stream, false);
  assert.equal(receivedRequest?.maxTokens, undefined);
  assert.equal(receivedRequest?.hardDeadlineMs, undefined);
  assert.equal(receivedRequest?.operationLabel, 'Story Pipeline V2');
  assert.equal(byok.s1S5CallBudget, undefined);
});

test('S1-S5 policy ON retains a failover-enabled pool and applies S1 request limits', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 1;
  let receivedRequest: DirectAiGenerateRequest | undefined;
  let receivedContext: ClientGenerationExecutionContext | undefined;
  const client = mockClient(async (request, context) => {
    receivedRequest = request;
    receivedContext = context;
    return makeResult('  intact raw S1 response  ');
  });

  const generateRaw = createV1ByokGenerateRaw(byok, client);
  assert.equal(await generateRaw('S1 prompt'), '  intact raw S1 response  ');
  assert.equal(receivedRequest?.stream, false);
  assert.equal(receivedRequest?.maxTokens, 8_192);
  assert.equal(receivedRequest?.hardDeadlineMs, 180_000);
  assert.match(receivedRequest?.operationLabel ?? '', /Stage 1.*S1/);
  assert.equal(receivedContext?.keyId, 'key_v2_adapter_test');
  assert.equal((byok.poolManager as unknown as { failFast?: boolean }).failFast, false);
  assert.equal(byok.s1S5FailoverPolicy, true);
  assert.equal(byok.s1S5CallBudget?.used, 1);
});


function makeTwoKeyS1S5Byok(): StudioByokContext {
  const byok = makeByok();
  byok.poolManager = undefined;
  byok.keyId = 'key_v2_failover_1';
  byok.keyName = 'Key 1';
  byok.s1S5Policy = true;
  byok.s1S5Stage = 2;
  byok.poolKeys = [1, 2].map((number): PublicApiKeyMetadata => ({
    keyId: `key_v2_failover_${number}`,
    userId: 'owner_v2_failover_test',
    provider: 'Gemini',
    providerLabel: null,
    label: `Key ${number}`,
    maskedApiKey: '••••test',
    apiBaseUrl: null,
    createdAt: `2026-01-0${number}T00:00:00.000Z`,
    updatedAt: `2026-01-0${number}T00:00:00.000Z`,
    lastTestedAt: null,
    connectionStatus: 'connected',
  }));
  return byok;
}

test('App V2 S1-S5 rotates Key 1 to Key 2 after insufficient credits', async () => {
  const byok = makeTwoKeyS1S5Byok();
  const attemptedKeys: string[] = [];
  const client = mockClient(async (_request, context) => {
    attemptedKeys.push(context.keyId);
    if (context.keyId === 'key_v2_failover_1') {
      throw new AiClientError({
        code: 'INSUFFICIENT_CREDITS',
        statusCode: 402,
        httpStatus: 402,
        provider: 'Gemini',
        retryable: false,
        message: 'Key 1 has insufficient credits',
      });
    }
    return makeResult('Key 2 succeeded');
  });

  assert.equal(await createV1ByokGenerateRaw(byok, client)('S1-S5 failover prompt'), 'Key 2 succeeded');
  assert.deepEqual(attemptedKeys, ['key_v2_failover_1', 'key_v2_failover_2']);
  assert.equal(byok.s1S5CallBudget?.used, 2);
});

test('App V2 S1-S5 rotates Key 1 to Key 2 after HTTP 429', async () => {
  const byok = makeTwoKeyS1S5Byok();
  const attemptedKeys: string[] = [];
  const client = mockClient(async (_request, context) => {
    attemptedKeys.push(context.keyId);
    if (context.keyId === 'key_v2_failover_1') {
      throw new AiClientError({
        code: 'PROVIDER_RATE_LIMITED',
        statusCode: 429,
        httpStatus: 429,
        provider: 'Gemini',
        retryable: true,
        message: 'Key 1 rate limited',
      });
    }
    return makeResult('Key 2 succeeded after 429');
  });

  assert.equal(await createV1ByokGenerateRaw(byok, client)('S1-S5 429 prompt'), 'Key 2 succeeded after 429');
  assert.deepEqual(attemptedKeys, ['key_v2_failover_1', 'key_v2_failover_2']);
  assert.equal(byok.s1S5CallBudget?.used, 2);
});

test('App V2 S1-S5 retries a transient failure proven to occur before dispatch', async () => {
  const byok = makeTwoKeyS1S5Byok();
  const attemptedKeys: string[] = [];
  const client = mockClient(async (_request, context) => {
    attemptedKeys.push(context.keyId);
    if (attemptedKeys.length === 1) {
      const error = new AiClientError({
        code: 'PROVIDER_UNAVAILABLE',
        statusCode: 502,
        httpStatus: 502,
        provider: 'Gemini',
        retryable: true,
        message: 'Transient connection failure before dispatch',
      });
      Object.defineProperty(error, 'requestDispatched', { value: false });
      throw error;
    }
    return makeResult('Recovered after safe retry');
  });

  assert.equal(await createV1ByokGenerateRaw(byok, client)('S1-S5 transient prompt'), 'Recovered after safe retry');
  assert.deepEqual(attemptedKeys, ['key_v2_failover_1', 'key_v2_failover_1']);
  assert.equal(byok.s1S5CallBudget?.used, 2);
});

for (const stage of [2, 3, 4, 5] as const) {
  test(`S1-S5 policy uses 16384 tokens for Stage ${stage}`, async () => {
    const byok = makeByok();
    byok.s1S5Policy = true;
    byok.s1S5Stage = stage;
    let receivedRequest: DirectAiGenerateRequest | undefined;
    const client = mockClient(async (request) => {
      receivedRequest = request;
      return makeResult(`stage ${stage}`);
    });

    assert.equal(await createV1ByokGenerateRaw(byok, client)(`S${stage} prompt`), `stage ${stage}`);
    assert.equal(receivedRequest?.maxTokens, 16_384);
    assert.equal(receivedRequest?.hardDeadlineMs, 180_000);
    assert.match(receivedRequest?.operationLabel ?? '', new RegExp(`Stage ${stage}.*S${stage}`));
  });
}

test('S1-S5 token budget clamps to the selected model output limit', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 3;
  byok.providerId = 'Custom';
  byok.modelId = 'limited-test-model';
  byok.poolManager = undefined;
  const limitedModel: ModelDefinition = {
    provider: 'Custom',
    modelId: 'limited-test-model',
    displayName: 'Gemini Test Limited',
    capabilities: {
      supportsSystemInstruction: true,
      supportsStreaming: true,
      supportsTemperature: true,
      supportsMaxTokens: true,
      usesMaxCompletionTokens: false,
      supportsJsonOutput: true,
      supportsStructuredSchema: true,
      supportsThinkingLevel: false,
      supportsMultimodal: true,
      defaultMaxTokens: 2_048,
      maxOutputTokensLimit: 4_096,
    },
  };
  byok.discoveredModels = [limitedModel];
  let receivedRequest: DirectAiGenerateRequest | undefined;
  const client = mockClient(async (request) => {
    receivedRequest = request;
    return makeResult('clamped');
  });

  await createV1ByokGenerateRaw(byok, client)('limited model prompt');
  assert.equal(receivedRequest?.maxTokens, 4_096);
});

test('S1-S5 raw adapter continues past 20 and tracks every dispatch', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 2;
  let attempts = 0;
  const client = mockClient(async () => {
    attempts += 1;
    return makeResult('budgeted');
  });
  const generateRaw = createV1ByokGenerateRaw(byok, client);

  for (let call = 0; call < 25; call += 1) {
    assert.equal(await generateRaw(`prompt ${call + 1}`), 'budgeted');
  }
  assert.equal(attempts, 25);
  assert.equal(byok.s1S5CallBudget?.used, 25);
  assert.equal(await generateRaw('call 26'), 'budgeted');
  assert.equal(attempts, 26);
  assert.equal(byok.s1S5CallBudget?.used, 26);
});

test('Stage 1 and Stage 3/4 caller wrappers retain the same shared policy counter', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 1;
  let attempts = 0;
  const client = mockClient(async (request) => {
    attempts += 1;
    if (attempts === 2) stage3MaxTokens = request.maxTokens;
    return makeResult(`raw ${attempts}`);
  });
  const generateRaw = createV1ByokGenerateRaw(byok, client);
  const stage1Call = createStage1NoArgGenerateRaw(generateRaw, 'Stage 1');
  assert.equal(await stage1Call(), 'raw 1');

  byok.s1S5Stage = 3;
  let stage3MaxTokens: number | undefined;
  const validated = await generateAndValidateStagePrompt(
    'Stage 3',
    generateRaw,
    (raw) => ({ success: true as const, data: raw, diagnostics: [] as [] }),
  );
  assert.equal(validated, 'raw 2');
  assert.equal(byok.s1S5CallBudget?.used, 2);
  assert.equal(stage3MaxTokens, 16_384);
  assert.equal(attempts, 2);
});

test('V2 Stage 4 adds the production Burmese instruction and naturalizes only dialogue lines', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 4;
  let requestPrompt = '';
  const response = JSON.stringify({
    chapterNumber: 1,
    scenes: [{ id: 'S01', dialogue: [{ speakerId: 'CHR_01', line: 'မူရင်းလိုင်း' }] }],
  });
  const client = mockClient(async (request) => {
    requestPrompt = request.userPrompt;
    return makeResult(response);
  });
  const result = await createV1ByokGenerateRaw(byok, client)('Stage 4 prompt');
  assert.match(requestPrompt, /CHARACTER NAME & LANGUAGE CONTRACT/);
  assert.match(requestPrompt, /NATURAL BURMESE/);
  const parsed = JSON.parse(result);
  assert.equal(parsed.scenes[0].dialogue[0].line, 'မူရင်းလိုင်း');
});

test('V2 Stage 5 keeps approved Stage 4 dialogue instruction-free and exact', async () => {
  const byok = makeByok();
  byok.s1S5Policy = true;
  byok.s1S5Stage = 5;
  let requestPrompt = '';
  const client = mockClient(async (request) => {
    requestPrompt = request.userPrompt;
    return makeResult('unchanged Stage 5 output');
  });
  assert.equal(await createV1ByokGenerateRaw(byok, client)('Stage 5 prompt'), 'unchanged Stage 5 output');
  assert.match(requestPrompt, /CHARACTER NAME & LANGUAGE CONTRACT/);
  assert.doesNotMatch(requestPrompt, /NATURAL BURMESE/);
});

test('Stage 4 JSON naturalizer changes only dialogue line fields and preserves malformed responses', async () => {
  const raw = JSON.stringify({
    scenes: [{ action: 'Aye opens the door.', dialogue: [{ line: 'original' }] }],
  });
  const normalized = await naturalizeV2Stage4DialogueJson(raw, async (line) => `natural:${line}`);
  const parsed = JSON.parse(normalized);
  assert.equal(parsed.scenes[0].action, 'Aye opens the door.');
  assert.equal(parsed.scenes[0].dialogue[0].line, 'natural:original');
  assert.equal(await naturalizeV2Stage4DialogueJson('not json', async (line) => line), 'not json');
});


test('standalone V2 pool reports all four sequential rotations through onPoolEvent', async () => {
  const byok = makeTwoKeyS1S5Byok();
  byok.poolKeys = [1, 2, 3, 4].map((number): PublicApiKeyMetadata => ({
    keyId: 'key_v2_failover_' + number,
    userId: 'owner_v2_failover_test',
    provider: 'Gemini',
    providerLabel: null,
    label: 'Key ' + number,
    maskedApiKey: '••••test',
    apiBaseUrl: null,
    createdAt: '2026-01-0' + number + 'T00:00:00.000Z',
    updatedAt: '2026-01-0' + number + 'T00:00:00.000Z',
    lastTestedAt: null,
    connectionStatus: 'connected',
  }));
  const events: string[] = [];
  const client = mockClient(async (_request, context) => {
    if (context.keyId !== 'key_v2_failover_4') {
      throw new AiClientError({ code: 'INVALID_API_KEY', statusCode: 401, httpStatus: 401, provider: 'Gemini', message: 'unauthorized' });
    }
    return makeResult('Key 4 succeeded');
  });
  const generateRaw = createV1ByokGenerateRaw(byok, { client, onPoolEvent: (event) => {
    if (event.type === 'key_rotated') events.push(event.fromKeyName + '>' + event.toKeyName);
  } });
  assert.equal(await generateRaw('four key prompt'), 'Key 4 succeeded');
  assert.deepEqual(events, ['Key 1>Key 2', 'Key 2>Key 3', 'Key 3>Key 4']);
  generateRaw.dispose?.();
});

test('reused pool manager does not retain or duplicate per-run telemetry listeners', async () => {
  const byok = makeTwoKeyS1S5Byok();
  const keys = [1, 2, 3, 4].map((number): PublicApiKeyMetadata => ({
    keyId: 'key_v2_failover_' + number,
    userId: 'owner_v2_failover_test',
    provider: 'Gemini',
    providerLabel: null,
    label: 'Key ' + number,
    maskedApiKey: '••••test',
    apiBaseUrl: null,
    createdAt: '2026-01-0' + number + 'T00:00:00.000Z',
    updatedAt: '2026-01-0' + number + 'T00:00:00.000Z',
    lastTestedAt: null,
    connectionStatus: 'connected',
  }));
  byok.poolKeys = keys;
  byok.poolManager = new ApiKeyPoolManager({ provider: 'Gemini', initialKeys: keys });
  let activeRun = 1;
  const client = mockClient(async (_request, context) => {
    const shouldFail = activeRun === 1
      ? context.keyId === 'key_v2_failover_1'
      : context.keyId === 'key_v2_failover_2';
    if (shouldFail) {
      throw new AiClientError({ code: 'INVALID_API_KEY', statusCode: 401, httpStatus: 401, provider: 'Gemini', message: 'unauthorized' });
    }
    return makeResult('reused pool response');
  });
  const firstEvents: string[] = [];
  const first = createV1ByokGenerateRaw(byok, { client, onPoolEvent: (event) => {
    if (event.type === 'key_rotated') firstEvents.push(event.fromKeyName + '>' + event.toKeyName);
  } });
  await first('run one');
  first.dispose?.();
  byok.poolManager.beginNewGeneration();
  activeRun = 2;
  const secondEvents: string[] = [];
  const second = createV1ByokGenerateRaw(byok, { client, onPoolEvent: (event) => {
    if (event.type === 'key_rotated') secondEvents.push(event.fromKeyName + '>' + event.toKeyName);
  } });
  await second('run two');
  second.dispose?.();
  assert.deepEqual(firstEvents, ['Key 1>Key 2']);
  assert.deepEqual(secondEvents, ['Key 2>Key 3']);
});
