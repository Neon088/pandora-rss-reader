'use strict';
/* 前端文献库函数的回归测试：直接从 public/app.js 里抠出函数在 vm 里跑，
   不用浏览器，也不碰真实数据。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

/* 取出一个函数（从声明到下一个顶层 function / var 声明之前）。 */
function extractFn(name) {
  const start = app.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('找不到函数：' + name);
  const next = app.indexOf('\nfunction ', start + 1);
  return app.slice(start, next < 0 ? app.length : next);
}

function load(name, extra = '') {
  const ctx = { console, Math, JSON, Number, String, Array, Object, RegExp, Date };
  ctx.window = {};
  vm.createContext(ctx);
  /* 把模块级常量（如 LIB_MAX_PDF_PAGES）也带进上下文。 */
  const constants = app.match(/^var LIB_[A-Z_]+=\d+;?$/gm) || [];
  vm.runInContext(constants.join('\n') + '\n' + extractFn(name) + '\n' + extra + '\nthis.fn=' + name + ';', ctx);
  return ctx.fn;
}

test('PDF 抽取不再只取第 1 页：页数上限会明确标记截断', () => {
  const fn = load('libPdfPageLimit');
  const small = fn(120);
  assert.equal(small.limit, 120);
  assert.equal(small.truncated, false);

  const huge = fn(5000);
  assert.equal(huge.total, 5000);
  assert.equal(huge.limit, 2000);
  assert.equal(huge.truncated, true, '超过上限必须标记为已截断');
});

test('抽取页数上限常量在 app.js 里存在且大于 400', () => {
  assert.match(app, /var LIB_MAX_PDF_PAGES=(\d+)/);
  const value = Number(app.match(/var LIB_MAX_PDF_PAGES=(\d+)/)[1]);
  assert.ok(value > 400, '上限不应小到把正常长文档截断');
  assert.doesNotMatch(app, /if\(pageCount>400\)break/);
});

test('删除文献与清除划线都要先确认，且清除划线走批量接口', () => {
  assert.match(app, /function libConfirm\(/, '应有页内确认框');
  const removeDoc = app.slice(app.indexOf('async function removeLibraryDoc'), app.indexOf('function syncLibImportFolderOptions'));
  assert.match(removeDoc, /libConfirm\(/, '删除文献前应确认');
  const clearHl = app.slice(app.indexOf('async function clearLibHighlights'), app.indexOf('var libExportObjectUrl'));
  assert.match(clearHl, /libConfirm\(/, '清除划线前应确认');
  assert.match(clearHl, /api\/library\/highlights-clear/, '清除划线应走批量接口');
  assert.doesNotMatch(app, /window\.confirm\(/, 'DSH 沙箱会拦掉 window.confirm');
});
