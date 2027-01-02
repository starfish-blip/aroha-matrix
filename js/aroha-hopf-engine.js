import { ArohaTrailBuffer } from './aroha-trail-buffer.js';

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSeed; // x: phase, y: fibreId, z: streamSign (-1 or +1), w: shell

uniform float uTime;
uniform float uTwist;
uniform float uCrest;
uniform float uTrough;
uniform float uCoupling;
uniform float uAudioEnergy;
uniform float uYaw;
uniform float uPitch;
uniform float uZoom;
uniform float uAspect;
uniform int uN;
uniform int uM;

out float vEnergy;
out float vStream;
out float vKnot;

vec3 hopfPoint(float t, float phi, float shell, float signDir, float twist) {
  float theta = 0.38 + shell * 0.92 + 0.16 * sin(phi * 3.0 + t * 0.25 * signDir);
  float alpha = t * signDir * twist + phi;
  float c = cos(theta * 0.5);
  float s = sin(theta * 0.5);
  // S^3 -> R^3 stereographic projection
  float x1 = c * cos(alpha);
  float x2 = c * sin(alpha);
  float x3 = s * cos(phi);
  float x4 = s * sin(phi);
  float denom = max(0.32, 1.0 - x4 * 0.88);
  return vec3(x1, x2, x3) / denom * 0.62;
}

vec3 rotate3D(vec3 v, float yaw, float pitch) {
  float cy = cos(yaw), sy = sin(yaw);
  vec3 r1 = vec3(cy * v.x + sy * v.z, v.y, -sy * v.x + cy * v.z);
  float cp = cos(pitch), sp = sin(pitch);
  return vec3(r1.x, cp * r1.y - sp * r1.z, sp * r1.y + cp * r1.z);
}

