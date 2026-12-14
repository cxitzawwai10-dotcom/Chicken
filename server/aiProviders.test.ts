import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from '@google/genai';
import { AiGatewayError } from './aiErrors';
import {
  getDefaultModelForProvider,
  getProviderModelsCatalog,
  isRetiredOrDeprecatedModelId,
  isStrictOpenAiSchemaCompatible,
  resolveProviderModel,
  toStandardJsonSchema,
} from './aiModels';
import { claudeAdapter } from './aiProviders/claudeAdapter';
import { customOpenAiAdapter } from './aiProviders/customOpenAiAdapter';
import { geminiAdapter, type GeminiClientFactory } from './aiProviders/geminiAdapter';
import { openaiAdapter } from './aiProviders/openaiAdapter';
import { createPinnedHttpsFetch } from './pinnedHttpsFetch';
import { DirectAiClient } from '../src/core/ai/DirectAiClient';
import type { NativeAiHttpPlugin, NativeAiHttpRequest } from '../src/core/ai/NativeAiHttpPlugin';
import { inferCapabilitiesForDiscoveredModel } from '../src/core/ai/models';
import { buildOpenAiModelsEndpoint, discoverOpenAiModels } from './aiModelDiscovery';
import {
  assertSafeCustomBaseUrlForOutboundFetch,
  resolveSafeCustomProviderTarget,
  isDisallowedIpAddress,
  validateCustomProviderBaseUrl,
} from './urlSecurity';

function createSseReadableStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

test('OpenAI model discovery endpoint uses the configured compatible Base URL and official default', () => {
  assert.equal(buildOpenAiModelsEndpoint(null), 'https://api.openai.com/v1/models');
  assert.equal(buildOpenAiModelsEndpoint('https://api.freemodel.in/v1///'), 'https://api.freemodel.in/v1/models');
});

test('OpenAI custom host with unsupported /models is verified through /chat/completions using the custom model ID', async () => {
  const requested: Array<{ url: string; init?: RequestInit }> = [];
  const outcome = await discoverOpenAiModels(
    'fm_test-compatible-key',
    'https://api.freemodel.in/v1',
    {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (input, init) => {
        const url = String(input);
        requested.push({ url, init });
        if (url.endsWith('/models')) return new Response('not supported', { status: 404 });
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
      },
    },
    new AbortController().signal,
    'vendor/model-id'
  );
  assert.equal(outcome.source, 'chat_verified_fallback');
  assert.equal(outcome.models[0].modelId, 'vendor/model-id');
  assert.equal(requested[0].url, 'https://api.freemodel.in/v1/models');
  assert.equal(requested[1].url, 'https://api.freemodel.in/v1/chat/completions');
  assert.equal(JSON.parse(String(requested[1].init?.body)).model, 'vendor/model-id');
});

