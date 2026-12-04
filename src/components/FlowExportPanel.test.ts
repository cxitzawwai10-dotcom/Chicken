import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  clearMockTestData,
  upsertStreamingResult,
} from '../core/mockModeStore';
import { createCompleteSampleStudioProject } from '../core/studioEngine';
import { FlowExportPanel } from './FlowExportPanel';
import { clearProductionLogsState, upsertProductionStreamingResult } from '../core/productionResultsStore';
import { ProcessResultsCards } from './ProcessResultsCards';

test('Completed FlowExportPanel renders 2.5-row result card without select-another-chapter or JSON download cards', () => {
  const sample = createCompleteSampleStudioProject();

  const html = renderToStaticMarkup(
    React.createElement(FlowExportPanel, {
      project: sample,
      onGoToStoryInput: () => undefined,
      onGoToCinematicDashboard: () => undefined,
      onSelectAnotherChapter: () => undefined,
    })
  );

  assert.match(html, /data-testid="final-output-result-card"/);
  assert.match(html, /ထုတ်လုပ်မှု ရလဒ် အဆင်သင့်ဖြစ်ပါပြီ/);
  assert.match(html, /h-\[142px\]/);
  assert.match(html, /data-testid="view-final-output-btn"/);
  assert.doesNotMatch(html, /data-testid="select-another-chapter-btn"/);
  assert.doesNotMatch(html, /data-testid="flow-download-json-btn"/);
  assert.doesNotMatch(html, /JSON ဒေါင်းလုဒ်/);
  assert.doesNotMatch(html, /အခြားအခန်း ရွေးချယ်ရန်/);
});

test('ProcessResultsCards in process_02 mode renders 3-row Streaming Results Log scoped to Process 2 only', () => {
  clearMockTestData();
  clearProductionLogsState();
  upsertProductionStreamingResult({
    id: 'P1_ONLY_STREAM',
    processScope: 'process_01',
    operation: 'Process 01 Stream · CH_001 Part 1',
    chunksReceived: 4,
    totalChunks: 4,
    progressPercent: 100,
    status: 'COMPLETED',
    previewSnippet: 'Process 1 prose text should be hidden on Process 2',
  });
  upsertProductionStreamingResult({
    id: 'P2_ONLY_STREAM',
    processScope: 'process_02',
    operation: 'Process 02 Stream · Shots SC_001',
    chunksReceived: 2,
    totalChunks: 3,
    progressPercent: 67,
    status: 'STREAMING',
    previewSnippet: 'Shot 01 golden Bagan sunset tracking camera...',
  });

  const sample = createCompleteSampleStudioProject();
  const html = renderToStaticMarkup(
    React.createElement(ProcessResultsCards, {
      project: sample,
      processFilter: 'process_02',
      showStreamingCard: true,
    })
  );

  assert.match(html, /data-testid="streaming-results-card"/);
  assert.match(html, /data-testid="streaming-results-scroll"[^>]*class="[^"]*h-\[198px\]/);
  assert.match(html, /Process 2/);
  assert.match(html, /P2_ONLY_STREAM/);
  assert.match(html, /Shot 01 golden Bagan sunset tracking camera/);
  assert.doesNotMatch(html, /P1_ONLY_STREAM/);
  assert.doesNotMatch(html, /Process 1 prose text should be hidden on Process 2/);
});
