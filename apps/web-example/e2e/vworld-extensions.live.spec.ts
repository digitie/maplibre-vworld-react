import { test, expect } from '@playwright/test';

/**
 * Live E2E against real https://api.vworld.kr endpoints.
 * Gated on `VWORLD_LIVE_E2E=1` + a real `VITE_VWORLD_API_KEY` env var so
 * default CI (dummy key) skips cleanly without false failures.
 */
const LIVE_ENABLED =
  process.env.VWORLD_LIVE_E2E === '1' &&
  Boolean(process.env.VITE_VWORLD_API_KEY) &&
  process.env.VITE_VWORLD_API_KEY !== 'e2e-dummy-key';

test.describe('VWorld Live API E2E', () => {
  test.skip(!LIVE_ENABLED, 'Set VWORLD_LIVE_E2E=1 and a real VITE_VWORLD_API_KEY to run live E2E');

  test('loads real Satellite + independent Hybrid toggle + Overseas Oslo tiles without key leaks', async ({ page }) => {
    const pageErrors: string[] = [];
    const satOk: number[] = [];
    const hybridOk: number[] = [];
    const overseasOk: number[] = [];
    const adminResponses: number[] = [];

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('/Satellite/themes/cities/2025/Oslo/') && res.status() === 200) {
        overseasOk.push(res.status());
      } else if (url.includes('/Satellite/') && res.status() === 200) {
        satOk.push(res.status());
      } else if (url.includes('/Hybrid/') && res.status() === 200) {
        hybridOk.push(res.status());
      } else if (url.includes('/ogc/features/collections/lt_c_adsigg/')) {
        adminResponses.push(res.status());
      }
    });

    await page.goto('/extensions-regression.html');
    await page.waitForFunction(() => Boolean(window.__extMap), { timeout: 25_000 });

    // 1. Real Satellite tiles load (200 OK).
    await expect.poll(() => satOk.length, { timeout: 20_000 }).toBeGreaterThan(0);

    // 2. Real AdminBoundaryLayer request reaches api.vworld.kr; wait until either
    // features load or a redacted error renders, then assert zero API key leaks.
    await expect.poll(() => adminResponses.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForFunction(
      () =>
        (window.__extLoadedCount ?? 0) > 0 ||
        Boolean(window.__extLastError && window.__extLastError.length > 0),
      { timeout: 10_000 },
    );
    const lastError = (await page.getByTestId('last-error').textContent()) ?? '';
    if (lastError) {
      expect(lastError).not.toContain(process.env.VITE_VWORLD_API_KEY!);
      if (lastError.includes('api.vworld.kr')) {
        expect(lastError).toContain('key=***');
      }
    }

    // 3. Toggle Hybrid ON -> real Hybrid PNG tiles load with 0 extra style.load events.
    const loadsBefore = await page.evaluate(() => window.__extStyleLoads ?? 0);
    await page.getByRole('button', { name: 'Toggle Hybrid' }).click();
    await expect.poll(() => hybridOk.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const loadsAfter = await page.evaluate(() => window.__extStyleLoads ?? 0);
    expect(loadsAfter).toBe(loadsBefore);

    // 4. Switch to Overseas Oslo theme -> real 200 OK Oslo satellite tiles load.
    await page.getByRole('button', { name: 'Toggle Overseas Oslo' }).click();
    await expect.poll(() => overseasOk.length, { timeout: 20_000 }).toBeGreaterThan(0);

    expect(pageErrors).toEqual([]);
  });
});
