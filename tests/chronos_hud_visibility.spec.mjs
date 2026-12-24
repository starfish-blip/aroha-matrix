import { test, expect } from '@playwright/test';

const UI_BASE = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';

test('Chronos HUD is hidden by default to preserve golden snapshots and toggles via ?chronos=1 or Alt+Shift+C', async ({ page }) => {
  await page.goto(`${UI_BASE}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__));

  const hud = page.locator('#aroha-chronos-hud');
  await expect(hud).toBeHidden();

  // Keyboard toggle Alt+Shift+C shows then hides HUD
  await page.keyboard.press('Alt+Shift+C');
  await expect(hud).toBeVisible();
  await page.keyboard.press('Alt+Shift+C');
  await expect(hud).toBeHidden();

  // Query param ?chronos=1 opens HUD on load
  await page.goto(`${UI_BASE}/chladni_live.html?chronos=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__));
  await expect(page.locator('#aroha-chronos-hud')).toBeVisible();
});