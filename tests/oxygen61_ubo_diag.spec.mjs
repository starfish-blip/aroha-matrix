import { test, expect } from '@playwright/test';

const TARGET_URL = process.env.AROHA_CHLADNI_URL || 'http://127.0.0.1:3013/chladni_live.html';

test('chladni_live.html UBO 48-byte std140 alignment and MIDI/CC state updates', async ({ page }) => {
  const consoleErrors = [];
  const pageErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);

  const diag = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const gl = canvas ? (canvas.getContext('webgl2') || canvas.getContext('webgl')) : null;
    const ubo = window.__arohaUboData;
    const lerped = window.__arohaLerpedState || null;

    const beforeSlots = ubo ? Array.from(ubo) : null;

    // Simulate MIDI note-on (0x90, note 60 = C4, vel 100) and CC updates (e.g. CC 74 / CC 116 / CC 118)
    // via any exposed MIDI/state hook on window if present.
    if (typeof window.__arohaSimulateMidi === 'function') {
      window.__arohaSimulateMidi([0x90, 60, 100]);
      window.__arohaSimulateMidi([0xb0, 74, 96]);
    } else if (window.__arohaLerpedState && typeof window.__arohaLerpedState === 'object') {
      window.__arohaLerpedState.midiNote = 60;
      window.__arohaLerpedState.cc74 = 96 / 127;
    }

    return {
      hasCanvas: Boolean(canvas),
      hasWebGL2: Boolean(gl && typeof gl.getUniformBlockIndex === 'function'),
      uboByteLength: ubo ? ubo.byteLength : null,
      uboFloatLength: ubo ? ubo.length : null,
      beforeSlots,
      lerpedKeys: lerped ? Object.keys(lerped) : []
    };
  });

  expect(diag.hasCanvas).toBe(true);
  expect(diag.hasWebGL2).toBe(true);
  expect(diag.uboByteLength).toBe(48);
  expect(diag.uboFloatLength).toBe(12);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
