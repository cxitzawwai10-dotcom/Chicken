import { mkdir, stat } from 'node:fs/promises';
import { test, expect, type Route } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4173';
const screenshotDir = 'test-results/v1-ui-video';
const screens = ['01', '1.5', '1.6', '02', '03', '04', '05', 'Library', 'Settings', 'API Manager'] as const;

test.use({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  trace: 'retain-on-failure',
  video: process.env.UI_SMOKE_RECORD_VIDEO === 'true' ? 'on' : 'retain-on-failure',
});

test.afterEach(async ({ page }) => {
  if (process.env.UI_SMOKE_RECORD_VIDEO !== 'true') return;
  const video = page.video();
  if (!video) throw new Error('Playwright video recording was not created.');
  await page.close();
  const videoPath = await video.path();
  expect((await stat(videoPath)).size, 'recorded V1 UI video must be non-empty').toBeGreaterThan(0);
});

test('V1 UI tour — one continuous 360x800 recording, mock data only', async ({ page }) => {
  await mkdir(screenshotDir, { recursive: true });
  const externalRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/*', async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseUrl) {
      externalRequests.push(url.origin);
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto(`${baseUrl}/tests/ui-smoke/v1-video-harness.html`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('v1-video-active-screen')).toHaveAttribute('data-screen', '01');

  for (const screen of screens) {
    if (screen !== '01') {
      await page.getByRole('button', { name: screen, exact: true }).click();
      await expect(page.getByTestId('v1-video-active-screen')).toHaveAttribute('data-screen', screen);
    }
    if (screen === '03') await expect(page.getByTestId('full-novel-review-view')).toBeVisible();
    if (screen === '05') {
      await expect(page.getByTestId('flow-export-workspace')).toBeVisible();
      await page.getByTestId('view-final-output-btn').click();
      await expect(page.getByTestId('final-output-full-viewer')).toBeVisible();
      const shotToggle = page.locator('[data-testid^="toggle-shot-"]').first();
      await expect(shotToggle).toBeVisible();
      await shotToggle.click();
      await expect(page.locator('[data-testid^="shot-box-"]')).toHaveCount(3);
    }
    if (screen === 'Library') await expect(page.getByTestId('project-library-page')).toBeVisible();
    if (screen === 'Settings') await expect(page.getByTestId('settings-control-center')).toBeVisible();
    if (screen === 'API Manager') await expect(page.getByTestId('api-manager-page')).toBeVisible();

    await page.waitForTimeout(1500);
    const png = await page.screenshot({ path: `${screenshotDir}/${screen.replace(/[^a-z0-9]/gi, '-')}.png` });
    expect(png.readUInt32BE(16)).toBe(360);
    expect(png.readUInt32BE(20)).toBe(800);
  }

  expect(externalRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
