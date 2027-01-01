import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getChapterActionLabel } from './v2StandaloneUi';
import { releaseV2HookSave, safeDisplayValue, tryAcquireV2HookSave } from './V2StandaloneWorkspace';

test('Gate 2 pending never reports that all chapters are complete', () => {
  assert.equal(getChapterActionLabel(false, null), 'Gate 2 required');
  assert.equal(getChapterActionLabel(false, 2), 'Gate 2 required');
});

test('approved Gate 2 reports completion or the next chapter accurately', () => {
  assert.equal(getChapterActionLabel(true, null), 'All chapters complete');
  assert.equal(getChapterActionLabel(true, 3), 'Run Ch 3');
});

test('safe display helper handles null, primitives, primitive arrays, and objects', () => {
  assert.equal(safeDisplayValue(undefined), '');
  assert.equal(safeDisplayValue(null), '');
  assert.equal(safeDisplayValue('Maya'), 'Maya');
  assert.equal(safeDisplayValue(42), '42');
  assert.equal(safeDisplayValue(false), 'false');
  assert.equal(safeDisplayValue(['Maya', 2, true]), 'Maya, 2, true');
  const objectDisplay = safeDisplayValue({ id: 'SCENE-01', action: 'Enter' });
  assert.equal(objectDisplay, '{"id":"SCENE-01","action":"Enter"}');
  assert.notEqual(objectDisplay, '[object Object]');
  assert.equal(safeDisplayValue([{ id: 'BEAT-01' }]), '[{"id":"BEAT-01"}]');
});

test('undefined three_boxes is safe for display and copy', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /const value = safeDisplayValue\(boxes\?\.\[entry\.key\] \?\? ''\);/);
  assert.match(workspace, /copy\(boxes\?\.\[entry\.key\] \?\? ''\)/);
  assert.equal(workspace.includes('boxes[entry.key]'), false);
  assert.equal(safeDisplayValue(undefined), '');
});

test('non-string scene.action and malformed dialogue remain visible safely', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /const actionText = safeDisplayValue\(scene\.action\);/);
  assert.match(workspace, /\{actionText && <p[^>]*>\{actionText\}<\/p>\}/);
  assert.match(workspace, /const dialogueText = dialogue\.length > 0 \? '' : safeDisplayValue\(scene\.dialogue\);/);
  assert.equal(workspace.includes("typeof scene.action === 'string'"), false);
  assert.equal(safeDisplayValue({ move: 'Enter the archive' }), '{"move":"Enter the archive"}');
});

test('S3–S5 progress requires Gate 2 and non-empty stage content', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /done: gate2 && \(stage3Data\?\.beats\?\.length \?\? 0\) > 0/);
  assert.match(workspace, /done: gate2 && \(stage4Data\?\.scenes\?\.length \?\? 0\) > 0/);
  assert.match(workspace, /done: gate2 && \(selectedChapter\?\.shots\?\.length \?\? 0\) > 0/);
});

test('S3–S5 tabs fit a three-column mobile grid and More actions is modal', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /className="mt-3 grid min-w-0 grid-cols-3 gap-1" role="tablist" aria-label="Chapter stages" data-testid="v2-chapter-stage-tabs"/);
  assert.match(workspace, /data-testid="v2-more-menu-backdrop"/);
  assert.match(workspace, /fixed inset-0 z-40/);
  assert.match(workspace, /aria-modal="true"/);
  assert.match(workspace, /data-testid="workflow-live-controls-container"/);
});

test('Gate 2 approval remains locked until Gate 1 is approved', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes("{!gate1 ? ("), true);
  assert.equal(workspace.includes('Gate 1 အရင် အတည်ပြုပါ'), true);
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
  assert.equal(workspace.includes("Running Chapter ' + nextChapter + ' · S3–S5"), true);
  assert.equal(shell.includes('disabled={isRunning}'), true);
});

