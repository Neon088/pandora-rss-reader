'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolvePaths } = require('../lib/data-files.cjs');
const { createFeedCache } = require('../lib/cache.cjs');
const { createSourceManager } = require('../lib/sources.cjs');
const { createStarredStore } = require('../lib/starred-store.cjs');
const { createConfigStore } = require('../lib/config.cjs');
const { createLibrary } = require('../lib/library.cjs');
const { isExtensionRequest, extensionAllowed } = require('../lib/origin-policy.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hist-'));

test('items that rolled off the feed are kept, also after a config change', async () => {
  const dir = tmp();
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  fs.writeFileSync(paths.SOURCES_FILE, JSON.stringify([{ id: 's1', name: 'a', type: 'rss', url: 'https://example.com/f' }]));
  const rss = (id) => '<rss><channel><item><title>' + id + '</title><guid>' + id + '</guid><link>https://example.com/' + id + '</link></item></channel></rss>';
  let xml = rss('1');
  const feedCache = createFeedCache(paths.CACHE_DIR);
  const manager = createSourceManager({
    paths, config: {}, feedCache, fetchers: {},
    requestPublic: async () => xml, readingState: { getItemStateKey: (s, i) => s + ':' + i.title, pruneReadingStateForSource() {} }
  });
  await manager.loadReaderFeed('s1', true);
  xml = rss('2');
  feedCache.clearAllCache();
  const result = await manager.loadReaderFeed('s1');
  assert.deepEqual(result.items.map((i) => i.title), ['2', '1']);
});

test('starred snapshots survive the item disappearing and go away when unstarred', () => {
  const file = path.join(tmp(), 'starred.json');
  let live = { title: '老文章', url: 'https://x.test/1' };
  const store = createStarredStore(file, { findItem: () => live });
  store.sync(['k1']);
  live = null;
  store.sync(['k1']);
  assert.equal(createStarredStore(file, { findItem: () => null }).list()[0].title, '老文章');
  store.sync([]);
  assert.deepEqual(store.list(), []);
});

test('changing an API host without a new key clears the old key', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ summaryApiBase: 'https://a.example/v1', summaryApiKey: 'secret' }));
  const store = createConfigStore({ CONFIG_FILE: file, DEFAULT_CONFIG_FILE: path.join(dir, 'none.json') });
  store.updateReaderConfig({ summaryApiBase: 'https://a.example/v2' });
  assert.equal(store.config.summaryApiKey, 'secret');
  assert.deepEqual(store.updateReaderConfig({ summaryApiBase: 'https://b.example/v1' }).keysCleared, ['AI 模型']);
  assert.equal(store.config.summaryApiKey, '');
});

test('extensions only reach the subscribe routes', () => {
  const req = (method, url, headers = { origin: 'chrome-extension://abc' }) => ({ method, url, headers });
  assert.equal(extensionAllowed(req('POST', '/api/sources')), true);
  assert.equal(extensionAllowed(req('POST', '/api/config')), false);
  assert.equal(extensionAllowed(req('DELETE', '/api/library/1')), false);
  assert.equal(isExtensionRequest(req('GET', '/api/config', { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'cors' })), true);
  assert.equal(isExtensionRequest(req('GET', '/', { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' })), false);
});

test('an old index with inline text is migrated without losing anything', () => {
  const dir = tmp();
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  fs.mkdirSync(paths.LIBRARY_DIR, { recursive: true });
  const blocks = [{ id: 'b1', type: 'p', text: '正文' }];
  fs.writeFileSync(paths.LIBRARY_INDEX_FILE, JSON.stringify({ docs: [{ id: 'd1', title: 't', blocks }] }));
  createLibrary({ paths });
  assert.equal(JSON.parse(fs.readFileSync(paths.LIBRARY_INDEX_FILE)).docs[0].blocks, undefined);
  assert.ok(fs.existsSync(paths.LIBRARY_INDEX_FILE + '.pre-split'));
  assert.deepEqual(createLibrary({ paths }).getDoc('d1').blocks, blocks);
});

test('history records each item once, filters by date and cleans old entries but keeps annotations', () => {
  const { createArticleStore } = require('../lib/article-store.cjs');
  const dir = tmp();
  const store = createArticleStore(dir);
  const source = { id: 's1', name: 'a' };
  const day = 86400000;
  store.record(source, [{ itemKey: 'old', title: '旧', seenAt: 10 * day }, { itemKey: 'new', title: '新', seenAt: 100 * day }]);
  store.record(source, [{ itemKey: 'old', title: '旧', seenAt: 100 * day }]);
  assert.equal(store.query().total, 2);
  assert.deepEqual(store.query({ from: 50 * day }).items.map((i) => i.itemKey), ['new']);
  store.changeNotes('old', { title: '旧' }, 'notes', { body: '笔记' });
  assert.equal(store.clean(50 * day), 1);
  assert.equal(createArticleStore(dir).query().total, 1);
  assert.equal(createArticleStore(dir).getNotes('old').notes[0].body, '笔记');
});
