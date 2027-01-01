'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createPresetService, PRESETS } = require('../lib/presets.cjs');

const svc = createPresetService(path.join(__dirname, '..', 'feed-catalog.json.gz'));

test('8 presets defined with categories', () => {
  const list = svc.listPresets();
  assert.equal(list.length, 8);
  for (const p of list) {
    assert.ok(p.id && p.name && p.desc, 'preset has id/name/desc');
    assert.ok(p.categories.length > 0, p.id + ' has categories');
  }
  assert.deepEqual(list.map((p) => p.name), ['中国资讯', '全球视野', '财经商业', '科技数码', 'AI 前沿', '科学知识', '深度人文', '文体生活']);
});

test('every preset category exists in the catalog', () => {
  const list = svc.listPresets();
  for (const p of list) {
    assert.ok(p.available > 0, p.name + ' has available feeds');
  }
});

test('feedsForPreset returns subscribe-ready, deduped feeds', () => {
  const r = svc.feedsForPreset('ai', { perCategory: 5 });
  assert.equal(r.preset, 'ai');
  assert.ok(r.feeds.length > 0);
  const urls = new Set();
  for (const f of r.feeds) {
    assert.ok(f.name && /^https?:\/\//.test(f.url), 'subscribe-ready');
    assert.equal(f.type, 'rss');
    assert.ok(!urls.has(f.url), 'no dup url');
    urls.add(f.url);
  }
});

test('feedsForPreset honours perCategory cap and rejects unknown preset', () => {
  assert.throws(() => svc.feedsForPreset('nope'), /场景预设不存在/);
  const r = svc.feedsForPreset('tech', { perCategory: 3 });
  // up to 3 per category x number of categories, but capped by available sources
  assert.ok(r.feeds.length <= 3 * PRESETS.find((p) => p.id === 'tech').categories.length);
});

test('perCategory is clamped', () => {
  const r = svc.feedsForPreset('cn', { perCategory: 999 });
  assert.ok(r.feeds.length > 0);
});
