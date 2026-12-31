'use strict';
/*
 * Upstream proxy checks (no external network needed).
 *
 * A tiny in-process SOCKS5 server records every CONNECT request (address type, host, port) and, instead
 * of dialling the requested target, forwards the tunnel to a local HTTP server. DNS for the fake public
 * host names used here is stubbed through dns.promises.lookup before server.cjs is loaded.
 *
 * Run: node test-proxy.cjs
 */
const assert = require('assert');
const dns = require('dns');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const FAKE_DNS = {
  'feed.example-public.test': [{ address: '93.184.216.34', family: 4 }],
  // DNS-rebinding style answers: a public-looking name that resolves into the LAN / loopback.
  'rebind.example-public.test': [{ address: '10.0.0.5', family: 4 }],
  'mixed.example-public.test': [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }]
};
const realLookup = dns.promises.lookup.bind(dns.promises);
dns.promises.lookup = async (hostname, options) => {
  const hit = FAKE_DNS[String(hostname).toLowerCase()];
  if (hit) return options && options.all ? hit.map((x) => ({ ...x })) : { ...hit[0] };
  return realLookup(hostname, options);
};

const ARTICLE = '<html><body><article><h1>Proxy article</h1><p>' + 'Routed through the test proxy. '.repeat(10) + '</p></article></body></html>';

function startTarget() {
  return new Promise((resolve) => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push({ host: req.headers.host, url: req.url });
      if (req.url === '/redirect-private') {
        res.writeHead(302, { location: 'http://127.0.0.1:9/private' });
        res.end();
        return;
      }
      if (req.url === '/redirect-rebind') {
        res.writeHead(302, { location: 'http://rebind.example-public.test/x' });
        res.end();
        return;
      }
      res.setHeader('content-type', 'text/html');
      res.end(ARTICLE);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });
}

/* Captures the TLS ClientHello and records its SNI host name, then hangs up (no TLS server needed). */
function startSniCapture() {
  return new Promise((resolve) => {
    const names = [];
    const server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (buffer.length < 5 || buffer.length < 5 + buffer.readUInt16BE(3)) return;
        names.push(readSni(buffer));
        socket.destroy();
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, names }));
  });
}
function readSni(record) {
  try {
    let i = 5 + 4 + 2 + 32;
    i += 1 + record[i];
    i += 2 + record.readUInt16BE(i);
    i += 1 + record[i];
    const end = i + 2 + record.readUInt16BE(i);
    i += 2;
    while (i + 4 <= end) {
      const type = record.readUInt16BE(i);
      const length = record.readUInt16BE(i + 2);
      if (type === 0) return record.subarray(i + 9, i + 9 + record.readUInt16BE(i + 7)).toString();
      i += 4 + length;
    }
  } catch {}
  return '';
}

/* Minimal HTTP proxy that only supports CONNECT and forwards every tunnel to a local port. */
function startHttpConnectProxy({ forwardPort }) {
  return new Promise((resolve) => {
    const log = [];
    const server = http.createServer((req, res) => {
      log.push({ absoluteForm: req.url });
      res.statusCode = 502;
      res.end('absolute-form requests are not expected here');
    });
    server.on('connect', (req, clientSocket, head) => {
      log.push({ connect: req.url });
      const upstream = net.connect(forwardPort, '127.0.0.1', () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) upstream.write(head);
        clientSocket.pipe(upstream).pipe(clientSocket);
      });
      upstream.on('error', () => clientSocket.destroy());
      clientSocket.on('error', () => upstream.destroy());
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, log }));
  });
}

