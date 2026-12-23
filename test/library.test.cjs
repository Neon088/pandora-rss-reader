'use strict';
/* 文献库（Library）后端测试：导入、划线、笔记、OCR 回写、分组。
   每个用例都用临时目录，不会碰到用户真实的数据目录。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLibrary } = require('../lib/library.cjs');
const { writeJSON } = require('../lib/data-files.cjs');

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

const ARTICLE_HTML = `<!doctype html><html><head><title>示例博客文章</title></head><body>
<article><h1>示例博客文章</h1>
<p>这是第一段正文，用来凑够可读性抽取的最小长度，里面有一些可以引用的事实内容。</p>
<p>这是第二段正文，讲的是另一件事，同样需要足够长才能被正文抽取器当成真正的文章。</p>
</article></body></html>`;

test('网页链接导入：只传 URL 也能抓到正文入库', async () => {
  const paths = tempPaths();
  const requestPublic = fakeRequest(async () => ARTICLE_HTML);
  const library = createLibrary({ paths, requestPublic });

  const result = await library.importDocument({ kind: 'web', url: 'https://example.com/post' });
  assert.equal(result.ok, true);
  const doc = library.getDoc(result.doc.id);
  assert.ok(doc.blocks.length >= 2, '应至少有两个段落块');
  assert.match(doc.blocks.map((b) => b.text).join('\n'), /第二段正文/);
  assert.match(doc.title, /示例博客文章/);
  assert.equal(doc.source, '网页');
  assert.equal(requestPublic.calls[0].url, 'https://example.com/post');
});

test('网页链接导入：内网地址被拒绝，不会入库', async () => {
  const paths = tempPaths();
  const requestPublic = fakeRequest(async () => { throw new Error('目标地址不是公网 IP，已拒绝'); });
  const library = createLibrary({ paths, requestPublic });
  await assert.rejects(
    () => library.importDocument({ kind: 'web', url: 'http://192.168.1.10/secret' }),
    /没有可入库的内容|不是公网|无法打开原文页面/
  );
  assert.equal(library.listDocs().length, 0, '失败的导入不应留下文献');
});

test('索引文件损坏时：先备份再报错，不会静默当成空库', () => {
  const paths = tempPaths();
  fs.mkdirSync(path.dirname(paths.LIBRARY_INDEX_FILE), { recursive: true });
  fs.writeFileSync(paths.LIBRARY_INDEX_FILE, '{ this is not json', 'utf8');
  const library = createLibrary({ paths, requestPublic: fakeRequest(async () => ({})) });
  const warnings = library.libraryWarnings();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /损坏/);
  const backups = fs.readdirSync(path.dirname(paths.LIBRARY_INDEX_FILE))
    .filter((name) => name.startsWith('index.json.corrupt-'));
  assert.equal(backups.length, 1, '损坏的索引应被备份');
  assert.equal(fs.readFileSync(path.join(path.dirname(paths.LIBRARY_INDEX_FILE), backups[0]), 'utf8'), '{ this is not json');
});

test('写入失败会抛错给前端，不会假装保存成功', async () => {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: fakeRequest(async () => ({ buffer: PDF_BYTES })) });
  /* 把索引文件变成一个目录：写不进去，writeJSON 必须返回 false 并抛错。 */
  fs.mkdirSync(paths.LIBRARY_INDEX_FILE, { recursive: true });
  await assert.rejects(
    () => library.importDocument({ kind: 'arxiv', url: '2301.12345' }),
    /无法保存文献索引/
  );
});

test('JSON 数据文件是原子写入：不会留下半个文件', () => {
  const paths = tempPaths();
  fs.mkdirSync(path.dirname(paths.LIBRARY_INDEX_FILE), { recursive: true });
  const file = paths.LIBRARY_INDEX_FILE;
  assert.equal(writeJSON(file, { docs: [{ id: 'a' }] }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { docs: [{ id: 'a' }] });
  /* 目录里不应残留临时文件。 */
  const leftovers = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, []);
});

test('批量清除划线：一次清空，笔记保留', async () => {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: fakeRequest(async () => ({ buffer: PDF_BYTES })) });
  const imported = await library.importDocument({ kind: 'arxiv', url: '2301.12345' });
  const docId = imported.doc.id;
  library.addHighlight(docId, { blockId: 'b1', quote: '第一处', color: 'yellow' });
  library.addHighlight(docId, { blockId: 'b2', quote: '第二处', color: 'green' });
  library.addNote(docId, { blockId: 'b1', body: '一条笔记' });

  const result = library.clearHighlights(docId);
  assert.equal(result.cleared, 2);
  const doc = library.getDoc(docId);
  assert.equal(doc.highlights.length, 0);
  assert.equal(doc.notes.length, 1, '笔记不应被一起清掉');

  /* 文献不存在时要报错，而不是静默清空别人的划线。 */
  assert.throws(() => library.clearHighlights('deadbeefdeadbeef'), /文献不存在/);
});

