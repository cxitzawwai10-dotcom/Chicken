import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectAiClient } from './ai/DirectAiClient';
import { getDefaultModelForProvider } from './ai/models';
import {
  clearProductionLogsState,
  loadProductionLogsState,
} from './productionResultsStore';

test('DirectAiClient records successful Direct API calls and streaming results in the production log', async () => {
  clearProductionLogsState();
  const defaultModel = getDefaultModelForProvider('OpenAI');
  const client = new DirectAiClient({
    transportMode: 'direct_fetch',
    ephemeralApiKey: 'sk-test-secret-do-not-leak',
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Burmese live response' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch,
  });

  const result = await client.generate(
    { userPrompt: 'Write scene', stream: false, onChunk: () => undefined },
    { keyId: 'key_prod_1', provider: 'OpenAI', modelId: defaultModel.modelId }
  );

  assert.equal(result.text, 'Burmese live response');
  const logs = loadProductionLogsState();
  assert.equal(logs.apiProcessResults.length, 1);
  assert.equal(logs.apiProcessResults[0].status, 'PASS');
  assert.equal(logs.streamingResults.length, 1);
  assert.equal(logs.streamingResults[0].status, 'COMPLETED');
});
