const VERT_SRC = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;

uniform vec2 uRes;
uniform float uTime;
uniform float uYaw;
uniform float uPitch;
uniform float uZoom;
uniform float uSolidify;
uniform float uTwist;
uniform float uSharpness;
uniform float uAudioEnergy;
uniform float uShellMode;
uniform int uColorMode;
uniform vec4 uModes[6];

out vec4 fragColor;

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float waveField(vec3 p) {
  vec3 tp = p;
  tp.xz = rot2(tp.y * uTwist) * tp.xz;
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 m = uModes[i];
    if (m.w > 0.002) {
      vec3 k = m.xyz;
      float ph = uTime * (0.45 + 0.08 * float(i));
      float c1 = cos(k.x * tp.x + ph * 0.35) * cos(k.y * tp.y) * cos(k.z * tp.z - ph * 0.25);
      float c2 = cos(k.y * tp.x) * cos(k.z * tp.y + ph * 0.2) * cos(k.x * tp.z);
      sum += (c1 - c2) * m.w;
    }
  }
  return sum;
}

float mapSdf(vec3 p, out float outWave) {
  float w = waveField(p);
  outWave = w;
  float baseR = 0.14 + 0.68 * clamp(uSolidify + uAudioEnergy * 0.35, 0.0, 1.15);
  float disp = w * (0.18 + 0.26 * uSharpness);
  float d = length(p) - baseR - disp;
  if (uShellMode > 0.5) {
    d = abs(d) - 0.045;
  }
  return d;
}

