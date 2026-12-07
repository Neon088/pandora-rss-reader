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
    '/static/vendor/purify.min.js': { file: path.join('vendor', 'purify.min.js'), type: 'application/javascript; charset=utf-8' }
  };
  const apiHandler = createApiHandler(reader);
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      const p = u.pathname;
      /* Standalone admission: loopback socket and same-origin loopback Host/Origin (no token). */
      if (!isLocalRequest(req)) return send(res, 403, { error: '仅允许本机同源访问' });
      if (req.method === 'OPTIONS') return send(res, 403, { error: '不支持跨域预检请求' });
      const asset = PUBLIC_FILES[p];
      if (asset && (req.method === 'GET' || req.method === 'HEAD')) {
        const f = path.join(PUBLIC, asset.file);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, { error: 'not found' });
        return send(res, 200, fs.readFileSync(f), asset.type);
      }
      return await apiHandler(req, res, p.replace(/^\/+/, '').replace(/\/+$/, ''), u);
    } catch (e) {
      try { return send(res, e.status || 500, { error: e.message }); } catch {}
    }
  });
}

module.exports = { createStandaloneServer, isLocalRequest, isLoopbackAddress, isLoopbackHost };
