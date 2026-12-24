import { test, expect } from '@playwright/test';

const UI_BASE  = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';
const API_BASE = process.env.AROHA_API_URL  || 'http://127.0.0.1:8000';

test.describe('FastAPI Puna Chronos JSONL & ExternalCheckpoint', () => {
  test('persists transitions from chladni_live and signs verifiable HMAC-SHA256 checkpoints', async ({ page, request }) => {
    const beforeRes = await request.get(`${API_BASE}/api/v1/puna/chronos/verify`);
    expect(beforeRes.status()).toBe(200);
    const before = await beforeRes.json();
    expect(before.ledgerValid).toBe(true);
    expect(before.checkpointsValid).toBe(true);

    // 1. Direct API persistence test for all four regimes
    const regimes = [
      { fromRegime: 'BASELINE_COORDINATE', toRegime: 'SPECIAL_RELATIVITY', activeRegimes: ['SPECIAL_RELATIVITY'] },
      { fromRegime: 'SPECIAL_RELATIVITY', toRegime: 'GENERAL_RELATIVITY', activeRegimes: ['GENERAL_RELATIVITY'] },
      { fromRegime: 'GENERAL_RELATIVITY', toRegime: 'CONFORMAL_TIME', activeRegimes: ['CONFORMAL_TIME'] },
      { fromRegime: 'CONFORMAL_TIME', toRegime: 'QUANTUM_INTERFEROMETRY', activeRegimes: ['QUANTUM_INTERFEROMETRY'] }
    ];

    let lastHash = before.headHash;
    for (const item of regimes) {
      const postRes = await request.post(`${API_BASE}/api/v1/puna/chronos/transition`, {
        data: {
          module: 'ArohaChronosKernel',
          fromRegime: item.fromRegime,
          toRegime: item.toRegime,
          activeRegimes: item.activeRegimes,
          guardStatus: 'APPROVED',
          physics: { srFactor: 0.8, grFactor: 0.7071, conformalGyr: 18.5, interferenceVisibility: 0.5 }
        }
      });
      expect(postRes.status()).toBe(200);
      const persisted = await postRes.json();
      expect(persisted.status).toBe('persisted');
      expect(persisted.serverPrevHash).toBe(lastHash);
      expect(persisted.serverEntryHash).toMatch(/^[a-f0-9]{64}$/);
      lastHash = persisted.serverEntryHash;
    }

    // 2. Live browser CORS POST from chladni_live.html (:3013 -> :8000)
    await page.goto(`${UI_BASE}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_CHRONOS_LEDGER__));

    const postPromise = page.waitForResponse(
      (resp) => resp.url().includes('/api/v1/puna/chronos/transition') && resp.request().method() === 'POST',
      { timeout: 5000 }
    );

    await page.evaluate(() => {
      const c = window.__AROHA_CHRONOS__;
      const ledger = window.__AROHA_CHRONOS_LEDGER__;
      ledger.reset();
      c.kernel.vOverC = 0.72;
      c.kernel.rOverRs = 100.0;
      c.kernel.redshiftZ = 0.0;
      c.kernel.alphaDrift = 0.0;
      c.lastTick = c.kernel.step(0.05);
      ledger.evaluateNow();
    });

    const browserPost = await postPromise;
    expect(browserPost.status()).toBe(200);
    const browserBody = await browserPost.json();
    expect(browserBody.serverPrevHash).toBe(lastHash);
    lastHash = browserBody.serverEntryHash;

    // 3. Sign an ExternalCheckpoint and verify full chain + HMAC signature
    const cpRes = await request.post(`${API_BASE}/api/v1/puna/chronos/checkpoint`, {
      data: { label: 'playwright-e2e-checkpoint', issuer: 'aroha-test-runner' }
    });
    expect(cpRes.status()).toBe(200);
    const cp = await cpRes.json();
    expect(['HMAC-SHA256', 'Ed25519']).toContain(cp.algorithm);
    expect(cp.headHash).toBe(lastHash);
    expect(cp.signature).toMatch(/^[a-f0-9]{64,128}$/);
    expect(cp.recordCount).toBe(before.recordCount + 5);

    const afterRes = await request.get(`${API_BASE}/api/v1/puna/chronos/verify`);
    expect(afterRes.status()).toBe(200);
    const after = await afterRes.json();
    expect(after.ledgerValid).toBe(true);
    expect(after.checkpointsValid).toBe(true);
    expect(after.recordCount).toBe(before.recordCount + 5);
    expect(after.headHash).toBe(lastHash);
  });
});