// AROHA Piano Cascade -> Chladni Live 48-Byte UBO [4..5] & Dichotic Synth Bridge
// Completely dormant on baseline load so WebGL2 golden snapshots never drift.
// Guardrail: UBO slots 8-10 (Oxygen 61 CCs) and slot 11 (408.3 Hz Morse / CC 116 panic mute) are NEVER modified.

const TELEMETRY_CHANNEL = 'aroha-telemetry';
const SLEW_SEC = 0.045;
const SCHUMANN_OFFSET_HZ = 7.83;
const PANIC_MUTE_CC = 116;

function midiToHz(midi) {
  return 440.0 * Math.pow(2.0, (Number(midi) - 69.0) / 12.0);
}

class ArohaPianoChladniBridge {
  constructor() {
    this.uboConfig = {
      enabled: true,
      slotN: 4, // u_row1.x eigenmode N (verified by T5-04)
      slotM: 5  // u_row1.y eigenmode M (verified by T5-04)
    };

    this.state = {
      active: false, // False on load -> 100% pass-through until a note-on arrives
      midi: 60,
      velocity: 0.0,
      kind: 'off',
      freqHz: 261.6256,
      modeN: 3,
      modeM: 4,
      detuneHz: SCHUMANN_OFFSET_HZ
    };

    this.audio = {
      enabled: false, // Opt-in via setAudioEnabled(true) so headless tests stay silent unless requested
      muted: false,
      gainCeiling: 0.09,
      ctx: null,
      oscL: null,
      oscR: null,
      panL: null,
      panR: null,
      masterGain: null
    };

    this.lastUboWrite = null;

    this.installUboHook();
    this.bindChannelsAndPanicMute();
  }

  installUboHook() {
    if (typeof WebGL2RenderingContext === 'undefined') return;
    if (WebGL2RenderingContext.prototype.__arohaPianoUboWrapped) return;

    const bridge = this;
    const origBufferSubData = WebGL2RenderingContext.prototype.bufferSubData;

    WebGL2RenderingContext.prototype.bufferSubData = function (target, dstByteOffset, srcData, srcOffset, length) {
      if (
        bridge.uboConfig.enabled &&
        bridge.state.active &&
        target === this.UNIFORM_BUFFER &&
        srcData instanceof Float32Array &&
        srcData.byteLength === 48
      ) {
        const patched = new Float32Array(srcData);
        const sN = bridge.uboConfig.slotN;
        const sM = bridge.uboConfig.slotM;

        // Hard guardrail: only write within slots 0..7; never touch slots 8..11
        if (sN >= 0 && sN <= 7) patched[sN] = bridge.state.modeN;
        if (sM >= 0 && sM <= 7) patched[sM] = bridge.state.modeM;

        bridge.lastUboWrite = Array.from(patched);
        return origBufferSubData.call(this, target, dstByteOffset, patched, srcOffset, length);
      }
      return origBufferSubData.call(this, target, dstByteOffset, srcData, srcOffset, length);
    };

    WebGL2RenderingContext.prototype.__arohaPianoUboWrapped = true;
  }

