import { test, expect } from '@playwright/test';

const SOUNDLAB_URL = process.env.SOUNDLAB_URL || 'http://127.0.0.1:8130/soundlab.html';
const CHLADNI_URL = process.env.CHLADNI_URL || 'http://127.0.0.1:8130/public/chladni_live.html';

async function installMockOxygen61(page) {
  await page.addInitScript(() => {
    const listeners = new Set();
    let onMsgHandler = null;
    const mockInput = {
      id: 'mock-oxygen-61',
      name: 'Oxygen 61 (Mock)',
      manufacturer: 'M-Audio',
      state: 'connected',
      connection: 'open',
      get onmidimessage() { return onMsgHandler; },
      set onmidimessage(fn) { onMsgHandler = typeof fn === 'function' ? fn : null; },
      addEventListener(type, fn) { if (type === 'midimessage' && typeof fn === 'function') listeners.add(fn); },
      removeEventListener(type, fn) { if (type === 'midimessage') listeners.delete(fn); }
    };
    const access = {
      inputs: new Map([[mockInput.id, mockInput]]),
      outputs: new Map(),
      onstatechange: null,
      addEventListener() {},
      removeEventListener() {}
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });
    window.__emitMockMidi = (bytes) => {
      const ev = { data: new Uint8Array(bytes), target: mockInput, currentTarget: mockInput };
      if (onMsgHandler) onMsgHandler(ev);
      listeners.forEach((fn) => fn(ev));
    };
  });
}

test('soundlab.html: 13 pads, sw.js clean, mock Oxygen 61 Note/Panic, and arohaSetCcMap persistence', async ({ page }) => {
  await installMockOxygen61(page);
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon.ico')) failedRequests.push(`${res.status()} ${res.url()}`);
  });

  await page.goto(SOUNDLAB_URL, { waitUntil: 'networkidle' });
  const swRes = await page.request.get(new URL('/sw.js', SOUNDLAB_URL).toString());
  expect(swRes.status()).toBe(200);
  expect(await swRes.text()).not.toContain('chladni_emergent_stage.html');

  const pads = page.locator('#board .pad');
  await expect(pads).toHaveCount(13);
  await expect(page.locator('#midiCcMonitor')).toBeVisible();
  const pad9 = pads.nth(8);
  await expect(pad9).toContainText('432.0 Hz');

  await page.evaluate(() => window.arohaSetCcMap({ snapshot: 105 }));
  await page.reload({ waitUntil: 'networkidle' });
  expect((await page.evaluate(() => window.arohaGetCcMap())).snapshot).toBe(105);

  await page.evaluate(() => window.__emitMockMidi([0x90, 69, 100]));
  await expect(pad9).toHaveClass(/\bactive\b/);
  await page.evaluate(() => window.__emitMockMidi([0xB0, 118, 127]));
  await expect(pad9).not.toHaveClass(/\bactive\b/);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});

test('chladni_live.html: arohaSetCcMap persistence, CC 115 carrier-slider octave shift, and std140 UBO intact', async ({ page }) => {
  await installMockOxygen61(page);
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(CHLADNI_URL, { waitUntil: 'networkidle' });
  expect(await page.evaluate(() => (window.__arohaUboData instanceof Float32Array ? window.__arohaUboData.length : -1))).toBe(12);

  await page.evaluate(() => window.arohaSetCcMap({ snapshot: 105 }));
  await page.reload({ waitUntil: 'networkidle' });
  expect((await page.evaluate(() => window.arohaGetCcMap())).snapshot).toBe(105);

  const octaveDetail = await page.evaluate(() => {
    let captured = null;
    window.addEventListener('aroha:midi-octave', (e) => { captured = e.detail; }, { once: true });
    window.__emitMockMidi([0xB0, 115, 127]);
    return {
      captured,
      prefsRaw: localStorage.getItem('aroha_chladni_synth_prefs_v1'),
      uboLenAfter: window.__arohaUboData instanceof Float32Array ? window.__arohaUboData.length : -1
    };
  });
  expect(octaveDetail.captured).not.toBeNull();
  expect(octaveDetail.captured.delta).toBe(1);
  expect(octaveDetail.captured.inputId).toBe('carrier-slider');
  expect(octaveDetail.uboLenAfter).toBe(12);
  expect(pageErrors).toEqual([]);
});
