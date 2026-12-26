// AROHA Chronos Bridge — Non-destructive 48-byte std140 UBO coupler,
// 45ms-slewed stereo dichotic audio beat synth, BroadcastChannel emitter,
// and M-Audio Oxygen 61 MIDI CC fader mapper (slots 8-11 & CC 116 protected).
import { ArohaChronosKernel } from './aroha_chronos_kernel.js';

const SLEW_SEC = 0.045; // Matches aroha_oxygen61_slew.js 45 ms exponential smoothing
const STORAGE_KEY = 'aroha_chronos_state_v1';
const MIDI_MAP_KEY = 'aroha_chronos_midi_map_v1';
const PANIC_MUTE_CC = 116;

const DEFAULT_MIDI_MAP = Object.freeze({
  vOverC: 20,
  rOverRs: 21,
  redshiftZ: 22,
  alphaDrift: 23
});

class ArohaChronosBridge {
  constructor() {
    this.kernel = new ArohaChronosKernel({
      baseFreqHz: 261.63,
      vOverC: 0.0,
      rOverRs: 100.0,
      redshiftZ: 0.0,
      alphaDrift: 0.0
    });

    // Safe defaults: UBO pass-through until enabled so existing golden snapshots never drift.
    // Slots 8, 9, 10 (Oxygen 61 CCs) and Slot 11 (408.3 Hz Morse / CC 116 panic mute) are NEVER touched.
    this.uboConfig = {
      enabled: false,
      timeSlot: 0,       // u_row0.x (phase/time accumulator)
      visibilitySlot: 3  // u_row0.w (amplitude/contrast modulation)
    };

    this.midiMap = this.loadMidiMap();
    this.midiLearnTarget = null;
    this.reservedCcs = new Set([PANIC_MUTE_CC]);
    this.midiConnectedInputs = [];

    this.audio = {
      enabled: false,
      muted: false,
      gainLevel: 0.08,
      ctx: null,
      oscL: null,
      oscR: null,
      panL: null,
      panR: null,
      masterGain: null
    };

    this.lastTick = null;
    this.lastFrameMs = performance.now();
    this.lastStorageEmitMs = 0;

    this.installUboHook();
    this.mountHud();
    this.bindMidiAndPanicMute();
    this.startLoop();
  }

  loadMidiMap() {
    const merged = { ...DEFAULT_MIDI_MAP };
    try {
      const raw = localStorage.getItem(MIDI_MAP_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        for (const key of Object.keys(DEFAULT_MIDI_MAP)) {
          const cc = Number(parsed[key]);
          if (Number.isInteger(cc) && cc >= 0 && cc <= 127 && cc !== PANIC_MUTE_CC) {
            merged[key] = cc;
          }
        }
      }
    } catch (_) {}
    return merged;
  }

  saveMidiMap() {
    try {
      localStorage.setItem(MIDI_MAP_KEY, JSON.stringify(this.midiMap));
    } catch (_) {}
  }

