'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const zlib = require('zlib');
const { decodeBody, charsetFromContentType, charsetFromHtmlMeta, decompress } = require('../lib/net/decode.cjs');
const { createHttpClient } = require('../lib/net/request.cjs');

const GBK_BYTES = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]); // 你好

test('charset detection from HTTP header', () => {
  assert.equal(charsetFromContentType('text/html; charset=gb2312'), 'gb18030');
  assert.equal(charsetFromContentType('text/xml;charset="GBK"'), 'gb18030');
  assert.equal(charsetFromContentType('text/html; charset=utf-8'), 'utf-8');
  assert.equal(charsetFromContentType('text/html'), '');
});

test('charset detection from HTML meta', () => {
  assert.equal(charsetFromHtmlMeta(Buffer.from('<html><head><meta charset="gb2312"></head>')), 'gb18030');
  assert.equal(charsetFromHtmlMeta(Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=gbk">')), 'gb18030');
  assert.equal(charsetFromHtmlMeta(Buffer.from('<html><body>hello')), '');
});

test('decompress gzip / deflate / br', () => {
  const text = Buffer.from('hello world '.repeat(20));
  assert.equal(decompress(zlib.gzipSync(text), 'gzip').toString(), text.toString());
  assert.equal(decompress(zlib.deflateSync(text), 'deflate').toString(), text.toString());
  assert.equal(decompress(zlib.brotliCompressSync(text), 'br').toString(), text.toString());
  assert.equal(decompress(text, '').toString(), text.toString());
});

test('decodeBody: GBK page decodes Chinese instead of mojibake', () => {
  const html = Buffer.concat([Buffer.from('<html><head><meta charset="gbk"></head><body>'), GBK_BYTES, Buffer.from('</body></html>')]);
  const out = decodeBody(html, { 'content-type': 'text/html' }, {});
  assert.ok(out.includes('你好'), 'should decode 你好, got: ' + JSON.stringify(out.slice(0, 120)));
  assert.ok(!out.includes('\uFFFD'), 'no replacement characters');
});

test('decodeBody: gzip + GBK works end-to-end', () => {
  const html = Buffer.concat([Buffer.from('<meta charset="gb2312">'), GBK_BYTES]);
  const gz = zlib.gzipSync(html);
  const out = decodeBody(gz, { 'content-type': 'text/html; charset=gb2312', 'content-encoding': 'gzip' }, {});
  assert.ok(out.includes('你好'));
});

test('end-to-end: local HTTP server serves GBK, client decodes correctly', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=gb2312' });
    res.end(GBK_BYTES);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    /* Use request() (trusted endpoint path) with a local target and no upstream proxy. */
    const client = createHttpClient({ upstreamProxy: '', rsshubBase: '' });
    const text = await client.request('http://127.0.0.1:' + port + '/', {});
    assert.equal(text, '你好');
  } finally {
    server.close();
  }
});
