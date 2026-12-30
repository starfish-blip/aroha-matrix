(function (global) {
  'use strict';

  function ArohaMicFFT(options) {
    this.opts = options || {};
    this.datumHz = this.opts.datumHz || 408.3;
    this.fftSize = this.opts.fftSize || 2048;
    this.noiseGate = typeof this.opts.noiseGate === 'number' ? this.opts.noiseGate : 0.015;
    this.sensitivity = typeof this.opts.sensitivity === 'number' ? this.opts.sensitivity : 1.0;
    this.octaveFold = this.opts.octaveFold !== false;

    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.timeBuf = null;
    this.freqBuf = null;
    this.active = false;
    this.rafId = null;

    this.smoothBreath = 0.25;
    this.smoothPitch = 0;
    this.pitchHistory = [];
    this.lastEmitMs = 0;
    this.onFrame = this.opts.onFrame || function () {};
  }

  ArohaMicFFT.prototype.setConfig = function (cfg) {
    if (typeof cfg.noiseGate === 'number') this.noiseGate = cfg.noiseGate;
    if (typeof cfg.sensitivity === 'number') this.sensitivity = cfg.sensitivity;
    if (typeof cfg.octaveFold === 'boolean') this.octaveFold = cfg.octaveFold;
  };

  // YIN cumulative mean normalized difference pitch estimator (75 Hz - 580 Hz vocal band)
  ArohaMicFFT.prototype._detectPitchYIN = function (buf, sampleRate) {
    var halfLen = Math.floor(buf.length / 2);
    var minTau = Math.max(2, Math.floor(sampleRate / 580));
    var maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / 75));
    if (maxTau <= minTau) return 0;

    var diff = new Float32Array(maxTau + 1);
    var cmnd = new Float32Array(maxTau + 1);
    var runningSum = 0;
    var tau, i, d;

    cmnd[0] = 1.0;
    for (tau = 1; tau <= maxTau; tau++) {
      var sum = 0;
      for (i = 0; i < halfLen; i++) {
        d = buf[i] - buf[i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmnd[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1.0;
    }

    var threshold = 0.16;
    var bestTau = -1;
    for (tau = minTau; tau < maxTau; tau++) {
      if (cmnd[tau] < threshold) {
        while (tau + 1 < maxTau && cmnd[tau + 1] < cmnd[tau]) {
          tau++;
        }
        bestTau = tau;
        break;
      }
    }

    if (bestTau < 0) return 0;

    // Parabolic interpolation around bestTau for sub-Hz precision
    var x0 = bestTau > minTau ? cmnd[bestTau - 1] : cmnd[bestTau];
    var x1 = cmnd[bestTau];
    var x2 = bestTau < maxTau ? cmnd[bestTau + 1] : cmnd[bestTau];
    var denom = 2 * (x0 - 2 * x1 + x2);
    var shift = denom !== 0 ? (x0 - x2) / denom : 0;
    var refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));

    return refinedTau > 0 ? (sampleRate / refinedTau) : 0;
  };

  ArohaMicFFT.prototype._foldToDatumBand = function (hz) {
    if (!hz || hz <= 0) return 0;
    var lowBound = this.datumHz * 0.7071;   // -0.5 octave (~288.7 Hz)
    var highBound = this.datumHz * 1.4142;  // +0.5 octave (~577.4 Hz)
    var f = hz;
    while (f < lowBound) f *= 2.0;
    while (f > highBound) f *= 0.5;
    return f;
  };

  ArohaMicFFT.prototype._calcPitchDrift = function (hz) {
    if (hz > 0) {
      this.pitchHistory.push(hz);
      if (this.pitchHistory.length > 12) this.pitchHistory.shift();
    } else if (this.pitchHistory.length > 0) {
      this.pitchHistory.shift();
    }
    if (this.pitchHistory.length < 3) return 0;
    var mean = 0, i;
    for (i = 0; i < this.pitchHistory.length; i++) mean += this.pitchHistory[i];
    mean /= this.pitchHistory.length;

    var variance = 0;
    for (i = 0; i < this.pitchHistory.length; i++) {
      var delta = this.pitchHistory[i] - mean;
      variance += delta * delta;
    }
    return Math.min(5.0, Math.sqrt(variance / this.pitchHistory.length));
  };

  ArohaMicFFT.prototype.start = function () {
    var self = this;
    if (self.active) return Promise.resolve();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error('getUserMedia unavailable (use http://localhost:8080 or HTTPS).'));
    }

    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    }).then(function (stream) {
      self.stream = stream;
      self.ctx = new (window.AudioContext || window.webkitAudioContext)();
      self.source = self.ctx.createMediaStreamSource(stream);
      self.analyser = self.ctx.createAnalyser();
      self.analyser.fftSize = self.fftSize;
      self.analyser.smoothingTimeConstant = 0.65;
      self.source.connect(self.analyser);

      self.timeBuf = new Float32Array(self.analyser.fftSize);
      self.freqBuf = new Uint8Array(self.analyser.frequencyBinCount);
      self.active = true;
      self.pitchHistory = [];
      self._loop();
    });
  };

  ArohaMicFFT.prototype._loop = function () {
    var self = this;
    if (!self.active) return;

    self.analyser.getFloatTimeDomainData(self.timeBuf);
    self.analyser.getByteFrequencyData(self.freqBuf);

    // RMS breath amplitude
    var sumSq = 0;
    for (var i = 0; i < self.timeBuf.length; i++) {
      sumSq += self.timeBuf[i] * self.timeBuf[i];
    }
    var rms = Math.sqrt(sumSq / self.timeBuf.length);
    var gated = rms >= self.noiseGate;

    // Map RMS into rngBreath range [0.20, 2.00]
    var targetBreath = gated
      ? Math.min(2.0, 0.25 + (rms - self.noiseGate) * 14.0 * self.sensitivity)
      : 0.22;
    self.smoothBreath = self.smoothBreath * 0.72 + targetBreath * 0.28;

    // Fundamental pitch + spectral centroid
    var rawF0 = gated ? self._detectPitchYIN(self.timeBuf, self.ctx.sampleRate) : 0;
    var carrierHz = 0;
    if (rawF0 > 0) {
      var mapped = self.octaveFold ? self._foldToDatumBand(rawF0) : rawF0;
      self.smoothPitch = self.smoothPitch > 0 ? (self.smoothPitch * 0.65 + mapped * 0.35) : mapped;
      carrierHz = self.smoothPitch;
    } else {
      self.smoothPitch *= 0.92;
      if (self.smoothPitch < 40) self.smoothPitch = 0;
    }

    var driftHz = self._calcPitchDrift(rawF0);

    // Spectral centroid (rough vowel brightness / formant openness indicator)
    var weightedSum = 0, magSum = 0;
    var binHz = self.ctx.sampleRate / self.analyser.fftSize;
    var maxBin = Math.min(self.freqBuf.length, Math.floor(4000 / binHz));
    for (var b = 1; b < maxBin; b++) {
      var mag = self.freqBuf[b];
      weightedSum += mag * (b * binHz);
      magSum += mag;
    }
    var centroidHz = magSum > 0 ? (weightedSum / magSum) : 0;

    var now = performance.now();
    if (now - self.lastEmitMs >= 33) {
      self.lastEmitMs = now;
      self.onFrame({
        rms: rms,
        gated: gated,
        breathGain: Number(self.smoothBreath.toFixed(3)),
        rawF0: Number(rawF0.toFixed(2)),
        carrierHz: Number(carrierHz.toFixed(2)),
        driftHz: Number(driftHz.toFixed(3)),
        centroidHz: Math.round(centroidHz),
        freqBuf: self.freqBuf,
        timeBuf: self.timeBuf
      });
    }

    self.rafId = requestAnimationFrame(function () { self._loop(); });
  };

  ArohaMicFFT.prototype.stop = function () {
    this.active = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    if (this.stream) {
      this.stream.getTracks().forEach(function (t) { t.stop(); });
      this.stream = null;
    }
    if (this.ctx) {
      try { this.ctx.close(); } catch (e) {}
      this.ctx = null;
    }
    this.smoothPitch = 0;
    this.pitchHistory = [];
  };

  global.ArohaMicFFT = ArohaMicFFT;
})(typeof window !== 'undefined' ? window : globalThis);