test('Simple Mode keeps Cancel active while busy and hides only nonessential developer controls', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const cancelStart = workspace.indexOf('data-testid="v2-active-cancel"');
  const cancelEnd = workspace.indexOf('</button>', cancelStart);
  const cancel = cancelStart >= 0 && cancelEnd >= 0 ? workspace.slice(cancelStart, cancelEnd) : '';
  assert.equal(cancel.includes('onClick={() => controller?.cancel()}'), true);
  assert.doesNotMatch(cancel, /disabled=/);
  assert.match(workspace, /AI နဲ့ စိတ်ကူးဖန်တီးမယ်/);
  assert.match(workspace, /developerMode \? 'Copy S1' : 'စိတ်ကူး ကူးမယ်'/);
  assert.match(workspace, /\{gate2 \? \(/);
  assert.match(workspace, /data-testid="v2-stage-tabs".*grid grid-cols-3/);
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
  assert.equal(workspace.includes('Rotation #{index + 1}'), true);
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
  assert.equal(workspace.includes('data-testid="v2-more-menu-toggle"'), true);
  assert.equal(workspace.includes('data-testid="v2-more-menu"'), true);
  assert.equal(workspace.includes('data-testid="v2-legacy-blueprint-menu"'), true);
  assert.equal(workspace.includes("developerMode ? 'Force Regen Ch '"), true);
  assert.equal(workspace.includes('controller.reload()'), true);
});

test('Copy chapters omits internal scene checkpoints without mutating stored chapter state', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /const chaptersForCopy = chapters\.map\(\(chapter\) => \{/);
  assert.match(workspace, /const copyChapter = \{ \.\.\.chapter \};/);
  assert.match(workspace, /delete copyChapter\.stage5SceneCheckpoints;/);
  assert.equal((workspace.match(/onClick=\{\(\) => copy\(chaptersForCopy\)\}/g) ?? []).length, 1);
  assert.doesNotMatch(workspace, /copy\(chapters\)/);
});

test('Simple Mode preserves copy actions and the two-tap chapter regeneration guard', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('onClick={() => copy(pipeline?.stage1 ?? idea)}'), true);
  assert.equal(workspace.includes('onClick={() => copy(outline ?? {})}'), true);
  assert.equal(workspace.includes('onClick={() => copy(chaptersForCopy)}'), true);
  assert.equal(workspace.includes('onClick={() => copy(chapters)}'), false);
  assert.equal(workspace.includes('if (hasLater && forceConfirmChapter !== selectedChapter.chapter_number)'), true);
  assert.equal(workspace.includes("!gate1 ? 'အဆင့် ၁ အရင်အတည်ပြုပါ'"), false);
  assert.equal(workspace.includes('Gate 1 အရင် အတည်ပြုပါ'), true);
});

test('Developer Mode preference is an explicit local UI setting only', () => {
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../../components/ProjectSettingsPanel.tsx', import.meta.url), 'utf8');
  assert.equal(settings.includes('data-testid="developer-mode-toggle"'), true);
  assert.equal(settings.includes('onDeveloperModeChange?.(event.target.checked)'), true);
  assert.equal(app.includes("window.localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, String(enabled))"), true);
  assert.equal(app.includes("window.localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY) === 'true'"), true);
});

test('Dark V2 Studio exposes only three main tabs and a separate More actions sheet', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes('data-testid="v2-progress-strip"'), true);
  assert.equal(workspace.includes('data-testid="v2-more-menu-toggle"'), true);
  assert.equal(workspace.includes('data-testid="v2-more-menu"'), true);
  assert.equal(workspace.includes('aria-modal="true"'), true);
  assert.equal(workspace.includes("label: 'S1 စိတ်ကူး'"), true);
  assert.equal(workspace.includes("label: 'S2 အကျဉ်း'"), true);
  assert.equal(workspace.includes("label: 'အခန်းများ'"), true);
  assert.equal(workspace.includes("label: 'info'"), false);
});

test('S2 and S4 cards map the canonical inner TypeScript fields with safe fallbacks', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  for (const field of ['visual_style', 'ending_direction', 'world_rule', 'normalizationWarnings', 'visual_lock', 'voice_tone', 'chapter.turn', 'chapter.chars', 'chapter.loc']) {
    assert.equal(workspace.includes(field), true, 'missing S2 field: ' + field);
  }
  for (const field of ['state_in', 'state_out', 'scene.locationId', 'scene.characterIds', 'scene.action', 'scene.dialogue', 'scene.props', 'scene.sourceBeatIds', 'line.speakerId', 'line.line', 'line.tone']) {
    assert.equal(workspace.includes(field), true, 'missing S4 field: ' + field);
  }
});

test('Chapter UI has separate S3/S4/S5 cards and keeps metadata JSON collapsed', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  for (const selector of ['v2-chapter-s3', 'v2-chapter-s4', 'v2-chapter-s5', 'v2-json-s3-ch', 'v2-json-s4-ch', 'Shot metadata / Preview']) {
    assert.equal(workspace.includes(selector), true, 'missing chapter UI selector: ' + selector);
  }
  assert.match(workspace, /aria-label=\{developerMode \? 'Copy Box '/);
  assert.match(workspace, /min-h-\[44px\] w-full/);
});

test('Natural Burmese reset counts and existing reset confirmation modal remain wired', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.equal(workspace.includes("count === 1 ? 'အခန်း ၁ ခန်း'"), true);
  assert.equal(workspace.includes("title={pendingConfirmation?.title ?? 'Confirm reset'}"), true);
  assert.equal(workspace.includes('testId="v2-reset-confirmation-modal"'), true);
  assert.equal(workspace.includes('disabled={busy || isRunLocked}'), true);
});

