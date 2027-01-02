// AROHA Web Serial Phase-Control Bridge for 40 kHz Arduino TinyLev
const SYNC_BYTE = 0xAA;
const CMD_SET_PHASE = 0x01;
const CMD_SET_ENABLE = 0x02;
const CMD_STEP_PHASE = 0x03;

export class ArohaTinyLevBridge {
  constructor() {
    this.port = null;
    this.writer = null;
    this.connected = false;
    this.driveEnabled = false;
    this.midiLinked = true;
    this.phaseDeg = 0;
    this.txCount = 0;
    this.lastPacket = null;
    this._lastSendMs = 0;
    this._mockSink = null;
    this.onStatus = null;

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
      phaseDeg: Number(this.phaseDeg.toFixed(1)),
      txCount: this.txCount,
      lastPacket: this.lastPacket ? Array.from(this.lastPacket) : null
    };
  }

  attachMockTransport(onPacket) {
    this._mockSink = onPacket || (() => {});
    this.connected = true;
    this._emit('Mock Serial Ready');
  }

  detachMockTransport() {
    this._mockSink = null;
    this.connected = Boolean(this.writer);
    this._emit(this.connected ? 'Connected' : 'Disconnected');
  }

  async connect(baudRate = 115200) {
    if (!this.isSupported) {
      throw new Error('Web Serial unavailable (use Chrome/Edge on localhost or HTTPS)');
    }
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    this.port = port;
    this.writer = port.writable.getWriter();
    this.connected = true;
    this._emit(`Connected @ ${baudRate} baud`);
    // Sync initial safe standby + current phase
    await this.setEnabled(false);
    await this.setPhaseDeg(this.phaseDeg, true);
    return true;
  }

  async disconnect() {
    if (this._mockSink) {
      this.detachMockTransport();
      return;
    }
    if (!this.port) return;
    try {
      await this.setEnabled(false);
    } catch {}
    try {
      if (this.writer) {
        this.writer.releaseLock();
        this.writer = null;
      }
    } catch {}
    try {
      await this.port.close();
    } catch {}
    this._teardownLocal('Disconnected');
  }

  _teardownLocal(reason) {
    this.port = null;
    this.writer = null;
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
    await this._sendFrame(CMD_SET_ENABLE, this.driveEnabled ? 1 : 0);
    this._emit(this.driveEnabled ? '40 kHz Active' : 'Standby');
  }

  async setPhaseDeg(deg, force = false) {
    const wrapped = ((Number(deg) % 360) + 360) % 360;
    this.phaseDeg = wrapped;
    const now = performance.now();
    if (!force && (now - this._lastSendMs) < 16) return false;
    this._lastSendMs = now;
    const phaseByte = Math.min(255, Math.round((wrapped / 360) * 256) % 256);
    await this._sendFrame(CMD_SET_PHASE, phaseByte);
    this._emit(`Phase ${wrapped.toFixed(1)} deg`);
    return true;
  }

  async stepPhase(deltaTicks) {
    const clamped = Math.max(-127, Math.min(127, Math.round(deltaTicks)));
    this.phaseDeg = (((this.phaseDeg + (clamped * 360) / 400) % 360) + 360) % 360;
    await this._sendFrame(CMD_STEP_PHASE, clamped + 128);
    this._emit(`Step ${clamped >= 0 ? '+' : ''}${clamped}`);
    return true;
  }

  // Maps MIDI note + pitch bend + helical twist into 0..360 phase angle
  syncFromMidi(note, twist = 0, pitchBendRatio = 1.0) {
    if (!this.midiLinked) return;
    const pcDeg = (((note % 12) + 12) % 12) * 30;
    const bendDeg = (pitchBendRatio - 1.0) * 180;
    const twistDeg = twist * 40;
    this.setPhaseDeg(pcDeg + bendDeg + twistDeg, false).catch(() => {});
  }
}