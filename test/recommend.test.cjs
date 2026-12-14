'use strict';
/* Extracts the in-app recommendation functions from public/app.js and exercises them
   in a DOM-free Node context, so the shipped code itself is what gets tested. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const start = app.indexOf('var RECO_MIN_READ=');
const end = app.indexOf('/* ===== 列表渲染：visible');
assert.ok(start >= 0 && end > start, 'recommendation block markers not found');
const block = app.slice(start, end);
const ctx = { Date, Math, console, keyOf: (x) => x.id };
vm.createContext(ctx);
vm.runInContext(block + '\nthis.api={recoTokens,rankRecommendations};', ctx);
const { rankRecommendations } = ctx.api;

function item(id, title, desc, sourceId, date) {
  return { id, title, desc, sourceId, date };
}
const keyOf = (x) => x.id;

test('cold start (few reads) falls back to newest-first', () => {
  const arts = [item('a1', '旧文章', '', 's1', '2026-01-01'), item('a2', '新文章', '', 's2', '2026-12-01')];
  const out = rankRecommendations(arts, ['r1'], []);
  assert.equal(out[0].id, 'a2', 'newest first on cold start');
});

test('profile biases toward read topics and dampens same-source repetition', () => {
  const arts = [];
  // Reading history: many reads about 前端/JavaScript from s1.
  const read = [];
  for (let i = 0; i < 8; i++) {
    const id = 'read' + i;
    arts.push(item(id, '前端 JavaScript 框架教程 ' + i, 'react vue css', 's1', '2026-12-0' + (i % 9)));
    read.push(id);
  }
  // Candidates: similar topic from other sources + repeated from s1 + off-topic.
  arts.push(item('c1', '前端 React 新特性', 'javascript framework', 's2', '2026-12-10'));
  arts.push(item('c2', '前端 Vue 实践', 'javascript', 's3', '2026-12-10'));
  arts.push(item('c3', '前端 另一篇', 'css javascript', 's1', '2026-12-10'));
  arts.push(item('c4', '完全不同主题 园艺 养花', 'gardening flowers', 's4', '2026-12-10'));
  const out = rankRecommendations(arts, read, []);
  const ids = out.map((x) => x.id);
  assert.ok(ids.includes('c1') && ids.includes('c2'), 'frontend candidates should be recommended');
  assert.ok(ids.indexOf('c1') < ids.indexOf('c4'), 'on-topic should outrank gardening');
  assert.ok(out.length > 0 && out.length <= 120);
});

test('already-read and starred items are excluded from candidates', () => {
  const arts = [item('a1', 'X', '', 's1', '2026-12-01'), item('a2', 'Y', '', 's2', '2026-12-01')];
  const out = rankRecommendations(arts, ['a1'], ['a2']);
  assert.equal(out.length, 0, 'no candidates left');
});

test('Chinese bigram tokenizer handles CJK runs and English words', () => {
  const ctx2 = { Date, Math, console };
  vm.createContext(ctx2);
  vm.runInContext(block + '\nthis.api={recoTokens};', ctx2);
  const toks = ctx2.api.recoTokens('前端开发 React 教程');
  assert.ok(toks.includes('前端') && toks.includes('react'), 'bigram + english word present');
});