void main() {
  float dir = aSeed.z;
  float speed = 0.32 + 0.28 * uCoupling + 0.35 * uAudioEnergy;
  float t = uTime * speed + aSeed.x * 6.2831853;
  float phi = aSeed.y * 6.2831853;
  vec3 p = hopfPoint(t, phi, aSeed.w, dir, uTwist);

  // Chladni standing-wave interference (1+1=3 third field)
  float fn = float(uN);
  float fm = float(uM);
  float chladni = cos(fn * 3.1415926 * p.x) * cos(fm * 3.1415926 * p.y)
                - cos(fm * 3.1415926 * p.x) * cos(fn * 3.1415926 * p.y);

  // Crossing whirlpool swirl where counter-rotating streams intersect nodal lines
  float knot = 1.0 - smoothstep(0.0, 0.38, abs(chladni));
  float swirlAngle = knot * (0.45 + uAudioEnergy * 1.4 + (uCrest + uTrough) * 0.5) * dir;
  float cs = cos(swirlAngle), ss = sin(swirlAngle);
  p.xy = mat2(cs, -ss, ss, cs) * p.xy;

  float radialShift = (uCrest - uTrough) * 0.16 + chladni * (0.065 * uCoupling + 0.05 * uAudioEnergy);
  p += normalize(p + vec3(1e-4)) * radialShift;

  vec3 view = rotate3D(p, uYaw, uPitch);
  float camDist = max(1.05, uZoom);
  float zDepth = camDist - view.z;
  float invZ = 1.35 / max(0.35, zDepth);

  gl_Position = vec4((view.x * invZ) / max(0.5, uAspect), view.y * invZ, clamp(view.z * 0.15, -0.95, 0.95), 1.0);
  gl_PointSize = clamp(1.1 + knot * 2.6 + uAudioEnergy * 2.2, 1.0, 5.5);

  vEnergy = clamp(0.28 + abs(chladni) * 0.45 + uAudioEnergy * 0.55 + uCrest * 0.2, 0.0, 1.0);
  vStream = dir;
  vKnot = knot;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in float vEnergy;
in float vStream;
in float vKnot;

uniform int uMode; // 0 = scientific, 1 = natural

out vec4 fragColor;

void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;

  float soft = (1.0 - d) * (1.0 - d);
  float alpha = soft * (0.14 + 0.24 * vEnergy + 0.18 * vKnot);

  vec3 sciA = vec3(0.22, 0.78, 0.98);
  vec3 sciB = vec3(0.96, 0.58, 0.20);
  vec3 sciK = vec3(0.94, 0.97, 1.00);

  vec3 natA = vec3(0.18, 0.74, 0.60);
  vec3 natB = vec3(0.92, 0.78, 0.36);
  vec3 natK = vec3(1.00, 0.94, 0.78);

  vec3 colA = (uMode == 0) ? sciA : natA;
  vec3 colB = (uMode == 0) ? sciB : natB;
  vec3 colK = (uMode == 0) ? sciK : natK;

  vec3 base = mix(colA, colB, clamp(vStream * 0.5 + 0.5, 0.0, 1.0));
  vec3 col = mix(base, colK, vKnot * 0.55);
  fragColor = vec4(col * (0.55 + vEnergy * 0.9), alpha);
}
`;

export class ArohaHopfEngine {
  constructor(canvas, particleCount = 160000) {
    this.canvas = canvas;
    this.particleCount = particleCount;
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.mode = 'scientific';
    this.lensIndex = 0;
    this.chapterIndex = 0;
    this.paused = false;
    this.audioMuted = true;
    this.micActive = false;

    this.baseFreq = 4 * Math.PI * Math.PI; // ~39.4784 Hz
    this.pitchBendRatio = 1.0;
    this.crest = 0.20;
    this.trough = 0.20;
    this.twist = 1.00;
    this.trailDecay = 0.962;
    this.chladniN = 3;
    this.chladniM = 5;

    // Smooth target presets
    this._targets = null;

    // 3D orbit camera + gentle drift-back
    this.yaw = 0.0;
    this.pitch = 0.18;
    this.zoom = 2.35;
    this.targetYaw = 0.0;
    this.targetPitch = 0.18;
    this.targetZoom = 2.35;
    this.isDragging = false;

    // Audio & FFT
    this.audioCtx = null;
    this.oscBank = [];
    this.masterGain = null;
    this.filterNode = null;
    this.analyser = null;
    this.fftBins = null;
    this.micStream = null;
    this.micSource = null;
    this.audioEnergy = 0.0;

    // MIDI
    this.midiDeviceName = 'None';
    this.onMidiChange = null;

    // Timing & FPS
    this._simTime = 0.0;
    this._lastNow = performance.now();
    this.fps = 0;
    this._fpsFrames = 0;
    this._fpsStamp = this._lastNow;

    this.particleVao = null;
    this.particleBuf = null;
    this.trail = null;
    this.prog = null;

    this._initGL();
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

    this.particleVao = gl.createVertexArray();
    this.particleBuf = gl.createBuffer();
    this.setParticleCount(this.particleCount);

    this.u = {
      time: gl.getUniformLocation(prog, 'uTime'),
      twist: gl.getUniformLocation(prog, 'uTwist'),
      crest: gl.getUniformLocation(prog, 'uCrest'),
      trough: gl.getUniformLocation(prog, 'uTrough'),
      coupling: gl.getUniformLocation(prog, 'uCoupling'),
      audioEnergy: gl.getUniformLocation(prog, 'uAudioEnergy'),
      yaw: gl.getUniformLocation(prog, 'uYaw'),
      pitch: gl.getUniformLocation(prog, 'uPitch'),
      zoom: gl.getUniformLocation(prog, 'uZoom'),
      aspect: gl.getUniformLocation(prog, 'uAspect'),
      n: gl.getUniformLocation(prog, 'uN'),
      m: gl.getUniformLocation(prog, 'uM'),
      mode: gl.getUniformLocation(prog, 'uMode')
    };

    this.trail = new ArohaTrailBuffer(gl);
  }

  setParticleCount(count) {
    const gl = this.gl;
    this.particleCount = Math.max(10000, Math.min(250000, Math.floor(count)));
    if (!gl || !this.particleVao || !this.particleBuf) return;

    const seeds = new Float32Array(this.particleCount * 4);
    for (let i = 0; i < this.particleCount; i++) {
      const o = i * 4;
      seeds[o]     = Math.random();
      seeds[o + 1] = Math.random();
      seeds[o + 2] = (i % 2 === 0) ? 1.0 : -1.0;
      seeds[o + 3] = Math.random();
    }
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuf);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  applyPreset(preset) {
    if (!preset) return;
    this._targets = {
      twist: preset.twist,
      crest: preset.crest,
      trough: preset.trough,
      decay: preset.decay ?? 0.962
    };
    this.chladniN = preset.n;
    this.chladniM = preset.m;
  }

  cancelPresetMorph() {
    this._targets = null;
  }

  rotateBy(dx, dy) {
    this.targetYaw += dx * 0.006;
    this.targetPitch = Math.max(-1.25, Math.min(1.25, this.targetPitch + dy * 0.006));
  }

  zoomBy(delta) {
    this.targetZoom = Math.max(1.25, Math.min(4.2, this.targetZoom + delta));
  }

  get couplingIndex() {
    const balance = 1.0 - Math.abs(this.crest - this.trough);
    const activeDrive = (!this.audioMuted || this.micActive) ? (0.65 + this.audioEnergy * 0.65) : 0.45;
    return Number((balance * activeDrive * (0.55 + this.twist * 0.22)).toFixed(2));
  }

  initAudio() {
    if (this.audioCtx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();

    this.filterNode = this.audioCtx.createBiquadFilter();
    this.filterNode.type = 'lowpass';
    this.filterNode.frequency.value = 1400;
    this.filterNode.Q.value = 1.2;

    this.masterGain = this.audioCtx.createGain();
    this.masterGain.gain.value = 0.0;

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.82;
    this.fftBins = new Uint8Array(this.analyser.frequencyBinCount);

    this.filterNode.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.audioCtx.destination);

    [1, 2, 3, 4, 5, 6].forEach((harmonic, idx) => {
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = idx === 0 ? 'sine' : (idx % 2 === 0 ? 'triangle' : 'sine');
      osc.frequency.value = this.baseFreq * harmonic;
      gain.gain.value = 0.20 / Math.pow(harmonic, 1.08);
      osc.connect(gain);
      gain.connect(this.filterNode);
      osc.start();
      this.oscBank.push({ osc, gain, harmonic });
    });
  }

  setBaseFrequency(hz) {
    this.baseFreq = Math.max(20, Math.min(2000, hz));
    this._updateOscFrequencies();
  }

  _updateOscFrequencies() {
    if (!this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const eff = this.baseFreq * this.pitchBendRatio;
    this.oscBank.forEach(({ osc, harmonic }) => {
      osc.frequency.setTargetAtTime(eff * harmonic, now, 0.04);
    });
  }

  _updateAudioFilter() {
    if (!this.audioCtx || !this.filterNode) return;
    const now = this.audioCtx.currentTime;
    const cutoff = 320 + this.crest * 2400 - this.trough * 180;
    this.filterNode.frequency.setTargetAtTime(Math.max(140, cutoff), now, 0.08);
  }

  toggleAudio() {
    this.initAudio();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
    this.audioMuted = !this.audioMuted;
    const target = this.audioMuted ? 0.0 : 0.16;
    this.masterGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.08);
    return !this.audioMuted;
  }

  async toggleMicInput() {
    this.initAudio();
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    if (this.micActive) {
      if (this.micSource) {
        try { this.micSource.disconnect(); } catch {}
        this.micSource = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach(t => t.stop());
        this.micStream = null;
      }
      this.micActive = false;
      return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone API unavailable');
    }
    this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.micSource = this.audioCtx.createMediaStreamSource(this.micStream);
    // Route mic ONLY to analyser (never speakers) to prevent acoustic feedback
    this.micSource.connect(this.analyser);
    this.micActive = true;
    return true;
  }

  async initMidi(onStatus) {
    if (!navigator.requestMIDIAccess) {
      if (onStatus) onStatus('Unavailable');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      const bind = () => {
        const inputs = Array.from(access.inputs.values());
        this.midiDeviceName = inputs.length ? inputs.map(i => i.name).join(', ') : 'None';
        inputs.forEach(input => {
          input.onmidimessage = (msg) => {
            const [status, d1, d2] = msg.data;
            const cmd = status & 0xf0;
            const norm = d2 / 127;
            let changed = false;
            if (cmd === 0xb0) {
              this.cancelPresetMorph();
              if (d1 === 1) { this.twist = 0.2 + norm * 2.8; changed = true; }
              if (d1 === 2) { this.crest = norm; changed = true; }
              if (d1 === 3) { this.trough = norm; changed = true; }
              if (d1 === 4) { this.chladniN = Math.max(1, Math.round(1 + norm * 7)); changed = true; }
              if (d1 === 5) { this.chladniM = Math.max(1, Math.round(1 + norm * 7)); changed = true; }
              if (d1 === 6) { this.trailDecay = 0.88 + norm * 0.105; changed = true; }
            } else if (cmd === 0x90 && d2 > 0) {
              const hz = 440 * Math.pow(2, (d1 - 69) / 12);
              this.setBaseFrequency(hz / 2);
              changed = true;
            } else if (cmd === 0xe0) {
              const bend = ((d2 << 7) | d1) - 8192;
              this.pitchBendRatio = Math.pow(2, (bend / 8192) * (2 / 12));
              this._updateOscFrequencies();
              changed = true;
            }
            if (changed && this.onMidiChange) this.onMidiChange();
          };
        });
        if (onStatus) onStatus(this.midiDeviceName);
      };
      bind();
      access.onstatechange = bind;
    } catch {
      if (onStatus) onStatus('Denied');
    }
  }

  _sampleAudioEnergy() {
    if (!this.analyser || !this.fftBins || (this.audioMuted && !this.micActive)) {
      this.audioEnergy *= 0.92;
      return;
    }
    this.analyser.getByteFrequencyData(this.fftBins);
    let sum = 0;
    const count = Math.min(48, this.fftBins.length);
    for (let i = 0; i < count; i++) sum += this.fftBins[i];
    const instant = (sum / (count * 255));
    this.audioEnergy = this.audioEnergy * 0.78 + instant * 0.22;
  }

  _drawParticles(aspect) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(this.prog);
    gl.uniform1f(this.u.time, this._simTime);
    gl.uniform1f(this.u.twist, this.twist);
    gl.uniform1f(this.u.crest, this.crest);
    gl.uniform1f(this.u.trough, this.trough);
    gl.uniform1f(this.u.coupling, this.couplingIndex);
    gl.uniform1f(this.u.audioEnergy, this.audioEnergy);
    gl.uniform1f(this.u.yaw, this.yaw);
    gl.uniform1f(this.u.pitch, this.pitch);
    gl.uniform1f(this.u.zoom, this.zoom);
    gl.uniform1f(this.u.aspect, aspect);
    gl.uniform1i(this.u.n, this.chladniN);
    gl.uniform1i(this.u.m, this.chladniM);
    gl.uniform1i(this.u.mode, this.mode === 'scientific' ? 0 : 1);

    gl.bindVertexArray(this.particleVao);
    gl.drawArrays(gl.POINTS, 0, this.particleCount);
    gl.bindVertexArray(null);
  }

  render() {
    const gl = this.gl;
    if (!gl || !this.prog) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastNow) * 0.001));
    this._lastNow = now;
    if (!this.paused) this._simTime += dt;

    this._fpsFrames++;
    if (now - this._fpsStamp >= 500) {
      this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsStamp));
      this._fpsFrames = 0;
      this._fpsStamp = now;
    }

    // Smooth chapter preset interpolation
    if (this._targets) {
      const k = Math.min(1, dt * 3.5);
      this.twist += (this._targets.twist - this.twist) * k;
      this.crest += (this._targets.crest - this.crest) * k;
      this.trough += (this._targets.trough - this.trough) * k;
      this.trailDecay += (this._targets.decay - this.trailDecay) * k;
    }

    // Smooth orbit & gentle drift-back when user releases camera
    if (!this.isDragging) {
      this.targetYaw *= Math.pow(0.86, dt * 60 * 0.08);
      this.targetPitch += (0.18 - this.targetPitch) * Math.min(1, dt * 0.65);
    }
    this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 8.0);
    this.pitch += (this.targetPitch - this.pitch) * Math.min(1, dt * 8.0);
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 8.0);

    this._sampleAudioEnergy();
    this._updateAudioFilter();

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const aspect = w / h;
    this.trail.resize(w, h);

    if (this.trail.isReady) {
      const dynDecay = Math.max(0.85, Math.min(0.988, this.trailDecay - this.audioEnergy * 0.02));
      const writeIdx = this.trail.beginDecayPass(dynDecay);
      this.trail.bindWriteTarget(writeIdx);
      this._drawParticles(aspect);
      this.trail.presentToScreen(writeIdx);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.02, 0.03, 0.05, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this._drawParticles(aspect);
    }
  }

  probeFrame() {
    this.render();
    const gl = this.gl;
    if (!gl) return { hasWebGL2: false };
    const w = this.canvas.width;
    const h = this.canvas.height;
    const box = 32;
    const x = Math.max(0, Math.floor((w - box) / 2));
    const y = Math.max(0, Math.floor((h - box) / 2));
    const pixels = new Uint8Array(box * box * 4);
    gl.readPixels(x, y, box, box, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let maxLuma = 0;
    let avgLuma = 0;
    const n = box * box;
    for (let i = 0; i < pixels.length; i += 4) {
      const l = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
      if (l > maxLuma) maxLuma = l;
      avgLuma += l;
    }
    return {
      hasWebGL2: true,
      trailReady: Boolean(this.trail && this.trail.isReady),
      width: w,
      height: h,
      particleCount: this.particleCount,
      glError: gl.getError(),
      maxCenterLuma: Number(maxLuma.toFixed(1)),
      avgCenterLuma: Number((avgLuma / n).toFixed(2)),
      yaw: Number(this.yaw.toFixed(3)),
      renderer: gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION)
    };
  }
}