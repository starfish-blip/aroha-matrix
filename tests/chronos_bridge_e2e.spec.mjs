import { test, expect } from '@playwright/test';

const BASE_URL = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';

test('Chronos bridge mounts in chladni_live and syncs CHRONOS_TICK to relational_explorer', async ({ context }) => {
  const chladni = await context.newPage();
  const explorer = await context.newPage();

  await explorer.goto(`${BASE_URL}/relational_explorer.html`, { waitUntil: 'domcontentloaded' });
  await chladni.goto(`${BASE_URL}/chladni_live.html`, { waitUntil: 'domcontentloaded' });

  await chladni.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_CHRONOS__.lastTick));

  // Verify default passthrough leaves 48-byte UBO unaltered until toggled
  const initialUboFlag = await chladni.evaluate(() => window.__AROHA_CHRONOS__.uboConfig.enabled);
  expect(initialUboFlag).toBe(false);

  // Drive relativistic parameters and enable 48-byte UBO coupling
  await chladni.evaluate(() => {
    const c = window.__AROHA_CHRONOS__;
    c.kernel.vOverC = 0.6;
    c.kernel.rOverRs = 2.0;
    c.uboConfig.enabled = true;
  });

  await explorer.waitForFunction(
    () => Boolean(window.__AROHA_CHRONOS_REMOTE__ && window.__AROHA_CHRONOS_REMOTE__.acousticBeatHz > 0),
    { timeout: 5000 }
  );

  const remote = await explorer.evaluate(() => window.__AROHA_CHRONOS_REMOTE__);
  expect(remote.type).toBe('CHRONOS_TICK');
  expect(remote.srFactor).toBeCloseTo(0.8, 3);
  expect(remote.interferenceVisibility).toBeGreaterThanOrEqual(0.0);
  expect(remote.interferenceVisibility).toBeLessThanOrEqual(1.0);
});