import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applyPipelineV2StageResult,
  cancelPipelineV2Stage,
  invokePipelineV2Stage,
  StoryPipelineV2Panel,
  type PipelineV2Stage,
  type PipelineV2StageInput,
} from './StoryPipelineV2Panel';

test('read-only preview is the default when no callbacks are provided', () => {
  const markup = renderToStaticMarkup(createElement(StoryPipelineV2Panel, {}));
  assert.match(markup, /Story Pipeline V2 — Read-only Preview/);
  assert.match(markup, /Load saved E2E artifact JSON/);
  assert.doesNotMatch(markup, /Run a V2 stage/);
});

test('Load JSON and Copy JSON controls remain available in preview mode', () => {
  const markup = renderToStaticMarkup(createElement(StoryPipelineV2Panel, {
    initialData: { stage1: { title: 'A', genre_tone: 'B', setting: 'C', hook: 'D', premise: 'E', stakes: 'F' } },
  }));
  assert.match(markup, /Load JSON/);
  assert.match(markup, /Copy JSON/);
});

test('stage runner receives the exact stage, input object, and AbortSignal', async () => {
  const input = { target_chapters: 2, user_hint: 'approved input only' };
  const signal = new AbortController().signal;
  let received: { stage: PipelineV2Stage; input: PipelineV2StageInput; signal: AbortSignal } | null = null;
  await invokePipelineV2Stage(async (stage, stageInput, stageSignal) => {
    received = { stage, input: stageInput, signal: stageSignal };
    return {};
  }, 'stage1', input, signal);
  assert.deepEqual(received, { stage: 'stage1', input, signal });
});

test('cancel aborts the active controller and invokes onCancel', () => {
  const controller = new AbortController();
  let cancelled = 0;
  cancelPipelineV2Stage(controller, () => { cancelled += 1; });
  assert.equal(controller.signal.aborted, true);
  assert.equal(cancelled, 1);
});

test('failed and aborted stage results preserve the existing preview object', async () => {
  const preview = { stage1: { title: 'Existing', genre_tone: '', setting: '', hook: '', premise: '', stakes: '' } };
  const controller = new AbortController();
  await assert.rejects(invokePipelineV2Stage(async () => { throw new Error('validation failed'); }, 'stage1', {} as PipelineV2StageInput, controller.signal));
  assert.equal(applyPipelineV2StageResult(preview, { stage2: {} as never }, controller.signal, false), preview);
  controller.abort();
  assert.equal(applyPipelineV2StageResult(preview, { stage2: {} as never }, controller.signal, true), preview);
});
