'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { resolvePaths } = require('../lib/data-files.cjs');
const { createLibrary } = require('../lib/library.cjs');
const { createApiHandler } = require('../lib/routes.cjs');

function make(requestPublic) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const paths = resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
  return { paths, library: createLibrary({ paths, requestPublic }) };
}

test('译文划线保存后重新打开仍保留译文和锚点', async () => {
  const { paths, library } = make();
  const { doc } = await library.importDocument({ kind: 'web', title: '测试', blocks: [{ text: 'Original text' }] });
  library.addHighlight(doc.id, { blockId: 'b1', quote: '译文', role: 'translation',
    language: 'zh-CN', provider: 'openai', translationVersion: '2:abc', translationText: '译文' });
  const saved = createLibrary({ paths }).getDoc(doc.id).highlights[0];
  assert.equal(saved.role, 'translation');
  assert.equal(saved.translationText, '译文');
  assert.equal(saved.translationVersion, '2:abc');
});

test('阅读状态与跨文献笔记可持久化查询', async () => {
  const { paths, library } = make();
  const { doc } = await library.importDocument({ kind: 'web', title: '文章', blocks: [{ text: '第一段正文' }] });
  library.updateReadingStatus(doc.id, 'reading', true);
  library.addNote(doc.id, { blockId: 'b1', body: '笔记内容' });
  const reopened = createLibrary({ paths });
  assert.equal(reopened.listDocs()[0].readingStatus, 'reading');
  assert.ok(reopened.listDocs()[0].lastReadAt);
  assert.equal(reopened.listAnnotations()[0].body, '笔记内容');
  assert.equal(reopened.listAnnotations()[0].excerpt, '第一段正文');
});

test('PDF 原页记号笔高亮可保存、持久化、查询页码与删除', () => {
  const { paths, library } = make();
  const pdf = Buffer.from('%PDF-1.4 marker-test');
  return library.importDocument({ kind: 'pdf', needsOcr: true, pdfBase64: pdf.toString('base64'), title: '记号笔测试' }).then(({ doc }) => {
    const h = library.addHighlight(doc.id, { kind: 'pdf-marker', page: 5, color: 'green', strokeWidth: 0.03,
      points: [[0.12, 0.25], [0.31, 0.26], [0.52, 0.26]] });
    assert.equal(h.kind, 'pdf-marker');
    assert.equal(h.page, 5);
    assert.equal(h.color, 'green');
    assert.equal(h.points.length, 3);
    /* 重新实例化后仍在磁盘持久化，并带有页码供全局笔记中心定位 */
    const reopened = createLibrary({ paths });
    const saved = reopened.getDoc(doc.id).highlights;
    assert.equal(saved.length, 1);
    assert.equal(saved[0].page, 5);
    assert.equal(saved[0].strokeWidth, 0.03);
    const ann = reopened.listAnnotations().find((a) => a.id === h.id);
    assert.equal(ann.page, 5);
    /* 非法笔迹与非法页码拒绝且不污染存储 */
    assert.throws(() => library.addHighlight(doc.id, { kind: 'pdf-marker', page: 0, points: [[0.1, 0.1], [0.2, 0.2]] }), /页码/);
    assert.throws(() => library.addHighlight(doc.id, { kind: 'pdf-marker', page: 5, points: [[0.1, 0.1]] }), /笔迹/);
    assert.equal(reopened.getDoc(doc.id).highlights.length, 1);
    /* 删除与刷新后消失 */
    assert.equal(library.removeHighlight(doc.id, h.id), true);
    assert.equal(createLibrary({ paths }).getDoc(doc.id).highlights.length, 0);
  });
});

test('arXiv import downloads and stores the PDF', async () => {
  const { library } = make(async () => ({ buffer: Buffer.from('%PDF-1.4 test') }));
  const result = await library.importDocument({ kind: 'arxiv', url: '2301.12345' });
  assert.equal(result.ok, true);
});

test('web import extracts paragraphs from the page', async () => {
  const body = '<p>' + 'This is a long article sentence for extraction. '.repeat(10) + '</p>';
  const { library } = make(async () => '<html><head><title>Post</title></head><body><article>' + body + body + '</article></body></html>');
  const result = await library.importDocument({ kind: 'web', url: 'https://example.com/post' });
  assert.ok(result.doc.blocks > 0);
});

test('partial OCR keeps earlier pages and needsOcr', async () => {
  const { library } = make();
  const { doc } = await library.importDocument({ kind: 'pdf', needsOcr: true, pdfBase64: Buffer.from('%PDF-1.4').toString('base64') });
  library.mergeOcrBlocks(doc.id, [{ text: 'one', page: 1 }], [1], 2);
  assert.equal(library.getDoc(doc.id).needsOcr, true);
  library.mergeOcrBlocks(doc.id, [{ text: 'two', page: 2 }], [2], 2);
  const saved = library.getDoc(doc.id);
  assert.deepEqual(saved.blocks.map((b) => b.id), ['p1-b1', 'p2-b1']);
  assert.equal(saved.needsOcr, false);
});

test('a corrupt index is backed up before being replaced', () => {
  const { paths } = make();
  fs.mkdirSync(paths.LIBRARY_DIR, { recursive: true });
  fs.writeFileSync(paths.LIBRARY_INDEX_FILE, '{broken');
  createLibrary({ paths });
  assert.ok(fs.readdirSync(paths.LIBRARY_DIR).some((f) => f.startsWith('index.json.corrupt-')));
});

