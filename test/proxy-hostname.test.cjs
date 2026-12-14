'use strict';
/* Regression: when an upstream proxy is configured, CONNECT must use the hostname so the proxy
   resolves it. Pinning a locally-resolved (possibly poisoned) IP made foreign sites' TLS hang. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createHttpClient } = require('../lib/net/request.cjs');

test('HTTP proxy CONNECT target is the hostname, not a locally pinned IP', async () => {
  // A fake CONNECT proxy that records the CONNECT path and immediately returns 502 so the
  // request fails fast (we only care about what path it asked to CONNECT to).
  const seen = [];
  const proxy = http.createServer();
  proxy.on('connect', (req, clientSocket) => {
    seen.push(req.url);
    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    clientSocket.destroy();
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const port = proxy.address().port;
  try {
    const client = createHttpClient({ upstreamProxy: 'http://127.0.0.1:' + port + '/', rsshubBase: '', directDomestic: false, fallbackDirect: false });
    await client.request('https://foreign.example.com/some/path', { timeout: 3000 }).catch(() => {});
    assert.ok(seen.length >= 1, 'proxy should receive a CONNECT');
    assert.match(seen[0], /^foreign\.example\.com:443$/, 'CONNECT must target hostname, got: ' + seen[0]);
  } finally {
    proxy.close();
  }
});

test('source code pins nothing for proxy CONNECT (no pinnedAddress passed to agents)', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'net', 'request.cjs'), 'utf8');
  assert.ok(!/new UpstreamHttpsProxyAgent\(proxy, pinnedAddress/.test(src), 'HTTPS proxy agent must not pin local IP');
  assert.ok(!/new Socks5HttpsAgent\(proxy, pinnedAddress/.test(src), 'SOCKS5 agent must not pin local IP');
  assert.ok(!/new UpstreamHttpProxyTunnelAgent\(proxy, pinnedAddress/.test(src), 'HTTP tunnel agent must not pin local IP');
});
