const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const http = require('http');
const path = require('path');

const app = express();
const server = http.createServer(app);
const HOST = process.env.HOST || '0.0.0.0';
const PORT = process.env.PORT || 3013;
const FASTAPI_URL = process.env.FASTAPI_URL || 'http://127.0.0.1:8000';

// 1. Proxy /api/* requests without stripping the /api prefix (HPM v3 pathFilter)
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

// 2. Configure WebSocket proxy middleware for real-time telemetry
const wsProxy = createProxyMiddleware({
    target: FASTAPI_URL,
    changeOrigin: true,
    ws: true,
    secure: false
});

app.use('/ws', wsProxy);

// 3. Handle WebSocket upgrade events explicitly on the HTTP server for /ws paths
server.on('upgrade', (req, socket, head) => {
    const reqPath = (req.url || '').split('?')[0];
    if (reqPath.startsWith('/ws')) {
        wsProxy.upgrade(req, socket, head);
    } else {
        socket.destroy();
    }
});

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
// AROHA_VERCEL_ROOT_GUARD: serve public/index.html or public/chladni_live.html cleanly on Vercel serverless
app.get('/', (req, res, next) => {
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    const fsMod = require('fs');
    const pathMod = require('path');
    for (const candidate of ['index.html', 'chladni_live.html']) {
      const full = pathMod.join(__dirname, 'public', candidate);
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
app.get(['/tab1-checkin', '/tab1-checkin.html'], (req, res) => sendArohaHtml(res, 'tab1-checkin.html'));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/_vercel/insights/script.js', (_req, res) => {
  res.type('application/javascript').send('window.va = window.va || function(){};');
});
app.get('/health', (req, res) => {
    res.json({ status: 'healthy', proxy: 'active', target: FASTAPI_URL });
});

server.listen(PORT, HOST, () => {
    console.log(`[Express] Gateway running on http://${HOST}:${PORT} -> Proxying API & WebSockets to ${FASTAPI_URL}`);
});
