import { mkdir, stat } from 'node:fs/promises';
import { test, expect, type Page, type Route } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4173';
const outputDir = 'test-results/v2-ui-walkthrough';

test.use({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  trace: 'retain-on-failure',
  video: 'on',
  launchOptions: { slowMo: 300 },
});

test.setTimeout(180_000);

test.beforeAll(async () => {
  await mkdir(outputDir, { recursive: true });
});

test.afterEach(async ({ page }) => {
  const video = page.video();
  if (!video) throw new Error('Playwright video recording was not created.');
  await page.close();
  const videoInfo = await stat(await video.path());
  expect(videoInfo.size).toBeGreaterThan(0);
});

async function openHarness(page: Page, state: string): Promise<void> {
  await page.addInitScript(() => {
    const initialized = '__v2_ui_walkthrough_storage_initialized';
    if (sessionStorage.getItem(initialized) !== '1') {
      localStorage.clear();
      sessionStorage.setItem(initialized, '1');
    }
  });
  await page.route('**/*', async (route: Route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto(`${baseUrl}/tests/ui-smoke/harness.html?state=${encodeURIComponent(state)}&dev=1`, {
    waitUntil: 'networkidle',
  });
  await expect(page.getByTestId('v2-standalone-workspace')).toBeVisible();
}

async function hold(page: Page, duration = 1_700): Promise<void> {
  await page.waitForTimeout(duration);
}

async function slowScroll(page: Page): Promise<void> {
  for (let step = 0; step < 5; step += 1) {
    await page.mouse.wheel(0, 140);
    await page.waitForTimeout(150);
  }
  await hold(page, 1_250);
}

async function capture(page: Page, fileName: string): Promise<void> {
  const image = await page.screenshot({ path: `${outputDir}/${fileName}`, fullPage: false });
  expect(image.readUInt32BE(16)).toBe(360);
  expect(image.readUInt32BE(20)).toBe(800);
}

test('V2 UI walkthrough — paced 360x800 mock-only recording', async ({ page }) => {
  await openHarness(page, 's1-filled');
  await hold(page);
  await capture(page, '01-initial-s1.png');
  await slowScroll(page);

  const title = page.getByLabel('Title');
  await title.fill('');
  await title.pressSequentially('Lantern draft for the walkthrough', { delay: 70 });
  await expect(page.getByTestId('v2-local-draft-status')).toContainText('Local draft saved on this device.');
  await hold(page);
  await capture(page, '02-s1-local-draft.png');

  await page.reload({ waitUntil: 'networkidle' });
  await expect(title).toHaveValue('Lantern draft for the walkthrough');
  await hold(page);
  await capture(page, '03-s1-draft-restored.png');
  await page.getByTestId('v2-local-draft-discard').click();
  await expect(page.getByTestId('v2-local-draft-status')).toHaveCount(0);
  await hold(page);

  await openHarness(page, 's1-filled');
  await hold(page);
  await page.getByRole('button', { name: 'Save Manual Idea · 0 AI Calls' }).click();
  const confirmation = page.getByTestId('v2-reset-confirmation-modal');
  await expect(confirmation).toBeVisible();
  await hold(page, 1_900);
  await capture(page, '04-s1-reset-confirmation.png');
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await hold(page);

  await openHarness(page, 's3-complete');
  await hold(page);
  await capture(page, '05-v2-workspace.png');
  await slowScroll(page);

  await page.getByRole('tab', { name: 'S1', exact: true }).click();
  await expect(page.getByTestId('v2-tab-panel-s1')).toBeVisible();
  await hold(page);
  await page.getByRole('tab', { name: 'S2', exact: true }).click();
  await expect(page.getByTestId('v2-tab-panel-s2')).toBeVisible();
  await slowScroll(page);
  await capture(page, '06-s2-panel.png');

  await page.getByRole('tab', { name: 'Chapters', exact: true }).click();
  await expect(page.getByTestId('v2-tab-panel-chapters')).toBeVisible();
  await slowScroll(page);
  await page.getByRole('article').filter({ hasText: 'Chapter 1' }).getByText('View S3 beats and S4 scenes / dialogue').click();
  await expect(page.getByText('The Riverside Archive')).toBeVisible();
  await expect(page.getByText('Shot 1')).toBeVisible();
  await hold(page, 1_900);
  await capture(page, '07-s3-s5-chapter-detail.png');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => undefined },
    });
  });

  for (const label of ['Copy Box 1', 'Copy Box 2', 'Copy Box 3']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
    await hold(page, 1_500);
  }
  await capture(page, '08-three-box-copy-feedback.png');

  await page.getByRole('tab', { name: 'Info', exact: true }).click();
  await expect(page.getByTestId('v2-tab-panel-info')).toBeVisible();
  await hold(page, 1_700);
  await page.getByRole('button', { name: 'Copy S1', exact: true }).click();
  await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
  await hold(page, 1_500);
  await page.getByRole('button', { name: 'Copy S2', exact: true }).click();
  await expect(page.getByTestId('v2-copy-feedback')).toHaveText('Copied');
  await hold(page, 1_700);
  await capture(page, '09-info-and-copy-controls.png');

  // The harness supplies one fixed project; switching projects is not represented in this mock.
  expect(new URL(page.url()).searchParams.get('state')).toBe('s3-complete');
});
