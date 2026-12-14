'use strict';
/* Regression: translation must use the fetched full article, not the feed's one-line description.
   Most RSS feeds carry only a short summary in `desc`, so translating that produced a single sentence
   while the reader displayed the full body. */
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

function makeCtx({ item, cachedArticle, fetchImpl }) {
  const ctx = {
    Date, Math, console, Set, DOMParser: class { parseFromString() { return { body: { textContent: '' } }; } },
    isHackerNewsItem: () => false,
    hnArticleCache: {},
    fullArticleCache: cachedArticle ? { [item.url]: cachedArticle } : {},
    currentReadmeText: '',
    api: fetchImpl || (async () => ({ text: '', html: '' })),
    esc: (s) => String(s),
    itemDesc: () => ''
  };
  vm.createContext(ctx);
  const block = extract('async function getCurrentTranslationSource(current){', '\nfunction showTranslationResult(');
  vm.runInContext(block + '\nthis.getCurrentTranslationSource=getCurrentTranslationSource;', ctx);
  return ctx;
}

const LONG_BODY = 'A'.repeat(500) + ' paragraph two with real content about the earthquake rescue efforts.';

test('translation source prefers the cached full article over the feed description', async () => {
  const item = { url: 'https://www.bbc.com/x', title: 'Earthquake', desc: '据信，甘肃地震导致建筑物倒塌。' };
  const ctx = makeCtx({ item, cachedArticle: { url: item.url, html: '<p>' + LONG_BODY + '</p>', text: LONG_BODY } });
  const source = await ctx.getCurrentTranslationSource(item);
  assert.ok(source.length > 100, 'should use the long full text, got length ' + source.length);
  assert.ok(!source.includes('据信，甘肃地震'), 'must not fall back to the short description');
});

test('translation source fetches the full article when not cached', async () => {
  const item = { url: 'https://www.bbc.com/y', title: 'Story', desc: 'short summary only' };
  let fetchedUrl = '';
  const ctx = makeCtx({
    item,
    cachedArticle: null,
    fetchImpl: async (url) => { fetchedUrl = url; return { url: item.url, html: '<p>' + LONG_BODY + '</p>', text: LONG_BODY }; }
  });
  const source = await ctx.getCurrentTranslationSource(item);
  assert.match(fetchedUrl, /api\/article\?url=/, 'should call the article endpoint');
  assert.ok(source.length > 100, 'fetched full text should be used');
});

test('falls back to description when no full article is available', async () => {
  const item = { url: 'not-a-url', title: 'Title', desc: 'the only summary we have' };
  const ctx = makeCtx({ item, cachedArticle: null });
  const source = await ctx.getCurrentTranslationSource(item);
  assert.equal(source, 'the only summary we have');
});

test('GitHub README items still translate the README, not a fetched article', async () => {
  const item = { owner: 'torvalds', name: 'linux', title: 'repo', desc: 'summary' };
  const ctx = makeCtx({ item, cachedArticle: null, fetchImpl: async () => ({ text: '# Linux kernel README\nlong readme content here' }) });
  const source = await ctx.getCurrentTranslationSource(item);
  assert.ok(/Linux kernel README/.test(source), 'README text should win for repo items');
});
