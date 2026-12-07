import test from 'node:test';
import assert from 'node:assert/strict';
import { executeApiFetch } from './apiClientCore';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Local API transport passes requests through without injecting remote auth', async () => {
  const requestBody = JSON.stringify({ prompt: 'local direct transport', chapter: 3 });
  const request = new Request('https://example.test/api/studio/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Provider-Key-Id': 'key-2' },
    body: requestBody,
  });
  let fetchCalls = 0;

  const response = await executeApiFetch(request, undefined, {
    fetchImpl: async (input, init) => {
      fetchCalls += 1;
      assert.equal(input, request);
      assert.equal(init, undefined);
      const headers = new Headers((input as Request).headers);
      assert.equal(headers.has('Authorization'), false);
      assert.equal(headers.get('X-Provider-Key-Id'), 'key-2');
      assert.equal(await (input as Request).clone().text(), requestBody);
      return makeJsonResponse(200, { ok: true });
    },
  });

  assert.equal(response.status, 200);
  assert.equal(fetchCalls, 1);
  assert.equal(request.bodyUsed, false);
});

test('BYOK provider 401 is returned untouched with no token refresh or retry', async () => {
  const providerError = {
    error: 'The selected provider rejected this API key.',
    code: 'INVALID_API_KEY',
    provider: 'OpenAI',
  };
  let fetchCalls = 0;

  const response = await executeApiFetch(
    '/api/ai/generate',
    { method: 'POST', headers: { 'X-Provider-Key-Id': 'openai-key-2' } },
    {
      fetchImpl: async (_input, init) => {
        fetchCalls += 1;
        assert.equal(new Headers(init?.headers).get('X-Provider-Key-Id'), 'openai-key-2');
        assert.equal(new Headers(init?.headers).has('Authorization'), false);
        return makeJsonResponse(401, providerError);
      },
    }
  );

  assert.equal(response.status, 401);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(await response.json(), providerError);
});

test('request init headers and abort signal pass through unchanged', async () => {
  const controller = new AbortController();
  const init: RequestInit = {
    method: 'POST',
    headers: { 'X-Provider-Key-Id': 'gemini-key-3' },
    signal: controller.signal,
    body: JSON.stringify({ value: 1 }),
  };

  await executeApiFetch('/api/ai/generate', init, {
    fetchImpl: async (_input, receivedInit) => {
      assert.equal(receivedInit, init);
      assert.equal(receivedInit?.signal, controller.signal);
      assert.equal(new Headers(receivedInit?.headers).get('X-Provider-Key-Id'), 'gemini-key-3');
      return makeJsonResponse(200, {});
    },
  });
});
