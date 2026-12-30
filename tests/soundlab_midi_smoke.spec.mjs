import { test, expect } from '@playwright/test';

const TARGET_URL = process.env.SOUNDLAB_URL || 'http://127.0.0.1:8130/soundlab.html';

test('soundlab.html loads cleanly with unified MIDI engine, monitor, and 13 working pads', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(TARGET_URL, { waitUntil: 'networkidle' });

  // Verify sw.js serves 200 and does not reference missing chladni_emergent_stage.html
  const swRes = await page.request.get(new URL('/sw.js', TARGET_URL).toString());
  expect(swRes.status()).toBe(200);
  const swText = await swRes.text();
  expect(swText).not.toContain('chladni_emergent_stage.html');

  // Verify 13 pads and unified MIDI controls + monitor exist
  const pads = page.locator('#board .pad');
  await expect(pads).toHaveCount(13);
  await expect(page.locator('#midiBtn')).toBeVisible();
  await expect(page.locator('#midiStatus')).toBeVisible();
  await expect(page.locator('#midiCcMonitor')).toBeVisible();

  // Verify Pad 9 (A4 = 432 Hz) activates on press and clears on release
  const pad9 = pads.nth(8);
  await expect(pad9).toContainText('432.0 Hz');
  await pad9.dispatchEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, isPrimary: true });
  await expect(pad9).toHaveClass(/\bactive\b/);
  await pad9.dispatchEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, isPrimary: true });
  await expect(pad9).not.toHaveClass(/\bactive\b/);

  // Verify zero console/page/HTTP errors
  expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  expect(failedRequests, `Failed HTTP requests: ${failedRequests.join(' | ')}`).toEqual([]);
});
