import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearActiveAiSelection,
  clearCachedDiscoveredModelsForKey,
  getActiveAiSelection,
  getServerGatewayEnabled,
  getCachedDiscoveredModelsForKey,
  reconcileActiveAiSelection,
  setActiveAiSelection,
  setServerGatewayEnabled,
  setActiveModelForCurrentSelection,
  setCachedDiscoveredModelsForKey,
  subscribeActiveAiSelection,
} from './activeSelectionStore';
import { DirectAiClient, buildStructuredJsonResponseMetadata, parseStructuredJsonText } from './DirectAiClient';
import { activateLocalSession, clearNativeLocalSession, setActiveBrowserLocalSessionOwnerUid } from '../localSession';
import type { NativeDeviceIdentityPlugin } from '../NativeDeviceIdentityPlugin';
import { AiClientError, scrubSecretsFromText } from './errors';
import {
  getProviderModelsCatalog,
  inferCapabilitiesForDiscoveredModel,
  resolveProviderModel,
} from './models';
import {
  resetNativeBridgeActiveOwnerStateForTests,
  setNativeBridgeActiveOwnerState,
  type NativeAiHttpCancelRequest,
  type NativeAiHttpPlugin,
  type NativeAiHttpRequest,
} from './NativeAiHttpPlugin';
import { executeNativeBridgeHttpRequest } from './providers/nativeBridgeHelper';
import {
  analyzeAnimationReferenceImagesDirect,
  attachByokPayload,
  buildByokHeaders,
  buildStoryArchitectureDirect,
  convertChapterToScenesDirect,
  buildBurmeseSpokenDialogueInstruction,
  assertStage7ScenePayload,
  loadSpokenDialogueLanguagePack,
  resetSpokenDialogueLanguagePackForTests,
  naturalizeBurmeseDialogueLine,
  BOUNDED_CAUSAL_RESOLUTION_CONTRACT,
  createDirectClientPipelineGenerators,
  createStudioPoolManager,
  generateNovelPartWithValidationDirect,
  generateShotsForSceneDirect,
  generateStoryConceptDirect,
  generateStoryIdeasDirect,
  assertStoryInputQualityGate,
  resolveBlueprintOutputTokenBudget,
  interpretStoryInputDirect,
  refineShotPromptsDirect,
  requireStudioByokContext,
} from './studioAiClient';
import {
  runCinematicProductionPipeline,
  runNovelCreationPipeline,
  type ProductionControlSignal,
} from '../autoPipeline';
import { runV5BlueprintAndChaptersSequentially } from '../testHelpers';
import { createEmptyProject } from '../studioEngine';
import type { PublicApiKeyMetadata } from '../apiManager';
import { createStudioPoolManager as createStudioSessionPoolManager } from './studioAiSession';
import type { StoryIdeaItem } from '../types';
import type { SceneRecord, ShotRecord } from '../types';

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('Final Output Burmese dialogue uses language-pack spoken anchors and zero-token naturalization', () => {
  const pack = {
    packVersion: '1.0.0',
    proseNaturalizationRules: [
      { pattern: 'ကျွန်ုပ်', replacement: 'ငါ', flags: 'g' },
      { pattern: 'သင့်အား', replacement: 'နင့်ကို', flags: 'g' },
      { pattern: 'ဖြစ်ပွားခဲ့သည်', replacement: 'ဖြစ်သွားတယ်', flags: 'g' },
    ],
    categorizedGlossary: {},
    spokenDialogueExamples: {
      comedy: ['ဟာ… နင်ပြောတာ တကယ်ကြီးလား။'],
      drama: ['ဒီတစ်ခါတော့ ငါ့ကို ယုံပေးပါနော်။'],
    },
  };
  const instruction = buildBurmeseSpokenDialogueInstruction(pack);
  assert.match(instruction, /စကားပြောဟန်/u);
  assert.match(instruction, /ဟာ… နင်ပြောတာ တကယ်ကြီးလား။/u);
  assert.match(instruction, /voice_direction/u);
  assert.match(instruction, /clean canonical English/u);
  assert.equal(
    naturalizeBurmeseDialogueLine('မေသူဇာ: ကျွန်ုပ် သင့်အား ကူညီမည်ဟု ပြောခဲ့သည်။', pack),
    'မေသူဇာ: ငါ နင့်ကို ကူညီမည်ဟု ပြောခဲ့သည်။'
  );
  assert.equal(naturalizeBurmeseDialogueLine('The camera slowly moves forward.', pack), 'The camera slowly moves forward.');
});

test('Blueprint output budget is explicit and clamped to the active model output limit', () => {
  const custom = resolveProviderModel('Custom', 'claude-haiku-5.5');
  assert.equal(resolveBlueprintOutputTokenBudget(custom), 16_384);
  const constrained = {
    ...custom,
    capabilities: { ...custom.capabilities, maxOutputTokensLimit: 8_192 },
  };
  assert.equal(resolveBlueprintOutputTokenBudget(constrained), 8_192);
});

test('structured JSON rejects length-truncated responses and preserves finish_reason diagnostics', () => {
  assert.throws(
    () => parseStructuredJsonText('{"chapter_outlines":[{"key_events":["cut off', 'Custom', [], 'length'),
    (error: unknown) => error instanceof AiClientError && /truncated JSON.*finish_reason=length/.test(error.message) && /first 500 chars:/.test(error.message)
  );
  assert.throws(
    () => parseStructuredJsonText('{"chapter_outlines":[{"key_events":["cut off', 'Custom', [], 'stop'),
    (error: unknown) => error instanceof AiClientError && /malformed JSON.*finish_reason=stop/.test(error.message)
  );
});


test('structured JSON rejects MAX_TOKENS truncation but accepts missing finish reason', () => {
  assert.throws(
    () => parseStructuredJsonText('{"ok":true}', 'Custom', [], 'MAX_TOKENS'),
    (error: unknown) => error instanceof AiClientError && /truncated JSON.*finish_reason=MAX_TOKENS/.test(error.message)
  );
  assert.deepEqual(parseStructuredJsonText<{ ok: boolean }>('{"ok":true}', 'Custom'), { ok: true });
});

test('structured JSON root type guard follows ARRAY and OBJECT schemas', () => {
  const arrayGuard = buildStructuredJsonResponseMetadata('[{"scene_title":"Opening"}]', 'ARRAY', 'parsed');
  const objectGuard = buildStructuredJsonResponseMetadata('{"scenes":[]}', 'OBJECT', 'parsed');
  assert.equal(arrayGuard.responseType, 'ARRAY');
  assert.equal(arrayGuard.expectedType, 'ARRAY');
  assert.equal(arrayGuard.arrayLength, 1);
  assert.equal(objectGuard.responseType, 'OBJECT');
  assert.deepEqual(objectGuard.responseKeys, ['scenes']);
  assert.throws(
    () => parseStructuredJsonText('{"scenes":[]}', 'Custom', [], 'stop', 'ARRAY'),
    (error: unknown) => error instanceof AiClientError && /root type mismatch: expected ARRAY, received OBJECT/.test(error.message) && /responseKeys/.test(error.message)
  );
  assert.throws(
    () => parseStructuredJsonText('[{"scene_title":"Opening"}]', 'Custom', [], 'stop', 'OBJECT'),
    (error: unknown) => error instanceof AiClientError && /root type mismatch: expected OBJECT, received ARRAY/.test(error.message)
  );
});

test('Stage 7 scene diagnostics classify wrappers, empty arrays, missing fields, and Burmese dialogue safely', () => {
  const validScene = {
    scene_title: 'Opening', source_part_id: 'PART_001', location: 'Yangon',
    interior_or_exterior: 'INT', day_or_night: 'DAY', characters: [],
    action: 'A character enters.', dialogue: [{ character: 'CHAR_001', line: 'မင်္ဂလာပါ။' }],
    emotional_tone: 'Calm', scene_description: 'A quiet room.',
  };
  assert.doesNotThrow(() => assertStage7ScenePayload([validScene], 'Custom'), 'complete Scene[] with Burmese dialogue must pass');
  const valid = buildStructuredJsonResponseMetadata(JSON.stringify([validScene]), 'ARRAY', 'parsed');
  assert.equal(valid.responseType, 'ARRAY');
  assert.equal(valid.arrayLength, 1);
  assert.match(valid.sanitizedSnippet, /မင်္ဂလာပါ/u);

  for (const payload of [{ scenes: [validScene] }, { screenplay_scenes: [validScene] }, [], [{ scene_title: 'Opening' }]]) {
    assert.throws(
      () => assertStage7ScenePayload(payload, 'Custom'),
      (error: unknown) => error instanceof AiClientError &&
        /Stage 7 screenplay response rejected/.test(error.message) &&
        /parserStatus/.test(error.message) && /parserRejectionReason/.test(error.message)
    );
  }
  const missingDay = { ...validScene } as Record<string, unknown>;
  delete missingDay.day_or_night;
  assert.throws(() => assertStage7ScenePayload([missingDay], 'Custom'), (error: unknown) => error instanceof AiClientError && /day_or_night/.test(error.message));
  const missingInterior = { ...validScene, interior_or_exterior: undefined };
  assert.throws(() => assertStage7ScenePayload([missingInterior], 'Custom'), (error: unknown) => error instanceof AiClientError && /interior_or_exterior/.test(error.message));
});

test('structured JSON diagnostic snippets redact API keys and cap the snippet at 500 characters', () => {
  const secret = 'fm_stage7_secret_987654321';
  const raw = JSON.stringify([{ dialogue: [{ line: 'မြန်မာစကား ' + secret }] }]).padEnd(900, 'x');
  const metadata = buildStructuredJsonResponseMetadata(raw, 'ARRAY', 'rejected', 'test rejection', [secret]);
  assert.ok(metadata.sanitizedSnippet.length <= 500);
  assert.equal(metadata.sanitizedSnippet.includes(secret), false);
  assert.match(metadata.sanitizedSnippet, /REDACTED/);
});

test('structured JSON finish_reason length remains a hard-block with safe diagnostic metadata', () => {
  assert.throws(
    () => parseStructuredJsonText('[{"scene_title":"unfinished"', 'Custom', ['fm_truncation_secret_123456'], 'length', 'ARRAY'),
    (error: unknown) => error instanceof AiClientError &&
      /truncated JSON.*finish_reason=length/.test(error.message) &&
      /parserStatus/.test(error.message) &&
      !error.message.includes('fm_truncation_secret_123456')
  );
});

