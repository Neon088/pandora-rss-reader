'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { handleFeverRequest, stableId, verifyAuth, parseFormBody } = require('../lib/fever.cjs');

/* Mock reader with minimal interface needed by fever handlers. */
function mockReader(sources = [], itemsBySource = {}, readingState = { read: [], starred: [] }) {
  return {
    listSources: () => sources.map(s => ({ ...s })),
    loadFeed: async (id) => ({ items: itemsBySource[id] || [] }),
    getReadingState: () => ({ ...readingState }),
    markItemState: (kind, key, enabled) => { /* no-op for test */ },
    markItemsState: (kind, keys, enabled) => { /* no-op */ }
  };
}

const SAMPLE_SOURCES = [
  { id: 'src-1', name: 'Test Feed', url: 'https://example.com/feed.xml', category: 'Tech' },
  { id: 'src-2', name: 'Another Feed', url: 'https://other.com/rss', category: 'News' }
];
const SAMPLE_ITEMS = {
  'src-1': [
    { itemKey: 'v2:["src-1","item-a"]', id: 'item-a', title: 'Article A', link: 'https://example.com/a', pubDate: '2026-12-15T00:00:00Z' },
    { itemKey: 'v2:["src-1","item-b"]', id: 'item-b', title: 'Article B', link: 'https://example.com/b' }
  ],
  'src-2': [
    { itemKey: 'v2:["src-2","item-c"]', id: 'item-c', title: 'Article C', link: 'https://other.com/c' }
  ]
};

test('stableId produces consistent positive integers', () => {
  const id1 = stableId('src-1');
  const id2 = stableId('src-1');
  const id3 = stableId('src-2');
  assert.equal(id1, id2, 'same input -> same output');
  assert.notEqual(id1, id3, 'different inputs -> different outputs');
  assert.ok(id1 > 0 && Number.isInteger(id1), 'must be positive integer');
});

test('verifyAuth accepts correct MD5(email:password)', () => {
  const config = { feverPassword: 'secret123' };
  const expected = crypto.createHash('md5').update('local:secret123').digest('hex');
  assert.equal(verifyAuth({ api_key: expected }, config), true);
  assert.equal(verifyAuth({ api_key: 'wrong' }, config), false);
  assert.equal(verifyAuth({}, config), false);
});

test('verifyAuth rejects when no password configured', () => {
  assert.equal(verifyAuth({ api_key: 'anything' }, {}), false);
});

test('parseFormBody handles URL-encoded strings', () => {
  const result = parseFormBody('api=1&feeds=1&limit=50');
  assert.equal(result.api, '1');
  assert.equal(result.feeds, '1');
  assert.equal(result.limit, '50');
});

test('?feeds returns feed list with auth=1', async () => {
  const reader = mockReader(SAMPLE_SOURCES);
  const config = { feverPassword: 'test' };
  const apiKey = crypto.createHash('md5').update('local:test').digest('hex');
  
  const result = await handleFeverRequest(reader, config, `api_key=${apiKey}&feeds=1`);
  assert.equal(result.auth, 1);
  assert.equal(result.api_version, 3);
  assert.ok(Array.isArray(result.feeds));
  assert.equal(result.feeds.length, 2);
  assert.equal(result.feeds[0].title, 'Test Feed');
});

test('?groups returns synthesized groups from categories', async () => {
  const reader = mockReader(SAMPLE_SOURCES);
  const config = { feverPassword: 'test' };
  const apiKey = crypto.createHash('md5').update('local:test').digest('hex');
  
  const result = await handleFeverRequest(reader, config, `api_key=${apiKey}&groups=1`);
  assert.equal(result.auth, 1);
  assert.ok(Array.isArray(result.groups));
  assert.ok(result.groups.some(g => g.title === 'Tech'));
  assert.ok(result.groups.some(g => g.title === 'News'));
});

test('?items returns article items', async () => {
  const reader = mockReader(SAMPLE_SOURCES, SAMPLE_ITEMS);
  const config = { feverPassword: 'test' };
  const apiKey = crypto.createHash('md5').update('local:test').digest('hex');
  
  const result = await handleFeverRequest(reader, config, `api_key=${apiKey}&items=1&limit=10`);
  assert.equal(result.auth, 1);
  assert.ok(Array.isArray(result.items));
  assert.equal(result.items.length, 3);
  assert.ok(result.items.every(it => it.id > 0 && it.feed_id > 0));
});

test('auth failure returns auth=0', async () => {
  const reader = mockReader(SAMPLE_SOURCES);
  const config = { feverPassword: 'test' };
  
  const result = await handleFeverRequest(reader, config, 'api_key=wrong&feeds=1');
  assert.equal(result.auth, 0);
});

test('no password configured disables auth entirely', async () => {
  const reader = mockReader(SAMPLE_SOURCES);
  const result = await handleFeverRequest(reader, {}, 'feeds=1');
  assert.equal(result.auth, 0);
});
