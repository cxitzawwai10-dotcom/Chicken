import { mkdir, stat } from 'node:fs/promises';
import { test, expect, type Page, type Route } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4173';
const screenshotDir = 'test-results/v2-ui-smoke';

test.use({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  trace: 'retain-on-failure',
  video: process.env.UI_SMOKE_RECORD_VIDEO === 'true' ? 'on' : 'retain-on-failure',
});

const recordFullVideo = process.env.UI_SMOKE_RECORD_VIDEO === 'true';

test.afterEach(async ({ page }, testInfo) => {
  if (!recordFullVideo) return;
  const video = page.video();
  if (!video) throw new Error('Playwright video recording was not created.');
  await page.close();
  const videoPath = await video.path();
  const videoInfo = await stat(videoPath);
  expect(videoInfo.size).toBeGreaterThan(0);
});

test.beforeAll(async () => {
  await mkdir(screenshotDir, { recursive: true });
});

async function openHarness(page: Page, state: string, developerMode = true, seedDraft: string | null = null): Promise<string[]> {
  const externalRequests: string[] = [];
  await page.addInitScript(({ value }: { value: string | null }) => {
    const initialized = '__v2_ui_smoke_storage_initialized';
    if (sessionStorage.getItem(initialized) !== '1') {
      localStorage.clear();
      if (value !== null) localStorage.setItem('chicken_v2_standalone_draft_v1:ui-smoke-owner:ui-smoke-project', value);
      sessionStorage.setItem(initialized, '1');
    }
  }, { value: seedDraft });
  await page.route('**/*', async (route: Route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      externalRequests.push(requestUrl.origin);
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto(`${baseUrl}/tests/ui-smoke/harness.html?state=${encodeURIComponent(state)}&dev=${developerMode ? '1' : '0'}`, {
    waitUntil: 'networkidle',
  });
  await expect(page.locator('html')).toHaveAttribute('data-ui-smoke-ready', 'true');
  await expect(page.getByTestId('v2-standalone-workspace')).toBeVisible();
  if (state !== 's3-complete' && state !== 's2-no-chapters') await expect(page.getByRole('button', { name: 'AI နဲ့ စိတ်ကူးဖန်တီးမယ်' })).toBeDisabled();
  return externalRequests;
}

function createPendingHooksDraft(): string {
  const idea = {
    title: 'The Lantern at Dawn',
    genre_tone: 'Mystery / Hopeful drama',
    setting: 'A quiet riverside town',
    hook: 'A lantern appears at the locked family archive',
    premise: 'Two siblings discover a letter that changes their understanding of home.',
    stakes: 'Their reconciliation depends on preserving the truth.',
  };
  const stableSerialize = (value: unknown): string => {
    if (Array.isArray(value)) return '[' + value.map(stableSerialize).join(',') + ']';
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return '{' + Object.keys(record).sort().map((key) =>
        JSON.stringify(key) + ':' + stableSerialize(record[key]),
      ).join(',') + '}';
    }
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 'null' : serialized;
  };
  const pendingHooks = Array.from({ length: 5 }, (_, index) => ({
    id: 'H' + (index + 1),
    title: 'Pending hook ' + (index + 1),
    genre: 'Mystery',
    location: 'Riverside',
    protagonist_name: 'Hero ' + (index + 1),
    hook: 'Hero ' + (index + 1) + ' faces a concrete obstacle.',
  }));
  const hookIdBySlot = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [
    'H' + (index + 1),
    '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  ]));
  return JSON.stringify({
    version: 1,
    ownerUid: 'ui-smoke-owner',
    projectId: 'ui-smoke-project',
    baseWatermark: {
      s1s2Fingerprint: stableSerialize({
        stage1: idea,
        stage2: null,
        targetChapters: 2,
        visualStyleId: 'realistic_film',
      }),
      stage1ApprovedHash: null,
      stage2ApprovedHash: null,
    },
    fields: {
      idea,
      userHint: '',
      targetChapters: 2,
      visualStyleId: 'realistic_film',
      protagonistName: '',
      endingHint: '',
      pendingHooks,
      selectedHookId: 'H1',
      hookIdBySlot,
    },
    savedAt: '2026-12-31T00:00:00.000Z',
  });
}

async function confirmManualS1Reset(page: Page): Promise<void> {
  const modal = page.getByTestId('v2-reset-confirmation-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Confirm S1 reset');
  await expect(modal).toContainText('S1 ကို ကိုယ်တိုင်သိမ်းပါက အောက်ပါအချက်များ reset ဖြစ်ပါမည်။');
  await expect(modal).toContainText('Gate 1');
  await expect(modal).toContainText('အခန်း ၁ ခန်း');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(modal).toBeHidden();
}

async function assertMobileLayout(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyClientWidth: document.body.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
    hasLiteralEscapedNewline: (document.body.innerText ?? '').includes('\\n'),
  }));

  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.bodyClientWidth + 1);
  expect(metrics.hasLiteralEscapedNewline).toBe(false);
}

