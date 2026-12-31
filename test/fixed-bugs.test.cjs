'use strict';
/* Regression tests for the bugs documented in pandora-rss-reader 优化建议.md. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { resolvePaths } = require('../lib/data-files.cjs');
const { createSourceManager } = require('../lib/sources.cjs');
const { createFeedCache } = require('../lib/cache.cjs');
const { createConfigStore } = require('../lib/config.cjs');
const { createReadingState } = require('../lib/reading-state.cjs');
const { createArticleStore } = require('../lib/article-store.cjs');
const { createLibrary } = require('../lib/library.cjs');
const { createLibrarySearch } = require('../lib/library-search.cjs');
const { createCatalog } = require('../lib/catalog.cjs');
const { createPresetService } = require('../lib/presets.cjs');
const { createApiHandler } = require('../lib/routes.cjs');
const { parseFeed, parseFeedRegex } = require('../lib/feed-parse.cjs');
const { extractArticleHtml } = require('../lib/article.cjs');
const { decompress, decodeBody } = require('../lib/net/decode.cjs');
const { createHttpClient, isDomesticHostname } = require('../lib/net/request.cjs');
const { parseOpml } = require('../lib/opml.cjs');
const { collectBackup } = require('../lib/backup.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rss-fix-'));

function makeSources(dir, requestPublic = async () => '') {
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  const configStore = createConfigStore({ CONFIG_FILE: paths.CONFIG_FILE, DEFAULT_CONFIG_FILE: paths.DEFAULT_CONFIG_FILE });
  const feedCache = createFeedCache(paths.CACHE_DIR);
  const readingState = createReadingState(paths.READING_STATE_FILE);
  const manager = createSourceManager({
    paths, config: configStore.config, feedCache, fetchers: {}, requestPublic, readingState,
    onItems: () => {}
  });
  return { paths, manager, readingState };
}

test('RSSHub sources dedupe by path, plain RSS by url', async () => {
  const dir = tmp();
  const { manager } = makeSources(dir);
  const a = await manager.addReaderSource({ name: 'A', type: 'rsshub', path: '/zhihu/hot' });
  const b = await manager.addReaderSource({ name: 'B', type: 'rsshub', path: '/weibo/hot' });
  assert.ok(a.id && b.id);
  assert.equal(manager.listSources().length, 2);
  await assert.rejects(() => manager.addReaderSource({ name: 'A dup', type: 'rsshub', path: '/zhihu/hot/' }), /已存在/);
  const r = await manager.addReaderSource({ name: 'RSS', type: 'rss', url: 'https://example.com/feed.xml' });
  assert.ok(r.id);
  await assert.rejects(() => manager.addReaderSource({ name: 'RSS dup', type: 'rss', url: 'https://example.com/feed.xml/' }), /已存在/);
});

test('two managers sharing a data dir keep each other’s sources', async () => {
  const dir = tmp();
  const first = makeSources(dir);
  const second = makeSources(dir);
  await first.manager.addReaderSource({ name: 'One', type: 'rsshub', path: '/one' });
  await second.manager.addReaderSource({ name: 'Two', type: 'rsshub', path: '/two' });
  assert.equal(first.manager.listSources().length, 2);
  assert.equal(second.manager.listSources().length, 2);
});

test('untitled feed items, Atom xhtml bodies and relative links are handled, ids stay raw', async () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://blog.example/">
    <entry><title></title><link href="/post/1"/><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hello <a href="/more">world</a></p></div></content></entry>
    <entry><link href="https://blog.example/post/2"/><summary>Second summary text</summary></entry>
  </feed>`;
  const items = await parseFeed(atom, 'https://blog.example/feed.xml');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Hello world');
  assert.equal(items[0].url, 'https://blog.example/post/1');
  assert.equal(items[0].id, '/post/1', 'id must remain the raw link so read history stays valid');
  assert.match(items[0].descHtml, /href="https:\/\/blog\.example\/more"/);
  assert.equal(items[1].title, 'Second summary text');
  const regex = parseFeedRegex('<rss><channel><item><link>https://a.test/1</link><description>Regex body</description></item></channel></rss>');
  assert.equal(regex[0].title, 'Regex body');
});

test('image src/alt and href decode HTML entities without breaking % or query strings', () => {
  const html = '<img src="https://img.test/a%20b.png?x=1&amp;y=2" alt="A &amp; B"><a href="https://x.test/p?a=1&amp;b=2">link</a>';
  const out = extractArticleHtml('<html><body><article>' + html + '</article></body></html>', 'https://x.test/');
  assert.match(out, /a%20b\.png\?x=1&amp;y=2/);
  assert.match(out, /href="https:\/\/x\.test\/p\?a=1&amp;b=2"/);
  assert.ok(!/decodeURIComponent/.test(out));
});

test('gzip upstream response is fetched and decoded exactly once', async () => {
  const xml = '<rss><channel><item><title>压缩源</title><link>https://x.test/1</link></item></channel></rss>';
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Content-Encoding': 'gzip', ETag: '"abc"' });
    res.end(zlib.gzipSync(Buffer.from(xml)));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const client = createHttpClient({ upstreamProxy: '', rsshubBase: '' });
    const result = await client.request('http://127.0.0.1:' + server.address().port + '/feed', { raw: true });
    assert.equal(result.status, 200);
    assert.equal(result.text, xml);
    assert.equal(result.headers.etag, '"abc"');
  } finally { server.close(); }
});

test('decompression bomb and slow-drip responses are bounded', async () => {
  const bomb = zlib.gzipSync(Buffer.alloc(8 * 1024 * 1024, 0));
  assert.throws(() => decompress(bomb, 'gzip', { maxOutputLength: 1024 * 1024 }), /超过/);
  assert.throws(() => decodeBody(bomb, { 'content-encoding': 'gzip' }, { limit: 1024 * 1024 }), /超过/);

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    const timer = setInterval(() => res.write('x'), 200);
    req.on('close', () => clearInterval(timer));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const client = createHttpClient({ upstreamProxy: '', rsshubBase: '' });
    const started = Date.now();
    await assert.rejects(() => client.request('http://127.0.0.1:' + server.address().port + '/', { timeout: 400 }), /总时限/);
    assert.ok(Date.now() - started < 5000, 'overall timeout should cut off a slow-drip response');
  } finally { server.close(); }
});

test('false-positive domestic domains stay foreign', () => {
  for (const h of ['mountsinai.org', 'messina.it', 'usinage.fr']) {
    assert.equal(isDomesticHostname(h), false, h + ' must not match the "sina" hint');
  }
  assert.equal(isDomesticHostname('www.sina.com.cn'), true);
});

test('OPML folder import and export use folder names, never a 未分类 folder', async () => {
  const dir = tmp();
  const { manager } = makeSources(dir);
  const dns = require('dns');
  const realLookup = dns.promises.lookup.bind(dns.promises);
  dns.promises.lookup = async (host, opts) => (host === 'a.test' || host === 'b.test')
    ? (opts && opts.all ? [{ address: '93.184.216.34', family: 4 }] : { address: '93.184.216.34', family: 4 })
    : realLookup(host, opts);
  let result;
  try {
    result = await manager.importOpmlFeeds(parseOpml('<opml version="2.0"><body><outline text="技术"><outline type="rss" text="A" xmlUrl="https://a.test/feed"/></outline><outline type="rss" text="B" xmlUrl="https://b.test/feed"/></outline></body></opml>'));
  } finally { dns.promises.lookup = realLookup; }
  assert.equal(result.added, 2);
  assert.deepEqual(manager.listFolders().map((f) => f.name), ['技术']);
  const xml = manager.exportOpml();
  assert.match(xml, /<outline text="技术"/);
  assert.ok(!/未分类/.test(xml));
  assert.equal(parseOpml(xml).length, 2);
});

test('per-entry translation cache keeps uppercase/digits in cache keys', () => {
  const dir = tmp();
  const file = path.join(dir, 'reading-state.json');
  const state = createReadingState(file);
  const key = state.getItemStateKey('s1', { id: 'ABC123' });
  state.markItemState('read', key, true);
  state.flushReadingState();
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).read.includes(key));
});

test('history appends JSONL lines and migrates old monthly JSON to .bak', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'history'), { recursive: true });
  const month = new Date().toISOString().slice(0, 7);
  fs.writeFileSync(path.join(dir, 'history', month + '.json'), JSON.stringify({ k1: { itemKey: 'k1', title: 'old', seenAt: 1000 } }));
  const store = createArticleStore(dir);
  assert.equal(store.query().total, 1);
  assert.ok(fs.existsSync(path.join(dir, 'history', month + '.json.bak')), 'legacy JSON renamed to .bak');
  store.record({ id: 's1', name: 'S' }, [{ itemKey: 'k2', title: 'new', seenAt: Date.now() }]);
  const lines = fs.readFileSync(path.join(dir, 'history', month + '.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2, 'legacy entry migrated and new entry appended, one line each');
  assert.equal(store.query().total, 2);
});

test('reading-state endpoints return only ok and persist on flush', async () => {
  const dir = tmp();
  const { manager, readingState } = makeSources(dir);
  const handle = createApiHandler({ ...manager, getReadingState: () => readingState.getReadingState(), markItemState: (...a) => readingState.markItemState(...a), markItemsState: (...a) => readingState.markItemsState(...a), importReadingState: (...a) => readingState.importReadingState(...a) });
  const server = http.createServer((req, res) => handle(req, res, 'api/reading-state/item', new URL(req.url, 'http://localhost')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'read', key: 'v2:["s1","k1"]', enabled: true })
    });
    assert.deepEqual(await res.json(), { ok: true });
    readingState.flushReadingState();
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'reading-state.json'), 'utf8')).read.includes('v2:["s1","k1"]'));
  } finally { server.close(); }
});

test('library listDocs exposes contentRevision and search index updates on revision change', async () => {
  const dir = tmp();
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  const library = createLibrary({ paths });
  const doc = await library.importDocument({ kind: 'web', title: 'Paper', blocks: [{ text: 'alpha beta' }] });
  const id = doc.doc.id;
  const search = createLibrarySearch({ library });
  assert.equal(search.rank('alpha')[0].docId, id);
  assert.ok(library.listDocs()[0].contentRevision >= 1);
  library.mergeOcrBlocks(id, [{ text: 'gamma delta', page: 1 }], [1], 1);
  assert.equal(search.rank('gamma')[0].docId, id, 'index rebuilt when contentRevision changes');
});

test('two library instances share documents without losing bodies', async () => {
  const dir = tmp();
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  const a = createLibrary({ paths });
  const b = createLibrary({ paths });
  const added = await a.importDocument({ kind: 'web', title: 'First', blocks: [{ text: 'body one' }] });
  const id = added.doc.id;
  const second = await b.importDocument({ kind: 'web', title: 'Second', blocks: [{ text: 'body two' }] });
  assert.equal(a.listDocs().length, 2);
  assert.equal(b.listDocs().length, 2);
  assert.equal(a.getDoc(id).blocks[0].text, 'body one');
  assert.equal(b.getDoc(second.doc.id).blocks[0].text, 'body two');
});

test('catalog is lazy and shared with presets', () => {
  const dir = tmp();
  const file = path.join(dir, 'catalog.json');
  fs.writeFileSync(file, JSON.stringify({ feeds: [{ id: 'f1', title: '测试源', url: 'https://x.test/feed', category: '新闻', language: 'zh' }] }));
  const catalog = createCatalog(file);
  const presets = createPresetService(catalog);
  assert.equal(catalog.count, 1);
  assert.equal(presets.feedsForPreset('cn').feeds.length, 1);
});

test('backup skips electron-profile, lock files and .bak copies', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'electron-profile', 'Default'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'electron-profile', 'Default', 'Cookies'), 'secret');
  fs.writeFileSync(path.join(dir, 'sources.json.lock'), 'lock');
  fs.writeFileSync(path.join(dir, 'config.json.bak'), 'old-secret');
  fs.writeFileSync(path.join(dir, 'sources.json'), '[]');
  const names = collectBackup(dir).files.map((e) => e.path);
  assert.ok(names.includes('sources.json'));
  assert.ok(!names.some((n) => n.startsWith('electron-profile/') || n.endsWith('.lock') || n.endsWith('.bak')));
});

test('frontend sources include the long-list CSS, IndexedDB cache and sw whitelist', () => {
  const root = path.join(__dirname, '..');
  const css = fs.readFileSync(path.join(root, 'frontend.css'), 'utf8');
  assert.match(css, /content-visibility:\s*auto/);
  const src = fs.readFileSync(path.join(root, 'src', '04-sources.js'), 'utf8');
  assert.match(src, /indexedDB\.open/);
  assert.match(src, /setHealth\(errors\.length\?false:true,/);
  const sw = fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8');
  assert.match(sw, /CACHEABLE_API/);
  assert.match(sw, /MAX_API_ENTRIES/);
  assert.match(sw, /pandora-rss-v5/);
});
