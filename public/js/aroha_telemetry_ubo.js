export const UBO_BINDING_POINT = 0;
export const UBO_BYTE_LENGTH = 48; // 3 x vec4 (12 x float32)

const uboData = new Float32Array(12);

let targetResonance = 0.0;
let targetModeM = 5.0;
let targetModeN = 7.0;
let hasInitialFrame = false;
let lastNowMs = null;

export function initArohaUBO(gl, program) {
  const blockIndex = gl.getUniformBlockIndex(program, "ArohaTelemetryUBO");
  if (blockIndex === gl.INVALID_INDEX) {
    throw new Error("ArohaTelemetryUBO block not found in shader program.");
  }
  gl.uniformBlockBinding(program, blockIndex, UBO_BINDING_POINT);

  const uboBuffer = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, uboBuffer);
  gl.bufferData(gl.UNIFORM_BUFFER, UBO_BYTE_LENGTH, gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, UBO_BINDING_POINT, uboBuffer);
  gl.bindBuffer(gl.UNIFORM_BUFFER, null);

  return uboBuffer;
}

export function packTelemetryFrame(frame) {
  const nextResonance = Number(frame.resonance ?? 0.0);
  targetResonance = nextResonance;

  uboData[1] = Number(frame.ubo_harmonic ?? 432.0);
  uboData[2] = Number(frame.vertebrae_count ?? 33.0);
  uboData[3] = Number(frame.focus_state ?? 10.0);

  const nextM = Number(frame.chladni_mode?.[0] ?? 1.0);
  const nextN = Number(frame.chladni_mode?.[1] ?? 1.0);
  targetModeM = nextM;
  targetModeN = nextN;

  // Snap on first SSE packet; subsequent updates lerp smoothly in uploadArohaUBO
  if (!hasInitialFrame) {
    uboData[0] = nextResonance;
    uboData[4] = nextM;
    uboData[5] = nextN;
    hasInitialFrame = true;
  }

  uboData[6] = frame.harmonic_lock ? 1.0 : 0.0;
  uboData[7] = frame.unlocked ? 1.0 : 0.0;
}

export function uploadArohaUBO(gl, uboBuffer, nowMs, modeLerpRate = 6, resonanceLerpRate = 5) {
  const dt = lastNowMs === null ? 0.016 : Math.min(Math.max((nowMs - lastNowMs) * 0.001, 0.0), 0.1);
  lastNowMs = nowMs;

  if (hasInitialFrame) {
    const resAlpha = 1.0 - Math.exp(-resonanceLerpRate * dt);
    const dr = targetResonance - uboData[0];
    uboData[0] = Math.abs(dr) < 1e-5 ? targetResonance : uboData[0] + dr * resAlpha;

    const modeAlpha = 1.0 - Math.exp(-modeLerpRate * dt);
    const dm = targetModeM - uboData[4];
    const dn = targetModeN - uboData[5];
    uboData[4] = Math.abs(dm) < 1e-4 ? targetModeM : uboData[4] + dm * modeAlpha;
    uboData[5] = Math.abs(dn) < 1e-4 ? targetModeN : uboData[5] + dn * modeAlpha;
  }

  uboData[8] = nowMs * 0.001;
  gl.bindBuffer(gl.UNIFORM_BUFFER, uboBuffer);
    if (typeof window !== 'undefined' && typeof window.applyHudModesToUboFloat32 === 'function') {
    window.applyHudModesToUboFloat32(uboData);
  }
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uboData);
  gl.bindBuffer(gl.UNIFORM_BUFFER, null);
}

export function getUboView() {
  return uboData;
}