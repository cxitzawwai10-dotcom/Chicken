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

test('Gate 2 approval remains locked until Gate 1 is approved', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('disabled={!gate1 || !pipeline?.stage2 || busy || isRunLocked}'), true);
});

test('V2 copy feedback is rendered outside tab panels beside persistent controls', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const cancelControl = 'data-testid="v2-active-cancel"';
  const copyFeedback = 'data-testid="v2-copy-feedback" role="status" aria-live="polite"';
  const firstTabPanel = "{activeTab === 's1' && (";
  assert.equal(workspace.indexOf(cancelControl) >= 0, true);
  assert.equal(workspace.indexOf(copyFeedback) > workspace.indexOf(cancelControl), true);
  assert.equal(workspace.indexOf(copyFeedback) < workspace.indexOf(firstTabPanel), true);
});

test('PR #297 mobile newline and Gate 2 UI smoke checks remain', () => {
  const smoke = readFileSync(new URL('../../../tests/ui-smoke/v2-ui-smoke.spec.ts', import.meta.url), 'utf8');
  assert.equal(smoke.includes("hasLiteralEscapedNewline: (document.body.innerText ?? '').includes("), true);
  assert.equal(smoke.includes(String.raw`includes('\\n')`), true);
  assert.equal(smoke.includes("getByText('GATE 2 REQUIRED', { exact: true })"), true);
});

test('workflow error banner has one explicit cause and suggestion label', () => {
  const source = readFileSync(new URL('../../components/WorkflowLiveControlBar.tsx', import.meta.url), 'utf8');
  assert.equal(source.split('Possible cause:').length - 1, 1);
  assert.equal(source.split('Suggested fix:').length - 1, 1);
});