test('DirectAiClient orchestrates OpenAI, Gemini, Claude, and Custom OpenAI-compatible adapters via direct_fetch', async () => {
  const client = new DirectAiClient();

  // 1. OpenAI
  {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = mock.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      return makeJsonResponse({
        choices: [{ message: { content: '{"greeting":"မင်္ဂလာပါ"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    });
    const res = await client.generate(
      { userPrompt: 'Say hello', responseFormat: 'json' },
      { keyId: 'key_openai_1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      { transportMode: 'direct_fetch', ephemeralApiKey: 'sk-test-openai-secret-1234', fetchImpl }
    );
    assert.equal(capturedUrl, 'https://api.openai.com/v1/chat/completions');
    assert.equal(capturedHeaders.authorization, 'Bearer sk-test-openai-secret-1234');
    assert.equal(res.provider, 'OpenAI');
    assert.equal(res.modelId, 'gpt-6.2-sol');
    assert.equal(res.keyId, 'key_openai_1');
    assert.equal(res.usage.totalTokens, 15);
  }

  // 2. Gemini
  {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = mock.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      return makeJsonResponse({
        candidates: [{ content: { parts: [{ text: 'Gemini Burmese response' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, totalTokenCount: 12 },
      });
    });
    const res = await client.generate(
      { userPrompt: 'Write scene', thinkingLevel: 'LOW' },
      { keyId: 'key_gemini_1', provider: 'Gemini', modelId: 'gemini-4-hydrogen' },
      { transportMode: 'direct_fetch', ephemeralApiKey: 'AIzaSyTestSecretKey9876543210', fetchImpl }
    );
    assert.ok(capturedUrl.includes('generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent'));
    assert.equal(capturedHeaders['x-goog-api-key'], 'AIzaSyTestSecretKey9876543210');
    assert.equal(res.provider, 'Gemini');
    assert.equal(res.text, 'Gemini Burmese response');
  }

  // 3. Claude
  {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = mock.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      return makeJsonResponse({
        content: [{ type: 'text', text: 'Claude literary text' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 14, output_tokens: 9 },
      });
    });
    const res = await client.generate(
      { userPrompt: 'Draft dialogue' },
      { keyId: 'key_claude_1', provider: 'Claude', modelId: 'claude-sonnet-5-5' },
      { transportMode: 'direct_fetch', ephemeralApiKey: 'sk-ant-test-secret-000111222', fetchImpl }
    );
    assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
    assert.equal(capturedHeaders['x-api-key'], 'sk-ant-test-secret-000111222');
    assert.equal(capturedHeaders['anthropic-version'], '2023-06-01');
    assert.equal(res.provider, 'Claude');
    assert.equal(res.usage.totalTokens, 23);
  }

  // 4. Custom OpenAI-compatible
  {
    let capturedUrl = '';
    let capturedBody = '';
    const fetchImpl = mock.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body || '');
      return makeJsonResponse({
        choices: [{ message: { content: 'Custom model output' }, finish_reason: 'stop' }],
      });
    });
    const res = await client.generate(
      { userPrompt: 'Hello custom' },
      {
        keyId: 'key_custom_1',
        provider: 'Custom',
        modelId: 'my-llama-3.3-70b',
        apiBaseUrl: 'https://llm.example.com/v1',
      },
      { transportMode: 'direct_fetch', ephemeralApiKey: 'custom-secret-token-9999', fetchImpl }
    );
    assert.equal(capturedUrl, 'https://llm.example.com/v1/chat/completions');
    assert.ok(capturedBody.includes('my-llama-3.3-70b'));
    assert.equal(res.provider, 'Custom');
    assert.equal(res.text, 'Custom model output');
  }
});

test('Android native transport passes keyId only to NativeAiHttpPlugin and never exposes API secrets to JS', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const client = new DirectAiClient();
  const capturedRequests: NativeAiHttpRequest[] = [];
  const cancelledRequests: NativeAiHttpCancelRequest[] = [];

  const mockNativePlugin: NativeAiHttpPlugin = {
    async executeRequest(options) {
      capturedRequests.push(options);
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        }),
      };
    },
    async cancelRequest(options) {
      cancelledRequests.push(options);
      return { cancelled: true };
    },
  };

  const result = await client.generateStructuredJson<{ ok: boolean }>(
    { userPrompt: 'Return ok json' },
    { keyId: 'key_native_only_1', ownerUid: 'uid_native_1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
    {
      transportMode: 'native',
      nativeAvailable: () => true,
      nativePlugin: mockNativePlugin,
    }
  );

  assert.equal(result.ok, true);
  assert.equal(capturedRequests.length, 1);
  const req = capturedRequests[0];
  assert.equal(req.keyId, 'key_native_only_1');
  assert.equal(req.ownerUid, 'uid_native_1');
  assert.equal(req.provider, 'OpenAI');
  assert.equal(req.url, 'https://api.openai.com/v1/chat/completions');
  // Security invariant: no Authorization / x-api-key / x-goog-api-key in JS bridge headers or body
  const headerKeys = Object.keys(req.headers ?? {}).map((k) => k.toLowerCase());
  assert.equal(headerKeys.includes('authorization'), false);
  assert.equal(headerKeys.includes('x-api-key'), false);
  assert.equal(headerKeys.includes('x-goog-api-key'), false);

  // Mid-flight cancellation notifies NativeAiHttpPlugin.cancelRequest with stable requestId and aborts cleanly
  const controller = new AbortController();
  const slowPlugin: NativeAiHttpPlugin = {
    async executeRequest(options) {
      return new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => {
          const err = new Error('Native request aborted');
          err.name = 'AbortError';
          reject(err);
        });
        assert.equal(options.keyId, 'key_native_only_1');
        assert.equal(options.ownerUid, 'uid_native_1');
      });
    },
    async cancelRequest(options) {
      cancelledRequests.push(options);
      return { cancelled: true };
    },
  };

  const pendingPromise = client.generate(
    { userPrompt: 'Slow request', signal: controller.signal },
    {
      keyId: 'key_native_only_1',
      ownerUid: 'uid_native_1',
      requestId: 'req_stable_cancel_1',
      provider: 'Gemini',
      modelId: 'gemini-4-hydrogen',
    },
    { transportMode: 'native', nativeAvailable: () => true, nativePlugin: slowPlugin }
  );
  controller.abort();

  await assert.rejects(
    pendingPromise,
    (err: unknown) => err instanceof AiClientError && err.code === 'REQUEST_ABORTED'
  );
  assert.equal(cancelledRequests.length, 1);
  assert.equal(cancelledRequests[0].requestId, 'req_stable_cancel_1');
});

test('Native bridge fails closed on missing or mismatched ownerUid and enforces secret header stripping and signal cleanup', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const client = new DirectAiClient();
  let bridgeExecuteCalls = 0;

  const trackingPlugin: NativeAiHttpPlugin = {
    async executeRequest(options) {
      bridgeExecuteCalls += 1;
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
          headersEcho: options.headers,
        }),
      };
    },
    async cancelRequest() {
      return { cancelled: true };
    },
  };

  // 1. Missing ownerUid fails closed before calling native bridge
  await assert.rejects(
    client.generate(
      { userPrompt: 'Missing owner' },
      { keyId: 'key_1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      { transportMode: 'native', nativeAvailable: () => true, nativePlugin: trackingPlugin }
    ),
    (err: unknown) => err instanceof AiClientError && err.code === 'UNAUTHORIZED'
  );
  assert.equal(bridgeExecuteCalls, 0);

  // 2. Active session mismatch fails closed
  setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: 'uid_owner_a' });
  await assert.rejects(
    client.generate(
      { userPrompt: 'Wrong owner' },
      { keyId: 'key_1', ownerUid: 'uid_owner_b', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      { transportMode: 'native', nativeAvailable: () => true, nativePlugin: trackingPlugin }
    ),
    (err: unknown) => err instanceof AiClientError && err.code === 'KEY_FORBIDDEN'
  );
  assert.equal(bridgeExecuteCalls, 0);

  // 3. Signed-out initialized session fails closed
  setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
  await assert.rejects(
    client.generate(
      { userPrompt: 'Signed out' },
      { keyId: 'key_1', ownerUid: 'uid_owner_a', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      { transportMode: 'native', nativeAvailable: () => true, nativePlugin: trackingPlugin }
    ),
    (err: unknown) => err instanceof AiClientError && err.code === 'UNAUTHORIZED'
  );
  assert.equal(bridgeExecuteCalls, 0);

  resetNativeBridgeActiveOwnerStateForTests();

  // 4. Secret headers and secret query params are blocked/stripped; AbortSignal listener is removed in finally
  let capturedHeaders: Record<string, string> = {};
  let addedListeners = 0;
  let removedListeners = 0;
  const controller = new AbortController();
  const originalAdd = controller.signal.addEventListener.bind(controller.signal);
  const originalRemove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
    addedListeners += 1;
    return originalAdd(...args);
  }) as AbortSignal['addEventListener'];
  controller.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
    removedListeners += 1;
    return originalRemove(...args);
  }) as AbortSignal['removeEventListener'];

  await executeNativeBridgeHttpRequest({
    plugin: {
      async executeRequest(options) {
        capturedHeaders = options.headers ?? {};
        return { status: 200, headers: {}, body: '{"ok":true}' };
      },
      async cancelRequest() {
        return { cancelled: true };
      },
    },
    provider: 'OpenAI',
    requestId: 'req_clean_1',
    keyId: 'key_1',
    ownerUid: 'uid_owner_a',
    url: 'https://api.openai.com/v1/chat/completions',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-should-never-cross-bridge',
      'x-api-key': 'sk-ant-should-never-cross',
      'x-goog-api-key': 'AIzaShouldNeverCross',
    },
    signal: controller.signal,
  });

  assert.equal(capturedHeaders['Content-Type'], 'application/json');
  assert.equal(capturedHeaders.Authorization, undefined);
  assert.equal(capturedHeaders['x-api-key'], undefined);
  assert.equal(capturedHeaders['x-goog-api-key'], undefined);
  assert.equal(addedListeners, 1);
  assert.equal(removedListeners, 1);

  // 5. Bridge missing cancelRequest does not falsely invoke cancelRequest and surfaces honest error
  const noCancelController = new AbortController();
  const pluginWithoutCancel = {
    async executeRequest() {
      return new Promise<never>(() => {
        // intentionally pending
      });
    },
  } as unknown as NativeAiHttpPlugin;

  const noCancelPromise = executeNativeBridgeHttpRequest({
    plugin: pluginWithoutCancel,
    provider: 'Claude',
    requestId: 'req_no_cancel_1',
    keyId: 'key_1',
    ownerUid: 'uid_owner_a',
    url: 'https://api.anthropic.com/v1/messages',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: noCancelController.signal,
  });
  noCancelController.abort();

  await assert.rejects(
    noCancelPromise,
    (err: unknown) =>
      err instanceof AiClientError &&
      err.code === 'REQUEST_ABORTED' &&
      /does not support cancelRequest/i.test(err.message)
  );
});

