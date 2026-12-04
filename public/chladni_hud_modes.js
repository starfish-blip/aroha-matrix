(() => {
  const DEFAULTS = {
    modeM: 3,
    modeN: 5,
    modeMix: 0.5,
    damping: 0.18,
    driveGain: 1.0,
    manualLock: false
  };

  const state = { ...DEFAULTS };
  window.AROHA_HUD_MODES = state;

  function resetHudState() {
    state.modeM = DEFAULTS.modeM;
    state.modeN = DEFAULTS.modeN;
    state.modeMix = DEFAULTS.modeMix;
    state.damping = DEFAULTS.damping;
    state.driveGain = DEFAULTS.driveGain;
    state.manualLock = DEFAULTS.manualLock;
  }

  function getSynth() {
    return window.arohaDichoticSynth || window.__arohaAudio || null;
  }

  function readSynthFrequencies() {
    const synth = getSynth();
    if (synth && typeof synth.getState === 'function') {
      const s = synth.getState();
      if (typeof s.leftHz === 'number' && typeof s.rightHz === 'number') {
        return {
          enabled: Boolean(s.enabled),
          leftHz: s.leftHz,
          rightHz: s.rightHz,
          deltaHz: typeof s.deltaHz === 'number' ? s.deltaHz : Math.abs(s.rightHz - s.leftHz)
        };
      }
    }
    const carrier = typeof window.arohaCarrierHz === 'number' && Number.isFinite(window.arohaCarrierHz)
      ? window.arohaCarrierHz
      : 136.1;
    const delta = typeof window.arohaDeltaHz === 'number' && Number.isFinite(window.arohaDeltaHz)
      ? window.arohaDeltaHz
      : 4.0;
    return {
      enabled: false,
      leftHz: Math.max(20.0, carrier - delta * 0.5),
      rightHz: Math.max(20.0, carrier + delta * 0.5),
      deltaHz: delta
    };
  }

  function syncAudioHud() {
    const btn = document.getElementById('btn-toggle-dichotic');
    const readout = document.getElementById('dichotic-hz-readout');
    if (!btn || !readout) return;

    const info = readSynthFrequencies();
    btn.textContent = info.enabled ? 'Mute Dichotic' : 'Unmute Dichotic';
    btn.style.borderColor = info.enabled ? '#38bdf8' : '#2e4a6b';
    btn.style.background = info.enabled ? '#12324a' : '#162232';
    readout.textContent = `${info.leftHz.toFixed(1)} Hz L | ${info.rightHz.toFixed(1)} Hz R`;
  }

  function createHud() {
    if (document.getElementById('aroha-eigen-hud')) return;

    const panel = document.createElement('aside');
    panel.id = 'aroha-eigen-hud';
    panel.style.cssText = [
      'position:fixed',
      'top:14px',
      'right:14px',
      'z-index:9999',
      'width:268px',
      'padding:12px 14px',
      'background:rgba(10,14,20,0.86)',
      'border:1px solid rgba(110,231,255,0.28)',
      'border-radius:8px',
      'color:#e6f4ff',
      'font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'backdrop-filter:blur(6px)',
      'user-select:none'
    ].join(';');

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong style="letter-spacing:0.06em;color:#6ee7ff;">EIGENMODE HUD</strong>
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
          <input id="hud-lock-sse" type="checkbox" />
          <span>Lock HUD</span>
        </label>
      </div>
      <div class="hud-row">
        <label>Mode M: <span id="val-m">${state.modeM}</span></label>
        <input id="rng-m" type="range" min="1" max="16" step="1" value="${state.modeM}" style="width:100%;" />
      </div>
      <div class="hud-row" style="margin-top:6px;">
        <label>Mode N: <span id="val-n">${state.modeN}</span></label>
        <input id="rng-n" type="range" min="1" max="16" step="1" value="${state.modeN}" style="width:100%;" />
      </div>
      <div class="hud-row" style="margin-top:6px;">
        <label>Mix (A/B): <span id="val-mix">${state.modeMix.toFixed(2)}</span></label>
        <input id="rng-mix" type="range" min="0" max="1" step="0.01" value="${state.modeMix}" style="width:100%;" />
      </div>
      <div class="hud-row" style="margin-top:6px;">
        <label>Damping: <span id="val-damp">${state.damping.toFixed(2)}</span></label>
        <input id="rng-damp" type="range" min="0.01" max="2.00" step="0.01" value="${state.damping}" style="width:100%;" />
      </div>
      <div class="hud-row" style="margin-top:6px;">
        <label>Drive Gain: <span id="val-drive">${state.driveGain.toFixed(2)}</span></label>
        <input id="rng-drive" type="range" min="0.10" max="3.00" step="0.05" value="${state.driveGain}" style="width:100%;" />
      </div>
      <div style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(110,231,255,0.16);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <button id="btn-toggle-dichotic" type="button" style="padding:4px 8px;background:#162232;color:#e6f4ff;border:1px solid #2e4a6b;border-radius:4px;cursor:pointer;white-space:nowrap;">Unmute Dichotic</button>
          <span id="dichotic-hz-readout" style="color:#93c5fd;font-size:11px;text-align:right;">134.1 Hz L | 138.1 Hz R</span>
        </div>
      </div>
      <div style="display:flex;gap:6px;margin-top:8px;">
        <button id="btn-swap-mn" type="button" style="flex:1;padding:4px;background:#162232;color:#cfeaff;border:1px solid #2e4a6b;border-radius:4px;cursor:pointer;">Swap M/N</button>
        <button id="btn-reset-hud" type="button" style="flex:1;padding:4px;background:#162232;color:#cfeaff;border:1px solid #2e4a6b;border-radius:4px;cursor:pointer;">Reset</button>
      </div>
    `;

    document.body.appendChild(panel);

    const bindRange = (id, valId, key, fmt) => {
      const el = document.getElementById(id);
      const out = document.getElementById(valId);
      el.addEventListener('input', () => {
        const v = parseFloat(el.value);
        state[key] = v;
        state.manualLock = true;
        document.getElementById('hud-lock-sse').checked = true;
        out.textContent = fmt(v);
        emitChange();
      });
    };

    bindRange('rng-m', 'val-m', 'modeM', v => String(Math.round(v)));
    bindRange('rng-n', 'val-n', 'modeN', v => String(Math.round(v)));
    bindRange('rng-mix', 'val-mix', 'modeMix', v => v.toFixed(2));
    bindRange('rng-damp', 'val-damp', 'damping', v => v.toFixed(2));
    bindRange('rng-drive', 'val-drive', 'driveGain', v => v.toFixed(2));

    document.getElementById('hud-lock-sse').addEventListener('change', (e) => {
      state.manualLock = e.target.checked;
      emitChange();
    });

    document.getElementById('btn-toggle-dichotic').addEventListener('click', async () => {
      const synth = getSynth();
      if (!synth) {
        syncAudioHud();
        return;
      }
      const cur = typeof synth.getState === 'function' ? synth.getState() : { enabled: false };
      if (cur.enabled && typeof synth.stop === 'function') {
        await synth.stop();
      } else if (!cur.enabled && typeof synth.start === 'function') {
        await synth.start();
      }
      syncAudioHud();
    });

    document.getElementById('btn-swap-mn').addEventListener('click', () => {
      const tmp = state.modeM;
      state.modeM = state.modeN;
      state.modeN = tmp;
      state.manualLock = true;
      syncInputs();
      emitChange();
    });

    document.getElementById('btn-reset-hud').addEventListener('click', () => {
      resetHudState();
      syncInputs();
      emitChange();
    });

    syncAudioHud();
    window.setInterval(syncAudioHud, 250);
  }

  function syncInputs() {
    document.getElementById('rng-m').value = state.modeM;
    document.getElementById('val-m').textContent = String(state.modeM);
    document.getElementById('rng-n').value = state.modeN;
    document.getElementById('val-n').textContent = String(state.modeN);
    document.getElementById('rng-mix').value = state.modeMix;
    document.getElementById('val-mix').textContent = state.modeMix.toFixed(2);
    document.getElementById('rng-damp').value = state.damping;
    document.getElementById('val-damp').textContent = state.damping.toFixed(2);
    document.getElementById('rng-drive').value = state.driveGain;
    document.getElementById('val-drive').textContent = state.driveGain.toFixed(2);
    document.getElementById('hud-lock-sse').checked = state.manualLock;
  }

  function emitChange() {
    window.dispatchEvent(new CustomEvent('aroha:eigenmode-change', { detail: { ...state } }));
    syncAudioHud();
  }

  window.applyHudModesToUboFloat32 = function applyHudModesToUboFloat32(f32View) {
    if (!f32View || f32View.length < 12) return;
    if (state.manualLock) {
      f32View[4] = state.modeM;
      f32View[5] = state.modeN;
    } else {
      const mVal = Number(f32View[4]);
      const nVal = Number(f32View[5]);
      if (Number.isFinite(mVal) && mVal > 0) state.modeM = Math.round(mVal);
      if (Number.isFinite(nVal) && nVal > 0) state.modeN = Math.round(nVal);
      if (document.getElementById('aroha-eigen-hud')) syncInputs();
    }
  };

  window.addEventListener('aroha:dichotic-update', () => {
    window.setTimeout(syncAudioHud, 30);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createHud);
  } else {
    createHud();
  }
})();