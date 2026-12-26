// AROHA Piano Cascade -> Chladni Live BroadcastChannel Bridge
// Single-source ES module for chladni_live.html (same-origin :8080 with piano-cascade.html).
// Leaves 48-byte std140 UBO slot 11 (408.3 Hz Morse / CC 116 panic mute) strictly untouched.

const TELEMETRY_CHANNEL = 'aroha-telemetry';

function midiToHz(midi) {
  return 440.0 * Math.pow(2.0, (Number(midi) - 69.0) / 12.0);
}

function applyPianoMidi(msg) {
  if (!msg || typeof msg.midi === 'undefined') return;
  const midi = Math.max(0, Math.min(127, Number(msg.midi)));
  const velocity = Math.max(0.0, Math.min(1.0, Number(msg.velocity ?? 0)));
  const kind = msg.kind === 'off' ? 'off' : 'on';
  const freqHz = Number(msg.freq) || midiToHz(midi);
  const modeN = 2 + (midi % 6);
  const modeM = 3 + ((midi >> 2) % 5);

  const enriched = {
    type: 'aroha-midi',
    midi,
    velocity,
    kind,
    freq: freqHz,
    modeN,
    modeM,
    receivedAtMs: performance.now()
  };
  window.__AROHA_LAST_MIDI__ = enriched;

  // 1. Legacy/direct visualizer object hooks
  try {
    const targets = [
      window.__AROHA_CHLADNI__,
      window.chladni,
      window.chladniVisualizer,
      window.__AROHA_UBO_CHLADNI__,
      window.arohaChladni
    ].filter(Boolean);

    for (const tg of targets) {
      if ('chladniMode' in tg) tg.chladniMode = 3 + (midi % 5);
      if ('excitation' in tg) tg.excitation = kind === 'on' ? velocity : 0;
      if ('mode' in tg) tg.mode = 3 + (midi % 5);
      if (typeof tg.setEigenmode === 'function') tg.setEigenmode(modeN, modeM);
      if (typeof tg.onMidiNote === 'function') tg.onMidiNote(midi, velocity, kind);
    }
  } catch (_) {}

  // 2. Dispatch standard DOM event so chladni_live.html / HUD / dichotic synth can subscribe cleanly
  window.dispatchEvent(new CustomEvent('aroha:piano-midi', { detail: enriched }));

  // 3. Forward Note On/Off to any Web MIDI handler exposed on window (preserving CC 116 panic mute)
  try {
    const statusByte = kind === 'on' && velocity > 0 ? 0x90 : 0x80;
    const velByte = Math.round(velocity * 127);
    const fakeMidiEvent = { data: new Uint8Array([statusByte, midi, velByte]) };
    if (typeof window.handleMidiMessage === 'function') {
      window.handleMidiMessage(fakeMidiEvent);
    } else if (typeof window.onMIDIMessage === 'function') {
      window.onMIDIMessage(fakeMidiEvent);
    }
  } catch (_) {}

  // 4. Optional Chronos base resonator alignment if Chronos HUD/audio is actively engaged
  try {
    const chronos = window.__AROHA_CHRONOS__;
    if (chronos && chronos.kernel && typeof chronos.isActive === 'function' && chronos.isActive() && kind === 'on') {
      chronos.kernel.baseFreqHz = freqHz;
    }
  } catch (_) {}
}

if (!window.__AROHA_CHLADNI_BRIDGE__) {
  window.__AROHA_CHLADNI_BRIDGE__ = true;
  window.__AROHA_APPLY_PIANO_MIDI__ = applyPianoMidi;

  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel(TELEMETRY_CHANNEL);
    bc.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'aroha-midi') {
        applyPianoMidi(ev.data);
      }
    });
  }

  window.addEventListener('aroha-midi', (ev) => {
    if (ev && ev.detail) applyPianoMidi(ev.detail);
  });
}