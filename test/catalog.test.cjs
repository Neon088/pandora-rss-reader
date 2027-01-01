'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createCatalog } = require('../lib/catalog.cjs');

const catalog = createCatalog(path.join(__dirname, '..', 'feed-catalog.json.gz'));

test('catalog loads a large, well-formed feed directory', () => {
  const stats = catalog.stats();
  assert.equal(stats.loadError, null);
  assert.ok(stats.count > 30000, 'should carry tens of thousands of feeds, got ' + stats.count);
  assert.ok(stats.categories > 30, 'should have many categories');
});

test('Chinese keyword search finds relevant feeds with titles/categories', () => {
  const r = catalog.search('阮一峰', { limit: 10 });
  assert.ok(r.total >= 1, 'expected hits for 阮一峰');
  assert.ok(r.items.some((x) => /阮一峰/.test(x.name)), 'a result should be titled 阮一峰');
  assert.ok(r.items.every((x) => /^https?:\/\//.test(x.url)), 'all results have http(s) urls');
});

test('category filter restricts results to that category', () => {
  const r = catalog.search('', { category: '编程', limit: 5 });
  assert.ok(r.total > 0);
  assert.ok(r.items.every((x) => x.category === '编程'));
});

test('language filter returns only that language', () => {
  const r = catalog.search('', { language: 'zh', limit: 5 });
  assert.ok(r.total > 0);
  assert.ok(r.items.every((x) => x.language === 'zh'));
});

test('bounded single-typo tolerance still matches', () => {
  const r = catalog.search('bilibili', { limit: 5 });
  assert.ok(r.total > 0);
  assert.ok(r.items.some((x) => /bili/i.test(x.name)), 'typo query should surface a bilibili-named feed');
});

test('limit and offset paginate without overlap', () => {
  const a = catalog.search('前端', { limit: 3, offset: 0 });
  const b = catalog.search('前端', { limit: 3, offset: 3 });
  assert.equal(a.limit, 3);
  assert.equal(a.items.length, 3);
  const urlsA = new Set(a.items.map((x) => x.url));
  for (const item of b.items) assert.ok(!urlsA.has(item.url), 'page 2 must not repeat page 1');
});

test('catalog feeds are subscribe-ready rss sources', () => {
  const r = catalog.search('github', { limit: 5 });
  for (const item of r.items) {
    assert.equal(item.type, 'rss');
    assert.ok(item.name && item.url && item.category !== undefined);
  }
});

test('missing catalog file fails gracefully', () => {
  const bad = createCatalog(path.join(__dirname, 'no-such-catalog.json'));
  const r = bad.search('anything');
  assert.equal(r.total, 0);
  assert.match(r.error, /加载失败/);
});
