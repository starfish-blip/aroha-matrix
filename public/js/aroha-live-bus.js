// Offline cross-tab sync bus linking aroha_sound_object.html <-> aroha_journey.html
export class ArohaLiveBus {
  constructor(channelName = 'aroha_live_bus') {
    this.channelName = channelName;
    this.channel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel(channelName) : null;
    this._lastPubMs = 0;
  }

  publish(type, payload = {}, minIntervalMs = 0) {
    if (!this.channel) return false;
    const now = performance.now();
    if (minIntervalMs > 0 && (now - this._lastPubMs) < minIntervalMs) return false;
    this._lastPubMs = now;
    try {
      this.channel.postMessage({ type, payload, ts: Date.now() });
      return true;
    } catch {
      return false;
    }
  }

  subscribe(handler) {
    if (!this.channel || typeof handler !== 'function') return () => {};
    const listener = (ev) => {
      if (ev && ev.data && ev.data.type) handler(ev.data);
    };
    this.channel.addEventListener('message', listener);
    return () => this.channel.removeEventListener('message', listener);
  }

  close() {
    if (this.channel) {
      try { this.channel.close(); } catch {}
      this.channel = null;
    }
  }
}