test('urlSecurity validates HTTPS custom URLs and blocks private/loopback/metadata/IPv4-mapped SSRF targets', async () => {
  assert.equal(validateCustomProviderBaseUrl('https://api.together.xyz/v1/').ok, true);
  assert.equal(validateCustomProviderBaseUrl('http://api.together.xyz/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://localhost:8443/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://127.0.0.1/v1').ok, false);
  // WHATWG URL canonicalizes legacy numeric IPv4 forms; validate the parsed host too.
  assert.equal(validateCustomProviderBaseUrl('https://2130706433/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://0x7f000001/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://0177.0.0.1/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://127.1/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://169.254.169.254/latest').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://metadata.google.internal/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://[::ffff:127.0.0.1]/v1').ok, false);
  assert.equal(validateCustomProviderBaseUrl('https://user:pass@api.together.xyz/v1').ok, false);

  assert.equal(isDisallowedIpAddress('::ffff:7f00:1'), true);
  assert.equal(isDisallowedIpAddress('::ffff:169.254.169.254'), true);
  assert.equal(isDisallowedIpAddress('::7f00:1'), true);
  assert.equal(isDisallowedIpAddress('100::1'), true);
  assert.equal(isDisallowedIpAddress('2001:db8::1'), true);
  assert.equal(isDisallowedIpAddress('2001:0::1'), true);
  assert.equal(isDisallowedIpAddress('2002::1'), true);
  assert.equal(isDisallowedIpAddress('3fff::1'), true);
  assert.equal(isDisallowedIpAddress('2001:4860:4860::8888'), false);
  assert.equal(isDisallowedIpAddress('192.0.0.10'), true);
  assert.equal(isDisallowedIpAddress('192.0.2.10'), true);
  assert.equal(isDisallowedIpAddress('192.0.1.10'), false);
  assert.equal(isDisallowedIpAddress('192.88.99.1'), true);
  assert.equal(isDisallowedIpAddress('198.51.100.7'), true);
  assert.equal(isDisallowedIpAddress('203.0.113.9'), true);
  assert.equal(isDisallowedIpAddress('8.8.8.8'), false);

  await assert.rejects(
    () =>
      assertSafeCustomBaseUrlForOutboundFetch('https://evil.example.com/v1', async () => [
        { address: '10.0.0.5', family: 4 },
      ]),
    /restricted network address/i
  );

  await assert.rejects(
    () =>
      assertSafeCustomBaseUrlForOutboundFetch('https://evil-meta.example.com/v1', async () => [
        { address: '169.254.169.254', family: 4 },
      ]),
    /restricted network address/i
  );

  const safeUrl = await assertSafeCustomBaseUrlForOutboundFetch(
    'https://public-llm.example.com/v1/',
    async () => [{ address: '93.184.216.34', family: 4 }]
  );
  assert.equal(safeUrl, 'https://public-llm.example.com/v1');

  const pinnedTarget = await resolveSafeCustomProviderTarget(
    'https://public-llm.example.com/v1',
    async () => [{ address: '93.184.216.34', family: 4 }]
  );
  assert.equal(pinnedTarget.hostname, 'public-llm.example.com');
  const ipv6Target = await resolveSafeCustomProviderTarget(
    'https://[2001:4860:4860::8888]/v1'
  );
  assert.equal(ipv6Target.hostname, '2001:4860:4860::8888');
  assert.deepEqual(ipv6Target.addresses, [{ address: '2001:4860:4860::8888', family: 6 }]);
  assert.deepEqual(pinnedTarget.addresses, [{ address: '93.184.216.34', family: 4 }]);

  await assert.rejects(
    () => resolveSafeCustomProviderTarget(
      'https://public-llm.example.com/v1',
      async () => [{ address: '93.184.216.34', family: 6 }]
    ),
    /restricted network address/i
  );

  const pinnedFetch = createPinnedHttpsFetch(
    'public-llm.example.com',
    [{ address: '93.184.216.34', family: 4 }]
  );
  await assert.rejects(
    () => pinnedFetch('https://attacker.example/v1/chat/completions'),
    /cannot change its HTTPS origin/i
  );
  assert.throws(
    () => createPinnedHttpsFetch('public-llm.example.com', [{ address: '127.0.0.1', family: 4 }]),
    /valid pinned address set/i
  );
});

test('aiModels catalog contains verified active models, separates modelId from displayName, and rejects retired/deprecated/cross-provider models', () => {
  const catalog = getProviderModelsCatalog();
  assert.ok(catalog.OpenAI.length >= 5);
  assert.equal(catalog.Gemini.length, 1);
  assert.equal(catalog.Gemini[0].modelId, 'gemini-4-hydrogen');
  assert.ok(catalog.Claude.length >= 6);
  assert.ok(catalog.Custom.length >= 1);

  for (const [provider, models] of Object.entries(catalog)) {
    for (const m of models) {
      assert.ok(m.modelId.length > 0);
      assert.ok(m.displayName.length > 0);
      assert.notEqual(
        m.modelId,
        m.displayName,
        `Expected modelId and displayName to remain distinct for ${provider}:${m.modelId}`
      );
      assert.equal(
        isRetiredOrDeprecatedModelId(m.modelId),
        false,
        `Curated catalog must not contain retired/deprecated model: ${m.modelId}`
      );
    }
  }

  const openaiDefault = getDefaultModelForProvider('OpenAI');
  assert.equal(openaiDefault.modelId, 'gpt-6.2-sol');
  assert.equal(openaiDefault.displayName, 'GPT-6.2 Sol');
  assert.equal(openaiDefault.capabilities.usesMaxCompletionTokens, true);
  assert.equal(openaiDefault.capabilities.supportsTemperature, false);
  assert.equal(openaiDefault.capabilities.maxOutputTokensLimit, 128000);

  const geminiDefault = getDefaultModelForProvider('Gemini');
  assert.equal(geminiDefault.modelId, 'gemini-4-hydrogen');
  assert.equal(geminiDefault.displayName, 'Gemini 4 Hydrogen');
  assert.equal(geminiDefault.capabilities.supportsTemperature, false);

  const claudeDefault = getDefaultModelForProvider('Claude');
  assert.equal(claudeDefault.modelId, 'claude-sonnet-5-5');
  assert.equal(claudeDefault.displayName, 'Claude Sonnet 5.5');
  assert.equal(claudeDefault.capabilities.supportsTemperature, false);
  assert.equal(claudeDefault.capabilities.supportsStructuredSchema, true);
  assert.equal(claudeDefault.capabilities.maxOutputTokensLimit, 128000);

  // Retired/deprecated models must be rejected
  const retiredChecks: Array<['OpenAI' | 'Gemini' | 'Claude', string]> = [
    ['OpenAI', 'o4-mini'],
    ['OpenAI', 'gpt-4.1-mini'],
    ['OpenAI', 'gpt-4.1'],
    ['OpenAI', 'gpt-4o'],
    ['OpenAI', 'gpt-4o-mini'],
    ['Claude', 'claude-sonnet-4-20250514'],
    ['Claude', 'claude-opus-4-20250514'],
    ['Claude', 'claude-3-7-sonnet-20250219'],
    ['Claude', 'claude-3-5-haiku-20241022'],
    ['Gemini', 'gemini-1.5-flash'],
    ['Gemini', 'gemini-2.0-flash'],
  ];

  for (const [provider, retiredId] of retiredChecks) {
    assert.throws(
      () => resolveProviderModel(provider, retiredId),
      (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400,
      `Expected retired/deprecated model ${retiredId} to be rejected`
    );
  }

  // Cross-provider mismatch must be rejected
  assert.throws(
    () => resolveProviderModel('OpenAI', 'claude-sonnet-5-5'),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );

  // Unknown or disallowed Gemini models must be rejected
  assert.throws(
    () => resolveProviderModel('Gemini', 'nonexistent-model-xyz'),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );
  assert.throws(
    () => resolveProviderModel('Gemini', 'gemini-3.5-flash-lite'),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );
  assert.throws(
    () => resolveProviderModel('Gemini', 'gemini-4-neon'),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );

  const customModel = resolveProviderModel('Custom', 'meta-llama/llama-3.3-70b-instruct');
  assert.equal(customModel.provider, 'Custom');
  assert.equal(customModel.modelId, 'meta-llama/llama-3.3-70b-instruct');
  assert.equal(customModel.displayName, 'Custom (meta-llama/llama-3.3-70b-instruct)');
});

test('toStandardJsonSchema converts @google/genai Type schemas to standard JSON Schema for OpenAI and Claude', () => {
  const googleSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      tags: { type: Type.ARRAY, items: { type: Type.STRING } },
      optionalNote: { type: Type.STRING },
    },
    required: ['title', 'tags'],
  };

  const converted = toStandardJsonSchema(googleSchema);
  assert.equal(converted.type, 'object');
  assert.equal(converted.additionalProperties, false);
  const props = converted.properties as Record<string, Record<string, unknown>>;
  assert.equal(props.title.type, 'string');
  assert.equal(props.tags.type, 'array');
  assert.equal((props.tags.items as Record<string, unknown>).type, 'string');
  assert.equal(isStrictOpenAiSchemaCompatible(converted), false);

  const strictSchema = toStandardJsonSchema({
    type: Type.OBJECT,
    properties: { title: { type: Type.STRING } },
    required: ['title'],
  });
  assert.equal(isStrictOpenAiSchemaCompatible(strictSchema), true);
});

