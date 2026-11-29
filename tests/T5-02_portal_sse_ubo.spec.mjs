import { test, expect } from '@playwright/test';

const PORTAL_BASE = 'http://127.0.0.1:3013';
const FASTAPI_BASE = 'http://127.0.0.1:8000';

test('T5-02: PortalUBOBridge connects to FastAPI SSE stream and updates 64-byte ArohaHarmonicBlock on POST /unlock', async ({ page, request }) => {
  await page.goto(PORTAL_BASE, { waitUntil: 'domcontentloaded' });

  // Mount a real WebGL2 context using chladni_portal.frag + PortalUBOBridge wired to FastAPI SSE
  const initOk = await page.evaluate(async (fastapiBase) => {
    const { PortalUBOBridge } = await import('/js/portal_ubo_bridge.js');
    const fragSrc = await (await fetch('/shaders/chladni_portal.frag')).text();
    const vertSrc = `#version 300 es
      in vec2 a_pos;
      out vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }`;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    document.body.appendChild(canvas);

    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 unavailable');

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s));
      }
      return s;
    };

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertSrc));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragSrc));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program));
    }
    gl.useProgram(program);

    const bridge = new PortalUBOBridge(gl, program, { lastState: {} }, {
      blockName: 'ArohaHarmonicBlock',
      bindingPoint: 0,
      sseUrl: `${fastapiBase}/api/v1/portal/telemetry/stream`,
    });

    window.__T502__ = { gl, program, bridge };
    return true;
  }, FASTAPI_BASE);

  expect(initOk).toBe(true);

  // Fire POST /unlock against live FastAPI backend
  const unlockRes = await request.post(`${FASTAPI_BASE}/api/v1/portal/unlock`, { data: {} });
  expect(unlockRes.ok()).toBe(true);
  const unlockJson = await unlockRes.json();
  expect(unlockJson.status).toBe('unlocked');

  // Wait for PortalUBOBridge to receive at least one live SSE telemetry frame
  await page.waitForFunction(() => Boolean(window.__T502__?.bridge?.sseTelemetry), { timeout: 5000 });

  // Upload frame and read back 64-byte ArohaHarmonicBlock from GPU memory
  const gpuState = await page.evaluate(() => {
    const { gl, bridge } = window.__T502__;
    bridge.update(performance.now());

    const out = new Float32Array(16);
    gl.bindBuffer(gl.UNIFORM_BUFFER, bridge.ubo);
    gl.getBufferSubData(gl.UNIFORM_BUFFER, 0, out);
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);

    bridge.dispose();
    return {
      byteLength: out.byteLength,
      floats: Array.from(out),
      sseTelemetry: bridge.sseTelemetry,
    };
  });

  expect(gpuState.byteLength).toBe(64);
  expect(gpuState.floats[0]).toBeGreaterThan(0); // m
  expect(gpuState.floats[1]).toBeGreaterThan(0); // n
  expect(gpuState.floats[2]).toBeGreaterThan(0); // carrier_hz
  expect(gpuState.floats[7]).toBe(1.0);          // unlocked
});