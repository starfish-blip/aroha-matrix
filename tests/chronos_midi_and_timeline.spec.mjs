import { test, expect } from '@playwright/test';

const UI_BASE  = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';
const API_BASE = process.env.AROHA_API_URL  || 'http://127.0.0.1:8000';

test.describe('Chronos Oxygen 61 MIDI CCs and Relational Explorer Timeline', () => {
  test('maps CCs 20-23 to Chronos physics, protects CC 116 panic mute, and renders live timeline + /verify', async ({ context }) => {
    const explorer = await context.newPage();
    const chladni  = await context.newPage();

    await explorer.goto(`${UI_BASE}/relational_explorer.html`, { waitUntil: 'domcontentloaded' });
    await explorer.waitForFunction(() => Boolean(window.__AROHA_CHRONOS_TIMELINE__));

    await chladni.goto(`${UI_BASE}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
    await chladni.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_CHRONOS_LEDGER__));

    // 1. Verify MIDI CC 20-23 mapping + CC 116 hard protection in chladni_live
    const midiCheck = await chladni.evaluate(() => {
      const c = window.__AROHA_CHRONOS__;
      const ledger = window.__AROHA_CHRONOS_LEDGER__;
      ledger.reset();

      const remapAttempt = c.setMidiCc('vOverC', 116);

      // Push all four Chronos faders via MIDI CC 20..23
      c.applyMidiCC(20, 90);  // v/c
      c.applyMidiCC(21, 100); // r/r_s (log down toward horizon)
      c.applyMidiCC(22, 64);  // redshift z
      c.applyMidiCC(23, 80);  // alpha drift

      c.lastTick = c.kernel.step(0.05);
      const entry = ledger.evaluateNow();

      // Enable audio flag then hit CC 116 panic mute
      c.audio.enabled = true;
      c.audio.muted = false;
      const muteRes = c.applyMidiCC(116, 127);

      return {
        remapOk: remapAttempt.ok,
        vOverC: c.kernel.vOverC,
        rOverRs: c.kernel.rOverRs,
        redshiftZ: c.kernel.redshiftZ,
        alphaDrift: c.kernel.alphaDrift,
        entry,
        muteAction: muteRes.action,
        audioMuted: c.audio.muted,
        audioEnabled: c.audio.enabled
      };
    });

    expect(midiCheck.remapOk).toBe(false);
    expect(midiCheck.vOverC).toBeGreaterThan(0.6);
    expect(midiCheck.rOverRs).toBeLessThan(5.0);
    expect(midiCheck.redshiftZ).toBeGreaterThan(7.0);
    expect(midiCheck.alphaDrift).toBeGreaterThan(1e-5);
    expect(midiCheck.entry.toRegime).toBe('QUANTUM_INTERFEROMETRY');
    expect(midiCheck.muteAction).toBe('panicMute');
    expect(midiCheck.audioMuted).toBe(true);
    expect(midiCheck.audioEnabled).toBe(false);

    // 2. Verify relational_explorer receives the transition via BroadcastChannel and verifies against :8000
    await explorer.waitForFunction(
      () => window.__AROHA_CHRONOS_TIMELINE__.entries.some((e) => e.toRegime === 'QUANTUM_INTERFEROMETRY'),
      { timeout: 5000 }
    );

    const verifyResult = await explorer.evaluate(async () => {
      return await window.__AROHA_CHRONOS_TIMELINE__.refreshVerify();
    });

    expect(verifyResult).not.toBeNull();
    expect(verifyResult.ledgerValid).toBe(true);
    expect(verifyResult.checkpointsValid).toBe(true);

    const cpBarText = await explorer.locator('#ac-rx-checkpoint-bar').textContent();
    expect(cpBarText).toContain('PUNA VERIFIED');

    const timelineText = await explorer.locator('#aroha-chronos-timeline-list').textContent();
    expect(timelineText).toContain('QUANTUM_INTERFEROMETRY');
  });
});