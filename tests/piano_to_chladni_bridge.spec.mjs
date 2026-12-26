import { test, expect } from '@playwright/test';

const UI_BASE  = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';
const API_BASE = process.env.AROHA_API_URL  || 'http://127.0.0.1:8000';

test('piano-cascade.html publishes MIDI note over BroadcastChannel(aroha-telemetry) to chladni_live.html on :8080 and FastAPI :8000', async ({ context, request }) => {
  // Confirm FastAPI /api/midi-note is live
  const apiRes = await request.post(`${API_BASE}/api/midi-note`, {
    data: { midi: 60, velocity: 0.9, kind: 'on' }
  });
  expect(apiRes.status()).toBe(200);
  const apiBody = await apiRes.json();
  expect(apiBody.ok).toBe(true);
  expect(apiBody.freq).toBeCloseTo(261.6256, 3);

  const chladni = await context.newPage();
  const piano   = await context.newPage();

  await chladni.goto(`${UI_BASE}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
  await chladni.waitForFunction(() => Boolean(window.__AROHA_CHLADNI_BRIDGE__));

  await piano.goto(`${UI_BASE}/piano-cascade.html`, { waitUntil: 'domcontentloaded' });
  await piano.waitForFunction(() => typeof window.publishMidiToAroha === 'function');

  // Trigger middle C (MIDI 60) from piano-cascade.html
  await piano.evaluate(() => window.publishMidiToAroha(60, 0.85, 'on'));

  await chladni.waitForFunction(
    () => Boolean(window.__AROHA_LAST_MIDI__ && window.__AROHA_LAST_MIDI__.midi === 60),
    { timeout: 5000 }
  );

  const received = await chladni.evaluate(() => window.__AROHA_LAST_MIDI__);
  expect(received.kind).toBe('on');
  expect(received.velocity).toBeCloseTo(0.85, 2);
  expect(received.freq).toBeCloseTo(261.6256, 2);
});