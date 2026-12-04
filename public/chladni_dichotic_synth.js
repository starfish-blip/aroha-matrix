(() => {
  const DEFAULT_TAU = 0.03;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const state = {
    enabled: false,
    carrierHz: 136.1,
    deltaHz: 4.0,
    harmonicFactor: 1.0,
    gain: 0.14,
    tauSec: DEFAULT_TAU
  };

  let manualHoldUntilMs = 0;
  let ctx = null;
  let leftOsc = null;
  let rightOsc = null;
  let leftGain = null;
  let rightGain = null;
  let masterGain = null;
  let merger = null;

  function computeSplitHz() {
    const halfBeat = Math.max(0.05, state.deltaHz) * 0.5;
    const base = clamp(state.carrierHz, 20.0, 2000.0);
    const mult = clamp(state.harmonicFactor, 0.25, 8.0);
    const leftHz = clamp((base - halfBeat) * mult, 20.0, 12000.0);
    const rightHz = clamp((base + halfBeat) * mult, 20.0, 12000.0);
    return { leftHz, rightHz };
  }

  function ensureGraph() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    ctx = new AudioCtx();
    leftOsc = ctx.createOscillator();
    rightOsc = ctx.createOscillator();
    leftOsc.type = 'sine';
    rightOsc.type = 'sine';

    leftGain = ctx.createGain();
    rightGain = ctx.createGain();
    masterGain = ctx.createGain();
    merger = ctx.createChannelMerger(2);

    const { leftHz, rightHz } = computeSplitHz();
    const now = ctx.currentTime;
    leftOsc.frequency.setValueAtTime(leftHz, now);
    rightOsc.frequency.setValueAtTime(rightHz, now);

    leftGain.gain.setValueAtTime(0.5, now);
    rightGain.gain.setValueAtTime(0.5, now);
    masterGain.gain.setValueAtTime(state.enabled ? state.gain : 0.0001, now);

    leftOsc.connect(leftGain);
    rightOsc.connect(rightGain);
    leftGain.connect(merger, 0, 0);
    rightGain.connect(merger, 0, 1);
    merger.connect(masterGain);
    masterGain.connect(ctx.destination);

    leftOsc.start();
    rightOsc.start();
    return true;
  }

  function applyAudioParams(tauOverride) {
    const tau = typeof tauOverride === 'number' && tauOverride > 0 ? tauOverride : state.tauSec;
    const { leftHz, rightHz } = computeSplitHz();

    window.arohaCarrierHz = state.carrierHz;
    window.arohaDeltaHz = state.deltaHz;

    if (!ctx) return;
    const now = ctx.currentTime;
    leftOsc.frequency.setTargetAtTime(leftHz, now, tau);
    rightOsc.frequency.setTargetAtTime(rightHz, now, tau);
    const targetGain = state.enabled ? clamp(state.gain, 0.0, 0.5) : 0.0001;
    masterGain.gain.setTargetAtTime(targetGain, now, tau);
  }

  const controller = {
    async start() {
      if (!ensureGraph()) return false;
      state.enabled = true;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      applyAudioParams(0.02);
      return true;
    },
    async stop() {
      state.enabled = false;
      if (ctx) {
        masterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02);
        if (ctx.state === 'running') {
          await ctx.suspend();
        }
      }
    },
    setCarrier(hz, tau) {
      if (typeof hz === 'number' && Number.isFinite(hz)) {
        state.carrierHz = clamp(hz, 20.0, 2000.0);
        manualHoldUntilMs = performance.now() + 1500;
        applyAudioParams(tau);
      }
    },
    setDelta(hz, tau) {
      if (typeof hz === 'number' && Number.isFinite(hz)) {
        state.deltaHz = clamp(hz, 0.1, 60.0);
        manualHoldUntilMs = performance.now() + 1500;
        applyAudioParams(tau);
      }
    },
    setFrequencies(leftHz, rightHz, deltaHz, tau) {
      if (performance.now() < manualHoldUntilMs) return;
      if (typeof leftHz === 'number' && typeof rightHz === 'number') {
        const mid = (leftHz + rightHz) * 0.5;
        state.carrierHz = clamp(mid, 20.0, 2000.0);
        state.deltaHz = typeof deltaHz === 'number' && Number.isFinite(deltaHz)
          ? clamp(deltaHz, 0.1, 60.0)
          : clamp(Math.abs(rightHz - leftHz), 0.1, 60.0);
        state.harmonicFactor = 1.0;
        applyAudioParams(tau);
      }
    },
    setHarmonicFactor(mult, tau) {
      if (typeof mult === 'number' && Number.isFinite(mult)) {
        state.harmonicFactor = clamp(mult, 0.25, 8.0);
        manualHoldUntilMs = performance.now() + 1500;
        applyAudioParams(tau);
      }
    },
    setGain(val, tau) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        state.gain = clamp(val, 0.0, 0.5);
        applyAudioParams(tau);
      }
    },
    getState() {
      const { leftHz, rightHz } = computeSplitHz();
      return { ...state, leftHz, rightHz, ctxState: ctx ? ctx.state : 'uninitialized' };
    }
  };

  window.arohaDichoticSynth = controller;
  window.__arohaAudio = controller;

  window.addEventListener('aroha:dichotic-update', (ev) => {
    const d = ev.detail || {};
    if (typeof d.carrierHz === 'number') state.carrierHz = clamp(d.carrierHz, 20.0, 2000.0);
    if (typeof d.deltaHz === 'number') state.deltaHz = clamp(d.deltaHz, 0.1, 60.0);
    if (typeof d.harmonicFactor === 'number') state.harmonicFactor = clamp(d.harmonicFactor, 0.25, 8.0);
    manualHoldUntilMs = performance.now() + 1500;
    if (typeof d.enabled === 'boolean') {
      if (d.enabled) controller.start();
      else controller.stop();
      return;
    }
    applyAudioParams(0.025);
  });

  window.addEventListener('aroha:eigenmode-change', (ev) => {
    const d = ev.detail || {};
    if (typeof d.driveGain === 'number') {
      state.gain = clamp(0.14 * d.driveGain, 0.02, 0.35);
      applyAudioParams(0.03);
    }
  });
})();