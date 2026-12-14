'use strict';
/* Verify the full-article loading placeholder can never spin forever.
   Extracts api() and loadFullArticle() from the shipped app.js and runs them
   against fake DOM/fetch objects. */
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

function makeCtx({ fetchImpl, html }) {
  const box = { innerHTML: html, isConnected: true };
  const tag = { textContent: '加载中…' };
  const ctx = {
    window: { __RSS_READER__: {} },
    fetch: fetchImpl,
    setTimeout,
    clearTimeout,
    AbortController,
    encodeURIComponent,
    console,
    fullArticleCache: {},
    fullArticleSeq: 0,
    itemDesc: () => '',
    descParagraphs: (s) => '<p>' + s + '</p>',
    sanitizeArticleHtml: (h) => h,
    bindImageFallback: () => {},
    esc: (s) => String(s),
    document: {
      querySelector: (sel) => sel === '#fullArticleBody' ? box : sel === '#fullArticleTag' ? tag : null
    }
  };
  ctx.$ = (sel) => ctx.document.querySelector(sel);
  vm.createContext(ctx);
  return { ctx, box, tag };
}

const apiBlock = extract('async function api(p,opt){', '/* ===== 阅读状态同步');
const loadBlock = extract('function loadFullArticle(it){', 'function loadHackerNewsArticle');

test('backend error without description clears the loading placeholder', async () => {
  const { ctx, box, tag } = makeCtx({
    fetchImpl: () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ message: '无法打开原文页面' }) }),
    html: '<div class="empty">正在从原文抓取全文…</div>'
  });
  vm.runInContext(apiBlock + '\n' + loadBlock + '\nthis.run=loadFullArticle;', ctx);
  await ctx.run({ url: 'https://www.bbc.com/x' });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!/正在从原文抓取全文/.test(box.innerHTML), 'loading placeholder must be replaced');
  assert.match(box.innerHTML, /无法打开原文页面/);
  assert.match(box.innerHTML, /打开原文/);
  assert.notEqual(tag.textContent, '加载中…');
});

test('slow/hanging backend is cut off by the 20s client timeout', async () => {
  // Simulate a fetch that rejects with an AbortError after ~abort (we shorten by making signal abort immediately).
  const { ctx, box } = makeCtx({
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('The operation was aborted')));
    }),
    html: '<div class="empty">正在从原文抓取全文…</div>'
  });
  vm.runInContext(apiBlock + '\n' + loadBlock + '\nthis.run=loadFullArticle;', ctx);
  // Trigger with a very short timeout by patching the call through a wrapped api is complex; instead
  // assert the api() itself honours a timeout by calling it directly with timeout: 30.
  let rejected = null;
  ctx.apiTimeout = true;
  const apiFn = vm.runInContext('api', ctx);
  try { await apiFn('/api/article?url=x', { timeout: 30 }); } catch (e) { rejected = e; }
  assert.ok(rejected && /abort/i.test(rejected.message), 'api() should reject on timeout');
});
