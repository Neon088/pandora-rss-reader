'use strict';
/* Regression for the recommended-view bug: clicking an article marked it read, which removed it from
   the list and shifted S.idx onto a different article ("click A, see B"), and the list reshuffled on
   every render. The fix keeps all articles in the list and caches the ranking per view session. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
function extract(startMarker, endMarker) {
  const a = app.indexOf(startMarker);
  const b = app.indexOf(endMarker, a);
  assert.ok(a >= 0 && b > a, 'markers missing: ' + startMarker);
  return app.slice(a, b);
}

function makeCtx(items, readKeys) {
  const ctx = {
    Date, Math, console, Set,
    keyOf: (x) => x.itemKey || ('v2:' + JSON.stringify([x.sourceId, x.id])),
    S: { feed: 'recommended', items: items.slice(), read: new Set(readKeys || []), starred: new Set(), query: '', expanded: false, sort: 'hot' }
  };
  vm.createContext(ctx);
  const recoBlock = extract('var RECO_MIN_READ=', '/* ===== 列表渲染：visible/renderNav/renderList/rowHTML ===== */');
  const visibleBlock = extract('function visible(){', '\nfunction expandedFrom(');
  vm.runInContext(recoBlock + '\n' + visibleBlock + '\nthis.visible=visible;this.rankRecommendations=rankRecommendations;', ctx);
  return ctx;
}

function art(id, title, sourceId, date) {
  return { id, itemKey: 'k-' + id, title, desc: title, sourceId, date };
}

test('marking an item read does NOT remove it from the recommended list', () => {
  const items = [art('a1', '前端文章一', 's1', '2026-12-10'), art('a2', '前端文章二', 's2', '2026-12-11'), art('a3', '园艺文章', 's3', '2026-12-12')];
  const ctx = makeCtx(items, ['k-a1']);
  const before = ctx.visible().map((x) => x.id);
  assert.equal(before.length, 3, 'all three articles stay listed even though one is read');
});

test('the index of each article is stable across re-renders after marking read', () => {
  const items = [art('a1', 'A', 's1', '2026-12-10'), art('a2', 'B', 's2', '2026-12-11'), art('a3', 'C', 's3', '2026-12-12')];
  const ctx = makeCtx(items, []);
  const first = ctx.visible();
  const idxA2 = first.findIndex((x) => x.id === 'a2');
  // Simulate the click: mark a2 read, then re-render.
  ctx.S.read.add('k-a2');
  const second = ctx.visible();
  const idxA2After = second.findIndex((x) => x.id === 'a2');
  assert.equal(idxA2After, idxA2, 'the clicked article must stay at the same index so the reader shows it');
  assert.equal(second.length, first.length, 'list length must not change when marking read');
});

test('ranking is cached within a view session (no reshuffle between renders)', () => {
  const items = Array.from({ length: 12 }, (_, i) => art('i' + i, '文章 ' + i, 's' + (i % 3), '2026-12-' + String(10 + (i % 5)).padStart(2, '0')));
  const ctx = makeCtx(items, []);
  const first = ctx.visible().map((x) => x.id).join(',');
  ctx.S.read.add('k-i0');
  ctx.S.read.add('k-i3');
  const second = ctx.visible().map((x) => x.id).join(',');
  assert.equal(first, second, 'cached ranking keeps order stable while reading');
});

test('cache is invalidated when the items array is replaced (view switch / reload)', () => {
  const items = [art('a1', 'A', 's1', '2026-12-10'), art('a2', 'B', 's2', '2026-12-11')];
  const ctx = makeCtx(items, []);
  ctx.visible();
  assert.ok(ctx.S.recoCache, 'cache populated');
  ctx.S.items = [art('b1', 'New', 's9', '2026-12-13')];
  const out = ctx.visible();
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'b1');
});
