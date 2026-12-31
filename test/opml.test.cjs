'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOpml, buildOpml } = require('../lib/opml.cjs');

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>x</title></head><body>
  <outline text="技术" title="技术">
    <outline type="rss" text="阮一峰" xmlUrl="https://www.ruanyifeng.com/blog/atom.xml" htmlUrl="https://www.ruanyifeng.com/"/>
    <outline type="rss" text="Solidot" xmlUrl="https://www.solidot.org/index.rss"/>
  </outline>
  <outline text="科技" title="科技">
    <outline text="爱范儿" xmlUrl="https://www.ifanr.com/feed"/>
  </outline>
  <outline type="rss" text="顶层的源" xmlUrl="https://example.com/feed.xml"/>
</body></opml>`;

test('parseOpml flattens nested categories and keeps names/urls', () => {
  const feeds = parseOpml(SAMPLE);
  assert.equal(feeds.length, 4);
  const ruan = feeds.find((f) => /ruanyifeng/.test(f.url));
  assert.equal(ruan.name, '阮一峰');
  assert.equal(ruan.category, '技术');
  assert.equal(ruan.htmlUrl, 'https://www.ruanyifeng.com/');
  const top = feeds.find((f) => /example.com/.test(f.url));
  assert.equal(top.category, '');
});

test('parseOpml dedupes by url', () => {
  const dup = SAMPLE.replace('</body>', '<outline type="rss" text="重复" xmlUrl="https://www.ifanr.com/feed"/></body>');
  assert.equal(parseOpml(dup).length, 4);
});

test('parseOpml rejects non-OPML text', () => {
  assert.throws(() => parseOpml('<html><body>hello</body></html>'), /不是有效的 OPML/);
  assert.throws(() => parseOpml(''), /不是有效的 OPML/);
});

test('buildOpml groups rss sources by category and escapes text', () => {
  const xml = buildOpml([
    { name: 'A & B', type: 'rss', url: 'https://a.test/feed', category: '技术' },
    { name: 'C', type: 'rss', url: 'https://c.test/feed', category: '技术' },
    { name: 'D', type: 'rss', url: 'https://d.test/feed' },
    { name: 'RSSHub', type: 'rsshub', path: '/trending' }
  ]);
  assert.match(xml, /<opml version="2\.0">/);
  assert.match(xml, /A &amp; B/);
  assert.match(xml, /text="技术"/);
  assert.match(xml, /<outline type="rss" text="D"/);
  assert.ok(!/text="未分类"/.test(xml), 'uncategorized sources stay at the top level');
  assert.ok(!/RSSHub/.test(xml), 'non-rss pseudo-source skipped');
  assert.equal(parseOpml(xml).length, 3, 'round-trip');
});

test('round-trip preserves names and URLs', () => {
  const feeds = parseOpml(SAMPLE);
  const xml = buildOpml(feeds.map((f) => ({ name: f.name, url: f.url, type: 'rss', category: f.category })));
  const back = parseOpml(xml);
  assert.deepEqual(back.map((f) => [f.name, f.url]).sort(), feeds.map((f) => [f.name, f.url]).sort());
});
