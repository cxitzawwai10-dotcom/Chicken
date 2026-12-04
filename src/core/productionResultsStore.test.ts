import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectAiClient } from './ai/DirectAiClient';
import { getDefaultModelForProvider } from './ai/models';
import {
  buildProductionResultsExportPayload,
  clearProductionApiProcessResults,
  clearProductionLogsState,
  loadProductionLogsState,
  recordProductionApiProcessResult,
  recordProductionTestingResult,
  upsertProductionStreamingResult,
} from './productionResultsStore';

test('productionResultsStore persists API, streaming, and testing records for the active workspace', () => {
  clearProductionLogsState();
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
  recordProductionTestingResult({
    testCode: 'T01',
    testName: 'Production Validation',
    category: 'SCHEMA_VALIDATION',
    status: 'PASS',
    durationMs: 5,
    summary: 'Validation passed.',
  });

  const prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].operation, 'Production Only Op');
  assert.equal(prod.streamingResults.length, 1);
  assert.equal(prod.streamingResults[0].status, 'COMPLETED');
  assert.equal(prod.testingResults.length, 1);

  const exportPayload = buildProductionResultsExportPayload();
  assert.equal(exportPayload.studio_mode, 'production');
  assert.equal(exportPayload.api_process_results_count, 1);
  assert.equal(exportPayload.streaming_results_count, 1);
});

test('DirectAiClient records successful API and streaming results without exposing the ephemeral key', async () => {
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

  const res = await client.generate(
    { userPrompt: 'Write scene', stream: false, onChunk: () => undefined },
    { keyId: 'key_prod_1', provider: 'OpenAI', modelId: defaultModel.modelId }
  );

  assert.equal(res.text, 'Burmese live response');
  const logs = loadProductionLogsState();
  assert.equal(logs.apiProcessResults.length, 1);
  assert.equal(logs.apiProcessResults[0].status, 'PASS');
  assert.equal(logs.streamingResults.length, 1);
  assert.equal(logs.streamingResults[0].status, 'COMPLETED');
  const serialized = JSON.stringify(logs);
  assert.doesNotMatch(serialized, /sk-test-secret-do-not-leak/);
});

test('clearProductionApiProcessResults removes API rows while preserving testing results', () => {
  clearProductionLogsState();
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

  const cleared = clearProductionApiProcessResults();
  assert.equal(cleared.apiProcessResults.length, 0);
  assert.equal(cleared.testingResults.length, 1);
});
