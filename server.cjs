const express = require('express');
const http = require('http');
const path = require('path');

const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const app = express();

// AROHA v35 Priorities 4-8 Live Runtime Routes (local PM2 / bundled dist only)
if (!isVercel) {
  try {
    const { registerLivingStateRoutes } = require('./dist/v35-cjs/living_state/LivingStateRuntime.js');
    const { registerArohaV35UnifiedRoutes } = require('./dist/v35-cjs/v35/ArohaV35RuntimeRouter.js');
    app.use('/api/living-state', express.json());
    app.use('/api/v35', express.json());
    registerLivingStateRoutes(app);
    registerArohaV35UnifiedRoutes(app);
  } catch (err) {
    console.warn('[AROHA] Optional v35-cjs runtime routes skipped:', err && err.message ? err.message : err);
  }
}

const server = http.createServer(app);
const HOST = process.env.HOST || '0.0.0.0';
const PORT = process.env.PORT || 3013;
const FASTAPI_URL = process.env.FASTAPI_URL || 'http://127.0.0.1:8000';

// Local FastAPI HTTP + WebSocket proxies (skipped on Vercel serverless)
if (!isVercel) {
  let createProxyMiddleware = null;
  try {
    ({ createProxyMiddleware } = require('http-proxy-middleware'));
  } catch (err) {
    console.warn('[AROHA] http-proxy-middleware skipped:', err && err.message ? err.message : err);
  }

  if (typeof createProxyMiddleware === 'function') {
    app.use(createProxyMiddleware({
      target: FASTAPI_URL,
      changeOrigin: true,
      secure: false,
      pathFilter: '/api',
      on: {
        error(err, req, res) {
          console.error('[Proxy Error /api]', err && err.message ? err.message : err);
          if (res && !res.headersSent) {
            res.status(502).json({ error: 'proxy_error', detail: err && err.message ? err.message : 'Bad Gateway' });
          }
        }
      }
    }));

    const wsProxy = createProxyMiddleware({
      target: FASTAPI_URL,
      changeOrigin: true,
      ws: true,
      secure: false
    });

    app.use('/ws', wsProxy);

    server.on('upgrade', (req, socket, head) => {
      const reqPath = (req.url || '').split('?')[0];
      if (reqPath.startsWith('/ws')) {
        wsProxy.upgrade(req, socket, head);
      } else {
        socket.destroy();
      }
    });
  }
}
// 4. Serve static frontend assets
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get('/_vercel/insights/script.js', (_req, res) => {
  res.type('application/javascript').send('window.va = window.va || function(){};');
});
app.all('/api/*', (req, res) => {
  res.status(404).json({ ok: false, error: 'not_found', path: req.path });
});
// AROHA_NO_HTML_ON_ASSETS: prevent HTML SPA fallback from causing "Unexpected token '<'"
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return next();
  }
  if (/\.(js|mjs|frag|vert|glsl|json|map|wasm)$/i.test(req.path)) {
    const fileCandidate = require('path').join(__dirname, 'public', req.path);
    if (!require('fs').existsSync(fileCandidate)) {
      return res.status(404).type('application/javascript').send('// 404 not found: ' + req.path);
    }
  }
  next();
});
// AROHA_VERCEL_ROOT_GUARD: serve index.html cleanly on Vercel serverless (both / and rewritten /index.html)
app.get(['/', '/index.html'], (req, res, next) => {
  if (isVercel) {
    const fsMod = require('fs');
    for (const full of [
      path.join(__dirname, 'public', 'index.html'),
      path.join(__dirname, 'index.html'),
      path.join(__dirname, 'public', 'chladni_live.html')
    ]) {
      if (fsMod.existsSync(full)) {
        return res.status(200).type('text/html; charset=utf-8').sendFile(full);
      }
    }
  }
  return next();
});
// AROHA_CLEAN_ROUTES: serve clean HTML routes on both local Express and Vercel serverless
function sendArohaHtml(res, filename) {
  const fsMod = require('fs');
  const candidates = [
    path.join(__dirname, 'public', filename),
    path.join(__dirname, filename)
  ];
  for (const full of candidates) {
    if (fsMod.existsSync(full)) {
      return res.status(200).type('text/html; charset=utf-8').sendFile(full);
    }
  }
  return res.status(404).send('Not found');
}
app.get(['/journey', '/journey.html', '/onboarding', '/onboarding.html'], (req, res) => sendArohaHtml(res, 'onboarding.html'));
app.get(['/workstation', '/workstation.html'], (req, res) => sendArohaHtml(res, 'workstation.html'));
app.get(['/checkin', '/checkin.html'], (req, res) => sendArohaHtml(res, 'checkin.html'));
app.get(['/tab1-checkin', '/tab1-checkin.html'], (_req, res) => res.redirect(301, '/checkin.html'));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/_vercel/insights/script.js', (_req, res) => {
  res.type('application/javascript').send('window.va = window.va || function(){};');
});
app.get('/health', (req, res) => {
    res.json({ status: 'healthy', proxy: 'active', target: FASTAPI_URL });
});