test('openaiAdapter formats GPT-6 requests with max_completion_tokens, omits temperature, supports json_schema and SSE streaming', async () => {
  const secretKey = 'sk-test-openai-secret-9999';
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const solModel = resolveProviderModel('OpenAI', 'gpt-6.2-sol');
  const standardRes = await openaiAdapter.generate(
    secretKey,
    {
      model: solModel,
      systemInstruction: 'You are helpful.',
      userPrompt: 'Return JSON',
      temperature: 0.4, // Must be omitted for GPT-6 reasoning models
      maxTokens: 1024,
      responseFormat: 'json',
      responseSchema: {
        type: Type.OBJECT,
        properties: { ok: { type: Type.BOOLEAN } },
        required: ['ok'],
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(capturedUrl, 'https://api.openai.com/v1/chat/completions');
  assert.equal(capturedInit?.redirect, 'error');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${secretKey}`);
  const parsedBody = JSON.parse(String(capturedInit?.body));
  assert.equal(parsedBody.model, 'gpt-6.2-sol');
  assert.equal('temperature' in parsedBody, false);
  assert.equal('max_tokens' in parsedBody, false);
  assert.equal(parsedBody.max_completion_tokens, 1024);
  assert.equal(parsedBody.response_format.type, 'json_schema');
  assert.equal(parsedBody.response_format.json_schema.strict, true);
  assert.equal(parsedBody.response_format.json_schema.schema.type, 'object');
  assert.equal(standardRes.text, '{"ok":true}');
  assert.equal(standardRes.usage.totalTokens, 20);

  // Fallback to json_object when no schema is supplied
  const lunaModel = resolveProviderModel('OpenAI', 'gpt-6-luna');
  await openaiAdapter.generate(
    secretKey,
    {
      model: lunaModel,
      userPrompt: 'Return plain JSON',
      responseFormat: 'json',
      maxTokens: 2048,
    },
    { fetchImpl: mockFetch }
  );
  const lunaBody = JSON.parse(String(capturedInit?.body));
  assert.equal(lunaBody.model, 'gpt-6-luna');
  assert.equal(lunaBody.max_completion_tokens, 2048);
  assert.deepEqual(lunaBody.response_format, { type: 'json_object' });

  // SSE streaming
  const deltas: string[] = [];
  const sseFetch: typeof fetch = async () =>
    new Response(
      createSseReadableStream([
        'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Yangon"},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n',
        'data: [DONE]\n\n',
      ]),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );

  const streamRes = await openaiAdapter.generate(
    secretKey,
    {
      model: solModel,
      userPrompt: 'Stream test',
      stream: true,
      onChunk: (d) => deltas.push(d),
    },
    { fetchImpl: sseFetch }
  );
  assert.deepEqual(deltas, ['Hello ', 'Yangon']);
  assert.equal(streamRes.text, 'Hello Yangon');
  assert.equal(streamRes.usage.totalTokens, 7);
});

test('geminiAdapter uses gemini-4-hydrogen exclusively, supports structured JSON schema & streaming, and rejects other Gemini models', async () => {
  const capturedCalls: Record<string, unknown>[] = [];
  const mockFactory: GeminiClientFactory = () => ({
    models: {
      async generateContent(params) {
        capturedCalls.push(params);
        return {
          text: '{"title":"ပုဂံည"}',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 },
        } as never;
      },
      async generateContentStream(params) {
        capturedCalls.push(params);
        return (async function* () {
          yield { text: 'မြန်မာ ', candidates: [] } as never;
          yield {
            text: 'ဝတ္ထု',
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 3, totalTokenCount: 7 },
          } as never;
        })();
      },
    },
  });

  const g4Model = resolveProviderModel('Gemini', 'gemini-4-hydrogen');
  const res = await geminiAdapter.generate(
    'AIza-fake-gemini-key',
    {
      model: g4Model,
      systemInstruction: 'Burmese author',
      userPrompt: 'Write JSON',
      temperature: 0.7, // must be omitted for gemini-4-hydrogen
      thinkingLevel: 'LOW',
      responseFormat: 'json',
      responseSchema: { type: Type.OBJECT, properties: { title: { type: Type.STRING } } },
    },
    { geminiClientFactory: mockFactory }
  );

  assert.equal(res.text, '{"title":"ပုဂံည"}');
  assert.equal(res.usage.totalTokens, 30);
  const cfg = capturedCalls[0].config as Record<string, unknown>;
  assert.equal('temperature' in cfg, false);
  assert.equal(cfg.responseMimeType, 'application/json');
  assert.ok(cfg.thinkingConfig);

  const chunks: string[] = [];
  const streamRes = await geminiAdapter.generate(
    'AIza-fake-gemini-key',
    {
      model: g4Model,
      userPrompt: 'Stream prose',
      temperature: 0.6, // still omitted on gemini-4-hydrogen
      stream: true,
      onChunk: (d) => chunks.push(d),
    },
    { geminiClientFactory: mockFactory }
  );
  assert.deepEqual(chunks, ['မြန်မာ ', 'ဝတ္ထု']);
  assert.equal(streamRes.text, 'မြန်မာ ဝတ္ထု');
  const cfg2 = capturedCalls[1].config as Record<string, unknown>;
  assert.equal('temperature' in cfg2, false);

  await assert.rejects(
    () =>
      geminiAdapter.generate(
        'AIza-fake-gemini-key',
        {
          model: { ...g4Model, modelId: 'gemini-3.5-flash-lite' },
          userPrompt: 'Should fail',
        },
        { geminiClientFactory: mockFactory }
      ),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'UNSUPPORTED_MODEL' && err.statusCode === 400
  );
});

test('claudeAdapter formats Anthropic headers, omits temperature on Claude 5.5, sets output_config.format, handles multimodal and SSE streams', async () => {
  const secretKey = 'sk-ant-test-secret-8888';
  let capturedHeaders: Record<string, string> = {};
  let capturedPayload: Record<string, unknown> = {};

  const mockFetch: typeof fetch = async (_url, init) => {
    capturedHeaders = (init?.headers as Record<string, string>) ?? {};
    capturedPayload = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({
        content: [{ type: 'text', text: '{"scene":"moonlight"}' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 18, output_tokens: 9 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  // Claude 5.5 must omit temperature and emit output_config.format when responseSchema is provided
  const claude5Model = resolveProviderModel('Claude', 'claude-sonnet-5-5');
  const res = await claudeAdapter.generate(
    secretKey,
    {
      model: claude5Model,
      systemInstruction: 'Director mode',
      userPrompt: 'Inspect frame',
      contentsParts: [{ inlineData: { mimeType: 'image/png', data: 'AQID' } }],
      responseFormat: 'json',
      responseSchema: {
        type: Type.OBJECT,
        properties: { scene: { type: Type.STRING } },
        required: ['scene'],
      },
      temperature: 0.5,
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(capturedHeaders['x-api-key'], secretKey);
  assert.equal(capturedHeaders['anthropic-version'], '2023-06-01');
  assert.equal('temperature' in capturedPayload, false);
  assert.match(String(capturedPayload.system), /Director mode/);
  const outputConfig = capturedPayload.output_config as {
    format?: { type?: string; schema?: Record<string, unknown> };
  };
  assert.equal(outputConfig?.format?.type, 'json_schema');
  assert.equal(outputConfig?.format?.schema?.type, 'object');
  assert.equal(outputConfig?.format?.schema?.additionalProperties, false);
  const userMsg = (capturedPayload.messages as Array<{ content: Array<{ type: string }> }>)[0];
  assert.equal(userMsg.content[0].type, 'image');
  assert.equal(userMsg.content[1].type, 'text');
  assert.equal(res.usage.totalTokens, 27);

  // Claude 4.6 allows temperature
  const claude46Model = resolveProviderModel('Claude', 'claude-sonnet-4-6');
  await claudeAdapter.generate(
    secretKey,
    {
      model: claude46Model,
      userPrompt: 'Creative line',
      temperature: 0.7,
    },
    { fetchImpl: mockFetch }
  );
  assert.equal(capturedPayload.temperature, 0.7);

  // SSE stream
  const deltas: string[] = [];
  const sseFetch: typeof fetch = async () =>
    new Response(
      createSseReadableStream([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"မင်္ဂလာပါ"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
      ]),
      { status: 200 }
    );

  const streamRes = await claudeAdapter.generate(
    secretKey,
    {
      model: claude5Model,
      userPrompt: 'Greet',
      stream: true,
      onChunk: (d) => deltas.push(d),
    },
    { fetchImpl: sseFetch }
  );
  assert.deepEqual(deltas, ['မင်္ဂလာပါ']);
  assert.equal(streamRes.text, 'မင်္ဂလာပါ');
  assert.equal(streamRes.usage.totalTokens, 14);
});

test('customOpenAiAdapter validates base URL, blocks SSRF DNS resolution, and appends /chat/completions safely', async () => {
  const customModel = resolveProviderModel('Custom', 'qwen2.5-72b-instruct');

  await assert.rejects(
    () =>
      customOpenAiAdapter.generate(
        'custom-key',
        { model: customModel, userPrompt: 'Hello' },
        { apiBaseUrl: null }
      ),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'INVALID_CUSTOM_URL'
  );

  await assert.rejects(
    () =>
      customOpenAiAdapter.generate(
        'custom-key',
        { model: customModel, userPrompt: 'Hello' },
        {
          apiBaseUrl: 'https://internal-ssrf.example.com/v1',
          dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
        }
      ),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'INVALID_CUSTOM_URL'
  );

  let calledEndpoint = '';
  const result = await customOpenAiAdapter.generate(
    'custom-key-secret',
    { model: customModel, userPrompt: 'Ping' },
    {
      apiBaseUrl: 'https://llm.example.com/v1/',
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (url) => {
        calledEndpoint = String(url);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Pong from custom provider' }, finish_reason: 'stop' }],
          }),
          { status: 200 }
        );
      },
    }
  );
  assert.equal(calledEndpoint, 'https://llm.example.com/v1/chat/completions');
  assert.equal(result.text, 'Pong from custom provider');
});

test('adapters normalize 401/402/403/404/429/503, network, timeout, abort errors and scrub secrets', async () => {
  const model = resolveProviderModel('OpenAI', 'gpt-6.2-sol');
  const rawSecret = 'sk-super-sensitive-token-value-12345';

  const statusCases: Array<[number, string, string]> = [
    [401, `Unauthorized key ${rawSecret}`, 'INVALID_API_KEY'],
    [402, 'Insufficient credits balance', 'INSUFFICIENT_CREDITS'],
    [403, 'Permission denied for project', 'EXPIRED_OR_REVOKED_KEY'],
    [404, 'Model not found', 'UNSUPPORTED_MODEL'],
    [429, 'Rate limit exceeded', 'PROVIDER_RATE_LIMITED'],
    [503, 'Service unavailable', 'PROVIDER_UNAVAILABLE'],
  ];

  for (const [status, body, expectedCode] of statusCases) {
    await assert.rejects(
      () =>
        openaiAdapter.generate(
          rawSecret,
          { model, userPrompt: 'Test' },
          { fetchImpl: async () => new Response(body, { status }) }
        ),
      (err: unknown) => {
        assert.ok(err instanceof AiGatewayError);
        assert.equal(err.code, expectedCode);
        assert.equal(err.message.includes(rawSecret), false);
        return true;
      }
    );
  }

  // Network error
  await assert.rejects(
    () =>
      openaiAdapter.generate(
        rawSecret,
        { model, userPrompt: 'Test' },
        {
          fetchImpl: async () => {
            throw new Error(`ECONNREFUSED while sending ${rawSecret}`);
          },
        }
      ),
    (err: unknown) =>
      err instanceof AiGatewayError &&
      err.code === 'NETWORK_ERROR' &&
      !err.message.includes(rawSecret)
  );

  // Timeout error
  await assert.rejects(
    () =>
      openaiAdapter.generate(
        rawSecret,
        { model, userPrompt: 'Test', timeoutMs: 30 },
        {
          fetchImpl: async (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), {
                once: true,
              });
            }),
        }
      ),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'REQUEST_TIMEOUT'
  );

  // External cancellation
  const externalController = new AbortController();
  setTimeout(() => externalController.abort(new Error('User cancelled')), 20);
  await assert.rejects(
    () =>
      openaiAdapter.generate(
        rawSecret,
        { model, userPrompt: 'Test', timeoutMs: 5000, signal: externalController.signal },
        {
          fetchImpl: async (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), {
                once: true,
              });
            }),
        }
      ),
    (err: unknown) => err instanceof AiGatewayError && err.code === 'REQUEST_ABORTED'
  );
});


test('Custom provider forces JSON mode and extracts fenced or decorated JSON', async () => {
  const model = resolveProviderModel('Custom', 'claude-haiku-5.5');
  let payload: Record<string, unknown> = {};
  const result = await customOpenAiAdapter.generate(
    'custom-json-test-key',
    { model, userPrompt: 'Return JSON', responseFormat: 'json' },
    {
      apiBaseUrl: 'https://freemodel.in/v1',
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (_url, init) => {
        payload = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({
          choices: [{ message: { content: '*Here is the result:*\n```json\n{"ok":true,"items":[1,2]}\n```*' }, finish_reason: 'stop' }],
        }), { status: 200 });
      },
    }
  );
  assert.deepEqual(payload.response_format, { type: 'json_object' });
  assert.equal(result.text, '{"ok":true,"items":[1,2]}');
  assert.doesNotThrow(() => JSON.parse(result.text));
});


test('Custom Native Direct forces JSON mode and extracts JSON from markdown-decorated output', async () => {
  const captured: NativeAiHttpRequest[] = [];
  const nativePlugin: NativeAiHttpPlugin = {
    async executeRequest(options) {
      captured.push(options);
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          choices: [{ message: { content: '*```json\n{"scene":"opening","ok":true}\n```*' }, finish_reason: 'stop' }],
        }),
      };
    },
    async cancelRequest() { return { cancelled: true }; },
  };
  const modelId = 'claude-haiku-5.5';
  const client = new DirectAiClient();
  const result = await client.generate(
    { userPrompt: 'Return JSON', responseFormat: 'json' },
    {
      keyId: 'key_custom_json',
      ownerUid: 'device_local_owner_123',
      provider: 'Custom',
      modelId,
      apiBaseUrl: 'https://freemodel.in/v1',
      discoveredModels: [{
        provider: 'OpenAI',
        modelId,
        displayName: modelId,
        capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', modelId),
      }],
    },
    { transportMode: 'native', nativeAvailable: () => true, nativePlugin }
  );
  assert.equal(result.text, '{"scene":"opening","ok":true}');
  const requestBody = JSON.parse(captured[0].bodyJson ?? '{}');
  assert.deepEqual(requestBody.response_format, { type: 'json_object' });
});