async function captureViewportScreenshot(page: Page, fileName: string): Promise<void> {
  const png = await page.screenshot({ path: `${screenshotDir}/${fileName}`, fullPage: false });
  expect(png.readUInt32BE(16)).toBe(360);
  expect(png.readUInt32BE(20)).toBe(800);
}

async function assertAllStageTabs(page: Page, gate1Approved: boolean): Promise<void> {
  const visit = async (tab: string, panel: string) => {
    const tabButton = page.getByRole('tab', { name: tab, exact: true });
    await expect(tabButton).toBeEnabled();
    await tabButton.click();
    await expect(page.getByTestId(panel)).toBeVisible();
    await expect(page.getByTestId('v2-active-cancel')).not.toBeVisible();
    await assertMobileLayout(page);
  };

  await visit('S1 စိတ်ကူး', 'v2-tab-panel-s1');
  await visit('S2 အကျဉ်း', 'v2-tab-panel-s2');
  if (!gate1Approved) {
    await expect(page.getByTestId('v2-lock-notice-s2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'S1 ကို ပြန်သွားမယ်' })).toBeVisible();
    await expect(page.getByLabel('Target chapters (1–12)')).toBeDisabled();
    await page.getByRole('button', { name: 'S1 ကို ပြန်သွားမယ်' }).click();
    await expect(page.getByRole('tab', { name: 'S1 စိတ်ကူး' })).toHaveAttribute('aria-selected', 'true');
  } else {
    await expect(page.getByTestId('v2-lock-notice-s2')).toHaveCount(0);
    await expect(page.getByLabel('Target chapters (1–12)')).toBeEnabled();
  }

  await visit('အခန်းများ', 'v2-tab-panel-chapters');
  const chaptersGateLabel = gate1Approved ? 'GATE 2 REQUIRED' : 'GATE 1 REQUIRED';
  await expect(page.getByText(chaptersGateLabel, { exact: true })).toBeVisible();
  await expect(page.getByTestId('v2-lock-notice-chapters')).toBeVisible();
  const jumpLabel = gate1Approved ? 'S2 ကို ပြန်သွားမယ်' : 'S1 ကို ပြန်သွားမယ်';
  await expect(page.getByRole('button', { name: jumpLabel })).toBeVisible();
  await page.getByRole('button', { name: jumpLabel }).click();
  await expect(page.getByRole('tab', { name: gate1Approved ? 'S2 အကျဉ်း' : 'S1 စိတ်ကူး' })).toHaveAttribute('aria-selected', 'true');

  await page.getByTestId('v2-more-menu-toggle').click();
  const menu = page.getByTestId('v2-more-menu');
  await expect(menu.getByRole('button', { name: 'Reload checkpoint' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Copy S1' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Copy S2' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Copy chapters' })).toBeVisible();
  await expect(menu.getByTestId('standalone-call-budget')).toHaveText('AI calls: 0 (unlimited)');
  await page.getByRole('button', { name: 'Close more menu' }).click();
}

test('V2 local draft restores after reload with isolated localStorage', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-filled');
  await page.getByLabel('Title').fill('Restored after reload');
  await expect(page.getByTestId('v2-local-draft-status')).toContainText('Local draft saved on this device.');
  await expect.poll(() => page.evaluate(() =>
    localStorage.getItem('chicken_v2_standalone_draft_v1:ui-smoke-owner:ui-smoke-project'),
  )).not.toBeNull();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByLabel('Title')).toHaveValue('Restored after reload');
  expect(externalRequests).toEqual([]);
});

test('Corrupt local draft displays a Clear recovery button', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-filled', true, '{"version":');
  await expect(page.getByTestId('v2-local-draft-corrupt')).toContainText('Local draft JSON is corrupt');
  const clear = page.getByTestId('v2-local-draft-discard');
  await expect(clear).toHaveText('Clear');
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(page.getByTestId('v2-local-draft-corrupt')).toHaveCount(0);
  expect(externalRequests).toEqual([]);
});

test('Discard is disabled during a running V2 stage', async ({ page }) => {
  const externalRequests = await openHarness(page, 'busy');
  await page.getByLabel('Title').fill('Keep local draft');
  const discard = page.getByTestId('v2-local-draft-discard');
  await expect(discard).toBeVisible();
  await expect(discard).toBeEnabled();
  await page.getByRole('button', { name: 'Save Manual Idea · 0 AI Calls' }).click();
  await confirmManualS1Reset(page);
  await expect(page.getByTestId('v2-active-progress')).toBeVisible();
  await expect(discard).toBeDisabled();
  expect(externalRequests).toEqual([]);
});

test('Resume UI explains that Retry/Resume reuses valid S3/S4/S5 checkpoints', async ({ page }) => {
  const externalRequests = await openHarness(page, 's3-complete');
  await page.getByRole('tab', { name: 'အခန်းများ' }).click();
  await expect(page.getByTestId('v2-resume-token-note')).toBeVisible();
  const resumeNote = page.getByTestId('v2-resume-token-note');
  await expect(resumeNote).toContainText('Retry / Resume reuses valid S3, S4 and S5 scene checkpoints');
  await expect(resumeNote).toContainText('not Force Regen');
  expect(externalRequests).toEqual([]);
});

test('Gate 1 approval lists all unsaved staging hooks before clearing them', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-approval-pending', true, createPendingHooksDraft());
  await page.getByRole('button', { name: 'Gate 1 အတည်ပြုမယ်' }).click();
  const modal = page.getByTestId('v2-reset-confirmation-modal');
  await expect(modal).toBeVisible();
  for (let index = 1; index <= 5; index += 1) {
    await expect(modal).toContainText('H' + index + ': Pending hook ' + index);
  }
  await expect(modal).toContainText('Saved Hook Bank records remain unchanged.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toBeHidden();
  expect(externalRequests).toEqual([]);
});

test('S2 Regen always shows its Gate 2 and chapter/shot wipe warning when no chapters exist', async ({ page }) => {
  const externalRequests = await openHarness(page, 's2-no-chapters');
  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  const regen = page.getByRole('button', { name: 'Generate / Regen S2' });
  await expect(regen).toBeEnabled();
  await regen.click();
  const modal = page.getByTestId('v2-reset-confirmation-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Gate 2 approval hash and standalone provenance will be cleared.');
  await expect(modal).toContainText('All chapter and shot work-in-progress data and checkpoints will be wiped.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toBeHidden();
  expect(externalRequests).toEqual([]);
});

test('S1 empty — Gate 1 pending at 360x800', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-empty');
  await captureViewportScreenshot(page, 's1-empty-gate1-pending.png');
  await expect(page.getByText('DRAFT · GATE 1 PENDING')).toBeVisible();
  await expect(page.getByText('Fill all 6 fields to save.')).toBeVisible();
  await page.getByLabel('Title').fill('Unsaved S1 draft');
  await assertAllStageTabs(page, false);
  await page.getByRole('tab', { name: 'S1 စိတ်ကူး' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Unsaved S1 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('S1 filled — Gate 1 approved at 360x800', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-filled');
  const s1Tab = page.getByRole('tab', { name: 'S1 စိတ်ကူး', exact: true });
  await s1Tab.click();
  await expect(s1Tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('GATE 1 APPROVED')).toBeVisible();
  const progress = page.getByTestId('v2-progress-strip');
  for (const label of ['S1 completed', 'S2 pending', 'S3 pending', 'S4 pending', 'S5 pending']) {
    await expect(progress.getByRole('button', { name: label })).toBeVisible();
  }
  await captureViewportScreenshot(page, 's1-filled-gate1-approved.png');
  await expect(page.getByLabel('Title')).toHaveValue('The Lantern at Dawn');
  await page.getByLabel('Title').fill('Unsaved approved S1 draft');
  await assertAllStageTabs(page, true);
  await page.getByRole('tab', { name: 'S1 စိတ်ကူး' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Unsaved approved S1 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('S2 ready — Gate 2 required; completion is not shown while pending', async ({ page }) => {
  const externalRequests = await openHarness(page, 's2-ready');
  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await expect(page.getByText('GATE 2 · PENDING')).toBeVisible();
  await expect(page.getByTestId('v2-gate2-draft-pending')).toContainText('S2 မူကြမ်းရှိပြီးပါပြီ');
  const progress = page.getByTestId('v2-progress-strip');
  for (const label of ['S2 pending', 'S3 pending', 'S4 pending', 'S5 pending']) {
    await expect(progress.getByRole('button', { name: label })).toBeVisible();
  }
  await captureViewportScreenshot(page, 's2-ready-gate2-required.png');
  await page.getByRole('tab', { name: 'အခန်းများ' }).click();
  await expect(page.getByText('GATE 2 REQUIRED', { exact: true })).toBeVisible();
  await expect(page.getByText('All chapters complete', { exact: true })).toHaveCount(0);

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => undefined },
    });
  });
  await page.getByTestId('v2-more-menu-toggle').click();
  const moreSheet = page.getByTestId('v2-more-menu');
  await expect(moreSheet).toBeVisible();
  await expect(moreSheet).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByTestId('v2-more-menu-backdrop')).toHaveCSS('position', 'fixed');
  await captureViewportScreenshot(page, 'more-actions-sheet-open.png');
  const copyFeedback = page.getByTestId('v2-copy-feedback');
  await page.getByRole('button', { name: 'Copy S3–S5' }).click();
  await expect(copyFeedback).toHaveText('Copied');
  await page.getByRole('button', { name: 'Copy S1' }).click();
  await expect(copyFeedback).toHaveText('Copied');
  await assertMobileLayout(page);
  await page.getByRole('button', { name: 'Close more menu' }).click();

  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await page.getByLabel('Optional ending hint').fill('Unsaved S2 draft');
  await assertAllStageTabs(page, true);
  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await expect(page.getByLabel('Optional ending hint')).toHaveValue('Unsaved S2 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('Completed Ch1 — structured S3/S4/S5 cards, Three-Box copy, Run Ch2, Regen warning, and safe rotation', async ({ page }) => {
  const externalRequests = await openHarness(page, 's3-complete');
  await expect(page.getByText('GATE 1 APPROVED')).toBeVisible();
  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await expect(page.getByText('GATE 2 APPROVED')).toBeVisible();
  await page.getByRole('tab', { name: 'အခန်းများ' }).click();
  await expect(page.getByText('GATE 2 UNLOCKED')).toBeVisible();
  await expect(page.getByText('COMPLETED', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'S3 ဇာတ်ကွက်' }).click();
  await expect(page.getByText('Maya discovers the hidden letter.', { exact: true })).toBeVisible();
  await expect(page.getByTestId('v2-json-s3-ch1')).toBeVisible();
  const stageTabs = page.getByTestId('v2-chapter-stage-tabs');
  const tabBounds = await stageTabs.evaluate((element) => {
    const container = element.getBoundingClientRect();
    const tabs = Array.from(element.querySelectorAll('[role="tab"]')).map((tab) => {
      const rect = tab.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    return { clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, left: container.left, right: container.right, tabs };
  });
  expect(tabBounds.scrollWidth).toBeLessThanOrEqual(tabBounds.clientWidth + 1);
  for (const tab of tabBounds.tabs) {
    expect(tab.left).toBeGreaterThanOrEqual(tabBounds.left - 1);
    expect(tab.right).toBeLessThanOrEqual(tabBounds.right + 1);
    expect(tab.width).toBeGreaterThan(0);
  }
  await page.getByTestId('v2-chapter-s3').scrollIntoViewIfNeeded();
  await captureViewportScreenshot(page, 's3-beats-card.png');
  await page.getByRole('tab', { name: 'S4 စကားပြော' }).click();
  await expect(page.getByRole('heading', { name: 'The Riverside Archive', exact: true })).toBeVisible();
  await expect(page.getByText('We keep the truth together.', { exact: true })).toBeVisible();
  await expect(page.getByTestId('v2-json-s4-ch1')).toBeVisible();
  await page.getByTestId('v2-chapter-s4').scrollIntoViewIfNeeded();
  await captureViewportScreenshot(page, 's4-scene-dialogue-card.png');
  await page.getByRole('tab', { name: 'S5 Prompt' }).click();

  await expect(page.getByText('Shot 1')).toBeVisible();
  await expect(page.getByText('Maya opens the brass archive door.', { exact: true })).toBeVisible();
  await expect(page.getByText('Aung holds the letter beneath the lantern.', { exact: true })).toBeVisible();
  await expect(page.getByText('A slow dolly reveals both siblings standing together.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy Box 1' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Copy Box 2' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Copy Box 3' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Run Ch 2' })).toBeEnabled();

  await page.evaluate(() => {
    (window as Window & { __uiSmokeClipboardWrites?: string[] }).__uiSmokeClipboardWrites = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => {
        (window as Window & { __uiSmokeClipboardWrites?: string[] }).__uiSmokeClipboardWrites?.push(value);
      } },
    });
  });
  await page.getByRole('button', { name: 'Copy Box 1' }).click();
  await page.getByRole('button', { name: 'Copy Box 2' }).click();
  await page.getByRole('button', { name: 'Copy Box 3' }).click();
  const copiedBoxes = await page.evaluate(() => (window as Window & { __uiSmokeClipboardWrites?: string[] }).__uiSmokeClipboardWrites ?? []);
  expect(copiedBoxes).toEqual([
    'Maya opens the brass archive door.',
    'Aung holds the letter beneath the lantern.',
    'A slow dolly reveals both siblings standing together.',
  ]);
  await captureViewportScreenshot(page, 's3-complete-ch1-three-boxes.png');

  await page.getByRole('button', { name: 'Force Regen Ch 1' }).click();
  const forceWarning = page.getByRole('alert');
  await expect(forceWarning).toContainText('နောက်ပိုင်းအခန်းများအားလုံး ပျက်ပြယ်မည်');
  await forceWarning.scrollIntoViewIfNeeded();
  await expect(forceWarning).toBeInViewport();
  await captureViewportScreenshot(page, 's3-force-regen-ch1-warning.png');

  await page.getByTestId('v2-more-menu-toggle').click();
  const rotationRow = page.getByTestId('v2-key-rotation-row');
  await rotationRow.scrollIntoViewIfNeeded();
  await expect(rotationRow).toContainText('Key 1 → Key 2');
  await expect(rotationRow).toContainText('Rotation #1');
  await captureViewportScreenshot(page, 'v2-key-rotation-badge.png');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('Busy V2 run — stage progress visible, Cancel active, Legacy toggle locked', async ({ page }) => {
  const externalRequests = await openHarness(page, 'busy');
  await page.getByRole('button', { name: 'Save Manual Idea · 0 AI Calls' }).click();
  await confirmManualS1Reset(page);
  const progress = page.getByTestId('v2-active-progress');
  await expect(progress).toContainText('Running S1 · Manual save');
  await expect(page.getByTestId('v2-active-cancel')).toBeVisible();
  await page.getByTestId('v2-more-menu-toggle').click();
  const legacy = page.getByRole('button', { name: 'Legacy Blueprint' });
  await expect(legacy).toBeDisabled();
  await expect(legacy).toHaveAttribute('disabled', '');
  await expect(legacy).toHaveClass(/disabled:opacity-40/);
  const reload = page.getByRole('button', { name: 'Reload checkpoint' });
  await expect(reload).toBeDisabled();
  await expect(reload).toHaveAttribute('disabled', '');
  await expect(reload).toHaveClass(/disabled:opacity-40/);
  await expect(reload).toHaveClass(/disabled:cursor-not-allowed/);
  await captureViewportScreenshot(page, 'v2-busy-progress-cancel-legacy-locked.png');
  await page.getByRole('button', { name: 'Close more menu' }).click();
  await page.getByTestId('v2-active-cancel').click();
  await expect(progress).toBeHidden();
  await page.getByTestId('v2-more-menu-toggle').click();
  await expect(legacy).toBeEnabled();
  await page.getByRole('button', { name: 'Close more menu' }).click();
  expect(externalRequests).toEqual([]);
});

test('Simple Mode busy run — Cancel remains visible, enabled, and cancels the run', async ({ page }) => {
  const externalRequests = await openHarness(page, 'busy', false);
  await page.getByRole('button', { name: 'ကိုယ်တိုင်သိမ်းမယ်' }).click();
  await confirmManualS1Reset(page);
  const progress = page.getByTestId('v2-active-progress');
  await expect(progress).toContainText('လုပ်ဆောင်နေသည်');
  const cancel = page.getByTestId('v2-active-cancel');
  await expect(cancel).toBeVisible();
  await expect(cancel).toBeEnabled();
  await cancel.click();
  await expect(progress).toBeHidden();
  expect(externalRequests).toEqual([]);
});

test('Simple Mode — Gate 2 pending shows only the approval lock card', async ({ page }) => {
  const externalRequests = await openHarness(page, 's2-ready', false);
  await page.getByRole('tab', { name: 'အခန်းများ', exact: true }).click();
  await expect(page.getByTestId('v2-lock-notice-chapters')).toContainText('အဆင့် ၂ အရင် အတည်ပြုပါ');
  await expect(page.getByRole('button', { name: 'S2 ကို ပြန်သွားမယ်' })).toBeVisible();
  await expect(page.locator('#v2-tab-panel-chapters article')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'အခန်းဖန်တီးမယ်' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ထပ်ကြိုးစားမယ်' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'အခန်းများ ကူးမယ်' })).toHaveCount(0);
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('Simple Mode — approved chapter Three-Box copy labels are Burmese', async ({ page }) => {
  const externalRequests = await openHarness(page, 's3-complete', false);
  await page.getByRole('tab', { name: 'အခန်းများ', exact: true }).click();
  const pendingStageNote = page.getByTestId('v2-resume-token-note');
  await expect(pendingStageNote).toContainText('S3၊ S4 နှင့် S5 checkpoint');
  await expect(pendingStageNote).toContainText('Force Regen မဟုတ်ပါ။');
  await page.getByTestId('v2-more-menu-toggle').click();
  const copyChapters = page.getByRole('button', { name: 'အခန်းများ ကူးမယ်' });
  await expect(copyChapters).toBeVisible();
  await copyChapters.click();
  await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
  await page.getByRole('button', { name: 'Close more menu' }).click();
  await page.getByRole('tab', { name: 'S5 Prompt' }).click();
  for (const label of ['အကွက် ၁ ကူးမယ်', 'အကွက် ၂ ကူးမယ်', 'အကွက် ၃ ကူးမယ်']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible();
    await expect(page.getByRole('button', { name: label })).toBeEnabled();
  }
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('HTTP 404 — readable error banner and one Suggested fix label', async ({ page }) => {
  const externalRequests = await openHarness(page, 'http-404');
  const panel = page.getByTestId('workflow-http400-panel');
  const fix = page.getByTestId('workflow-400-fix');
  await expect(panel).toBeVisible();
  await expect(page.getByText('HTTP 404')).toBeVisible();
  await expect(panel).toBeInViewport();
  const bannerTop = await panel.evaluate((element) => element.getBoundingClientRect().top);
  expect(bannerTop).toBeGreaterThanOrEqual(0);
  expect(bannerTop).toBeLessThan(220);
  await captureViewportScreenshot(page, 'http-404-error-banner.png');

  const layout = await panel.evaluate((element) => {
    const fixElement = element.querySelector('[data-testid="workflow-400-fix"]');
    const rect = fixElement?.getBoundingClientRect();
    return {
      panelWidth: element.getBoundingClientRect().width,
      fixTextWidth: rect?.width ?? 0,
      whiteSpace: fixElement ? getComputedStyle(fixElement).whiteSpace : 'missing',
      suggestedFixCount: (fixElement?.textContent?.match(/Suggested fix:/g) ?? []).length,
    };
  });
  expect(layout.panelWidth).toBeGreaterThanOrEqual(320);
  expect(layout.fixTextWidth).toBeGreaterThanOrEqual(220);
  expect(layout.whiteSpace).not.toBe('nowrap');
  expect(layout.suggestedFixCount).toBe(1);

  await page.getByTestId('workflow-dismiss-400-btn').click();
  await expect(panel).toBeHidden();
  await assertAllStageTabs(page, false);
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});


test('Simple Mode — S2 copy and two-tap regenerate warning stay usable', async ({ page }) => {
  const externalRequests = await openHarness(page, 's3-complete', false);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } }));
  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await page.getByTestId('v2-more-menu-toggle').click();
  await expect(page.getByRole('button', { name: 'အကျဉ်း ကူးမယ်' })).toBeVisible();
  await page.getByRole('button', { name: 'အကျဉ်း ကူးမယ်' }).click();
  await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
  await page.getByRole('button', { name: 'Close more menu' }).click();

  await page.getByRole('tab', { name: 'အခန်းများ' }).click();
  const regen = page.getByRole('button', { name: 'အခန်းကို ပြန်ထုတ်မယ်' }).first();
  await expect(regen).toBeVisible();
  await regen.click();
  await expect(page.getByRole('alert')).toContainText('နောက်ပိုင်းအခန်းများအားလုံး ပျက်ပြယ်မည်');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('Simple Mode — V2-only launch, Burmese workspace, editable S1, blocked S2, and More actions', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-empty', false);
  const workspace = page.getByTestId('v2-standalone-workspace');
  await expect(workspace).toBeVisible();
  for (const label of ['S1 စိတ်ကူး', 'S2 အကျဉ်း', 'အခန်းများ']) {
    await expect(page.getByRole('tab', { name: label, exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: label, exact: true })).toHaveCSS('white-space', 'nowrap');
  }
  await expect(page.getByRole('tab', { name: 'Info', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('v2-more-menu-toggle')).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI နဲ့ စိတ်ကူးဖန်တီးမယ်' })).toBeVisible();
  for (const label of ['Title', 'Genre / Tone', 'Setting', 'Hook', 'Premise', 'Stakes']) {
    await expect(page.getByLabel(label)).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'ကိုယ်တိုင်သိမ်းမယ်' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ကိုယ်တိုင်သိမ်းမယ်' })).toBeDisabled();

  const simpleText = await workspace.innerText();
  expect(simpleText).not.toMatch(/telemetry|checkpoint|JSON|0 AI Calls|Legacy Blueprint|STANDALONE|Rotation #/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } }));
  await page.getByTestId('v2-more-menu-toggle').click();
  await expect(page.getByRole('button', { name: 'စိတ်ကူး ကူးမယ်' })).toBeVisible();
  await page.getByRole('button', { name: 'စိတ်ကူး ကူးမယ်' }).click();
  await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
  await expect(page.getByRole('button', { name: 'Legacy Blueprint' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close more menu' }).click();

  await page.getByRole('tab', { name: 'S2 အကျဉ်း' }).click();
  await expect(page.getByTestId('v2-lock-notice-s2')).toContainText('Gate 1 အရင် အတည်ပြုပါ');
  await expect(page.getByLabel('Target chapters (1–12)')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ဇာတ်လမ်းအကျဉ်း ဖန်တီးမယ်' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'အခန်းများ' }).click();
  await expect(page.getByTestId('v2-lock-notice-chapters')).toContainText('အဆင့် ၂ အရင် အတည်ပြုပါ');
  await expect(page.getByRole('button', { name: 'အခန်းများ ကူးမယ်' })).toHaveCount(0);
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

const appShellScreenshotDir = 'test-results/v2-ui-smoke';
const isAiHost = (hostname: string): boolean =>
  hostname === 'generativelanguage.googleapis.com' ||
  hostname === 'aiplatform.googleapis.com' ||
  /(^|\.)(openai|anthropic|mistral|groq|deepseek|perplexity|cohere)\.com$/i.test(hostname) ||
  /(^|\.)(openrouter|together|fireworks)\.ai$/i.test(hostname) ||
  hostname === 'api.x.ai';

async function openAppShell(page: Page): Promise<{
  externalHosts: string[];
  aiHosts: string[];
  apiProjectsRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
}> {
  const externalHosts: string[] = [];
  const aiHosts: string[] = [];
  const apiProjectsRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.route('**/*', async (route: Route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin === baseUrl) {
      if (requestUrl.pathname === '/api/projects') {
        apiProjectsRequests.push(route.request().method());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ active_project_id: 'PROJECT_001', projects: [] }),
        });
        return;
      }
      await route.continue();
      return;
    }

    if (requestUrl.hostname === 'fonts.googleapis.com') {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      return;
    }
    if (requestUrl.hostname === 'fonts.gstatic.com') {
      await route.fulfill({ status: 200, contentType: 'font/woff2', body: '' });
      return;
    }

    externalHosts.push(requestUrl.hostname);
    if (isAiHost(requestUrl.hostname)) aiHosts.push(requestUrl.hostname);
    await route.abort();
  });

  await page.goto(`${baseUrl}/?section=v2_preview`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('studio-header')).toBeVisible();
  await expect(page.getByTestId('v2-standalone-workspace')).toBeVisible();
  await expect(page.locator('[data-testid="workflow-5page-nav"]')).toBeHidden();
  await expect(page.locator('section[aria-label="Story Pipeline V2 read-only panel"]')).toHaveCount(0);
  return { externalHosts, aiHosts, apiProjectsRequests, consoleErrors, pageErrors };
}

async function assertAppShellScreen(
  page: Page,
  diagnostics: Awaited<ReturnType<typeof openAppShell>>,
  fileName: string,
): Promise<void> {
  await assertMobileLayout(page);
  await captureViewportScreenshot(page, fileName);
  expect(diagnostics.consoleErrors, `console errors on ${fileName}`).toEqual([]);
  expect(diagnostics.pageErrors, `page errors on ${fileName}`).toEqual([]);
}

async function openProfileUtility(page: Page, buttonLabel: string): Promise<void> {
  await page.getByTestId('header-profile-btn').click();
  const popover = page.getByRole('dialog', { name: 'စတူဒီယို ရွေးချယ်စရာများ' });
  await expect(popover).toBeVisible();
  await popover.getByRole('button', { name: buttonLabel, exact: true }).click();
}

test('Full App shell — Simple Mode utilities remain reachable; Developer Mode reveals diagnostics', async ({ page }) => {
  const diagnostics = await openAppShell(page);
  await expect.poll(() => new URL(page.url()).searchParams.get('section')).toBe('v2_studio');
  const workspace = page.getByTestId('v2-standalone-workspace');

  await expect(page.getByRole('tab', { name: 'S1 စိတ်ကူး' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'S2 အကျဉ်း' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'အခန်းများ' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Info' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Legacy Blueprint' })).toHaveCount(0);
  await expect(workspace).toBeVisible();

  await openProfileUtility(page, 'ပရောဂျက်များအားလုံး');
  await expect(page.getByTestId('project-library-page')).toBeVisible();
  await assertAppShellScreen(page, diagnostics, 'app-shell-project-library.png');

  await openProfileUtility(page, 'ပရောဂျက် ဆက်တင်များ');
  await expect(page.getByTestId('manual-update-check-btn')).toBeVisible();
  const developerToggle = page.getByTestId('developer-mode-toggle');
  await expect(developerToggle).not.toBeChecked();
  await developerToggle.check();
  await expect(developerToggle).toBeChecked();
  await page.getByTestId('manual-update-check-btn').click();
  await expect(page.getByRole('status').filter({
    hasText: 'Signed updater ကို ဖွင့်ရန် GitHub Secrets နှစ်ခု ထည့်သွင်းရန် လိုအပ်ပါသည်။',
  })).toBeVisible();
  await assertAppShellScreen(page, diagnostics, 'app-shell-settings-developer-mode.png');

  await expect(page.getByTestId('workflow-5page-nav')).toBeVisible();
  await expect(page.getByTestId('workflow-nav-v2_preview')).toBeVisible();
  for (const legacyId of ['new_story', 'story_outline', 'story_blueprint', 'novel_dashboard', 'novel', 'cinematic_dashboard', 'export']) {
    await expect(page.getByTestId('workflow-nav-' + legacyId)).toHaveCount(0);
  }
  await page.getByTestId('workflow-nav-v2_preview').click();
  await expect(page.locator('section[aria-label="Story Pipeline V2 read-only panel"]')).toBeVisible();
  await assertAppShellScreen(page, diagnostics, 'app-shell-v2-preview-developer.png');

  await page.getByTestId('workflow-nav-v2_studio').click();
  await page.getByTestId('v2-more-menu-toggle').click();
  await expect(page.getByRole('button', { name: 'Reload checkpoint' })).toBeVisible();
  await expect(page.getByText('AI calls:')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Legacy Blueprint' })).toBeVisible();
  await assertAppShellScreen(page, diagnostics, 'app-shell-v2-studio-developer.png');
  await page.getByRole('button', { name: 'Close more menu' }).click();

  await openProfileUtility(page, 'API Manager');
  await expect(page.getByTestId('api-manager-saved-keys-empty')).toContainText('No saved API keys yet');
  await expect(page.getByTestId('api-manager-saved-keys-empty')).toContainText('0 saved');
  await expect(page.getByTestId('api-manager-test-conn-btn')).toBeVisible();
  await expect(page.getByTestId('api-manager-save-api-btn')).toBeVisible();
  await expect(page.getByTestId('api-manager-key-input')).toBeVisible();
  await expect(page.getByTestId('api-manager-discovery-status')).toBeVisible();
  const passwordValues = await page.locator('input[type="password"]').evaluateAll((nodes) =>
    nodes.map((node) => (node as HTMLInputElement).value),
  );
  expect(passwordValues.every((value) => value.length === 0)).toBe(true);
  await assertAppShellScreen(page, diagnostics, 'app-shell-api-manager.png');
  await expect(page.getByTestId('workflow-5page-nav')).toHaveCount(0);
  await expect(page.getByTestId('api-manager-actions-row')).toBeInViewport();
  await expect(page.getByTestId('api-manager-add-key-btn')).toBeInViewport();
  await expect(page.getByTestId('api-manager-get-key-btn')).toBeInViewport();

  const browserRuntime = await page.evaluate(() => ({
    nativeAiCalls: (window as Window & { __uiSmokeNativeAiCalls?: number }).__uiSmokeNativeAiCalls ?? 0,
    updaterChecks: (window as Window & { __uiSmokeUpdaterChecks?: number }).__uiSmokeUpdaterChecks ?? 0,
  }));
  expect(browserRuntime.nativeAiCalls).toBe(0);
  expect(browserRuntime.updaterChecks).toBeGreaterThan(0);
  expect(diagnostics.aiHosts).toEqual([]);
  expect(diagnostics.externalHosts).toEqual([]);
  expect(diagnostics.apiProjectsRequests).toEqual([]);
});
