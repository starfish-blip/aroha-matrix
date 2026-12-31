import { chromium } from "@playwright/test";

const primaryUrl = process.argv[2] || "http://127.0.0.1:8080/chladni_emergent_stage.html";
const fallbackUrl = "http://127.0.0.1:8080/";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

const consoleLogs = [];
const pageErrors = [];
const failedRequests = [];
const httpErrors = [];

page.on("console", (msg) => {
  const type = msg.type();
  if (type === "error" || type === "warning" || /webgl|ubo|shader|chladni|livingstate|cors/i.test(msg.text())) {
    consoleLogs.push(`[${type}] ${msg.text()}`);
  }
});
page.on("pageerror", (err) => pageErrors.push(err.message));
page.on("requestfailed", (req) => failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`));
page.on("response", (res) => {
  if (res.status() >= 400) {
    httpErrors.push(`${res.status()} ${res.url()}`);
  }
});

try {
  let target = primaryUrl;
  let resp = await page.goto(target, { waitUntil: "networkidle", timeout: 15000 });
  if (!resp || resp.status() === 404) {
    console.log(`Primary URL returned ${resp ? resp.status() : "no response"}, probing fallback: ${fallbackUrl}`);
    target = fallbackUrl;
    resp = await page.goto(target, { waitUntil: "networkidle", timeout: 15000 });
  }
  await page.waitForTimeout(1000);

  const webglInfo = await page.evaluate(() => {
    const canvases = Array.from(document.querySelectorAll("canvas")).map((c) => ({
      id: c.id || "(no-id)",
      width: c.width,
      height: c.height,
      clientWidth: c.clientWidth,
      clientHeight: c.clientHeight,
    }));

    const probeCanvas = document.createElement("canvas");
    const gl = probeCanvas.getContext("webgl2");
    if (!gl) {
      return { webgl2Available: false, canvases };
    }
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      webgl2Available: true,
      version: gl.getParameter(gl.VERSION),
      shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      vendor: gl.getParameter(gl.VENDOR),
      renderer: gl.getParameter(gl.RENDERER),
      unmaskedVendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : "unavailable",
      unmaskedRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "unavailable",
      maxUniformBufferBindings: gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS),
      maxUniformBlockSize: gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE),
      uniformBufferOffsetAlignment: gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT),
      canvases,
    };
  });

  console.log("=== PROBED URL ===");
  console.log(`${target} (HTTP ${resp ? resp.status() : "N/A"})`);
  console.log("\n=== WEBGL2 & UBO CAPABILITIES ===");
  console.log(JSON.stringify(webglInfo, null, 2));
  console.log("\n=== PAGE ERRORS ===");
  console.log(pageErrors.length ? pageErrors.join("\n") : "(none)");
  console.log("\n=== CONSOLE (ERRORS / WARNINGS / WEBGL / CORS / ESM) ===");
  console.log(consoleLogs.length ? consoleLogs.join("\n") : "(none)");
  console.log("\n=== FAILED REQUESTS ===");
  console.log(failedRequests.length ? failedRequests.join("\n") : "(none)");
  console.log("\n=== HTTP >= 400 RESPONSES ===");
  console.log(httpErrors.length ? httpErrors.join("\n") : "(none)");
} finally {
  await browser.close();
}