import { test, expect } from '@playwright/test';

const BASE_URL = process.env.AROHA_BASE_URL || 'http://127.0.0.1:8080';

test.describe('PunaAccountabilityLedger Chronos regime logging', () => {
  test('logs SR, GR, Conformal Time, and Quantum Interferometry with unbroken hash chain', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto(`${BASE_URL}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_CHRONOS_LEDGER__));

    const results = await page.evaluate(() => {
      const c = window.__AROHA_CHRONOS__;
      const ledger = window.__AROHA_CHRONOS_LEDGER__;
      ledger.reset();

      const applyAndEval = (params) => {
        c.kernel.vOverC = params.vOverC;
        c.kernel.rOverRs = params.rOverRs;
        c.kernel.redshiftZ = params.redshiftZ;
        c.kernel.alphaDrift = params.alphaDrift;
        c.uboConfig.enabled = Boolean(params.uboEnabled);
        c.lastTick = c.kernel.step(0.05);
        return ledger.evaluateNow();
      };

      const e1 = applyAndEval({ vOverC: 0.65, rOverRs: 100.0, redshiftZ: 0.0, alphaDrift: 0.0, uboEnabled: false });
      const e2 = applyAndEval({ vOverC: 0.00, rOverRs: 2.0,   redshiftZ: 0.0, alphaDrift: 0.0, uboEnabled: false });
      const e3 = applyAndEval({ vOverC: 0.00, rOverRs: 100.0, redshiftZ: 6.0, alphaDrift: 0.0, uboEnabled: false });
      const e4 = applyAndEval({ vOverC: 0.25, rOverRs: 100.0, redshiftZ: 0.0, alphaDrift: 1e-5, uboEnabled: true });

      return {
        entries: [e1, e2, e3, e4],
        verification: ledger.verifyChain(),
        storedRaw: localStorage.getItem('aroha_puna_chronos_ledger_v1')
      };
    });

    expect(errors).toEqual([]);
    const [sr, gr, conf, qm] = results.entries;

    expect(sr.fromRegime).toBe('BASELINE_COORDINATE');
    expect(sr.toRegime).toBe('SPECIAL_RELATIVITY');
    expect(sr.physics.srFactor).toBeCloseTo(Math.sqrt(1 - 0.65 * 0.65), 4);

    expect(gr.fromRegime).toBe('SPECIAL_RELATIVITY');
    expect(gr.toRegime).toBe('GENERAL_RELATIVITY');
    expect(gr.physics.grFactor).toBeCloseTo(Math.SQRT1_2, 4);

    expect(conf.fromRegime).toBe('GENERAL_RELATIVITY');
    expect(conf.toRegime).toBe('CONFORMAL_TIME');
    expect(conf.physics.conformalGyr).toBeGreaterThan(10.0);
    expect(conf.physics.conformalGyr).toBeLessThan(25.0);

    expect(qm.fromRegime).toBe('CONFORMAL_TIME');
    expect(qm.toRegime).toBe('QUANTUM_INTERFEROMETRY');
    expect(qm.activeRegimes).toContain('SPECIAL_RELATIVITY');
    expect(qm.activeRegimes).toContain('QUANTUM_INTERFEROMETRY');

    expect(results.verification.valid).toBe(true);
    expect(results.verification.count).toBe(4);
    expect(JSON.parse(results.storedRaw)).toHaveLength(4);
  });

  test('forwards to native PunaAccountabilityLedger and audits PunaStateTransitionGuard rejections', async ({ page }) => {
    await page.goto(`${BASE_URL}/chladni_live.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__AROHA_CHRONOS__ && window.__AROHA_CHRONOS_LEDGER__));

    const outcome = await page.evaluate(() => {
      const captured = [];
      window.PunaAccountabilityLedger = {
        recordTransition(entry) { captured.push(entry); }
      };
      window.PunaStateTransitionGuard = {
        validateTransition({ to }) {
          if (to === 'QUANTUM_INTERFEROMETRY') {
            return { allowed: false, reason: 'Calibration lock required before quantum regime' };
          }
          return { allowed: true };
        }
      };

      const c = window.__AROHA_CHRONOS__;
      const ledger = window.__AROHA_CHRONOS_LEDGER__;
      ledger.reset();

      c.kernel.vOverC = 0.5;
      c.kernel.rOverRs = 100.0;
      c.kernel.redshiftZ = 0.0;
      c.kernel.alphaDrift = 0.0;
      c.lastTick = c.kernel.step(0.05);
      const approved = ledger.evaluateNow();

      c.kernel.alphaDrift = 1e-5;
      c.lastTick = c.kernel.step(0.05);
      const rejected = ledger.evaluateNow();

      return {
        capturedCount: captured.length,
        approved,
        rejected,
        currentRegime: ledger.currentRegime,
        chain: ledger.verifyChain()
      };
    });

    expect(outcome.capturedCount).toBe(2);
    expect(outcome.approved.sinkMode).toBe('NATIVE_PUNA_LEDGER');
    expect(outcome.approved.guardStatus).toBe('APPROVED');
    expect(outcome.rejected.guardStatus).toBe('REJECTED');
    expect(outcome.rejected.guardReason).toContain('Calibration lock');
    expect(outcome.currentRegime).toBe('SPECIAL_RELATIVITY');
    expect(outcome.chain.valid).toBe(true);
  });
});