// AROHA Web Serial Phase-Control Bridge for 40 kHz Arduino TinyLev
// Includes bead-safe angular slew limiter + non-blocking 0x04 ping ACK parser
const SYNC_BYTE = 0xAA;
const ACK_SYNC_BYTE = 0x55;
const CMD_SET_PHASE = 0x01;
const CMD_SET_ENABLE = 0x02;
const CMD_STEP_PHASE = 0x03;
const CMD_PING = 0x04;

export class ArohaTinyLevBridge {
  constructor() {
    this.port = null;
    this.writer = null;
    this.reader = null;
    this._reading = false;
    this._readLoopPromise = null;
    this._rxBuf = [];
    this._pendingPings = [];
    this._nextNonce = 0x40;

    this.connected = false;
    this.driveEnabled = false;
    this.midiLinked = true;
    this.phaseDeg = 0;
    this.targetPhaseDeg = 0;
    this.slewEnabled = true;
    this.maxPhaseRateDegPerSec = 180; // Safe starting ramp for ~2mm EPS foam beads
    this._slewTimer = null;
    this._lastSlewMs = 0;

    this.txCount = 0;
    this.rxAckCount = 0;
    this.lastPacket = null;
    this.lastAck = null;
    this._lastSendMs = 0;
    this._mockSink = null;

    this.onStatus = null;
    this.onAck = null;

    if (this.isSupported && navigator.serial.addEventListener) {
      navigator.serial.addEventListener('disconnect', (ev) => {
        if (this.port && ev.target === this.port) {
          this._teardownLocal('USB disconnected');
        }
      });
    }
  }

  get isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  _emit(msg) {
    if (this.onStatus) this.onStatus(msg, this.getSnapshot());
  }

  getSnapshot() {
    return {
      supported: this.isSupported,
      connected: this.connected,
      mockMode: Boolean(this._mockSink),
      driveEnabled: this.driveEnabled,
      midiLinked: this.midiLinked,
      slewEnabled: this.slewEnabled,
      maxPhaseRateDegPerSec: this.maxPhaseRateDegPerSec,
      phaseDeg: Number(this.phaseDeg.toFixed(1)),
      targetPhaseDeg: Number(this.targetPhaseDeg.toFixed(1)),
      txCount: this.txCount,
      rxAckCount: this.rxAckCount,
      lastPacket: this.lastPacket ? Array.from(this.lastPacket) : null,
      lastAck: this.lastAck ? { ...this.lastAck } : null
    };
  }

  attachMockTransport(onPacket) {
    this._mockSink = onPacket || (() => {});
    this._rxBuf = [];
    this.connected = true;
    this._emit('Mock Serial Ready');
  }

  detachMockTransport() {
    this.stopSlew();
    this._mockSink = null;
    this._rejectPendingPings('Mock transport detached');
    this._rxBuf = [];
    this.connected = Boolean(this.writer);
    this._emit(this.connected ? 'Connected' : 'Disconnected');
  }

  feedMockRxBytes(bytes) {
    if (!bytes || !bytes.length) return;
    this._consumeRxBytes(bytes);
  }

  async connect(baudRate = 115200) {
    if (!this.isSupported) {
      throw new Error('Web Serial unavailable (use Chrome/Edge on localhost or HTTPS)');
    }
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    this.port = port;
    this.writer = port.writable ? port.writable.getWriter() : null;
    this._rxBuf = [];
    this.connected = true;
    this._startReadLoop();
    this._emit(`Connected @ ${baudRate} baud`);
    await this.setEnabled(false);
    await this.setPhaseDeg(this.phaseDeg, true);
    return true;
  }

