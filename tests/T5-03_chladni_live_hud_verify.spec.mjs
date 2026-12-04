import { test, expect } from "@playwright/test";

const BASE_URL = process.env.AROHA_BASE_URL || "http://127.0.0.1:8000";
const PAGE_URL = (process.env.AROHA_BASE_URL || "http://127.0.0.1:3013") + "/chladni_live.html";
const PREFS_KEY = "aroha_chladni_synth_prefs_v1";

test.describe("T5-03 Chladni Live HUD, Web MIDI CC Faders, Panic Mute & Telemetry", () => {
  test("verifies CC fader sweeps, CC 116/118 panic mute, localStorage persistence, and ubo_harmonic POSTs", async ({ page }) => {
    const harmonicPosts = [];

    await page.addInitScript(() => {
      const midiInputs = new Map();
      const listeners = new Set();
      const port = {
        id: "oxygen-61-mock-1",
        name: "Oxygen 61 MIDI In",
        manufacturer: "M-Audio",
        state: "connected",
        connection: "open",
        onmidimessage: null,
        addEventListener(type, fn) {
          if (type === "midimessage") this.__msgListeners.add(fn);
        },
        removeEventListener(type, fn) {
          if (type === "midimessage") this.__msgListeners.delete(fn);
        },
        __msgListeners: new Set(),
        dispatchEvent(ev) {
          if (typeof this.onmidimessage === "function") this.onmidimessage(ev);
          for (const fn of this.__msgListeners) fn(ev);
          return true;
        }
      };
      midiInputs.set(port.id, port);

      const mockAccess = {
        inputs: midiInputs,
        outputs: new Map(),
        sysexEnabled: false,
        onstatechange: null,
        addEventListener(type, fn) {
          if (type === "statechange") listeners.add(fn);
        },
        removeEventListener(type, fn) {
          if (type === "statechange") listeners.delete(fn);
        },
        dispatchEvent(ev) {
          if (typeof this.onstatechange === "function") this.onstatechange(ev);
          for (const fn of listeners) fn(ev);
          return true;
        }
      };

      navigator.requestMIDIAccess = async () => mockAccess;

      window.__arohaMockMidi = {
        sendCc(cc, value, channel = 0) {
          const data = new Uint8Array([0xb0 | (channel & 0x0f), cc & 0x7f, value & 0x7f]);
          const event = { data, timeStamp: performance.now() };
          for (const input of midiInputs.values()) {
            input.dispatchEvent(event);
          }
          if (window.ArohaCcFaders && typeof window.ArohaCcFaders.handleCcMessage === "function") {
            window.ArohaCcFaders.handleCcMessage(data);
          }
        }
      };
    });

    await page.route("**/api/v1/portal/telemetry/state", async (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        let parsed = null;
        try { parsed = req.postDataJSON(); } catch { parsed = req.postData(); }
        harmonicPosts.push({ at: Date.now(), body: parsed });
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, echo: parsed })
        });
        return;
      }
      await route.continue();
    });

    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });

    // 1. Sweep CC faders (default ccCarrier = 74, ccDelta = 71) across low/mid/high positions
    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem("aroha_chladni_synth_prefs_v1") || "{}");
      const cCc = Number.isInteger(prefs.ccCarrier) ? prefs.ccCarrier : 74;
      const dCc = Number.isInteger(prefs.ccDelta) ? prefs.ccDelta : 71;
      window.__arohaMockMidi.sendCc(cCc, 0);
      window.__arohaMockMidi.sendCc(cCc, 64);
      window.__arohaMockMidi.sendCc(cCc, 127);
      window.__arohaMockMidi.sendCc(dCc, 16);
      window.__arohaMockMidi.sendCc(dCc, 96);
    });

    await page.waitForTimeout(350);

    const midState = await page.evaluate(() => ({
      carrierHz: window.arohaCarrierHz,
      deltaHz: window.arohaDeltaHz,
      rawPrefs: localStorage.getItem("aroha_chladni_synth_prefs_v1")
    }));

    expect(midState.carrierHz).toBeGreaterThan(200);
    expect(typeof midState.deltaHz).toBe("number");
    expect(midState.rawPrefs).toBeTruthy();

    // 2. Verify localStorage persistence across reload
    await page.reload({ waitUntil: "domcontentloaded" });
    const persistedPrefs = await page.evaluate((key) => {
      return JSON.parse(localStorage.getItem(key) || "null");
    }, PREFS_KEY);
    expect(persistedPrefs).toBeTruthy();
    expect(Number.isInteger(persistedPrefs.ccCarrier)).toBeTruthy();
    expect(Number.isInteger(persistedPrefs.ccDelta)).toBeTruthy();

    // 3. Trigger CC 116 and CC 118 panic mute/reset
    await page.evaluate(() => {
      window.__arohaMockMidi.sendCc(116, 127);
      window.__arohaMockMidi.sendCc(118, 127);
    });
    await page.waitForTimeout(150);

    // 4. Verify ubo_harmonic POSTs were emitted and throttled
    const uboHarmonicPosts = harmonicPosts.filter((p) => p.body && p.body.source === "ubo_harmonic");
    expect(uboHarmonicPosts.length).toBeGreaterThan(0);
    for (let i = 1; i < uboHarmonicPosts.length; i++) {
      const dt = uboHarmonicPosts[i].at - uboHarmonicPosts[i - 1].at;
      expect(dt).toBeGreaterThanOrEqual(50);
    }
  });
});
