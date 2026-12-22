#version 300 es
precision highp float;

layout(std140) uniform ArohaTelemetryUBO {
  vec4 u_row0; // [0]=resonance, [1]=carrierHz, [2]=vertebrae/beat, [3]=focus/amplitude
  vec4 u_row1; // [4]=modeM, [5]=modeN, [6]=harmonicLock, [7]=unlocked/mix
  vec4 u_row2; // [8]=timeSec/midiPitch, [9]=midiGate/resBoost, [10]=cc74/aux0, [11]=morse408Env
} aroha_ubo;

#ifndef AROHA_UBO_SLOT_MACROS
#define AROHA_UBO_SLOT_MACROS
#define AROHA_RESONANCE_BASE aroha_ubo.u_row0.x
#define AROHA_CARRIER_HZ     aroha_ubo.u_row0.y
#define AROHA_BEAT_HZ        aroha_ubo.u_row0.z
#define AROHA_AMPLITUDE      aroha_ubo.u_row0.w
#define AROHA_MODE_M         aroha_ubo.u_row1.x
#define AROHA_MODE_N         aroha_ubo.u_row1.y
#define AROHA_HARMONIC_LOCK  aroha_ubo.u_row1.z
#define AROHA_HARMONIC_MIX   aroha_ubo.u_row1.w
#define AROHA_TIME_SEC       aroha_ubo.u_row2.x
#define AROHA_RESONANCE_GAIN aroha_ubo.u_row2.y
#define AROHA_AUX_PARAM0     aroha_ubo.u_row2.z
#define AROHA_AUX_PARAM1     aroha_ubo.u_row2.w
#endif

in vec2 v_uv;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;

float evalChladniMode(vec2 p, float m, float n) {
  return cos(n * PI * p.x) * cos(m * PI * p.y)
       - cos(m * PI * p.x) * cos(n * PI * p.y);
}

// Anti-aliased sharp nodal ridge driven by combined resonance sharpness and slot-11 Morse gate
float renderSharpNodal(float waveVal, float sharpness, float morseGate) {
  float aa = max(fwidth(waveVal) * 1.25, 0.0025);
  float dynamicWidth = mix(0.085, 0.014, clamp(sharpness + morseGate * 0.40, 0.0, 1.0));
  float ridge = 1.0 - smoothstep(0.0, dynamicWidth + aa, abs(waveVal));
  return ridge * (0.72 + 0.28 * morseGate);
}

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float t = AROHA_TIME_SEC;
  float morseEnv = clamp(AROHA_AUX_PARAM1, 0.0, 1.0);
  if (morseEnv > 0.001) {
    p += normalize(p + vec2(1e-5)) * (morseEnv * 0.038 * sin(length(p) * TWO_PI + t * 6.0));
  }

  float m = max(1.0, AROHA_MODE_M);
  float n = max(1.0, AROHA_MODE_N);

  // Base resonance from slot 0 (with visible idle floor) + MIDI gate/boost from slot 9
  float baseRes   = max(clamp(AROHA_RESONANCE_BASE, 0.0, 2.0), 0.55);
  float midiBoost = clamp(AROHA_RESONANCE_GAIN, 0.0, 2.0);
  float resonance = clamp(baseRes + midiBoost * 0.65, 0.55, 2.5);
  float sharpness = clamp((resonance - 0.55) / 1.45, 0.0, 1.0);

  float wave  = evalChladniMode(p, m, n);
  float nodal = renderSharpNodal(wave, sharpness, morseEnv);

  // Keep idle frame deterministic for golden-diff stability; breathe smoothly on active 408.3 Hz Morse telemetry
  float pulse = 1.0 - 0.12 * morseEnv + 0.12 * morseEnv * sin(t * 2.5 + AROHA_CARRIER_HZ * 0.01);

  vec3 lockedCol = vec3(0.15, 0.85, 0.95);
  vec3 openCol   = vec3(0.95, 0.45, 0.15);
  float lockMix  = clamp(max(AROHA_HARMONIC_LOCK, AROHA_HARMONIC_MIX), 0.0, 1.0);
  float gate     = clamp(max(AROHA_AMPLITUDE, 0.35), 0.0, 1.0);

  vec3 baseCol = mix(openCol, lockedCol, lockMix);
  vec3 outCol  = baseCol * nodal * resonance * pulse * gate;

  if (morseEnv > 0.001) {
    vec3 morseCore    = vec3(1.0, 0.90, 0.62);
    vec3 morseHaloCol = vec3(1.0, 0.72, 0.22);
    float haloDecay   = mix(9.0, 5.0, morseEnv);
    float morseHalo   = exp(-abs(wave) * haloDecay) * morseEnv;
    outCol = mix(outCol, morseCore, clamp(nodal * morseEnv * 0.80, 0.0, 0.92));
    outCol += morseHaloCol * (morseHalo * 0.45) + morseCore * (nodal * morseEnv * 0.25);
    vec3 over = max(outCol - vec3(0.85), vec3(0.0));
    outCol = min(outCol, vec3(0.85)) + over / (vec3(1.0) + over * 1.4);
  }

  fragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}
