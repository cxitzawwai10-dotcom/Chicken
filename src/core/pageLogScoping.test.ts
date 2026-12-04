import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GenerationGlassLogOverlay } from '../components/GenerationGlassLogOverlay';
import { ProcessResultsCards } from '../components/ProcessResultsCards';
import {
  clearMockTestData,
  loadMockLogsState,
  recordApiProcessResult,
  setMockStreamSpeed,
  upsertStreamingResult,
  type ApiProcessResultRecord,
  type StreamingResultRecord,
} from './mockModeStore';
import {
  mockGenerateBlueprintStep,
  mockGenerateIdeasStep,
  mockGenerateMacroOutlineStep,
} from './mockStreamingEngine';
import {
  filterApiResultsByPageScope,
  filterStreamingResultsByPageScope,
} from './processResultsFilter';
import { createBurmeseSampleInput, createCompleteSampleStudioProject, createEmptyProject } from './studioEngine';
import { clearProductionLogsState, recordProductionApiProcessResult, upsertProductionStreamingResult } from './productionResultsStore';

test('filterApiResultsByPageScope and filterStreamingResultsByPageScope strictly isolate each studio page', () => {
  const apiRecords: ApiProcessResultRecord[] = [
    {
      id: 'api_p01',
      timestamp: '2026-11-30T00:00:00.000Z',
      processScope: 'process_01',
      pageScope: 'page_01',
      operation: 'Generate Story Ideas',
      stage: 'STORY_IDEA',
      status: 'PASS',
      durationMs: 120,
      summary: 'Page 01 ideas generated.',
    },
    {
      id: 'api_p15',
      timestamp: '2026-11-30T00:00:01.000Z',
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operation: 'Generate Story Outline (Step 1.5)',
      stage: 'STORY_OUTLINE',
      status: 'PASS',
      durationMs: 240,
      summary: 'Page 1.5 outline generated.',
    },
    {
      id: 'api_p16',
      timestamp: '2026-11-30T00:00:02.000Z',
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operation: 'Generate Story Blueprint (Step 1.6)',
      stage: 'STORY_BLUEPRINT',
      status: 'PASS',
      durationMs: 360,
      summary: 'Page 1.6 blueprint generated.',
    },
    {
      id: 'api_p02',
      timestamp: '2026-11-30T00:00:03.000Z',
      processScope: 'process_01',
      operation: 'Generate Chapter CH_001 Part 1',
      stage: 'PART_GENERATION',
      status: 'PASS',
      durationMs: 480,
      summary: 'Page 02 novel prose generated.',
    },
    {
      id: 'api_p05',
      timestamp: '2026-11-30T00:00:04.000Z',
      processScope: 'process_02',
      operation: 'Convert Novel Chapter to Screenplay',
      stage: 'SCREENPLAY',
      status: 'PASS',
      durationMs: 520,
      summary: 'Page 05 screenplay generated.',
    },
  ];

  const streamRecords: StreamingResultRecord[] = [
    {
      id: 'strm_p01',
      timestamp: '2026-11-30T00:00:00.000Z',
      processScope: 'process_01',
      pageScope: 'page_01',
      operation: 'Generate Story Ideas',
      speed: 'fast',
      chunksReceived: 2,
      totalChunks: 2,
      progressPercent: 100,
      status: 'COMPLETED',
      previewSnippet: 'Idea preview',
    },
    {
      id: 'strm_p15',
      timestamp: '2026-11-30T00:00:01.000Z',
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operation: 'Generate Macro Story Outline (Step 1.5)',
      speed: 'fast',
      chunksReceived: 1,
      totalChunks: 3,
      progressPercent: 33,
      status: 'STREAMING',
      previewSnippet: 'Outline preview',
    },
    {
      id: 'strm_p16',
      timestamp: '2026-11-30T00:00:02.000Z',
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operation: 'Generate Full Story Blueprint (Step 1.6)',
      speed: 'fast',
      chunksReceived: 2,
      totalChunks: 4,
      progressPercent: 50,
      status: 'STREAMING',
      previewSnippet: 'Blueprint preview',
    },
    {
      id: 'strm_p02',
      timestamp: '2026-11-30T00:00:03.000Z',
      processScope: 'process_01',
      operation: 'Process 01 Stream · CH_001',
      speed: 'fast',
      chunksReceived: 3,
      totalChunks: 4,
      progressPercent: 75,
      status: 'STREAMING',
      previewSnippet: 'Chapter 1 prose',
    },
    {
      id: 'strm_p05',
      timestamp: '2026-11-30T00:00:04.000Z',
      processScope: 'process_02',
      operation: 'Process 02 · Shots SC_001',
      speed: 'fast',
      chunksReceived: 2,
      totalChunks: 2,
      progressPercent: 100,
      status: 'COMPLETED',
      previewSnippet: 'Shot prompt',
    },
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

test('mockGenerateIdeasStep, mockGenerateMacroOutlineStep, and mockGenerateBlueprintStep tag API and streaming logs with pageScope', async () => {
  clearMockTestData();
  setMockStreamSpeed('instant');

  const base = createEmptyProject('TEST_SCOPE', 'Test Scoping');
  base.story_input = createBurmeseSampleInput();

  const afterIdeas = await mockGenerateIdeasStep(base, 'Bagan mystery', 0);
  const afterOutline = await mockGenerateMacroOutlineStep(afterIdeas, '');
  await mockGenerateBlueprintStep(afterOutline, '');

  const logs = loadMockLogsState();
  assert.equal(filterApiResultsByPageScope(logs.apiProcessResults, 'page_01').length, 1);
  assert.equal(filterStreamingResultsByPageScope(logs.streamingResults, 'page_01').length, 1);

  assert.equal(filterApiResultsByPageScope(logs.apiProcessResults, 'page_1_5').length, 1);
  assert.equal(filterStreamingResultsByPageScope(logs.streamingResults, 'page_1_5').length, 1);

  assert.equal(filterApiResultsByPageScope(logs.apiProcessResults, 'page_1_6').length, 1);
  assert.equal(filterStreamingResultsByPageScope(logs.streamingResults, 'page_1_6').length, 1);

  assert.equal(filterApiResultsByPageScope(logs.apiProcessResults, 'page_02').length, 0);
  assert.equal(filterStreamingResultsByPageScope(logs.streamingResults, 'page_02').length, 0);
});

test('GenerationGlassLogOverlay renders nothing when closed and renders transparent glass scoped logs when open', () => {
  clearMockTestData();
  recordApiProcessResult({
    id: 'API_P01_ONLY',
    processScope: 'process_01',
    pageScope: 'page_01',
    operation: 'Generate Story Ideas',
    stage: 'STORY_INPUT',
    status: 'PASS',
    durationMs: 110,
    summary: 'P01_UNIQUE_SUMMARY',
  });
  recordApiProcessResult({
    id: 'API_P15_ONLY',
    processScope: 'process_01',
    pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline (Step 1.5)',
    stage: 'STORY_OUTLINE',
    status: 'PASS',
    durationMs: 210,
    summary: 'P15_UNIQUE_SUMMARY',
  });
  upsertStreamingResult({
    id: 'STRM_P01_ONLY',
    processScope: 'process_01',
    pageScope: 'page_01',
    operation: 'Generate Story Ideas',
    speed: 'fast',
    chunksReceived: 1,
    totalChunks: 2,
    progressPercent: 50,
    status: 'STREAMING',
    previewSnippet: 'P01_STREAM_SNIPPET',
  });
  upsertStreamingResult({
    id: 'STRM_P15_ONLY',
    processScope: 'process_01',
    pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline (Step 1.5)',
    speed: 'fast',
    chunksReceived: 1,
    totalChunks: 2,
    progressPercent: 50,
    status: 'STREAMING',
    previewSnippet: 'P15_STREAM_SNIPPET',
  });

  clearProductionLogsState();
  recordProductionApiProcessResult({
    id: 'PROD_API_P01',
    processScope: 'process_01',
    pageScope: 'page_01',
    operation: 'Generate Story Ideas',
    stage: 'STORY_INPUT',
    status: 'PASS',
    durationMs: 110,
    summary: 'P01_UNIQUE_SUMMARY',
  });
  recordProductionApiProcessResult({
    id: 'PROD_API_P15',
    processScope: 'process_01',
    pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline',
    stage: 'STORY_OUTLINE',
    status: 'PASS',
    durationMs: 210,
    summary: 'P15_UNIQUE_SUMMARY',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P01',
    processScope: 'process_01',
    pageScope: 'page_01',
    operation: 'Generate Story Ideas',
    chunksReceived: 1,
    totalChunks: 2,
    progressPercent: 50,
    status: 'STREAMING',
    previewSnippet: 'P01_STREAM_SNIPPET',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P15',
    processScope: 'process_01',
    pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline',
    chunksReceived: 1,
    totalChunks: 2,
    progressPercent: 50,
    status: 'STREAMING',
    previewSnippet: 'P15_STREAM_SNIPPET',
  });
  upsertProductionStreamingResult({
    id: 'PROD_STRM_P05',
    processScope: 'process_02',
    pageScope: 'page_05',
    operation: 'Process 02 shots',
    chunksReceived: 1,
    totalChunks: 1,
    progressPercent: 100,
    status: 'COMPLETED',
    previewSnippet: 'P05_STREAM_SNIPPET',
  });

  const sample = createCompleteSampleStudioProject();

  const closedHtml = renderToStaticMarkup(
    React.createElement(GenerationGlassLogOverlay, {
      isOpen: false,
      pageScope: 'page_01',
      project: sample,
    })
  );
  assert.equal(closedHtml, '');

  const p01Html = renderToStaticMarkup(
    React.createElement(GenerationGlassLogOverlay, {
      isOpen: true,
      pageScope: 'page_01',
      project: sample,
      mode: 'mock',
    })
  );
  assert.match(p01Html, /data-testid="generation-glass-log-overlay"/);
  assert.match(p01Html, /backdrop-blur-\[2\.5px\]/);
  assert.match(p01Html, /items-end/);
  assert.match(p01Html, /bg-\[#160F0B\]\/45/);
  assert.match(p01Html, /backdrop-blur-md/);
  assert.match(p01Html, /P01_UNIQUE_SUMMARY/);
  assert.match(p01Html, /P01_STREAM_SNIPPET/);
  assert.doesNotMatch(p01Html, /P15_UNIQUE_SUMMARY/);
  assert.doesNotMatch(p01Html, /P15_STREAM_SNIPPET/);

  const p02Html = renderToStaticMarkup(
    React.createElement(ProcessResultsCards, {
      project: sample,
      mode: 'mock',
      pageScope: 'page_02',
      appearance: 'glass',
      showStreamingCard: true,
    })
  );
  assert.match(p02Html, /data-appearance="glass"/);
  assert.match(p02Html, /bg-\[#160F0B\]\/45 backdrop-blur-md/);
  assert.doesNotMatch(p02Html, /P01_UNIQUE_SUMMARY/);
  assert.doesNotMatch(p02Html, /P15_UNIQUE_SUMMARY/);
  assert.doesNotMatch(p02Html, /P01_STREAM_SNIPPET/);
  assert.doesNotMatch(p02Html, /P15_STREAM_SNIPPET/);

  const p05Html = renderToStaticMarkup(
    React.createElement(MockResultsCards, {
      project: sample,
      mode: 'mock',
      processFilter: 'process_02',
      pageScope: 'page_05',
      appearance: 'glass',
      showStreamingCard: true,
    })
  );
  assert.match(p05Html, /data-appearance="glass"/);
  assert.match(p05Html, /bg-\[#160F0B\]\/45 backdrop-blur-md/);
});
