import { test, expect } from '@playwright/test';

const LIVE_ORIGIN = process.env.STARMAPS_LIVE_URL || 'https://starmaps13.com';

test.describe('starmaps13.com Post-Push Live Smoke Verification', () => {
  test.skip(!process.env.STARMAPS_LIVE_URL, 'Skipped during local regression; set STARMAPS_LIVE_URL or run Verify-StarMaps13Live.ps1');

  test('/ serves HTTP 200 with zero uncaught page errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const resp = await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp.status()).toBe(200);
    expect(errors).toEqual([]);
  });

  test('/checkin.html serves HTTP 200 with zero uncaught page errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const resp = await page.goto(`${LIVE_ORIGIN}/checkin.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp.status()).toBe(200);
    expect(errors).toEqual([]);
  });

  test('/piano-cascade.html serves HTTP 200 and exposes publishMidiToAroha', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const resp = await page.goto(`${LIVE_ORIGIN}/piano-cascade.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp.status()).toBe(200);
    await page.waitForFunction(() => typeof window.publishMidiToAroha === 'function', { timeout: 10000 });
    expect(errors).toEqual([]);
  });

  test('/chladni_live.html?chronos=1 serves HTTP 200 and mounts Chronos HUD + Piano bridge', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const resp = await page.goto(`${LIVE_ORIGIN}/chladni_live.html?chronos=1`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp.status()).toBe(200);
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_PIANO_BRIDGE__), { timeout: 10000 });
    await expect(page.locator('#aroha-chronos-hud')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('/relational_explorer.html serves HTTP 200 and mounts Chronos timeline gracefully', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const resp = await page.goto(`${LIVE_ORIGIN}/relational_explorer.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    expect(resp.status()).toBe(200);
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS_TIMELINE__), { timeout: 10000 });
    await expect(page.locator('#aroha-chronos-rx-panel')).toBeVisible();
    expect(errors).toEqual([]);
  });
});