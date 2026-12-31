'use strict';
/*
 * HTTP integration checks for the standalone server (server.cjs).
 *
 * The DSH-host live audit (audit.cjs) needs the plugin mounted inside a running DSH Host,
 * which is not available in a clean checkout. This test boots the same server.cjs over a real
 * loopback socket and exercises the shared frontend/API contract, so the standalone fallback
 * surface is verified end to end without a DSH process.
 *
 * Run: node test-http.cjs
 */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function main() {
  /* Two modes:
     - default: spawn a throwaway server on a free port with a temp data dir (local dev machine).
     - RSS_TEST_BASE=http://host:port: connect to an already running server (used when a sandbox
       forbids child_process.spawn); the caller is responsible for seeding sources.json there. */
  const externalBase = process.env.RSS_TEST_BASE;
  let dataDir = null;
  let child = null;
  let base;
  if (externalBase) {
    base = externalBase.replace(/\/$/, '');
  } else {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-http-'));
    fs.writeFileSync(path.join(dataDir, 'sources.json'), JSON.stringify([
      { id: 'feed-a', name: 'Feed A', type: 'rss', url: 'https://example.com/a.xml' },
      { id: 'feed-b', name: 'Feed B', type: 'rss', url: 'https://example.com/b.xml' }
    ]));
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ rsshubBase: 'http://127.0.0.1:1200' }));
    const port = await freePort();
    child = spawn(process.execPath, [path.join(__dirname, 'server.cjs')], {
      env: Object.assign({}, process.env, { PORT: String(port), DSH_RSS_READER_DATA_DIR: dataDir }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error('server did not start: ' + out + stderr)), 8000);
      child.stdout.on('data', (c) => {
        out += c;
        if (out.includes('Pandora RSS Reader ->')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error('server exited ' + code + ': ' + stderr)); });
    });
    base = 'http://127.0.0.1:' + port;
  }

  try {
    const call = async (p, opt = {}) => {
      const res = await fetch(base + p, opt);
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, json, text };
    };

    // 1. State lists both sources.
    const state = await call('/api/state');
    assert.strictEqual(state.status, 200);
    assert.deepStrictEqual(state.json.sources.map((s) => s.id).sort(), ['feed-a', 'feed-b']);
    console.log('GET /api/state ok');

    // 1b. GET /api/sources lists sources (parity with the DSH plugin surface).
    const listSources = await call('/api/sources');
    assert.strictEqual(listSources.status, 200, 'GET /api/sources should exist, got ' + listSources.status);
    assert.deepStrictEqual(listSources.json.sources.map((s) => s.id).sort(), ['feed-a', 'feed-b']);
    console.log('GET /api/sources ok');

    // 2. Rename via PUT /api/sources (route previously missing in standalone mode).
    const rename = await call('/api/sources', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'feed-a', name: 'Renamed A' })
    });
    assert.strictEqual(rename.status, 200, 'PUT /api/sources should exist, got ' + rename.status);
    assert.strictEqual(rename.json.source.name, 'Renamed A');
    console.log('PUT /api/sources rename ok');

    // 3. PUT cannot smuggle a private target past the add-time public guard.
    const badUrl = await call('/api/sources', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'feed-a', url: 'http://127.0.0.1:9/x.xml' })
    });
    assert.strictEqual(badUrl.status, 400, 'private URL update must be rejected');
    console.log('PUT /api/sources rejects private target ok');

    // 4. GET /api/article exists (was only registered in the DSH plugin) and rejects non-HTTP.
    const badArticle = await call('/api/article?url=' + encodeURIComponent('ftp://example.com/x'));
    assert.strictEqual(badArticle.status, 400, 'non-http article url must be 400, got ' + badArticle.status);
    // A private target is refused by the SSRF guard, but the route returns a soft message (200).
    const privateArticle = await call('/api/article?url=' + encodeURIComponent('http://127.0.0.1:1/x'));
    assert.strictEqual(privateArticle.status, 200);
    assert.ok(privateArticle.json && typeof privateArticle.json.message === 'string');
    console.log('GET /api/article ok');

    // 5. Deleting a source prunes its reading-state keys (shared removeReaderSource path).
    const bKey = 'v2:' + JSON.stringify(['feed-b', 'item-1']);
    const mark = await call('/api/reading-state/item', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'read', key: bKey, enabled: true })
    });
    assert.strictEqual(mark.json.ok, true);
    const stateAfterMark = await call('/api/reading-state');
    assert.ok(stateAfterMark.json.read.includes(bKey));
    const del = await call('/api/sources/feed-b', { method: 'DELETE' });
    assert.strictEqual(del.status, 200);
    const after = await call('/api/reading-state');
    assert.ok(!after.json.read.includes(bKey), 'deleted source reading state must be pruned');
    console.log('DELETE /api/sources prunes reading state ok');

    // 6. Oversized request bodies are refused with 413 instead of being buffered unbounded.
    const big = 'x'.repeat(1024 * 1024 + 1024);
    const tooBig = await call('/api/reading-state/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'read', keys: [big], enabled: true })
    });
    assert.strictEqual(tooBig.status, 413, 'oversized body should be 413, got ' + tooBig.status);
    console.log('request body size limit ok');

    // 7. Malformed JSON is a 400 (same as plugin mode), not silently treated as {}.
    const badJson = await call('/api/reading-state/item', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"kind":"read",'
    });
    assert.strictEqual(badJson.status, 400, 'malformed JSON should be 400, got ' + badJson.status);
    assert.ok(/JSON/.test(badJson.json.error));
    const notObject = await call('/api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '"x"' });
    assert.strictEqual(notObject.status, 400, 'non-object JSON should be 400, got ' + notObject.status);
    console.log('malformed JSON rejected ok');

    // 8. Shared route table: presets, method mismatch and unknown routes behave like plugin mode.
    const presets = await call('/api/presets');
    assert.strictEqual(presets.status, 200);
    assert.ok(Array.isArray(presets.json.presets));
    assert.strictEqual((await call('/api/state', { method: 'DELETE' })).status, 405);
    assert.strictEqual((await call('/api/nope')).status, 404);
    // Cross-site requests are still refused by the standalone admission check.
    assert.strictEqual((await call('/api/state', { headers: { origin: 'http://evil.example' } })).status, 403);
    console.log('shared route table ok');

    console.log('standalone HTTP integration checks passed');
  } finally {
    try { if (child) child.kill('SIGKILL'); } catch {}
    if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} }
  }
}

main().catch((e) => { console.error('test-http failed:', e && e.message); process.exit(1); });
