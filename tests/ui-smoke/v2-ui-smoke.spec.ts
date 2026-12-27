import { mkdir } from 'node:fs/promises';
import { test, expect, type Page, type Route } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4173';
const screenshotDir = 'test-results/v2-ui-smoke';

test.use({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
});

test.beforeAll(async () => {
  await mkdir(screenshotDir, { recursive: true });
});

async function openHarness(page: Page, state: string): Promise<string[]> {
  const externalRequests: string[] = [];
  await page.route('**/*', async (route: Route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      externalRequests.push(requestUrl.origin);
      await route.abort();
      return;
    }
    if (requestUrl.pathname === '/tests/ui-smoke/harness.html' && requestUrl.searchParams.has('html-proxy')) {
      const response = await route.fetch();
      const moduleSource = await response.text();
      const chaptersProperty = /\bchapters:\s*\[\s*\],(?=\s*warnings:)/m;
      const chapterFixture = [
        'chapters: [{',
        '  chapter_number: 1,',
        "  status: 'completed',",
        '  stale: false,',
        '  stage3: { beats: [] },',
        '  stage4: { scenes: [] },',
        '  stage5: { shots: [] },',
        '  shots: [],',
        '}],',
      ].join('\n');
      const patchedModule = moduleSource.replace(chaptersProperty, chapterFixture);
      expect(patchedModule).not.toBe(moduleSource);
      await route.fulfill({ response, body: patchedModule });
      return;
    }
    }
    await route.continue();
  });

  await page.goto(`${baseUrl}/tests/ui-smoke/harness.html?state=${encodeURIComponent(state)}`, {
    waitUntil: 'networkidle',
  });
  await expect(page.locator('html')).toHaveAttribute('data-ui-smoke-ready', 'true');
  await expect(page.getByTestId('v2-standalone-workspace')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate Idea with AI' })).toBeDisabled();
  return externalRequests;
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
    await expect(page.getByTestId('v2-active-cancel')).toBeVisible();
    await assertMobileLayout(page);
  };

  await visit('S1', 'v2-tab-panel-s1');
  await visit('S2', 'v2-tab-panel-s2');
  if (!gate1Approved) {
    await expect(page.getByTestId('v2-lock-notice-s2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to S1' })).toBeVisible();
    await expect(page.getByLabel('Target chapters (1–12)')).toBeDisabled();
    await page.getByRole('button', { name: 'Go to S1' }).click();
    await expect(page.getByRole('tab', { name: 'S1' })).toHaveAttribute('aria-selected', 'true');
  } else {
    await expect(page.getByTestId('v2-lock-notice-s2')).toHaveCount(0);
    await expect(page.getByLabel('Target chapters (1–12)')).toBeEnabled();
  }

  await visit('Chapters', 'v2-tab-panel-chapters');
  await expect(page.getByText('GATE 2 REQUIRED', { exact: true })).toBeVisible();
  await expect(page.getByTestId('v2-lock-notice-chapters')).toBeVisible();
  const jumpLabel = gate1Approved ? 'Go to S2' : 'Go to S1';
  await expect(page.getByRole('button', { name: jumpLabel })).toBeVisible();
  await page.getByRole('button', { name: jumpLabel }).click();
  await expect(page.getByRole('tab', { name: gate1Approved ? 'S2' : 'S1' })).toHaveAttribute('aria-selected', 'true');

  await visit('Info', 'v2-tab-panel-info');
  await expect(page.getByRole('button', { name: 'Reload checkpoint' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy S1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy S2' })).toBeVisible();
  await expect(page.getByTestId('standalone-call-budget')).toBeVisible();
}

test('S1 empty — Gate 1 pending at 360x800', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-empty');
  await captureViewportScreenshot(page, 's1-empty-gate1-pending.png');
  await expect(page.getByText('DRAFT · GATE 1 PENDING')).toBeVisible();
  await expect(page.getByText('Fill all 6 fields to save.')).toBeVisible();
  await page.getByLabel('Title').fill('Unsaved S1 draft');
  await assertAllStageTabs(page, false);
  await page.getByRole('tab', { name: 'S1' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Unsaved S1 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('S1 filled — Gate 1 approved at 360x800', async ({ page }) => {
  const externalRequests = await openHarness(page, 's1-filled');
  await captureViewportScreenshot(page, 's1-filled-gate1-approved.png');
  await expect(page.getByText('GATE 1 APPROVED')).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('The Lantern at Dawn');
  await page.getByLabel('Title').fill('Unsaved approved S1 draft');
  await assertAllStageTabs(page, true);
  await page.getByRole('tab', { name: 'S1' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Unsaved approved S1 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('S2 ready — Gate 2 required; completion is not shown while pending', async ({ page }) => {
  const externalRequests = await openHarness(page, 's2-ready');
  await captureViewportScreenshot(page, 's2-ready-gate2-required.png');
  await page.getByRole('tab', { name: 'S2' }).click();
  await expect(page.getByText('READY TO GENERATE')).toBeVisible();
  await page.getByRole('tab', { name: 'Chapters' }).click();
  await expect(page.getByText('GATE 2 REQUIRED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gate 2 required' })).toBeVisible();
  await expect(page.getByText('All chapters complete', { exact: true })).toHaveCount(0);

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => undefined },
    });
  });
  const copyFeedback = page.getByTestId('v2-copy-feedback');
  await page.getByRole('button', { name: 'Copy S3–S5' }).click();
  await expect(copyFeedback).toHaveText('Copied');
  await assertMobileLayout(page);
  await expect(copyFeedback).toBeHidden({ timeout: 3000 });

  await page.getByRole('tab', { name: 'Info' }).click();
  await page.getByRole('button', { name: 'Copy S1' }).click();
  await expect(copyFeedback).toHaveText('Copied');
  await assertMobileLayout(page);

  await page.getByRole('tab', { name: 'S2' }).click();
  await page.getByLabel('Optional ending hint').fill('Unsaved S2 draft');
  await assertAllStageTabs(page, true);
  await page.getByRole('tab', { name: 'S2' }).click();
  await expect(page.getByLabel('Optional ending hint')).toHaveValue('Unsaved S2 draft');
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
});

test('HTTP 404 — readable error banner and one Suggested fix label', async ({ page }) => {
  const externalRequests = await openHarness(page, 'http-404');
  await captureViewportScreenshot(page, 'http-404-error-banner.png');

  const panel = page.getByTestId('workflow-http400-panel');
  const fix = page.getByTestId('workflow-400-fix');
  await expect(panel).toBeVisible();
  await expect(page.getByText('HTTP 404')).toBeVisible();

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

  await assertAllStageTabs(page, false);
  await expect(panel).toBeVisible();
  await assertMobileLayout(page);
  expect(externalRequests).toEqual([]);
  expect((await fix.innerText()).match(/Suggested fix:/g) ?? []).toHaveLength(1);
});
