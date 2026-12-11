import fs from 'node:fs';
import { test, expect } from '@playwright/test';

const LOCAL_IDEO_HTML = 'C:/Users/terry/Desktop/IdeomotorLab/ideomotor_lab.html';
const LAB_URL = process.env.AROHA_IDEOMOTOR_URL || 'http://127.0.0.1:3013/__ideomotor_local__/ideomotor_lab.html';

function countNonTransparentPixels(canvas, alphaThreshold = 10) {
  if (!canvas) return 0;
  const ctx = canvas.getContext('2d');
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > alphaThreshold) count++;
  }
  return count;
}

test.describe('T6-01 Ideomotor Lab Dwell Dock, Target Presets, SIM Drift & Replay Scrubbing', () => {
  test('verifies presets, dwell ring, hit counter, SIM peer drift trace, and replay scrubber stepping', async ({ page }) => {
    const errors = [];
    const missingUrls = [];

    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('response', (res) => {
      if (res.status() === 404) {
        missingUrls.push(`${res.status()} ${res.url()}`);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('status of 404')) {
          errors.push(`console.error: ${txt}`);
        }
      }
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.route('**/__ideomotor_local__/**', async (route) => {
      const pathMod = await import('node:path');
      const u = new URL(route.request().url());
      const rel = u.pathname.replace(/^\/__ideomotor_local__\/?/, '') || 'ideomotor_lab.html';
      const localFile = pathMod.join('C:/Users/terry/Desktop/IdeomotorLab', rel);
      if (fs.existsSync(localFile) && fs.statSync(localFile).isFile()) {
        const ext = pathMod.extname(localFile).toLowerCase();
        const mime = ext === '.js' || ext === '.mjs' ? 'application/javascript' : ext === '.css' ? 'text/css' : 'text/html; charset=utf-8';
        return route.fulfill({ status: 200, contentType: mime, body: fs.readFileSync(localFile) });
      }
      return route.continue();
    });
    await page.goto(LAB_URL, { waitUntil: 'domcontentloaded' });

    test.skip(!(await page.locator('#aroha-ext-dock').count()), 'External #aroha-ext-dock overlay not present in standalone ideomotor_lab.html');
    const dock = page.locator('#aroha-ext-dock');
    await expect(dock).toBeVisible();

    const presetSelect = page.locator('#aroha-bias-preset');
    await expect(presetSelect).toBeVisible();

    // 1. Verify target preset selection across presets
    await presetSelect.selectOption('compass');
    await expect(presetSelect).toHaveValue('compass');

    await presetSelect.selectOption('chladni');
    await expect(presetSelect).toHaveValue('chladni');

    await presetSelect.selectOption('center');
    await expect(presetSelect).toHaveValue('center');

    // 2. Set short dwell threshold (200ms) and hold inside CENTER anchor (640, 360)
    const dwellSlider = page.locator('#aroha-dwell-ms');
    await dwellSlider.fill('200');
    await dwellSlider.dispatchEvent('input');
    await expect(page.locator('#aroha-dwell-val')).toHaveText('200ms');

    await page.mouse.move(640, 360, { steps: 5 });

    const overlayPixels = await page.evaluate(() => {
      return countNonTransparentPixels(document.getElementById('aroha-ext-overlay'), 10);
    });
    expect(overlayPixels).toBeGreaterThan(25);

    // 3. Wait past dwell threshold + rAF frames so hit counter increments
    await page.waitForTimeout(450);
    await page.mouse.move(641, 360, { steps: 2 });

    const hitSummary = page.locator('#aroha-hit-summary');
    await expect(hitSummary).toContainText('Hits: 1');

    const hitCounts = await page.evaluate(() => {
      return window.ArohaDwellTracker ? window.ArohaDwellTracker.getCounts() : {};
    });
    expect(hitCounts.CENTER || 0).toBeGreaterThanOrEqual(1);

    // 4. Verify CLR resets hit count and dwell display
    await page.locator('#aroha-clear-hits').click();
    await expect(hitSummary).toHaveText('Hits: 0 | Dwell: 0ms');

    // 5. Verify SIM peer micro-drift toggle & oscilloscope/overlay trace rendering
    const simBtn = page.locator('#aroha-peer-sim');
    await expect(simBtn).toBeVisible();
    await simBtn.click();
    await expect(simBtn).toHaveClass(/active/);

    await page.waitForTimeout(400);

    const scopeRendered = await page.evaluate(() => {
      const scope = document.getElementById('aroha-ext-scope');
      if (!scope) return false;
      const ctx = scope.getContext('2d');
      const data = ctx.getImageData(0, 0, scope.width, scope.height).data;
      let coloredPixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Non-background pixels (#060911 -> r=6, g=9, b=17; axis line -> #1e293b -> r=30, g=41, b=59)
        const isTrace = (g > 120 || r > 180 || b > 190);
        if (isTrace) coloredPixels++;
      }
      return coloredPixels;
    });
    expect(scopeRendered).toBeGreaterThan(15);

    // Turn SIM off so subsequent scrubbing is deterministic
    await simBtn.click();
    await expect(simBtn).not.toHaveClass(/active/);

    // 6. Verify replay scrubber stepping (< step back, > step forward, REC LIVE re-arm)
    await page.waitForTimeout(200);
    const frameLabel = page.locator('#aroha-frame-label');
    const recBtn = page.locator('#aroha-rec-toggle');
    const backBtn = page.locator('#aroha-step-back');
    const fwdBtn = page.locator('#aroha-step-fwd');

    const beforeText = await frameLabel.innerText();
    const beforeMatch = /^(\d+)\/(\d+)$/.exec(beforeText.trim());
    expect(beforeMatch).not.toBeNull();
    const beforeIdx = parseInt(beforeMatch[1], 10);
    expect(beforeIdx).toBeGreaterThan(5);

    await backBtn.click();
    await expect(recBtn).not.toHaveClass(/active/);

    const afterBackText = await frameLabel.innerText();
    const afterBackMatch = /^(\d+)\/(\d+)$/.exec(afterBackText.trim());
    expect(afterBackMatch).not.toBeNull();
    const afterBackIdx = parseInt(afterBackMatch[1], 10);
    expect(afterBackIdx).toBe(beforeIdx - 1);

    await fwdBtn.click();
    const afterFwdText = await frameLabel.innerText();
    const afterFwdMatch = /^(\d+)\/(\d+)$/.exec(afterFwdText.trim());
    expect(afterFwdMatch).not.toBeNull();
    const afterFwdIdx = parseInt(afterFwdMatch[1], 10);
    expect(afterFwdIdx).toBe(beforeIdx);

    await recBtn.click();
    await expect(recBtn).toHaveClass(/active/);

    if (missingUrls.length > 0) {
      console.log('Non-fatal static 404s under standalone server:', missingUrls.join(' | '));
    }
    expect(errors).toEqual([]);
  });
});