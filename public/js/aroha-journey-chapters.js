export const LENS_ORDER = [
  'physics',
  'psychology',
  'philosophy',
  'hindu_buddhist',
  'taoist',
  'sufi_islamic',
  'jewish_christian',
  'maramataka_synthesis'
];

export const LENS_LABELS = {
  physics: 'Physics',
  psychology: 'Psychology',
  philosophy: 'Philosophy',
  hindu_buddhist: 'Hindu & Buddhist',
  taoist: 'Taoist',
  sufi_islamic: 'Sufi & Islamic',
  jewish_christian: 'Jewish & Christian',
  maramataka_synthesis: 'Maramataka / AROHA'
};

export const MARAMATAKA_PHASES = [
  {
    id: 'whiro',
    name: 'Whiro',
    label: 'Whiro (Dark Seed)',
    chapterIndex: 0,
    scientific: 'Minimum-illumination conjunction baseline; low-amplitude uncoupled field.',
    natural: 'Whiro: quiet dark-moon threshold before the first crescent emerges.',
    preset: { twist: 0.35, n: 1, m: 1, crest: 0.06, trough: 0.06, decay: 0.94 },
    tinyLev: { mode: 'midi', centerDeg: 0, spanDeg: 30, rateHz: 0.20, maxPhaseRateDegPerSec: 120 }
  },
  {
    id: 'tirea',
    name: 'Tirea',
    label: 'Tirea (First Crescent)',
    chapterIndex: 3,
    scientific: 'Rising phase gradient organizing closed toroidal containment shells.',
    natural: 'Tirea: slender crescent appearing; nascent rhythm takes shape.',
    preset: { twist: 1.15, n: 2, m: 4, crest: 0.35, trough: 0.28, decay: 0.965 },
    tinyLev: { mode: 'breathe', centerDeg: 90, spanDeg: 45, rateHz: 0.25, maxPhaseRateDegPerSec: 150 }
  },
  {
    id: 'tangaroa',
    name: 'Tangaroa',
    label: 'Tangaroa (Tidal Surge)',
    chapterIndex: 7,
    scientific: 'High-amplitude driven interference with pronounced crest/trough shear.',
    natural: 'Tangaroa: strong tidal current; steer wave energy rather than fighting it.',
    preset: { twist: 1.95, n: 5, m: 7, crest: 0.85, trough: 0.78, decay: 0.978 },
    tinyLev: { mode: 'pulse', centerDeg: 180, spanDeg: 110, rateHz: 0.45, maxPhaseRateDegPerSec: 210 }
  },
  {
    id: 'rakaunui',
    name: 'Rakaunui',
    label: 'Rakaunui (Full Mirror)',
    chapterIndex: 8,
    scientific: 'Balanced crest-trough symmetry maximizing 1+1=3 standing-wave coherence.',
    natural: 'Rakaunui: full illumination and clear mirror symmetry across the field.',
    preset: { twist: 1.25, n: 4, m: 4, crest: 0.45, trough: 0.45, decay: 0.976 },
    tinyLev: { mode: 'breathe', centerDeg: 180, spanDeg: 85, rateHz: 0.32, maxPhaseRateDegPerSec: 180 }
  },
  {
    id: 'mutuwhenua',
    name: 'Mutuwhenua',
    label: 'Mutuwhenua (Release)',
    chapterIndex: 13,
    scientific: 'Damped relaxation returning nodal displacement toward baseline.',
    natural: 'Mutuwhenua: waning dark-moon release completing the cycle.',
    preset: { twist: 0.40, n: 1, m: 1, crest: 0.08, trough: 0.08, decay: 0.945 },
    tinyLev: { mode: 'ladder', centerDeg: 180, spanDeg: 60, rateHz: 0.22, maxPhaseRateDegPerSec: 140 }
  }
];

export const SYNODIC_MONTH_DAYS = 29.530588853;
// Reference astronomical New Moon epoch: 2024-01-11T11:57:00Z
const REF_NEW_MOON_MS = Date.UTC(2024, 0, 11, 11, 57, 0);
const MS_PER_DAY = 86400000;

