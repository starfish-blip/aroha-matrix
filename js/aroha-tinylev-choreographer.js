// AROHA 40 kHz TinyLev Standing-Wave Visualizer & Maramataka Motion Choreographer
import { MARAMATAKA_PHASES, resolveMaramatakaSelection } from './aroha-journey-chapters.js';

export { MARAMATAKA_PHASES };

export class ArohaTinyLevChoreographer {
  constructor(tinyLevBridge, soundEngine, options = {}) {
    this.bridge = tinyLevBridge;
    this.engine = soundEngine;
    this.freqHz = options.freqHz || 40000;
    this.speedOfSoundMs = options.speedOfSoundMs || 343.0;
    this.wavelengthMm = (this.speedOfSoundMs * 1000) / this.freqHz; // ~8.575 mm
    this.halfWaveMm = this.wavelengthMm / 2;                        // ~4.2875 mm

    this.mode = 'midi'; // 'midi' | 'breathe' | 'pulse' | 'ladder'
    this.lunarIndex = 0;
    this.lunarPhaseId = MARAMATAKA_PHASES[0].id;
    this.autoMoon = false;
    this.lastLunarEstimate = null;
    this.rateHz = 0.35;
    this.spanDeg = 90;
    this.centerDeg = 180;
    this._t = 0;
    this._lastNow = performance.now();
    this._ladderStep = 0;
    this._ladderAccum = 0;
    this.canvas = null;
    this.ctx = null;
    this.onLunarChange = null;
  }

  get activeLunarPhase() {
    return MARAMATAKA_PHASES[this.lunarIndex] || MARAMATAKA_PHASES[0];
  }

  get axialShiftMm() {
    const deg = this.bridge ? this.bridge.phaseDeg : 0;
    return Number(((deg / 360) * this.halfWaveMm).toFixed(2));
  }

  setMode(mode) {
    const allowed = ['midi', 'breathe', 'pulse', 'ladder'];
    this.mode = allowed.includes(mode) ? mode : 'midi';
    if (this.bridge) {
      this.bridge.midiLinked = (this.mode === 'midi');
    }
    this._t = 0;
    this._ladderStep = 0;
    this._ladderAccum = 0;
    return this.mode;
  }

  setLunarPhase(idOrIndex, dateInput = new Date()) {
    const resolved = resolveMaramatakaSelection(idOrIndex, dateInput);
    const phase = resolved.phase;
    this.lunarIndex = resolved.index;
    this.lunarPhaseId = phase.id;
    this.autoMoon = Boolean(resolved.isAuto);
    this.lastLunarEstimate = resolved.isAuto ? resolved : null;

    const cfg = phase.tinyLev || {};
    if (typeof cfg.centerDeg === 'number') this.centerDeg = cfg.centerDeg;
    if (typeof cfg.spanDeg === 'number') this.spanDeg = cfg.spanDeg;
    if (typeof cfg.rateHz === 'number') this.rateHz = cfg.rateHz;

    if (this.bridge && typeof cfg.maxPhaseRateDegPerSec === 'number') {
      this.bridge.maxPhaseRateDegPerSec = cfg.maxPhaseRateDegPerSec;
    }

    this.setMode(cfg.mode || 'midi');

    if (this.bridge && this.bridge.connected && this.mode === 'midi') {
      this.bridge.setTargetPhaseDeg(this.centerDeg);
    }

    if (this.onLunarChange) this.onLunarChange(resolved);
    return resolved;
  }

  setAutoTonightMoon(dateInput = new Date()) {
    return this.setLunarPhase('auto', dateInput);
  }

  stepLunarPhase(delta = 1) {
    return this.setLunarPhase(this.lunarIndex + delta);
  }

  attachVisualizerCanvas(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
  }

  step() {
    const now = performance.now();
    const dt = Math.min(0.08, Math.max(0.001, (now - this._lastNow) * 0.001));
    this._lastNow = now;
    this._t += dt;

    if (this.bridge && this.bridge.connected && this.mode !== 'midi') {
      let target = this.centerDeg;
      if (this.mode === 'breathe') {
        target = this.centerDeg + Math.sin(this._t * Math.PI * 2 * this.rateHz) * this.spanDeg;
      } else if (this.mode === 'pulse') {
        const energy = this.engine ? this.engine.audioEnergy : 0;
        target = this.centerDeg + Math.min(1, energy * 2.2) * this.spanDeg;
      } else if (this.mode === 'ladder') {
        this._ladderAccum += dt * Math.max(0.2, this.rateHz * 2.0);
        if (this._ladderAccum >= 1.0) {
          this._ladderAccum = 0;
          this._ladderStep = (this._ladderStep + 1) % 4;
        }
        const offsets = [-1.0, -0.33, 0.33, 1.0];
        target = this.centerDeg + offsets[this._ladderStep] * this.spanDeg;
      }
      this.bridge.setTargetPhaseDeg(target);
    }

    this._renderWaveBar();
  }

  _renderWaveBar() {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(120, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(20, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#08101c';
    ctx.fillRect(0, 0, w, h);

    const spanMm = 24.0;
    const phaseRad = ((this.bridge ? this.bridge.phaseDeg : 0) * Math.PI) / 180;
    const k = (2 * Math.PI) / this.wavelengthMm;
    const midY = h * 0.5;
    const ampY = h * 0.36;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 2);
    ctx.lineTo(w * 0.5, h - 2);
    ctx.stroke();

    ctx.strokeStyle = (this.bridge && this.bridge.driveEnabled) ? '#f59e0b' : '#38bdf8';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const zMm = ((px / w) - 0.5) * spanMm;
      const pressure = Math.abs(Math.sin(k * zMm - phaseRad * 0.5));
      const y = midY + (0.5 - pressure) * 2 * ampY;
      if (px === 0) ctx.moveTo(px, y);
      else ctx.lineTo(px, y);
    }
    ctx.stroke();

    const shiftMm = ((this.bridge ? this.bridge.phaseDeg : 0) / 360) * this.halfWaveMm;
    for (let n = -3; n <= 3; n++) {
      const nodeZ = n * this.halfWaveMm + shiftMm;
      const nx = ((nodeZ / spanMm) + 0.5) * w;
      if (nx >= 4 && nx <= w - 4) {
        ctx.fillStyle = (n === 0) ? '#34d399' : 'rgba(125, 211, 252, 0.85)';
        ctx.beginPath();
        ctx.arc(nx, midY + ampY * 0.72, (n === 0 ? 3.2 : 2.1) * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}