import { chromium } from "playwright";

const useProd = process.argv.includes("--prod");
const base = useProd ? "https://starmaps13.com" : "http://127.0.0.1:3013";

const forbiddenPhrases = [
  "Personal Alignment / The Portal",
  "Sovereign data: your inputs stay on your device",
  "Content the user has not explicitly shared publicly",
  "things you have liked, saved, watched",
  "no data is used to train any AI model",
];

const expectedLanding = [
  "Matrix Overview",
  "Free. No account. Your check-ins stay on your device.",
  "The Journey",
  "Start from what you've explored",
  "Chapters 1\u20133 are free; go deeper whenever you like.",
  "Open the journey",
  "On the journey, it asks before it remembers anything.",
  "We start from what you choose to share. You can change it anytime.",
];

const browser = await chromium.launch({ headless: true });
const failures = [];

async function checkPage(name, path, extraCheck) {
  const url = `${base}${path}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];

  page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("response", (res) => { if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`); });

  try {
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
    const status = resp ? resp.status() : 0;
    await page.waitForTimeout(300);
    const bodyText = await page.evaluate(() => document.body?.innerText ?? "");

    console.log(`\n=== ${name} (${url}) [HTTP ${status}] ===`);
    if (status < 200 || status >= 400) failures.push(`${name}: HTTP ${status}`);
    if (badResponses.length) {
      console.log("  HTTP >=400:", badResponses);
      failures.push(`${name}: ${badResponses.join(", ")}`);
    }
    if (consoleErrors.length) {
      console.log("  Console errors:", consoleErrors);
      failures.push(`${name}: ${consoleErrors.length} console error(s)`);
    }
    if (pageErrors.length) {
      console.log("  Page errors:", pageErrors);
      failures.push(`${name}: ${pageErrors.length} page error(s)`);
    }
    for (const bad of forbiddenPhrases) {
      if (bodyText.includes(bad)) failures.push(`${name}: forbidden phrase -> "${bad}"`);
    }
    if (extraCheck) await extraCheck(page, bodyText);
  } catch (err) {
    failures.push(`${name} (${url}): ${err.message || err}`);
  } finally {
    await context.close();
  }
}

try {
  await checkPage("landing", "/", async (_page, bodyText) => {
    for (const exp of expectedLanding) {
      const ok = bodyText.includes(exp);
      console.log(`  [${ok ? "OK" : "MISSING"}] ${exp}`);
      if (!ok) failures.push(`landing: missing -> "${exp}"`);
    }
  });

  await checkPage("checkin", "/checkin.html", async (page) => {
    const scripts = await page.evaluate(() =>
      Array.from(document.scripts).map((s) => s.src).filter(Boolean)
    );
    const leaked = scripts.filter((s) => /analytics|gtag|segment|mixpanel|hotjar/i.test(s));
    if (leaked.length) failures.push(`checkin: unexpected tracker(s) -> ${leaked.join(", ")}`);
  });

  await checkPage("onboarding", "/onboarding.html", async (page) => {
    await page.click("#to-step-2");
    const step2Text = await page.evaluate(() => document.getElementById("step-2")?.innerText ?? "");
    const ok2 = step2Text.includes("things you choose to connect");
    console.log(`  [${ok2 ? "OK" : "MISSING"}] Step 2: things you choose to connect`);
    if (!ok2) failures.push("onboarding: Step 2 missing 'things you choose to connect'");

    await page.click("#to-step-3");
    const step3Text = await page.evaluate(() => document.getElementById("step-3")?.innerText ?? "");
    const ok3a = step3Text.includes("Here is what we found");
    const ok3b = step3Text.includes("Demo: sample data");
    console.log(`  [${ok3a ? "OK" : "MISSING"}] Step 3: Here is what we found`);
    console.log(`  [${ok3b ? "OK" : "MISSING"}] Step 3: Demo: sample data`);
    if (!ok3a || !ok3b) failures.push("onboarding: Step 3 missing heading or 'Demo: sample data'");
  });
} finally {
  await browser.close();
}

if (failures.length) {
  console.error("\nFAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
} else {
  console.log(`\nALL ${useProd ? "PROD" : "LOCAL"} CHECKS PASSED.`);
}