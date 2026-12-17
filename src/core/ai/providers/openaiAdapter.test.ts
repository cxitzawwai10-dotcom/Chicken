import test from 'node:test';
import assert from 'node:assert/strict';
import { getDefaultModelForProvider } from '../models';
import { executeOpenAiCompatibleChat } from './openaiAdapter';
import type { ClientProviderExecutionRequest } from '../types';

function makeCustomRequest(maxTokens?: number): ClientProviderExecutionRequest {
  return {
    requestId: 'custom-max-tokens-test',
    keyId: 'test-key',
    model: getDefaultModelForProvider('Custom'),
    userPrompt: 'Return a short response.',
    ...(typeof maxTokens === 'number' ? { maxTokens } : {}),
  };
}

async function captureCustomPayload(maxTokens?: number): Promise<Record<string, unknown>> {
  const captured: Record<string, unknown>[] = [];
  await executeOpenAiCompatibleChat({
    provider: 'Custom',
    endpointUrl: 'https://custom.example/v1/chat/completions',
    request: makeCustomRequest(maxTokens),
    runtime: {
      mode: 'direct_fetch',
      ephemeralApiKey: 'test-only-key',
      fetchImpl: async (_input, init) => {
        captured.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    },
  });
  assert.equal(captured.length, 1);
  return captured[0];
}

test('Custom OpenAI-compatible payload omits max_tokens when no explicit budget is requested', async () => {
  const payload = await captureCustomPayload();
  assert.equal(Object.hasOwn(payload, 'max_tokens'), false);
});

test('Custom OpenAI-compatible payload preserves an explicit max_tokens budget', async () => {
  const payload = await captureCustomPayload(1234);
  assert.equal(payload.max_tokens, 1234);
});

test('Custom OpenAI-compatible payload still caps explicit max_tokens at the model hard limit', async () => {
  const payload = await captureCustomPayload(50_000);
  assert.equal(payload.max_tokens, 32_768);
});
