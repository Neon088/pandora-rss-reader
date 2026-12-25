'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLibrarySearch } = require('../lib/library-search.cjs');

test('内容修订后同数量段落重新建立检索索引', () => {
  const doc = { id: 'doc', importedAt: 1, blocks: [{ id: 'b1', text: 'alpha' }] };
  const search = createLibrarySearch({ library: { listDocs: () => [doc], getDoc: () => doc } });
  assert.equal(search.rank('alpha').length, 1);
  doc.blocks[0].text = 'beta';
  doc.contentRevision = 1;
  assert.equal(search.rank('beta').length, 1);
  assert.equal(search.rank('alpha').length, 0);
});
