import { test, expect } from '@playwright/test';

const URL = process.env.AROHA_CHLADNI_URL || 'http://127.0.0.1:3013/chladni_live.html';

test('MIDI note-on, CC 74, and CC 116 mutate and reset MIDI UBO slots 8, 9, and 10', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);

  const diag = await page.evaluate(() => {
    const ubo = window.__arohaUboData;
    if (!(ubo instanceof Float32Array) || ubo.length < 12) {
      return { ok: false, reason: 'window.__arohaUboData missing or length < 12' };
    }
    const sendMidi = (bytes) => {
      if (typeof window.__arohaSimulateMidi === 'function') window.__arohaSimulateMidi(bytes);
      if (window.__arohaOxygenCarrierMod && typeof window.__arohaOxygenCarrierMod.handleMidiBytes === 'function') {
        window.__arohaOxygenCarrierMod.handleMidiBytes(bytes);
      }
      if (window.__arohaMidiUboBridge && typeof window.__arohaMidiUboBridge.syncMidiToUbo === 'function') {
        window.__arohaMidiUboBridge.syncMidiToUbo();
      }
    };
    const beforeAll = Array.from(ubo);
    sendMidi([0x90, 69, 100]);
    sendMidi([0xb0, 74, 127]);
    const afterModAll = Array.from(ubo);
    sendMidi([0xb0, 116, 127]);
    const afterPanicAll = Array.from(ubo);
    return { ok: true, beforeAll, afterModAll, afterPanicAll };
  });

  expect(diag.ok).toBe(true);
  expect(diag.afterModAll[8]).toBeGreaterThan(0);
  expect(diag.afterModAll[9]).toBeCloseTo(1.0, 3);
  expect(diag.afterModAll[10]).toBeCloseTo(69 / 127, 3);
  expect(diag.afterPanicAll[9]).toBeCloseTo(0.0, 3);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