test('Custom maxJsonRetries: 0 performs exactly one fetch', async () => {
  const client = new DirectAiClient();
  const requestBodies: Array<Record<string, unknown>> = [];
  let fetchCalls = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    fetchCalls += 1;
    requestBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
    const content = '{"ideas":[{"title":"Rain Letter","genre":"Drama"}]}';
    return makeJsonResponse({ choices: [{ message: { content }, finish_reason: 'stop' }] });
  };

  const result = await client.generateStructuredJson<{ ideas: Array<{ title: string }> }>(
    {
      userPrompt: 'Return one idea',
      systemInstruction: 'Chicken story generation.',
      responseSchema: { type: 'object', properties: { ideas: { type: 'array' } }, required: ['ideas'] },
      maxJsonRetries: 0,
    },
    { keyId: 'key_custom_json_repair', provider: 'Custom', modelId: 'claude-haiku-5.5', apiBaseUrl: 'https://freemodel.in/v1' },
    { transportMode: 'direct_fetch', ephemeralApiKey: 'fm_repair_secret_value', fetchImpl }
  );

  assert.equal(fetchCalls, 1);
  assert.equal(result.ideas[0].title, 'Rain Letter');
  const firstMessages = requestBodies[0].messages as Array<{ role: string; content: string }>;
  assert.match(firstMessages[0].content, /JSON-only response engine/i);
  assert.match(firstMessages[0].content, /No Markdown, code fences/i);
  assert.match(firstMessages[0].content, /Required JSON schema/i);
  assert.match(firstMessages[0].content, /\"ideas\"/);
  assert.equal(requestBodies.length, 1);
});


test('Custom structured JSON guard requests a JSON array for ARRAY response schemas', async () => {
  const client = new DirectAiClient();
  let capturedSystemInstruction = '';
  const fetchImpl: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
    capturedSystemInstruction = body.messages?.[0]?.content ?? '';
    return makeJsonResponse({ choices: [{ message: { content: '[]' }, finish_reason: 'stop' }] });
  };
  const result = await client.generateStructuredJson<unknown[]>(
    { userPrompt: 'Return an empty array for this schema guard test.', responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: {} } }, maxJsonRetries: 0 },
    { keyId: 'key_custom_array_guard', provider: 'Custom', modelId: 'claude-haiku-5.5', apiBaseUrl: 'https://freemodel.in/v1' },
    { transportMode: 'direct_fetch', ephemeralApiKey: 'fm_array_guard_secret', fetchImpl }
  );
  assert.deepEqual(result, []);
  assert.match(capturedSystemInstruction, /JSON array matching the supplied schema/i);
  assert.doesNotMatch(capturedSystemInstruction, /JSON object matching the supplied schema/i);
});

test('Custom malformed JSON diagnostics include sanitized first/last snippets without ephemeral API keys', async () => {
  const secret = 'fm_diagnostic_secret_value';
  const raw = 'ဇ'.repeat(520) + secret + 'tail-marker';
  const client = new DirectAiClient();
  await assert.rejects(
    client.generateStructuredJson(
      { userPrompt: 'Return JSON', maxJsonRetries: 1 },
      { keyId: 'key_custom_diag', provider: 'Custom', modelId: 'claude-haiku-5.5', apiBaseUrl: 'https://freemodel.in/v1' },
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: secret,
        fetchImpl: async () => makeJsonResponse({ choices: [{ message: { content: raw }, finish_reason: 'stop' }] }),
      }
    ),
    (err: unknown) => {
      assert.ok(err instanceof AiClientError);
      assert.match(err.message, /Sanitized raw response:/);
      assert.match(err.message, /first 500 chars:/);
      assert.match(err.message, /last 500 chars:/);
      assert.match(err.message, /tail-marker/);
      assert.equal(err.message.includes(secret), false);
      return true;
    }
  );
});

test('generateStructuredJson never replays malformed responses, ambiguous 5xx, or post-send timeouts', async () => {
  const context = { keyId: 'key_retry_guard', provider: 'OpenAI' as const, modelId: 'gpt-6.2-sol' };

  for (const scenario of ['malformed', 'server_error', 'timeout'] as const) {
    let fetchCalls = 0;
    const client = new DirectAiClient();
    const fetchImpl: typeof fetch = async (_input, init) => {
      fetchCalls += 1;
      if (scenario === 'timeout') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('request timed out after dispatch');
            err.name = 'AbortError';
            reject(err);
          }, { once: true });
        });
      }
      if (scenario === 'server_error') {
        return makeJsonResponse({ error: { message: 'upstream unavailable' } }, 503);
      }
      return makeJsonResponse({
        choices: [{ message: { content: '{not-valid-json' }, finish_reason: 'stop' }],
      });
    };

    await assert.rejects(
      client.generateStructuredJson(
        {
          userPrompt: 'Return strict JSON',
          maxJsonRetries: 2,
          responseStartTimeoutMs: 20,
          overallTimeoutMs: 100,
        },
        context,
        {
          transportMode: 'direct_fetch',
          ephemeralApiKey: 'sk-test-retry-guard',
          fetchImpl,
        }
      )
    );
    assert.equal(fetchCalls, 1, scenario + ' must not be automatically replayed');
  }
});

