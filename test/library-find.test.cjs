'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../src/19-library.js'), 'utf8');
const ctx = {};
vm.runInNewContext(src.slice(src.indexOf('function libFindOffsets'), src.indexOf('function libFindPaint')), ctx);
const offsets = (text, query, limit) => JSON.parse(JSON.stringify(ctx.libFindOffsets(text, query, limit)));
test('搜索按字面匹配，忽略大小写并限制数量', () => {
  assert.deepEqual(offsets('A.b aXb a.b', 'a.b', 10), [[0, 3], [8, 11]]);
  assert.deepEqual(offsets('中文中文', '中文', 1), [[0, 2]]);
  assert.deepEqual(offsets('abc', '', 10), []);
});
