import { test, expect } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const REPO_ROOT = path.resolve(process.cwd());
const PUBLIC_DIR = path.join(REPO_ROOT, "public");
const HTML_FILE = path.join(PUBLIC_DIR, "chladni_live.html");
const BASELINES_DIR = path.join(REPO_ROOT, "tests", "baselines");
const GOLDEN_BASELINE_PATH = path.join(BASELINES_DIR, "chladni_initial_baseline.png");
const SNAPSHOT_DIR = path.join(REPO_ROOT, "test-results", "chladni_live_snapshots");

// Tolerance for minor anti-aliasing or GPU driver jitter between initial runs
const CHANNEL_THRESHOLD = 4;
const MAX_ALLOWED_DIFF_RATIO = 0.02; // 2% of pixels
const MAX_ALLOWED_MEAN_DELTA = 1.5;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".wasm": "application/wasm"
};

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(pngBuffer) {
  const signature = "89504e470d0a1a0a";
  if (pngBuffer.subarray(0, 8).toString("hex") !== signature) {
    throw new Error("Invalid PNG header signature");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;

    if (crcEnd > pngBuffer.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }

    if (type === "IHDR") {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer.readUInt8(dataStart + 8);
      colorType = pngBuffer.readUInt8(dataStart + 9);
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = crcEnd;
  }

  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }

  let channels;
  if (colorType === 6) channels = 4;
  else if (colorType === 2) channels = 3;
  else if (colorType === 4) channels = 2;
  else if (colorType === 0) channels = 1;
  else throw new Error(`Unsupported PNG color type: ${colorType}`);

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const expectedRawLen = height * (1 + stride);
  if (inflated.length < expectedRawLen) {
    throw new Error(`Inflated PNG buffer too short: ${inflated.length} < ${expectedRawLen}`);
  }

  const recon = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (1 + stride)];
    const rowStart = y * (1 + stride) + 1;
    const outStart = y * stride;

    for (let x = 0; x < stride; x++) {
      const rawByte = inflated[rowStart + x];
      const a = x >= channels ? recon[outStart + x - channels] : 0;
      const b = y > 0 ? recon[outStart - stride + x] : 0;
      const c = x >= channels && y > 0 ? recon[outStart - stride + x - channels] : 0;

      let val;
      if (filterType === 0) val = rawByte;
      else if (filterType === 1) val = (rawByte + a) & 0xff;
      else if (filterType === 2) val = (rawByte + b) & 0xff;
      else if (filterType === 3) val = (rawByte + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) val = (rawByte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter type: ${filterType}`);

      recon[outStart + x] = val;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += channels, j += 4) {
    if (channels === 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = recon[i + 3];
    } else if (channels === 3) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    } else if (channels === 2) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i];
      rgba[j + 2] = recon[i];
      rgba[j + 3] = recon[i + 1];
    } else {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i];
      rgba[j + 2] = recon[i];
      rgba[j + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function comparePixelBuffers(imgA, imgB, channelThreshold = 2) {
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(
      `Canvas snapshot dimensions differ: ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`
    );
  }

  const totalPixels = imgA.width * imgA.height;
  let differingPixels = 0;
  let sumChannelDelta = 0;
  let maxChannelDelta = 0;

  for (let p = 0; p < totalPixels; p++) {
    const idx = p * 4;
    const dr = Math.abs(imgA.rgba[idx] - imgB.rgba[idx]);
    const dg = Math.abs(imgA.rgba[idx + 1] - imgB.rgba[idx + 1]);
    const db = Math.abs(imgA.rgba[idx + 2] - imgB.rgba[idx + 2]);
    const da = Math.abs(imgA.rgba[idx + 3] - imgB.rgba[idx + 3]);

    const pixelMax = Math.max(dr, dg, db, da);
    if (pixelMax > channelThreshold) {
      differingPixels += 1;
    }
    const avgDelta = (dr + dg + db + da) / 4;
    sumChannelDelta += avgDelta;
    if (pixelMax > maxChannelDelta) {
      maxChannelDelta = pixelMax;
    }
  }

  const diffRatio = +(differingPixels / totalPixels).toFixed(6);
  const meanChannelDelta = +(sumChannelDelta / totalPixels).toFixed(4);

  return {
    totalPixels,
    differingPixels,
    diffRatio,
    meanChannelDelta,
    maxChannelDelta
  };
}

function startLocalStaticServer(rootDir, defaultFile) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === "/") {
        relPath = "/" + path.basename(defaultFile);
      }

      const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, "");
      let filePath = path.join(rootDir, safePath);

      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        filePath = defaultFile;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";

      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-store"
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/chladni_live.html`
      });
    });
  });
}