test('generateStructuredJson propagates maxTokens and rejects finish_reason=length without repair replay', async () => {
  const client = new DirectAiClient();
  let fetchCalls = 0;
  let capturedMaxTokens: number | undefined;
  const fetchImpl: typeof fetch = async (_input, init) => {
    fetchCalls += 1;
    const body = JSON.parse(String(init?.body ?? '{}')) as { max_tokens?: number };
    capturedMaxTokens = body.max_tokens;
    return makeJsonResponse({
      choices: [{ message: { content: '{"chapter_outlines":[{"key_events":["cut off' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 100, completion_tokens: 16, total_tokens: 116 },
    });
  };

  await assert.rejects(
    client.generateStructuredJson(
      { userPrompt: 'Return a complete Blueprint JSON object', maxTokens: 16_384, maxJsonRetries: 0 },
      { keyId: 'custom_blueprint_key', provider: 'Custom', modelId: 'claude-haiku-5.5', apiBaseUrl: 'https://freemodel.in/v1' },
      { transportMode: 'direct_fetch', ephemeralApiKey: 'fm_blueprint_test_secret', apiBaseUrl: 'https://freemodel.in/v1', fetchImpl }
    ),
    (error: unknown) => error instanceof AiClientError
      && /truncated JSON.*finish_reason=length/.test(error.message)
      && !error.message.includes('fm_blueprint_test_secret')
  );
  assert.equal(capturedMaxTokens, 16_384);
  assert.equal(fetchCalls, 1, 'length-truncated JSON must not trigger a repair replay');
});

test('DirectAiClient error classification & secret scrubbing prevents leaking API keys', async () => {
  const client = new DirectAiClient();
  const secretKey = 'sk-super-secret-value-abcdef123456';

  // 401 -> INVALID_API_KEY and secret scrubbed
  await assert.rejects(
    client.generate(
      { userPrompt: 'Test 401' },
      { keyId: 'k1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: secretKey,
        fetchImpl: async () =>
          makeJsonResponse(
            { error: { message: `Incorrect API key provided: ${secretKey}` } },
            401
          ),
      }
    ),
    (err: unknown) =>
      err instanceof AiClientError &&
      err.code === 'INVALID_API_KEY' &&
      !err.message.includes(secretKey)
  );

  // 429 -> PROVIDER_RATE_LIMITED
  await assert.rejects(
    client.generate(
      { userPrompt: 'Test 429' },
      { keyId: 'k1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: secretKey,
        fetchImpl: async () =>
          makeJsonResponse({ error: { message: 'Rate limit exceeded' } }, 429),
      }
    ),
    (err: unknown) =>
      err instanceof AiClientError &&
      err.code === 'PROVIDER_RATE_LIMITED' &&
      err.retryable === true
  );

  // 402 -> INSUFFICIENT_CREDITS
  await assert.rejects(
    client.generate(
      { userPrompt: 'Test 402' },
      { keyId: 'k1', provider: 'Claude', modelId: 'claude-sonnet-5-5' },
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: secretKey,
        fetchImpl: async () =>
          makeJsonResponse({ error: { message: 'Your credit balance is too low' } }, 402),
      }
    ),
    (err: unknown) =>
      err instanceof AiClientError && err.code === 'INSUFFICIENT_CREDITS'
  );

  // Direct scrubber test
  const scrubbed = scrubSecretsFromText(
    `Bearer sk-live-secret-token-xyz12345 AIzaSySecretGoogleKey1234567890 x-api-key=secret123`
  );
  assert.equal(scrubbed.includes('sk-live-secret-token'), false);
  assert.equal(scrubbed.includes('AIzaSySecretGoogleKey'), false);
  assert.equal(scrubbed.includes('secret123'), false);
});

test('DirectAiClient web_gateway transport propagates providerId, modelId, keyId and supports SSE & cancellation', async () => {
  const client = new DirectAiClient();
  let capturedBody: Record<string, unknown> = {};
  let capturedHeaders: Record<string, string> = {};

  const ssePayload = [
    `data: ${JSON.stringify({ type: 'delta', text: 'Part 1 ' })}\n\n`,
    `data: ${JSON.stringify({
      type: 'done',
      result: {
        provider: 'Claude',
        modelId: 'claude-sonnet-5-5',
        modelDisplayName: 'Claude Sonnet 5.5',
        text: 'Part 1 Complete',
        finishReason: 'end_turn',
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        latencyMs: 42,
      },
    })}\n\n`,
  ].join('');

  const streamedChunks: string[] = [];
  const res = await client.generate(
    {
      userPrompt: 'Stream test',
      stream: true,
      onChunk: (chunk) => streamedChunks.push(chunk),
    },
    { keyId: 'key_gw_1', provider: 'Claude', modelId: 'claude-sonnet-5-5' },
    {
      transportMode: 'web_gateway',
      getAuthHeaders: () => ({ Authorization: 'Bearer firebase-id-token' }),
      fetchImpl: async (_url, init) => {
        capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
        capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(ssePayload, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      },
    }
  );

  assert.equal(capturedHeaders['x-ai-key-id'], 'key_gw_1');
  assert.equal(capturedHeaders['x-ai-provider-id'], 'Claude');
  assert.equal(capturedHeaders['x-ai-model-id'], 'claude-sonnet-5-5');
  assert.equal(capturedBody.providerId, 'Claude');
  assert.equal(capturedBody.keyId, 'key_gw_1');
  assert.equal(capturedBody.modelId, 'claude-sonnet-5-5');
  assert.deepEqual(streamedChunks, ['Part 1 ']);
  assert.equal(res.text, 'Part 1 Complete');
});

test('DirectAiClient web gateway forwards multimodal parts and structured generation options intact', async () => {
  const client = new DirectAiClient();
  let capturedBody: Record<string, unknown> = {};
  const schema = {
    type: 'object',
    properties: { description: { type: 'string' } },
    required: ['description'],
  };

  await client.generate(
    {
      userPrompt: 'Describe this reference',
      contentsParts: [
        { text: 'Use the image as visual reference.' },
        { inlineData: { mimeType: 'image/png', data: 'AQID' } },
      ],
      responseFormat: 'json',
      responseSchema: schema,
      thinkingLevel: 'HIGH',
    },
    { keyId: 'key_gemini_web_1', provider: 'Gemini', modelId: 'gemini-4-hydrogen' },
    {
      transportMode: 'web_gateway',
      getAuthHeaders: () => ({ Authorization: 'Bearer firebase-id-token' }),
      fetchImpl: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            provider: 'Gemini',
            modelId: 'gemini-4-hydrogen',
            modelDisplayName: 'Gemini 4 Hydrogen',
            text: '{"description":"test"}',
            finishReason: 'STOP',
            usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4 },
            latencyMs: 10,
            keyId: 'key_gemini_web_1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    }
  );

  assert.equal(capturedBody.prompt, 'Describe this reference');
  assert.deepEqual(capturedBody.contentsParts, [
    { text: 'Use the image as visual reference.' },
    { inlineData: { mimeType: 'image/png', data: 'AQID' } },
  ]);
  assert.deepEqual(capturedBody.responseSchema, schema);
  assert.equal(capturedBody.thinkingLevel, 'HIGH');
});

test('activeSelectionStore manages active selection, discovered models, reconciliation, and listener notifications', () => {
  clearActiveAiSelection(null);
  clearCachedDiscoveredModelsForKey(null);

  let notifyCount = 0;
  const unsubscribe = subscribeActiveAiSelection(() => {
    notifyCount += 1;
  });

  const discovered = {
    provider: 'OpenAI' as const,
    modelId: 'gpt-6-custom-preview',
    displayName: 'GPT-6 Custom Preview',
    capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', 'gpt-6-custom-preview'),
  };
  setCachedDiscoveredModelsForKey('key_oa_1', [discovered]);
  assert.equal(getCachedDiscoveredModelsForKey('key_oa_1').length, 1);

  const selected = setActiveAiSelection('user_1', {
    keyId: 'key_oa_1',
    provider: 'OpenAI',
    modelId: 'gpt-6-custom-preview',
    label: 'My OpenAI Key',
    maskedApiKey: 'sk-••••1234',
    connectionStatus: 'connected',
  });
  assert.equal(selected.provider, 'OpenAI');
  assert.equal(selected.modelId, 'gpt-6-custom-preview');
  assert.equal((selected as unknown as Record<string, unknown>).apiKey, undefined);

  const switchedModel = setActiveModelForCurrentSelection('user_1', 'gpt-5.4');
  assert.equal(switchedModel?.modelId, 'gpt-5.4');
  assert.equal(getActiveAiSelection('user_1')?.modelId, 'gpt-5.4');

  const keys: PublicApiKeyMetadata[] = [
    {
      keyId: 'key_gem_1',
      userId: 'user_1',
      provider: 'Gemini',
      providerLabel: null,
      label: 'Primary Gemini',
      maskedApiKey: 'AIza••••9999',
      apiBaseUrl: null,
      connectionStatus: 'connected',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      lastTestedAt: '2026-01-01T00:00:00Z',
    },
  ];
  const reconciled = reconcileActiveAiSelection('user_1', keys);
  assert.equal(reconciled?.keyId, 'key_gem_1');
  assert.equal(reconciled?.provider, 'Gemini');
  assert.ok(notifyCount >= 3);

  reconcileActiveAiSelection('user_1', []);
  assert.equal(getActiveAiSelection('user_1'), null);
  unsubscribe();
});

test('Studio workflows propagate providerId, modelId, and keyId across Novel, Screenplay, Scene, Shot, Motion, and Animation Classifier', async () => {
  clearActiveAiSelection(null);
  setActiveAiSelection('user_prop', {
    keyId: 'key_prop_1',
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    label: 'Claude Studio',
    maskedApiKey: 'sk-ant-••••5555',
    connectionStatus: 'connected',
  });

  const controller = new AbortController();
  const byok = requireStudioByokContext('user_prop', controller.signal);
  assert.equal(byok.keyId, 'key_prop_1');
  assert.equal(byok.providerId, 'Claude');
  assert.equal(byok.modelId, 'claude-sonnet-5-5');

  const headers = buildByokHeaders(byok, { 'Content-Type': 'application/json' });
  assert.equal(headers['x-ai-key-id'], 'key_prop_1');
  assert.equal(headers['x-ai-provider-id'], 'Claude');
  assert.equal(headers['x-ai-model-id'], 'claude-sonnet-5-5');

  const body = attachByokPayload({ action: 'GENERATE' }, byok);
  assert.equal(body.keyId, 'key_prop_1');
  assert.equal(body.providerId, 'Claude');
  assert.equal(body.modelId, 'claude-sonnet-5-5');

  const seenContexts: Array<{ providerId?: unknown; modelId?: unknown; keyId?: unknown; prompt?: unknown }> = [];
  const client = new DirectAiClient();
  const project = createEmptyProject('PROJ_PROP', 'Test Studio');
  project.story_input.raw_idea = 'ရန်ကုန်မြို့ဟောင်းထဲက မိုးညလျှို့ဝှက်ချက်';
  project.story_input.target_chapters = 2;
  project.story_bible.premise = 'A noir mystery in monsoon Yangon';
  project.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Introduce mystery',
      key_turning_point: 'Discovery',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'Part 1',
          narrative_objective: 'Open the bookstore scene',
          expected_characters: [],
          location_id: null,
        },
      ],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];
  project.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Introduce mystery',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Part 1',
          narrative_objective: 'Opening',
          version_id: 'VER_001',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မိုးရွာသောညတွင် ကိုသက်နိုင်သည် စာအုပ်ဆိုင်ထဲသို့ ဝင်လာခဲ့သည်။',
          opening_state: 'Rain outside',
          ending_state: 'Finds tin',
          part_summary: 'Discovers tin',
          estimated_length: '60 chars',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 90,
            status: 'evaluated',
            overall_result: 'PASS',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            character_changes: [],
            new_facts: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          approved_at: '2026-01-01T00:00:00Z',
          versions: [],
        },
      ],
      chapter_summary: 'Summary',
      chapter_ending: 'Finds tin',
      approved_version_id: 'CHVER_001',
      approved_at: '2026-01-01T00:00:00Z',
    },
  ];

  const makeCapturingFetch = (payload: unknown): typeof fetch => {
    return mock.fn(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const responsePayload = String(parsed.systemInstruction ?? '').includes('strict story continuity and semantic compliance auditor')
        ? { status: 'pass', findings: [] }
        : payload;
      seenContexts.push({
        providerId: parsed.providerId,
        modelId: parsed.modelId,
        keyId: parsed.keyId,
        prompt: parsed.prompt ?? parsed.userPrompt,
      });
      return makeJsonResponse({
        provider: 'Claude',
        modelId: 'claude-sonnet-5-5',
        modelDisplayName: 'Claude Sonnet 5.5',
        text: JSON.stringify(responsePayload),
        finishReason: 'end_turn',
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        latencyMs: 5,
      });
    });
  };

  // Ideas: even if a provider violates the schema and returns two, persist only one.
  const generatedIdeas = await generateStoryIdeasDirect(project, 'mystery', 0, byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      ideas: [
        { title: 'The Thanlyin Signal', genre: 'Mystery', core_premise: 'In Thanlyin, harbor inspector Thida must decide whether to expose a signal that predicts disappearances or protect her missing brother; she has not decided during Acts 1–2. The signal equipment belongs to the port authority under a documented public lease. Thida funds her investigation with her own salary; no outside funds are used.', setting_and_era: 'Thanlyin-inspired coastal township during monsoon season', tone_and_pov: '', main_theme: 'Truth', main_character_concept: 'Thida, an inspector driven to find her missing brother', central_conflict: 'The port contractor U Ba Sein wants to suppress the signal because exposing it would reveal his fraudulent port contract; he controls the signal room under a revocable service agreement and must expose the source before the next storm.', planned_ending: 'At the climax, Thida reveals the source, and the port authority terminates U Ba Sein’s service agreement after the fraud is proven, giving a clear reason his plan fails.', unique_hook: 'Every signal appears one day before a person vanishes', short_synopsis: 'Beginning: a signal appears. Development: Thida follows its pattern using her salary-funded investigation. Climax: she discovers its human source. Ending: she exposes the fraud and the port authority terminates the contractor agreement.', cinematic_appeal: 'Rain-soaked harbor lights, signal flares, and tense night searches.' },
        { title: 'Idea 2', genre: 'Mystery', core_premise: 'A clockmaker finds a second shadow that moves before its owner.', setting_and_era: 'Mandalay in an alternate present', main_theme: 'Justice', main_character_concept: 'A clockmaker seeking to save his sister', central_conflict: 'He must identify the source before the city loses time', planned_ending: 'He stops the mechanism but loses his own shadow', unique_hook: 'Shadows predict events twelve hours early', short_synopsis: 'Beginning: the shadow moves. Development: the clockmaker investigates. Climax: he reaches the hidden mechanism. Ending: he saves the city at personal cost.', cinematic_appeal: 'Clockwork interiors, shifting shadows, and atmospheric city streets.' },
      ],
    }),
  });
  assert.equal(generatedIdeas.length, 1);
  assert.equal(generatedIdeas[0].title, 'The Thanlyin Signal');
  assert.ok((generatedIdeas[0] as StoryIdeaItem & { tone_and_pov?: string }).tone_and_pov?.trim());
  assert.match(generatedIdeas[0].setting_and_era, /Thanlyin/i);
  assert.doesNotMatch(generatedIdeas[0].setting_and_era, /Thanlyin-inspired/i);
  assert.match(generatedIdeas[0].core_premise, /unresolved until the climax/i);
  assert.match(generatedIdeas[0].planned_ending, /At the climax/i);
  assert.match(generatedIdeas[0].central_conflict, /same immediate threat/i);
  assert.ok(project.story_input.tone_and_pov.trim());
  assert.match(String(seenContexts[0]?.prompt), /exactly ONE/);
  assert.match(String(seenContexts[0]?.prompt), /QUALITY ACCEPTANCE RULES/);
  assert.match(String(seenContexts[0]?.prompt), /tone_and_pov: mandatory, never empty/i);
  assert.match(String(seenContexts[0]?.prompt), /reserve the actual choice for the climax/i);
  assert.match(String(seenContexts[0]?.prompt), /beginning, development, climax direction, and ending/);
  assert.match(String(seenContexts[0]?.prompt), /MUST begin with the exact format "At the climax, \.\.\."/);
  assert.match(String(seenContexts[0]?.prompt), /exact source and ownership of every sum of money/i);
  assert.match(String(seenContexts[0]?.prompt), /legal owner, ownership shares, transfer\/consent authority/i);
  assert.match(String(seenContexts[0]?.prompt), /antagonist\/buyer's concrete motive/i);
  assert.match(String(seenContexts[0]?.prompt), /ONE plain, direct sentence.*who holds legal title, who owes whom, and why/i);
  assert.match(generatedIdeas[0].core_premise, /funds her investigation with her own salary/i);
  assert.match(generatedIdeas[0].central_conflict, /fraudulent port contract/i);
  assert.match(generatedIdeas[0].planned_ending, /^At the climax,/i);

  // Concept
  await generateStoryConceptDirect(project, null, byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      concept_summary: 'Summary',
      logline: 'Logline',
      target_tone: 'Noir',
      visual_direction: 'Warm shadows',
    }),
  });
  assert.match(String(seenContexts[1]?.prompt), /BOUNDED CAUSAL RESOLUTION CONTRACT/);
  assert.match(String(seenContexts[1]?.prompt), /open_plot_hooks and narrative_questions/);
  assert.match(String(seenContexts[1]?.prompt), /planned_ending/);

  // Regression: an unresolved Acts 1–2 dilemma plus its planned climax choice is coherent, not contradictory.
  project.story_input.raw_idea = 'Act 1 mystery hook: the tea shop deed is recorded under the late husband’s brother, but the widow has operated the shop for years and discovers a debt entry that appears to pledge it twice. She investigates the original ledger and competing deed records; the discrepancy is the central mystery, not an established transfer.';
  project.story_input.planned_ending = 'At the climax, the original registry and signed loan ledger prove the widow holds legal title, her late husband alone owed the lender, and the brother’s duplicate pledge was unauthorized; the characters expose the forgery and clear the valid debt.';
  const interpreted = await interpretStoryInputDirect(project.story_input, byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      extracted_title: 'Test',
      extracted_genre: ['Mystery'],
      extracted_setting: 'Yangon',
      extracted_theme: ['Truth'],
      extracted_characters: ['Ko Thet Naing'],
      extracted_conflict: 'Secret',
      extracted_ending: 'Reveal',
      user_defined_facts: ['Fact 1'],
      ai_suggestions: [],
      contradictions_detected: [],
      open_plot_hooks: ['The disputed deed and duplicate debt entry require registry investigation.'],
      narrative_questions: ['Who holds legal title, and which debt is valid?'],
      missing_information_report: [],
      initial_story_concept: 'Initial',
    }),
  });
  assert.deepEqual(interpreted.contradictions_detected, []);
  assert.deepEqual(interpreted.open_plot_hooks, ['The disputed deed and duplicate debt entry require registry investigation.']);
  assert.deepEqual(interpreted.narrative_questions, ['Who holds legal title, and which debt is valid?']);
  assert.doesNotThrow(() => assertStoryInputQualityGate(interpreted), 'a disputed deed/debt hook resolved by planned_ending must not block Concept/Outline');
  assert.match(String(seenContexts[2]?.prompt), /unresolved-to-resolved timeline as a normal dramatic arc/i);
  assert.match(String(seenContexts[2]?.prompt), /informational and must not block Concept\/Outline/i);
  assert.match(String(seenContexts[2]?.prompt), /Do not invent explanations, owners, motives, causal links, or resolutions/i);
  assert.match(String(seenContexts[2]?.prompt), /retain competing statements in contradictions_detected without classifying them as errors/i);

  // Architecture
  await buildStoryArchitectureDirect(project, '', byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      title: 'Arch Title',
      genre: ['Mystery'],
      story_bible: {
        premise: 'P',
        theme: ['T'],
        tone: 'Noir',
        point_of_view: '3rd',
        writing_style: 'Literary',
        central_conflict: 'C',
        beginning_arc: 'B',
        development_arc: 'D',
        climax_arc: 'Cl',
        planned_ending: 'E',
        major_revelations: ['R'],
      },
      characters: [],
      world: { era_and_geography: 'Yangon', social_context: '1998', rules: [], locations: [], important_objects: [] },
      chapter_outline: [
        {
          chapter_id: 'CH_001',
          chapter_number: 1,
          title: 'Chapter 1',
          objective: 'Introduce the mystery',
          key_turning_point: 'A clue is discovered',
          estimated_parts_count: 1,
          planned_parts: [
            {
              part_number: 1,
              title: 'Part 1',
              narrative_objective: 'Open the story',
              expected_characters: [],
              location_id: null,
            },
          ],
          status: 'not_started',
          approval_status: 'not_required',
        },
        {
          chapter_id: 'CH_002',
          chapter_number: 2,
          title: 'Chapter 2',
          objective: 'Investigate the clue',
          key_turning_point: 'A second lead is found',
          estimated_parts_count: 1,
          planned_parts: [
            {
              part_number: 1,
              title: 'Part 1',
              narrative_objective: 'Follow the new lead',
              expected_characters: [],
              location_id: null,
            },
          ],
          status: 'not_started',
          approval_status: 'not_required',
        },
      ],
      initial_plot_threads: [],
    }),
  });

  // Novel Part
  await generateNovelPartWithValidationDirect(project, 'CH_001', 1, 'generate', undefined, undefined, byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      title: 'Part 1',
      narrative_objective: 'Obj',
      estimated_length: '500 chars',
      opening_state: 'Open',
      novel_text: 'မိုးစက်များ ကျဆင်းနေချိန်တွင် ကိုသက်နိုင်သည် တံခါးကို တွန်းဖွင့်လိုက်သည်။',
      ending_state: 'End',
      part_summary: 'Summary',
      continuity_issues: [],
      quality_report: {
        score: 88,
        overall_result: 'PASS',
        strengths: [],
        weaknesses: [],
        required_corrections: [],
        optional_improvements: [],
      },
      memory_update_proposal: {
        new_facts: [],
        character_changes: [],
        timeline_events: [],
        plot_thread_changes: [],
      },
    }),
  });

  // Screenplay -> Scenes
  const scenes = await convertChapterToScenesDirect(project, 'CH_001', byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch([
      {
        scene_title: 'Bookstore Entry',
        source_part_id: 'CH_001_PART_001',
        location: 'Bookstore',
        interior_or_exterior: 'INT',
        day_or_night: 'NIGHT',
        characters: [],
        action: 'Enters',
        dialogue: [],
        emotional_tone: 'Tense',
        scene_description: 'Rainy bookstore interior',
      },
    ]),
  });

  // Scene -> Shots (includes Motion prompts)
  const scene: SceneRecord = scenes[0];
  const shots = await generateShotsForSceneDirect(project, scene, byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch([
      {
        shot_duration: '5s',
        shot_type: 'Medium Shot',
        camera_angle: 'Eye-level',
        camera_movement: 'Slow Dolly In',
        lens: '35mm',
        composition: 'Centered',
        character_position: 'Doorway',
        character_action: 'Steps inside',
        facial_expression: 'Alert',
        environment: 'Bookstore',
        lighting: 'Warm tungsten',
        color_palette: 'Amber & Slate',
        first_frame_prompt: 'First frame',
        last_frame_prompt: 'Last frame',
        motion_prompt: '0.0s-2.5s: Steps inside. 2.5s-5.0s: Looks around.',
        dialogue: '',
        voice_direction: 'Silent',
        sound_effects: 'Door creak',
        ambient_sound: 'Rain',
        background_music: 'Low cello',
        negative_prompt: 'blur',
        continuity_notes: 'Wet coat',
        character_ids: [],
        approval_status: 'pending_user_approval',
      },
    ]),
  });

  // Shot Motion / Prompt Refine
  const shot: ShotRecord = shots[0];
  await refineShotPromptsDirect(project, shot, 'More rain mist', byok, client, {
    transportMode: 'web_gateway',
    fetchImpl: makeCapturingFetch({
      first_frame_prompt: 'Refined first',
      last_frame_prompt: 'Refined last',
      motion_prompt: 'Refined motion',
      negative_prompt: 'blur',
    }),
  });

  // Animation Reference Classifier
  await analyzeAnimationReferenceImagesDirect(
    [{ image_id: 'IMG_1', mimeType: 'image/png', base64Data: 'AAAA' }],
    byok,
    client,
    {
      transportMode: 'web_gateway',
      fetchImpl: makeCapturingFetch({
        results: [
          {
            image_id: 'IMG_1',
            usable: true,
            unusable_reason: null,
            primary_prediction: '2D Animation',
            confidence_score: 92,
            candidate_rankings: [],
            visual_characteristics: ['cel shading'],
            classification_explanation: 'Clean 2D cel look',
            custom_style_label: null,
            is_ambiguous: false,
            ambiguity_notes: null,
            style_profile: {
              renderingStyle: '2D Cel',
              lineWork: 'Clean ink',
              colorPalette: 'Warm',
              lightingAndShading: 'Flat cel',
              textureAndMaterial: 'Smooth',
              dimensionality: '2D',
              compositionCues: 'Balanced',
              animationCharacteristics: 'Expressive silhouette',
            },
          },
        ],
      }),
    }
  );

  // Includes the additional semantic-review requests for idea and concept generation.
  assert.equal(seenContexts.length, 9);
  const shotWorkflowPrompts = seenContexts
    .map((ctx) => String(ctx.prompt ?? ''))
    .filter((prompt) => prompt.includes('continuity_context'));
  assert.ok(shotWorkflowPrompts.length >= 2, 'generation and regeneration prompts include structured continuity context');
  assert.ok(
    shotWorkflowPrompts.some((prompt) => prompt.includes('director-authorized changes')),
    'refinement preserves intentional, explicitly authorized continuity changes'
  );
  for (const ctx of seenContexts) {
    assert.equal(ctx.keyId, 'key_prop_1');
    assert.equal(ctx.providerId, 'Claude');
    assert.equal(ctx.modelId, 'claude-sonnet-5-5');
  }

  // Pipeline generators wrapper check
  const pipeGens = createDirectClientPipelineGenerators(byok, client);
  assert.equal(typeof pipeGens.generateStoryIdeas, 'function');
  assert.equal(typeof pipeGens.convertChapterToScenes, 'function');
  assert.equal(typeof pipeGens.generateShotsForScene, 'function');
});

