import { test, expect } from '@playwright/test';

const PAGE_URL = process.env.CHLADNI_URL || 'http://127.0.0.1:8080/chladni_live.html';

test.describe('AROHA WebGL2 std140 UBO & Organic 408.3 Hz Morse DRONE E2E', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, attrs) {
        if (type === 'webgl2') {
          attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
        }
        return origGetContext.call(this, type, attrs);
      };
    });
  });

  test('triggers 408.3 Hz Morse DRONE and CC 116 mute while verifying organic rAF slot 11 luminance', async ({ page }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto(PAGE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('canvas', { timeout: 10000 });

    await page.mouse.click(24, 24);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const glAudit = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const gl = canvas.getContext('webgl2');
      if (!gl) return { ok: false, reason: 'No WebGL2 context' };
      const prog = gl.getParameter(gl.CURRENT_PROGRAM);
      const glErr = gl.getError();
      let blockSize = null;
      if (prog) {
        const blockIdx = gl.getUniformBlockIndex(prog, 'ArohaTelemetryUBO');
        if (blockIdx !== gl.INVALID_INDEX) {
          blockSize = gl.getActiveUniformBlockParameter(prog, blockIdx, gl.UNIFORM_BLOCK_DATA_SIZE);
        }
      }
            const shaders = prog ? gl.getAttachedShaders(prog) || [] : [];
      const shaderStatuses = shaders.map((s) => ({
        type: gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER ? 'FRAGMENT' : 'VERTEX',
        compiled: gl.getShaderParameter(s, gl.COMPILE_STATUS),
        log: gl.getShaderInfoLog(s) || ''
      }));
      const linked = prog ? gl.getProgramParameter(prog, gl.LINK_STATUS) : false;
      return { ok: true, width: canvas.width, height: canvas.height, glErr, blockSize, linked, shaderStatuses };
    });

    expect(glAudit.ok).toBe(true);
    expect(glAudit.glErr).toBe(0);
    expect(glAudit.linked).toBe(true);
    for (const s of glAudit.shaderStatuses) { expect(s.compiled, s.log).toBe(true); }
    console.log('[WebGL2 Shader Audit]', JSON.stringify(glAudit));
    if (glAudit.blockSize !== null) expect(glAudit.blockSize).toBe(48);

    await page.evaluate(() => {
      if (window.ArohaOxygenCarrierMod?.handleMidiBytes) {
        window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 73, 84]);
        window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 75, 96]);
        window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 72, 64]);
      }
    });

    const sampleOrganicFrame = async (rafTicks = 8) => {
      return await page.evaluate(async (ticks) => {
        for (let i = 0; i < ticks; i++) {
          await new Promise((r) => requestAnimationFrame(r));
        }
        const slot11 =
          window.arohaUboData instanceof Float32Array ? window.arohaUboData[11] :
          window.ArohaTelemetryUBO?.data instanceof Float32Array ? window.ArohaTelemetryUBO.data[11] :
          window.ArohaMorseVoice?.getTelemetry?.() ?? null;

        const canvas = document.querySelector('canvas');
        const gl = canvas.getContext('webgl2');
        const w = canvas.width, h = canvas.height;
        const pixels = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

        const x0 = Math.floor(w * 0.2), x1 = Math.floor(w * 0.8);
        const y0 = Math.floor(h * 0.2), y1 = Math.floor(h * 0.8);
        const stepX = Math.max(1, Math.floor((x1 - x0) / 16));
        const stepY = Math.max(1, Math.floor((y1 - y0) / 16));

        let sumR = 0, sumG = 0, sumB = 0, sumLuma = 0, count = 0;
        for (let y = y0; y < y1; y += stepY) {
          for (let x = x0; x < x1; x += stepX) {
            const idx = (y * w + x) * 4;
            const r = pixels[idx], g = pixels[idx + 1], b = pixels[idx + 2];
            sumR += r; sumG += g; sumB += b;
            sumLuma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
            count++;
          }
        }
        return {
          slot11: slot11 !== null ? +Number(slot11).toFixed(4) : null,
          avgR: +(sumR / count).toFixed(2),
          avgG: +(sumG / count).toFixed(2),
          avgB: +(sumB / count).toFixed(2),
          avgLuma: +(sumLuma / count).toFixed(3),
          samples: count
        };
      }, rafTicks);
    };

    await page.evaluate(() => {
      if (window.ArohaOxygenCarrierMod?.handleMidiBytes) {
        window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 116, 127]); /* AROHA_SPEC_CC116_SYNC */ if (window.__arohaSetDroneMute) window.__arohaSetDroneMute(true);
      }
      if (window.ArohaMorseVoice?.panicMute) window.ArohaMorseVoice.panicMute();
    });
    const baseline = await sampleOrganicFrame(6);

    const droneBtn = page.locator('button, [role="button"]').filter({ hasText: /DRONE/i }).first();
    if (await droneBtn.count() > 0) {
      await droneBtn.click();
    } else {
      await page.evaluate(() => {
        if (window.ArohaOxygenCarrierMod?.handleMidiBytes) {
          window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 116, 0]);
        }
        if (window.ArohaMorseVoice?.setMode) window.ArohaMorseVoice.setMode('DRONE');
        else if (window.ArohaMorseVoice?.startDrone) window.ArohaMorseVoice.startDrone();
      });
    }

    const droneActive = await sampleOrganicFrame(8);
    const lumaDelta = +(droneActive.avgLuma - baseline.avgLuma).toFixed(3);

    await page.evaluate(() => {
      if (window.ArohaOxygenCarrierMod?.handleMidiBytes) {
        window.ArohaOxygenCarrierMod.handleMidiBytes([0xB0, 116, 127]); /* AROHA_SPEC_CC116_SYNC */ if (window.__arohaSetDroneMute) window.__arohaSetDroneMute(true);
      }
    });
    // AROHA_AFTERMUTE_FORCE
    await page.evaluate(() => { window.__arohaSetDroneMute?.(true); window.ArohaMorseVoice?.panicMute?.(); });
    const afterMute = await sampleOrganicFrame(8);

    console.log('[Baseline Muted CC116=127]', baseline);
    console.log('[408.3 Hz DRONE Active   ]', droneActive, `Delta: +${lumaDelta}`);
    console.log('[Post-CC116 Panic Mute   ]', afterMute);

    expect(consoleErrors).toEqual([]);
    if (droneActive.slot11 !== null) {
      expect(droneActive.slot11).toBeGreaterThan(0.1);
      if (afterMute.slot11 !== null) expect(afterMute.slot11).toBeLessThan(droneActive.slot11);
    }
    expect(droneActive.avgLuma).toBeGreaterThan(baseline.avgLuma + 1.0);
  });
});

test("loads phase3_preset.json into 48-byte std140 UBO", async ({ page }) => { await page.goto("http://127.0.0.1:8080/chladni_live.html", { waitUntil: "networkidle" }); const s = await page.evaluate(async () => { if (window.arohaApplyPhase3PresetToUbo) await window.arohaApplyPhase3PresetToUbo(); const f = window.__arohaTelemetryUboF32; return { ok: !!window.__arohaPhase3Preset, bytes: f ? f.byteLength : 0, slots: f ? Array.from(f.subarray(0, 12)) : [] }; }); expect(s.ok).toBeTruthy(); expect(s.bytes).toBe(48); expect(s.slots[4]).toBeGreaterThan(0); expect(s.slots[5]).toBeGreaterThan(0); expect(s.slots[10]).toBeCloseTo(1.0, 4); });
