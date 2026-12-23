'use strict';
/* 文献库（Library）后端测试：导入、划线、笔记、OCR 回写、分组。
   每个用例都用临时目录，不会碰到用户真实的数据目录。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLibrary } = require('../lib/library.cjs');

function tempPaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-lib-'));
  const libraryDir = path.join(root, 'library');
  return {
    root,
    LIBRARY_DIR: libraryDir,
    LIBRARY_INDEX_FILE: path.join(libraryDir, 'index.json'),
    LIBRARY_DOCS_DIR: path.join(libraryDir, 'docs'),
    LIBRARY_NOTES_FILE: path.join(libraryDir, 'notes.json'),
    LIBRARY_FOLDERS_FILE: path.join(libraryDir, 'folders.json')
  };
}

/* 假的 requestPublic：记录调用，返回可配置的响应。 */
function fakeRequest(responder) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    return responder(url, opts);
  };
  fn.calls = calls;
  return fn;
}

const PDF_BYTES = Buffer.from('%PDF-1.7\nfake pdf bytes for tests\n%%EOF');

test('arXiv 导入：只给编号也能下载 PDF 并入库', async () => {
  const paths = tempPaths();
  const requestPublic = fakeRequest(async () => ({ buffer: PDF_BYTES }));
  const library = createLibrary({ paths, requestPublic });

  const result = await library.importDocument({ kind: 'arxiv', url: '2301.12345' });
  assert.equal(result.ok, true);
  assert.equal(result.doc.kind, 'arxiv');
  assert.match(result.doc.title, /arXiv 2301\.12345/);

  /* 下载请求必须带上二进制标记与体积上限，拿到的是字节而不是文本。 */
  assert.equal(requestPublic.calls.length, 1);
  const call = requestPublic.calls[0];
  assert.match(call.url, /arxiv\.org\/pdf\/2301\.12345/);
  assert.equal(call.opts.binary, true);
  assert.ok(call.opts.maxBytes > 1024);
  assert.ok(call.opts.timeout >= 1000);

  /* 原件落盘，索引里有这篇文献。 */
  const doc = library.getDoc(result.doc.id);
  assert.ok(doc, '文献应能读回');
  assert.equal(doc.source, 'arXiv');
  assert.ok(fs.existsSync(path.join(paths.LIBRARY_DIR, 'files', result.doc.id + '.pdf')));
});

test('arXiv 导入：下载失败时给出明确错误而不是崩溃', async () => {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: fakeRequest(async () => ({})) });
  await assert.rejects(
    () => library.importDocument({ kind: 'arxiv', url: '2301.12345' }),
    /arXiv PDF 下载失败/
  );
});
