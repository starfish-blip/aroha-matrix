import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8080/aroha_journey.html';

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
  await page.waitForTimeout(700);

  // 1. Test chapter advance
  const titleBefore = (await page.locator('#chapterTitle').textContent())?.trim();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  const titleAfter = (await page.locator('#chapterTitle').textContent())?.trim();

  // 2. Test lens switch updates actual lens copy
  const lensBefore = (await page.locator('#lensNote').textContent())?.trim();
  await page.keyboard.press('l');
  await page.waitForTimeout(150);
  const lensAfter = (await page.locator('#lensNote').textContent())?.trim();

  // 3. Test Scientific <-> Natural mode switch updates chapter prose
  const noteBefore = (await page.locator('#chapterNote').textContent())?.trim();
  await page.locator('#btnMode').click();
  await page.waitForTimeout(150);
  const noteAfter = (await page.locator('#chapterNote').textContent())?.trim();

  // 4. Test pointer drag orbit on canvas
  const yawBefore = await page.evaluate(() => window.__arohaJourneyEngine?.yaw ?? 0);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(820, 300, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);

    // 5. Test Maramataka lunar phase selector & step button
  await page.locator('#btnMoonStep').click(); // Whiro -> Tirea
  await page.locator('#btnMoonStep').click(); // Tirea -> Tangaroa
  await page.waitForTimeout(150);
  const lunarState = await page.evaluate(() => {
    const eng = window.__arohaJourneyEngine;
    const sel = document.getElementById('selMaramataka');
    return {
      selected: sel ? sel.value : '',
      lunarPhaseId: eng ? eng.lunarPhaseId : '',
      n: eng ? eng.chladniN : 0,
      m: eng ? eng.chladniM : 0
    };
  });
    // Verify 'Auto: Tonight's Moon' synodic estimator option
  await page.locator('#selMaramataka').selectOption('auto');
  await page.waitForTimeout(120);
  const autoMoonJourney = await page.evaluate(() => {
    const sel = document.getElementById('selMaramataka');
    const info = document.getElementById('moonAutoInfo');
    const eng = window.__arohaJourneyEngine;
    return {
      selected: sel ? sel.value : '',
      autoMoon: Boolean(eng && eng.autoMoon),
      phaseId: eng ? eng.lunarPhaseId : '',
      infoText: info ? info.textContent : ''
    };
  });
  // 6. Synchronous WebGL2 + FBO + non-black pixel probe
  const probe = await page.evaluate(() => {
    const eng = window.__arohaJourneyEngine;
    return eng ? eng.probeFrame() : { hasWebGL2: false };
  });

  const result = {
    url,
    httpStatus,
    probe,
    checks: {
      chapterChanged: titleBefore !== titleAfter,
      lensCopyChanged: Boolean(lensBefore && lensAfter && lensBefore !== lensAfter),
      modeCopyChanged: Boolean(noteBefore && noteAfter && noteBefore !== noteAfter),
      orbitMoved: Math.abs((probe.yaw ?? 0) - yawBefore) > 0.01,
      nonBlackFrame: (probe.maxCenterLuma ?? 0) > 5,
      maramatakaStepValid: (lunarState.selected === 'tangaroa' && lunarState.lunarPhaseId === 'tangaroa' && lunarState.n === 5 && lunarState.m === 7),
      autoTonightMoonValid: (autoMoonJourney.selected === 'auto' && autoMoonJourney.autoMoon && autoMoonJourney.infoText.includes('% lit'))
    },
    consoleErrors,
    pageErrors,
    failedRequests
  };

  console.log(JSON.stringify(result, null, 2));

  const ok =
    httpStatus === 200 &&
    probe.hasWebGL2 === true &&
    probe.glError === 0 &&
    probe.width > 0 &&
    probe.height > 0 &&
    result.checks.chapterChanged &&
    result.checks.lensCopyChanged &&
    result.checks.modeCopyChanged &&
    result.checks.orbitMoved &&
    result.checks.nonBlackFrame &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    failedRequests.length === 0;

  if (!ok) process.exitCode = 1;
} finally {
  await browser.close();
}