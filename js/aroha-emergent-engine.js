(function (global) {
  'use strict';

  var DATUM_HZ = 408.3;

  var PHONEMES = {
    A:  { label: 'A (Maori ah)',  kind: 'vowel_mi', hz: 408.30, m: 3.0, n: 5.0, dampingBias: 0.00, drift: 0.00, boundaryBias: 0.00, state: 'Solid/Root' },
    E:  { label: 'E (Maori eh)',  kind: 'vowel_mi', hz: 414.30, m: 4.0, n: 7.0, dampingBias: 0.08, drift: 0.00, boundaryBias: 0.15, state: 'Liquid/Flow' },
    I:  { label: 'I (Maori ee)',  kind: 'vowel_mi', hz: 418.80, m: 5.0, n: 8.0, dampingBias: 0.14, drift: 0.00, boundaryBias: 0.25, state: 'Gas/Mental' },
    O:  { label: 'O (Maori aw)',  kind: 'vowel_mi', hz: 412.30, m: 2.0, n: 6.0, dampingBias: 0.05, drift: 0.00, boundaryBias: 0.10, state: 'Liquid/Orbit' },
    U:  { label: 'U (Maori oo)',  kind: 'vowel_mi', hz: 410.80, m: 3.0, n: 4.0, dampingBias: 0.03, drift: 0.00, boundaryBias: 0.05, state: 'Solid/Deep' },

    A_EN: { label: 'a (English short/glide)', kind: 'vowel_en', hz: 408.30, m: 3.2, n: 5.4, dampingBias: 0.22, drift: 2.80, boundaryBias: 0.45, state: 'Fragmented' },
    E_EN: { label: 'e (English short/glide)', kind: 'vowel_en', hz: 414.30, m: 4.3, n: 7.2, dampingBias: 0.25, drift: 3.10, boundaryBias: 0.50, state: 'Fragmented' },
    I_EN: { label: 'i (English diphthong)',   kind: 'vowel_en', hz: 418.80, m: 5.5, n: 8.3, dampingBias: 0.30, drift: 4.20, boundaryBias: 0.60, state: 'Fragmented' },
    O_EN: { label: 'o (English glide)',       kind: 'vowel_en', hz: 412.30, m: 2.4, n: 6.3, dampingBias: 0.24, drift: 2.60, boundaryBias: 0.48, state: 'Fragmented' },
    U_EN: { label: 'u (English glide)',       kind: 'vowel_en', hz: 410.80, m: 3.4, n: 4.5, dampingBias: 0.26, drift: 3.40, boundaryBias: 0.52, state: 'Fragmented' },

    R:  { label: 'R (rolled tap)',   kind: 'consonant', hz: 415.80, m: 6.0, n: 3.0, dampingBias: 0.18, drift: 0.60, boundaryBias: 0.35, state: 'Connector/Spin' },
    H:  { label: 'H (open breath)',  kind: 'consonant', hz: 413.30, m: 2.0, n: 9.0, dampingBias: 0.42, drift: 0.35, boundaryBias: 0.85, state: 'Gas/Breath' },
    K:  { label: 'K (velar stop)',   kind: 'consonant', hz: 420.30, m: 7.0, n: 5.0, dampingBias: 0.04, drift: 0.10, boundaryBias: 0.05, state: 'Solid/Cut' },
    M:  { label: 'M (nasal hum)',    kind: 'consonant', hz: 411.80, m: 3.0, n: 6.0, dampingBias: 0.12, drift: 0.05, boundaryBias: 0.20, state: 'Liquid/Hum' },
    N:  { label: 'N (nasal bridge)', kind: 'consonant', hz: 412.80, m: 4.0, n: 6.0, dampingBias: 0.15, drift: 0.05, boundaryBias: 0.25, state: 'Liquid/Bridge' },
    P:  { label: 'P (bilabial)',     kind: 'consonant', hz: 416.30, m: 5.0, n: 5.0, dampingBias: 0.06, drift: 0.15, boundaryBias: 0.10, state: 'Solid/Pulse' },
    T:  { label: 'T (alveolar)',     kind: 'consonant', hz: 419.30, m: 6.0, n: 4.0, dampingBias: 0.05, drift: 0.15, boundaryBias: 0.10, state: 'Solid/Axis' },
    W:  { label: 'W (wave glide)',   kind: 'consonant', hz: 410.30, m: 2.0, n: 5.0, dampingBias: 0.28, drift: 0.40, boundaryBias: 0.65, state: 'Liquid/Wave' },
    NG: { label: 'NG (resonance)',   kind: 'consonant', hz: 414.80, m: 5.0, n: 7.0, dampingBias: 0.16, drift: 0.05, boundaryBias: 0.30, state: 'Resonant/Field' },
    WH: { label: 'WH (air stream)',  kind: 'consonant', hz: 417.30, m: 3.0, n: 8.0, dampingBias: 0.48, drift: 0.50, boundaryBias: 0.90, state: 'Gas/Stream' }
  };

  var MEDIUM_PRESETS = {
    solid:   { damping: 0.05, boundaryMode: 0.00, weights: [1.0, 0.0, 0.0] },
    liquid:  { damping: 0.35, boundaryMode: 0.30, weights: [0.0, 1.0, 0.0] },
    gas:     { damping: 0.80, boundaryMode: 1.00, weights: [0.0, 0.0, 1.0] },
    trinity: { damping: 0.22, boundaryMode: 0.25, weights: [1.0, 1.0, 1.0] }
  };

  function classifyBeat(beatHz) {
    if (beatHz < 0.5)   return { band: 'UNISON_LOCK', focus: 'Zero-Beat Phase Lock' };
    if (beatHz < 4.0)   return { band: 'DELTA',       focus: 'Deep Sleep / Sub-Structural' };
    if (beatHz <= 8.0)  return { band: 'THETA_SYNC',  focus: 'Focus 10 / 12 Entrainment' };
    if (beatHz <= 13.0) return { band: 'ALPHA',       focus: 'Relaxed Coherence' };
    if (beatHz <= 30.0) return { band: 'BETA',        focus: 'Active Analytical' };
    return { band: 'GAMMA', focus: 'High-Order Harmonic' };
  }

  function computeState(params) {
    var baseP1 = PHONEMES[params.wheel1] || PHONEMES.A;
    var baseP2 = PHONEMES[params.wheel2] || PHONEMES.E;

    var p1 = {
      label: params.wheel1LabelOverride || baseP1.label,
      kind: baseP1.kind,
      hz: baseP1.hz,
      m: baseP1.m,
      n: baseP1.n,
      dampingBias: baseP1.dampingBias,
      drift: baseP1.drift,
      boundaryBias: baseP1.boundaryBias,
      state: baseP1.state
    };

    var p2 = {
      label: params.wheel2LabelOverride || baseP2.label,
      kind: baseP2.kind,
      hz: baseP2.hz,
      m: (typeof params.m2Override === 'number' && isFinite(params.m2Override)) ? params.m2Override : baseP2.m,
      n: (typeof params.n2Override === 'number' && isFinite(params.n2Override)) ? params.n2Override : baseP2.n,
      dampingBias: baseP2.dampingBias,
      drift: baseP2.drift,
      boundaryBias: baseP2.boundaryBias,
      state: params.wheel2LabelOverride ? 'MIDI/Physical' : baseP2.state
    };

    var f1 = (typeof params.freq1Override === 'number' && isFinite(params.freq1Override) && params.freq1Override > 0)
      ? params.freq1Override : p1.hz;
    var f2 = (typeof params.freq2Override === 'number' && isFinite(params.freq2Override) && params.freq2Override > 0)
      ? params.freq2Override : p2.hz;

    var beatHz = Math.abs(f1 - f2);
    var beatInfo = classifyBeat(beatHz);

    var d1 = Math.min(1.0, Math.max(0.02, params.damping + p1.dampingBias));
    var d2 = Math.min(1.0, Math.max(0.02, params.damping + p2.dampingBias));
    var boundary = Math.min(1.0, Math.max(0.0, params.boundaryMode * 0.7 + ((p1.boundaryBias + p2.boundaryBias) * 0.15)));

    var drift1 = (typeof params.drift1Override === 'number' && isFinite(params.drift1Override))
      ? params.drift1Override : p1.drift;

    return {
      type: 'AROHA_EMERGENT_STATE',
      ts: Date.now(),
      wheel1: params.wheel1,
      wheel2: params.wheel2,
      phoneme1: p1,
      phoneme2: p2,
      carrierL: f1,
      carrierR: f2,
      beatHz: Number(beatHz.toFixed(3)),
      band: beatInfo.band,
      focus: beatInfo.focus,
      phase1: params.phase1,
      phase2: params.phase2,
      damping1: d1,
      damping2: d2,
      boundaryMode: boundary,
      viewMode: params.viewMode,
      breathGain: params.breathGain,
      emergentGain: params.emergentGain,
      stateWeights: [params.solidW, params.liquidW, params.gasW],
      drift1: drift1,
      drift2: p2.drift
    };
  }

  global.ArohaEmergent = {
    DATUM_HZ: DATUM_HZ,
    PHONEMES: PHONEMES,
    MEDIUM_PRESETS: MEDIUM_PRESETS,
    classifyBeat: classifyBeat,
    computeState: computeState
  };
})(typeof window !== 'undefined' ? window : globalThis);