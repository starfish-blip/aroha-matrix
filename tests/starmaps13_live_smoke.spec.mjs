import { test, expect } from '@playwright/test';

const LIVE_ORIGIN = (process.env.STARMAPS_LIVE_URL || 'https://starmaps13.com').replace(/\/$/, '');

function attachDiagnostics(page) {
  const diag = { pageErrors: [], consoleErrors: [], failedReqs: [], badAssets: [] };
  page.on('pageerror', (e) => diag.pageErrors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') diag.consoleErrors.push(msg.text());
  });
  page.on('requestfailed', (req) => {
    if (!req.url().includes(':8000') && !req.url().includes(':8765')) {
      diag.failedReqs.push(`${req.url()} -> ${req.failure()?.errorText || 'failed'}`);
    }
  });
  page.on('response', (res) => {
    const url = res.url();
    if (url.startsWith(LIVE_ORIGIN) && url.endsWith('.js')) {
      const ct = res.headers()['content-type'] || '';
      if (res.status() !== 200 || !/javascript|ecmascript/i.test(ct)) {
        diag.badAssets.push(`${res.status()} ${ct} ${url}`);
      }
    }
  });
  return diag;
}

function assertNotVercelLogin(page, resp) {
  const finalUrl = page.url();
  if (finalUrl.includes('vercel.com/login') || resp.status() === 401) {
    throw new Error(
      `Blocked by Vercel Deployment Protection (redirected to ${finalUrl}, status=${resp.status()}). ` +
      `Test against the public production alias (or disable Vercel Authentication for Production in Vercel Dashboard -> Settings -> Deployment Protection).`
    );
  }
  expect(resp.status()).toBe(200);
}

test.describe('starmaps13.com Post-Push Live Smoke Verification', () => {
  test.skip(!process.env.STARMAPS_LIVE_URL, 'Skipped during local regression; set STARMAPS_LIVE_URL or run Verify-StarMaps13Live.ps1');

  test('/ serves HTTP 200 with zero uncaught page errors', async ({ page }) => {
    const d = attachDiagnostics(page);
    const resp = await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assertNotVercelLogin(page, resp);
    expect(d.pageErrors).toEqual([]);
  });

  test('/checkin.html serves HTTP 200 with zero uncaught page errors', async ({ page }) => {
    const d = attachDiagnostics(page);
    const resp = await page.goto(`${LIVE_ORIGIN}/checkin.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assertNotVercelLogin(page, resp);
    expect(d.pageErrors).toEqual([]);
  });

  test('/piano-cascade.html serves HTTP 200 and exposes publishMidiToAroha', async ({ page }) => {
    const d = attachDiagnostics(page);
    const resp = await page.goto(`${LIVE_ORIGIN}/piano-cascade.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assertNotVercelLogin(page, resp);
    await page.waitForFunction(() => typeof window.publishMidiToAroha === 'function', { timeout: 8000 });
    expect(d.badAssets).toEqual([]);
    expect(d.pageErrors).toEqual([]);
  });

  test('/chladni_live.html?chronos=1 serves HTTP 200 and mounts Chronos HUD + Piano bridge', async ({ page }) => {
    const d = attachDiagnostics(page);
    const resp = await page.goto(`${LIVE_ORIGIN}/chladni_live.html?chronos=1`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assertNotVercelLogin(page, resp);
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_PIANO_BRIDGE__), { timeout: 8000 });
    await expect(page.locator('#aroha-chronos-hud')).toBeVisible({ timeout: 5000 });
    expect(d.badAssets).toEqual([]);
    expect(d.pageErrors).toEqual([]);
  });

  test('/relational_explorer.html serves HTTP 200 and mounts Chronos timeline gracefully', async ({ page }) => {
    const d = attachDiagnostics(page);
    const resp = await page.goto(`${LIVE_ORIGIN}/relational_explorer.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assertNotVercelLogin(page, resp);
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS_TIMELINE__), { timeout: 8000 });
    await expect(page.locator('#aroha-chronos-rx-panel')).toBeVisible({ timeout: 5000 });
    expect(d.badAssets).toEqual([]);
    expect(d.pageErrors).toEqual([]);
  });
});