'use strict';
/*
 * UI contract smoke test (no browser required).
 * Guards the front-end wiring that regressions tend to break: required control ids, the Aa slider
 * order, left-panel font/min-width CSS, reader-content font scaling, focus visibility, and that the
 * built public/index.html actually contains the vendored CSS source (build stayed in sync).
 *
 * For a full browser E2E (clicking sliders, switching sources) install Playwright and target the
 * DSH panel URL; this static contract test is the offline-runnable baseline.
 *
 * Run: node test-ui.cjs
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'frontend.css'), 'utf8');
const tpl = fs.readFileSync(path.join(ROOT, 'frontend-template.html'), 'utf8');

// 1. All interactive ids exist in the built page.
for (const id of ['fs', 'lfs', 'lh', 'mw', 'fsv', 'lfsv', 'lhv', 'mwv', 'fontPopover', 'fontClose', 'sideResizer', 'resizer', 'sidebar', 'listcol', 'toast', 'readerInner']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id #' + id);
}

// 2. Aa popover order: 左栏字号 before 字号.
assert.ok(html.indexOf('for="lfs"') >= 0 && html.indexOf('for="lfs"') < html.indexOf('for="fs"'), '左栏字号 must precede 字号');

// 3. Left-panel font + resize floor + reader content scaling CSS present.
assert.ok(html.includes('min-width:224px') && html.includes('min-width:220px'), 'left column resize floors missing');
assert.ok(html.includes('.repo-desc{font-size:1.0667em}') && html.includes('.readme{font-size:.9em}'), 'reader content font scaling missing');
assert.ok(html.includes('--list-font-size,13px'), 'left-panel font variable not consumed');
assert.ok(/a:focus-visible,button:focus-visible/.test(html), 'focus-visible styles missing');

// 3b. 添加订阅源 button must sit above the source list.
assert.ok(html.indexOf('id="sideAdd"') >= 0 && html.indexOf('id="sideAdd"') < html.indexOf('id="sourceNav"'), '添加订阅源 should be above the source list');

// 4. Head/polish.
assert.ok(html.includes('<title>Pandora RSS Reader</title>'), 'page title not set');
assert.ok(html.includes('rel="icon"'), 'favicon placeholder missing');
assert.ok(/id="toast"[^>]*aria-live="polite"/.test(html), 'toast should be a polite live region');

// 4b. Recommended feeds entry + one-click subscribe wiring.
assert.ok(html.includes('data-tab="recommended"') && html.includes('data-pane="recommended"'), 'recommended tab missing');
assert.ok(html.includes('id="recSrcList"'), 'recommended list container missing');
assert.ok(!html.includes('id="sideRecommended"'), 'recommended entry must not be in the sidebar (settings only)');
assert.ok(html.includes('.rec-item'), 'recommended row styles missing');
assert.ok(appJs.includes("api('/api/recommended')") && appJs.includes('function subscribeRecommended') && appJs.includes('function unsubscribeRecommended'), 'recommended subscribe/unsubscribe wiring missing');
const rec = JSON.parse(fs.readFileSync(path.join(ROOT, 'recommended-sources.json'), 'utf8'));
assert.ok(Array.isArray(rec) && rec.length >= 1, 'recommended-sources.json must be a non-empty array');
for (const r of rec) {
  assert.ok(r.name && r.url && /^https?:\/\//.test(r.url), 'recommended entry needs name + http(s) url: ' + JSON.stringify(r));
  assert.ok(!r.type || r.type === 'rss', 'recommended entry must be rss type');
}

// 5. app.js wiring.
assert.ok(/makeResizer\('sideResizer','sidebar',\{min:224/.test(appJs), 'sidebar resizer min not 224');
assert.ok(/makeResizer\('resizer','listcol',\{min:220/.test(appJs), 'list resizer min not 220');
assert.ok(appJs.includes("setProperty('--list-font-size',S.lfs+'px')"), 'applyTypo must set --list-font-size');
assert.ok(appJs.includes("$('#lfs').oninput"), 'lfs slider handler missing');

// 6. Build stayed in sync: the built page must contain the vendored CSS source verbatim.
assert.ok(css.trim().length > 8000, 'frontend.css unexpectedly small');
assert.ok(html.includes(css.trim()), 'public/index.html is out of sync with frontend.css; run node build-frontend.cjs');
assert.ok(tpl.includes('<!--STYLE-->'), 'template STYLE placeholder missing');

// 7. RSS body paragraph splitting helper behaves.
const descFnSrc = /function descParagraphs\(text\)\{[\s\S]*?\n\}/.exec(appJs);
assert.ok(descFnSrc, 'descParagraphs helper missing');
const escImpl = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dp = new Function('esc', 'return (' + descFnSrc[0] + ')');
const dpFn = dp(escImpl);
const pOut = dpFn('第一段内容。 \n\n 本杂志 开源 ，欢迎 投稿 。\n\n 第三段');
assert.ok(/<p>第一段内容。<\/p>/.test(pOut) && pOut.indexOf('</p><p>') > 0, 'paragraph split failed: ' + pOut);
assert.ok(!/ ，/.test(pOut), 'space before Chinese punctuation not tidied: ' + pOut);
assert.ok(html.includes('.repo-desc p{margin:0 0 12px}'), 'repo-desc paragraph spacing missing');

// 8. Rich RSS rendering hooks present (frontend sanitizer + parser descHtml).
assert.ok(appJs.includes('ARTICLE_DROP_TAGS') && appJs.includes('it.descHtml'), 'rich RSS rendering hook missing in app.js');
assert.ok(fs.readFileSync(path.join(ROOT, 'lib', 'parse-feed.cjs'), 'utf8').includes('descHtml'), 'parser must emit descHtml');

// 8b. Source list must stay visible on narrow windows (only phones <=600 may hide it).
assert.ok(html.includes('Keep the source list visible'), 'sidebar narrow-screen keep rule missing');

// 9. Unified content plan is single-sourced and documented.
assert.ok(appJs.includes('function contentPlan') && appJs.includes('var CONTENT_RULES'), 'unified contentPlan/CONTENT_RULES missing');
assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'content-rendering-rules.md')), 'content-rendering-rules.md missing');

console.log('UI contract checks passed (' + html.length + ' bytes index.html)');
