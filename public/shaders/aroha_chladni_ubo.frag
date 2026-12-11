#version 300 es
precision highp float;

layout(std140) uniform ArohaTelemetryUBO {
  vec4 u_row0; // slots 0..3
  vec4 u_row1; // slots 4..7
  vec4 u_row2; // slots 8..11
} aroha_ubo;

#ifndef AROHA_UBO_SLOT_MACROS
#define AROHA_UBO_SLOT_MACROS
#define AROHA_TIME_SEC       aroha_ubo.u_row0.x
#define AROHA_CARRIER_HZ     aroha_ubo.u_row0.y
#define AROHA_BEAT_HZ        aroha_ubo.u_row0.z
#define AROHA_AMPLITUDE      aroha_ubo.u_row0.w
#define AROHA_MODE_M         aroha_ubo.u_row1.x
#define AROHA_MODE_N         aroha_ubo.u_row1.y
#define AROHA_DAMPING        aroha_ubo.u_row1.z
#define AROHA_HARMONIC_MIX   aroha_ubo.u_row1.w
#define AROHA_FOCUS_LEVEL    aroha_ubo.u_row2.x
#define AROHA_RESONANCE_GAIN aroha_ubo.u_row2.y
#define AROHA_AUX_PARAM0     aroha_ubo.u_row2.z
#define AROHA_AUX_PARAM1     aroha_ubo.u_row2.w
#endif

in vec2 v_uv;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float morseEnv = clamp(AROHA_AUX_PARAM1, 0.0, 1.0);
  if (morseEnv > 0.001) {
    p += normalize(p + vec2(1e-5)) * (morseEnv * 0.045 * sin(length(p) * TWO_PI + AROHA_TIME_SEC * 6.0));
  }

  float m = max(1.0, AROHA_MODE_M);
  float n = max(1.0, AROHA_MODE_N);
  float resonance = clamp(AROHA_RESONANCE_GAIN, 0.05, 4.0);
  float t = AROHA_TIME_SEC;

  float wave = cos(n * PI * p.x) * cos(m * PI * p.y)
             - cos(m * PI * p.x) * cos(n * PI * p.y);
  float nodal = 1.0 - smoothstep(0.0, 0.08 + (1.0 - clamp(resonance, 0.0, 1.0)) * 0.12, abs(wave));

  float pulse = 0.85 + 0.15 * sin(t * 2.0 + AROHA_CARRIER_HZ * 0.01);
  vec3 lockedCol = vec3(0.15, 0.85, 0.95);
  vec3 openCol   = vec3(0.95, 0.45, 0.15);
  float lockMix  = clamp(AROHA_HARMONIC_MIX, 0.0, 1.0);
  float gate     = clamp(max(AROHA_AMPLITUDE, 0.35), 0.0, 1.0);

  vec3 baseCol = mix(openCol, lockedCol, lockMix);
  vec3 outCol = baseCol * nodal * resonance * pulse * gate;
  if (morseEnv > 0.001) {
    vec3 morseTint = vec3(1.0, 0.78, 0.28);
    outCol = mix(outCol, morseTint, clamp(nodal * morseEnv * 0.65, 0.0, 0.85)) + morseTint * (nodal * morseEnv * 0.35);
  }
  fragColor = vec4(outCol, 1.0);
}