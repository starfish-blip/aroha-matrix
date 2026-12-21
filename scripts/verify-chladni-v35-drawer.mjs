import assert from 'node:assert/strict';

let pwModule = null;
try {
  pwModule = await import('playwright');
} catch {
  try {
    pwModule = await import('@playwright/test');
  } catch {
    process.stdout.write('PLAYWRIGHT_SKIPPED: playwright package not installed in node_modules\n');
    process.exit(0);
  }
}

const chromium = pwModule.chromium || (pwModule.default && pwModule.default.chromium);
if (!chromium) {
  process.stderr.write('PLAYWRIGHT_ERROR: chromium launcher unavailable\n');
  process.exit(1);
}

const targetUrl = process.env.CHLADNI_URL || 'http://127.0.0.1:8080/chladni_live.html?v35hud=1';
const browser = await chromium.launch({ headless: true });
const pageErrors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  page.on('pageerror', (err) => {
    pageErrors.push(err && err.message ? err.message : String(err));
  });

  const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 15000 });
  assert.ok(response && response.ok(), `Failed to load ${targetUrl}: status=${response ? response.status() : 'none'}`);

  const pill = page.locator('#aroha-v35-pill');
  await pill.waitFor({ state: 'visible', timeout: 8000 });
  const pillText = await pill.textContent();
  assert.ok(pillText && pillText.includes('HARMONIC_EQUILIBRIUM'), `Unexpected pill label: ${pillText}`);

  // Toggle drawer via Alt+G keyboard shortcut
  await page.keyboard.press('Alt+g');
  const drawer = page.locator('#aroha-v35-drawer');
  await drawer.waitFor({ state: 'visible', timeout: 5000 });

  // Trigger Priority 7 Resonance Calibration button
  await page.getByRole('button', { name: 'Run Calibration' }).click();
  await page.waitForFunction(() => {
    const el = document.getElementById('v35-res-last');
    return el && el.textContent && el.textContent.includes('VERIFIED_RESONANCE');
  }, { timeout: 8000 });

  // Trigger Priority 8 CRITICAL Governance Gate button (expects ESCALATE_HUMAN_SIGNOFF)
  await page.getByRole('button', { name: 'Gate: CRITICAL' }).click();
  await page.waitForFunction(() => {
    const el = document.getElementById('v35-gov-last');
    return el && el.textContent && el.textContent.includes('ESCALATE_HUMAN_SIGNOFF');
  }, { timeout: 8000 });

  assert.strictEqual(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
  process.stdout.write('CHLADNI_V35_DRAWER_E2E: ALL ASSERTIONS PASSED (0 PAGE ERRORS)\n');
} finally {
  await browser.close();
}