test('Direct AI and workflow execution fail closed with MISSING_API_KEY when no live key or generator exists', async () => {
  clearActiveAiSelection(null);

  assert.throws(
    () => requireStudioByokContext('user_missing_key'),
    (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
  );

  let directFetchCalls = 0;
  await assert.rejects(
    new DirectAiClient().generate(
      { userPrompt: 'This request must not reach the provider.' },
      { keyId: 'key_without_secret', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      {
        transportMode: 'direct_fetch',
        fetchImpl: mock.fn(async () => {
          directFetchCalls += 1;
          return makeJsonResponse({ choices: [{ message: { content: 'unexpected' } }] });
        }),
      }
    ),
    (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
  );
  assert.equal(directFetchCalls, 0);

  const proj = createEmptyProject('PROJ_NO_MOCK', 'No Mock Test');
  proj.story_input.raw_idea = 'မန္တလေးမြို့ဟောင်း ဇာတ်လမ်း';

  await assert.rejects(
    runNovelCreationPipeline(proj, { stepDelayMs: 0 }),
    (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
  );

  // Process 02 also remains fail-closed when no production API key is configured.
  const p2Proj = createEmptyProject('PROJ_P2_NO_MOCK', 'P2 No Mock');
  await assert.rejects(
    runV5BlueprintAndChaptersSequentially(p2Proj, {
      stepDelayMs: 0,
      storyInput: { raw_idea: 'မန္တလေးမြို့ဟောင်း ဇာတ်လမ်း', target_chapters: 2 },
    }),
    (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
  );
});

test('Cancellation prevents partial or incomplete generation from committing and preserves approved work', async () => {
  const proj = createEmptyProject('PROJ_CANCEL', 'Cancel Safety Test');
  proj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Approved Chapter 1',
      objective: 'Existing approved chapter',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Approved Part 1',
          narrative_objective: 'Opening',
          version_id: 'VER_APPROVED',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မူလအတည်ပြုပြီးသား အခန်း (၁) စာသား',
          opening_state: 'Start',
          ending_state: 'End',
          part_summary: 'Summary',
          estimated_length: '40 chars',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 95,
            status: 'evaluated',
            overall_result: 'PASS',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            character_changes: [],
            new_facts: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          approved_at: '2026-01-01T00:00:00Z',
          versions: [],
        },
      ],
      chapter_summary: 'Approved chapter summary',
      chapter_ending: 'End',
      approved_version_id: 'CHVER_001',
      approved_at: '2026-01-01T00:00:00Z',
    },
  ];
  proj.story_bible.status = 'approved';
  proj.story_bible.premise = 'Original Premise';

  let action: 'none' | 'pause' | 'cancel' = 'none';
  const listeners = new Set<() => void>();
  const controlSignal: ProductionControlSignal = {
    getRequestedAction: () => action,
    subscribeInterrupt: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };

  const result = await runNovelCreationPipeline(proj, {
    stepDelayMs: 0,
    storyInput: { raw_idea: 'New idea that gets cancelled mid-run', target_chapters: 2 },
    controlSignal,
    aiGenerators: {
      generateStoryIdeas: async () => [
        {
          idea_id: 'IDEA_001',
          title: 'Temp Idea',
          genre: 'Drama',
          core_premise: 'New idea that gets cancelled mid-run',
          setting_and_era: 'Yangon',
          main_theme: 'Love',
          main_character_concept: 'Aung',
          central_conflict: 'Distance',
          planned_ending: 'Reunion',
          unique_hook: 'Rain',
          short_synopsis: 'Short',
          cinematic_appeal: 'Atmospheric',
          is_favorite: false,
          approval_status: 'approved',
          source_tag: 'USER INPUT',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ],
      interpretStoryInput: async (input) => ({
        extracted_title: input.title || 'Temp',
        extracted_genres: ['Drama'],
        extracted_setting: 'Yangon',
        extracted_themes: ['Love'],
        extracted_characters: ['Aung'],
        extracted_conflict: 'Distance',
        extracted_ending: 'Reunion',
        user_defined_facts: [],
        ai_suggestions: [],
        contradictions_detected: [],
        missing_information_report: [],
        initial_story_concept: 'Concept',
        validated_at: '2026-01-01T00:00:00Z',
      }),
      generateStoryConcept: async () => ({
        concept_summary: 'Temp Concept',
        logline: 'Temp Logline',
        target_tone: 'Warm',
        visual_direction: 'Soft',
        approval_status: 'pending_user_approval',
        rejection_reason: null,
        source_tag: 'USER INPUT',
        updated_at: '2026-01-01T00:00:00Z',
      }),
      buildStoryArchitecture: async () => {
        // Trigger cancel while AI call is resolving; returned draft architecture MUST NOT overwrite proj.chapters!
        action = 'cancel';
        listeners.forEach((l) => l());
        return {
          title: 'Overwritten Title Should Not Commit',
          genre: ['Drama'],
          story_bible: {
            premise: 'New Premise',
            theme: [],
            tone: '',
            point_of_view: '',
            writing_style: '',
            central_conflict: '',
            beginning_arc: '',
            development_arc: '',
            climax_arc: '',
            planned_ending: '',
            major_revelations: [],
          },
          characters: [],
          world: { era_and_geography: '', social_context: '', rules: [], locations: [], important_objects: [] },
          chapter_outline: [],
           initial_plot_threads: [],
        };
      },
    },
  });

  assert.equal(result.cancelled, true);
  assert.equal(result.completed, false);
  // Existing approved Chapter 1 MUST still be completely intact!
  assert.equal(result.project.chapters.length, 1);
  assert.equal(result.project.chapters[0].title, 'Approved Chapter 1');
  assert.equal(result.project.chapters[0].parts[0].novel_text, 'မူလအတည်ပြုပြီးသား အခန်း (၁) စာသား');
  assert.equal(result.project.story_bible.premise, 'Original Premise');
});

test('Gemini provider exclusively permits gemini-4-hydrogen across catalog, activeSelectionStore, and DirectAiClient', async () => {
  const catalog = getProviderModelsCatalog();
  assert.equal(catalog.Gemini.length, 1);
  assert.equal(catalog.Gemini[0].modelId, 'gemini-4-hydrogen');

  assert.equal(resolveProviderModel('Gemini', '').modelId, 'gemini-4-hydrogen');
  assert.equal(resolveProviderModel('Gemini', 'gemini-4-hydrogen').modelId, 'gemini-4-hydrogen');

  for (const disallowed of ['gemini-4-neon', 'gemini-3.5-flash-lite', 'gemini-2.5-flash']) {
    assert.throws(
      () => resolveProviderModel('Gemini', disallowed),
      (err: unknown) => err instanceof AiClientError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
    );
  }

  // Discovered non-hydrogen Gemini models must be normalized to gemini-4-hydrogen and selection coerced
  setCachedDiscoveredModelsForKey('key_gem_norm', [
    {
      provider: 'Gemini',
      modelId: 'gemini-3.5-flash-lite',
      displayName: 'Gemini 3.5 Flash-Lite',
      capabilities: inferCapabilitiesForDiscoveredModel('Gemini', 'gemini-3.5-flash-lite'),
    },
  ]);
  const cached = getCachedDiscoveredModelsForKey('key_gem_norm');
  assert.equal(cached.length, 1);
  assert.equal(cached[0].modelId, 'gemini-4-hydrogen');

  const selection = setActiveAiSelection('uid_gem_test', {
    keyId: 'key_gem_norm',
    provider: 'Gemini',
    modelId: 'gemini-4-neon',
    label: 'Gemini Key',
  });
  assert.equal(selection.modelId, 'gemini-4-hydrogen');
  assert.equal(getActiveAiSelection('uid_gem_test')?.modelId, 'gemini-4-hydrogen');
  clearActiveAiSelection('uid_gem_test', true);
  clearCachedDiscoveredModelsForKey('key_gem_norm');

  const client = new DirectAiClient();
  await assert.rejects(
    () =>
      client.generate(
        { userPrompt: 'Hello' },
        { keyId: 'key_gem_1', provider: 'Gemini', modelId: 'gemini-3.5-flash-lite' },
        { transportMode: 'direct_fetch', ephemeralApiKey: 'AIzaSyTestSecret9999999999' }
      ),
    (err: unknown) => err instanceof AiClientError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );
});

test('DirectAiClient classifies internal response-start timeout as REQUEST_TIMEOUT, enforces Android direct HTTPS without web gateway fallback, and supports native streaming', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const client = new DirectAiClient();

  // 1. Response-start timeout classifies as REQUEST_TIMEOUT (not REQUEST_ABORTED)
  await assert.rejects(
    () =>
      client.generate(
        { userPrompt: 'Slow start', responseStartTimeoutMs: 25, overallTimeoutMs: 200 },
        { keyId: 'key_oa_t1', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
        {
          transportMode: 'direct_fetch',
          ephemeralApiKey: 'sk-test-timeout-123',
          fetchImpl: (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('The operation was aborted.');
                err.name = 'AbortError';
                reject(err);
              });
            }),
        }
      ),
    (err: unknown) =>
      err instanceof AiClientError &&
      err.code === 'REQUEST_TIMEOUT' &&
      err.statusCode === 504 &&
      err.timedOutPhase === 'response_start'
  );

  // 2. Gateway preference is opt-in; ON routes auto mode through the gateway,
  // OFF keeps Android on Native Direct.
  setServerGatewayEnabled(false);
  assert.equal(getServerGatewayEnabled(), false);
  assert.equal(
    client.resolveTransportMode({
      transportMode: 'auto',
      isNativePlatform: () => true,
      nativeAvailable: () => true,
    }),
    'native'
  );
  setServerGatewayEnabled(true);
  assert.equal(getServerGatewayEnabled(), true);
  assert.equal(
    client.resolveTransportMode({
      transportMode: 'auto',
      isNativePlatform: () => true,
      nativeAvailable: () => true,
    }),
    'web_gateway'
  );
  setServerGatewayEnabled(false);

  // 3. Android native runtime MUST refuse an explicit web_gateway override
  assert.throws(
    () =>
      client.resolveTransportMode({
        transportMode: 'web_gateway',
        isNativePlatform: () => true,
      }),
    (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
  );
  assert.throws(
    () =>
      client.resolveTransportMode({
        transportMode: 'auto',
        isNativePlatform: () => true,
        nativeAvailable: () => false,
      }),
    (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
  );

  // 4. Native Android streaming delivers SSE chunks across bridge without exposing secrets
  let registeredListener: ((ev: {
    requestId: string;
    type: 'headers' | 'chunk' | 'done' | 'error';
    status?: number;
    headers?: Record<string, string>;
    data?: string;
  }) => void) | null = null;
  let capturedNativeUrl = '';
  let capturedNativeHeaders: Record<string, string> = {};

  const streamingPlugin: NativeAiHttpPlugin = {
    async executeRequest() {
      throw new Error('Expected streamRequest to be used');
    },
    async cancelRequest() {
      return { cancelled: true };
    },
    async addListener(_eventName, fn) {
      registeredListener = fn;
      return {
        remove: async () => {
          registeredListener = null;
        },
      };
    },
    async streamRequest(options) {
      capturedNativeUrl = options.url;
      capturedNativeHeaders = options.headers ?? {};
      registeredListener?.({
        requestId: options.requestId,
        type: 'headers',
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
      registeredListener?.({
        requestId: options.requestId,
        type: 'chunk',
        data: `data: ${JSON.stringify({ choices: [{ delta: { content: 'မင်္ဂလာ ' } }] })}\n\n`,
      });
      registeredListener?.({
        requestId: options.requestId,
        type: 'chunk',
        data: `data: ${JSON.stringify({
          choices: [{ delta: { content: 'ညနေခင်း' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
        })}\n\ndata: [DONE]\n\n`,
      });
      registeredListener?.({ requestId: options.requestId, type: 'done', status: 200 });
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' };
    },
  };

  const deltas: string[] = [];
  const nativeStreamResult = await client.generate(
    {
      userPrompt: 'Stream Burmese prose',
      stream: true,
      onChunk: (d) => deltas.push(d),
    },
    {
      keyId: 'key_native_stream_1',
      ownerUid: 'uid_android_1',
      provider: 'OpenAI',
      modelId: 'gpt-6.2-sol',
    },
    {
      transportMode: 'native',
      isNativePlatform: () => true,
      nativeAvailable: () => true,
      nativePlugin: streamingPlugin,
    }
  );

  assert.equal(capturedNativeUrl, 'https://api.openai.com/v1/chat/completions');
  assert.equal(capturedNativeHeaders.Authorization, undefined);
  assert.deepEqual(deltas, ['မင်္ဂလာ ', 'ညနေခင်း']);
  assert.equal(nativeStreamResult.text, 'မင်္ဂလာ ညနေခင်း');
  assert.equal(nativeStreamResult.usage.totalTokens, 12);
});



test('Local Mode forces Native Direct even when the saved Server Gateway preference is ON', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const ownerUid = 'device_12345678-1234-1234-1234-123456789abc';
  const identityPlugin: NativeDeviceIdentityPlugin = {
    async activateLocalSession() {
      return { ownerUid, identityType: 'device-local', gatewayAuthorized: false };
    },
    async clearLocalSession() {
      return { ownerUid: null };
    },
  };
  const client = new DirectAiClient();

  try {
    await activateLocalSession({
      isNativeAvailable: () => true,
      plugin: identityPlugin,
      inspectOwnerNamespaces: async () => ({ owners: [] }),
      inspectLegacyBrowserOwners: () => [],
    });
    setServerGatewayEnabled(true);
    assert.equal(
      client.resolveTransportMode({
        transportMode: 'auto',
        isNativePlatform: () => true,
        nativeAvailable: () => true,
      }),
      'native'
    );
    assert.throws(
      () =>
        client.resolveTransportMode({
          transportMode: 'web_gateway',
          isNativePlatform: () => true,
          nativeAvailable: () => true,
        }),
      (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
    );
    assert.throws(
      () =>
        client.resolveTransportMode({
          transportMode: 'direct_fetch',
          isNativePlatform: () => true,
          nativeAvailable: () => true,
        }),
      (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
    );
    assert.throws(
      () =>
        client.resolveTransportMode({
          transportMode: 'auto',
          isNativePlatform: () => true,
          nativeAvailable: () => false,
        }),
      (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
    );
  } finally {
    setServerGatewayEnabled(false);
    await clearNativeLocalSession({
      isNativeAvailable: () => true,
      plugin: identityPlugin,
    });
    resetNativeBridgeActiveOwnerStateForTests();
  }
});


test('Android account session fails closed without NativeAiHttp even when an ephemeral key is present', async () => {
  const client = new DirectAiClient();
  let fetchCalls = 0;
  const fetchImpl: typeof fetch = async () => {
    fetchCalls += 1;
    return makeJsonResponse({ choices: [{ message: { content: 'must not run' } }] });
  };
  await assert.rejects(
    client.generate(
      { userPrompt: 'Do not expose key' },
      { keyId: 'key_android_no_plugin', ownerUid: 'uid_account', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
      {
        transportMode: 'auto',
        isNativePlatform: () => true,
        nativeAvailable: () => false,
        ephemeralApiKey: 'sk-test-never-send-from-js',
        fetchImpl,
      }
    ),
    (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
  );
  assert.equal(fetchCalls, 0);
});

test('Android Native Direct fails closed when NativeAiHttp is unavailable, even with an ephemeral key or direct_fetch override', async () => {
  const client = new DirectAiClient();
  let fetchCalls = 0;
  const fetchImpl: typeof fetch = async () => {
    fetchCalls += 1;
    return makeJsonResponse({ choices: [{ message: { content: 'must not run' } }] });
  };

  const request = { userPrompt: 'Must remain native' };
  const context = { keyId: 'key_native_missing_plugin', ownerUid: 'uid_android', provider: 'OpenAI' as const, modelId: 'gpt-6.2-sol' };

  await assert.rejects(
    client.generate(request, context, {
      transportMode: 'auto',
      isNativePlatform: () => true,
      nativeAvailable: () => false,
      ephemeralApiKey: 'sk-test-must-not-enter-js',
      fetchImpl,
    }),
    (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
  );

  await assert.rejects(
    client.generate(request, context, {
      transportMode: 'direct_fetch',
      isNativePlatform: () => true,
      nativeAvailable: () => false,
      ephemeralApiKey: 'sk-test-must-not-enter-js',
      fetchImpl,
    }),
    (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
  );

  assert.equal(fetchCalls, 0);
});


test('NativeAiHttp rejects malformed or oversized request envelopes before native dispatch', async () => {
  let executeCalls = 0;
  const plugin: NativeAiHttpPlugin = {
    async executeRequest() {
      executeCalls += 1;
      return { status: 200, headers: {}, body: '{}' };
    },
    async cancelRequest() {
      return { cancelled: true };
    },
  };
  const base: Parameters<typeof executeNativeBridgeHttpRequest>[0] = {
    plugin,
    provider: 'OpenAI',
    requestId: 'req_native_validation',
    keyId: 'key_native_validation',
    ownerUid: 'owner_native_validation',
    url: 'https://api.openai.com/v1/chat/completions',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    bodyJson: '{"model":"gpt-6.2-sol"}',
    responseStartTimeoutMs: 10_000,
    overallTimeoutMs: 60_000,
  };

  const invalidRequests: Array<Partial<typeof base>> = [
    { url: 'http://api.openai.com/v1/chat/completions' },
    { url: 'https://attacker.example/v1/chat/completions' },
    { url: 'https://api.openai.com/v1/chat/completions?api_key=secret' },
    { url: 'https://api.openai.com/v1/chat/completions?api%255fkey=secret' },
    { headers: { 'Bad Header': 'value' } },
    { headers: { 'X-Test': 'first\r\nInjected: yes' } },
    { bodyJson: 'not-json' },
    { timeoutMs: 500 },
    { method: 'PATCH' as NativeAiHttpRequest['method'] },
    { bodyJson: 'x'.repeat(16 * 1024 * 1024 + 1) },
  ];

  for (const invalid of invalidRequests) {
    await assert.rejects(
      executeNativeBridgeHttpRequest({ ...base, ...invalid }),
      (error: unknown) => error instanceof AiClientError
    );
  }
  assert.equal(executeCalls, 0, 'Invalid request envelopes must be rejected before bridge dispatch.');
});


test('Browser Preview Local Mode blocks Gateway and browser fetch regardless of saved preference', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  setActiveBrowserLocalSessionOwnerUid('browser_local_owner_456');
  let fetchCalls = 0;
  const client = new DirectAiClient();
  const runtime = {
    isNativePlatform: () => false,
    nativeAvailable: () => false,
    ephemeralApiKey: 'sk-browser-preview-secret-1234',
    fetchImpl: (async () => {
      fetchCalls += 1;
      return makeJsonResponse({ choices: [{ message: { content: 'unexpected' } }] });
    }) as typeof fetch,
  };

  try {
    for (const gatewayEnabled of [true, false]) {
      setServerGatewayEnabled(gatewayEnabled);
      await assert.rejects(
        client.generate(
          { userPrompt: 'This local prompt must not leave Browser Preview.' },
          { keyId: 'KEY_BROWSER_1', ownerUid: 'browser_local_owner_456', provider: 'OpenAI', modelId: 'gpt-6.2-sol' },
          runtime
        ),
        (err: unknown) => err instanceof AiClientError && err.code === 'PROVIDER_UNAVAILABLE'
      );
    }
    assert.equal(fetchCalls, 0, 'Browser Preview must not send prompts or local keys through browser fetch');
  } finally {
    setServerGatewayEnabled(false);
    setActiveBrowserLocalSessionOwnerUid(null);
    resetNativeBridgeActiveOwnerStateForTests();
  }
});


test('buildStoryArchitectureDirect accepts only explicit chapter counts from 2 through 12', async () => {
  clearActiveAiSelection(null);
  setActiveAiSelection('user_architecture_limits', {
    keyId: 'key_architecture_limits',
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    label: 'Claude Test',
    maskedApiKey: 'sk-ant-••••5555',
    connectionStatus: 'connected',
  });
  const controller = new AbortController();
  const byok = requireStudioByokContext('user_architecture_limits', controller.signal);
  const client = new DirectAiClient();

  const createArchitectureResponse = (count: number) => ({
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    modelDisplayName: 'Claude Sonnet 5.5',
    text: JSON.stringify({
      title: 'Validated Architecture',
      genre: ['Mystery'],
      story_bible: {
        premise: 'A mystery premise',
        theme: ['Truth'],
        tone: 'Noir',
        point_of_view: 'Third person',
        writing_style: 'Literary',
        central_conflict: 'A hidden clue',
        beginning_arc: 'Discovery',
        development_arc: 'Investigation',
        climax_arc: 'Confrontation',
        planned_ending: 'Resolution',
        major_revelations: [],
      },
      characters: [],
      world: { era_and_geography: 'Yangon', social_context: 'Modern', rules: [], locations: [], important_objects: [] },
      chapter_outline: Array.from({ length: count }, (_, index) => ({
        chapter_id: `CH_${String(index + 1).padStart(3, '0')}`,
        chapter_number: index + 1,
        title: `Chapter ${index + 1}`,
        objective: 'Advance the mystery',
        key_turning_point: 'A clue changes the investigation',
        planned_parts: [{
          part_number: 1,
          title: 'Opening',
          narrative_objective: 'Establish the next story beat',
          expected_characters: [],
          location_id: 'LOC_001',
        }],
      })),
      initial_plot_threads: [],
    }),
    finishReason: 'end_turn',
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    latencyMs: 1,
  });

  try {
    for (const count of [2, 12]) {
      const project = createEmptyProject(`PROJ_ARCH_${count}`, 'Architecture limit test');
      project.story_input.raw_idea = 'A mystery in Yangon';
      project.story_input.target_chapters = count;
      let capturedPrompt = '';
      const fetchImpl = mock.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        capturedPrompt = String(body.prompt ?? body.userPrompt ?? '');
        return makeJsonResponse(createArchitectureResponse(count));
      });
      const result = await buildStoryArchitectureDirect(project, '', byok, client, {
        transportMode: 'web_gateway',
        fetchImpl,
      });
      assert.equal(result.chapter_outline.length, count);
      assert.match(capturedPrompt, new RegExp(`- ${count} structured chapters`));
    }

    // A malformed structured response is not retried for ordinary providers by default.
    {
      const project = createEmptyProject('PROJ_ARCH_SCHEMA_RETRY', 'Schema retry guard test');
      project.story_input.raw_idea = 'A mystery in Yangon';
      project.story_input.target_chapters = 2;
      let requestCount = 0;
      const fetchImpl = mock.fn(async () => {
        requestCount += 1;
        return makeJsonResponse({
          provider: 'Claude',
          modelId: 'claude-sonnet-5-5',
          modelDisplayName: 'Claude Sonnet 5.5',
          text: '{"title":',
          finishReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          latencyMs: 1,
        });
      });
      await assert.rejects(
        buildStoryArchitectureDirect(project, '', byok, client, {
          transportMode: 'web_gateway',
          fetchImpl,
        }),
        /malformed JSON/
      );
      assert.equal(requestCount, 1, 'schema errors must not trigger paid repair retries by default');
    }

    for (const invalidCount of [0, 1, 13, 2.5, -1]) {
      const project = createEmptyProject(`PROJ_ARCH_INVALID_${String(invalidCount)}`, 'Invalid architecture limit test');
      project.story_input.raw_idea = 'A mystery in Yangon';
      project.story_input.target_chapters = invalidCount;
      let requestCount = 0;
      const fetchImpl = mock.fn(async () => {
        requestCount += 1;
        return makeJsonResponse(createArchitectureResponse(2));
      });
      await assert.rejects(
        buildStoryArchitectureDirect(project, '', byok, client, {
          transportMode: 'web_gateway',
          fetchImpl,
        }),
        (error: unknown) =>
          error instanceof Error &&
          /Build Story Architecture: target_chapters must be an integer between 2 and 12/.test(error.message) &&
          error.message.includes(String(invalidCount))
      );
      assert.equal(requestCount, 0, 'invalid chapter counts must fail before any provider request');
    }
  } finally {
    clearActiveAiSelection(null);
  }
});


test('Story Input quality gate carries unresolved ownership and disputed deed/debt claims without narrative blocking', () => {
  const resolvedDisputedDeedHook = {
    missing_information_report: [],
    contradictions_detected: [],
  };
  assert.doesNotThrow(() => assertStoryInputQualityGate(resolvedDisputedDeedHook));

  const missingRequiredOwnership = {
    missing_information_report: [{
      field: 'asset_legal_ownership',
      question_my: 'ပိုင်ဆိုင်မှုစာချုပ်အရ တရားဝင်ပိုင်ရှင်က မည်သူနည်း။',
      user_answer: null,
      importance: 'required' as const,
      status: 'missing' as const,
    }],
    contradictions_detected: [],
  };
  assert.doesNotThrow(() => assertStoryInputQualityGate(missingRequiredOwnership));

  const disputedDebtOwnership = {
    missing_information_report: [],
    contradictions_detected: ['The same exclusive deed is claimed by two unrelated parties; ownership remains disputed.'],
  };
  assert.doesNotThrow(() => assertStoryInputQualityGate(disputedDebtOwnership));
});


test('Bounded causal resolution contract locks immutable facts and resolves structured hooks without unrelated characters', () => {
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /protagonist identity, setting, central_conflict, planned_ending, and every user_defined_fact/);
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /open_plot_hooks and narrative_questions/);
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /explicit investigation or development path/);
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /must lead to the immutable planned_ending/);
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /Do not invent unrelated characters/);
  assert.match(BOUNDED_CAUSAL_RESOLUTION_CONTRACT, /existing fail-closed Story Input Quality Gate/);
});

test('Node E2E loads the repository Burmese language pack and naturalizes spoken dialogue', async () => {
  resetSpokenDialogueLanguagePackForTests();
  try {
    const pack = await loadSpokenDialogueLanguagePack();
    assert.equal(pack.packVersion, '1.0.0');
    assert.ok(pack.proseNaturalizationRules.length > 0);
    assert.ok(Object.values(pack.spokenDialogueExamples ?? {}).some((lines) => lines.length > 0));
    const instruction = buildBurmeseSpokenDialogueInstruction(pack);
    assert.match(instruction, /စကားပြောဟန်/u);
    assert.match(instruction, /Curated language-pack examples/u);
    assert.notEqual(
      naturalizeBurmeseDialogueLine('သူမသည် ကျွန်ုပ် သင့်အား ကူညီခဲ့သည်။', pack),
      'သူမသည် ကျွန်ုပ် သင့်အား ကူညီခဲ့သည်။'
    );
  } finally {
    resetSpokenDialogueLanguagePackForTests();
  }
});


function makeS1S5PolicyByok(
  stage: 1 | 2 | 3 | 4 | 5,
  enabled = true,
  provider: 'Claude' | 'Custom' = 'Claude',
  modelId = provider === 'Custom' ? 's1s5-test-model' : 'claude-sonnet-5-5'
) {
  const now = '2026-12-25T00:00:00.000Z';
  const key: PublicApiKeyMetadata = {
    keyId: 's1s5-policy-key',
    userId: 's1s5-policy-owner',
    provider,
    maskedApiKey: '••••••••',
    label: 'S1-S5 test key',
    providerLabel: null,
    apiBaseUrl: null,
    createdAt: now,
    updatedAt: now,
    lastTestedAt: null,
    connectionStatus: 'untested',
  };
  const byok: Parameters<typeof createStudioPoolManager>[0] = {
    keyId: key.keyId,
    keyName: key.label,
    ownerUid: key.userId,
    providerId: provider,
    modelId,
    poolKeys: [key],
    publishToGlobalStore: false,
    ...(enabled ? { s1S5Policy: true, s1S5Stage: stage } : {}),
  };
  byok.poolManager = createStudioPoolManager(byok);
  return byok;
}

function makeStudioStructuredJsonSpy() {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    generateStructuredJson: async (request: unknown) => {
      requests.push(request as Record<string, unknown>);
      return {
        concept_summary: 'A test concept grounded in the supplied story input.',
        logline: 'A protagonist must resolve one concrete conflict.',
        target_tone: 'Restrained dramatic mystery.',
        visual_direction: 'Photorealistic cinematic imagery with controlled contrast.',
      };
    },
  } as unknown as DirectAiClient;
  return { client, requests };
}

