#version 300 es
precision highp float;

layout(std140) uniform ArohaTelemetryUBO {
    vec4 u_core;    // x: resonance, y: ubo_harmonic, z: vertebrae_count, w: focus_state
    vec4 u_chladni; // x: mode_m, y: mode_n, z: harmonic_lock, w: unlocked
    vec4 u_meta;    // x: u_time, yzw: reserved
};

in vec2 v_uv;
out vec4 fragColor;

const float PI = 3.14159265359;

void main() {
    vec2 p = v_uv * 2.0 - 1.0;
    float m = max(1.0, u_chladni.x);
    float n = max(1.0, u_chladni.y);
    float resonance = u_core.x;
    float t = u_meta.x;

    // Chladni standing-wave nodal equation
    float wave = cos(n * PI * p.x) * cos(m * PI * p.y)
               - cos(m * PI * p.x) * cos(n * PI * p.y);
    float nodal = 1.0 - smoothstep(0.0, 0.08 + (1.0 - resonance) * 0.12, abs(wave));

    // Subtle harmonic pulse driven by u_meta.x (u_time)
    float pulse = 0.85 + 0.15 * sin(t * 2.0 + u_core.y * 0.01);
    vec3 lockedCol = vec3(0.15, 0.85, 0.95);
    vec3 openCol   = vec3(0.95, 0.45, 0.15);
    vec3 baseCol   = mix(openCol, lockedCol, u_chladni.z);

    fragColor = vec4(baseCol * nodal * resonance * pulse * u_chladni.w, 1.0);
}