/* Minimal RFC 1928/1929 SOCKS5 server. */
function startSocks({ user, pass, forwardPort }) {
  return new Promise((resolve) => {
    const log = [];
    const server = net.createServer((client) => {
      let stage = 'greeting';
      let buffer = Buffer.alloc(0);
      client.on('error', () => {});
      client.on('data', function onData(chunk) {
        buffer = Buffer.concat([buffer, chunk]);
        if (stage === 'greeting') {
          if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
          const methods = [...buffer.subarray(2, 2 + buffer[1])];
          buffer = buffer.subarray(2 + buffer[1]);
          if (user) {
            if (!methods.includes(0x02)) { client.end(Buffer.from([0x05, 0xff])); return; }
            client.write(Buffer.from([0x05, 0x02]));
            stage = 'auth';
          } else {
            client.write(Buffer.from([0x05, 0x00]));
            stage = 'request';
          }
          if (!buffer.length) return;
        }
        if (stage === 'auth') {
          if (buffer.length < 2) return;
          const ulen = buffer[1];
          if (buffer.length < 3 + ulen || buffer.length < 3 + ulen + buffer[2 + ulen]) return;
          const plen = buffer[2 + ulen];
          const u = buffer.subarray(2, 2 + ulen).toString();
          const p = buffer.subarray(3 + ulen, 3 + ulen + plen).toString();
          buffer = buffer.subarray(3 + ulen + plen);
          const ok = u === user && p === pass;
          log.push({ auth: u, ok });
          client.write(Buffer.from([0x01, ok ? 0x00 : 0x01]));
          if (!ok) { client.end(); return; }
          stage = 'request';
          if (!buffer.length) return;
        }
        if (stage === 'request') {
          if (buffer.length < 5) return;
          const atyp = buffer[3];
          let host;
          let offset;
          if (atyp === 0x01) { host = [...buffer.subarray(4, 8)].join('.'); offset = 8; }
          else if (atyp === 0x03) { host = buffer.subarray(5, 5 + buffer[4]).toString(); offset = 5 + buffer[4]; }
          else if (atyp === 0x04) { host = buffer.subarray(4, 20).toString('hex'); offset = 20; }
          if (buffer.length < offset + 2) return;
          const port = buffer.readUInt16BE(offset);
          const rest = buffer.subarray(offset + 2);
          log.push({ atyp, host, port });
          stage = 'piping';
          client.removeListener('data', onData);
          const upstream = net.connect(forwardPort, '127.0.0.1', () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            if (rest.length) upstream.write(rest);
            client.pipe(upstream).pipe(client);
          });
          upstream.on('error', () => client.destroy());
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, log }));
  });
}

function loadReader(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-proxy-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(dir, 'sources.json'), '[]');
  process.env.DSH_RSS_READER_DATA_DIR = dir;
  delete require.cache[path.join(__dirname, 'server.cjs')];
  const reader = require(path.join(__dirname, 'server.cjs'));
  return { reader, dir };
}

