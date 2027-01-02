import { chromium } from 'playwright';

const baseUrl = (process.argv[2] || 'http://127.0.0.1:8080').replace(/\/+$/, '');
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

  // 1. Online warmup: register /sw.js and wait for activation
  await page.goto(`${baseUrl}/aroha_journey.html`, { waitUntil: 'networkidle', timeout: 25000 });
  const swState = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    let reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    return { supported: true, active: Boolean(reg.active), scope: reg.scope };
  });

  // Reload once online so SW controls the client
  await page.reload({ waitUntil: 'networkidle', timeout: 25000 });
  const controlledOnline = await page.evaluate(() => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller));

  // 2. Flip browser context completely OFFLINE
  await context.setOffline(true);

  // Test A: Offline reload of /aroha_journey.html + WebGL2 render + 9:16 guide toggle
  const offJourney = await page.goto(`${baseUrl}/aroha_journey.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForTimeout(450);
  await page.locator('#btnReelGuide').click();
  const journeyProbe = await page.evaluate(() => {
    const eng = window.__arohaJourneyEngine;
    const p = eng ? eng.probeFrame() : { hasWebGL2: false };
    const guide = document.getElementById('arohaReelGuide');
    return {
      ...p,
      guideVisible: Boolean(guide && guide.style.display === 'block'),
      hasRecorder: Boolean(window.__arohaJourneyRecorder)
    };
  });

  // Test B: Offline navigation to /aroha_sound_object.html + WebGL2 triad + TinyLev mock
  const offObject = await page.goto(`${baseUrl}/aroha_sound_object.html`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForTimeout(450);
  const objectProbe = await page.evaluate(() => {
    const eng = window.__arohaSoundObj;
    if (!eng || !eng.gl) return { hasWebGL2: false };
    eng.noteOn(60, 0.9);
    eng.noteOn(64, 0.9);
    eng.noteOn(67, 0.9);
    eng.render();
    return {
      hasWebGL2: true,
      glError: eng.gl.getError(),
      activeModes: eng.activeModeCount,
      hasTinyLev: Boolean(window.__arohaTinyLevBridge),
      hasRecorder: Boolean(window.__arohaSoundRecorder),
      hasChoreo: Boolean(window.__arohaTinyLevChoreo)
    };
  });

  const checks = {
    swActivated: Boolean(swState.supported && swState.active && controlledOnline),
    offlineJourneyHttp200: (offJourney?.status() === 200),
    offlineJourneyWebGL2: Boolean(journeyProbe.hasWebGL2 && journeyProbe.glError === 0 && (journeyProbe.maxCenterLuma ?? 0) > 5),
    offlineJourneyGuideAndRec: Boolean(journeyProbe.guideVisible && journeyProbe.hasRecorder),
    offlineObjectHttp200: (offObject?.status() === 200),
    offlineObjectWebGL2: Boolean(objectProbe.hasWebGL2 && objectProbe.glError === 0 && objectProbe.activeModes >= 3),
    offlineObjectModules: Boolean(objectProbe.hasTinyLev && objectProbe.hasRecorder && objectProbe.hasChoreo)
  };

  console.log(JSON.stringify({
    baseUrl,
    swState,
    controlledOnline,
    journeyProbe,
    objectProbe,
    checks,
    consoleErrors,
    pageErrors,
    failedRequests
  }, null, 2));

  const ok =
    Object.values(checks).every(Boolean) &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    failedRequests.length === 0;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}