test('Fever reads operation flags from the query string', async () => {
  const handle = createApiHandler({ listSources: () => [] }, { getConfig: () => ({ feverPassword: 'pw' }) });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    handle(req, res, 'fever', url);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const key = require('crypto').createHash('md5').update('local:pw').digest('hex');
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/fever/?api&feeds', { method: 'POST', body: new URLSearchParams({ api_key: key }) });
  const json = await res.json();
  server.close();
  assert.deepEqual(json.feeds, []);
});

/* ---- 电子书：用最小样本走完整导入流程 ---- */
function zip(files) {
  const zlib = require('zlib');
  const locals = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = zlib.deflateRawSync(Buffer.from(text));
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

function mobi(chunks, encryption = 0) {
  const rec0 = Buffer.alloc(0x100);
  rec0.writeUInt16BE(1, 0); rec0.writeUInt16BE(chunks.length, 8); rec0.writeUInt16BE(encryption, 12);
  rec0.write('MOBI', 16); rec0.writeUInt32BE(0xe8, 20); rec0.writeUInt32BE(65001, 28);
  const records = [rec0, ...chunks.map((c) => Buffer.from(c)), Buffer.from('INDX-not-book-text-should-never-appear')];
  const head = Buffer.alloc(78 + records.length * 8);
  head.write('BOOKMOBI', 60); head.writeUInt16BE(records.length, 76);
  let offset = head.length;
  records.forEach((r, i) => { head.writeUInt32BE(offset, 78 + i * 8); offset += r.length; });
  return Buffer.concat([head, ...records]);
}

const importBook = (library, buffer, filename) =>
  library.importDocument({ kind: 'ebook', filename, fileBase64: buffer.toString('base64') });

test('EPUB import keeps title, chapter text and table of contents', async () => {
  const { library } = make();
  const book = zip({
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': '<package><metadata><dc:title>测试书</dc:title><dc:creator>作者</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c1"/></spine></package>',
    'OPS/c1.xhtml': '<html><head><style>body{margin:0}</style></head><body><h1>第一章</h1><p>这是正文第一段。</p></body></html>',
    'OPS/nav.xhtml': '<html><body><nav epub:type="toc"><a href="c1.xhtml">第一章</a></nav></body></html>'
  });
  const { doc } = await importBook(library, book, 'a.epub');
  const saved = library.getDoc(doc.id);
  assert.equal(saved.title, '测试书');
  assert.deepEqual(saved.blocks.map((b) => b.text), ['第一章', '这是正文第一段。']);
  assert.deepEqual(saved.toc, [{ title: '第一章', blockId: 'b1' }]);
});

test('MOBI import reads exactly the declared text records', async () => {
  const { library } = make();
  const { doc } = await importBook(library, mobi(['<html><body><h1>Title</h1><p>first paragraph</p>', '<p>second paragraph</p></body></html>']), 'a.mobi');
  assert.deepEqual(library.getDoc(doc.id).blocks.map((b) => b.text), ['Title', 'first paragraph', 'second paragraph']);
});

test('DRM-protected MOBI is rejected with a clear message', async () => {
  const { library } = make();
  await assert.rejects(importBook(library, mobi(['x'], 2), 'a.mobi'), /DRM/);
});

test('short lines in div-based ebooks are not dropped', () => {
  const { htmlToBlocks } = require('../lib/ebook.cjs');
  const blocks = htmlToBlocks('<html><body><div><div>“走吧。”</div><div>他点了点<span>头</span>。</div></div></body></html>');
  assert.deepEqual(blocks.map((b) => b.text.replace(/ /g, '')), ['“走吧。”', '他点了点头。']);
});

test('long books are not cut off at 4000 paragraphs', async () => {
  const { library } = make();
  const html = '<html><body>' + Array.from({ length: 6000 }, (_, i) => '<p>paragraph ' + i + '</p>').join('') + '</body></html>';
  const { doc } = await importBook(library, mobi([html]), 'long.mobi');
  assert.equal(doc.blocks, 6000);
});

test('questions are stored with the document and can be deleted', async () => {
  const { library, paths } = make();
  const { doc } = await library.importDocument({ kind: 'web', blocks: [{ type: 'p', text: 'hello' }] });
  const item = library.addQa(doc.id, { question: '问题', answer: '回答 [b1]', sources: [{ docId: doc.id, blockId: 'b1' }] });
  assert.equal(createLibrary({ paths }).getDoc(doc.id).qa[0].question, '问题');
  assert.equal(library.removeQa(doc.id, item.id), true);
  assert.deepEqual(library.getDoc(doc.id).qa, []);
});

test('a library folder keeps its place between documents when the next one is deleted', async () => {
  const { library } = make();
  const add = async (text) => (await library.importDocument({ kind: 'web', title: text, blocks: [{ type: 'p', text }] })).doc.id;
  await add('one'); await add('two'); await add('three');
  const ids = library.listDocs().map((d) => d.id);
  const folder = library.addFolder({ name: 'g' });
  library.reorderFolders([folder.id], { [folder.id]: ids[1] });
  assert.equal(library.listFolders()[0].before, ids[1]);
  library.removeDoc(ids[1]);
  assert.equal(library.listFolders()[0].before, ids[2]);
  library.removeDoc(ids[2]);
  assert.equal(library.listFolders()[0].before, undefined);
});