async function runS1S5Concept(
  byok: Parameters<typeof createStudioPoolManager>[0],
  client: DirectAiClient
): Promise<void> {
  await generateStoryConceptDirect(createEmptyProject('S1S5_POLICY_TEST', 'S1-S5 policy test'), null, byok, client);
}

test('S1-S5 opt-in sends one non-streaming fail-fast request with the 180-second hard deadline', async () => {
  const byok = makeS1S5PolicyByok(2);
  // A prebuilt legacy pool must not bypass the opt-in single-attempt policy.
  byok.poolManager = makeS1S5PolicyByok(2, false).poolManager;
  const { client, requests } = makeStudioStructuredJsonSpy();

  await runS1S5Concept(byok, client);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].stream, false);
  assert.equal(requests[0].maxJsonRetries, 0);
  assert.equal(requests[0].retryTransientErrors, false);
  assert.equal(requests[0].hardDeadlineMs, 180_000);
  assert.equal(requests[0].maxTokens, 16_384);
  assert.equal(requests[0].onChunk, undefined);
  assert.equal((byok.poolManager as unknown as { failFast: boolean }).failFast, true);
  assert.equal(byok.s1S5CallBudget?.used, 1);
});

test('S1-S5 stage budgets are 8192 for Stage 1 and 16384 for Stages 2-5, clamped to model limits', async () => {
  for (const stage of [1, 2, 3, 4, 5] as const) {
    const byok = makeS1S5PolicyByok(stage);
    const { client, requests } = makeStudioStructuredJsonSpy();
    await runS1S5Concept(byok, client);
    assert.equal(requests[0].maxTokens, stage === 1 ? 8_192 : 16_384, `unexpected token budget for Stage ${stage}`);
  }

  const constrained = makeS1S5PolicyByok(4, true, 'Custom', 's1s5-low-output-model');
  const baseModel = resolveProviderModel('Custom', 's1s5-low-output-model');
  constrained.discoveredModels = [{
    ...baseModel,
    capabilities: { ...baseModel.capabilities, maxOutputTokensLimit: 4_096 },
  }];
  const { client, requests } = makeStudioStructuredJsonSpy();
  await runS1S5Concept(constrained, client);
  assert.equal(requests[0].maxTokens, 4_096);
});

