'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/19-library.js'), 'utf8');

test('导出原文段落、页码和译文划线', async () => {
  const start = source.indexOf("var libExportObjectUrl=");
  const end = source.indexOf('/* ---------- AI 问答 ---------- */', start);
  let saved;
  const ctx = {
    S: { libraryDoc: { title: '书', blocks: [{ id: 'b1', text: '完整原文段落。', page: 12 }] },
      libraryHighlights: [{ blockId: 'b1', quote: '原文' }, { blockId: 'b1', role: 'translation', quote: '译文', language: 'zh-CN' }],
      libraryNotes: [{ blockId: 'b1', body: '我的笔记' }] },
    Blob, $: () => null, toast() {},
    window: { showSaveFilePicker: async () => ({ name: '书.md', createWritable: async () => ({
      write: async blob => { saved = await blob.text(); }, close: async () => {}
    }) }) }
  };
  vm.runInNewContext(source.slice(start, end), ctx);
  await ctx.exportLibNotes();
  assert.match(saved, /第 12 页/);
  assert.match(saved, /完整原文段落。/);
  assert.match(saved, /译文划线/);
  assert.match(saved, /我的笔记/);
  assert.doesNotMatch(saved, /\[b1\]/);
});
