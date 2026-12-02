import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyProject } from '../core/studioEngine';
import { StoryInputPanel } from './StoryInputPanel';

function extractButtonHtmlByTestId(html: string, testId: string): string {
  const marker = `data-testid="${testId}"`;
  const idx = html.indexOf(marker);
  assert.ok(idx !== -1, `Expected button with ${marker} in rendered HTML`);
  const start = html.lastIndexOf('<button', idx);
  const end = html.indexOf('</button>', idx);
  assert.ok(start !== -1 && end !== -1, `Expected enclosing <button>...</button> for ${testId}`);
  return html.slice(start, end + '</button>'.length);
}

test('Test 1 baseline & Test 2 (SSR component check): idle shows no spinners and Novel Generation activates generate-complete-novel-btn spinner when isBusy=true and ideaGenState=idle', () => {
  const project = createEmptyProject('PROJ_TEST_BTN', 'Test Project');

  const idleHtml = renderToStaticMarkup(
    React.createElement(StoryInputPanel, {
      project,
      isBusy: false,
      onSaveInput: async () => undefined,
      onGenerateIdeas: async () => undefined,
      onIdeaAction: async () => undefined,
      onRunAutomatedPipeline: async () => undefined,
      onProceedToOutline: async () => undefined,
    })
  );
  assert.match(idleHtml, /data-testid="mode-generate-idea"/);
  assert.match(idleHtml, /data-testid="mode-ai-novel-creation"/);
  assert.match(idleHtml, /data-testid="production-mode-selector"/);
  assert.match(idleHtml, /data-testid="production-mode-novel"/);
  assert.match(idleHtml, /data-testid="production-mode-direct-video"/);
  assert.match(idleHtml, /Blueprint → Novel Prose → Cinematic Metadata → Video Prompts/);
  assert.match(idleHtml, /Blueprint → Cinematic Metadata → Video Prompts \(skip novel generation\)/);
  assert.doesNotMatch(idleHtml, /data-testid="mode-manual-story"|data-testid="mode-chatgpt-assistant"/);
  const idleLower = extractButtonHtmlByTestId(idleHtml, 'generate-complete-novel-btn');
  assert.doesNotMatch(idleLower, /\bdisabled=""/);
  assert.doesNotMatch(idleLower, /animate-spin/);
  const idleUpper = extractButtonHtmlByTestId(idleHtml, 'generate-ideas-btn');
  assert.doesNotMatch(idleUpper, /\bdisabled=""/);
  assert.doesNotMatch(idleUpper, /animate-spin/);
  assert.match(idleUpper, /ring-2 ring-\[#FDE68A\]\/60/);

  const html = renderToStaticMarkup(
    React.createElement(StoryInputPanel, {
      project,
      isBusy: true,
      onSaveInput: async () => undefined,
      onGenerateIdeas: async () => undefined,
      onIdeaAction: async () => undefined,
      onRunAutomatedPipeline: async () => undefined,
      onProceedToOutline: async () => undefined,
    })
  );

  const lowerBtnHtml = extractButtonHtmlByTestId(html, 'generate-complete-novel-btn');
  assert.match(lowerBtnHtml, /\bdisabled=""/);
  assert.match(lowerBtnHtml, /animate-spin/);

  const upperBtnHtml = extractButtonHtmlByTestId(html, 'generate-ideas-btn');
  assert.match(upperBtnHtml, /\bdisabled=""/);
  assert.doesNotMatch(upperBtnHtml, /animate-spin/);
});
