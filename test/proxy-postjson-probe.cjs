'use strict';
/* Verify that postJson routes through the upstream proxy (the AI endpoints are
   unreachable from mainland China without one). */
const http = require('http');
const net = require('net');
const { postJson } = require('../lib/net/request.cjs');

/* A tiny HTTP proxy: answers CONNECT with 200, then tunnels plain HTTP. */
const proxy = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, viaProxy: true }));
});
proxy.on('connect', (req, clientSocket, head) => {
  const [host, port] = req.url.split(':');
  const upstream = net.connect(Number(port), host, () => {
    clientSocket.write('HTTP/1.1 200 Connection established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on('error', () => clientSocket.destroy());
});

proxy.listen(8796, '127.0.0.1', async () => {
  let failed = 0;
  try {
    const r = await postJson('http://example.test/v1/chat/completions', { Authorization: 'Bearer k' }, { model: 'm' }, '测试', 'http://127.0.0.1:8796');
    if (r && r.viaProxy) console.log('ok   postJson went through the proxy ->', JSON.stringify(r));
    else { console.error('FAIL proxy response unexpected:', JSON.stringify(r)); failed++; }
  } catch (e) { console.error('FAIL postJson through proxy:', e.message); failed++; }
  /* A local endpoint must NOT be tunnelled through the proxy. */
  try {
    const local = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"direct":true}'); });
    await new Promise((resolve) => local.listen(8795, '127.0.0.1', resolve));
    const r2 = await postJson('http://127.0.0.1:8795/v1/chat/completions', {}, { model: 'm' }, '测试', 'http://127.0.0.1:8796');
    if (r2 && r2.direct) console.log('ok   local endpoint bypassed the proxy ->', JSON.stringify(r2));
    else { console.error('FAIL local endpoint was proxied:', JSON.stringify(r2)); failed++; }
    local.close();
  } catch (e) { console.error('FAIL local endpoint:', e.message); failed++; }
  proxy.close();
  if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
  console.log('proxy routing checks passed');
  process.exit(0);
});