test('Resume banner remains conditional on validated resume state and calls the existing controller action', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /const resumeState = getV2StandaloneResumeState\(project\)/);
  assert.match(workspace, /return resumeState\.canResume &&/);
  assert.match(workspace, /controller\.resumeChapters\(\)/);
  assert.match(workspace, /disabled=\{!gate2 \|\| busy \|\| isRunLocked \|\| !byok\}/);
});


test('S1 Option B wires owner-scoped hook staging, selective save, and guarded Call A/B actions', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const controller = readFileSync(new URL('./v2StandaloneController.ts', import.meta.url), 'utf8');
  const draft = readFileSync(new URL('./v2StandaloneDraft.ts', import.meta.url), 'utf8');

  assert.match(workspace, /pendingHooks, selectedHookId, hookIdBySlot/);
  assert.match(workspace, /setPendingHooks\(initialFields\.pendingHooks \?\? \[\]\)/);
  assert.match(workspace, /pendingHooks, selectedHookId, hookIdBySlot\]\);/);
  assert.match(workspace, /writeV2StandaloneDraft\(storage, scope, watermark, initialFields, watermark\)/);
  assert.match(workspace, /const syncFlushDraftFields =/);
  assert.match(workspace, /controller\.runStage1Hooks\(\{ targetChapters, userHint \}\)/);
  assert.match(workspace, /validateStage1HooksJson\(JSON\.stringify\(generated\)\)/);

  const callAStart = workspace.indexOf('const generateFiveHooks = async () =>');
  const callAEnd = workspace.indexOf('const saveHookToBank = async', callAStart);
  const callA = workspace.slice(callAStart, callAEnd);
  assert.ok(callAStart >= 0 && callAEnd > callAStart);
  assert.ok(callA.indexOf('validateStage1HooksJson') < callA.indexOf('setPendingHooks(hooks)'));
  assert.match(callA, /syncFlushDraftFields\(nextFields\)/);
  assert.doesNotMatch(callA, /finishDraftForSuccessfulRun/);
  assert.match(callA, /Existing hooks were kept/);

  assert.match(workspace, /repo\.saveHookBankRecord\(saveOwnerUid, record\)/);
  assert.match(workspace, /repo\.getHookBankRecord\(saveOwnerUid, durableId\)/);
  assert.match(workspace, /'Save failed\. This hook remains unsaved; retry to save it\.'/);
  assert.match(workspace, /const requestApproveGate1 = \(\) => \{/);
  assert.match(workspace, /unsavedPendingHookItems/);
  assert.match(workspace, /requestConfirmation\(\s*'Approving Gate 1'/);
  assert.match(workspace, /onClick=\{requestApproveGate1\}/);
  assert.match(workspace, /const isHookBankRecordProtected =/);
  assert.match(workspace, /\['saved', 'used', 'archived'\]/);
  assert.match(workspace, /storedStatus === 'used'/);
  assert.match(workspace, /storedStatus === 'archived'/);
  assert.match(workspace, /disabled=\{[^}]*saveLocked\}/);
  assert.match(workspace, /Gate 2 approval hash and standalone provenance will be cleared\./);
  assert.match(workspace, /All chapter and shot work-in-progress data and checkpoints will be wiped\./);
  assert.match(workspace, /Retry \/ Resume reuses valid S3, S4 and S5 scene checkpoints/);
  assert.match(workspace, /data-testid=\{'v2-s1-save-hook-' \+ hook\.id\}/);

  assert.match(workspace, /controller\.runStage1FromHook\(\{/);
  assert.match(workspace, /selectedHook: selectedPendingHook,/);
  assert.match(workspace, /targetChapters,/);
  assert.match(workspace, /finishDraftForSuccessfulRun\([\s\S]*?true,/);
  assert.match(draft, /preserveDraftOnNoChange = false/);
  assert.match(draft, /const hasPendingHooks = currentFields\.pendingHooks\?\.length === 5/);
  assert.match(workspace, /function createUniqueHookId\(usedIds: Set<string>\)/);

  assert.match(workspace, /Unsaved hooks will be lost; saved hooks stay safe\./);
  assert.match(workspace, /const clearPendingHooksNow = async/);
  assert.match(workspace, /const approveGate1AndClearStaging = async/);
  assert.match(workspace, /pendingHooks: \[\],\s*selectedHookId: null,\s*hookIdBySlot: \{\}/);
  assert.doesNotMatch(workspace, /deleteHookBankRecord/);
  assert.match(workspace, /Saved hooks \(5\) - open/);
  assert.match(workspace, /!controller \|\| !project \|\| !byok/);
  assert.match(workspace, /<strong className="text-\[#F1F5F9\]">AI calls:<\/strong> \{\(controllerState\.callBudget \?\? pipeline\?\.callBudget\)\?\.used \?\? 0\} \(unlimited\)/);

  const callAController = controller.slice(
    controller.indexOf('runStage1Hooks(input:'),
    controller.indexOf('runStage1FromHook(input:'),
  );
  assert.match(callAController, /this\.execute\(/);
  assert.doesNotMatch(callAController, /nativeSaveProjectPatch|saveProject/);
});

test('S1 hook rail keeps mobile swipe cards and leaves Cancel usable while running', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /snap-x snap-mandatory gap-2 overflow-x-auto/);
  assert.match(workspace, /data-testid="v2-s1-hook-cards"/);
  assert.match(workspace, /data-testid="v2-active-cancel" onClick=\{\(\) => controller\?\.cancel\(\)\}/);
  assert.match(workspace, /data-testid="v2-s1-generate-hooks" disabled=\{busy \|\| isRunLocked \|\| !controller \|\| !project \|\| !byok \|\| !hooksBelongToActiveScope\}/);
});


test('Hook cards and draft writers are isolated while switching projects A to B', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const draft = readFileSync(new URL('./v2StandaloneDraft.ts', import.meta.url), 'utf8');
  assert.match(workspace, /repo\.listHookBankRecords\(ownerUid\)/);
  assert.match(workspace, /const hooksBelongToActiveScope = draftReadyScope === draftScopeId/);
  assert.match(workspace, /if \(!controller \|\| !project \|\| draftReadyScope !== draftScopeId\) return null/);
  assert.match(workspace, /hooksBelongToActiveScope && <section data-testid="v2-s1-hook-rail"/);
  assert.match(workspace, /disabled=\{busy \|\| isRunLocked \|\| !byok \|\| !controller \|\| !project \|\| draftReadyScope !== draftScopeId\}/);
  assert.match(draft, /export function getV2StandaloneDraftKey\(\{ ownerUid, projectId \}: V2StandaloneDraftScope\)/);
  assert.match(draft, /encodeURIComponent\(ownerUid\).*encodeURIComponent\(projectId\)/);
});


