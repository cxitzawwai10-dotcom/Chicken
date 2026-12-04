import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GenerationGlassLogOverlay } from '../components/GenerationGlassLogOverlay';
import { ProcessResultsCards } from '../components/ProcessResultsCards';
import type { ApiProcessResultRecord, StreamingResultRecord } from './studioLogTypes';
import {
  filterApiResultsByPageScope,
  filterStreamingResultsByPageScope,
} from './processResultsFilter';
import {
  clearProductionLogsState,
  recordProductionApiProcessResult,
  upsertProductionStreamingResult,
} from './productionResultsStore';
import { createEmptyProject } from './studioEngine';

test('page-scoped filters isolate production API and streaming records', () => {
  const apiRecords: ApiProcessResultRecord[] = [
    { id: 'api_p01', timestamp: '2026-11-30T00:00:00.000Z', processScope: 'process_01', pageScope: 'page_01', operation: 'Generate Story Ideas', stage: 'STORY_IDEA', status: 'PASS', durationMs: 120, summary: 'Page 01 ideas generated.' },
    { id: 'api_p15', timestamp: '2026-11-30T00:00:01.000Z', processScope: 'process_01', pageScope: 'page_1_5', operation: 'Generate Story Outline', stage: 'STORY_OUTLINE', status: 'PASS', durationMs: 240, summary: 'Page 1.5 outline generated.' },
    { id: 'api_p16', timestamp: '2026-11-30T00:00:02.000Z', processScope: 'process_01', pageScope: 'page_1_6', operation: 'Generate Story Blueprint', stage: 'STORY_BLUEPRINT', status: 'PASS', durationMs: 360, summary: 'Page 1.6 blueprint generated.' },
    { id: 'api_p02', timestamp: '2026-11-30T00:00:03.000Z', processScope: 'process_01', operation: 'Generate Chapter CH_001 Part 1', stage: 'PART_GENERATION', status: 'PASS', durationMs: 480, summary: 'Page 02 novel prose generated.' },
    { id: 'api_p05', timestamp: '2026-11-30T00:00:04.000Z', processScope: 'process_02', operation: 'Convert Novel Chapter to Screenplay', stage: 'SCREENPLAY', status: 'PASS', durationMs: 520, summary: 'Page 05 screenplay generated.' },
  ];
  const streamRecords: StreamingResultRecord[] = [
    { id: 'strm_p01', timestamp: '2026-11-30T00:00:00.000Z', processScope: 'process_01', pageScope: 'page_01', operation: 'Generate Story Ideas', chunksReceived: 2, totalChunks: 2, progressPercent: 100, status: 'COMPLETED', previewSnippet: 'Idea preview' },
    { id: 'strm_p15', timestamp: '2026-11-30T00:00:01.000Z', processScope: 'process_01', pageScope: 'page_1_5', operation: 'Generate Macro Story Outline', chunksReceived: 1, totalChunks: 3, progressPercent: 33, status: 'STREAMING', previewSnippet: 'Outline preview' },
    { id: 'strm_p16', timestamp: '2026-11-30T00:00:02.000Z', processScope: 'process_01', pageScope: 'page_1_6', operation: 'Generate Full Story Blueprint', chunksReceived: 2, totalChunks: 4, progressPercent: 50, status: 'STREAMING', previewSnippet: 'Blueprint preview' },
    { id: 'strm_p02', timestamp: '2026-11-30T00:00:03.000Z', processScope: 'process_01', operation: 'Process 01 Stream · CH_001', chunksReceived: 3, totalChunks: 4, progressPercent: 75, status: 'STREAMING', previewSnippet: 'Chapter 1 prose' },
    { id: 'strm_p05', timestamp: '2026-11-30T00:00:04.000Z', processScope: 'process_02', operation: 'Process 02 · Shots SC_001', chunksReceived: 2, totalChunks: 2, progressPercent: 100, status: 'COMPLETED', previewSnippet: 'Shot prompt' },
  ];

  assert.deepEqual(filterApiResultsByPageScope(apiRecords, 'page_01').map((r) => r.id), ['api_p01']);
  assert.deepEqual(filterApiResultsByPageScope(apiRecords, 'page_1_5').map((r) => r.id), ['api_p15']);
  assert.deepEqual(filterApiResultsByPageScope(apiRecords, 'page_1_6').map((r) => r.id), ['api_p16']);
  assert.deepEqual(filterApiResultsByPageScope(apiRecords, 'page_02').map((r) => r.id), ['api_p02']);
  assert.deepEqual(filterApiResultsByPageScope(apiRecords, 'page_05').map((r) => r.id), ['api_p05']);

  assert.deepEqual(filterStreamingResultsByPageScope(streamRecords, 'page_01').map((r) => r.id), ['strm_p01']);
  assert.deepEqual(filterStreamingResultsByPageScope(streamRecords, 'page_1_5').map((r) => r.id), ['strm_p15']);
  assert.deepEqual(filterStreamingResultsByPageScope(streamRecords, 'page_1_6').map((r) => r.id), ['strm_p16']);
  assert.deepEqual(filterStreamingResultsByPageScope(streamRecords, 'page_02').map((r) => r.id), ['strm_p02']);
  assert.deepEqual(filterStreamingResultsByPageScope(streamRecords, 'page_05').map((r) => r.id), ['strm_p05']);
});

