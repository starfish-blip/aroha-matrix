import { test, expect } from '@playwright/test';

const BASE_URL = process.env.AROHA_BASE_URL || 'http://127.0.0.1:3013';
const CHLADNI_URL = `${BASE_URL}/chladni_live.html`;
const EXPLORER_URL = `${BASE_URL}/relational_explorer.html`;

test.describe('AROHA Relational Explorer <-> Chladni Live BroadcastChannel Bridge', () => {
  test('syncs quarantined node selection, carrierHz, HUD telemetry, and UBO slot 11 friction K', async ({ context }) => {
    const chladniPage = await context.newPage();
    const explorerPage = await context.newPage();

    // 1. Open chladni_live.html first so the BroadcastChannel receiver is listening
    const chladniResp = await chladniPage.goto(CHLADNI_URL, { waitUntil: 'domcontentloaded' });
    expect(chladniResp && chladniResp.ok(), `Expected ${CHLADNI_URL} to return HTTP 200`).toBeTruthy();

    await expect(chladniPage.locator('#aroha-rel-bridge-hud')).toBeVisible();
    await expect(chladniPage.locator('#arbText')).toContainText('REL BRIDGE:');

    // 2. Open relational_explorer.html on the exact same origin
    const explorerResp = await explorerPage.goto(EXPLORER_URL, { waitUntil: 'domcontentloaded' });
    expect(explorerResp && explorerResp.ok(), `Expected ${EXPLORER_URL} to return HTTP 200`).toBeTruthy();

    // Reset to deterministic seed dataset so octave-fader-bank (K=0.85 quarantined) is present
    await explorerPage.click('#resetBtn');

    // 3. Select the quarantined node: "12-Octave Fader Bank (108 Hz - 442 kHz)" (edge e7: K=0.85, contradicts)
    const quarantinedNodeBtn = explorerPage.locator('.node-item[data-id="octave-fader-bank"]');
    await expect(quarantinedNodeBtn).toBeVisible();
    await quarantinedNodeBtn.click();

    // 4. Move carrier frequency from 216 Hz to 432 Hz
    await explorerPage.selectOption('#carrierSelect', '432');

    // 5. Verify live HUD telemetry and bridge state in chladni_live.html
    await expect(chladniPage.locator('#arbDot')).toHaveClass(/live/);
    const arbText = chladniPage.locator('#arbText');
    await expect(arbText).toContainText('12-Octave Fader Bank');
    await expect(arbText).toContainText('f0=432.0Hz');
    await expect(arbText).toContainText('K=0.85');
    await expect(arbText).toContainText('[QUARANTINE]');

    const bridgeSnapshot = await chladniPage.evaluate(() => window.__arohaRelationalBridge);
    expect(bridgeSnapshot).toBeTruthy();
    expect(bridgeSnapshot.active).toBe(true);
    expect(bridgeSnapshot.nodeId).toBe('octave-fader-bank');
    expect(bridgeSnapshot.carrierHz).toBe(432);
    expect(bridgeSnapshot.frictionK).toBeCloseTo(0.85, 2);
    expect(bridgeSnapshot.quarantined).toBe(true);

    // 6. Verify 48-byte std140 UBO slot 11 (u_row2.w) reflects friction K >= 0.85 across animation ticks
    await expect
      .poll(
        async () => {
          return await chladniPage.evaluate(() => {
            const b = window.__arohaRelationalBridge;
            if (b && Array.isArray(b.lastUboRow2) && b.lastUboRow2[3] > 0) {
              return b.lastUboRow2[3];
            }
            if (window.__arohaUboData && window.__arohaUboData.length >= 12) {
              return window.__arohaUboData[11];
            }
            return 0;
          });
        },
        {
          message: 'Expected WebGL2 UBO slot 11 (u_row2.w) to receive friction K >= 0.85',
          timeout: 5000
        }
      )
      .toBeGreaterThanOrEqual(0.85);

    await chladniPage.close();
    await explorerPage.close();
  });

  test('clears [QUARANTINE] flag and lowers UBO slot 11 friction K when link is elevated', async ({ context }) => {
    const chladniPage = await context.newPage();
    const explorerPage = await context.newPage();

    await chladniPage.goto(CHLADNI_URL, { waitUntil: 'domcontentloaded' });
    await explorerPage.goto(EXPLORER_URL, { waitUntil: 'domcontentloaded' });
    await explorerPage.click('#resetBtn');

    // Focus quarantined node and confirm [QUARANTINE] arrives on chladni_live.html
    await explorerPage.click('.node-item[data-id="octave-fader-bank"]');
    await expect(chladniPage.locator('#arbText')).toContainText('[QUARANTINE]');

    // Elevate the quarantined edge (lowers K from 0.85 to 0.35 and clears quarantine)
    await explorerPage.locator('.elevate-edge-btn[data-edge-id="e7"]').first().click();

    await expect(chladniPage.locator('#arbText')).toContainText('K=0.35');
    await expect(chladniPage.locator('#arbText')).not.toContainText('[QUARANTINE]');

    const updatedBridge = await chladniPage.evaluate(() => window.__arohaRelationalBridge);
    expect(updatedBridge.quarantined).toBe(false);
    expect(updatedBridge.frictionK).toBeCloseTo(0.35, 2);

    await chladniPage.close();
    await explorerPage.close();
  });
});