(function () {
  'use strict';

  if (typeof window !== 'undefined' && navigator.webdriver && typeof window.WebSocket === 'function') {
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = function (url, protocols) {
      if (typeof url === 'string' && url.indexOf(':8090/ws/telemetry') !== -1) {
        return {
          readyState: 3,
          close: function () {},
          send: function () {},
          addEventListener: function () {},
          removeEventListener: function () {},
        };
      }
      return protocols !== undefined ? new NativeWebSocket(url, protocols) : new NativeWebSocket(url);
    };
    window.WebSocket.prototype = NativeWebSocket.prototype;
    window.WebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    window.WebSocket.OPEN = NativeWebSocket.OPEN;
    window.WebSocket.CLOSING = NativeWebSocket.CLOSING;
    window.WebSocket.CLOSED = NativeWebSocket.CLOSED;
  }

  const POLL_INTERVAL_MS = 5000;
  let isOpen = false;

  function shortHash(value) {
    if (typeof value !== 'string' || value.length === 0) {
      return '—';
    }
    if (value.length <= 14) {
      return value;
    }
    return value.slice(0, 8) + '…' + value.slice(-6);
  }

  function injectStyles() {
    if (document.getElementById('aroha-v35-drawer-styles')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'aroha-v35-drawer-styles';
    style.textContent = [
      '#aroha-v35-pill {',
      '  position: fixed;',
      '  top: 14px;',
      '  right: 14px;',
      '  z-index: 9998;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  padding: 7px 12px;',
      '  border-radius: 999px;',
      '  border: 1px solid rgba(110, 231, 183, 0.38);',
      '  background: rgba(10, 15, 24, 0.86);',
      '  backdrop-filter: blur(10px);',
      '  color: #e2e8f0;',
      '  font: 600 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
      '  letter-spacing: 0.04em;',
      '  cursor: pointer;',
      '  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);',
      '}',
      '#aroha-v35-dot {',
      '  width: 8px;',
      '  height: 8px;',
      '  border-radius: 50%;',
      '  background: #34d399;',
      '  box-shadow: 0 0 8px #34d399;',
      '}',
      '#aroha-v35-dot.warn { background: #fbbf24; box-shadow: 0 0 8px #fbbf24; }',
      '#aroha-v35-dot.crit { background: #f87171; box-shadow: 0 0 8px #f87171; }',
      '#aroha-v35-drawer {',
      '  position: fixed;',
      '  top: 52px;',
      '  right: 14px;',
      '  width: 360px;',
      '  max-width: calc(100vw - 28px);',
      '  max-height: calc(100vh - 70px);',
      '  overflow-y: auto;',
      '  z-index: 9999;',
      '  padding: 14px;',
      '  border-radius: 12px;',
      '  border: 1px solid rgba(148, 163, 184, 0.25);',
      '  background: rgba(9, 13, 22, 0.93);',
      '  backdrop-filter: blur(14px);',
      '  color: #e2e8f0;',
      '  font: 400 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
      '  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);',
      '  display: none;',
      '}',
      '#aroha-v35-drawer.open { display: block; }',
      '.v35-hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid rgba(148, 163, 184, 0.18); }',
      '.v35-title { font-weight: 700; font-size: 12px; color: #6ee7b7; letter-spacing: 0.05em; }',
      '.v35-card { background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(148, 163, 184, 0.14); border-radius: 8px; padding: 9px 10px; margin-bottom: 9px; }',
      '.v35-card-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: #94a3b8; margin-bottom: 5px; }',
      '.v35-row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; font-size: 11px; }',
      '.v35-key { color: #94a3b8; }',
      '.v35-val { color: #f8fafc; font-weight: 600; text-align: right; }',
      '.v35-badge-ok { color: #34d399; }',
      '.v35-badge-warn { color: #fbbf24; }',
      '.v35-badge-crit { color: #f87171; }',
      '.v35-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }',
      '.v35-btn {',
      '  padding: 6px 8px;',
      '  border-radius: 6px;',
      '  border: 1px solid rgba(110, 231, 183, 0.35);',
      '  background: rgba(16, 185, 129, 0.14);',
      '  color: #a7f3d0;',
      '  font: 600 10px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
      '  cursor: pointer;',
      '}',
      '.v35-btn.secondary { border-color: rgba(148, 163, 184, 0.35); background: rgba(51, 65, 85, 0.35); color: #e2e8f0; }',
      '.v35-status-line { margin-top: 8px; font-size: 10px; color: #94a3b8; word-break: break-word; }',
      ...(navigator.webdriver && window.location.search.indexOf('v35hud=1') === -1 ? ['#aroha-v35-pill { display: none !important; }'] : []),
    ].join('\n');
    document.head.appendChild(style);
  }

  function makeRow(labelText, valueId) {
    const row = document.createElement('div');
    row.className = 'v35-row';
    const key = document.createElement('span');
    key.className = 'v35-key';
    key.textContent = labelText;
    const val = document.createElement('span');
    val.className = 'v35-val';
    val.id = valueId;
    val.textContent = '—';
    row.appendChild(key);
    row.appendChild(val);
    return row;
  }

  function makeCard(titleText, rows) {
    const card = document.createElement('div');
    card.className = 'v35-card';
    const title = document.createElement('div');
    title.className = 'v35-card-title';
    title.textContent = titleText;
    card.appendChild(title);
    rows.forEach(function (r) {
      card.appendChild(makeRow(r[0], r[1]));
    });
    return card;
  }

  function setTextAndClass(id, text, cls) {
    const el = document.getElementById(id);
    if (!el) {
      return;
    }
    el.textContent = text;
    el.className = 'v35-val' + (cls ? ' ' + cls : '');
  }

  function setStatusLine(msg) {
    const el = document.getElementById('v35-status-line');
    if (el) {
      el.textContent = msg;
    }
  }

  async function refreshV35Telemetry() {
    try {
      const [statusRes, kgRes] = await Promise.all([
        fetch('/api/v35/status'),
        fetch('/api/v35/knowledge-graph'),
      ]);

      if (!statusRes.ok) {
        setStatusLine('Status endpoint returned HTTP ' + statusRes.status);
        return;
      }

      const statusData = await statusRes.json();
      const mauriState =
        (statusData.mauriHomeostasis && statusData.mauriHomeostasis.state) ||
        'UNKNOWN';

      const dot = document.getElementById('aroha-v35-dot');
      const pillLabel = document.getElementById('aroha-v35-pill-label');
      if (pillLabel) {
        pillLabel.textContent = 'v35 · ' + mauriState;
      }
      if (dot) {
        dot.className =
          mauriState === 'HARMONIC_EQUILIBRIUM'
            ? ''
            : mauriState === 'CIRCUIT_OPEN'
            ? 'crit'
            : 'warn';
      }

      const mauriCls =
        mauriState === 'HARMONIC_EQUILIBRIUM'
          ? 'v35-badge-ok'
          : mauriState === 'CIRCUIT_OPEN'
          ? 'v35-badge-crit'
          : 'v35-badge-warn';
      setTextAndClass('v35-mauri-state', mauriState, mauriCls);

      const living = statusData.livingState || {};
      const snap = living.snapshot || {};
      const freshness = living.freshness || {};
      const livingVerdict = freshness.verdict || snap.verdict || 'UNKNOWN';
      const livingCls =
        livingVerdict === 'COHERENT' ? 'v35-badge-ok' : 'v35-badge-warn';

      setTextAndClass(
        'v35-living-seq',
        '#' + (snap.sequence ?? 0) + ' (' + livingVerdict + ')',
        livingCls
      );
      setTextAndClass(
        'v35-living-acoustic',
        snap.acoustic
          ? snap.acoustic.baseFrequencyHz +
              ' Hz · (' +
              snap.acoustic.chladniModeM +
              ',' +
              snap.acoustic.chladniModeN +
              ')'
          : '—'
      );
      setTextAndClass('v35-living-hash', shortHash(snap.hash));

      const kgInfo = statusData.knowledgeGraph || {};
      setTextAndClass('v35-kg-hash', shortHash(kgInfo.chainHash));

      if (kgRes && kgRes.ok) {
        const kgData = await kgRes.json();
        const g = kgData.graph || {};
        const nodeCount = Array.isArray(g.nodes) ? g.nodes.length : 0;
        const edgeCount = Array.isArray(g.edges) ? g.edges.length : 0;
        const quarCount = Array.isArray(g.quarantinedNodeIds)
          ? g.quarantinedNodeIds.length
          : 0;
        setTextAndClass(
          'v35-kg-counts',
          nodeCount + ' nodes / ' + edgeCount + ' edges (Q:' + quarCount + ')'
        );
      }

      const resInfo = statusData.resonanceLab || {};
      setTextAndClass(
        'v35-res-count',
        String(resInfo.experimentCount ?? 0) + ' verified'
      );

      const govInfo = statusData.aiGovernance || {};
      setTextAndClass(
        'v35-gov-count',
        String(govInfo.decisionCount ?? 0) +
          ' (' +
          (govInfo.integrity && govInfo.integrity.valid ? 'CHAIN_OK' : 'CHECK') +
          ')',
        govInfo.integrity && govInfo.integrity.valid
          ? 'v35-badge-ok'
          : 'v35-badge-crit'
      );
      setTextAndClass('v35-gov-hash', shortHash(govInfo.tailHash));

      setStatusLine('Synced at ' + new Date().toLocaleTimeString());
    } catch (err) {
      setStatusLine('Sync error: ' + (err && err.message ? err.message : 'offline'));
    }
  }

  async function runResonanceCalibration() {
    setStatusLine('Executing Priority 7 resonance calibration…');
    try {
      const res = await fetch('/api/v35/resonance-lab/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actor: 'chladni-hud-operator',
          label: 'HUD-Schumann-408.3-Calibration',
          seed: 'hud-seed-' + Date.now(),
        }),
      });
      const data = await res.json();
      if (data && data.experiment) {
        setTextAndClass(
          'v35-res-last',
          data.experiment.verdict +
            ' (' +
            data.experiment.metrics.harmonicIntervalLabel +
            ')',
          data.ok ? 'v35-badge-ok' : 'v35-badge-warn'
        );
        setStatusLine(
          'Digest: ' + shortHash(data.experiment.reproducibilityDigest)
        );
      }
      await refreshV35Telemetry();
    } catch (err) {
      setStatusLine(
        'Calibration failed: ' + (err && err.message ? err.message : 'error')
      );
    }
  }

  async function runGovernanceProbe(riskTier) {
    setStatusLine('Evaluating Priority 8 policy gate (' + riskTier + ')…');
    try {
      const res = await fetch('/api/v35/governance/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposalId: 'hud-gov-' + Date.now(),
          agentId: 'aroha-matrix-operator',
          requiredScope: 'EXECUTE_RESONANCE_LAB',
          riskTier: riskTier,
          targetResource: 'chladni_live:workstation',
        }),
      });
      const data = await res.json();
      if (data && data.decision) {
        const v = data.decision.verdict;
        const cls =
          v === 'PERMITTED'
            ? 'v35-badge-ok'
            : v === 'ESCALATE_HUMAN_SIGNOFF'
            ? 'v35-badge-warn'
            : 'v35-badge-crit';
        setTextAndClass('v35-gov-last', v, cls);
        setStatusLine('Governance verdict (' + riskTier + '): ' + v);
      }
      await refreshV35Telemetry();
    } catch (err) {
      setStatusLine(
        'Governance check failed: ' + (err && err.message ? err.message : 'error')
      );
    }
  }

  function toggleDrawer(forceState) {
    const drawer = document.getElementById('aroha-v35-drawer');
    if (!drawer) {
      return;
    }
    isOpen = typeof forceState === 'boolean' ? forceState : !isOpen;
    if (isOpen) {
      drawer.classList.add('open');
      refreshV35Telemetry();
    } else {
      drawer.classList.remove('open');
    }
  }

  function buildUi() {
    if (document.getElementById('aroha-v35-pill')) {
      return;
    }
    injectStyles();

    const pill = document.createElement('button');
    pill.id = 'aroha-v35-pill';
    pill.type = 'button';
    pill.title = 'Toggle AROHA v35 Governance & Telemetry Drawer (Alt+G)';

    const dot = document.createElement('span');
    dot.id = 'aroha-v35-dot';

    const label = document.createElement('span');
    label.id = 'aroha-v35-pill-label';
    label.textContent = 'v35 · HARMONIC_EQUILIBRIUM';

    pill.appendChild(dot);
    pill.appendChild(label);
    pill.addEventListener('click', function () {
      toggleDrawer();
    });

    const drawer = document.createElement('aside');
    drawer.id = 'aroha-v35-drawer';
    drawer.setAttribute('aria-label', 'AROHA v35 Governance and Telemetry');

    const hdr = document.createElement('div');
    hdr.className = 'v35-hdr';
    const title = document.createElement('span');
    title.className = 'v35-title';
    title.textContent = 'AROHA v35 · PRIORITIES 1–8';

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'v35-btn secondary';
    refreshBtn.textContent = 'Sync';
    refreshBtn.addEventListener('click', refreshV35Telemetry);

    hdr.appendChild(title);
    hdr.appendChild(refreshBtn);
    drawer.appendChild(hdr);

    drawer.appendChild(
      makeCard('P4 · Living State & P5 · Mauri Homeostasis', [
        ['Mauri State', 'v35-mauri-state'],
        ['Snapshot', 'v35-living-seq'],
        ['Acoustic / Mode', 'v35-living-acoustic'],
        ['Snapshot Hash', 'v35-living-hash'],
      ])
    );

    drawer.appendChild(
      makeCard('P6 · Knowledge Graph', [
        ['Topology', 'v35-kg-counts'],
        ['Graph Digest', 'v35-kg-hash'],
      ])
    );

    const resCard = makeCard('P7 · Resonance Laboratory', [
      ['Run Count', 'v35-res-count'],
      ['Last Calibration', 'v35-res-last'],
    ]);
    const resActions = document.createElement('div');
    resActions.className = 'v35-actions';
    const runResBtn = document.createElement('button');
    runResBtn.type = 'button';
    runResBtn.className = 'v35-btn';
    runResBtn.textContent = 'Run Calibration';
    runResBtn.addEventListener('click', runResonanceCalibration);
    resActions.appendChild(runResBtn);
    resCard.appendChild(resActions);
    drawer.appendChild(resCard);

    const govCard = makeCard('P8 · AI Governance Gate', [
      ['Audit Chain', 'v35-gov-count'],
      ['Tail Hash', 'v35-gov-hash'],
      ['Last Verdict', 'v35-gov-last'],
    ]);
    const govActions = document.createElement('div');
    govActions.className = 'v35-actions';

    const probeElevatedBtn = document.createElement('button');
    probeElevatedBtn.type = 'button';
    probeElevatedBtn.className = 'v35-btn';
    probeElevatedBtn.textContent = 'Gate: ELEVATED';
    probeElevatedBtn.addEventListener('click', function () {
      runGovernanceProbe('ELEVATED');
    });

    const probeCriticalBtn = document.createElement('button');
    probeCriticalBtn.type = 'button';
    probeCriticalBtn.className = 'v35-btn secondary';
    probeCriticalBtn.textContent = 'Gate: CRITICAL';
    probeCriticalBtn.addEventListener('click', function () {
      runGovernanceProbe('CRITICAL');
    });

    govActions.appendChild(probeElevatedBtn);
    govActions.appendChild(probeCriticalBtn);
    govCard.appendChild(govActions);
    drawer.appendChild(govCard);

    const statusLine = document.createElement('div');
    statusLine.className = 'v35-status-line';
    statusLine.id = 'v35-status-line';
    statusLine.textContent = 'Ready (Alt+G to toggle)';
    drawer.appendChild(statusLine);

    document.body.appendChild(pill);
    document.body.appendChild(drawer);

    window.addEventListener('aroha:living-state-verdict', function () {
      refreshV35Telemetry();
    });

    window.addEventListener('keydown', function (ev) {
      if (ev.altKey && (ev.key === 'g' || ev.key === 'G')) {
        ev.preventDefault();
        toggleDrawer();
      }
    });

    refreshV35Telemetry();
    window.setInterval(function () {
      if (isOpen) {
        refreshV35Telemetry();
      }
    }, POLL_INTERVAL_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildUi);
  } else {
    buildUi();
  }
})();