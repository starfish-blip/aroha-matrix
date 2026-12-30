(function (global) {
  'use strict';

  var NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

  var CHLADNI_MODES = [
    [2, 5], [3, 4], [3, 5], [3, 6],
    [4, 5], [4, 7], [5, 6], [5, 7],
    [5, 8], [6, 7], [6, 9], [7, 8]
  ];

  function ArohaOxygen61MIDI(options) {
    this.opts = options || {};
    this.datumHz = this.opts.datumHz || 408.3;
    this.slewMs = this.opts.slewMs || 45.0;
    this.octaveFold = this.opts.octaveFold !== false;
    this.pitchBendRangeHz = this.opts.pitchBendRangeHz || 12.0;

    this.access = null;
    this.activeInputId = null;
    this.connected = false;
    this.rafId = null;
    this.lastFrameMs = 0;

    this.onPortsChange = this.opts.onPortsChange || function () {};
    this.onNote = this.opts.onNote || function () {};
    this.onSlewTick = this.opts.onSlewTick || function () {};
    this.onToggleView = this.opts.onToggleView || function () {};
    this.onPanic = this.opts.onPanic || function () {};
    this.onCaptureSnapshot = this.opts.onCaptureSnapshot || function () {};
    this.onRawEvent = this.opts.onRawEvent || function () {};

    this.targets = {};
    this.current = {};
    this.dirty = false;

    this.lastNote = null;
    this.lastBaseHz = null;
    this.lastFoldedHz = null;
    this.pitchBendHz = 0;
    this._sustainHigh = false;
    this._panicHigh = false;
    this._recHigh = false;
  }

  ArohaOxygen61MIDI.prototype.setConfig = function (cfg) {
    if (typeof cfg.octaveFold === 'boolean') {
      this.octaveFold = cfg.octaveFold;
      if (this.lastNote !== null) {
        this._emitNoteUpdate(this.lastNote, 100);
      }
    }
  };

  ArohaOxygen61MIDI.prototype._midiToHz = function (note) {
    return 440.0 * Math.pow(2.0, (note - 69) / 12.0);
  };

  ArohaOxygen61MIDI.prototype._foldToDatumBand = function (hz) {
    var low = this.datumHz * 0.7071;
    var high = this.datumHz * 1.4142;
    var f = hz;
    while (f < low) f *= 2.0;
    while (f > high) f *= 0.5;
    return f;
  };

  ArohaOxygen61MIDI.prototype._noteLabel = function (note) {
    var pc = ((note % 12) + 12) % 12;
    var oct = Math.floor(note / 12) - 1;
    return NOTE_NAMES[pc] + oct;
  };

  ArohaOxygen61MIDI.prototype._setTarget = function (key, value) {
    if (typeof this.current[key] !== 'number') {
      this.current[key] = value;
    }
    this.targets[key] = value;
    this.dirty = true;
    this._ensureLoop();
  };

  ArohaOxygen61MIDI.prototype._ensureLoop = function () {
    var self = this;
    if (self.rafId !== null) return;
    self.lastFrameMs = performance.now();
    self.rafId = requestAnimationFrame(function (now) { self._tick(now); });
  };

  ArohaOxygen61MIDI.prototype._tick = function (now) {
    var self = this;
    var dt = Math.max(1.0, Math.min(100.0, now - self.lastFrameMs));
    self.lastFrameMs = now;

    var alpha = 1.0 - Math.exp(-dt / self.slewMs);
    var changed = {};
    var stillMoving = false;

    Object.keys(self.targets).forEach(function (k) {
      var cur = self.current[k];
      var tgt = self.targets[k];
      var diff = tgt - cur;
      if (Math.abs(diff) > 0.0008) {
        self.current[k] = cur + diff * alpha;
        changed[k] = self.current[k];
        stillMoving = true;
      } else if (cur !== tgt) {
        self.current[k] = tgt;
        changed[k] = tgt;
      }
    });

    if (Object.keys(changed).length > 0) {
      self.onSlewTick(changed);
    }

    if (stillMoving) {
      self.rafId = requestAnimationFrame(function (t) { self._tick(t); });
    } else {
      self.rafId = null;
      self.dirty = false;
    }
  };

  ArohaOxygen61MIDI.prototype._emitNoteUpdate = function (note, velocity) {
    var rawHz = this._midiToHz(note);
    var carrierHz = this.octaveFold ? this._foldToDatumBand(rawHz) : rawHz;
    var pc = ((note % 12) + 12) % 12;
    var pair = CHLADNI_MODES[pc];
    this.lastNote = note;
    this.lastBaseHz = rawHz;
    this.lastFoldedHz = carrierHz;

    var finalHz = Math.max(20.0, carrierHz + this.pitchBendHz);
    this.onNote({
      note: note,
      name: this._noteLabel(note),
      velocity: velocity,
      rawHz: Number(rawHz.toFixed(2)),
      carrierHz: Number(finalHz.toFixed(2)),
      bendHz: Number(this.pitchBendHz.toFixed(2)),
      m: pair[0],
      n: pair[1]
    });
  };

  ArohaOxygen61MIDI.prototype._handleMessage = function (ev) {
    var data = ev.data;
    if (!data || data.length < 2) return;
    var status = data[0] & 0xF0;
    var channel = data[0] & 0x0F; // 0-indexed (9 = MIDI Ch 10 Drum Pads)
    var d1 = data[1];
    var d2 = data.length > 2 ? data[2] : 0;

    if (status === 0x90 && d2 > 0) {
      if (channel === 9) {
        this.onCaptureSnapshot('MIDI_PAD_' + d1);
        this.onRawEvent('PAD CH10 note=' + d1 + ' -> SNAPSHOT');
        return;
      }
      this._emitNoteUpdate(d1, d2);
      this.onRawEvent('NOTE ' + this._noteLabel(d1) + ' vel=' + d2);
      return;
    }

    if (status === 0xE0) {
      var val14 = (d2 << 7) | d1;
      var normBend = (val14 - 8192) / 8192.0;
      this.pitchBendHz = normBend * this.pitchBendRangeHz;
      this._setTarget('pitchBendHz', this.pitchBendHz);
      if (this.lastNote !== null) {
        this._emitNoteUpdate(this.lastNote, 100);
      }
      this.onRawEvent('BEND ' + (this.pitchBendHz >= 0 ? '+' : '') + this.pitchBendHz.toFixed(2) + ' Hz');
      return;
    }

    if (status === 0xB0) {
      var norm = d2 / 127.0;
      switch (d1) {
        case 1:
          this._setTarget('phase2', norm * 6.283185);
          break;
        case 73:
          this._setTarget('damping', 0.02 + norm * 0.88);
          break;
        case 75:
          this._setTarget('boundaryMode', norm);
          break;
        case 72:
          this._setTarget('emergentGain', 0.20 + norm * 2.30);
          break;
        case 91:
          this._setTarget('phase1', norm * 6.283185);
          break;
        case 7:
          this._setTarget('masterGain', norm * 0.30);
          break;
        case 64:
          if (d2 >= 64 && !this._sustainHigh) {
            this._sustainHigh = true;
            this.onToggleView();
          } else if (d2 < 64) {
            this._sustainHigh = false;
          }
          break;
        case 116:
          if (d2 >= 64 && !this._panicHigh) {
            this._panicHigh = true;
            this.lastNote = null;
            this.pitchBendHz = 0;
            this.onPanic();
          } else if (d2 < 64) {
            this._panicHigh = false;
          }
          break;
        case 118: // Oxygen 61 Record transport button -> Snapshot capture
          if (d2 >= 64 && !this._recHigh) {
            this._recHigh = true;
            this.onCaptureSnapshot('MIDI_CC118_REC');
          } else if (d2 < 64) {
            this._recHigh = false;
          }
          break;
      }
      this.onRawEvent('CC ' + d1 + ' = ' + d2 + ' (' + (norm * 100).toFixed(0) + '%)');
    }
  };

  ArohaOxygen61MIDI.prototype.listInputs = function () {
    var list = [];
    if (!this.access) return list;
    this.access.inputs.forEach(function (inp) {
      list.push({ id: inp.id, name: inp.name || ('MIDI Input ' + inp.id), state: inp.state });
    });
    return list;
  };

  ArohaOxygen61MIDI.prototype.selectInput = function (id) {
    var self = this;
    if (!self.access) return;
    self.access.inputs.forEach(function (inp) {
      inp.onmidimessage = null;
    });
    var chosen = id ? self.access.inputs.get(id) : null;
    if (!chosen) {
      self.access.inputs.forEach(function (inp) {
        if (!chosen) chosen = inp;
        if (/oxygen|m-audio/i.test(inp.name || '')) chosen = inp;
      });
    }
    if (chosen) {
      self.activeInputId = chosen.id;
      chosen.onmidimessage = function (ev) { self._handleMessage(ev); };
      self.connected = true;
    } else {
      self.activeInputId = null;
      self.connected = false;
    }
    self.onPortsChange(self.listInputs(), self.activeInputId);
  };

  ArohaOxygen61MIDI.prototype.connect = function () {
    var self = this;
    if (!navigator.requestMIDIAccess) {
      return Promise.reject(new Error('Web MIDI unavailable (use Chromium/Edge on http://localhost:8080).'));
    }
    return navigator.requestMIDIAccess({ sysex: false }).then(function (access) {
      self.access = access;
      access.onstatechange = function () {
        self.selectInput(self.activeInputId);
      };
      self.selectInput(null);
      return self.listInputs();
    });
  };

  ArohaOxygen61MIDI.prototype.releasePitchLock = function () {
    this.lastNote = null;
    this.pitchBendHz = 0;
  };

  global.ArohaOxygen61MIDI = ArohaOxygen61MIDI;
})(typeof window !== 'undefined' ? window : globalThis);