test('S1-S5 shared 20-call cap blocks call 21 before the client dispatch callback', async () => {
  const byok = makeS1S5PolicyByok(3);
  const { client, requests } = makeStudioStructuredJsonSpy();

  for (let call = 0; call < 20; call += 1) {
    await runS1S5Concept(byok, client);
  }

  assert.equal(byok.s1S5CallBudget?.used, 20);
  assert.equal(requests.length, 20);
  await assert.rejects(
    () => runS1S5Concept(byok, client),
    (error: unknown) =>
      error instanceof AiClientError &&
      error.code === 'INVALID_REQUEST' &&
      /20\/20.*blocked before network dispatch/.test(error.message)
  );
  assert.equal(byok.s1S5CallBudget?.used, 20);
  assert.equal(requests.length, 20);
});

test('S1-S5 call budget is shared across copied session context and its pool factory', async () => {
  const byok = makeS1S5PolicyByok(5);
  const sharedBudget = byok.s1S5CallBudget;
  const sessionContext: Parameters<typeof createStudioSessionPoolManager>[0] = { ...byok };
  sessionContext.poolManager = createStudioSessionPoolManager(sessionContext);

  assert.equal(sessionContext.s1S5CallBudget, sharedBudget);
  assert.equal((sessionContext.poolManager as unknown as { failFast: boolean }).failFast, true);

  const { client, requests } = makeStudioStructuredJsonSpy();
  await runS1S5Concept(sessionContext, client);
  assert.equal(sharedBudget?.used, 1);
  assert.equal(requests.length, 1);
});

