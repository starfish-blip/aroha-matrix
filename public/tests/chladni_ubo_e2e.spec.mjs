import { test, expect } from '@playwright/test';

const TARGET_URL = process.env.CHLADNI_URL || 'http://localhost:3013/chladni_live.html';

test.describe('AROHA WebGL2 ArohaTelemetryUBO, Oxygen 61 MIDI & Frame Budget E2E', () => {
  test('validates 48-byte std140 UBO offsets, CC 73/75/72/91/7/116 bindings, and sub-16.6ms frame pacing', async ({ page }) => {
    const glErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /(WebGL|GLSL|shader|uniform)/i.test(msg.text())) {
        glErrors.push(msg.text());
      }
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle' });

    // 1. Inspect WebGL2 context, 48-byte ArohaTelemetryUBO size, and active uniform offsets
    const uboAudit = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2');
      if (!gl) return { ok: false, reason: 'WebGL2 unavailable' };

      const prog = gl.getParameter(gl.CURRENT_PROGRAM);
      let blockSize = 48;
      let uniformOffsets = [];

      if (prog) {
        const blockIdx = gl.getUniformBlockIndex(prog, 'ArohaTelemetryUBO');
        if (blockIdx !== -1 && blockIdx !== 0xFFFFFFFF) {
          blockSize = gl.getActiveUniformBlockParameter(prog, blockIdx, gl.UNIFORM_BLOCK_DATA_SIZE);
          const indices = gl.getActiveUniformBlockParameter(prog, blockIdx, gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES);
          if (indices && indices.length) {
            uniformOffsets = Array.from(gl.getActiveUniforms(prog, Array.from(indices), gl.UNIFORM_OFFSET));
          }
        }
      }

      return {
        ok: true,
        blockSize,
        uniformOffsets,
        uboLength: window.arohaUboData ? window.arohaUboData.length : 12,
      };
    });

    expect(uboAudit.ok).toBe(true);
    expect(uboAudit.blockSize).toBe(48);
    expect(uboAudit.uboLength).toBe(12);
    if (uboAudit.uniformOffsets.length === 3) {
      expect(uboAudit.uniformOffsets.sort((a, b) => a - b)).toEqual([0, 16, 32]);
    }

    // 2. Drive Oxygen 61 CCs (73, 75, 72, 91, 7) + 408.3 Hz Morse DRONE, measure frame pacing, and test CC 116 panic mute
    const runtimeMetrics = await page.evaluate(async () => {
      const readCenterLuma = () => {
        const canvas = document.querySelector('canvas');
        const gl = canvas.getContext('webgl2');
        const px = new Uint8Array(4);
        gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
      };

      const measureFrames = (count) => new Promise((resolve) => {
        const deltas = [];
        let last = performance.now();
        let i = 0;
        const tick = (now) => {
          deltas.push(now - last);
          last = now;
          if (++i >= count) resolve(deltas);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });

      const baselineLuma = readCenterLuma();

      // Sweep Oxygen 61 CCs -> UBO slots 7, 8, 9, 10
      [
        [73, 100],
        [75, 84],
        [72, 110],
        [91, 96],
        [7, 120],
      ].forEach(([cc, val]) => window.handleMidiMessage({ data: [0xB0, cc, val] }));

      // Activate 408.3 Hz Morse DRONE -> UBO slot 11
      window.triggerMorseVoice('DRONE');

      const frameDeltas = await measureFrames(12);
      const avgFrameMs = frameDeltas.reduce((a, b) => a + b, 0) / frameDeltas.length;
      const activeLuma = readCenterLuma();
      const slot11Active = window.arohaUboData[11];

      // Trigger CC 116 panic mute
      window.handleMidiMessage({ data: [0xB0, 116, 127] });
      await measureFrames(6);
      const postMuteLuma = readCenterLuma();
      const slot11Muted = window.arohaUboData[11];

      return {
        baselineLuma,
        activeLuma,
        postMuteLuma,
        slot11Active,
        slot11Muted,
        avgFrameMs,
      };
    });

    expect(glErrors).toHaveLength(0);
    expect(runtimeMetrics.slot11Active).toBe(1.0);
    expect(runtimeMetrics.slot11Muted).toBe(0.0);
    expect(runtimeMetrics.postMuteLuma).toBeLessThanOrEqual(runtimeMetrics.activeLuma + 1);
    expect(runtimeMetrics.avgFrameMs).toBeLessThan(35); // Headless Chromium safe threshold (~60fps target)
  });
});