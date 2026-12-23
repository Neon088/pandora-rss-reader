'use strict';
/* OCR 分批识别：超过页数上限后剩余页面仍能识别，块 id 按页固定，可续跑 / 重试失败页。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createLibrary } = require('../lib/library.cjs');
const { createOcr } = require('../lib/ocr.cjs');

function tempPaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-ocr-'));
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

const PDF_BYTES = Buffer.from('%PDF-1.7\nfake\n%%EOF');

/* 假的视觉模型：按收到的图片顺序返回「第 N 页正文」。 */
function startVisionServer() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      calls.push(JSON.parse(body || '{}'));
      const index = calls.length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: '第 ' + index + ' 页的正文内容，这一行是段落。' } }]
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, calls, base: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

async function setup() {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: async () => ({ buffer: PDF_BYTES }) });
  const imported = await library.importDocument({ kind: 'pdf', pdfBase64: PDF_BYTES.toString('base64'), title: '扫描版' });
  const vision = await startVisionServer();
  const config = {
    summaryProtocol: 'openai',
    summaryApiBase: vision.base,
    summaryModel: 'vision-test',
    summaryApiKey: 'k',
    ocrMaxPages: 60,
    upstreamProxy: ''
  };
  const ocr = createOcr({ config, library });
  return { paths, library, ocr, vision, docId: imported.doc.id };
}

test('分批 OCR：每批按页合并，块 id 固定为 p<页>-b<序号>', async () => {
  const { library, ocr, vision, docId } = await setup();
  try {
    const first = await ocr.runOcr({
      docId,
      totalPages: 3,
      pages: [{ page: 1, imageBase64: 'AAA' }, { page: 2, imageBase64: 'BBB' }]
    });
    assert.equal(first.ok, true);
    assert.deepEqual(first.donePages, [1, 2]);
    assert.equal(first.totalPages, 3);
    assert.equal(first.remaining, 1);
    /* 还有页没识别完，needsOcr 不能被清掉，否则按钮消失就再也跑不了了。 */
    assert.equal(first.needsOcr, true);
    assert.equal(library.getDoc(docId).needsOcr, true);

    let doc = library.getDoc(docId);
    assert.ok(doc.blocks.length >= 2);
    assert.match(doc.blocks[0].id, /^p1-b\d+$/, '块 id 应按页固定');
    assert.equal(doc.blocks[0].page, 1);

    /* 第二批补上第 3 页：已识别的页不会被覆盖，块 id 保持稳定。 */
    const beforeIds = doc.blocks.map((b) => b.id);
    const second = await ocr.runOcr({ docId, totalPages: 3, pages: [{ page: 3, imageBase64: 'CCC' }] });
    assert.deepEqual(second.donePages, [1, 2, 3]);
    assert.equal(second.remaining, 0);
    assert.equal(second.needsOcr, false);

    doc = library.getDoc(docId);
    assert.equal(doc.needsOcr, false);
    assert.ok(doc.blocks.some((b) => b.id === 'p3-b1'), '第 3 页的块应存在');
    for (const id of beforeIds) {
      assert.ok(doc.blocks.some((b) => b.id === id), '已有块 id 不应变化：' + id);
    }
  } finally {
    vision.server.close();
  }
});

test('部分页失败时：该页不算完成，可以重试', async () => {
  const { library, ocr, vision, docId } = await setup();
  try {
    /* 第一页没有图片数据 → 失败；第二页正常。 */
    const result = await ocr.runOcr({
      docId,
      totalPages: 2,
      pages: [{ page: 1, imageBase64: '' }, { page: 2, imageBase64: 'BBB' }]
    });
    assert.equal(result.errors.length, 1);
    assert.deepEqual(result.donePages, [2]);
    assert.equal(result.needsOcr, true);

    /* 重试第一页：只补失败的那页。 */
    const retry = await ocr.runOcr({ docId, totalPages: 2, pages: [{ page: 1, imageBase64: 'AAA' }] });
    assert.deepEqual(retry.donePages, [1, 2]);
    assert.equal(retry.needsOcr, false);
    assert.equal(library.getDoc(docId).needsOcr, false);
  } finally {
    vision.server.close();
  }
});