  setMidiCc(paramKey, ccNumber) {
    const cc = Number(ccNumber);
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_MIDI_MAP, paramKey)) {
      return { ok: false, reason: `Unknown Chronos MIDI target: ${paramKey}` };
    }
    if (!Number.isInteger(cc) || cc < 0 || cc > 127) {
      return { ok: false, reason: 'MIDI CC must be an integer 0..127' };
    }
    if (cc === PANIC_MUTE_CC || this.reservedCcs.has(cc)) {
      return { ok: false, reason: `CC ${cc} is reserved (panic mute / protected slot)` };
    }
    this.midiMap[paramKey] = cc;
    this.saveMidiMap();
    this.refreshMidiLabels();
    return { ok: true, paramKey, cc };
  }

  applyMidiCC(cc, rawValue) {
    const ccNum = Number(cc);
    const val = Math.max(0, Math.min(127, Number(rawValue)));

    // Hard guardrail: CC 116 panic mute always wins and can never be remapped
    if (ccNum === PANIC_MUTE_CC) {
      if (val > 0) this.panicMute();
      return { handled: true, action: 'panicMute', cc: ccNum, val };
    }

    if (this.midiLearnTarget) {
      const target = this.midiLearnTarget;
      const res = this.setMidiCc(target, ccNum);
      this.midiLearnTarget = null;
      this.refreshMidiLabels();
      return { handled: res.ok, action: 'midiLearn', target, cc: ccNum, result: res };
    }

    const norm = val / 127.0;

    if (ccNum === this.midiMap.vOverC) {
      const v = Number((norm * 0.95).toFixed(4));
      this.kernel.vOverC = v;
      this.syncSlider('ac-vc', 'ac-vc-val', v, 2);
      return { handled: true, param: 'vOverC', value: v };
    }

    if (ccNum === this.midiMap.rOverRs) {
      // Logarithmic curve: fader 0 -> r/r_s = 100 (flat), fader 127 -> r/r_s = 1.05 (near horizon)
      const r = Number((1.05 * Math.pow(100.0 / 1.05, 1.0 - norm)).toFixed(4));
      this.kernel.rOverRs = r;
      this.syncSlider('ac-rs', 'ac-rs-val', r, 2);
      return { handled: true, param: 'rOverRs', value: r };
    }

    if (ccNum === this.midiMap.redshiftZ) {
      const z = Number((norm * 15.0).toFixed(3));
      this.kernel.redshiftZ = z;
      this.syncSlider('ac-z', 'ac-z-val', z, 1);
      return { handled: true, param: 'redshiftZ', value: z };
    }

    if (ccNum === this.midiMap.alphaDrift) {
      const ppm = Number((norm * 20.0).toFixed(2));
      this.kernel.alphaDrift = ppm * 1e-6;
      this.syncSlider('ac-alpha', 'ac-alpha-val', ppm, 1);
      return { handled: true, param: 'alphaDrift', value: this.kernel.alphaDrift };
    }

    return { handled: false, cc: ccNum, val };
  }

  syncSlider(inputId, spanId, value, decimals) {
    const inp = document.getElementById(inputId);
    const spn = document.getElementById(spanId);
    if (inp) inp.value = String(value);
    if (spn) spn.textContent = Number(value).toFixed(decimals);
  }

  installUboHook() {
    if (typeof WebGL2RenderingContext === 'undefined') return;
    if (WebGL2RenderingContext.prototype.__arohaChronosWrapped) return;

    const bridge = this;
    const origBufferSubData = WebGL2RenderingContext.prototype.bufferSubData;

    WebGL2RenderingContext.prototype.bufferSubData = function (target, dstByteOffset, srcData, srcOffset, length) {
      if (
        bridge.uboConfig.enabled &&
        bridge.lastTick &&
        target === this.UNIFORM_BUFFER &&
        srcData instanceof Float32Array &&
        srcData.byteLength === 48
      ) {
        const patched = new Float32Array(srcData);
        const tSlot = bridge.uboConfig.timeSlot;
        const vSlot = bridge.uboConfig.visibilitySlot;

        // Guardrail: never overwrite MIDI CC slots (8-10) or Morse/Panic slot (11)
        if (tSlot >= 0 && tSlot <= 7) {
          patched[tSlot] = srcData[tSlot] + bridge.lastTick.deltaTau;
        }
        if (vSlot >= 0 && vSlot <= 7) {
          const baseVal = srcData[vSlot];
          patched[vSlot] = (baseVal === 0 ? 1.0 : baseVal) * bridge.lastTick.interferenceVisibility;
        }
        return origBufferSubData.call(this, target, dstByteOffset, patched, srcOffset, length);
      }
      return origBufferSubData.call(this, target, dstByteOffset, srcData, srcOffset, length);
    };

    WebGL2RenderingContext.prototype.__arohaChronosWrapped = true;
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
    oscL.frequency.value = this.kernel.baseFreqHz;
    oscR.frequency.value = this.kernel.baseFreqHz;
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
    this.updateAudioTarget();
  }

  panicMute() {
    this.audio.muted = true;
    this.audio.enabled = false;
    this.updateAudioTarget();
    const audioChk = document.getElementById('aroha-chronos-audio-toggle');
    if (audioChk) audioChk.checked = false;
  }

  updateAudioTarget() {
    if (!this.audio.ctx || !this.audio.masterGain) return;
    const now = this.audio.ctx.currentTime;
    const targetGain = (this.audio.enabled && !this.audio.muted) ? this.audio.gainLevel : 0.0;
    this.audio.masterGain.gain.setTargetAtTime(targetGain, now, SLEW_SEC);

    if (this.lastTick && this.audio.oscL && this.audio.oscR) {
      const fA = Math.max(20.0, Math.min(4000.0, this.lastTick.freqA));
      const fB = Math.max(20.0, Math.min(4000.0, this.lastTick.freqB));
      this.audio.oscL.frequency.setTargetAtTime(fA, now, SLEW_SEC);
      this.audio.oscR.frequency.setTargetAtTime(fB, now, SLEW_SEC);
    }
  }

  bindMidiAndPanicMute() {
    window.addEventListener('aroha:panic-mute', () => this.panicMute());
    if (!navigator.requestMIDIAccess) return;

    const attachInputs = (access) => {
      this.midiConnectedInputs = [];
      for (const input of access.inputs.values()) {
        this.midiConnectedInputs.push(input.name || input.id);
        if (!input.__arohaChronosBound) {
          input.addEventListener('midimessage', (ev) => {
            const [status, cc, val] = ev.data;
            if ((status & 0xf0) === 0xb0) {
              this.applyMidiCC(cc, val);
            }
          });
          input.__arohaChronosBound = true;
        }
      }
      this.refreshMidiLabels();
    };

    navigator.requestMIDIAccess().then((access) => {
      attachInputs(access);
      access.addEventListener('statechange', () => attachInputs(access));
    }).catch(() => {});
  }

  isActive() {
    return Boolean(
      this.hudVisible ||
      this.uboConfig.enabled ||
      this.audio.enabled ||
      this.kernel.vOverC > 0 ||
      this.kernel.rOverRs < 99.99 ||
      this.kernel.redshiftZ > 0 ||
      Math.abs(this.kernel.alphaDrift) > 0
    );
  }

  startLoop() {
    this.lastTick = this.kernel.step(0.0);
    this.updateHudReadouts();

    const tickFrame = (nowMs) => {
      const dt = Math.max(0.0, (nowMs - this.lastFrameMs) / 1000.0);
      this.lastFrameMs = nowMs;

      if (this.isActive()) {
        this.lastTick = this.kernel.step(dt);
        this.updateAudioTarget();
        this.updateHudReadouts();

        if (nowMs - this.lastStorageEmitMs > 250) {
          this.lastStorageEmitMs = nowMs;
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
              ...this.lastTick,
              uboEnabled: this.uboConfig.enabled,
              audioEnabled: this.audio.enabled,
              conformalGyr: this.kernel.computeConformalTimeGyr(),
              ts: Date.now()
            }));
          } catch (_) {}
        }
      }

      requestAnimationFrame(tickFrame);
    };
    requestAnimationFrame(tickFrame);
  }

  refreshMidiLabels() {
    const map = [
      ['vOverC', 'ac-cc-vc'],
      ['rOverRs', 'ac-cc-rs'],
      ['redshiftZ', 'ac-cc-z'],
      ['alphaDrift', 'ac-cc-alpha']
    ];
    for (const [key, btnId] of map) {
      const btn = document.getElementById(btnId);
      if (!btn) continue;
      if (this.midiLearnTarget === key) {
        btn.textContent = 'MOVE...';
        btn.style.borderColor = '#ffd166';
        btn.style.color = '#ffd166';
      } else {
        btn.textContent = `CC${this.midiMap[key]}`;
        btn.style.borderColor = '#456';
        btn.style.color = '#9fd3ff';
      }
    }
    const statusEl = document.getElementById('ac-midi-status');
    if (statusEl) {
      statusEl.textContent = this.midiConnectedInputs.length > 0
        ? `MIDI: ${this.midiConnectedInputs[0]}`
        : 'MIDI: standby (CC116 mute protected)';
    }
  }

  mountHud() {
    if (document.getElementById('aroha-chronos-hud')) return;
    const panel = document.createElement('aside');
    panel.id = 'aroha-chronos-hud';
    panel.style.cssText = [
      'position:fixed', 'right:12px', 'bottom:12px', 'z-index:9999',
      'background:rgba(10,14,22,0.90)', 'color:#e6eef8', 'font:12px/1.4 monospace',
      'border:1px solid rgba(110,180,255,0.35)', 'border-radius:8px', 'padding:8px 10px',
      'width:268px', 'backdrop-filter:blur(6px)'
    ].join(';');

    const ccBtnStyle = 'background:none;border:1px solid #456;color:#9fd3ff;border-radius:4px;cursor:pointer;font:10px monospace;padding:0 5px;';

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>CHRONOS KERNEL</strong>
        <button id="aroha-chronos-collapse" type="button" style="background:none;border:1px solid #456;color:#cde;border-radius:4px;cursor:pointer;padding:1px 6px;">-</button>
      </div>
      <div id="aroha-chronos-body">
        <label style="display:flex;justify-content:space-between;margin:4px 0;">
          <span>UBO Coupling (48B)</span>
          <input id="aroha-chronos-ubo-toggle" type="checkbox" />
        </label>
        <label style="display:flex;justify-content:space-between;margin:4px 0;">
          <span>Stereo Beat Audio</span>
          <input id="aroha-chronos-audio-toggle" type="checkbox" />
        </label>
        <div style="margin:6px 0 2px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>v/c: <span id="ac-vc-val">0.00</span></span>
            <button id="ac-cc-vc" type="button" title="Click then move Oxygen 61 fader" style="${ccBtnStyle}">CC20</button>
          </div>
          <input id="ac-vc" type="range" min="0" max="0.95" step="0.01" value="0" style="width:100%;" />
        </div>
        <div style="margin:4px 0 2px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>r/r_s: <span id="ac-rs-val">100.00</span></span>
            <button id="ac-cc-rs" type="button" title="Click then move Oxygen 61 fader" style="${ccBtnStyle}">CC21</button>
          </div>
          <input id="ac-rs" type="range" min="1.05" max="100" step="0.05" value="100" style="width:100%;" />
        </div>
        <div style="margin:4px 0 2px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>Redshift z: <span id="ac-z-val">0.0</span></span>
            <button id="ac-cc-z" type="button" title="Click then move Oxygen 61 fader" style="${ccBtnStyle}">CC22</button>
          </div>
          <input id="ac-z" type="range" min="0" max="15" step="0.1" value="0" style="width:100%;" />
        </div>
        <div style="margin:4px 0 2px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>d&alpha;/&alpha; (&times;10<sup>-6</sup>): <span id="ac-alpha-val">0.0</span></span>
            <button id="ac-cc-alpha" type="button" title="Click then move Oxygen 61 fader" style="${ccBtnStyle}">CC23</button>
          </div>
          <input id="ac-alpha" type="range" min="0" max="20" step="0.5" value="0" style="width:100%;" />
        </div>
        <div id="ac-midi-status" style="margin-top:4px;font-size:10px;color:#8fa6bf;">MIDI: standby (CC116 mute protected)</div>
        <div id="ac-readout" style="margin-top:4px;padding-top:5px;border-top:1px solid rgba(255,255,255,0.12);font-size:11px;color:#9fd3ff;"></div>
      </div>
    `;

    const params = new URLSearchParams(window.location.search);
    const showFromUrl = params.get('chronos') === '1' || params.get('chronos') === 'true';
    panel.style.display = showFromUrl ? 'block' : 'none';
    this.hudVisible = showFromUrl;

    document.body.appendChild(panel);

    this.setHudVisible = (visible) => {
      this.hudVisible = Boolean(visible);
      panel.style.display = this.hudVisible ? 'block' : 'none';
      return this.hudVisible;
    };

    if (!window.__arohaChronosKeybound) {
      window.addEventListener('keydown', (ev) => {
        if (ev.altKey && ev.shiftKey && (ev.key === 'C' || ev.key === 'c')) {
          ev.preventDefault();
          this.setHudVisible(!this.hudVisible);
        }
      });
      window.__arohaChronosKeybound = true;
    }

    const bodyEl = panel.querySelector('#aroha-chronos-body');
    const collapseBtn = panel.querySelector('#aroha-chronos-collapse');
    collapseBtn.addEventListener('click', () => {
      const hidden = bodyEl.style.display === 'none';
      bodyEl.style.display = hidden ? 'block' : 'none';
      collapseBtn.textContent = hidden ? '-' : '+';
    });

    panel.querySelector('#aroha-chronos-ubo-toggle').addEventListener('change', (e) => {
      this.uboConfig.enabled = e.target.checked;
    });
    panel.querySelector('#aroha-chronos-audio-toggle').addEventListener('change', (e) => {
      this.setAudioEnabled(e.target.checked);
    });
    panel.querySelector('#ac-vc').addEventListener('input', (e) => {
      this.kernel.vOverC = parseFloat(e.target.value);
      panel.querySelector('#ac-vc-val').textContent = this.kernel.vOverC.toFixed(2);
    });
    panel.querySelector('#ac-rs').addEventListener('input', (e) => {
      this.kernel.rOverRs = parseFloat(e.target.value);
      panel.querySelector('#ac-rs-val').textContent = this.kernel.rOverRs.toFixed(2);
    });
    panel.querySelector('#ac-z').addEventListener('input', (e) => {
      this.kernel.redshiftZ = parseFloat(e.target.value);
      panel.querySelector('#ac-z-val').textContent = this.kernel.redshiftZ.toFixed(1);
    });
    panel.querySelector('#ac-alpha').addEventListener('input', (e) => {
      const ppm = parseFloat(e.target.value);
      this.kernel.alphaDrift = ppm * 1e-6;
      panel.querySelector('#ac-alpha-val').textContent = ppm.toFixed(1);
    });

    const learnBindings = [
      ['#ac-cc-vc', 'vOverC'],
      ['#ac-cc-rs', 'rOverRs'],
      ['#ac-cc-z', 'redshiftZ'],
      ['#ac-cc-alpha', 'alphaDrift']
    ];
    for (const [sel, key] of learnBindings) {
      panel.querySelector(sel).addEventListener('click', () => {
        this.midiLearnTarget = (this.midiLearnTarget === key) ? null : key;
        this.refreshMidiLabels();
      });
    }

    this.refreshMidiLabels();
  }

  updateHudReadouts() {
    const out = document.getElementById('ac-readout');
    if (!out || !this.lastTick) return;
    const eta = this.kernel.computeConformalTimeGyr().toFixed(2);
    out.textContent =
      `V=${this.lastTick.interferenceVisibility.toFixed(3)} | ` +
      `Beat=${this.lastTick.acousticBeatHz.toFixed(2)}Hz | ` +
      `eta=${eta}Gyr`;
  }
}

window.__AROHA_CHRONOS__ = new ArohaChronosBridge();