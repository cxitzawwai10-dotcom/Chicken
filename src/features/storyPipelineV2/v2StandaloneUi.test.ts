import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getChapterActionLabel } from './v2StandaloneUi';

test('Gate 2 pending never reports that all chapters are complete', () => {
  assert.equal(getChapterActionLabel(false, null), 'Gate 2 required');
  assert.equal(getChapterActionLabel(false, 2), 'Gate 2 required');
});

test('approved Gate 2 reports completion or the next chapter accurately', () => {
  assert.equal(getChapterActionLabel(true, null), 'All chapters complete');
  assert.equal(getChapterActionLabel(true, 3), 'Run Ch 3');
});

test('V2 telemetry is separated by a real JSX source newline', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes(String.raw`</p>}\\n      <StudioCard`), false);
  assert.equal(workspace.includes(`</p>}\n      <StudioCard`), true);
});

test('workflow error banner has one explicit cause and suggestion label', () => {
  const source = readFileSync(new URL('../../components/WorkflowLiveControlBar.tsx', import.meta.url), 'utf8');
  assert.equal(source.split('Possible cause:').length - 1, 1);
  assert.equal(source.split('Suggested fix:').length - 1, 1);
});
