import { test, expect } from "@playwright/test";

const PAGE_URL = "http://127.0.0.1:3013/chladni_live.html";
const STATE_POST_PATH = "/api/v1/portal/telemetry/state";
const SYNTH_PREFS_KEY = "aroha_chladni_synth_prefs_v1";
const MIDI_BINDINGS_KEY = "aroha_oxygen61_bindings_v5";

const DEFAULT_TELEMETRY_STATE = {
  chladni_mode: [5, 7],
  focus_state: 12,
  harmonic_lock: true,
  ubo_harmonic: 449.5,
};

function waitForPostRoundTrip(page, predicate = () => true) {
  const reqPromise = page.waitForRequest((req) => {
    if (!req.url().includes(STATE_POST_PATH) || req.method() !== "POST") return false;
    return predicate(req.postDataJSON());
  });

  const resOrFailPromise = new Promise((resolve, reject) => {
    const cleanup = () => {
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
    };
    const onResponse = (res) => {
      if (res.url().includes(STATE_POST_PATH) && res.request().method() === "POST") {
        cleanup();
        resolve(res);
      }
    };
    const onFailed = async (req) => {
      if (req.url().includes(STATE_POST_PATH) && req.method() === "POST") {
        cleanup();
        const hudText = await page.locator("#post-status").textContent().catch(() => "");
        reject(
          new Error(
            `POST ${STATE_POST_PATH} failed in browser (${req.failure()?.errorText || "unknown"}). HUD #post-status="${hudText}"`
          )
        );
      }
    };
    page.on("response", onResponse);
    page.on("requestfailed", onFailed);
  });

  return { reqPromise, resOrFailPromise };
}

