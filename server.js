// Hostinger entry point. Serves the React app from frontend/dist and forwards /api/* to the
// FastAPI backend, so the browser only ever talks to this domain and the sign-in cookie
// (SameSite=Strict, path /api/auth) works without CORS.
//
// Environment (set in hPanel → Node.js → Environment variables):
//   API_URL   where the FastAPI backend runs, e.g. https://dualvel-api.onrender.com  (required)
//   PORT      set by Hostinger
const path = require('path');
const fs = require('fs');
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');

const PORT = process.env.PORT || 3000;
const API_URL = (process.env.API_URL || '').replace(/\/+$/, '');
const DIST = path.join(__dirname, 'frontend', 'dist');
const INDEX = path.join(DIST, 'index.html');

if (!API_URL) {
  console.error('API_URL is not set. Point it at the FastAPI backend, e.g. https://dualvel-api.onrender.com');
  process.exit(1);
}
if (!fs.existsSync(INDEX)) {
  console.error(`Missing ${INDEX}. Run "npm run build" before starting.`);
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true); // Hostinger's CDN sits in front; req.ip is the visitor

app.use(
  createProxyMiddleware({
    pathFilter: '/api',
    target: API_URL,
    changeOrigin: true,
    proxyTimeout: 60_000,
    on: {
      // The API rate-limits sign-in per visitor IP, so pass the real one along.
      proxyReq: (proxyReq, req) => proxyReq.setHeader('X-Forwarded-For', req.ip),
      error: (err, req, res) => {
        console.error('API proxy error:', err.message);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'The server is not reachable right now. Try again in a minute.' }));
      },
    },
  }),
);

// Hashed build files never change, so browsers may keep them for a year.
app.use('/assets', express.static(path.join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
app.use(express.static(DIST, { index: false, maxAge: '1h' }));

// Every other page is a React route: always hand back a fresh index.html.
app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(INDEX);
});

app.listen(PORT, () => console.log(`DualVel web on :${PORT}, API → ${API_URL}`));
