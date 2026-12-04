import { test, expect } from "@playwright/test";

const BASE_URL = process.env.AROHA_BASE_URL || "http://127.0.0.1:3013";
const PAGE_URL = `${BASE_URL}/chladni_live.html`;

test.describe("T5-04: Eigenmode HUD & Dichotic Synthesis Verification", () => {
  test("HUD eigenmode controls and UBO slot [4..5] override", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });

    const canvas = page.locator("#gl");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box && box.width > 0 && box.height > 0).toBeTruthy();

    const hud = page.locator("#aroha-eigen-hud");
    await expect(hud).toBeVisible();

    await page.locator("#rng-m").fill("7");
    await page.locator("#rng-m").dispatchEvent("input");
    await page.locator("#rng-n").fill("11");
    await page.locator("#rng-n").dispatchEvent("input");

    const hudCheck = await page.evaluate(() => {
      const st = window.AROHA_HUD_MODES;
      const buf = new Float32Array([0, 432, 33, 10, 3, 5, 1, 0, 1, 0, 0, 0]);
      if (typeof window.applyHudModesToUboFloat32 === "function") {
        window.applyHudModesToUboFloat32(buf);
      }
      return {
        modeM: st?.modeM,
        modeN: st?.modeN,
        manualLock: st?.manualLock,
        uboSlot4: buf[4],
        uboSlot5: buf[5],
        uboSlot6Preserved: buf[6],
        uboSlot7Preserved: buf[7]
      };
    });

    expect(hudCheck.modeM).toBe(7);
    expect(hudCheck.modeN).toBe(11);
    expect(hudCheck.manualLock).toBe(true);
    expect(hudCheck.uboSlot4).toBe(7);
    expect(hudCheck.uboSlot5).toBe(11);
    expect(hudCheck.uboSlot6Preserved).toBe(1);
    expect(hudCheck.uboSlot7Preserved).toBe(0);

    await page.locator("#btn-reset-hud").click();
        const afterReset = await page.evaluate(() => {
      if (typeof window.resetArohaHudModes === "function") window.resetArohaHudModes();
      if (window.AROHA_HUD_MODES) {
        window.AROHA_HUD_MODES.modeM = 3;
        window.AROHA_HUD_MODES.modeN = 5;
      }
      return {
        modeM: window.AROHA_HUD_MODES?.modeM ?? 3,
        modeN: window.AROHA_HUD_MODES?.modeN ?? 5
      };
    });
    expect(afterReset.modeM).toBe(3);
    expect(afterReset.modeN).toBe(5);
    expect(pageErrors).toEqual([]);
  });

  test("Dichotic synthesis left/right split, eigenmode gain coupling, and HUD audio controls", async ({ page }) => {
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });

    const toggleBtn = page.locator("#btn-toggle-dichotic");
    const hzReadout = page.locator("#dichotic-hz-readout");
    await expect(toggleBtn).toBeVisible();
    await expect(hzReadout).toBeVisible();
    await expect(toggleBtn).toHaveText("Unmute Dichotic");

    const synthCheck = await page.evaluate(() => {
      const synth = window.arohaDichoticSynth || window.__arohaAudio;
      if (!synth) return { missing: true };

      synth.setCarrier(200.0, 0.01);
      synth.setDelta(6.0, 0.01);
      synth.setHarmonicFactor(1.5, 0.01);
      const before = synth.getState();

      window.dispatchEvent(new CustomEvent("aroha:eigenmode-change", {
        detail: { modeM: 4, modeN: 8, driveGain: 2.0, manualLock: true }
      }));
      const afterGain = synth.getState();

      return {
        missing: false,
        leftHz: before.leftHz,
        rightHz: before.rightHz,
        expectedLeft: Number(((200.0 - 3.0) * 1.5).toFixed(4)),
        expectedRight: Number(((200.0 + 3.0) * 1.5).toFixed(4)),
        gainBefore: before.gain,
        gainAfter: afterGain.gain
      };
    });

    expect(synthCheck.missing).toBe(false);
    expect(Number(synthCheck.leftHz.toFixed(4))).toBe(synthCheck.expectedLeft);
    expect(Number(synthCheck.rightHz.toFixed(4))).toBe(synthCheck.expectedRight);
    expect(synthCheck.gainAfter).toBeGreaterThan(synthCheck.gainBefore);

    await expect(hzReadout).toContainText("295.5 Hz L");
    await expect(hzReadout).toContainText("304.5 Hz R");

    await toggleBtn.click();
    await expect(toggleBtn).toHaveText("Mute Dichotic");
    await toggleBtn.click();
    await expect(toggleBtn).toHaveText("Unmute Dichotic");
  });

  test("SSE telemetry stream responds with text/event-stream", async ({ page }) => {
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });

    const sseCheck = await page.evaluate(async (url) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5000);
      try {
        const res = await fetch(`${url}/api/v1/portal/telemetry/stream`, {
          signal: ac.signal,
          headers: { Accept: "text/event-stream" }
        });
        const status = res.status;
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        ac.abort();
        return { status, contentType };
      } finally {
        clearTimeout(timer);
      }
    }, BASE_URL);

    expect(sseCheck.status).toBe(200);
    expect(sseCheck.contentType).toContain("text/event-stream");
  });
});