test.describe("T5-03: chladni_live.html WebGL2, HUD Controls, MIDI Rescan, PANIC (UI/Esc/CC116/CC118), Pitch Pair & Persistence", () => {
  test.beforeEach(async ({ page, request }) => {
    // Ensure backend starts at default Zenith-26 datum (449.5 Hz) before page load
    await request.post(`http://127.0.0.1:8000${STATE_POST_PATH}`, {
      data: DEFAULT_TELEMETRY_STATE,
    }).catch(() => {});

    // Inject synthetic Web MIDI shim simulating an M-Audio Oxygen 61 controller across reloads
    await page.addInitScript(() => {
      window.__midiAccessCount = 0;
      window.__sentMidiMessages = [];
      const mockInput = {
        id: "oxygen-61-mock-0",
        name: "Oxygen 61",
        manufacturer: "M-Audio",
        state: "connected",
        connection: "open",
        type: "input",
        onmidimessage: null,
        open: async () => {
          mockInput.connection = "open";
          return mockInput;
        },
      };
      const mockOutput = {
        id: "oxygen-61-out-0",
        name: "Oxygen 61 Out",
        manufacturer: "M-Audio",
        state: "connected",
        connection: "open",
        type: "output",
        send: (bytes) => {
          window.__sentMidiMessages.push(Array.from(bytes));
        },
      };
      const inputsMap = new Map([[mockInput.id, mockInput]]);
      const outputsMap = new Map([[mockOutput.id, mockOutput]]);
      const access = {
        inputs: inputsMap,
        outputs: outputsMap,
        sysexEnabled: false,
        onstatechange: null,
      };

      Object.defineProperty(navigator, "requestMIDIAccess", {
        configurable: true,
        writable: true,
        value: async () => {
          window.__midiAccessCount += 1;
          return access;
        },
      });

      window.__emitTestMidi = (bytes) => {
        if (typeof mockInput.onmidimessage === "function") {
          mockInput.onmidimessage({
            data: new Uint8Array(bytes),
            timeStamp: performance.now(),
          });
        }
      };
    });
  });

  test.afterEach(async ({ request }) => {
    await request.post(`http://127.0.0.1:8000${STATE_POST_PATH}`, {
      data: DEFAULT_TELEMETRY_STATE,
    }).catch(() => {});
  });

  test("verifies WebGL2 render, MIDI port details & RESCAN MIDI, telemetry POSTs, pitch-pair HUD, PANIC (UI/Esc/CC116/CC118), and RESET SYNTH", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(PAGE_URL, { waitUntil: "networkidle" });
    await page.evaluate(
      ([synthKey, midiKey]) => {
        localStorage.removeItem(synthKey);
        localStorage.removeItem(midiKey);
      },
      [SYNTH_PREFS_KEY, MIDI_BINDINGS_KEY]
    );
    await page.reload({ waitUntil: "networkidle" });

    // 1. Verify live SSE connection, Oxygen 61 port metadata pill, manual RESCAN MIDI, and pitch-pair warn state
    const pitchPairVal = page.locator("#pitch-pair-val");
    const midiPortDetails = page.locator("#midi-port-details");
    const midiStatus = page.locator("#midi-status");

    await expect(page.locator("#status")).toContainText("open", { timeout: 5000 });
    await expect(page.locator("#metrics")).toContainText("carrier=136.1Hz | ubo=449.5Hz");
    await expect(pitchPairVal).toHaveText("CARRIER 136.1 Hz | UBO 449.5 Hz");
    await expect(pitchPairVal).toHaveClass(/warn/);
    await expect(pitchPairVal).not.toHaveClass(/ok/);

    await expect(midiStatus).toHaveText(
      "MIDI: Oxygen 61 (A4 Overtone, B4 CW, CC73/91 Overtone Gain)"
    );
    await expect(midiPortDetails).toHaveText(
      "PORT: M-Audio Oxygen 61 [id:oxygen-61-mock-0 | connected/open] (1/1 in)"
    );
    await expect(midiPortDetails).toHaveClass(/ok/);

    const accessCallsBeforeRescan = await page.evaluate(() => window.__midiAccessCount);
    await page.locator("#midi-rescan-btn").click();

    await expect
      .poll(() => page.evaluate(() => window.__midiAccessCount))
      .toBeGreaterThan(accessCallsBeforeRescan);
    await expect(midiStatus).toHaveText(
      "MIDI: Oxygen 61 (A4 Overtone, B4 CW, CC73/91 Overtone Gain) [rescanned]"
    );
    await expect(midiPortDetails).toHaveText(
      "PORT: M-Audio Oxygen 61 [id:oxygen-61-mock-0 | connected/open] (1/1 in)"
    );
    await expect(midiPortDetails).toHaveClass(/ok/);

    // 2. Verify WebGL2 context, shader link state, and drawing buffer health
    const glCheck = await page.evaluate(() => {
      return new Promise((resolve) => {
        const canvas = document.getElementById("gl");
        if (!canvas) {
          resolve({ ok: false, reason: "missing #gl canvas" });
          return;
        }
        const gl = canvas.getContext("webgl2");
        if (!gl) {
          resolve({ ok: false, reason: "webgl2 context null" });
          return;
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const w = canvas.width;
            const h = canvas.height;
            const err = gl.getError();
            resolve({ ok: w > 0 && h > 0 && err === gl.NO_ERROR, width: w, height: h, glError: err });
          });
        });
      });
    });

    expect(glCheck.ok).toBe(true);

    // 3. Click eigenmode [6, 8] and assert POST payload + 200 response
    const modeTrip = waitForPostRoundTrip(page);
    const [modeReq, modeRes] = await Promise.all([
      modeTrip.reqPromise,
      modeTrip.resOrFailPromise,
      page.locator('.mode-btn[data-mode="6,8"]').click(),
    ]);

    expect(modeRes.status()).toBe(200);
    expect(modeReq.postDataJSON().chladni_mode).toEqual([6, 8]);
    await expect(page.locator('.mode-btn[data-mode="6,8"]')).toHaveClass(/active/);

    // 4. Sweep carrier slider to 216.0 Hz, sync UBO harmonic, and assert pitch-pair pill switches to green ok
    const carrierTrip = waitForPostRoundTrip(
      page,
      (body) => body && Math.abs(Number(body.ubo_harmonic) - 216.0) < 0.05
    );
    const carrierSlider = page.locator("#carrier-slider");
    const [carrierReq, carrierRes] = await Promise.all([
      carrierTrip.reqPromise,
      carrierTrip.resOrFailPromise,
      (async () => {
        await carrierSlider.fill("216.0");
        await carrierSlider.dispatchEvent("input");
      })(),
    ]);

    expect(carrierRes.status()).toBe(200);
    expect(carrierReq.postDataJSON().ubo_harmonic).toBeCloseTo(216.0, 1);
    await expect(page.locator("#carrier-val")).toHaveText("216.0 Hz");
    await expect(pitchPairVal).toHaveText("CARRIER 216.0 Hz = UBO 216.0 Hz");
    await expect(pitchPairVal).toHaveClass(/ok/);
    await expect(pitchPairVal).not.toHaveClass(/warn/);
    await expect(page.locator("#metrics")).toContainText("carrier=216.0Hz | ubo=216.0Hz");

    const deltaSlider = page.locator("#delta-slider");
    await deltaSlider.fill("7.50");
    await deltaSlider.dispatchEvent("input");
    await expect(page.locator("#delta-val")).toHaveText("7.50 Hz");

    // 5. Toggle 408.3 Hz overtone voice ON, bind unmapped CC 77 via LEARN CC, and switch to 16 WPM CW keying
    const overtoneBtn = page.locator("#overtone-btn");
    const morseModeBtn = page.locator("#morse-mode-btn");
    const overtoneGainSlider = page.locator("#overtone-gain-slider");
    const overtoneLearnBtn = page.locator('.axis-learn-btn[data-axis="overtone"]');
    const carrierLearnBtn = page.locator('.axis-learn-btn[data-axis="carrier"]');
    const deltaLearnBtn = page.locator('.axis-learn-btn[data-axis="delta"]');
    const midiLearnBtn = page.locator("#midi-learn-btn");

    await overtoneBtn.click();
    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: ON");
    await expect(overtoneBtn).toHaveClass(/active/);

    await overtoneLearnBtn.click();
    await expect(overtoneLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MOVE FADER/KNOB FOR OVERTONE");

    // Emit CC 77 value 102 (102 / 127 = 0.8031 -> 80%) from synthetic Oxygen 61
    await page.evaluate(() => window.__emitTestMidi([0xb0, 77, 102]));

    await expect(overtoneLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MIDI LEARN: OFF");
    await expect(overtoneGainSlider).toHaveValue("80");
    await expect(page.locator("#overtone-gain-val")).toHaveText("80%");
    await expect(midiStatus).toHaveText("MIDI cc:77 -> overtone gain 80%");

    await morseModeBtn.click();
    await expect(morseModeBtn).toHaveText("KEYING: 16 WPM CW");
    await expect(morseModeBtn).toHaveClass(/amber/);
    await expect(page.locator("#overtone-info")).toContainText("16 WPM CW [", { timeout: 3000 });
    await expect(page.locator("#overtone-info")).toContainText("(80% trim)");

    // 6. Arm MIDI Learn on Carrier, then click #panic-btn to verify immediate overtone mute, Learn disarm, and CC 120/123
    await carrierLearnBtn.click();
    await expect(carrierLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MOVE FADER/KNOB FOR CARRIER");

    await page.evaluate(() => {
      window.__sentMidiMessages.length = 0;
    });

    await page.locator("#panic-btn").click();

    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: OFF");
    await expect(overtoneBtn).not.toHaveClass(/active/);
    await expect(page.locator("#overtone-info")).toHaveText("16 WPM CW armed (80% trim) | muted");
    await expect(page.locator("#audio-btn")).toHaveText("AUDIO: OFF (ARM DICHOTIC)");
    await expect(page.locator("#audio-btn")).not.toHaveClass(/active/);
    await expect(page.locator("#audio-info")).toHaveText("PANIC [ui:panic]: dichotic & overtone buses ramped to 0.0");
    await expect(midiLearnBtn).toHaveText("MIDI LEARN: OFF");
    await expect(midiLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(carrierLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(midiStatus).toHaveText("MIDI: PANIC reset (Learn OFF, All Sound Off)");

    const sentAfterPanic = await page.evaluate(() => window.__sentMidiMessages);
    expect(sentAfterPanic).toContainEqual([0xb0, 120, 0]);
    expect(sentAfterPanic).toContainEqual([0xb0, 123, 0]);

    // 7. Re-enable overtone voice and arm MIDI Learn on Delta, then press Escape to verify keyboard PANIC shortcut
    await overtoneBtn.click();
    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: ON");
    await expect(overtoneBtn).toHaveClass(/active/);

    await deltaLearnBtn.click();
    await expect(deltaLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MOVE FADER/KNOB FOR DELTA");

    await page.keyboard.press("Escape");

    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: OFF");
    await expect(overtoneBtn).not.toHaveClass(/active/);
    await expect(page.locator("#overtone-info")).toHaveText("16 WPM CW armed (80% trim) | muted");
    await expect(page.locator("#audio-info")).toHaveText("PANIC [key:esc]: dichotic & overtone buses ramped to 0.0");
    await expect(midiLearnBtn).toHaveText("MIDI LEARN: OFF");
    await expect(midiLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(deltaLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(midiStatus).toHaveText("MIDI: PANIC reset (Learn OFF, All Sound Off)");

    // 8. Re-enable overtone voice and arm MIDI Learn on Carrier, then emit Oxygen 61 Stop CC 116 to verify PANIC override
    await overtoneBtn.click();
    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: ON");
    await expect(overtoneBtn).toHaveClass(/active/);

    await carrierLearnBtn.click();
    await expect(carrierLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MOVE FADER/KNOB FOR CARRIER");

    await page.evaluate(() => {
      window.__sentMidiMessages.length = 0;
      window.__emitTestMidi([0xb0, 116, 127]);
    });

    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: OFF");
    await expect(overtoneBtn).not.toHaveClass(/active/);
    await expect(page.locator("#overtone-info")).toHaveText("16 WPM CW armed (80% trim) | muted");
    await expect(page.locator("#audio-info")).toHaveText("PANIC [midi:cc:116]: dichotic & overtone buses ramped to 0.0");
    await expect(midiLearnBtn).toHaveText("MIDI LEARN: OFF");
    await expect(midiLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(carrierLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(midiStatus).toHaveText("MIDI: PANIC reset (Learn OFF, All Sound Off)");

    const sentAfterCc116 = await page.evaluate(() => window.__sentMidiMessages);
    expect(sentAfterCc116).toContainEqual([0xb0, 120, 0]);
    expect(sentAfterCc116).toContainEqual([0xb0, 123, 0]);

    // 9. Re-enable overtone voice and arm MIDI Learn on Overtone, then emit Oxygen 61 Stop CC 118 to verify PANIC override
    await overtoneBtn.click();
    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: ON");
    await expect(overtoneBtn).toHaveClass(/active/);

    await overtoneLearnBtn.click();
    await expect(overtoneLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveClass(/learn-armed/);
    await expect(midiLearnBtn).toHaveText("MOVE FADER/KNOB FOR OVERTONE");

    await page.evaluate(() => {
      window.__sentMidiMessages.length = 0;
      window.__emitTestMidi([0xb0, 118, 127]);
    });

    await expect(overtoneBtn).toHaveText("OVERTONE 408.3Hz: OFF");
    await expect(overtoneBtn).not.toHaveClass(/active/);
    await expect(page.locator("#overtone-info")).toHaveText("16 WPM CW armed (80% trim) | muted");
    await expect(page.locator("#audio-info")).toHaveText("PANIC [midi:cc:118]: dichotic & overtone buses ramped to 0.0");
    await expect(midiLearnBtn).toHaveText("MIDI LEARN: OFF");
    await expect(midiLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(overtoneLearnBtn).not.toHaveClass(/learn-armed/);
    await expect(midiStatus).toHaveText("MIDI: PANIC reset (Learn OFF, All Sound Off)");

    const sentAfterCc118 = await page.evaluate(() => window.__sentMidiMessages);
    expect(sentAfterCc118).toContainEqual([0xb0, 120, 0]);
    expect(sentAfterCc118).toContainEqual([0xb0, 123, 0]);

    // 10. Verify persisted synth prefs & learned CC 77 axis map in localStorage (and confirm CC 116/118 were not hijacked)
    const storedBeforeReload = await page.evaluate(
      ([synthKey, midiKey]) => ({
        synth: JSON.parse(localStorage.getItem(synthKey) || "null"),
        midi: JSON.parse(localStorage.getItem(midiKey) || "null"),
      }),
      [SYNTH_PREFS_KEY, MIDI_BINDINGS_KEY]
    );

    expect(storedBeforeReload.synth).toEqual({
      carrierHz: 216,
      deltaHz: 7.5,
      overtoneTrim: 0.8,
      morseKeyingMode: "cw",
    });
    expect(storedBeforeReload.midi?.axes?.["cc:77"]).toBe("overtone");
    expect(storedBeforeReload.midi?.axes?.["cc:116"]).toBeUndefined();
    expect(storedBeforeReload.midi?.axes?.["cc:118"]).toBeUndefined();

    // 11. Reload page and assert carrier, delta, pitch-pair ok lock, overtone trim, and CW keying restore
    await page.reload({ waitUntil: "networkidle" });

    await expect(page.locator("#carrier-slider")).toHaveValue("216");
    await expect(page.locator("#carrier-val")).toHaveText("216.0 Hz");
    await expect(pitchPairVal).toHaveText("CARRIER 216.0 Hz = UBO 216.0 Hz");
    await expect(pitchPairVal).toHaveClass(/ok/);
    await expect(page.locator("#delta-slider")).toHaveValue("7.5");
    await expect(page.locator("#delta-val")).toHaveText("7.50 Hz");
    await expect(page.locator("#overtone-gain-slider")).toHaveValue("80");
    await expect(page.locator("#overtone-gain-val")).toHaveText("80%");
    await expect(page.locator("#morse-mode-btn")).toHaveText("KEYING: 16 WPM CW");
    await expect(page.locator("#morse-mode-btn")).toHaveClass(/amber/);
    await expect(page.locator("#overtone-btn")).toHaveText("OVERTONE 408.3Hz: OFF");
    await expect(page.locator("#overtone-info")).toHaveText("16 WPM CW armed (80% trim) | muted");

    // Verify learned CC 77 still controls overtone gain after reload (51 / 127 = 0.4015 -> 40%)
    await page.evaluate(() => window.__emitTestMidi([0xb0, 77, 51]));
    await expect(page.locator("#overtone-gain-slider")).toHaveValue("40");
    await expect(page.locator("#overtone-gain-val")).toHaveText("40%");

    // 12. Click #reset-synth-btn and assert localStorage key removal + default pitch-pair lock restoration
    const resetTrip = waitForPostRoundTrip(
      page,
      (body) => body && Math.abs(Number(body.ubo_harmonic) - 136.1) < 0.05
    );
    const [resetReq, resetRes] = await Promise.all([
      resetTrip.reqPromise,
      resetTrip.resOrFailPromise,
      page.locator("#reset-synth-btn").click(),
    ]);

    expect(resetRes.status()).toBe(200);
    expect(resetReq.postDataJSON().ubo_harmonic).toBeCloseTo(136.1, 1);

    const storedAfterReset = await page.evaluate((key) => localStorage.getItem(key), SYNTH_PREFS_KEY);
    expect(storedAfterReset).toBeNull();

    await expect(page.locator("#carrier-slider")).toHaveValue("136.1");
    await expect(page.locator("#carrier-val")).toHaveText("136.1 Hz");
    await expect(pitchPairVal).toHaveText("CARRIER 136.1 Hz = UBO 136.1 Hz");
    await expect(pitchPairVal).toHaveClass(/ok/);
    await expect(page.locator("#metrics")).toContainText("carrier=136.1Hz | ubo=136.1Hz");
    await expect(page.locator("#delta-slider")).toHaveValue("4");
    await expect(page.locator("#delta-val")).toHaveText("4.00 Hz");
    await expect(page.locator("#overtone-gain-slider")).toHaveValue("35");
    await expect(page.locator("#overtone-gain-val")).toHaveText("35%");
    await expect(page.locator("#morse-mode-btn")).toHaveText("KEYING: DRONE");
    await expect(page.locator("#morse-mode-btn")).not.toHaveClass(/amber/);
    await expect(page.locator("#overtone-info")).toHaveText("3rd harmonic (136.1 × 3, 35% trim) | muted");

    expect(pageErrors).toEqual([]);
  });
});