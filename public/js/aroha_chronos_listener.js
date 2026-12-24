// AROHA Chronos Listener & Regime Timeline Panel for relational_explorer.html
// Subscribes to CHRONOS_TICK and PUNA_CHRONOS_TRANSITION via BroadcastChannel('aroha_matrix_sync')
// and polls FastAPI :8000 /api/v1/puna/chronos/verify for signed ExternalCheckpoint status.

const CHANNEL_NAME = 'aroha_matrix_sync';
const TICK_STORAGE_KEY = 'aroha_chronos_state_v1';
const LEDGER_STORAGE_KEY = 'aroha_puna_chronos_ledger_v1';
const API_BASE = `${window.location.protocol}//${window.location.hostname}:8000/api/v1/puna/chronos`;

const MAX_TIMELINE_ROWS = 12;

class ArohaChronosTimelineController {
  constructor() {
    this.entries = [];
    this.lastVerify = null;
    this.verifyTimer = null;

    this.mountPanel();
    this.hydrateFromStorage();
    this.bindChannels();
    this.refreshVerify();
    this.verifyTimer = window.setInterval(() => this.refreshVerify(), 10000);
  }

  mountPanel() {
    if (document.getElementById('aroha-chronos-rx-panel')) return;

    const panel = document.createElement('aside');
    panel.id = 'aroha-chronos-rx-panel';
    panel.style.cssText = [
      'position:fixed', 'left:12px', 'bottom:12px', 'z-index:9999',
      'background:rgba(10,14,22,0.90)', 'color:#e6eef8', 'font:11px/1.4 monospace',
      'border:1px solid rgba(110,180,255,0.38)', 'border-radius:8px', 'padding:8px 10px',
      'width:330px', 'max-height:320px', 'display:flex', 'flex-direction:column',
      'backdrop-filter:blur(6px)'
    ].join(';');

    const btnStyle = 'background:none;border:1px solid #456;color:#cfe7ff;border-radius:4px;cursor:pointer;font:10px monospace;padding:1px 6px;';

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <strong>CHRONOS REGIME TIMELINE</strong>
        <div style="display:flex;gap:4px;">
          <button id="ac-rx-verify-btn" type="button" style="${btnStyle}">Verify</button>
          <button id="ac-rx-cp-btn" type="button" style="${btnStyle}">Sign CP</button>
          <button id="ac-rx-toggle-btn" type="button" style="${btnStyle}">-</button>
        </div>
      </div>
      <div id="aroha-chronos-rx-badge" style="color:#9fd3ff;margin-bottom:4px;">CHRONOS RX: waiting for chladni_live...</div>
      <div id="ac-rx-body">
        <div id="ac-rx-checkpoint-bar" style="padding:4px 6px;border-radius:4px;background:rgba(255,255,255,0.05);margin-bottom:6px;color:#b8f2c2;">
          CHECKPOINT: querying :8000/verify...
        </div>
        <div id="aroha-chronos-timeline-list" style="overflow-y:auto;max-height:190px;display:flex;flex-direction:column;gap:4px;"></div>
      </div>
    `;

    document.body.appendChild(panel);

    const bodyEl = panel.querySelector('#ac-rx-body');
    const toggleBtn = panel.querySelector('#ac-rx-toggle-btn');
    toggleBtn.addEventListener('click', () => {
      const hidden = bodyEl.style.display === 'none';
      bodyEl.style.display = hidden ? 'block' : 'none';
      toggleBtn.textContent = hidden ? '-' : '+';
    });

    panel.querySelector('#ac-rx-verify-btn').addEventListener('click', () => this.refreshVerify());
    panel.querySelector('#ac-rx-cp-btn').addEventListener('click', () => this.signCheckpoint('explorer-ui'));
  }

  handleTick(msg) {
    if (!msg || msg.type !== 'CHRONOS_TICK') return;
    window.__AROHA_CHRONOS_REMOTE__ = msg;
    window.dispatchEvent(new CustomEvent('aroha:chronos-tick', { detail: msg }));

    const badge = document.getElementById('aroha-chronos-rx-badge');
    if (badge) {
      badge.textContent =
        `CHRONOS RX | V=${Number(msg.interferenceVisibility).toFixed(3)} | ` +
        `dTau=${Number(msg.deltaTau).toFixed(3)}s | ` +
        `Beat=${Number(msg.acousticBeatHz).toFixed(2)}Hz`;
    }
  }

  pushTransition(entry) {
    if (!entry || !entry.toRegime) return;
    const dedupeKey = `${entry.seq}:${entry.entryHash || entry.timestampIso}`;
    if (this.entries.some((e) => `${e.seq}:${e.entryHash || e.timestampIso}` === dedupeKey)) {
      return;
    }
    this.entries.push(entry);
    if (this.entries.length > 100) {
      this.entries = this.entries.slice(-100);
    }
    this.renderTimeline();
    window.dispatchEvent(new CustomEvent('aroha:chronos-timeline-entry', { detail: entry }));
  }

  renderTimeline() {
    const list = document.getElementById('aroha-chronos-timeline-list');
    if (!list) return;
    list.innerHTML = '';

    const recent = this.entries.slice(-MAX_TIMELINE_ROWS).reverse();
    if (recent.length === 0) {
      const empty = document.createElement('div');
      empty.style.color = '#8fa6bf';
      empty.textContent = 'No Puna regime transitions logged yet.';
      list.appendChild(empty);
      return;
    }

    for (const e of recent) {
      const row = document.createElement('div');
      const rejected = e.guardStatus === 'REJECTED';
      row.style.cssText = [
        'padding:4px 6px',
        'border-left:3px solid ' + (rejected ? '#ff6b6b' : '#4ea8de'),
        'background:rgba(255,255,255,0.04)',
        'border-radius:3px'
      ].join(';');

      const hashShort = e.entryHash ? String(e.entryHash).slice(0, 8) : '--------';
      const overlap = Array.isArray(e.activeRegimes) && e.activeRegimes.length > 0
        ? e.activeRegimes.join(' + ')
        : e.toRegime;

      row.textContent = `#${e.seq ?? '?'} ${e.fromRegime} -> ${e.toRegime} [${e.guardStatus || 'OK'} | ${hashShort}] (${overlap})`;
      list.appendChild(row);
    }
  }

  async refreshVerify() {
    const bar = document.getElementById('ac-rx-checkpoint-bar');
    const urls = [`${API_BASE}/verify`, `${window.location.origin}/api/v1/puna/chronos/verify`];
    let lastErr = null;
    try {
      let data = null;
      for (const u of urls) {
        try {
          const res = await fetch(u, { method: 'GET', mode: 'cors' });
          if (!res.ok) throw new Error(`HTTP ${res.status} @ ${u}`);
          data = await res.json();
          break;
        } catch (inner) {
          lastErr = inner;
        }
      }
      if (!data) throw (lastErr || new Error('No verify endpoint responded'));
      this.lastVerify = data;
      this.lastVerifyError = null;
      if (bar) {
        const valid = Boolean(data.ledgerValid && data.checkpointsValid);
        bar.style.color = valid ? '#b8f2c2' : '#ff8a8a';
        const head = data.headHash ? String(data.headHash).slice(0, 12) : 'none';
        bar.textContent =
          `PUNA ${valid ? 'VERIFIED' : 'ALERT'} | ` +
          `Recs=${data.recordCount} | CPs=${data.checkpointCount} | Head=${head}`;
      }
      return data;
    } catch (err) {
      this.lastVerifyError = String(err && err.message ? err.message : err);
      if (bar) {
        bar.style.color = '#ffd166';
        bar.textContent = `PUNA OFFLINE (:8000 unreachable: ${err.message})`;
      }
      return null;
    }
  }

  async signCheckpoint(label = 'explorer-ui') {
    try {
      const res = await fetch(`${API_BASE}/checkpoint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, issuer: 'relational_explorer' })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const cp = await res.json();
      await this.refreshVerify();
      return cp;
    } catch (_) {
      return null;
    }
  }

  hydrateFromStorage() {
    try {
      const cachedTick = localStorage.getItem(TICK_STORAGE_KEY);
      if (cachedTick) this.handleTick(JSON.parse(cachedTick));
    } catch (_) {}

    try {
      const cachedLedger = localStorage.getItem(LEDGER_STORAGE_KEY);
      if (cachedLedger) {
        const parsed = JSON.parse(cachedLedger);
        if (Array.isArray(parsed)) {
          this.entries = parsed;
        }
      }
    } catch (_) {}

    this.renderTimeline();
  }

  bindChannels() {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.addEventListener('message', (ev) => {
        const data = ev.data;
        if (!data) return;
        if (data.type === 'CHRONOS_TICK') {
          this.handleTick(data);
        } else if (data.type === 'PUNA_CHRONOS_TRANSITION' && data.entry) {
          this.pushTransition(data.entry);
          this.refreshVerify();
        }
      });
    }

    window.addEventListener('storage', (ev) => {
      if (ev.key === TICK_STORAGE_KEY && ev.newValue) {
        try { this.handleTick(JSON.parse(ev.newValue)); } catch (_) {}
      } else if (ev.key === LEDGER_STORAGE_KEY && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (Array.isArray(parsed)) {
            this.entries = parsed;
            this.renderTimeline();
          }
        } catch (_) {}
      }
    });
  }
}

window.__AROHA_CHRONOS_TIMELINE__ = new ArohaChronosTimelineController();