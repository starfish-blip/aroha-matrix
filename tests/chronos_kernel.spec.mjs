import { test, expect } from '@playwright/test';
import { ArohaChronosKernel } from '../public/js/aroha_chronos_kernel.js';

test('ArohaChronosKernel computes relativistic dilation, conformal time, and visibility', async () => {
  const kernel = new ArohaChronosKernel({ vOverC: 0.6, rOverRs: 2.0, redshiftZ: 0.0 });
  const factors = kernel.getDilationFactors();

  expect(factors.srFactor).toBeCloseTo(0.8, 5);
  expect(factors.grFactor).toBeCloseTo(Math.SQRT1_2, 5);

  const eta0 = kernel.computeConformalTimeGyr(0.0);
  expect(eta0).toBeGreaterThan(45.5);
  expect(eta0).toBeLessThan(47.0);

  const tick = kernel.step(0.1);
  expect(tick.interferenceVisibility).toBeGreaterThanOrEqual(0.0);
  expect(tick.interferenceVisibility).toBeLessThanOrEqual(1.0);
  expect(tick.acousticBeatHz).toBeGreaterThan(0.0);
});