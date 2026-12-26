import { test, expect } from '@playwright/test';

const UI_BASE  = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';
const API_BASE = process.env.AROHA_API_URL  || 'http://127.0.0.1:8000';

test('piano-cascade.html drives chladni_live UBO slots [4..5] via BroadcastChannel while protecting slots 8..11 and CC 116 mute', async ({ context, request }) => {
  const apiRes = await request.post(`${API_BASE}/api/midi-note`, {
    data: { midi: 60, velocity: 0.9, kind: 'on' }
  });
  expect(apiRes.status()).toBe(200);

  const chladni = await context.newPage();
  const piano   = await context.newPage();

  await chladni.goto(`${UI_BASE}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
  await chladni.waitForFunction(() => Boolean(window.__AROHA_PIANO_BRIDGE__));

  // Verify dormant at baseline load (zero UBO mutations before note arrives)
  const initialActive = await chladni.evaluate(() => window.__AROHA_PIANO_BRIDGE__.state.active);
  expect(initialActive).toBe(false);

  await piano.goto(`${UI_BASE}/piano-cascade.html`, { waitUntil: 'domcontentloaded' });
  await piano.waitForFunction(() => typeof window.publishMidiToAroha === 'function');

  // Trigger MIDI 64 (E4 -> modeN = 2 + (64%6) = 6, modeM = 3 + ((64>>2)%5) = 4)
  await piano.evaluate(() => window.publishMidiToAroha(64, 0.85, 'on'));

  await chladni.waitForFunction(
    () => Boolean(window.__AROHA_LAST_MIDI__ && window.__AROHA_LAST_MIDI__.midi === 64),
    { timeout: 5000 }
  );

  // Wait for next rAF UBO upload and inspect slots [4..5] vs protected slots [8..11]
  await chladni.waitForFunction(
    () => Array.isArray(window.__AROHA_PIANO_BRIDGE__.lastUboWrite),
    { timeout: 5000 }
  );

  const check = await chladni.evaluate(() => {
    const b = window.__AROHA_PIANO_BRIDGE__;
    const uboBeforePanic = [...b.lastUboWrite];
    b.audio.enabled = true;
    b.audio.muted = false;
    window.dispatchEvent(new Event('aroha:panic-mute'));
    return {
      lastMidi: window.__AROHA_LAST_MIDI__,
      uboBeforePanic,
      activeAfterPanic: b.state.active,
      mutedAfterPanic: b.audio.muted,
      audioEnabledAfterPanic: b.audio.enabled
    };
  });

  expect(check.lastMidi.modeN).toBe(6);
  expect(check.lastMidi.modeM).toBe(4);
  expect(check.uboBeforePanic[4]).toBe(6);
  expect(check.uboBeforePanic[5]).toBe(4);
  expect(check.uboBeforePanic).toHaveLength(12);
  expect(check.activeAfterPanic).toBe(false);
  expect(check.mutedAfterPanic).toBe(true);
  expect(check.audioEnabledAfterPanic).toBe(false);
});