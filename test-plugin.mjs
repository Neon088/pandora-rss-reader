import assert from 'node:assert';
/*
 * Unit check for the DSH plugin host glue that cannot be exercised without a live Host:
 * index.js isLoopback() must accept IPv4 and IPv6 loopback Host headers (including "[::1]:port")
 * and reject non-loopback hosts / non-loopback socket addresses.
 *
 * Run: node test-plugin.mjs
 */
const { isLoopback } = await import('./index.js');

function fakeReq(host, address = '127.0.0.1') {
  return { socket: { remoteAddress: address }, connection: {}, headers: { host } };
}

assert.strictEqual(isLoopback(fakeReq('[::1]:55956')), true, 'IPv6 loopback with port must pass');
assert.strictEqual(isLoopback(fakeReq('[::1]')), true, 'bare IPv6 loopback must pass');
assert.strictEqual(isLoopback(fakeReq('127.0.0.1:55956')), true, 'IPv4 loopback must pass');
assert.strictEqual(isLoopback(fakeReq('localhost:55956')), true, 'localhost must pass');
assert.strictEqual(isLoopback(fakeReq('evil.example:80')), false, 'non-loopback host must fail');
assert.strictEqual(isLoopback(fakeReq('127.0.0.1:1', '10.0.0.9')), false, 'non-loopback socket must fail');

console.log('index.js isLoopback checks passed');

/*
 * Plugin route surface: mount apply() on a fake Host whose webServer is a real loopback HTTP server,
 * then exercise the token check and the shared route table (same table as standalone mode).
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const { apply } = await import('./index.js')

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-plugin-'))
fs.writeFileSync(path.join(dataDir, 'sources.json'), JSON.stringify([{ id: 'feed-a', name: 'Feed A', type: 'rss', url: 'https://example.com/a.xml' }]))
let registered = null
const disposers = []
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  webServer: { register: (route) => { registered = route; return () => { registered = null } } },
  effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) }
}
apply(ctx, { dataDir })
assert.ok(registered && registered.kind === 'prefix' && registered.path === '/api/pandora-rss-reader', 'plugin must register its prefix route')

const server = http.createServer((req, res) => registered.handler(req, res))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/api/pandora-rss-reader'
try {
  const call = async (p, opt = {}) => {
    const res = await fetch(base + p, opt)
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text }
  }
  const noToken = await call('/api/state')
  assert.strictEqual(noToken.status, 401, 'API without token must be 401')
  const { json: { token } } = await call('/token')
  assert.ok(/^[a-f0-9]{64}$/.test(token))
  const H = { 'x-pandora-rss-reader-token': token, 'content-type': 'application/json' }

  const state = await call('/api/state', { headers: H })
  assert.strictEqual(state.status, 200)
  assert.deepStrictEqual(state.json.sources.map((s) => s.id), ['feed-a'])

  const badJson = await call('/api/reading-state/item', { method: 'POST', headers: H, body: '{"kind":"read",' })
  assert.strictEqual(badJson.status, 400, 'malformed JSON must be 400 in plugin mode')
  assert.match(badJson.json.error, /JSON/)
  const notObject = await call('/api/reading-state/item', { method: 'POST', headers: H, body: '[]' })
  assert.strictEqual(notObject.status, 400, 'non-object JSON must be 400 in plugin mode')

  const backup = await fetch(base + '/api/backup/export', { headers: H })
  assert.strictEqual(backup.status, 200, 'backup export must be available in plugin mode')
  const archive = Buffer.from(await backup.arrayBuffer())
  assert.deepStrictEqual([...archive.subarray(0, 2)], [0x1f, 0x8b], 'backup is a gzip stream')
  const inspected = await call('/api/backup/inspect', { method: 'POST', headers: H, body: archive })
  assert.strictEqual(inspected.status, 200, 'backup inspect must be available in plugin mode')
  assert.ok(inspected.json.info.files > 0)
  const invalidBackup = await call('/api/backup/inspect', { method: 'POST', headers: H, body: JSON.stringify({ format: 'pandora-data-v1', files: [{ path: 'CON', data: Buffer.from('x').toString('base64') }] }) })
  assert.strictEqual(invalidBackup.status, 400)
  assert.match(invalidBackup.json.error, /路径无效/)
  const annotations = await call('/api/library/annotations', { headers: H })
  assert.strictEqual(annotations.status, 200, 'unified annotations must be available in plugin mode')
  const presets = await call('/api/presets', { headers: H })
  assert.strictEqual(presets.status, 200, 'presets route is shared with standalone mode')
  const unknown = await call('/api/nope', { headers: H })
  assert.strictEqual(unknown.status, 404)
  const wrongMethod = await call('/api/state', { method: 'DELETE', headers: H })
  assert.strictEqual(wrongMethod.status, 405)

  const ui = await call('/ui')
  assert.strictEqual(ui.status, 200)
  assert.ok(ui.text.includes('/api/pandora-rss-reader/static/app.js'), 'UI must load app.js from the plugin prefix')
  console.log('plugin route surface checks passed')
} finally {
  server.close()
  for (const dispose of disposers) dispose()
  fs.rmSync(dataDir, { recursive: true, force: true })
}
