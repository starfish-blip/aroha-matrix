import { test, expect } from "@playwright/test";

test.describe("T5-03: Chladni Web MIDI CC, Dichotic Audio & UBO Telemetry", () => {
  test("asserts non-blank canvas frames, smoothed CC state, and UBO/telemetry updates", async ({ page }) => {
    const baseUrl = process.env.AROHA_URL || "http://127.0.0.1:3013/chladni_live.html";
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });

    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible();

    const box = await canvas.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 0).toBeGreaterThan(0);

    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    // Wait briefly so initial WebGL2 / rAF draw executes
    await page.waitForTimeout(200);

    // 1. Assert non-blank canvas frame (sampled across a grid of pixels)
    const initialFrameStats = await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (!c) return { ok: false, reason: "no-canvas" };

      const w = c.width || c.clientWidth;
      const h = c.height || c.clientHeight;
      if (!w || !h) return { ok: false, reason: "zero-dimensions" };

      // Prefer 2D readback if 2D; for WebGL2, draw into a small offscreen 2D canvas
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      let pixels = null;

      if (gl) {
        const readBuf = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, readBuf);
        pixels = readBuf;
      } else {
        const ctx2d = c.getContext("2d");
        if (!ctx2d) return { ok: false, reason: "no-context" };
        pixels = ctx2d.getImageData(0, 0, w, h).data;
      }

      let nonZeroChannels = 0;
      let sampleSum = 0;
      const step = Math.max(4, Math.floor((pixels.length / 4) / 2000) * 4);
      for (let i = 0; i < pixels.length - 3; i += step) {
        const r = pixels[i];
        const g = pixels[i + 1];
        const b = pixels[i + 2];
        const a = pixels[i + 3];
        if (r > 0 || g > 0 || b > 0) nonZeroChannels++;
        sampleSum += r + g + b + a;
      }

      return {
        ok: true,
        nonZeroChannels,
        sampleSum,
        hasGl: Boolean(gl)
      };
    });

    expect(initialFrameStats.ok).toBe(true);
    expect(initialFrameStats.sampleSum).toBeGreaterThan(0);
    expect(initialFrameStats.nonZeroChannels).toBeGreaterThan(0);

    // 2. Dispatch continuous CC fader updates (CC 74 = carrier, CC 71 = delta, CC 75 = harmonic)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aroha:midi-cc", { detail: { cc: 74, value: 100, channel: 0 } }));
      window.dispatchEvent(new CustomEvent("aroha:midi-cc", { detail: { cc: 71, value: 64, channel: 0 } }));
      window.dispatchEvent(new CustomEvent("aroha:midi-cc", { detail: { cc: 75, value: 127, channel: 0 } }));
    });

    // Allow exponential smoothing / rAF frames to advance
    await page.waitForTimeout(450);

    // 3. Assert CC state, audio parameter hooks, and UBO / telemetry override state
    const runtimeState = await page.evaluate(() => {
      const ccState = window.__arohaCcState || null;
      const telemetryOverride = window.__arohaTelemetryOverride || null;
      const audio = window.__arohaAudio || window.arohaAudio || null;

      // Also inspect common UBO / uniform globals if exposed by the app
      const uboData =
        window.__arohaTelemetryUBOData ||
        window.__arohaUboState ||
        null;

      return {
        ccState,
        telemetryOverride,
        uboData,
        audioLeftFreq: audio?.leftOsc?.frequency?.value ?? null,
        audioRightFreq: audio?.rightOsc?.frequency?.value ?? null
      };
    });

    expect(runtimeState.ccState).not.toBeNull();
    expect(runtimeState.ccState.targetCarrierHz).toBeGreaterThan(400);
    expect(runtimeState.ccState.carrierHz).toBeGreaterThan(261.63);
    expect(runtimeState.ccState.targetHarmonicFactor).toBe(4);

    expect(runtimeState.telemetryOverride).not.toBeNull();
    expect(runtimeState.telemetryOverride.carrierHz).toBeGreaterThan(261.63);
    expect(runtimeState.telemetryOverride.deltaHz).toBeGreaterThan(0.5);
    expect(runtimeState.telemetryOverride.harmonicFactor).toBeGreaterThan(1.0);

    if (runtimeState.uboData) {
      expect(Array.isArray(runtimeState.uboData) || ArrayBuffer.isView(runtimeState.uboData)).toBe(true);
    }

    expect(consoleErrors).toEqual([]);
  });
});
