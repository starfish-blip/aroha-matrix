import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8080/aroha_sound_object.html';

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist'
  ]
});

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });

  const navRes = await page.goto(url, { waitUntil: 'networkidle', timeout: 25000 });
  const httpStatus = navRes ? navRes.status() : 0;
  await page.waitForTimeout(500);

  const probeCanvas = () => page.evaluate(() => {
    const eng = window.__arohaSoundObj;
    if (!eng || !eng.gl) return { hasWebGL2: false };
    eng.render();
    const gl = eng.gl;
    const w = eng.canvas.width;
    const h = eng.canvas.height;
    const box = 48;
    const x = Math.max(0, Math.floor((w - box) / 2));
    const y = Math.max(0, Math.floor((h - box) / 2));
    const px = new Uint8Array(box * box * 4);
    gl.readPixels(x, y, box, box, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let maxLuma = 0;
    let sumLuma = 0;
    for (let i = 0; i < px.length; i += 4) {
      const l = (px[i] + px[i + 1] + px[i + 2]) / 3;
      if (l > maxLuma) maxLuma = l;
      sumLuma += l;
    }
    return {
      hasWebGL2: true,
      width: w,
      height: h,
      glError: gl.getError(),
      activeModes: eng.activeModeCount,
      yaw: Number(eng.yaw.toFixed(3)),
      maxCenterLuma: Number(maxLuma.toFixed(1)),
      avgCenterLuma: Number((sumLuma / (box * box)).toFixed(2)),
      renderer: gl.getParameter(gl.RENDERER)
    };
  });

  const beforeChord = await probeCanvas();

  // Play C major triad (C4, E4, G4 via A, D, G keys)
  await page.keyboard.down('a');
  await page.keyboard.down('d');
  await page.keyboard.down('g');
  await page.waitForTimeout(350);

  const duringChord = await probeCanvas();

  // Test Freeze, Shell toggle, Mode toggle, and Orbit drag
  await page.keyboard.press(' ');
  const frozenState = await page.evaluate(() => window.__arohaSoundObj.frozen);
  await page.locator('#btnShell').click();
  const shellState = await page.evaluate(() => window.__arohaSoundObj.shellMode);
  await page.locator('#btnColor').click();
  const colorMode = await page.evaluate(() => window.__arohaSoundObj.colorMode);

  const yawStart = duringChord.yaw;
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(820, 300, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const afterOrbit = await probeCanvas();

  await page.keyboard.up('a');
  await page.keyboard.up('d');
  await page.keyboard.up('g');

  // Verify watertight Wavefront OBJ export
  const objCheck = await page.evaluate(() => {
    const txt = window.__arohaSoundObj.exportObjMesh(24, 32);
    const vCount = (txt.match(/^v /gm) || []).length;
    const fCount = (txt.match(/^f /gm) || []).length;
    return { bytes: txt.length, vCount, fCount };
  });

  // Verify TinyLev TX framing + fragmented noisy 0x04 ping ACK + timeout handling
  const serialProbe = await page.evaluate(async () => {
    const bridge = window.__arohaTinyLevBridge;
    const packets = [];
    let respondPing = true;

    bridge.attachMockTransport((pkt) => {
      packets.push(Array.from(pkt));
      if (respondPing && pkt[0] === 0xAA && pkt[1] === 0x04) {
        const nonce = pkt[2];
        // Fragmented RX with leading stray 0x55 0x99 noise to test resync
        setTimeout(() => bridge.feedMockRxBytes(new Uint8Array([0x55, 0x99, 0x55, 0x04])), 10);
        setTimeout(() => bridge.feedMockRxBytes(new Uint8Array([nonce, 0x01, 0x80])), 25);
      }
    });

    await bridge.setEnabled(true);
    await bridge.setPhaseDeg(180, true);
    await bridge.stepPhase(2);
    const pingAck = await bridge.ping(0x5A, 500);
    await bridge.setEnabled(false);

    // Verify clean timeout when Nano does not reply
    respondPing = false;
    let timeoutMsg = '';
    try {
      await bridge.ping(0xEE, 120);
    } catch (err) {
      timeoutMsg = String(err.message || err);
    }

    return { packets, pingAck, timeoutMsg };
  });

  // Test the real Ping Nano UI button with a simulated Standby + 0x81 ACK
  await page.evaluate(() => {
    const bridge = window.__arohaTinyLevBridge;
    bridge.attachMockTransport((pkt) => {
      if (pkt[0] === 0xAA && pkt[1] === 0x04) {
        setTimeout(() => {
          bridge.feedMockRxBytes(new Uint8Array([0x55, 0x04, pkt[2], 0x00, 0x81]));
        }, 15);
      }
    });
  });

  await page.locator('#btnPing').click();
  await page.waitForTimeout(120);
  const ackUiText = ((await page.locator('#ackStatus').textContent()) || '').trim();
  await page.evaluate(() => window.__arohaTinyLevBridge.detachMockTransport());

  const pkts = serialProbe.packets;
  const expectedSerialOk =
    pkts.length >= 5 &&
    pkts[0][0] === 0xAA && pkts[0][1] === 0x02 && pkts[0][2] === 1 &&
    pkts[1][0] === 0xAA && pkts[1][1] === 0x01 && pkts[1][2] === 128 &&
    pkts[2][0] === 0xAA && pkts[2][1] === 0x03 && pkts[2][2] === 130 &&
    pkts[3][0] === 0xAA && pkts[3][1] === 0x04 && pkts[3][2] === 0x5A &&
    pkts[4][0] === 0xAA && pkts[4][1] === 0x02 && pkts[4][2] === 0;

  const pingAckOk =
    serialProbe.pingAck &&
    serialProbe.pingAck.nonce === 0x5A &&
    serialProbe.pingAck.enabled === 1 &&
    serialProbe.pingAck.phaseByte === 0x80 &&
    serialProbe.pingAck.phaseDeg === 180;

  const pingUiOk =
    ackUiText.startsWith('ACK: 0x') &&
    ackUiText.includes('Standby') &&
    ackUiText.includes('0x81');

  const pingTimeoutOk = /timeout/i.test(serialProbe.timeoutMsg);

    // Verify Oxygen 61 CC116 hardware panic + bead-safe TinyLev phase slew ramp
  const hwGate = await page.evaluate(async () => {
    const eng = window.__arohaSoundObj;
    const bridge = window.__arohaTinyLevBridge;
    const slewPkts = [];
    bridge.attachMockTransport((pkt) => slewPkts.push(Array.from(pkt)));

    // 1. Slew ramp test: 0 -> 120 deg at 360 deg/s should emit intermediate steps
    bridge.slewEnabled = true;
    bridge.maxPhaseRateDegPerSec = 360;
    await bridge.setPhaseDeg(0, true);
    bridge.setTargetPhaseDeg(120);
    await new Promise((r) => setTimeout(r, 140));
    const midPhase = bridge.phaseDeg;
    bridge.stopSlew();

    // 2. CC116 Hardware Panic test: unfreeze + clear modes + force TinyLev Standby
    await bridge.setEnabled(true);
    eng.noteOn(60, 0.9);
    eng.frozen = true;
    eng.handleMidiMessage([0xB0, 116, 127]);
    const panicOk = (eng.frozen === false && eng.activeModeCount === 0 && bridge.driveEnabled === false);
    const lastPkt = slewPkts[slewPkts.length - 1] || [];
    const standbySent = (lastPkt[0] === 0xAA && lastPkt[1] === 0x02 && lastPkt[2] === 0);

    bridge.detachMockTransport();
    return { midPhase, slewCount: slewPkts.length, panicOk, standbySent };
  });
    // Verify TinyLev 40 kHz node choreographer & axial mm displacement
  const choreoProbe = await page.evaluate(async () => {
    const bridge = window.__arohaTinyLevBridge;
    const choreo = window.__arohaTinyLevChoreo;
    if (!bridge || !choreo) return { ok: false };
    bridge.attachMockTransport(() => {});
    await bridge.setPhaseDeg(180, true);
    const halfShift = choreo.axialShiftMm; // ~2.14 mm at 180 deg
    choreo.setMode('breathe');
    const breatheActive = (choreo.mode === 'breathe' && bridge.midiLinked === false);
    window.__arohaSoundObj.handleMidiMessage([0xB0, 116, 127]);
    const resetToMidi = (choreo.mode === 'midi');
    bridge.detachMockTransport();
    return { ok: true, halfShift, breatheActive, resetToMidi };
  });
    // Verify TinyLev Maramataka lunar phase selector & Moon + step button
  await page.locator('#btnTinyLevMoonStep').click(); // Whiro -> Tirea (breathe, 150 deg/s)
  await page.locator('#btnTinyLevMoonStep').click(); // Tirea -> Tangaroa (pulse, 210 deg/s)
  await page.waitForTimeout(120);
  const tinyLevLunar = await page.evaluate(() => {
    const c = window.__arohaTinyLevChoreo;
    const b = window.__arohaTinyLevBridge;
    const sel = document.getElementById('selTinyLevLunar');
    const out = {
      selected: sel ? sel.value : '',
      phaseId: c ? c.lunarPhaseId : '',
      mode: c ? c.mode : '',
      slewRate: b ? b.maxPhaseRateDegPerSec : 0
    };
    if (c) c.setLunarPhase('whiro');
    return out;
  });
    // Verify TinyLev 'Auto: Tonight's Moon' option
  await page.locator('#selTinyLevLunar').selectOption('auto');
  await page.waitForTimeout(120);
  const tinyLevAuto = await page.evaluate(() => {
    const c = window.__arohaTinyLevChoreo;
    const sel = document.getElementById('selTinyLevLunar');
    const info = document.getElementById('tinyLevMoonInfo');
    const out = {
      selected: sel ? sel.value : '',
      autoMoon: Boolean(c && c.autoMoon),
      hasEst: Boolean(c && c.lastLunarEstimate && c.lastLunarEstimate.lunarDay >= 1),
      infoText: info ? info.textContent : ''
    };
    if (c) c.setLunarPhase('whiro');
    return out;
  });
    // Verify Oxygen 61 MIDI CC triggers (CC114/115/117/113 + Learn pad remapping)
  const triggerCcGate = await page.evaluate(async () => {
    const eng = window.__arohaSoundObj;
    const c = window.__arohaTinyLevChoreo;
    if (!eng || !c) return { ok: false };

    c.setLunarPhase('whiro');
    eng.handleMidiMessage([0xB0, 115, 127]); // FF -> Tirea
    eng.handleMidiMessage([0xB0, 115, 127]); // FF -> Tangaroa
    const afterFf = c.lunarPhaseId;

    eng.handleMidiMessage([0xB0, 114, 127]); // Rew -> Tirea
    const afterRew = c.lunarPhaseId;

    eng.handleMidiMessage([0xB0, 117, 127]); // Play -> Auto Tonight's Moon
    const afterAuto = c.autoMoon;

    c.setMode('midi');
    eng.handleMidiMessage([0xB0, 113, 127]); // Loop -> breathe
    const mode1 = c.mode;
    eng.handleMidiMessage([0xB0, 113, 127]); // Loop -> pulse
    const mode2 = c.mode;

    // Learn custom pad CC 24 -> choreoCycle and fire it
    document.getElementById('btnLearnChoreo').click();
    eng.handleMidiMessage([0xB0, 24, 127]); // learns CC24 AND triggers pulse -> ladder
    const learnedMode = c.mode;
    const mappedAction = eng.ccMap[24];

    // Clean up custom test CC from localStorage & reset to Whiro
    delete eng.ccMap[24];
    eng._saveCcMap();
    c.setLunarPhase('whiro');

    return { ok: true, afterFf, afterRew, afterAuto, mode1, mode2, learnedMode, mappedAction };
  });
    // Verify Oxygen 61 MIDI CC quick-reference overlay (button, H key, Esc, live Learn)
  await page.locator('#btnMidiMap').click();
  await page.waitForTimeout(80);
  const overlayOpenedByBtn = await page.evaluate(() => {
    const el = document.getElementById('midiMapOverlay');
    return Boolean(el && el.classList.contains('open') && el.textContent.includes('CC 73') && el.textContent.includes('CC 114'));
  });

  // Learn custom CC 29 -> twist while overlay is open and verify live table update
  await page.evaluate(() => {
    const eng = window.__arohaSoundObj;
    eng.midiLearnTarget = 'twist';
    eng.handleMidiMessage([0xB0, 29, 96]);
  });
  await page.waitForTimeout(60);
  const overlayShowsLearned = await page.evaluate(() => {
    const el = document.getElementById('midiMapOverlay');
    return Boolean(el && el.textContent.includes('CC 29'));
  });

  // Reset defaults & test H key toggle + Escape close
  await page.locator('#btnResetCcMap').click();
  await page.keyboard.press('h');
  const closedByH = await page.evaluate(() => !document.getElementById('midiMapOverlay').classList.contains('open'));
  await page.keyboard.press('h');
  const reopenedByH = await page.evaluate(() => document.getElementById('midiMapOverlay').classList.contains('open'));
  await page.keyboard.press('Escape');
  const closedByEsc = await page.evaluate(() => !document.getElementById('midiMapOverlay').classList.contains('open'));
  const result = {
    url,
    httpStatus,
    beforeChord,
    duringChord,
    checks: {
      webgl2Ok: duringChord.hasWebGL2 === true && duringChord.glError === 0 && afterOrbit.glError === 0,
      chordActivatedModes: duringChord.activeModes >= 3,
      nonBlackSculpture: duringChord.maxCenterLuma > 25,
      pixelDeltaOnChord: Math.abs(duringChord.avgCenterLuma - beforeChord.avgCenterLuma) > 1.0,
      freezeToggled: frozenState === true,
      shellToggled: shellState === true,
      colorToggled: colorMode === 'natural',
      orbitMoved: Math.abs(afterOrbit.yaw - yawStart) > 0.05,
      objExportValid: objCheck.vCount > 500 && objCheck.fCount > 1000,
      tinyLevSerialPacketsValid: expectedSerialOk,
      tinyLevPingAckValid: Boolean(pingAckOk),
      tinyLevPingButtonUiValid: pingUiOk,
      tinyLevPingTimeoutValid: pingTimeoutOk,
      tinyLevSlewRampValid: (hwGate.midPhase > 5 && hwGate.midPhase < 115 && hwGate.slewCount >= 3),
      oxygen61PanicCcValid: (hwGate.panicOk && hwGate.standbySent),
      tinyLevChoreoValid: Boolean(choreoProbe.ok && choreoProbe.halfShift > 2.0 && choreoProbe.halfShift < 2.3 && choreoProbe.breatheActive && choreoProbe.resetToMidi),
      tinyLevMaramatakaValid: (tinyLevLunar.selected === 'tangaroa' && tinyLevLunar.phaseId === 'tangaroa' && tinyLevLunar.mode === 'pulse' && tinyLevLunar.slewRate === 210),
      tinyLevAutoMoonValid: (tinyLevAuto.selected === 'auto' && tinyLevAuto.autoMoon && tinyLevAuto.hasEst && tinyLevAuto.infoText.includes('%')),
      oxygen61TriggerCcsValid: Boolean(triggerCcGate.ok && triggerCcGate.afterFf === 'tangaroa' && triggerCcGate.afterRew === 'tirea' && triggerCcGate.afterAuto === true && triggerCcGate.mode1 === 'breathe' && triggerCcGate.mode2 === 'pulse' && triggerCcGate.learnedMode === 'ladder' && triggerCcGate.mappedAction === 'choreoCycle'),
      midiMapOverlayValid: Boolean(overlayOpenedByBtn && overlayShowsLearned && closedByH && reopenedByH && closedByEsc))
    },
    objCheck,
    serialProbe,
    ackUiText,
    consoleErrors,
    pageErrors,
    failedRequests
  };

  console.log(JSON.stringify(result, null, 2));

  const ok =
    httpStatus === 200 &&
    Object.values(result.checks).every(Boolean) &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    failedRequests.length === 0;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}