vec3 calcNormal(vec3 p) {
  float e = 0.0025;
  float w;
  vec2 h = vec2(1.0, -1.0);
  return normalize(
    h.xyy * mapSdf(p + h.xyy * e, w) +
    h.yyx * mapSdf(p + h.yyx * e, w) +
    h.yxy * mapSdf(p + h.yxy * e, w) +
    h.xxx * mapSdf(p + h.xxx * e, w)
  );
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);

  float cy = cos(uYaw), sy = sin(uYaw);
  float cp = cos(uPitch), sp = sin(uPitch);
  vec3 ro = vec3(sy * cp, sp, cy * cp) * uZoom;
  vec3 fwd = normalize(-ro);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);
  vec3 rd = normalize(fwd * 1.45 + right * p.x + up * p.y);

  vec3 bg = mix(vec3(0.02, 0.03, 0.055), vec3(0.05, 0.08, 0.13), clamp(1.0 - length(p) * 0.75, 0.0, 1.0));
  vec3 col = bg;

  float t = 0.0;
  float tMax = 6.0;
  bool hit = false;
  float waveAtHit = 0.0;
  float glow = 0.0;

  for (int i = 0; i < 84; i++) {
    vec3 pos = ro + rd * t;
    float w = 0.0;
    float d = mapSdf(pos, w);
    glow += exp(-abs(d) * 7.5) * 0.012 * (0.25 + uSolidify + uAudioEnergy);
    if (d < 0.002) {
      hit = true;
      waveAtHit = w;
      break;
    }
    t += max(0.012, d * 0.42);
    if (t > tMax) break;
  }

  vec3 accentA = (uColorMode == 0) ? vec3(0.18, 0.78, 0.98) : vec3(0.20, 0.78, 0.62);
  vec3 accentB = (uColorMode == 0) ? vec3(0.96, 0.56, 0.22) : vec3(0.94, 0.80, 0.36);

  if (hit) {
    vec3 pos = ro + rd * t;
    vec3 n = calcNormal(pos);
    vec3 l1 = normalize(vec3(0.8, 1.1, 0.9));
    vec3 l2 = normalize(vec3(-0.9, -0.4, -0.6));

    float diff1 = max(dot(n, l1), 0.0);
    float diff2 = max(dot(n, l2), 0.0);
    float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    vec3 halfV = normalize(l1 - rd);
    float spec = pow(max(dot(n, halfV), 0.0), 42.0);

    float nodeLine = 1.0 - smoothstep(0.0, 0.08, abs(waveAtHit));
    vec3 baseMat = mix(accentA, accentB, clamp(waveAtHit * 0.55 + 0.5, 0.0, 1.0));

    col = baseMat * (0.18 + 0.78 * diff1)
        + accentB * (0.25 * diff2)
        + vec3(0.92, 0.97, 1.0) * (spec * 0.65 + nodeLine * 0.45)
        + mix(accentA, vec3(1.0), 0.5) * fresnel * 0.65;

    float presence = smoothstep(0.02, 0.22, uSolidify + uAudioEnergy * 0.5);
    col = mix(bg, col, presence);
  }

  col += mix(accentA, accentB, 0.45) * glow;
  col = col / (vec3(1.0) + col * 0.55);
  fragColor = vec4(col, 1.0);
}`;

const MAX_MODES = 6;
const CC_SLEW_TAU_SEC = 0.045; // 45 ms exponential smoothing for Oxygen 61 faders
const TRIGGER_ACTIONS = new Set(['lunarPrev', 'lunarNext', 'lunarAuto', 'choreoCycle']);

export class ArohaSoundObjectEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });

    this.yaw = 0.4;
    this.pitch = 0.25;
    this.zoom = 2.75;
    this.targetYaw = 0.4;
    this.targetPitch = 0.25;
    this.targetZoom = 2.75;
    this.isDragging = false;

    this.solidify = 0.25;
    this.twist = 0.65;
    this.sharpness = 0.55;
    this.binauralHz = 0.0;
    this.masterVol = 0.22;
    this._paramTargets = {
      solidify: this.solidify,
      twist: this.twist,
      sharpness: this.sharpness,
      binauralHz: this.binauralHz,
      masterVol: this.masterVol
    };

    this.shellMode = false;
    this.colorMode = 'scientific';
    this.frozen = false;
    this.sustainDown = false;
    this.pitchBendRatio = 1.0;

    this.modes = Array.from({ length: MAX_MODES }, (_, i) => ({
      note: -1,
      kx: 2 + (i % 3),
      ky: 3 + ((i + 1) % 3),
      kz: 2 + ((i + 2) % 3),
      targetAmp: 0,
      amp: 0,
      sustained: false
    }));

    this.audioCtx = null;
    this.masterGain = null;
    this.analyser = null;
    this.fftBins = null;
    this.audioVoices = new Map();
    this.micActive = false;
    this.micStream = null;
    this.micSource = null;
    this.audioEnergy = 0;

    this.midiDeviceName = 'None';
    this.midiLearnTarget = null;
    this.ccMap = this._loadCcMap();
    this.onStateChange = null;
    this.onMidiActivity = null;
    this.onPanic = null;
    this.onActionTrigger = null;

    this._simTime = 0;
    this._lastNow = performance.now();
    this.fps = 0;
    this._fpsFrames = 0;
    this._fpsStamp = this._lastNow;

    this._initGL();
  }

  _loadCcMap() {
    const defaults = {
      73: 'solidify', 1: 'solidify',
      75: 'twist',    2: 'twist',
      72: 'sharpness',3: 'sharpness',
      91: 'binauralHz', 4: 'binauralHz',
      7:  'masterVol', 5: 'masterVol',
      114: 'lunarPrev',
      115: 'lunarNext',
      117: 'lunarAuto',
      113: 'choreoCycle'
    };
    try {
      const saved = JSON.parse(localStorage.getItem('aroha_sound_obj_ccmap') || 'null');
      return saved ? { ...defaults, ...saved } : defaults;
    } catch {
      return defaults;
    }
  }

  _saveCcMap() {
    try {
      localStorage.setItem('aroha_sound_obj_ccmap', JSON.stringify(this.ccMap));
    } catch {}
  }

  _compile(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
    }
    return sh;
  }

  _initGL() {
    const gl = this.gl;
    if (!gl) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, this._compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, this._compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    this.prog = prog;

    const verts = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.u = {
      res: gl.getUniformLocation(prog, 'uRes'),
      time: gl.getUniformLocation(prog, 'uTime'),
      yaw: gl.getUniformLocation(prog, 'uYaw'),
      pitch: gl.getUniformLocation(prog, 'uPitch'),
      zoom: gl.getUniformLocation(prog, 'uZoom'),
      solidify: gl.getUniformLocation(prog, 'uSolidify'),
      twist: gl.getUniformLocation(prog, 'uTwist'),
      sharpness: gl.getUniformLocation(prog, 'uSharpness'),
      audioEnergy: gl.getUniformLocation(prog, 'uAudioEnergy'),
      shellMode: gl.getUniformLocation(prog, 'uShellMode'),
      colorMode: gl.getUniformLocation(prog, 'uColorMode'),
      modes: gl.getUniformLocation(prog, 'uModes[0]')
    };
  }

  initAudio() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    this.masterGain = this.audioCtx.createGain();
    this.masterGain.gain.value = this.masterVol;

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.80;
    this.fftBins = new Uint8Array(this.analyser.frequencyBinCount);

    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.audioCtx.destination);
  }

  midiToWaveNumbers(note) {
    const pc = ((note % 12) + 12) % 12;
    const oct = Math.max(1, Math.min(7, Math.floor(note / 12) - 1));
    const kx = 1.6 + ((pc % 4) + 1) * 0.95;
    const ky = 1.6 + (Math.floor(pc / 3) + 1) * 0.95;
    const kz = 1.4 + oct * 0.65;
    return { kx, ky, kz };
  }

  noteOn(note, velocity = 0.85) {
    this.initAudio();
    const vel = Math.max(0.15, Math.min(1.0, velocity));

    if (!this.frozen) {
      let slot = this.modes.find(m => m.note === note);
      if (!slot) slot = this.modes.find(m => m.targetAmp === 0 && m.amp < 0.05);
      if (!slot) slot = this.modes.reduce((a, b) => (a.amp < b.amp ? a : b));
      const { kx, ky, kz } = this.midiToWaveNumbers(note);
      slot.note = note;
      slot.kx = kx;
      slot.ky = ky;
      slot.kz = kz;
      slot.targetAmp = vel;
      slot.sustained = false;
    }

    this._stopAudioVoice(note);
    const now = this.audioCtx.currentTime;
    const baseHz = 440 * Math.pow(2, (note - 69) / 12) * this.pitchBendRatio;

    const oscL = this.audioCtx.createOscillator();
    const oscR = this.audioCtx.createOscillator();
    const panL = this.audioCtx.createStereoPanner ? this.audioCtx.createStereoPanner() : null;
    const panR = this.audioCtx.createStereoPanner ? this.audioCtx.createStereoPanner() : null;
    const gain = this.audioCtx.createGain();

    oscL.type = 'sine';
    oscR.type = 'triangle';
    oscL.frequency.value = baseHz;
    oscR.frequency.value = baseHz + this.binauralHz;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18 * vel, now + 0.03);

    if (panL && panR) {
      panL.pan.value = -0.75;
      panR.pan.value = 0.75;
      oscL.connect(panL); panL.connect(gain);
      oscR.connect(panR); panR.connect(gain);
    } else {
      oscL.connect(gain);
      oscR.connect(gain);
    }

    gain.connect(this.masterGain);
    oscL.start(now);
    oscR.start(now);
    this.audioVoices.set(note, { oscL, oscR, gain, baseNote: note });

    if (this.onStateChange) this.onStateChange();
  }

  noteOff(note) {
    if (this.sustainDown) {
      const slot = this.modes.find(m => m.note === note);
      if (slot) slot.sustained = true;
      return;
    }
    if (!this.frozen) {
      const slot = this.modes.find(m => m.note === note);
      if (slot) {
        slot.targetAmp = 0;
        slot.sustained = false;
      }
    }
    this._stopAudioVoice(note);
    if (this.onStateChange) this.onStateChange();
  }

  _stopAudioVoice(note) {
    const v = this.audioVoices.get(note);
    if (!v || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    try {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0.0001, now, 0.06);
      v.oscL.stop(now + 0.25);
      v.oscR.stop(now + 0.25);
    } catch {}
    this.audioVoices.delete(note);
  }

  panicMute(reason = 'Panic Mute') {
    Array.from(this.audioVoices.keys()).forEach(n => this._stopAudioVoice(n));
    this.sustainDown = false;
    this.frozen = false;
    this.modes.forEach(m => { m.targetAmp = 0; m.amp = 0; m.sustained = false; m.note = -1; });
    if (this.onMidiActivity) this.onMidiActivity(reason);
    if (this.onPanic) this.onPanic(reason);
    if (this.onStateChange) this.onStateChange();
  }

  setParam(name, norm, immediate = true) {
    const v = Math.max(0, Math.min(1, norm));
    let scaled = v;
    if (name === 'twist') scaled = v * 3.0;
    if (name === 'binauralHz') scaled = v * 12.0;
    if (name === 'masterVol') scaled = v * 0.5;

    if (name in this._paramTargets) {
      this._paramTargets[name] = scaled;
      if (immediate) {
        this[name] = scaled;
        if (name === 'binauralHz') this._refreshVoiceFrequencies();
        if (name === 'masterVol' && this.masterGain && this.audioCtx) {
          this.masterGain.gain.setTargetAtTime(this.masterVol, this.audioCtx.currentTime, 0.04);
        }
      }
    }
    if (this.onStateChange) this.onStateChange();
  }

  _refreshVoiceFrequencies() {
    if (!this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    this.audioVoices.forEach((v) => {
      const hz = 440 * Math.pow(2, (v.baseNote - 69) / 12) * this.pitchBendRatio;
      v.oscL.frequency.setTargetAtTime(hz, now, 0.03);
      v.oscR.frequency.setTargetAtTime(hz + this.binauralHz, now, 0.03);
    });
  }

  async toggleMic() {
    this.initAudio();
    if (this.micActive) {
      if (this.micSource) { try { this.micSource.disconnect(); } catch {} this.micSource = null; }
      if (this.micStream) { this.micStream.getTracks().forEach(t => t.stop()); this.micStream = null; }
      this.micActive = false;
      return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Mic API unavailable');
    }
    this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.micSource = this.audioCtx.createMediaStreamSource(this.micStream);
    this.micSource.connect(this.analyser);
    this.micActive = true;
    return true;
  }

  // Public MIDI dispatcher (used by Web MIDI inputs and automated Playwright tests)
  handleMidiMessage(data) {
    if (!data || data.length < 3) return;
    const [status, d1, d2] = data;
    const cmd = status & 0xf0;

    if (cmd === 0x90 && d2 > 0) {
      this.noteOn(d1, d2 / 127);
      if (this.onMidiActivity) this.onMidiActivity(`Note ${d1} vel ${d2}`);
    } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
      this.noteOff(d1);
    } else if (cmd === 0xb0) {
      // Oxygen 61 hardware transport Stop/Record panic mute (CC116 / CC118)
      if ((d1 === 116 || d1 === 118) && d2 >= 64) {
        this.panicMute(`CC${d1} Hardware Panic`);
        return;
      }
      if (d1 === 64) {
        const down = d2 >= 64;
        this.sustainDown = down;
        if (!down) {
          this.modes.forEach(m => {
            if (m.sustained) {
              m.sustained = false;
              if (!this.frozen) m.targetAmp = 0;
              this._stopAudioVoice(m.note);
            }
          });
        }
        if (this.onStateChange) this.onStateChange();
        return;
      }
      if (this.midiLearnTarget) {
        this.ccMap[d1] = this.midiLearnTarget;
        this._saveCcMap();
        const assigned = this.midiLearnTarget;
        this.midiLearnTarget = null;
        if (this.onMidiActivity) this.onMidiActivity(`Learned CC${d1} -> ${assigned}`);
      }
      const target = this.ccMap[d1];
      if (target && TRIGGER_ACTIONS.has(target)) {
        if (d2 >= 64) {
          if (this.onActionTrigger) this.onActionTrigger(target, d1, d2);
          if (this.onMidiActivity) this.onMidiActivity(`CC${d1} -> ${target}`);
        }
        return;
      }
      if (target) {
        // Apply 45 ms exponential slew smoothing to MIDI CC fader motion
        this.setParam(target, d2 / 127, false);
        if (this.onMidiActivity) this.onMidiActivity(`CC${d1} (${target}) = ${d2}`);
      } else if (this.onMidiActivity) {
        this.onMidiActivity(`CC${d1} = ${d2} (unmapped)`);
      }
    } else if (cmd === 0xe0) {
      const bend = ((d2 << 7) | d1) - 8192;
      this.pitchBendRatio = Math.pow(2, (bend / 8192) * (2 / 12));
      this._refreshVoiceFrequencies();
      if (this.onStateChange) this.onStateChange();
    }
  }

  async initMidi(onStatus) {
    if (!navigator.requestMIDIAccess) {
      if (onStatus) onStatus('Web MIDI unavailable');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      const bind = () => {
        const inputs = Array.from(access.inputs.values());
        this.midiDeviceName = inputs.length ? inputs.map(i => i.name).join(', ') : 'None detected';
        inputs.forEach(input => {
          input.onmidimessage = (msg) => this.handleMidiMessage(msg.data);
        });
        if (onStatus) onStatus(this.midiDeviceName);
      };
      bind();
      access.onstatechange = bind;
    } catch {
      if (onStatus) onStatus('MIDI permission denied');
    }
  }

  rotateBy(dx, dy) {
    this.targetYaw += dx * 0.007;
    this.targetPitch = Math.max(-1.25, Math.min(1.25, this.targetPitch + dy * 0.007));
  }

  zoomBy(delta) {
    this.targetZoom = Math.max(1.5, Math.min(4.8, this.targetZoom + delta));
  }

  get activeModeCount() {
    return this.modes.filter(m => m.amp > 0.05).length;
  }

  _evalWaveJs(x, y, z) {
    const a = y * this.twist;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = ca * x - sa * z;
    const tz = sa * x + ca * z;
    let sum = 0;
    for (let i = 0; i < MAX_MODES; i++) {
      const m = this.modes[i];
      if (m.amp > 0.002) {
        const ph = this._simTime * (0.45 + 0.08 * i);
        const c1 = Math.cos(m.kx * tx + ph * 0.35) * Math.cos(m.ky * y) * Math.cos(m.kz * tz - ph * 0.25);
        const c2 = Math.cos(m.ky * tx) * Math.cos(m.kz * y + ph * 0.2) * Math.cos(m.kx * tz);
        sum += (c1 - c2) * m.amp;
      }
    }
    return sum;
  }

  exportObjMesh(latSteps = 56, lonSteps = 72) {
    const lines = ['# AROHA Sound-to-Object 3D Mesh', '# Generated from active MIDI standing-wave eigenmodes'];
    const baseR = 0.14 + 0.68 * Math.min(1.15, this.solidify + this.audioEnergy * 0.35);
    const dispScale = 0.18 + 0.26 * this.sharpness;

    for (let i = 0; i <= latSteps; i++) {
      const v = i / latSteps;
      const phi = v * Math.PI;
      for (let j = 0; j < lonSteps; j++) {
        const u = j / lonSteps;
        const theta = u * Math.PI * 2;
        const nx = Math.sin(phi) * Math.cos(theta);
        const ny = Math.cos(phi);
        const nz = Math.sin(phi) * Math.sin(theta);
        const w = this._evalWaveJs(nx * baseR, ny * baseR, nz * baseR);
        const r = Math.max(0.08, baseR + w * dispScale);
        lines.push(`v ${(nx * r).toFixed(4)} ${(ny * r).toFixed(4)} ${(nz * r).toFixed(4)}`);
      }
    }
    for (let i = 0; i < latSteps; i++) {
      for (let j = 0; j < lonSteps; j++) {
        const nextJ = (j + 1) % lonSteps;
        const a = i * lonSteps + j + 1;
        const b = i * lonSteps + nextJ + 1;
        const c = (i + 1) * lonSteps + nextJ + 1;
        const d = (i + 1) * lonSteps + j + 1;
        lines.push(`f ${a} ${b} ${c}`);
        lines.push(`f ${a} ${c} ${d}`);
      }
    }
    return lines.join('\n');
  }

  render() {
    const gl = this.gl;
    if (!gl || !this.prog) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastNow) * 0.001));
    this._lastNow = now;
    if (!this.frozen) this._simTime += dt;

    this._fpsFrames++;
    if (now - this._fpsStamp >= 500) {
      this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsStamp));
      this._fpsFrames = 0;
      this._fpsStamp = now;
    }

    // 45 ms frame-rate-independent exponential smoothing on CC parameters
    const slewAlpha = 1.0 - Math.exp(-dt / CC_SLEW_TAU_SEC);
    const prevBin = this.binauralHz;
    const prevVol = this.masterVol;
    this.solidify   += (this._paramTargets.solidify   - this.solidify)   * slewAlpha;
    this.twist      += (this._paramTargets.twist      - this.twist)      * slewAlpha;
    this.sharpness  += (this._paramTargets.sharpness  - this.sharpness)  * slewAlpha;
    this.binauralHz += (this._paramTargets.binauralHz - this.binauralHz) * slewAlpha;
    this.masterVol  += (this._paramTargets.masterVol  - this.masterVol)  * slewAlpha;

    if (Math.abs(this.binauralHz - prevBin) > 0.02) this._refreshVoiceFrequencies();
    if (Math.abs(this.masterVol - prevVol) > 0.002 && this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(this.masterVol, this.audioCtx.currentTime, 0.03);
    }

    if (this.analyser && this.fftBins) {
      this.analyser.getByteFrequencyData(this.fftBins);
      let s = 0;
      let peakBin = 2;
      let peakVal = 0;
      const n = Math.min(48, this.fftBins.length);
      for (let i = 1; i < n; i++) {
        s += this.fftBins[i];
        if (this.fftBins[i] > peakVal) { peakVal = this.fftBins[i]; peakBin = i; }
      }
      const instant = s / (n * 255);
      this.audioEnergy = this.audioEnergy * 0.78 + instant * 0.22;

      if (this.micActive && !this.frozen && this.audioVoices.size === 0 && peakVal > 28) {
        const m0 = this.modes[0];
        m0.kx = 1.8 + (peakBin % 6) * 0.85;
        m0.ky = 2.0 + ((peakBin >> 2) % 5) * 0.85;
        m0.kz = 2.2 + (peakBin % 4) * 0.75;
        m0.targetAmp = Math.min(1.0, peakVal / 180);
      }
    }

    let activeEnergy = 0;
    for (let i = 0; i < MAX_MODES; i++) {
      const m = this.modes[i];
      const rate = m.targetAmp > m.amp ? 10.0 : 2.6;
      if (!this.frozen) m.amp += (m.targetAmp - m.amp) * Math.min(1, dt * rate);
      activeEnergy += m.amp;
    }

    if (!this.isDragging) this.targetYaw += dt * 0.14;
    this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 8.0);
    this.pitch += (this.targetPitch - this.pitch) * Math.min(1, dt * 8.0);
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 8.0);

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    gl.uniform2f(this.u.res, w, h);
    gl.uniform1f(this.u.time, this._simTime);
    gl.uniform1f(this.u.yaw, this.yaw);
    gl.uniform1f(this.u.pitch, this.pitch);
    gl.uniform1f(this.u.zoom, this.zoom);
    gl.uniform1f(this.u.solidify, Math.min(1.0, this.solidify * 0.45 + Math.min(0.85, activeEnergy * 0.55)));
    gl.uniform1f(this.u.twist, this.twist);
    gl.uniform1f(this.u.sharpness, this.sharpness);
    gl.uniform1f(this.u.audioEnergy, this.audioEnergy);
    gl.uniform1f(this.u.shellMode, this.shellMode ? 1.0 : 0.0);
    gl.uniform1i(this.u.colorMode, this.colorMode === 'scientific' ? 0 : 1);

    const flat = new Float32Array(MAX_MODES * 4);
    for (let i = 0; i < MAX_MODES; i++) {
      const m = this.modes[i];
      flat[i * 4]     = m.kx;
      flat[i * 4 + 1] = m.ky;
      flat[i * 4 + 2] = m.kz;
      flat[i * 4 + 3] = m.amp;
    }
    gl.uniform4fv(this.u.modes, flat);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }
}