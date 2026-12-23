'use strict';
/* HTTP helpers shared by the standalone server (server.cjs) and the DSH plugin glue (index.js). */

/* Conservative CSP: block external scripts / objects while still allowing the app's inline style
   attributes and remote article images. */
/* worker-src 'self' lets pdf.js spawn its parsing worker from the same origin (the library's PDF
   text extraction). Everything else is unchanged. */
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

const JSON_TYPE = 'application/json; charset=utf-8';

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/* Send a response. Objects are serialised as JSON; strings/Buffers are sent as-is with `type`. */
function send(res, status, payload, type) {
  const isRaw = typeof payload === 'string' || Buffer.isBuffer(payload);
  const contentType = type || (isRaw ? 'text/plain; charset=utf-8' : JSON_TYPE);
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': CONTENT_SECURITY_POLICY
  });
  res.end(isRaw ? payload : JSON.stringify(payload));
}

/* Read a JSON object request body. An empty body is {}; malformed JSON or a non-object value is a 400
   and an oversized body a 413
   (the stream is drained either way so the client receives the response instead of a reset). */
function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { overflow = true; chunks.length = 0; return; }
      if (!overflow) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => {
      if (overflow) return reject(httpError(413, '请求内容过大'));
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      let parsed;
      try { parsed = JSON.parse(raw); } catch { return reject(httpError(400, 'JSON 格式无效')); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reject(httpError(400, '请求体必须是 JSON 对象'));
      resolve(parsed);
    });
    req.on('error', reject);
  });
}

module.exports = { CONTENT_SECURITY_POLICY, JSON_TYPE, httpError, send, readBody };
