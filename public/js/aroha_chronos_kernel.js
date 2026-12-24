// AROHA Chronos Kernel — Multi-Clock Relativistic, Conformal & Quantum Interferometry Engine
// Designed to feed normalized phase/visibility values into the 48-byte std140 Chladni UBO
// and Web Audio dichotic beat synthesizer without altering UBO byte layout.

export class ArohaChronosKernel {
  constructor(options = {}) {
    this.baseFreqHz = options.baseFreqHz ?? 261.63; // C4 / AROHA base resonator
    this.vOverC = options.vOverC ?? 0.0;            // Special Relativity v/c [0, 0.995]
    this.rOverRs = options.rOverRs ?? 100.0;        // Schwarzschild r/rs [1.01, inf]
    this.redshiftZ = options.redshiftZ ?? 0.0;      // Cosmic redshift z [0, 15]
    this.alphaDrift = options.alphaDrift ?? 0.0;    // Fractional fine-structure oscillation d_alpha/alpha
    this.nuclearGain = options.nuclearGain ?? 1e4;  // Th-229 nuclear sensitivity enhancement K_alpha

    this.coordTime = 0.0;
    this.properTimeA = 0.0; // Reference clock (stationary / high altitude / Sr-87)
    this.properTimeB = 0.0; // Shifted clock (moving / deep gravity well / Th-229)
    this.channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('aroha_matrix_sync')
      : null;
  }

  getDilationFactors() {
    const srFactor = Math.sqrt(Math.max(1e-8, 1.0 - this.vOverC * this.vOverC));
    const grFactor = Math.sqrt(Math.max(1e-8, 1.0 - 1.0 / Math.max(1.0001, this.rOverRs)));
    const combinedB = srFactor * grFactor;
    const nuclearShift = 1.0 + this.nuclearGain * this.alphaDrift * Math.sin(this.coordTime * 2.0);
    return {
      rateA: 1.0,
      rateB: combinedB * nuclearShift,
      srFactor,
      grFactor,
      stretchFactor: 1.0 + this.redshiftZ
    };
  }

  // Flat LambdaCDM conformal time eta(z) in Gyr (H0 = 67.4, Om = 0.315, Ol = 0.685)
  computeConformalTimeGyr(z = this.redshiftZ, steps = 200) {
    const h0InvGyr = 14.51;
    const om = 0.315;
    const ol = 0.685;
    const orad = 0.000092;
    const zMax = 10000.0;
    if (z >= zMax) return 0.0;

    // Log-spaced integration from z to zMax for accuracy across early radiation/matter eras
    const uMin = Math.log(1.0 + z);
    const uMax = Math.log(1.0 + zMax);
    const du = (uMax - uMin) / steps;
    let sum = 0.0;

    for (let i = 0; i < steps; i++) {
      const uMid = uMin + (i + 0.5) * du;
      const onePlusZ = Math.exp(uMid);
      const eZ = Math.sqrt(
        orad * Math.pow(onePlusZ, 4) +
        om * Math.pow(onePlusZ, 3) +
        ol
      );
      // d(z') = (1 + z') du
      sum += (onePlusZ / eZ) * du;
    }
    return h0InvGyr * sum;
  }

  step(dtSeconds) {
    const dt = Math.min(Math.max(dtSeconds, 0.0), 0.25);
    const { rateA, rateB, srFactor, grFactor, stretchFactor } = this.getDilationFactors();

    this.coordTime += dt;
    this.properTimeA += dt * rateA;
    this.properTimeB += dt * rateB;

    const deltaTau = Math.abs(this.properTimeA - this.properTimeB);
    const omega = 2.0 * Math.PI * (this.baseFreqHz / 64.0); // Scaled visual phase rate
    // Quantum clock interferometry fringe visibility: V = |cos(omega * deltaTau / 2)|
    const interferenceVisibility = Math.abs(Math.cos(0.5 * omega * deltaTau));

    const freqA = this.baseFreqHz * rateA;
    const freqB = this.baseFreqHz * rateB;
    const acousticBeatHz = Math.abs(freqA - freqB);

    const payload = {
      type: 'CHRONOS_TICK',
      coordTime: this.coordTime,
      properTimeA: this.properTimeA,
      properTimeB: this.properTimeB,
      deltaTau,
      srFactor,
      grFactor,
      stretchFactor,
      interferenceVisibility,
      freqA,
      freqB,
      acousticBeatHz
    };

    if (this.channel) {
      this.channel.postMessage(payload);
    }
    return payload;
  }
}