async function main() {
  const target = await startTarget();
  const servers = [target.server];
  const dirs = [];
  try {
    // 1. socks5://host:port (no trailing slash) is accepted by the settings API and shown without credentials.
    {
      const { reader, dir } = loadReader({});
      dirs.push(dir);
      const saved = reader.updateConfig({ upstreamProxy: 'socks5://user:secret@127.0.0.1:1080' });
      assert.strictEqual(saved.upstreamProxyHint, 'socks5://127.0.0.1:1080');
      assert.ok(!JSON.stringify(saved).includes('secret'));
      assert.throws(() => reader.updateConfig({ upstreamProxy: 'socks4://127.0.0.1:1080' }), /http:\/\/|socks5:\/\//);
      console.log('socks5 proxy URL accepted');
    }

    // 2. HTTP target through an unauthenticated SOCKS5 proxy.
    {
      const socks = await startSocks({ forwardPort: target.port });
      servers.push(socks.server);
      const { reader, dir } = loadReader({ upstreamProxy: 'socks5://127.0.0.1:' + socks.port });
      dirs.push(dir);
      const article = await reader.getArticle('http://feed.example-public.test/post');
      assert.ok(!article.message, 'article should load through SOCKS5, got: ' + article.message);
      assert.ok(article.text.includes('Routed through the test proxy'));
      assert.strictEqual(socks.log.length, 1);
      assert.strictEqual(socks.log[0].port, 80);
      assert.strictEqual(target.seen.at(-1).host, 'feed.example-public.test', 'Host header must name the original site');
      console.log('HTTP over SOCKS5 ok');
    }

    // 3. Username/password authentication (RFC 1929), success and failure.
    {
      const socks = await startSocks({ user: 'alice', pass: 'p@ss', forwardPort: target.port });
      servers.push(socks.server);
      let loaded = loadReader({ upstreamProxy: 'socks5://alice:' + encodeURIComponent('p@ss') + '@127.0.0.1:' + socks.port });
      dirs.push(loaded.dir);
      const ok = await loaded.reader.getArticle('http://feed.example-public.test/auth');
      assert.ok(!ok.message, 'authenticated SOCKS5 should work, got: ' + ok.message);
      assert.deepStrictEqual(socks.log[0], { auth: 'alice', ok: true });
      loaded = loadReader({ upstreamProxy: 'socks5://alice:wrong@127.0.0.1:' + socks.port });
      dirs.push(loaded.dir);
      const denied = await loaded.reader.getArticle('http://feed.example-public.test/auth');
      assert.ok(/认证失败/.test(denied.message), 'wrong password must surface an auth error, got: ' + denied.message);
      console.log('SOCKS5 username/password auth ok');
    }

    // 4. SSRF through SOCKS5: the proxy receives the host name (ATYP 0x03) so it can resolve with
    // its own DNS. Pinning a locally-resolved IP breaks foreign sites when local DNS is poisoned.
    // The local public-address check still runs (verified below: rebind/mixed domains are refused).
    {
      const socks = await startSocks({ forwardPort: target.port });
      servers.push(socks.server);
      const { reader, dir } = loadReader({ upstreamProxy: 'socks5://127.0.0.1:' + socks.port });
      dirs.push(dir);
      const ok = await reader.getArticle('http://feed.example-public.test/pinned');
      assert.ok(!ok.message, ok.message);
      assert.deepStrictEqual(socks.log[0], { atyp: 0x03, host: 'feed.example-public.test', port: 80 }, 'SOCKS5 must CONNECT to the hostname so the proxy resolves it');
      assert.strictEqual(target.seen.at(-1).host, 'feed.example-public.test', 'Host header keeps the site name');

      for (const name of ['rebind.example-public.test', 'mixed.example-public.test']) {
        const before = socks.log.length;
        const blocked = await reader.getArticle('http://' + name + '/x');
        assert.ok(/非公网/.test(blocked.message), name + ' must be refused, got: ' + blocked.message);
        assert.strictEqual(socks.log.length, before, name + ': nothing may reach the proxy');
      }

      // A redirect to a private address is re-validated before the next hop reaches the proxy.
      const before = socks.log.length;
      for (const pathName of ['/redirect-private', '/redirect-rebind']) {
        const redirected = await reader.getArticle('http://feed.example-public.test' + pathName);
        assert.ok(/本机|内网|非公网|标准端口/.test(redirected.message), pathName + ' must be refused, got: ' + redirected.message);
      }
      assert.strictEqual(socks.log.length, before + 2, 'only the first (public) hop of each redirect may reach the proxy');
      console.log('SOCKS5 SSRF pinning ok');
    }

    // 5. SOCKS5 + HTTPS: tunnel opened to the hostname (proxy resolves), TLS SNI carries the same host.
    {
      const sni = await startSniCapture();
      servers.push(sni.server);
      const socks = await startSocks({ forwardPort: sni.port });
      servers.push(socks.server);
      const { reader, dir } = loadReader({ upstreamProxy: 'socks5://127.0.0.1:' + socks.port, fallbackDirect: false });
      dirs.push(dir);
      await reader.getArticle('https://feed.example-public.test/tls');
      assert.deepStrictEqual(socks.log[0], { atyp: 0x03, host: 'feed.example-public.test', port: 443 });
      assert.strictEqual(sni.names[0], 'feed.example-public.test', 'SNI must keep the host name');
      console.log('SOCKS5 HTTPS hostname + SNI ok');
    }

    // 6. Through an HTTP proxy: CONNECT <hostname>:port so the proxy resolves it (poisoned local DNS
    //    otherwise blackholes TLS); Host/SNI still carry the hostname; rebinding answers are blocked
    //    by the local public-address check before anything reaches the proxy.
    {
      const proxy = await startHttpConnectProxy({ forwardPort: target.port });
      servers.push(proxy.server);
      const { reader, dir } = loadReader({ upstreamProxy: 'http://127.0.0.1:' + proxy.port });
      dirs.push(dir);
      const ok = await reader.getArticle('http://feed.example-public.test/via-http-proxy');
      assert.ok(!ok.message, ok.message);
      assert.deepStrictEqual(proxy.log, [{ connect: 'feed.example-public.test:80' }]);
      assert.strictEqual(target.seen.at(-1).host, 'feed.example-public.test');
      const blocked = await reader.getArticle('http://rebind.example-public.test/x');
      assert.ok(/非公网/.test(blocked.message), blocked.message);
      assert.strictEqual(proxy.log.length, 1, 'rebinding target must not reach the HTTP proxy');

      const sni = await startSniCapture();
      servers.push(sni.server);
      const tlsProxy = await startHttpConnectProxy({ forwardPort: sni.port });
      servers.push(tlsProxy.server);
      const loaded = loadReader({ upstreamProxy: 'http://127.0.0.1:' + tlsProxy.port, fallbackDirect: false });
      dirs.push(loaded.dir);
      await loaded.reader.getArticle('https://feed.example-public.test/tls');
      assert.deepStrictEqual(tlsProxy.log, [{ connect: 'feed.example-public.test:443' }]);
      assert.strictEqual(sni.names[0], 'feed.example-public.test');
      console.log('HTTP proxy hostname CONNECT (Host/SNI preserved) ok');
    }

    console.log('proxy checks passed');
  } finally {
    for (const server of servers) server.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.DSH_RSS_READER_DATA_DIR;
  }
}

main().catch((error) => { console.error('test-proxy failed:', error && error.stack || error); process.exit(1); });