// === AROHA v35 TELEMETRY CHECKPOINT & PUNA LEDGER ROUTES ===
(function registerArohaV35CheckpointRoutes(targetApp) {
  if (!targetApp || typeof targetApp.post !== "function" || typeof targetApp.get !== "function") {
    return;
  }
  const expressLib = require("express");
  const nodePath = require("node:path");
  const { pathToFileURL } = require("node:url");

  let runtimePromise = null;
  async function getRuntime() {
    if (!runtimePromise) {
      runtimePromise = (async () => {
        const distBase = nodePath.join(__dirname, "dist", "v35");
        const [authMod, cpMod, bridgeMod, ledgerMod, guardMod] = await Promise.all([
          import(pathToFileURL(nodePath.join(distBase, "verification", "EvidenceAuthenticator.js")).href),
          import(pathToFileURL(nodePath.join(distBase, "verification", "ExternalCheckpoint.js")).href),
          import(pathToFileURL(nodePath.join(distBase, "verification", "TelemetryCheckpointBridge.js")).href),
          import(pathToFileURL(nodePath.join(distBase, "accountability", "PunaAccountabilityLedger.js")).href),
          import(pathToFileURL(nodePath.join(distBase, "accountability", "PunaStateTransitionGuard.js")).href),
        ]);
        const ledgerPath =
          process.env.AROHA_PUNA_LEDGER_PATH ||
          nodePath.join(__dirname, "logs", "puna_telemetry_ledger.jsonl");
        const maxAgeMs = Number(process.env.AROHA_EVIDENCE_MAX_AGE_MS || 30000);
        const hmacSecret = process.env.AROHA_EVIDENCE_HMAC_SECRET || undefined;

        const authenticator = new authMod.EvidenceAuthenticator({ maxAgeMs, hmacSecret });
        const checkpoint = new cpMod.ExternalCheckpoint(authenticator);
        const ledger = new ledgerMod.PunaAccountabilityLedger(ledgerPath);
        const guard = new guardMod.PunaStateTransitionGuard({
          initialState: process.env.AROHA_INITIAL_STATE || "INIT",
          ledger,
          maxDegradedBeforeTrip: 3,
        });
        const bridge = new bridgeMod.TelemetryCheckpointBridge({ checkpoint, guard });
        return { bridge, ledger, guard };
      })();
    }
    return runtimePromise;
  }

  targetApp.post("/api/checkpoint/telemetry", expressLib.json({ limit: "256kb" }), async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      if (!body.eventId || !body.channel || !body.nodeSource || !body.actor || !body.toState) {
        return res.status(400).json({
          ok: false,
          error: "MISSING_REQUIRED_FIELDS",
          required: ["eventId", "channel", "nodeSource", "actor", "toState"],
        });
      }
      const { bridge, ledger } = await getRuntime();
      const result = await bridge.processTelemetry({
        eventId: String(body.eventId),
        channel: String(body.channel),
        nodeSource: String(body.nodeSource),
        actor: String(body.actor),
        ...(body.fromState ? { fromState: String(body.fromState) } : {}),
        toState: String(body.toState),
        ...(body.observedAt ? { observedAt: String(body.observedAt) } : {}),
        payload: body.payload !== undefined ? body.payload : {},
        ...(body.digest ? { digest: String(body.digest) } : {}),
        ...(body.signature ? { signature: String(body.signature) } : {}),
        ...(typeof body.allowQuarantineOnStale === "boolean"
          ? { allowQuarantineOnStale: body.allowQuarantineOnStale }
          : {}),
      });
      const statusCode = result.transition.committed
        ? 200
        : result.decision.outcome === "QUARANTINED"
          ? 409
          : 422;
      return res.status(statusCode).json({
        ok: result.transition.committed,
        outcome: result.decision.outcome,
        decision: result.decision,
        transition: result.transition,
        ledgerHeadHash: ledger.getHeadHash(),
        ledgerEntryCount: ledger.getEntries().length,
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "CHECKPOINT_BRIDGE_ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  targetApp.get("/api/checkpoint/ledger", async (_req, res) => {
    try {
      const { ledger, guard } = await getRuntime();
      const verification = ledger.reloadAndVerify();
      return res.status(verification.valid ? 200 : 409).json({
        ok: verification.valid,
        currentState: guard.getCurrentState(),
        circuitTripped: guard.isTripped(),
        consecutiveDegradedTransitions: guard.getConsecutiveDegradedTransitions(),
        headHash: ledger.getHeadHash(),
        verification,
        recentEntries: ledger.getEntries().slice(-20),
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "LEDGER_INSPECT_ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  targetApp.post("/api/checkpoint/clear", expressLib.json({ limit: "32kb" }), async (_req, res) => {
    try {
      const { guard } = await getRuntime();
      guard.clearDegradedState();
      return res.status(200).json({
        ok: true,
        currentState: guard.getCurrentState(),
        circuitTripped: guard.isTripped(),
        consecutiveDegradedTransitions: guard.getConsecutiveDegradedTransitions(),
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: "CIRCUIT_CLEAR_ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
})(server);

if (!isVercel) {
  server.listen(PORT, HOST, () => {
    console.log(`[Express] Gateway running on http://${HOST}:${PORT} -> Proxying API & WebSockets to ${FASTAPI_URL}`);
  });
}

module.exports = app;
