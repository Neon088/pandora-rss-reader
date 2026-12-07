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
  'feed.example-public.test': [{ address: '93.184.216.34', family: 4 }]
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
      res.setHeader('content-type', 'text/html');
      res.end(ARTICLE);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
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

    console.log('proxy checks passed');
  } finally {
    for (const server of servers) server.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.DSH_RSS_READER_DATA_DIR;
  }
}

main().catch((error) => { console.error('test-proxy failed:', error && error.stack || error); process.exit(1); });
