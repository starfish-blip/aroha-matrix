import { chromium } from "playwright";

const useProd = process.argv.includes("--prod");
const base = useProd ? "https://starmaps13.com" : "http://127.0.0.1:3013";
const url = `${base}/workstation.html`;

const browser = await chromium.launch({ headless: true });
const failures = [];

try {
  const page = await browser.newPage();
  const badResponses = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on("response", (res) => { if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`); });
  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (err) => pageErrors.push(err.stack || String(err)));

  const resp = await page.goto(url, { waitUntil: "networkidle", timeout: 20000 });
  const status = resp ? resp.status() : 0;
  const title = await page.title();
  const hasGuard = await page.evaluate(() => Boolean(document.querySelector('script[data-aroha-midi-guard="v1"]')));

  console.log(`\n=== workstation (${url}) [HTTP ${status}] ===`);
  console.log("  Title:", title);
  console.log("  MIDI guard installed:", hasGuard);

  if (status < 200 || status >= 400) failures.push(`HTTP ${status}`);
  if (!hasGuard) failures.push("Missing data-aroha-midi-guard script");
  if (badResponses.length) {
    console.log("  HTTP >=400:", badResponses);
    failures.push(`Bad responses: ${badResponses.join(", ")}`);
  }
  if (consoleErrors.length) {
    console.log("  Console errors:", consoleErrors);
    failures.push(`Console errors: ${consoleErrors.length}`);
  }
  if (pageErrors.length) {
    console.log("  Page errors:", pageErrors);
    failures.push(`Page errors: ${pageErrors.length}`);
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error("\nWORKSTATION FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
} else {
  console.log(`\nWORKSTATION CLEAN (${useProd ? "PROD" : "LOCAL"}).`);
}