test('generation glass overlay and process results cards render only production-scoped logs', () => {
  clearProductionLogsState();
  recordProductionApiProcessResult({
    id: 'PROD_API_P01', processScope: 'process_01', pageScope: 'page_01',
    operation: 'Generate Story Ideas', stage: 'STORY_INPUT', status: 'PASS',
    durationMs: 110, summary: 'P01_UNIQUE_SUMMARY',
  });
  recordProductionApiProcessResult({
    id: 'PROD_API_P15', processScope: 'process_01', pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline', stage: 'STORY_OUTLINE', status: 'PASS',
    durationMs: 210, summary: 'P15_UNIQUE_SUMMARY',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P01', processScope: 'process_01', pageScope: 'page_01',
    operation: 'Generate Story Ideas', chunksReceived: 1, totalChunks: 2,
    progressPercent: 50, status: 'STREAMING', previewSnippet: 'P01_STREAM_SNIPPET',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P15', processScope: 'process_01', pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline', chunksReceived: 1, totalChunks: 2,
    progressPercent: 50, status: 'STREAMING', previewSnippet: 'P15_STREAM_SNIPPET',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P05', processScope: 'process_02', pageScope: 'page_05',
    operation: 'Process 02 shots', chunksReceived: 1, totalChunks: 1,
    progressPercent: 100, status: 'COMPLETED', previewSnippet: 'P05_STREAM_SNIPPET',
  });

  const project = createEmptyProject('TEST_SCOPE', 'Production Test');
  const closedHtml = renderToStaticMarkup(
    React.createElement(GenerationGlassLogOverlay, { isOpen: false, pageScope: 'page_01', project })
  );
  assert.equal(closedHtml, '');

  const p01Html = renderToStaticMarkup(
    React.createElement(GenerationGlassLogOverlay, { isOpen: true, pageScope: 'page_01', project })
  );
  assert.match(p01Html, /data-testid="generation-glass-log-overlay"/);
  assert.match(p01Html, /backdrop-blur-\[2\.5px\]/);
  assert.match(p01Html, /P01_UNIQUE_SUMMARY/);
  assert.match(p01Html, /P01_STREAM_SNIPPET/);
  assert.doesNotMatch(p01Html, /P15_UNIQUE_SUMMARY/);
  assert.doesNotMatch(p01Html, /P15_STREAM_SNIPPET/);

  const p05Html = renderToStaticMarkup(
    React.createElement(ProcessResultsCards, {
      project, processFilter: 'process_02', pageScope: 'page_05',
      appearance: 'glass', showStreamingCard: true,
    })
  );
  assert.match(p05Html, /data-appearance="glass"/);
  assert.match(p05Html, /P05_STREAM_SNIPPET/);
  assert.doesNotMatch(p05Html, /P01_UNIQUE_SUMMARY/);
  assert.doesNotMatch(p05Html, /P15_UNIQUE_SUMMARY/);
});