export function getMaramatakaPhase(idOrIndex) {
  if (typeof idOrIndex === 'number' && Number.isFinite(idOrIndex)) {
    const idx = ((Math.trunc(idOrIndex) % MARAMATAKA_PHASES.length) + MARAMATAKA_PHASES.length) % MARAMATAKA_PHASES.length;
    return { phase: MARAMATAKA_PHASES[idx], index: idx };
  }
  const key = String(idOrIndex || '').trim().toLowerCase();
  const foundIdx = MARAMATAKA_PHASES.findIndex((p) => p.id === key || p.name.toLowerCase() === key);
  const idx = foundIdx >= 0 ? foundIdx : 0;
  return { phase: MARAMATAKA_PHASES[idx], index: idx };
}

export function estimateSynodicLunarState(dateInput = new Date()) {
  const dt = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  const ms = Number.isFinite(dt.getTime()) ? dt.getTime() : Date.now();
  const elapsedDays = (ms - REF_NEW_MOON_MS) / MS_PER_DAY;
  const ageDays = ((elapsedDays % SYNODIC_MONTH_DAYS) + SYNODIC_MONTH_DAYS) % SYNODIC_MONTH_DAYS;
  const cycleFraction = ageDays / SYNODIC_MONTH_DAYS;
  const phaseAngleDeg = cycleFraction * 360.0;
  const illuminationPct = Math.round(((1.0 - Math.cos(cycleFraction * Math.PI * 2.0)) * 0.5) * 1000) / 10;
  const lunarDay = Math.min(30, Math.max(1, Math.floor(ageDays) + 1));
  const isWaxing = cycleFraction < 0.5;

  let phaseId = 'whiro';
  if (ageDays < 1.8 || ageDays >= 28.2) {
    phaseId = 'whiro';
  } else if (ageDays < 6.5) {
    phaseId = 'tirea';
  } else if (ageDays < 13.0) {
    phaseId = 'tangaroa';
  } else if (ageDays < 17.2) {
    phaseId = 'rakaunui';
  } else if (ageDays < 23.5) {
    phaseId = 'tangaroa';
  } else {
    phaseId = 'mutuwhenua';
  }

  const { phase, index } = getMaramatakaPhase(phaseId);
  return {
    phase,
    index,
    ageDays: Number(ageDays.toFixed(2)),
    lunarDay,
    cycleFraction: Number(cycleFraction.toFixed(4)),
    phaseAngleDeg: Number(phaseAngleDeg.toFixed(1)),
    illuminationPct,
    isWaxing,
    isoTimestamp: new Date(ms).toISOString()
  };
}

export function resolveMaramatakaSelection(selection, dateInput = new Date()) {
  const key = String(selection || '').trim().toLowerCase();
  if (key === 'auto') {
    const est = estimateSynodicLunarState(dateInput);
    return { ...est, isAuto: true };
  }
  const manual = getMaramatakaPhase(selection);
  return {
    ...manual,
    isAuto: false,
    ageDays: null,
    lunarDay: null,
    cycleFraction: null,
    phaseAngleDeg: null,
    illuminationPct: null,
    isWaxing: null,
    isoTimestamp: new Date().toISOString()
  };
}

