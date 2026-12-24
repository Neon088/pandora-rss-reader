'use strict';
/* PDF 文字按段落合并（基于最新 main 重新实现自 ba2121f）。
   验证：行合并成段落、英文断词、中文不加空格、标题单独成段、双栏顺序、重复页眉页脚、截断提示。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', '19-library.js'), 'utf8');

function extractBlock(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  assert.ok(a >= 0 && b > a, 'markers missing: ' + startMarker);
  return src.slice(a, b);
}

function loadFns(names) {
  const block = extractBlock('/* ---------- PDF 文字 → 段落 ----------', '/* 用 pdf.js 在浏览器里抽取 PDF 文字');
  const ctx = { Math, console };
  vm.createContext(ctx);
  vm.runInContext(block + '\n' + names.map((n) => `this.${n}=${n};`).join(''), ctx);
  return ctx;
}

function line(text, opts) {
  const o = opts || {};
  const x = o.xMin !== undefined ? o.xMin : 50;
  const width = o.xMax !== undefined ? o.xMax - x : Math.max(20, text.length * 5);
  return {
    text, page: o.page || 1, xMin: x, xMax: x + width,
    y: o.y !== undefined ? o.y : 700, top: !!o.top, bottom: !!o.bottom
  };
}

const PDF_FNS = ['libIsCjkChar', 'libJoinParts', 'libIsHeadingLine', 'libEndsSentence', 'libSplitColumns',
  'libMergeLinesIntoParagraphs', 'libPdfPageLimit', 'libFilterRepeatedFurniture'];

test('行距正常的连续行会合并成一个段落', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('This is the first line of a paragraph that', { y: 720 }),
    line('continues on the next line without stopping', { y: 706 }),
    line('until it finally ends here.', { y: 692 })
  ], 600);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'p');
  assert.match(blocks[0].text, /first line/);
  assert.match(blocks[0].text, /finally ends here/);
});

test('段间距明显变大时拆成两段', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('First paragraph line one goes on for a while', { y: 760 }),
    line('and continues to the end of the paragraph.', { y: 746 }),
    line('Second paragraph starts below after a gap.', { y: 700 })
  ], 600);
  assert.equal(blocks.length, 2);
  assert.match(blocks[0].text, /First paragraph/);
  assert.match(blocks[1].text, /Second paragraph/);
});

test('英文断词连字符合并：transfor- + mer → transformer', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('The transfor-', { y: 720 }),
    line('mer architecture uses attention.', { y: 706 })
  ], 600);
  assert.equal(blocks.length, 1);
  assert.match(blocks[0].text, /transformer architecture/);
  assert.doesNotMatch(blocks[0].text, /-/);
});

test('中文行合并时不加空格', () => {
  const { libMergeLinesIntoParagraphs: merge } = loadFns(PDF_FNS);
  const blocks = merge([
    line('这是一段中文的', { y: 720 }),
    line('第二行文字。', { y: 706 })
  ], 600);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, '这是一段中文的第二行文字。');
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

test('超过页数上限时明确标记 truncated', () => {
  const { libPdfPageLimit } = loadFns(PDF_FNS);
  const under = libPdfPageLimit(100);
  assert.equal(under.truncated, false);
  assert.equal(under.limit, 100);
  const over = libPdfPageLimit(5000);
  assert.equal(over.truncated, true);
  assert.ok(over.limit < 5000);
});
