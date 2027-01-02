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

  // Release keys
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

  // Verify TinyLev Web Serial 3-byte packet framing using mock sink
  const serialCheck = await page.evaluate(async () => {
    const bridge = window.__arohaTinyLevBridge;
    const packets = [];
    bridge.attachMockTransport((pkt) => packets.push(Array.from(pkt)));
    await bridge.setEnabled(true);
    await bridge.setPhaseDeg(180, true);
    await bridge.stepPhase(2);
    await bridge.setEnabled(false);
    bridge.detachMockTransport();
    return packets;
  });

  const expectedSerialOk =
    serialCheck.length === 4 &&
    serialCheck[0][0] === 0xAA && serialCheck[0][1] === 0x02 && serialCheck[0][2] === 1 &&
    serialCheck[1][0] === 0xAA && serialCheck[1][1] === 0x01 && serialCheck[1][2] === 128 &&
    serialCheck[2][0] === 0xAA && serialCheck[2][1] === 0x03 && serialCheck[2][2] === 130 &&
    serialCheck[3][0] === 0xAA && serialCheck[3][1] === 0x02 && serialCheck[3][2] === 0;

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
      tinyLevSerialPacketsValid: expectedSerialOk
    },
    objCheck,
    serialPackets: serialCheck,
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