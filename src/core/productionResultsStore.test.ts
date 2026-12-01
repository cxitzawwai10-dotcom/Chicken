import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectAiClient } from './ai/DirectAiClient';
import { getDefaultModelForProvider } from './ai/models';
import { clearMockTestData, loadMockLogsState, recordApiProcessResult } from './mockModeStore';
import {
  buildProductionResultsExportPayload,
  clearProductionLogsState,
  loadProductionLogsState,
  recordProductionApiProcessResult,
  upsertProductionStreamingResult,
} from './productionResultsStore';

test('productionResultsStore stays strictly isolated from mockModeStore', () => {
  clearProductionLogsState();
  clearMockTestData();

  recordApiProcessResult({
    operation: 'Mock Only Op',
    stage: 'MOCK_STAGE',
    status: 'PASS',
    durationMs: 12,
    summary: 'Mock run should never enter production logs.',
  });

  recordProductionApiProcessResult({
    operation: 'Production Only Op',
    stage: 'WEB_GATEWAY',
    status: 'PASS',
    durationMs: 245,
    summary: 'Real API call finished cleanly.',
  });

  upsertProductionStreamingResult({
    id: 'STREAM_PROD_1',
    operation: 'Gemini · gemini-2.5-pro',
    chunksReceived: 4,
    totalChunks: 4,
    progressPercent: 100,
    status: 'COMPLETED',
    previewSnippet: 'Live streamed prose chunk...',
  });

  const prod = loadProductionLogsState();
  const mock = loadMockLogsState();

  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].operation, 'Production Only Op');
  assert.equal(prod.streamingResults.length, 1);
  assert.equal(prod.streamingResults[0].status, 'COMPLETED');

  assert.equal(mock.apiProcessResults.length, 1);
  assert.equal(mock.apiProcessResults[0].operation, 'Mock Only Op');
  assert.equal(mock.streamingResults.length, 0);

  const exportPayload = buildProductionResultsExportPayload();
  assert.equal(exportPayload.studio_mode, 'production');
  assert.equal(exportPayload.api_process_results_count, 1);
  assert.equal(exportPayload.streaming_results_count, 1);
});

test('DirectAiClient records Production API & streaming results without touching Mock logs', async () => {
  clearProductionLogsState();
  clearMockTestData();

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

  const res = await client.generate(
    {
      userPrompt: 'Write scene',
      stream: false,
      onChunk: () => undefined,
    },
    {
      keyId: 'key_prod_1',
      provider: 'OpenAI',
      modelId: defaultModel.modelId,
    }
  );

  assert.equal(res.text, 'Burmese live response');
  const prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].status, 'PASS');
  assert.equal(prod.streamingResults.length, 1);
  assert.equal(prod.streamingResults[0].status, 'COMPLETED');
  assert.equal(loadMockLogsState().apiProcessResults.length, 0);
});

import { clearMockApiProcessResults } from './mockModeStore';
import {
  clearProductionApiProcessResults,
  recordProductionTestingResult,
} from './productionResultsStore';

test('clearProductionApiProcessResults and clearMockApiProcessResults only clear API results', () => {
  clearProductionLogsState();
  clearMockTestData();

  recordProductionApiProcessResult({
    operation: 'Prod Op',
    stage: 'BLUEPRINT',
    status: 'PASS',
    durationMs: 100,
    summary: 'Done',
    keyTrail: ['Key 1', 'Key 2'],
  });
  recordProductionTestingResult({
    testCode: 'T01',
    testName: 'Testing Row',
    category: 'SCHEMA_VALIDATION',
    status: 'PASS',
    durationMs: 5,
    summary: 'Keep this row.',
  });
  recordApiProcessResult({
    operation: 'Mock Op',
    stage: 'MOCK',
    status: 'PASS',
    durationMs: 12,
    summary: 'Mock done',
  });

  const clearedProd = clearProductionApiProcessResults();
  assert.equal(clearedProd.apiProcessResults.length, 0);
  assert.equal(clearedProd.testingResults.length, 1);
  assert.equal(loadMockLogsState().apiProcessResults.length, 1);

  const clearedMock = clearMockApiProcessResults();
  assert.equal(clearedMock.apiProcessResults.length, 0);
});
