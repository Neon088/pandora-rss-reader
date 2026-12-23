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

/* 一次载入多个互相调用的函数，返回以名字索引的对象。 */
function loadFns(names) {
  const ctx = { console, Math, JSON, Number, String, Array, Object, RegExp, Date, isFinite };
  ctx.window = {};
  vm.createContext(ctx);
  const constants = app.match(/^var LIB_[A-Z_]+=\d+;?$/gm) || [];
  const source = names.map((name) => extractFn(name)).join('\n');
  vm.runInContext(constants.join('\n') + '\n' + source + '\nthis.out={};\n' +
    names.map((name) => 'this.out.' + name + '=' + name + ';').join('\n'), ctx);
  return ctx.out;
}

const PDF_FNS = ['libIsCjkChar', 'libJoinParts', 'libIsHeadingLine', 'libEndsSentence', 'libSplitColumns', 'libMergeLinesIntoParagraphs'];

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

/* ---------- PDF 行 → 段落 ---------- */
function line(text, opts = {}) {
  return { text, y: opts.y ?? 700, xMin: opts.xMin ?? 50, xMax: opts.xMax ?? 550, page: opts.page ?? 1 };
}

test('PDF 行按行距与句末标点合并成段落，而不是一行一个块', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const lines = [
    line('This is the first sentence of a paragraph that', { y: 720 }),
    line('continues onto the next line without ending.', { y: 706 }),
    /* 这一行没排到右边界 → 它是上一段的最后一行，下一行另起一段。 */
    line('A short last line of the paragraph.', { y: 692, xMax: 300 }),
    line('Another paragraph starts here and runs on.', { y: 660 })
  ];
  const blocks = merge(lines, 600);
  assert.equal(blocks.length, 2, '两段应合并成两个块');
  assert.match(blocks[0].text, /continues onto the next line/);
  assert.match(blocks[0].text, /A short last line of the paragraph/);
  assert.match(blocks[1].text, /Another paragraph starts here/);
});

test('中文行合并时不加空格', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('这是一段中文的第一行', { y: 720 }),
    line('这是第二行内容', { y: 706 })
  ], 600);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, '这是一段中文的第一行这是第二行内容');
  assert.doesNotMatch(blocks[0].text, / /);
});

test('英文断词连字符会被接上', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('The model uses a transfor-', { y: 720 }),
    line('mer architecture for encoding.', { y: 706 })
  ], 600);
  assert.equal(blocks.length, 1);
  assert.match(blocks[0].text, /transformer architecture/);
  assert.doesNotMatch(blocks[0].text, /-/);
});

test('标题行单独成段并标为 h2', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('Abstract', { y: 720 }),
    line('This paper studies something interesting.', { y: 706 })
  ], 600);
  assert.equal(blocks[0].type, 'h2');
  assert.equal(blocks[0].text, 'Abstract');
});

test('双栏版面：先读左栏再读右栏', () => {
  const { libSplitColumns } = loadFns(PDF_FNS);
  const lines = [
    line('Left column line one.', { y: 720, xMin: 40, xMax: 260 }),
    line('Left column line two.', { y: 700, xMin: 40, xMax: 260 }),
    line('Left column line three.', { y: 680, xMin: 40, xMax: 260 }),
    line('Right column line one.', { y: 720, xMin: 320, xMax: 540 }),
    line('Right column line two.', { y: 700, xMin: 320, xMax: 540 }),
    line('Right column line three.', { y: 680, xMin: 320, xMax: 540 })
  ];
  const result = libSplitColumns(lines, 600);
  assert.ok(result, '应识别出两栏');
  assert.equal(result.left.length, 3);
  assert.equal(result.right.length, 3);
  assert.match(result.left[0].text, /Left/);
  assert.match(result.right[0].text, /Right/);
});

test('重复出现的页眉页脚会被过滤掉', () => {
  const { libFilterRepeatedFurniture } = loadFns(['libFilterRepeatedFurniture']);
  const pages = [];
  for (let p = 1; p <= 4; p += 1) {
    pages.push({
      page: p,
      lines: [
        { text: 'Journal of Example Studies', y: 780, top: true, bottom: false },
        { text: 'Real body line ' + p, y: 600, top: false, bottom: false },
        { text: 'Page ' + p, y: 30, top: false, bottom: true }
      ]
    });
  }
  libFilterRepeatedFurniture(pages);
  const kept = pages.flatMap((page) => page.lines.map((l) => l.text));
  assert.ok(!kept.includes('Journal of Example Studies'), '重复页眉应被过滤');
  assert.ok(kept.includes('Real body line 2'), '正文应保留');
  /* 页码每页都不同，不算重复。 */
  assert.ok(kept.includes('Page 3'));
});
