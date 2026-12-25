'use strict';
/* Standalone HTTP server (node server.cjs): same-origin loopback admission, static files, shared API. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { send } = require('./http-util.cjs');
const { createApiHandler } = require('./routes.cjs');
const { isExtensionRequest, extensionAllowed } = require('./origin-policy.cjs');

function isLoopbackAddress(value) {
  const address = String(value || '').toLowerCase();
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}
function isLoopbackHost(value) {
  try {
    const host = new URL('http://' + String(value || '')).hostname.toLowerCase().replace('[', '').replace(']', '');
    return ['127.0.0.1', 'localhost', '::1'].includes(host);
  } catch { return false; }
}
function isLocalRequest(req) {
  if (!isLoopbackAddress(req.socket?.remoteAddress || req.connection?.remoteAddress)) return false;
  const host = String(req.headers.host || '').trim();
  if (!isLoopbackHost(host)) return false;
  if (isExtensionRequest(req)) return extensionAllowed(req);
  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' || !isLoopbackHost(parsed.host) || parsed.host.toLowerCase() !== host.toLowerCase()) return false;
    } catch { return false; }
  }
  return req.headers['sec-fetch-site'] !== 'cross-site';
}

function createStandaloneServer(reader, PUBLIC) {
  const PUBLIC_FILES = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/static/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' },
    '/static/vendor/marked.umd.js': { file: path.join('vendor', 'marked.umd.js'), type: 'application/javascript; charset=utf-8' },
    '/static/vendor/purify.min.js': { file: path.join('vendor', 'purify.min.js'), type: 'application/javascript; charset=utf-8' },
    /* pdf.js (library PDF text extraction). ES modules: served as text/javascript so the browser
       accepts the .mjs import; the worker is loaded from the same origin via importScripts-style
       GlobalWorkerOptions.workerSrc, which CSP 'self' already allows. */
    '/static/vendor/pdf.min.mjs': { file: path.join('vendor', 'pdf.min.mjs'), type: 'text/javascript; charset=utf-8' },
    '/static/vendor/pdf.worker.min.mjs': { file: path.join('vendor', 'pdf.worker.min.mjs'), type: 'text/javascript; charset=utf-8' },
    /* Loader shim: the library view imports this same-origin module to get pdf.js without tripping
       the panel's `script-src 'self'` CSP (inline module scripts and blob: URLs are blocked). */
    '/static/vendor/pdf-loader.mjs': { file: path.join('vendor', 'pdf-loader.mjs'), type: 'text/javascript; charset=utf-8' },
    /* three.js (3D reading mode). Loaded on demand through the same-origin shim below; MIT, see vendor/THREE-LICENSE.txt. */
    '/static/vendor/three.module.min.js': { file: path.join('vendor', 'three.module.min.js'), type: 'text/javascript; charset=utf-8' },
    '/static/vendor/three-loader.mjs': { file: path.join('vendor', 'three-loader.mjs'), type: 'text/javascript; charset=utf-8' },
    '/manifest.json': { file: 'manifest.json', type: 'application/manifest+json; charset=utf-8' },
    '/sw.js': { file: 'sw.js', type: 'application/javascript; charset=utf-8' }
  };
  /* Static assets are cached in memory, but re-read when the file changes on disk. The frontend is
     rebuilt by `node build-frontend.cjs` while the server keeps running; without the mtime check the
     panel would keep serving the previous app.js until the server was restarted. */
  const assetCache = new Map();
  function loadAsset (route, meta) {
    const f = path.join(PUBLIC, meta.file);
    let mtime = 0;
    try { mtime = fs.statSync(f).mtimeMs; } catch { return null; }
    const hit = assetCache.get(route);
    if (hit && hit.mtime === mtime) return hit;
    let buf;
    try { buf = fs.readFileSync(f); } catch { return null; }
    const entry = { buf, type: meta.type, mtime };
    assetCache.set(route, entry);
    return entry;
  }
  const apiHandler = createApiHandler(reader, { getConfig: () => (reader.getInternalConfig ? reader.getInternalConfig() : reader.getConfig()) });
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      const p = u.pathname;
      /* Standalone admission: loopback socket and same-origin loopback Host/Origin (no token). */
      if (!isLocalRequest(req)) return send(res, 403, { error: '仅允许本机同源访问' });
      if (req.method === 'OPTIONS') return send(res, 403, { error: '不支持跨域预检请求' });
      const meta = PUBLIC_FILES[p];
      if (meta && (req.method === 'GET' || req.method === 'HEAD')) {
        const cached = loadAsset(p, meta);
        if (cached) return send(res, 200, cached.buf, cached.type);
        return send(res, 404, { error: 'not found' });
      }
      return await apiHandler(req, res, p.replace(/^\/+/, '').replace(/\/+$/, ''), u);
    } catch (e) {
      try { return send(res, e.status || 500, { error: e.message }); } catch {}
    }
  });
}

module.exports = { createStandaloneServer, isLocalRequest, isLoopbackAddress, isLoopbackHost };
