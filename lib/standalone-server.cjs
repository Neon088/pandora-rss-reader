'use strict';
/* Standalone HTTP server (node server.cjs): same-origin loopback admission, static files, shared API. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { send } = require('./http-util.cjs');
const { createApiHandler } = require('./routes.cjs');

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
  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    /* Allow chrome-extension:// origins: browser extensions run locally and can only be installed
       by the user, so they are inherently trusted for localhost API access. Without this, the
       subscribe extension's service worker gets 403 on POST because Chrome sends its extension
       ID as the Origin header. */
    if (origin.startsWith('chrome-extension://')) return true;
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
    '/manifest.json': { file: 'manifest.json', type: 'application/manifest+json; charset=utf-8' },
    '/sw.js': { file: 'sw.js', type: 'application/javascript; charset=utf-8' }
  };
  /* Read static assets into memory once at startup. These files never change while the
     process is running (they are rebuilt by `node build-frontend.cjs` + restart), so
     serving from a cached buffer avoids a synchronous disk read on every request. */
  const assetCache = {};
  for (const [route, meta] of Object.entries(PUBLIC_FILES)) {
    const f = path.join(PUBLIC, meta.file);
    try { assetCache[route] = { buf: fs.readFileSync(f), type: meta.type }; }
    catch { assetCache[route] = null; }
  }
  const apiHandler = createApiHandler(reader, { getConfig: () => (reader.getInternalConfig ? reader.getInternalConfig() : reader.getConfig()) });
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      const p = u.pathname;
      /* Standalone admission: loopback socket and same-origin loopback Host/Origin (no token). */
      if (!isLocalRequest(req)) return send(res, 403, { error: '仅允许本机同源访问' });
      if (req.method === 'OPTIONS') return send(res, 403, { error: '不支持跨域预检请求' });
      const cached = assetCache[p];
      if (cached && (req.method === 'GET' || req.method === 'HEAD')) {
        return send(res, 200, cached.buf, cached.type);
      }
      if (PUBLIC_FILES[p]) return send(res, 404, { error: 'not found' });
      return await apiHandler(req, res, p.replace(/^\/+/, '').replace(/\/+$/, ''), u);
    } catch (e) {
      try { return send(res, e.status || 500, { error: e.message }); } catch {}
    }
  });
}

module.exports = { createStandaloneServer, isLocalRequest, isLoopbackAddress, isLoopbackHost };
