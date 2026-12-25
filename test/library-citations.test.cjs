'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../src/19-library.js'), 'utf8');
const ctx = { S: { libraryDocId: 'doc-a' }, esc: (s) => String(s) };
vm.runInNewContext(src.slice(src.indexOf('function libRenderAnswer'), src.indexOf('async function sendLibQa')), ctx);

test('跨文献引用按原始编号跳转，未知编号保持普通文本', () => {
  const html = ctx.libRenderAnswer('结论 [S2] [S99]', [
    { docId: 'doc-a', blockId: 'b1' }, { docId: 'doc-b', blockId: 'b2' }
  ]);
  assert.match(html, /data-lib-jump="doc-b\|b2"/);
  assert.doesNotMatch(html, /data-lib-jump=""[^>]*>\[S99\]/);
  assert.match(html, /\[S99\]/);
});

test('单篇引用仅链接实际返回的段落', () => {
  const html = ctx.libRenderAnswer('[b2] [b9]', [{ docId: 'doc-a', blockId: 'b2' }]);
  assert.match(html, /data-lib-jump="doc-a\|b2"/);
  assert.doesNotMatch(html, /data-lib-jump="[^"]*b9"/);
});
