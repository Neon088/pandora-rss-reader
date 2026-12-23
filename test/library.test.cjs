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
