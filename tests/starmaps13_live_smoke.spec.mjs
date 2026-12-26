import { test, expect } from '@playwright/test';

const LIVE_ORIGIN = process.env.STARMAPS_LIVE_URL || 'https://starmaps13.com';

test.describe('starmaps13.com Post-Push Live Smoke Verification', () => {
  test.skip(!process.env.STARMAPS_LIVE_URL, 'Skipped during local regression; set STARMAPS_LIVE_URL or run Verify-StarMaps13Live.ps1');
  test('root route serves HTTP 200 with zero uncaught page errors', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const resp = await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp).not.toBeNull();
    expect(resp.status()).toBe(200);
    expect(pageErrors).toEqual([]);
  });

  test('/chladni_live.html?chronos=1 serves HTTP 200, mounts Chronos HUD, and has zero uncaught page errors', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const resp = await page.goto(`${LIVE_ORIGIN}/chladni_live.html?chronos=1`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp).not.toBeNull();
    expect(resp.status(), 'Expected HTTP 200 on /chladni_live.html (check vercel.json if 404)').toBe(200);

    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__), { timeout: 10000 });
    await expect(page.locator('#aroha-chronos-hud')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('/relational_explorer.html serves HTTP 200 and mounts Chronos timeline gracefully without local :8000', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const resp = await page.goto(`${LIVE_ORIGIN}/relational_explorer.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp).not.toBeNull();
    expect(resp.status(), 'Expected HTTP 200 on /relational_explorer.html (check vercel.json if 404)').toBe(200);

    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS_TIMELINE__), { timeout: 10000 });
    await expect(page.locator('#aroha-chronos-rx-panel')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});