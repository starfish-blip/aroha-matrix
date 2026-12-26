// AROHA Chronos -> PunaAccountabilityLedger Regime Transition Bridge
// Logs deterministic transitions across SPECIAL_RELATIVITY, GENERAL_RELATIVITY,
// CONFORMAL_TIME, and QUANTUM_INTERFEROMETRY without modifying the 48-byte UBO.

const STORAGE_KEY = 'aroha_puna_chronos_ledger_v1';
const CHANNEL_NAME = 'aroha_matrix_sync';

// Dual-pass 32-bit FNV-1a -> 16-char deterministic hex digest (sync, zero-dependency)
function deterministicHash(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export const CHRONOS_REGIMES = Object.freeze({
  BASELINE: 'BASELINE_COORDINATE',
  SR: 'SPECIAL_RELATIVITY',
  GR: 'GENERAL_RELATIVITY',
  CONFORMAL: 'CONFORMAL_TIME',
  QUANTUM: 'QUANTUM_INTERFEROMETRY'
});

export function classifyChronosState(snapshot) {
  const vOverC = Number(snapshot.vOverC ?? 0);
  const rOverRs = Number(snapshot.rOverRs ?? 100);
  const redshiftZ = Number(snapshot.redshiftZ ?? 0);
  const alphaDrift = Math.abs(Number(snapshot.alphaDrift ?? 0));
  const uboEnabled = Boolean(snapshot.uboEnabled);
  const visibility = Number(snapshot.interferenceVisibility ?? 1);
  const deltaTau = Math.abs(Number(snapshot.deltaTau ?? 0));

  const activeRegimes = [];
  if (vOverC >= 0.05) activeRegimes.push(CHRONOS_REGIMES.SR);
  if (rOverRs <= 20.0) activeRegimes.push(CHRONOS_REGIMES.GR);
  if (redshiftZ >= 0.1) activeRegimes.push(CHRONOS_REGIMES.CONFORMAL);

  const quantumByAlpha = alphaDrift >= 1e-7;
  const quantumByFringe = uboEnabled && deltaTau > 1e-4 && visibility < 0.92;
  if (quantumByAlpha || quantumByFringe) {
    activeRegimes.push(CHRONOS_REGIMES.QUANTUM);
  }

  // Deterministic primary regime precedence: Quantum -> Conformal -> GR -> SR -> Baseline
  // Full overlap is preserved in activeRegimes so simultaneous effects are never hidden.
  let primaryRegime = CHRONOS_REGIMES.BASELINE;
  if (activeRegimes.includes(CHRONOS_REGIMES.QUANTUM)) {
    primaryRegime = CHRONOS_REGIMES.QUANTUM;
  } else if (activeRegimes.includes(CHRONOS_REGIMES.CONFORMAL)) {
    primaryRegime = CHRONOS_REGIMES.CONFORMAL;
  } else if (activeRegimes.includes(CHRONOS_REGIMES.GR)) {
    primaryRegime = CHRONOS_REGIMES.GR;
  } else if (activeRegimes.includes(CHRONOS_REGIMES.SR)) {
    primaryRegime = CHRONOS_REGIMES.SR;
  }

  return { primaryRegime, activeRegimes };
}

export class ChronosPunaLedgerBridge {
  constructor(options = {}) {
    this.endpointUrl = options.endpointUrl || (typeof window !== "undefined" ? `${window.location.protocol}//${window.location.hostname}:8000/api/v1/puna/chronos/transition` : null);
    this.entries = [];
    this.currentRegime = CHRONOS_REGIMES.BASELINE;
    this.lastOverlapKey = '';
    this.pollTimer = null;
    this.channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(CHANNEL_NAME)
      : null;

    this.loadFromStorage();
    this.startWatching();
  }

  loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.entries = parsed;
        const lastApproved = [...this.entries].reverse().find((e) => e.guardStatus !== 'REJECTED');
        if (lastApproved) {
          this.currentRegime = lastApproved.toRegime;
          this.lastOverlapKey = (lastApproved.activeRegimes || []).join('+');
        }
      }
    } catch (_) {}
  }

  persistToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
    } catch (_) {}
  }

  reset() {
    this.entries = [];
    this.currentRegime = CHRONOS_REGIMES.BASELINE;
    this.lastOverlapKey = '';
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  captureChronosSnapshot() {
    const bridge = window.__AROHA_CHRONOS__;
    if (!bridge || !bridge.kernel) return null;

    const k = bridge.kernel;
    const t = bridge.lastTick || k.step(0);
    return {
      vOverC: k.vOverC,
      rOverRs: k.rOverRs,
      redshiftZ: k.redshiftZ,
      alphaDrift: k.alphaDrift,
      uboEnabled: Boolean(bridge.uboConfig && bridge.uboConfig.enabled),
      audioEnabled: Boolean(bridge.audio && bridge.audio.enabled),
      srFactor: t.srFactor,
      grFactor: t.grFactor,
      stretchFactor: t.stretchFactor,
      conformalGyr: k.computeConformalTimeGyr(),
      deltaTau: t.deltaTau,
      interferenceVisibility: t.interferenceVisibility,
      acousticBeatHz: t.acousticBeatHz,
      coordTime: t.coordTime
    };
  }

  checkTransitionGuard(fromRegime, toRegime, snapshot) {
    const guard = window.PunaStateTransitionGuard;
    if (!guard) {
      return { allowed: true, status: 'UNATTACHED', reason: null };
    }
    const fn =
      guard.validateTransition ||
      guard.canTransition ||
      guard.validate ||
      guard.check;

    if (typeof fn !== 'function') {
      return { allowed: true, status: 'UNATTACHED', reason: null };
    }

    const res = fn.call(guard, { from: fromRegime, to: toRegime, domain: 'CHRONOS', snapshot });
    if (typeof res === 'boolean') {
      return { allowed: res, status: res ? 'APPROVED' : 'REJECTED', reason: res ? null : 'Guard returned false' };
    }
    const allowed = res ? Boolean(res.allowed ?? res.ok ?? res.valid ?? true) : false;
    return {
      allowed,
      status: allowed ? 'APPROVED' : 'REJECTED',
      reason: res && res.reason ? String(res.reason) : (allowed ? null : 'Guard rejected transition')
    };
  }

  forwardToNativeLedger(entry) {
    const native = window.PunaAccountabilityLedger;
    if (!native) return 'LOCAL_CHAIN_FALLBACK';

    const sinkFn =
      native.recordTransition ||
      native.record ||
      native.append ||
      native.log ||
      native.addEntry;

    if (typeof sinkFn === 'function') {
      sinkFn.call(native, entry);
      return 'NATIVE_PUNA_LEDGER';
    }
    return 'LOCAL_CHAIN_FALLBACK';
  }

  forwardToEndpoint(entry) {
    if (!this.endpointUrl || typeof fetch !== 'function') return;
    fetch(this.endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry)
    }).catch(() => {});
  }

  evaluateNow(explicitSnapshot = null) {
    const snapshot = explicitSnapshot || this.captureChronosSnapshot();
    if (!snapshot) return null;

    const { primaryRegime, activeRegimes } = classifyChronosState(snapshot);
    const overlapKey = activeRegimes.join('+');

    // Only emit when primary regime or multi-regime overlap set actually changes
    if (primaryRegime === this.currentRegime && overlapKey === this.lastOverlapKey) {
      return null;
    }

    const guardResult = this.checkTransitionGuard(this.currentRegime, primaryRegime, snapshot);
    const seq = this.entries.length + 1;
    const prevHash = this.entries.length > 0
      ? this.entries[this.entries.length - 1].entryHash
      : '0000000000000000';

    const coreRecord = {
      seq,
      timestampIso: new Date().toISOString(),
      module: 'ArohaChronosKernel',
      fromRegime: this.currentRegime,
      toRegime: primaryRegime,
      activeRegimes,
      guardStatus: guardResult.status,
      guardReason: guardResult.reason,
      physics: {
        vOverC: Number(snapshot.vOverC.toFixed(6)),
        rOverRs: Number(snapshot.rOverRs.toFixed(4)),
        redshiftZ: Number(snapshot.redshiftZ.toFixed(4)),
        alphaDrift: snapshot.alphaDrift,
        srFactor: Number(snapshot.srFactor.toFixed(6)),
        grFactor: Number(snapshot.grFactor.toFixed(6)),
        conformalGyr: Number(snapshot.conformalGyr.toFixed(4)),
        interferenceVisibility: Number(snapshot.interferenceVisibility.toFixed(6)),
        acousticBeatHz: Number(snapshot.acousticBeatHz.toFixed(4))
      },
      prevHash
    };

    const entryHash = deterministicHash(JSON.stringify(coreRecord));
    const entry = { ...coreRecord, entryHash, sinkMode: 'LOCAL_CHAIN_FALLBACK' };
    entry.sinkMode = this.forwardToNativeLedger(entry);

    this.entries.push(entry);
    if (guardResult.allowed) {
      this.currentRegime = primaryRegime;
      this.lastOverlapKey = overlapKey;
    }

    this.persistToStorage();
    this.forwardToEndpoint(entry);

    if (this.channel) {
      this.channel.postMessage({ type: 'PUNA_CHRONOS_TRANSITION', entry });
    }
    window.dispatchEvent(new CustomEvent('aroha:puna-chronos-transition', { detail: entry }));
    this.updateBadge();
    return entry;
  }

  verifyChain() {
    let expectedPrev = '0000000000000000';
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (e.prevHash !== expectedPrev) {
        return { valid: false, brokenAtSeq: e.seq, reason: 'prevHash mismatch' };
      }
      const { entryHash, sinkMode, ...coreRecord } = e;
      const recomputed = deterministicHash(JSON.stringify(coreRecord));
      if (recomputed !== entryHash) {
        return { valid: false, brokenAtSeq: e.seq, reason: 'entryHash tamper detected' };
      }
      expectedPrev = entryHash;
    }
    return { valid: true, count: this.entries.length, headHash: expectedPrev };
  }

  updateBadge() {
    const hud = document.getElementById('aroha-chronos-hud');
    if (!hud) return;
    let line = document.getElementById('ac-puna-ledger-line');
    if (!line) {
      line = document.createElement('div');
      line.id = 'ac-puna-ledger-line';
      line.style.cssText = 'margin-top:4px;font-size:10px;color:#b8f2c2;';
      hud.appendChild(line);
    }
    const last = this.entries[this.entries.length - 1];
    line.textContent = last
      ? `PUNA #${last.seq}: ${last.toRegime} [${last.entryHash.slice(0, 8)}]`
      : `PUNA: ${this.currentRegime} (0 transitions)`;
  }

  startWatching() {
    if (this.pollTimer) return;
    this.pollTimer = window.setInterval(() => {
      const bridge = window.__AROHA_CHRONOS__;
      if (bridge && typeof bridge.isActive === 'function' && !bridge.isActive()) return;
      this.evaluateNow();
    }, 120);
  }
}

window.__AROHA_CHRONOS_LEDGER__ = new ChronosPunaLedgerBridge();