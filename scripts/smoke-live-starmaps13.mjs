import { chromium } from 'playwright';

const BASE = process.env.SMOKE_BASE_URL || 'https://starmaps13.com';
const PAGES = [
  '/aroha_journey.html',
  '/aroha_sound_object.html',
  '/js/aroha-hopf-engine.js',
  '/js/aroha-sound-object-engine.js',
  '/js/aroha-tinylev-serial.js',
  '/',
  '/checkin.html',
  '/phonetic_emergent_wheels.html',
  '/chladni_emergent_stage.html'
];
const ASSETS = [
  '/sw.js',
  '/js/aroha-emergent-engine.js',
  '/js/aroha-mic-fft.js',
  '/js/aroha-midi-oxygen61.js',
  '/js/aroha-snapshot-store.js'
];

const browser = await chromium
  .launch({ headless: true })
  .catch(() => chromium.launch({ headless: true, channel: 'msedge' }));
const context = await browser.newContext();
let failures = 0;

console.log(`=== Asset Probe (${BASE}) ===`);
for (const asset of ASSETS) {
  const res = await context.request.get(BASE + asset);
  const ct = res.headers()['content-type'] || '';
  const ok = res.status() === 200 && /javascript|ecmascript/i.test(ct);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${res.status()} ${asset} [${ct}]`);
}

console.log(`\n=== Page Smoke (${BASE}) ===`);
for (const route of PAGES) {
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedReqs = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) failedReqs.push(`${res.status()} ${res.url()}`);
  });
  page.on('requestfailed', (req) => {
    failedReqs.push(`FAILED ${req.url()} (${req.failure()?.errorText || 'unknown'})`);
  });

  const resp = await page
    .goto(BASE + route, { waitUntil: 'networkidle', timeout: 25000 })
    .catch((e) => ({ status: () => -1, err: e.message }));
  const status = typeof resp?.status === 'function' ? resp.status() : -1;
  const ok = status === 200 && consoleErrors.length === 0 && pageErrors.length === 0 && failedReqs.length === 0;
  if (!ok) failures++;

  console.log(`${ok ? 'PASS' : 'FAIL'} ${status} ${route}`);
  for (const e of consoleErrors) console.log(`  [console.error] ${e}`);
  for (const e of pageErrors) console.log(`  [pageerror]     ${e}`);
  for (const r of failedReqs) console.log(`  [network]       ${r}`);
  await page.close();
}

await browser.close();
console.log(`\nTotal route/asset failures: ${failures}`);
process.exit(failures > 0 ? 1 : 0);