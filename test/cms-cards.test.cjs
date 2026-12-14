'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractJsonLdCards, normalizeItem, collectItemLists } = require('../lib/cms-cards.cjs');

const BASE = 'https://news.example.com/tech/';

test('extracts ItemList entries into normalized cards', () => {
  const html = `<html><head><script type="application/ld+json">
  {"@context":"https://schema.org","@type":"ItemList","itemListElement":[
    {"@type":"ListItem","position":1,"item":{"@type":"Article","name":"第一篇文章","url":"/a/1","description":"摘要一二三","datePublished":"2026-12-14","image":"/img/a.jpg"}},
    {"@type":"ListItem","position":2,"item":{"@type":"Article","headline":"第二篇","url":"https://other.example.com/b","author":{"name":"作者X"}}}
  ]}
  </script></head><body>页面</body></html>`;
  const r = extractJsonLdCards(html, BASE);
  assert.equal(r.lists, 1);
  assert.equal(r.cards.length, 2);
  assert.equal(r.cards[0].title, '第一篇文章');
  assert.equal(r.cards[0].url, 'https://news.example.com/a/1');
  assert.equal(r.cards[0].image, 'https://news.example.com/img/a.jpg');
  assert.equal(r.cards[0].datePublished, '2026-12-14');
  assert.equal(r.cards[1].title, '第二篇');
  assert.equal(r.cards[1].author, '作者X');
});

test('handles @graph wrapping and string items', () => {
  const html = `<script type="application/ld+json">{"@graph":[
    {"@type":"WebPage","name":"x"},
    {"@type":"ItemList","itemListElement":["/one",{"name":"两条","url":"/two"}]}
  ]}</script>`;
  const r = extractJsonLdCards(html, BASE);
  assert.equal(r.cards.length, 2);
  assert.equal(r.cards[0].title, '/one');
  assert.equal(r.cards[0].url, 'https://news.example.com/one');
  assert.equal(r.cards[1].title, '两条');
});

test('dedupes by url and ignores malformed json', () => {
  const html = `<script type="application/ld+json">{bad json}</script>
  <script type="application/ld+json">{"@type":"ItemList","itemListElement":[
    {"item":{"name":"A","url":"/x"}},{"item":{"name":"B","url":"/x"}}
  ]}</script>`;
  const r = extractJsonLdCards(html, BASE);
  assert.equal(r.cards.length, 1);
});

test('no JSON-LD returns empty', () => {
  assert.deepEqual(extractJsonLdCards('<html><body>plain</body></html>', BASE).cards, []);
  assert.deepEqual(extractJsonLdCards('', BASE).cards, []);
});

test('normalizeItem handles string/object and rejects url-less', () => {
  assert.equal(normalizeItem('https://x.test/a', BASE).url, 'https://x.test/a');
  assert.equal(normalizeItem({ name: 'x' }, BASE), null);
  const lists = [];
  collectItemLists({ '@type': 'ItemList' }, lists);
  assert.equal(lists.length, 1);
});
