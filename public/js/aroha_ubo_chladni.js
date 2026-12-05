/* AROHA_HARMONIC_LERP_START */
export const AROHA_HARMONIC_LERP_DEFAULTS = Object.freeze({
  harmonicLerpRate: 8.5,
  nodalLerpRate: 11.0,
  resonanceGainLerpRate: 9.5,
  maxDeltaSeconds: 0.05,
  minModeSpan: 1.0,
  maxModeSpan: 16.0,
  nodalResponseScale: 1.0
});

export function dampScalar(current, target, ratePerSec, dtSec) {
  const safeCurrent = Number.isFinite(current) ? current : target;
  const safeTarget  = Number.isFinite(target) ? target : safeCurrent;
  const clampedDt   = Math.min(Math.max(Number.isFinite(dtSec) ? dtSec : 0.016, 0), 0.25);
  const safeRate    = Math.max(Number.isFinite(ratePerSec) ? ratePerSec : 8.5, 0.001);
  const alpha       = 1.0 - Math.exp(-safeRate * clampedDt);
  return safeCurrent + (safeTarget - safeCurrent) * alpha;
}

export function applyHarmonicNodalStep(state, targets, dtSec, cfg = AROHA_HARMONIC_LERP_DEFAULTS) {
  const c     = { ...AROHA_HARMONIC_LERP_DEFAULTS, ...(cfg || {}) };
  const dt    = Math.min(Math.max(Number.isFinite(dtSec) ? dtSec : 0.016, 0), c.maxDeltaSeconds);
  const scale = Number.isFinite(c.nodalResponseScale) ? c.nodalResponseScale : 1.0;

  const clampMode = (v) => Math.min(Math.max(v, c.minModeSpan), c.maxModeSpan);

  const modeM = dampScalar(
    state.modeM ?? targets.modeM ?? 3.0,
    clampMode((targets.modeM ?? state.modeM ?? 3.0) * scale),
    c.nodalLerpRate,
    dt
  );
  const modeN = dampScalar(
    state.modeN ?? targets.modeN ?? 4.0,
    clampMode((targets.modeN ?? state.modeN ?? 4.0) * scale),
    c.nodalLerpRate,
    dt
  );
  const harmonicRate = dampScalar(
    state.harmonicRate ?? targets.harmonicRate ?? 1.0,
    targets.harmonicRate ?? state.harmonicRate ?? 1.0,
    c.harmonicLerpRate,
    dt
  );
  const resonanceGain = dampScalar(
    state.resonanceGain ?? targets.resonanceGain ?? 0.35,
    (targets.resonanceGain ?? state.resonanceGain ?? 0.35) * scale,
    c.resonanceGainLerpRate,
    dt
  );

  return {
    ...state,
    modeM,
    modeN,
    harmonicRate,
    resonanceGain
  };
}
/* AROHA_HARMONIC_LERP_END */