export const JOURNEY_CHAPTERS = [
  {
    id: '01',
    title: 'Nothing',
    preset: { twist: 0.35, n: 1, m: 1, crest: 0.05, trough: 0.05, decay: 0.94 },
    scientific: 'Zero-amplitude baseline; uncoupled boundary conditions before excitation.',
    natural: 'Card 0 still point before the first ripple crosses dark water.',
    lenses: {
      physics: 'Ground-state vacuum: lowest-energy configuration with zero net displacement.',
      psychology: 'Pre-attentive quiet before a stimulus splits figure from ground.',
      philosophy: 'The unmarked horizon that makes any distinction possible.',
      hindu_buddhist: 'Shunyata / Brahman before name and form differentiate.',
      taoist: 'Wuji: the ridgepole-less stillness prior to polar split.',
      sufi_islamic: 'Al-Ghayb: the hidden treasure prior to manifestation.',
      jewish_christian: 'Ein Sof / the unformed deep before the first word.',
      maramataka_synthesis: 'Te Kore: raw potential before the lunar count begins.'
    }
  },
  {
    id: '02',
    title: 'The first sound',
    preset: { twist: 0.65, n: 1, m: 2, crest: 0.25, trough: 0.08, decay: 0.95 },
    scientific: 'Fundamental excitation entering a bounded medium; phase velocity initiates.',
    natural: 'A single pulse wakes the field without forcing a story onto it.',
    lenses: {
      physics: 'Symmetry breaking: a fundamental harmonic mode separates from noise.',
      psychology: 'First orienting response; attention locks onto a signal.',
      philosophy: 'Difference enters being: one tone implies a ratio.',
      hindu_buddhist: 'Pranava (Om): primordial resonance preceding speech.',
      taoist: 'The One arising from the Dao as first movement.',
      sufi_islamic: 'Kun ("Be"): vibration initiating rhythm.',
      jewish_christian: 'Logos / spoken utterance ordering the void.',
      maramataka_synthesis: 'Te Po stirring into first cadence and breath.'
    }
  },
  {
    id: '03',
    title: 'The waters',
    preset: { twist: 0.95, n: 2, m: 3, crest: 0.30, trough: 0.20, decay: 0.965 },
    scientific: 'Advective transport across coupled fluid manifolds carrying momentum.',
    natural: 'Shared currents carrying trace memory without locking into stone.',
    lenses: {
      physics: 'Continuous wave medium supporting dispersion and interference.',
      psychology: 'Pre-verbal affective flow before thoughts crystallize.',
      philosophy: 'Flux (Heraclitus): persistence through constant motion.',
      hindu_buddhist: 'Cosmic ocean (Kshira Sagara) prior to churning.',
      taoist: 'Water taking every vessel without losing its own nature.',
      sufi_islamic: 'Bahr: the boundless sea in which waves appear.',
      jewish_christian: 'Waters of the deep holding unseparated potential.',
      maramataka_synthesis: 'Tidal pull: lunar gravity moving bodies of water.'
    }
  },
  {
    id: '04',
    title: 'The egg',
    preset: { twist: 1.15, n: 2, m: 4, crest: 0.35, trough: 0.30, decay: 0.965 },
    scientific: 'Closed topology where internal phase gradients organize into shells.',
    natural: 'A boundary forms just tight enough to hold a living pattern.',
    lenses: {
      physics: 'Nested toroidal surfaces foliating the 3-sphere (Hopf shells).',
      psychology: 'Ego boundary emerging as an inside/outside membrane.',
      philosophy: 'Individuation: containment as the price of coherence.',
      hindu_buddhist: 'Hiranyagarbha: the golden womb of patterned space.',
      taoist: 'The uncarved block holding latent polarity inside.',
      sufi_islamic: 'The seed containing the architecture of the tree.',
      jewish_christian: 'Vessel (Keli) shaped to hold incoming light.',
      maramataka_synthesis: 'Whiro to Tirea: the faint crescent enclosing new cycle.'
    }
  },
  {
    id: '05',
    title: 'The standing wave',
    preset: { twist: 1.35, n: 3, m: 5, crest: 0.45, trough: 0.45, decay: 0.972 },
    scientific: 'Counter-propagating streams lock into stationary nodes and antinodes.',
    natural: 'Two opposite currents hold a shape still while every particle moves.',
    lenses: {
      physics: 'Superposition of opposing waves producing fixed Chladni nodal lines.',
      psychology: 'Stable habit loops maintained by opposing drives.',
      philosophy: 'Form as dynamic equilibrium rather than static substance.',
      hindu_buddhist: 'Namarupa: provisional shape sustained by interdependent flow.',
      taoist: 'Yin and Yang turning into each other at every crossing.',
      sufi_islamic: 'Barzakh: the living isthmus where two seas meet.',
      jewish_christian: 'Sustained creation held moment by moment.',
      maramataka_synthesis: '1 + 1 = 3: two currents yielding a third stable pattern.'
    }
  },
  {
    id: '06',
    title: 'Worlds within worlds',
    preset: { twist: 1.65, n: 4, m: 6, crest: 0.50, trough: 0.40, decay: 0.972 },
    scientific: 'Harmonic overtones and nested spatial frequencies couple across scales.',
    natural: 'Large cycles echo inside small intervals like prisms inside prisms.',
    lenses: {
      physics: 'Multi-scale Fourier spectrum and self-similar toroidal windings.',
      psychology: 'Micro-triggers echoing larger biographical scripts.',
      philosophy: 'Correspondence: recurring structural ratios across levels.',
      hindu_buddhist: 'Indra\u2019s Net: each node reflecting every other node.',
      taoist: 'The ten thousand things unfolding from one ratio.',
      sufi_islamic: 'Microcosm mirroring macrocosm across stations.',
      jewish_christian: 'Wheels within wheels; nested orders of pattern.',
      maramataka_synthesis: 'Lunar nights nested inside seasonal and solar arcs.'
    }
  },
  {
    id: '07',
    title: 'You',
    preset: { twist: 1.45, n: 3, m: 4, crest: 0.55, trough: 0.35, decay: 0.968 },
    scientific: 'Localized observer frame coupled to ambient field variables.',
    natural: 'A knot in the current realizes it is looking out from inside the weave.',
    lenses: {
      physics: 'Reference frame: measurements depend on observer coupling.',
      psychology: 'Self-model emerging as a predictive anchor in experience.',
      philosophy: 'Subjectivity: the point where perspective localizes.',
      hindu_buddhist: 'Jiva / five aggregates mistaken for a fixed owner.',
      taoist: 'The traveler standing inside the landscape painting.',
      sufi_islamic: 'Nafs: the localized self beginning to notice its mirror.',
      jewish_christian: 'Living soul animated by breath it does not manufacture.',
      maramataka_synthesis: 'Puna check-in: locating your own state inside the cycle.'
    }
  },
  {
    id: '08',
    title: 'Reaching and resisting',
    preset: { twist: 1.95, n: 5, m: 7, crest: 0.85, trough: 0.78, decay: 0.978 },
    scientific: 'Positive crest bias and negative trough drag amplify vortex shear.',
    natural: 'Every pull raises a crest; every refusal carves a trough.',
    lenses: {
      physics: 'Driven-damped asymmetry injecting turbulence at fibre crossings.',
      psychology: 'Approach and avoidance conditioning leaving persistent tension.',
      philosophy: 'Desire and aversion as the twin engines of friction.',
      hindu_buddhist: 'Raga and Dvesha: clinging and pushing away.',
      taoist: 'Forcing against the grain multiplies drag.',
      sufi_islamic: 'Attachment tightening the knot around the heart.',
      jewish_christian: 'Wrestling with what is present before blessing arrives.',
      maramataka_synthesis: 'High-energy Tangaroa/Rakaunui surge: steer, do not fight.'
    }
  },
  {
    id: '09',
    title: 'The mirror',
    preset: { twist: 1.25, n: 4, m: 4, crest: 0.42, trough: 0.42, decay: 0.975 },
    scientific: 'Phase-conjugate reflection returns an inverted copy of prior state.',
    natural: 'What returns to you carries the contour of your own wave.',
    lenses: {
      physics: 'Feedback loop: output re-enters input with measurable phase lag.',
      psychology: 'Projection and metacognition spotting your own bias.',
      philosophy: 'Reflexivity: the mind inspecting its own lens.',
      hindu_buddhist: 'Clear mirror reflecting without storing dust.',
      taoist: 'Still water showing the face without commentary.',
      sufi_islamic: 'Polishing the heart until distortion drops away.',
      jewish_christian: 'Seeing through a glass clearly instead of distortion.',
      maramataka_synthesis: 'Full-moon Rakaunui clarity: shadows shorten to zero.'
    }
  },
  {
    id: '10',
    title: 'Others',
    preset: { twist: 1.55, n: 5, m: 6, crest: 0.52, trough: 0.48, decay: 0.972 },
    scientific: 'Coupled oscillators exchange phase; beat frequencies form at boundaries.',
    natural: 'Neighboring currents trade rhythm without erasing either voice.',
    lenses: {
      physics: 'Kuramoto synchronization and constructive/destructive interference.',
      psychology: 'Co-regulation: nervous systems tuning across proximity.',
      philosophy: 'Intersubjectivity: meaning built between, not inside one skull.',
      hindu_buddhist: 'Karuna: recognizing shared currents across separate forms.',
      taoist: 'Harmony as distinct notes fitting together, not sameness.',
      sufi_islamic: 'Suhbah: companionship revealing hidden facets.',
      jewish_christian: 'I-Thou encounter rather than reducing another to an object.',
      maramataka_synthesis: 'Whanaungatanga: compatibility without collapsing boundaries.'
    }
  },
  {
    id: '11',
    title: 'Time',
    preset: { twist: 1.10, n: 3, m: 6, crest: 0.38, trough: 0.38, decay: 0.982 },
    scientific: 'Ordered state transitions recorded as decaying trails across frames.',
    natural: 'Sequence curves back on itself; trails linger after motion passes.',
    lenses: {
      physics: 'Entropy gradient and memory kernels in non-Markovian systems.',
      psychology: 'Autobiographical memory stitching frames into continuity.',
      philosophy: 'Duration (Bergson): lived rhythm versus clock ticks.',
      hindu_buddhist: 'Kala / Samsara: wheel turning through recurring phases.',
      taoist: 'Reversal is the movement of the Dao.',
      sufi_islamic: 'Waqt: the razor edge of the present moment.',
      jewish_christian: 'Kairos: qualitative timing alongside chronological hours.',
      maramataka_synthesis: 'Cyclical time: waning nights prepare the next planting.'
    }
  },
  {
    id: '12',
    title: 'Letting go',
    preset: { twist: 0.75, n: 2, m: 3, crest: 0.18, trough: 0.15, decay: 0.955 },
    scientific: 'Driving amplitude decays; damping relaxes high-frequency knots.',
    natural: 'Unclenching the grip lets the vortex unwind on its own schedule.',
    lenses: {
      physics: 'Relaxation time constant: excess energy dissipating smoothly.',
      psychology: 'Extinction of reactive tension when avoidance stops.',
      philosophy: 'Ataraxia / release of futile control.',
      hindu_buddhist: 'Vairagya / non-clinging; letting formations pass.',
      taoist: 'Wu Wei: effortless alignment when pushing stops.',
      sufi_islamic: 'Tawakkul: loosening rigid insistence on outcomes.',
      jewish_christian: 'Kenosis / Sabbath rest from constant striving.',
      maramataka_synthesis: 'Tangaroa waning to Mutuwhenua: compost and release.'
    }
  },
  {
    id: '13',
    title: 'The field sees itself',
    preset: { twist: 1.00, n: 2, m: 2, crest: 0.32, trough: 0.32, decay: 0.975 },
    scientific: 'Global phase coherence rises while local shear approaches minimum.',
    natural: 'Reflection continues without needing a tight center to defend it.',
    lenses: {
      physics: 'Macroscopic coherence across distributed degrees of freedom.',
      psychology: 'Open awareness holding thoughts without fusing with them.',
      philosophy: 'Non-dual witnessing: knower and known share one medium.',
      hindu_buddhist: 'Rigpa / Sakshi: clear knowing unstained by content.',
      taoist: 'Returning to the root is called stillness.',
      sufi_islamic: 'Fana and Baqa: transparency within the wider field.',
      jewish_christian: 'Contemplative presence beyond conceptual labels.',
      maramataka_synthesis: 'Whole-system view: tide, sky, sound, and observer aligned.'
    }
  },
  {
    id: '14',
    title: 'Nameless',
    preset: { twist: 0.40, n: 1, m: 1, crest: 0.08, trough: 0.08, decay: 0.945 },
    scientific: 'Unlabeled attractor state; parameter readout returns to zero.',
    natural: 'Return to Card 0 carrying the quiet trace of the whole walk.',
    lenses: {
      physics: 'Model boundary: equations describe behavior, not essence.',
      psychology: 'Direct sensory presence before the next label forms.',
      philosophy: 'Apophatic clarity: knowing where language stops.',
      hindu_buddhist: 'Neti neti: neither this nor that, yet right here.',
      taoist: 'The Dao that can be named is not the enduring Dao.',
      sufi_islamic: 'Silence after music fades.',
      jewish_christian: 'Cloud of unknowing beyond rigid concepts.',
      maramataka_synthesis: 'Mutuwhenua: dark moon reset before the next cycle.'
    }
  }
];