  ensureAudioGraph() {
    if (this.audio.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const oscL = ctx.createOscillator();
    const oscR = ctx.createOscillator();
    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    const masterGain = ctx.createGain();

    oscL.type = 'sine';
    oscR.type = 'sine';
    oscL.frequency.value = this.state.freqHz;
    oscR.frequency.value = this.state.freqHz + this.state.detuneHz;
    panL.pan.value = -1.0;
    panR.pan.value = 1.0;
    masterGain.gain.value = 0.0;

    oscL.connect(panL).connect(masterGain);
    oscR.connect(panR).connect(masterGain);
    masterGain.connect(ctx.destination);

    oscL.start();
    oscR.start();

    this.audio.ctx = ctx;
    this.audio.oscL = oscL;
    this.audio.oscR = oscR;
    this.audio.panL = panL;
    this.audio.panR = panR;
    this.audio.masterGain = masterGain;
  }

  setAudioEnabled(flag) {
    this.audio.enabled = Boolean(flag);
    if (this.audio.enabled) {
      this.audio.muted = false;
      this.ensureAudioGraph();
      if (this.audio.ctx && this.audio.ctx.state === 'suspended') {
        this.audio.ctx.resume().catch(() => {});
      }
    }
    this.updateDichoticAudio();
  }

  panicMute() {
    this.audio.muted = true;
    this.audio.enabled = false;
    this.state.active = false;
    this.state.velocity = 0.0;
    this.state.kind = 'off';
    this.updateDichoticAudio();
  }

  updateDichoticAudio() {
    if (!this.audio.ctx || !this.audio.masterGain) return;
    const now = this.audio.ctx.currentTime;
    const activeGain = (this.audio.enabled && !this.audio.muted && this.state.active)
      ? Math.min(this.audio.gainCeiling, this.state.velocity * this.audio.gainCeiling)
      : 0.0;

    this.audio.masterGain.gain.setTargetAtTime(activeGain, now, SLEW_SEC);

    if (this.audio.oscL && this.audio.oscR) {
      const fL = Math.max(20.0, Math.min(4000.0, this.state.freqHz));
      const fR = Math.max(20.0, Math.min(4000.0, this.state.freqHz + this.state.detuneHz));
      this.audio.oscL.frequency.setTargetAtTime(fL, now, SLEW_SEC);
      this.audio.oscR.frequency.setTargetAtTime(fR, now, SLEW_SEC);
    }
  }

  applyMidi(msg) {
    if (!msg || typeof msg.midi === 'undefined') return null;

    const midi = Math.max(0, Math.min(127, Number(msg.midi)));
    const velocity = Math.max(0.0, Math.min(1.0, Number(msg.velocity ?? 0)));
    const kind = (msg.kind === 'off' || velocity === 0) ? 'off' : 'on';
    const freqHz = Number(msg.freq) || midiToHz(midi);
    const modeN = 2 + (midi % 6);
    const modeM = 3 + ((midi >> 2) % 5);

    this.state.midi = midi;
    this.state.velocity = velocity;
    this.state.kind = kind;
    this.state.freqHz = freqHz;
    this.state.modeN = modeN;
    this.state.modeM = modeM;
    this.state.active = (kind === 'on' && velocity > 0);

    const enriched = {
      type: 'aroha-midi',
      midi,
      velocity,
      kind,
      freq: freqHz,
      modeN,
      modeM,
      uboSlots: [this.uboConfig.slotN, this.uboConfig.slotM],
      receivedAtMs: performance.now()
    };
    window.__AROHA_LAST_MIDI__ = enriched;

    // 1. Update local dichotic synth (if enabled)
    this.updateDichoticAudio();

    // 2. Legacy/direct visualizer object hooks
    try {
      const targets = [
        window.__AROHA_CHLADNI__,
        window.chladni,
        window.chladniVisualizer,
        window.__AROHA_UBO_CHLADNI__,
        window.arohaChladni
      ].filter(Boolean);

      for (const tg of targets) {
        if ('chladniMode' in tg) tg.chladniMode = 3 + (midi % 5);
        if ('excitation' in tg) tg.excitation = this.state.active ? velocity : 0;
        if ('mode' in tg) tg.mode = 3 + (midi % 5);
        if (typeof tg.setEigenmode === 'function') tg.setEigenmode(modeN, modeM);
        if (typeof tg.onMidiNote === 'function') tg.onMidiNote(midi, velocity, kind);
      }
    } catch (_) {}

    // 3. Emit standard DOM event for any HUD/dichotic listeners
    window.dispatchEvent(new CustomEvent('aroha:piano-midi', { detail: enriched }));

    // 4. Optional Chronos base resonator alignment only when Chronos is already active
    try {
      const chronos = window.__AROHA_CHRONOS__;
      if (chronos && chronos.kernel && typeof chronos.isActive === 'function' && chronos.isActive() && this.state.active) {
        chronos.kernel.baseFreqHz = freqHz;
      }
    } catch (_) {}

    return enriched;
  }

  bindChannelsAndPanicMute() {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(TELEMETRY_CHANNEL);
      bc.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'aroha-midi') {
          this.applyMidi(ev.data);
        }
      });
    }

    window.addEventListener('aroha-midi', (ev) => {
      if (ev && ev.detail) this.applyMidi(ev.detail);
    });

    window.addEventListener('aroha:panic-mute', () => this.panicMute());

    if (navigator.requestMIDIAccess) {
      navigator.requestMIDIAccess().then((access) => {
        for (const input of access.inputs.values()) {
          if (!input.__arohaPianoPanicBound) {
            input.addEventListener('midimessage', (ev) => {
              const [status, cc, val] = ev.data;
              if ((status & 0xf0) === 0xb0 && cc === PANIC_MUTE_CC && val > 0) {
                this.panicMute();
              }
            });
            input.__arohaPianoPanicBound = true;
          }
        }
      }).catch(() => {});
    }
  }
}

if (!window.__AROHA_PIANO_BRIDGE__) {
  const instance = new ArohaPianoChladniBridge();
  window.__AROHA_PIANO_BRIDGE__ = instance;
  window.__AROHA_CHLADNI_BRIDGE__ = true;
  window.__AROHA_APPLY_PIANO_MIDI__ = (msg) => instance.applyMidi(msg);
}