test('default V1 Studio flow keeps streaming and does not inherit the S1-S5 hard cap', async () => {
  const byok = makeS1S5PolicyByok(2, false);
  const { client, requests } = makeStudioStructuredJsonSpy();

  await runS1S5Concept(byok, client);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].stream, true);
  assert.equal(requests[0].hardDeadlineMs, undefined);
  assert.equal(requests[0].maxTokens, undefined);
  assert.equal((byok.poolManager as unknown as { failFast: boolean }).failFast, false);
  assert.equal(byok.s1S5CallBudget, undefined);
});


test('Studio Custom JSON repair keeps one default retry only when S1-S5 policy is disabled', async () => {
  const validContent = JSON.stringify({
    concept_summary: 'A test concept grounded in the supplied story input.',
    logline: 'A protagonist must resolve one concrete conflict.',
    target_tone: 'Restrained dramatic mystery.',
    visual_direction: 'Photorealistic cinematic imagery with controlled contrast.',
  });

  const runCase = async (policyEnabled: boolean) => {
    const byok = makeS1S5PolicyByok(2, policyEnabled, 'Custom', 'claude-haiku-5.5');
    byok.apiBaseUrl = 'https://freemodel.in/v1';
    const observedRetryLimits: number[] = [];
    const delegate = new DirectAiClient();
    const client = {
      async generateStructuredJson<T>(
        request: Parameters<DirectAiClient['generateStructuredJson']>[0],
        context: Parameters<DirectAiClient['generateStructuredJson']>[1],
        runtime?: Parameters<DirectAiClient['generateStructuredJson']>[2]
      ): Promise<T> {
        observedRetryLimits.push(request.maxJsonRetries ?? -1);
        // Keep this transport test deterministic while exercising the exact Studio retry limit.
        return delegate.generateStructuredJson<T>({ ...request, stream: false }, context, runtime);
      },
    } as unknown as DirectAiClient;

    let fetchCalls = 0;
    const fetchImpl: typeof fetch = async () => {
      fetchCalls += 1;
      const content = fetchCalls === 1 ? 'not-json' : validContent;
      return makeJsonResponse({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    };

    const generate = () => generateStoryConceptDirect(
      createEmptyProject('CUSTOM_REPAIR_POLICY_TEST', 'Custom repair policy test'),
      null,
      byok,
      client,
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: 'fm_mock_custom_repair_policy_key',
        fetchImpl,
      }
    );

    if (policyEnabled) {
      await assert.rejects(generate(), (error: unknown) =>
        error instanceof AiClientError && error.code === 'INVALID_PROVIDER_RESPONSE'
      );
    } else {
      const result = await generate();
      assert.equal(result.concept_summary, 'A test concept grounded in the supplied story input.');
    }

    assert.equal(observedRetryLimits.length, 1);
    assert.equal(observedRetryLimits[0], policyEnabled ? 0 : 1);
    assert.equal(fetchCalls, policyEnabled ? 1 : 2);
  };

  await runCase(false);
  await runCase(true);
});