  _startReadLoop() {
    if (!this.port || !this.port.readable || this._reading) return;
    this._reading = true;
    this._readLoopPromise = (async () => {
      while (this._reading && this.port && this.port.readable) {
        let reader = null;
        try {
          reader = this.port.readable.getReader();
          this.reader = reader;
          while (this._reading) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && value.length) this._consumeRxBytes(value);
          }
        } catch (err) {
          if (this._reading) {
            this._emit(`RX error: ${err.message || 'read interrupted'}`);
          }
          break;
        } finally {
          if (reader) {
            try { reader.releaseLock(); } catch {}
          }
          if (this.reader === reader) this.reader = null;
        }
      }
      this._reading = false;
    })();
  }

  _consumeRxBytes(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      this._rxBuf.push(chunk[i] & 0xFF);
    }
    if (this._rxBuf.length > 128) {
      this._rxBuf = this._rxBuf.slice(-64);
    }
    while (this._rxBuf.length >= 2) {
      if (this._rxBuf[0] !== ACK_SYNC_BYTE) {
        this._rxBuf.shift();
        continue;
      }
      if (this._rxBuf[1] !== CMD_PING) {
        this._rxBuf.shift();
        continue;
      }
      if (this._rxBuf.length < 5) break;
      const frame = this._rxBuf.splice(0, 5);
      this._handleAckFrame(frame);
    }
  }

  _handleAckFrame(frame) {
    const [, cmd, nonce, enabledRaw, phaseByte] = frame;
    const now = performance.now();
    this.rxAckCount++;

    const idx = this._pendingPings.findIndex((p) => p.nonce === nonce);
    let pending = null;
    let latencyMs = null;
    if (idx !== -1) {
      pending = this._pendingPings.splice(idx, 1)[0];
      clearTimeout(pending.timer);
      latencyMs = Math.max(0, Math.round(now - pending.sentAt));
    }

    const ack = {
      cmd,
      nonce,
      enabled: enabledRaw ? 1 : 0,
      phaseByte,
      phaseDeg: Number(((phaseByte * 360) / 256).toFixed(1)),
      latencyMs,
      raw: frame
    };
    this.lastAck = ack;

    if (this.onAck) this.onAck(ack);
    const hex = nonce.toString(16).toUpperCase().padStart(2, '0');
    this._emit(`ACK 0x${hex}${latencyMs !== null ? ` (${latencyMs}ms)` : ''}`);
    if (pending) pending.resolve(ack);
  }

  _rejectPendingPings(reason) {
    while (this._pendingPings.length > 0) {
      const p = this._pendingPings.shift();
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
  }

  stopSlew() {
    if (this._slewTimer !== null) {
      clearInterval(this._slewTimer);
      this._slewTimer = null;
    }
  }

  async disconnect() {
    this.stopSlew();
    if (this._mockSink) {
      this.detachMockTransport();
      return;
    }
    if (!this.port) return;
    try { await this.setEnabled(false); } catch {}
    this._reading = false;
    this._rejectPendingPings('Serial port disconnected');
    if (this.reader) {
      try { await this.reader.cancel(); } catch {}
    }
    if (this._readLoopPromise) {
      try { await this._readLoopPromise; } catch {}
      this._readLoopPromise = null;
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
        this.writer = null;
      }
    } catch {}
    try { await this.port.close(); } catch {}
    this._teardownLocal('Disconnected');
  }

  _teardownLocal(reason) {
    this.stopSlew();
    this._reading = false;
    this._rejectPendingPings(reason);
    this.port = null;
    this.writer = null;
    this.reader = null;
    this._rxBuf = [];
    this.connected = false;
    this.driveEnabled = false;
    this._emit(reason);
  }

  async _sendFrame(cmd, val) {
    const packet = new Uint8Array([SYNC_BYTE, cmd & 0xFF, val & 0xFF]);
    this.lastPacket = packet;
    if (this._mockSink) {
      this.txCount++;
      this._mockSink(packet);
      return true;
    }
    if (!this.connected || !this.writer) return false;
    await this.writer.write(packet);
    this.txCount++;
    return true;
  }

  async setEnabled(enabled) {
    this.driveEnabled = Boolean(enabled);
    if (!this.driveEnabled) this.stopSlew();
    await this._sendFrame(CMD_SET_ENABLE, this.driveEnabled ? 1 : 0);
    this._emit(this.driveEnabled ? '40 kHz Active' : 'Standby');
  }

  // Immediate absolute phase jump (cancels any active slew ramp)
  async setPhaseDeg(deg, force = false) {
    this.stopSlew();
    const wrapped = ((Number(deg) % 360) + 360) % 360;
    this.phaseDeg = wrapped;
    this.targetPhaseDeg = wrapped;
    const now = performance.now();
    if (!force && (now - this._lastSendMs) < 16) return false;
    this._lastSendMs = now;
    const phaseByte = Math.min(255, Math.round((wrapped / 360) * 256) % 256);
    await this._sendFrame(CMD_SET_PHASE, phaseByte);
    this._emit(`Phase ${wrapped.toFixed(1)} deg`);
    return true;
  }

  // Bead-safe rate-limited phase ramp along shortest angular path
  setTargetPhaseDeg(deg) {
    const wrapped = ((Number(deg) % 360) + 360) % 360;
    this.targetPhaseDeg = wrapped;
    if (!this.slewEnabled || this.maxPhaseRateDegPerSec <= 0) {
      this.setPhaseDeg(wrapped, false).catch(() => {});
      return;
    }
    if (this._slewTimer !== null) return;
    this._lastSlewMs = performance.now();
    this._slewTimer = setInterval(() => {
      if (!this.connected) {
        this.stopSlew();
        return;
      }
      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.005, (now - this._lastSlewMs) * 0.001));
      this._lastSlewMs = now;

      const diff = ((this.targetPhaseDeg - this.phaseDeg + 540) % 360) - 180;
      const maxStep = this.maxPhaseRateDegPerSec * dt;
      let nextDeg;
      let done = false;
      if (Math.abs(diff) <= maxStep) {
        nextDeg = this.targetPhaseDeg;
        done = true;
      } else {
        nextDeg = (((this.phaseDeg + Math.sign(diff) * maxStep) % 360) + 360) % 360;
      }

      this.phaseDeg = nextDeg;
      const phaseByte = Math.min(255, Math.round((nextDeg / 360) * 256) % 256);
      this._sendFrame(CMD_SET_PHASE, phaseByte).catch(() => {});
      this._emit(`Ramp ${nextDeg.toFixed(1)} -> ${this.targetPhaseDeg.toFixed(0)} deg`);
      if (done) this.stopSlew();
    }, 20);
  }

  async stepPhase(deltaTicks) {
    this.stopSlew();
    const clamped = Math.max(-127, Math.min(127, Math.round(deltaTicks)));
    this.phaseDeg = (((this.phaseDeg + (clamped * 360) / 400) % 360) + 360) % 360;
    this.targetPhaseDeg = this.phaseDeg;
    await this._sendFrame(CMD_STEP_PHASE, clamped + 128);
    this._emit(`Step ${clamped >= 0 ? '+' : ''}${clamped}`);
    return true;
  }

  ping(nonce = null, timeoutMs = 1000) {
    if (!this.connected) {
      return Promise.reject(new Error('TinyLev not connected'));
    }
    const n = (nonce === null || nonce === undefined)
      ? ((this._nextNonce = (this._nextNonce + 1) & 0xFF) || 1)
      : (Number(nonce) & 0xFF);
    const hex = n.toString(16).toUpperCase().padStart(2, '0');

    return new Promise((resolve, reject) => {
      const entry = {
        nonce: n,
        sentAt: performance.now(),
        resolve,
        reject,
        timer: setTimeout(() => {
          const i = this._pendingPings.indexOf(entry);
          if (i !== -1) this._pendingPings.splice(i, 1);
          reject(new Error(`Ping timeout after ${timeoutMs}ms (nonce 0x${hex})`));
        }, timeoutMs)
      };
      this._pendingPings.push(entry);

      this._sendFrame(CMD_PING, n).catch((err) => {
        const i = this._pendingPings.indexOf(entry);
        if (i !== -1) this._pendingPings.splice(i, 1);
        clearTimeout(entry.timer);
        reject(err);
      });
    });
  }

  syncFromMidi(note, twist = 0, pitchBendRatio = 1.0) {
    if (!this.midiLinked) return;
    const pcDeg = (((note % 12) + 12) % 12) * 30;
    const bendDeg = (pitchBendRatio - 1.0) * 180;
    const twistDeg = twist * 40;
    this.setTargetPhaseDeg(pcDeg + bendDeg + twistDeg);
  }
}