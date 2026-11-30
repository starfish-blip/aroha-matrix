export const UBO_BINDING_POINT = 0;
export const UBO_BYTE_LENGTH = 48; // 3 x vec4 (12 x float32)

const uboData = new Float32Array(12);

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
  uboData[0] = Number(frame.resonance ?? 0.0);
  uboData[1] = Number(frame.ubo_harmonic ?? 432.0);
  uboData[2] = Number(frame.vertebrae_count ?? 33.0);
  uboData[3] = Number(frame.focus_state ?? 10.0);

  uboData[4] = Number(frame.chladni_mode?.[0] ?? 1.0);
  uboData[5] = Number(frame.chladni_mode?.[1] ?? 1.0);
  uboData[6] = frame.harmonic_lock ? 1.0 : 0.0;
  uboData[7] = frame.unlocked ? 1.0 : 0.0;
}

export function uploadArohaUBO(gl, uboBuffer, nowMs) {
  uboData[8] = nowMs * 0.001;
  gl.bindBuffer(gl.UNIFORM_BUFFER, uboBuffer);
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uboData);
  gl.bindBuffer(gl.UNIFORM_BUFFER, null);
}

export function getUboView() {
  return uboData;
}