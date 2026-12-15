export interface Phase3PresetPayload {
  gateway?: string;
  phase?: number | string;
  vertebrae_count?: number;
  chladni_mode?: [number, number] | number[];
  m_mode?: number;
  n_mode?: number;
  resonance_gain?: number;
  harmonic_lock?: boolean | number;
  focus_state?: string;
  carrier_hz?: number;
  beat_hz?: number;
  morse_gain?: number;
  chladni?: {
    vertebrae_count?: number;
    chladni_mode?: [number, number] | number[];
    mode?: [number, number] | number[];
    m_mode?: number;
    n_mode?: number;
    m?: number;
    n?: number;
    resonance_gain?: number;
    harmonic_lock?: boolean | number;
  };
  synth?: {
    carrier_hz?: number;
    carrier?: number;
    beat_hz?: number;
    morse_gain?: number;
  };
  ubo?: {
    resonance_gain?: number;
    slots?: number[];
  };
}

export interface ArohaTelemetryUboMapping {
  buffer: ArrayBuffer;
  f32: Float32Array;
  byteLength: number;
  rows: {
    u_row0: [number, number, number, number];
    u_row1: [number, number, number, number];
    u_row2: [number, number, number, number];
  };
  resolved: {
    mMode: number;
    nMode: number;
    resonanceGain: number;
    vertebraeCount: number;
    harmonicLock: number;
    carrierHz: number;
    beatHz: number;
    morseSlot11: number;
  };
}

function toFiniteNumber(val: unknown, fallback: number): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "boolean") return val ? 1.0 : 0.0;
  if (typeof val === "string") {
    const parsed = Number(val.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/**
 * Maps phase3_preset.json Chladni, resonance, and synth parameters into the
 * 48-byte std140 ArohaTelemetryUBO layout (Float32Array(12) -> u_row0, u_row1, u_row2).
 *
 * std140 Layout (48 bytes = 3 x vec4 = 12 x float32):
 *   u_row0 (offset  0..15): [0]=m_mode, [1]=n_mode, [2]=resonance_gain, [3]=vertebrae_count
 *   u_row1 (offset 16..31): [4]=harmonic_lock, [5]=carrier_hz, [6]=beat_hz, [7]=phase_norm
 *   u_row2 (offset 32..47): [8]=cc_m_norm, [9]=cc_n_norm, [10]=cc_gain_norm, [11]=morse_slot11
 */
export function mapPhase3PresetToTelemetryUbo(
  preset: Phase3PresetPayload,
  target?: Float32Array
): ArohaTelemetryUboMapping {
  const f32 = target && target.length >= 12 ? target : new Float32Array(12);

  if (Array.isArray(preset.ubo?.slots) && preset.ubo.slots.length >= 12) {
    for (let i = 0; i < 12; i++) {
      f32[i] = toFiniteNumber(preset.ubo.slots[i], f32[i]);
    }
  }

  const modeTuple =
    preset.chladni_mode ??
    preset.chladni?.chladni_mode ??
    preset.chladni?.mode;

  const tupleM = Array.isArray(modeTuple) && modeTuple.length >= 2 ? modeTuple[0] : undefined;
  const tupleN = Array.isArray(modeTuple) && modeTuple.length >= 2 ? modeTuple[1] : undefined;

  const mMode = toFiniteNumber(
    preset.m_mode ?? preset.chladni?.m_mode ?? preset.chladni?.m ?? tupleM,
    4.0
  );
  const nMode = toFiniteNumber(
    preset.n_mode ?? preset.chladni?.n_mode ?? preset.chladni?.n ?? tupleN,
    9.0
  );
  const resonanceGain = toFiniteNumber(
    preset.resonance_gain ?? preset.chladni?.resonance_gain ?? preset.ubo?.resonance_gain,
    1.0
  );
  const vertebraeCount = toFiniteNumber(
    preset.vertebrae_count ?? preset.chladni?.vertebrae_count,
    33.0
  );
  const harmonicLock = toFiniteNumber(
    preset.harmonic_lock ?? preset.chladni?.harmonic_lock,
    1.0
  );
  const carrierHz = toFiniteNumber(
    preset.carrier_hz ?? preset.synth?.carrier_hz ?? preset.synth?.carrier,
    408.3
  );
  const beatHz = toFiniteNumber(
    preset.beat_hz ?? preset.synth?.beat_hz,
    1.5
  );
  const phaseNorm = toFiniteNumber(preset.phase, 3.0) / 3.0;
  const morseSlot11 = toFiniteNumber(
    preset.morse_gain ?? preset.synth?.morse_gain,
    0.0
  );

  f32[0] = 0.0; f32[1] = carrierHz; f32[2] = beatHz; f32[3] = 0.85; f32[4] = mMode; f32[5] = nMode; f32[6] = 0.15; f32[7] = harmonicLock; f32[8] = 1.0; f32[9] = resonanceGain; f32[10] = Math.min(1.0, Math.max(0.0, vertebraeCount / 33.0)); f32[11] = morseSlot11;

  return {
    buffer: f32.buffer instanceof ArrayBuffer ? f32.buffer : new Float32Array(f32).buffer,
    f32,
    byteLength: 48,
    rows: {
      u_row0: [f32[0], f32[1], f32[2], f32[3]],
      u_row1: [f32[4], f32[5], f32[6], f32[7]],
      u_row2: [f32[8], f32[9], f32[10], f32[11]],
    },
    resolved: {
      mMode,
      nMode,
      resonanceGain,
      vertebraeCount,
      harmonicLock,
      carrierHz,
      beatHz,
      morseSlot11,
    },
  };
}

/**
 * Convenience helper to upload the mapped 48-byte UBO directly via WebGL2 bufferSubData.
 */
export function uploadPhase3PresetToWebGL2Ubo(
  gl: WebGL2RenderingContext,
  uboBuffer: WebGLBuffer,
  preset: Phase3PresetPayload,
  target?: Float32Array
): ArohaTelemetryUboMapping {
  const mapped = mapPhase3PresetToTelemetryUbo(preset, target);
  gl.bindBuffer(gl.UNIFORM_BUFFER, uboBuffer);
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, mapped.f32.subarray(0, 12));
  return mapped;
}