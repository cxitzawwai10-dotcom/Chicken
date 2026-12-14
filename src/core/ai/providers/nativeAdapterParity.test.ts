import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectAiClient } from '../DirectAiClient';
import { inferCapabilitiesForDiscoveredModel } from '../models';
import type { NativeAiHttpPlugin, NativeAiHttpRequest } from '../NativeAiHttpPlugin';
import type { AiProviderId } from '../types';

const PROVIDER_CASES: Array<{
  provider: AiProviderId;
  modelId: string;
  apiBaseUrl?: string;
  expectedUrl: string;
  response: unknown;
  expectedText: string;
}> = [
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    expectedUrl: 'https://api.openai.com/v1/chat/completions',
    response: { choices: [{ message: { content: 'OpenAI native response' }, finish_reason: 'stop' }] },
    expectedText: 'OpenAI native response',
  },
  {
    provider: 'OpenAI', modelId: 'free-model/chat-model', apiBaseUrl: 'https://api.freemodel.in/v1',
    expectedUrl: 'https://api.freemodel.in/v1/chat/completions',
    response: { choices: [{ message: { content: 'FreeModel native response' }, finish_reason: 'stop' }] },
    expectedText: 'FreeModel native response',
  },
  {
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    expectedUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent',
    response: { candidates: [{ content: { parts: [{ text: 'Gemini native response' }] }, finishReason: 'STOP' }] },
    expectedText: 'Gemini native response',
  },
  {
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    expectedUrl: 'https://api.anthropic.com/v1/messages',
    response: { content: [{ type: 'text', text: 'Claude native response' }], stop_reason: 'end_turn' },
    expectedText: 'Claude native response',
  },
  {
    provider: 'Custom',
    modelId: 'default-custom-model',
    apiBaseUrl: 'https://custom.example.com/v1',
    expectedUrl: 'https://custom.example.com/v1/chat/completions',
    response: { choices: [{ message: { content: 'Custom native response' }, finish_reason: 'stop' }] },
    expectedText: 'Custom native response',
  },
];

test('Native Direct provider parity: all four adapters use the native keyId-only bridge', async () => {
  for (const scenario of PROVIDER_CASES) {
    const captured: NativeAiHttpRequest[] = [];
    const nativePlugin: NativeAiHttpPlugin = {
      async executeRequest(options) {
        captured.push(options);
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(scenario.response),
        };
      },
      async cancelRequest() {
        return { cancelled: true };
      },
    };

    const client = new DirectAiClient();
    const result = await client.generate(
      { userPrompt: 'Verify native provider adapter parity.' },
      {
        keyId: `key_${scenario.provider.toLowerCase()}`,
        ownerUid: 'device_local_owner_123',
        provider: scenario.provider,
        modelId: scenario.modelId,
        ...(scenario.apiBaseUrl ? {
          apiBaseUrl: scenario.apiBaseUrl,
          discoveredModels: [{
            provider: 'OpenAI' as const,
            modelId: scenario.modelId,
            displayName: scenario.modelId,
            capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', scenario.modelId),
          }],
        } : {}),
      },
      {
        transportMode: 'native',
        nativeAvailable: () => true,
        nativePlugin,
      }
    );

    assert.equal(result.provider, scenario.provider);
    assert.equal(result.text, scenario.expectedText);
    assert.equal(captured.length, 1, `${scenario.provider} must issue exactly one native request`);

    const request = captured[0];
    assert.equal(request.provider, scenario.provider);
    assert.equal(request.keyId, `key_${scenario.provider.toLowerCase()}`);
    assert.equal(request.ownerUid, 'device_local_owner_123');
    assert.equal(request.url, scenario.expectedUrl);
    assert.equal(request.method, 'POST');

    const headers = Object.keys(request.headers ?? {}).map((name) => name.toLowerCase());
    assert.equal(headers.includes('authorization'), false);
    assert.equal(headers.includes('x-api-key'), false);
    assert.equal(headers.includes('x-goog-api-key'), false);
    assert.equal(request.bodyJson?.includes('Verify native provider adapter parity.'), true);
  }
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
          choices: [{ message: { content: '*```json\\n{"scene":"opening","ok":true}\\n```*' }, finish_reason: 'stop' }],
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