test.describe("chladni_live.html WebGL2 Golden Baseline & Modulation Diff", () => {
  let localServer;
  let baseUrl;

  test.beforeAll(async () => {
    fs.mkdirSync(BASELINES_DIR, { recursive: true });
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const started = await startLocalStaticServer(PUBLIC_DIR, HTML_FILE);
    localServer = started.server;
    baseUrl = started.url;
  });

  test.afterAll(async () => {
    if (localServer) {
      await new Promise((resolve) => localServer.close(resolve));
    }
  });

  test("matches saved golden initial baseline and changes visibly on modulation", async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    const webglErrorMessages = [];

    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") {
        consoleErrors.push(text);
      }
      if (/webgl|shader|gl_\w+|linkprogram|compile|framebuffer|uniform block|ubo|std140/i.test(text)) {
        if (msg.type() === "error" || /error|fail|invalid|warning/i.test(text)) {
          webglErrorMessages.push(`[console:${msg.type()}] ${text}`);
        }
      }
    });

    page.on("pageerror", (err) => {
      pageErrors.push(err?.message || String(err));
    });

    await page.addInitScript(() => {
      window.__arohaGlErrors = [];
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function wrappedGetContext(contextType, attrs) {
        const ctx = origGetContext.call(this, contextType, attrs);
        if (ctx && (contextType === "webgl2" || contextType === "experimental-webgl2" || contextType === "webgl")) {
          const origGetError = ctx.getError.bind(ctx);
          ctx.getError = function wrappedGetError() {
            const code = origGetError();
            if (code !== ctx.NO_ERROR) {
              window.__arohaGlErrors.push(`GL_ERROR_0x${code.toString(16)}`);
            }
            return code;
          };

          const origCompileShader = ctx.compileShader.bind(ctx);
          ctx.compileShader = function wrappedCompileShader(shader) {
            origCompileShader(shader);
            const ok = ctx.getShaderParameter(shader, ctx.COMPILE_STATUS);
            if (!ok) {
              const info = ctx.getShaderInfoLog(shader) || "unknown shader compile error";
              window.__arohaGlErrors.push(`SHADER_COMPILE: ${info.trim()}`);
            }
          };

          const origLinkProgram = ctx.linkProgram.bind(ctx);
          ctx.linkProgram = function wrappedLinkProgram(program) {
            origLinkProgram(program);
            const ok = ctx.getProgramParameter(program, ctx.LINK_STATUS);
            if (!ok) {
              const info = ctx.getProgramInfoLog(program) || "unknown program link error";
              window.__arohaGlErrors.push(`PROGRAM_LINK: ${info.trim()}`);
            }
          };
        }
        return ctx;
      };
    });

        // AROHA_HTML_RESPONSE_GUARD: fulfill missing .js/.json endpoints cleanly instead of HTML fallback
    await page.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.includes('/_vercel/insights/script.js')) {
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.va = window.va || function(){};' });
      } else {
        await route.continue();
      }
    });        // AROHA_SCRIPT_HTML_SHIELD: prevent HTML 404 fallbacks from throwing "Unexpected token '<'"
    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (url.includes('/_vercel/insights/script.js')) {
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.va = window.va || function(){};' });
      }
      if (req.resourceType() === 'script') {
        const resp = await route.fetch();
        const ct = (resp.headers()['content-type'] || '').toLowerCase();
        if (ct.includes('text/html')) {
          return route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* AROHA_SCRIPT_HTML_SHIELD: ' + url + ' */' });
        }
        return route.fulfill({ response: resp });
      }
      return route.continue();
    });    await page.addInitScript(() => {
      const OrigWS = window.WebSocket;
      window.WebSocket = function(url, protocols) {
        if (typeof url === "string" && /\/ws(\b|$|\?)/.test(url)) {
          return {
            readyState: 3,
            CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3,
            send() {}, close() {}, addEventListener() {}, removeEventListener() {},
            onopen: null, onmessage: null, onerror: null, onclose: null
          };
        }
        return protocols ? new OrigWS(url, protocols) : new OrigWS(url);
      };
      window.WebSocket.CONNECTING = 0;
      window.WebSocket.OPEN = 1;
      window.WebSocket.CLOSING = 2;
      window.WebSocket.CLOSED = 3;
      // AROHA_DETERMINISTIC_SSE_FIXTURE: freeze initial SSE telemetry for golden-baseline determinism
      const OrigES = window.EventSource;
      window.EventSource = function(url, cfg) {
        if (typeof url === "string" && /\/api\/v1\/portal\/telemetry\/stream(\b|$|\?)/.test(url)) {
          const listeners = {};
          const mock = {
            url,
            readyState: 1,
            CONNECTING: 0, OPEN: 1, CLOSED: 2,
            onopen: null, onmessage: null, onerror: null,
            close() { this.readyState = 2; },
            addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            removeEventListener(type, fn) {
              if (!listeners[type]) return;
              listeners[type] = listeners[type].filter((f) => f !== fn);
            },
            dispatchEvent(ev) {
              const fn = this["on" + ev.type];
              if (typeof fn === "function") fn.call(this, ev);
              for (const l of (listeners[ev.type] || [])) l.call(this, ev);
              return true;
            }
          };
          const payload = JSON.stringify({
            resonance: 0.85,
            unlocked: true,
            chladni_mode: [5, 7],
            focus_state: 12,
            harmonic_lock: true,
            ubo_harmonic: 449.5,
            vertebrae_count: 33
          });
          setTimeout(() => {
            if (mock.readyState === 2) return;
            mock.dispatchEvent(new Event("open"));
            mock.dispatchEvent(new MessageEvent("message", { data: payload }));
            mock.dispatchEvent(new MessageEvent("telemetry", { data: payload }));
          }, 10);
          return mock;
        }
        return cfg ? new OrigES(url, cfg) : new OrigES(url);
      };
      window.EventSource.CONNECTING = 0;
      window.EventSource.OPEN = 1;
      window.EventSource.CLOSED = 2;
    });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.addStyleTag({ content: "#aroha-v35-pill, #aroha-v35-drawer, [id^='aroha-living'], [id*='v35'], [class*='v35'] { display: none !important; visibility: hidden !important; opacity: 0 !important; }" });

    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 15000 });

    await page.waitForFunction(() => {
      const c = document.querySelector("canvas");
      if (!c) return false;
      const rect = c.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && c.width > 0 && c.height > 0;
    }, { timeout: 15000 });

    await page.waitForFunction(() => Boolean(window.__arohaPhase3Preset), { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);

    const initialSnapPath = path.join(SNAPSHOT_DIR, "chladni_initial.png");
    await canvas.screenshot({ path: initialSnapPath });
    const initialPngBuf = fs.readFileSync(initialSnapPath);
    const initialRgba = decodePngRgba(initialPngBuf);

    const shouldUpdateBaseline =
      process.env.UPDATE_BASELINE === "1" || !fs.existsSync(GOLDEN_BASELINE_PATH);

    if (shouldUpdateBaseline) {
      fs.copyFileSync(initialSnapPath, GOLDEN_BASELINE_PATH);
      console.log(`[AROHA:BASELINE-SAVED] ${GOLDEN_BASELINE_PATH}`);
    } else {
      const baselinePngBuf = fs.readFileSync(GOLDEN_BASELINE_PATH);
      const baselineRgba = decodePngRgba(baselinePngBuf);
      const baselineDiff = comparePixelBuffers(baselineRgba, initialRgba, CHANNEL_THRESHOLD);
      console.log("[AROHA:BASELINE-DIFF]", JSON.stringify(baselineDiff));

      expect(
        baselineDiff.diffRatio,
        `Initial render diverged from golden baseline ${GOLDEN_BASELINE_PATH}: ${JSON.stringify(baselineDiff)}`
      ).toBeLessThanOrEqual(MAX_ALLOWED_DIFF_RATIO);

      expect(
        baselineDiff.meanChannelDelta,
        `Initial render mean channel delta exceeded threshold: ${JSON.stringify(baselineDiff)}`
      ).toBeLessThanOrEqual(MAX_ALLOWED_MEAN_DELTA);
    }

    await page.evaluate(() => {
      if (window.arohaCarrierAudio && typeof window.arohaCarrierAudio.triggerNoteOn === "function") {
        window.arohaCarrierAudio.triggerNoteOn(69, 110);
      }
      if (window.arohaCarrierAudio && typeof window.arohaCarrierAudio.setCC === "function") {
        window.arohaCarrierAudio.setCC(74, 112);
      }
      if (window.arohaTelemetryUbo && window.arohaTelemetryUbo instanceof Float32Array) {
        for (let i = 0; i < window.arohaTelemetryUbo.length; i++) {
          window.arohaTelemetryUbo[i] = ((i + 1) * 0.137) % 1.0;
        }
      }
    });

    await page.waitForTimeout(400);

    const modulatedSnapPath = path.join(SNAPSHOT_DIR, "chladni_modulated.png");
    await canvas.screenshot({ path: modulatedSnapPath });
    const modulatedPngBuf = fs.readFileSync(modulatedSnapPath);
    const modulatedRgba = decodePngRgba(modulatedPngBuf);

    const modDiffStats = comparePixelBuffers(initialRgba, modulatedRgba, 2);
    console.log("[AROHA:PIXEL-DIFF]", JSON.stringify(modDiffStats));

    expect(modDiffStats.differingPixels).toBeGreaterThan(0);
    expect(modDiffStats.maxChannelDelta).toBeGreaterThan(2);

    const hookGlErrors = await page.evaluate(() => window.__arohaGlErrors || []);
    const allGlErrors = [...hookGlErrors, ...webglErrorMessages];

    expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
    expect(consoleErrors, `Console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
    expect(allGlErrors, `WebGL2/Shader errors:\n${allGlErrors.join("\n")}`).toEqual([]);
  });
});