test('Hook Bank save lock blocks duplicate taps per draft scope and releases for retry', () => {
  const inFlight = new Set<string>();
  const first = tryAcquireV2HookSave(inFlight, 'owner-a:project-a', 'H1');
  assert.equal(first, 'owner-a:project-a:H1');
  assert.equal(tryAcquireV2HookSave(inFlight, 'owner-a:project-a', 'H1'), null);
  assert.equal(tryAcquireV2HookSave(inFlight, 'owner-a:project-a', 'H2'), 'owner-a:project-a:H2');
  assert.equal(tryAcquireV2HookSave(inFlight, 'owner-b:project-b', 'H1'), 'owner-b:project-b:H1');
  releaseV2HookSave(inFlight, first!);
  assert.equal(tryAcquireV2HookSave(inFlight, 'owner-a:project-a', 'H1'), 'owner-a:project-a:H1');
});

test('Hook Bank save UI updates are fenced to the mounted owner/project scope', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const saveStart = workspace.indexOf('const saveHookToBank = async');
  const saveEnd = workspace.indexOf('const clearPendingHooksNow = async', saveStart);
  const save = workspace.slice(saveStart, saveEnd);
  assert.ok(saveStart >= 0 && saveEnd > saveStart);
  assert.match(save, /tryAcquireV2HookSave\(inFlightHookSavesRef\.current, saveScopeId, hook\.id\)/);
  assert.match(save, /latestOwnerUidRef\.current === saveOwnerUid/);
  assert.match(save, /latestProjectIdRef\.current === saveProjectId/);
  assert.match(save, /latestDraftScopeIdRef\.current === saveScopeId/);
  assert.match(save, /if \(!isCurrentSaveScope\(\)\) return;/);
  assert.match(save, /releaseV2HookSave\(inFlightHookSavesRef\.current, lockKey\)/);
  assert.match(workspace, /setSavingHookSlots\(\[\]\);\s*setHookSaveErrors\(\{\}\);/);
});

test('Call A cancellation does not replace or label the existing five hooks as invalid JSON', () => {
  const workspace = readFileSync(new URL('./V2StandaloneWorkspace.tsx', import.meta.url), 'utf8');
  const callAStart = workspace.indexOf('const generateFiveHooks = async () =>');
  const callAEnd = workspace.indexOf('const saveHookToBank = async', callAStart);
  const callA = workspace.slice(callAStart, callAEnd);
  assert.match(callA, /if \(generated === null\) \{\s*setHookRailError\(null\);\s*return null;/);
  assert.match(callA, /error\.name === 'AbortError'[\s\S]*?setHookRailError\(null\)/);
  assert.match(callA, /Existing hooks were kept/);
});
