import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const failedReqs = [];
  const pageErrors = [];

  page.on("response", (res) => {
    if (res.status() >= 400) failedReqs.push(`${res.status()} ${res.url()}`);
  });
  page.on("pageerror", (err) => pageErrors.push(err.stack || String(err)));

  await page.goto("https://starmaps13.com/", { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});
  const title = await page.title();
  const snippet = await page.evaluate(() => (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 300));

  void ("Title:", title);
  void ("Body snippet:", snippet);
  void ("HTTP >=400 responses:", failedReqs);
  void ("Page errors:", pageErrors);
} finally {
  await browser.close();
}