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
  assert.equal(workspace.includes("{!gate1 ? ("), true);
  assert.equal(workspace.includes("'အဆင့် ၁ အရင်အတည်ပြုပါ'"), true);
  assert.equal(workspace.includes("disabled={!pipeline?.stage2 || busy || isRunLocked}"), true);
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


test('busy V2 runs expose an accessible active stage/progress label and retain Cancel', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('./V2StudioShell.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('data-testid="v2-active-progress"'), true);
  assert.equal(workspace.includes('aria-live="polite"'), true);
  assert.equal(workspace.includes('data-testid="v2-active-cancel"'), true);
  assert.equal(workspace.includes('Running Chapter ${nextChapter} · S3–S5'), true);
  assert.equal(shell.includes('disabled={isRunning}'), true);
});

test('Simple Mode keeps Cancel active while busy and hides only nonessential developer controls', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const cancelStart = workspace.indexOf('<StudioButton variant="danger" size="sm" data-testid="v2-active-cancel"');
  const cancelEnd = workspace.indexOf('>Cancel</StudioButton>', cancelStart);
  const cancel = cancelStart >= 0 && cancelEnd >= 0 ? workspace.slice(cancelStart, cancelEnd + '>Cancel</StudioButton>'.length) : '';
  assert.equal(cancel.includes('onClick={() => controller?.cancel()}'), true);
  assert.doesNotMatch(cancel, /disabled=/);
  assert.match(workspace, /developerMode \? 'Generate Idea with AI' : 'AI နဲ့ စိတ်ကူးဖန်တီးမယ်'/);
  assert.match(workspace, /developerMode \? 'Copy S1' : 'စိတ်ကူး ကူးမယ်'/);
  assert.match(workspace, /\(gate2 \|\| developerMode\) && <StudioCard/);
  assert.match(workspace, /grid \$\{developerMode \? "grid-cols-4" : "grid-cols-3"\}/);
});

test('Simple Mode library cards hide Process 01 metadata but retain chapter count', () => {
  const library = readFileSync(new URL('../../components/ProjectLibraryPanel.tsx', import.meta.url), 'utf8');
  assert.match(library, /developerMode = true/);
  assert.match(library, /\{developerMode && <span className="inline-flex items-center gap-1 whitespace-nowrap">/);
  assert.match(library, /<span className="whitespace-nowrap">အခန်း \{card\.chaptersCount\}<\/span>/);
  assert.match(library, /\{developerMode && <p/);
});

test('key rotation UI pairs allowlisted Key N labels with Rotation #N and never renders key IDs', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('/^Key [1-9][0-9]*$/'), true);
  assert.equal(workspace.includes('Rotation #${index + 1}'), true);
  assert.equal(workspace.includes('data-testid="v2-key-rotation-row"'), true);
  assert.equal(workspace.includes('item.keyId'), false);
  assert.equal(workspace.includes('SECRET_KEY_ID'), false);
  assert.equal(workspace.includes('RAW_API_KEY'), false);
});

test('Simple Mode defaults to V2 Studio and keeps only V2 workflow navigation', () => {
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  const pages = app.slice(app.indexOf('const WORKFLOW_PAGES:'), app.indexOf('function resolveInitialWorkflowSection'));
  assert.equal(pages.includes("id: 'new_story'"), false);
  assert.equal(pages.includes("id: 'story_outline'"), false);
  assert.equal(pages.includes("id: 'story_blueprint'"), false);
  assert.equal(pages.includes("id: 'novel_dashboard'"), false);
  assert.equal(pages.includes("id: 'novel'"), false);
  assert.equal(pages.includes("id: 'cinematic_dashboard'"), false);
  assert.equal(pages.includes("id: 'export'"), false);
  assert.equal(pages.includes("id: 'v2_studio'"), true);
  assert.equal(app.includes("if (!hasExplicit) return 'v2_studio';"), true);
  assert.equal(app.includes("const DEVELOPER_MODE_STORAGE_KEY = 'chicken_developer_mode_v1';"), true);
});

test('Simple Mode hides V2 preview and legacy/diagnostic controls without deleting their modules', () => {
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('./V2StudioShell.tsx', import.meta.url), 'utf8');
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(app.includes("developerMode && section === 'v2_preview'"), true);
  assert.equal(app.includes("if (!developerMode && section === 'v2_preview')"), true);
  assert.equal(app.includes("window.history.replaceState({ section: 'v2_studio' }"), true);
  assert.equal(shell.includes('{developerMode && <div'), true);
  assert.equal(workspace.includes("{developerMode && <p className=\"text-xs text-slate-400\">"), true);
  assert.equal(workspace.includes("{developerMode && activeTab === 'info' && ("), true);
  assert.equal(workspace.includes("developerMode ? 'Force Regen Ch '"), true);
  assert.equal(workspace.includes('controller.reload()'), true);
});

test('Simple Mode preserves copy actions and the two-tap chapter regeneration guard', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('onClick={() => copy(pipeline?.stage1 ?? idea)}'), true);
  assert.equal(workspace.includes('onClick={() => copy(outline ?? {})}'), true);
  assert.equal(workspace.includes('onClick={() => copy(chapters)}'), true);
  assert.equal(workspace.includes('if (hasLater && forceConfirmChapter !== chapter.chapter_number)'), true);
  assert.equal(workspace.includes("!gate1 ? 'အဆင့် ၁ အရင်အတည်ပြုပါ'"), false);
  assert.equal(workspace.includes("'အဆင့် ၁ အရင်အတည်ပြုပါ'"), true);
});

test('Developer Mode preference is an explicit local UI setting only', () => {
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../../components/ProjectSettingsPanel.tsx', import.meta.url), 'utf8');
  assert.equal(settings.includes('data-testid="developer-mode-toggle"'), true);
  assert.equal(settings.includes('onDeveloperModeChange?.(event.target.checked)'), true);
  assert.equal(app.includes("window.localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, String(enabled))"), true);
  assert.equal(app.includes("window.localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY) === 'true'"), true);
});

test('projectId reset clears pending confirmation and force-regeneration confirmation', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const resetEffect = workspace.match(/useEffect\(\(\) => \{\s*const current = projectRef\.current;([\s\S]*?)\}, \[projectId\]\);/);
  assert.ok(resetEffect, 'projectId reset effect must exist');
  assert.match(resetEffect[1], /setPendingConfirmation\(null\)/);
  assert.match(resetEffect[1], /setForceConfirmChapter\(null\)/);
});

test('active run label and Continue action remain owned and locked by the current run', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /if \(activeRunIdRef\.current === runId\)/);
  assert.match(workspace, /<StudioButton variant="danger" disabled=\{busy \|\| isRunLocked\}/);
});
