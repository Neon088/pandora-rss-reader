'use strict';
/* Anthropic 协议：多模态内容（图片块）必须原样发出去。
   以前 callAnthropic 用 String(m.content) 把内容数组变成了 "[object Object]"，
   OCR 在 Anthropic 协议下永远收不到图片。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { callAnthropic, normalizeAnthropicContent } = require('../lib/net/anthropic.cjs');

function startServer() {
  return new Promise((resolve) => {
    const received = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        received.push({ url: req.url, body: JSON.parse(body || '{}') });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: [{ type: 'text', text: '识别完成' }] }));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, received, base: 'http://127.0.0.1:' + port });
    });
  });
}

test('content 是数组时原样透传（图片块不会变成 [object Object]）', () => {
  const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }];
  assert.deepEqual(normalizeAnthropicContent(content), content);
  assert.equal(normalizeAnthropicContent('你好'), '你好');
  assert.equal(normalizeAnthropicContent(undefined), '');
});

test('callAnthropic 真的把图片块发到了请求体里', async () => {
  const { server, received, base } = await startServer();
  try {
    const text = await callAnthropic({
      base,
      apiKey: 'test-key',
      model: 'claude-test',
      system: '你是 OCR 助手',
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
          { type: 'text', text: '请识别这一页（第 1 页）的全部文字。' }
        ]
      }],
      label: 'OCR 接口'
    });
    assert.equal(text, '识别完成');
    assert.equal(received.length, 1);
    const body = received[0].body;
    assert.ok(Array.isArray(body.messages[0].content), 'content 应保持为数组');
    const image = body.messages[0].content.find((part) => part.type === 'image');
    assert.ok(image, '请求体里应有 type:image 的块');
    assert.equal(image.source.data, 'AAA');
    assert.match(received[0].url, /\/v1\/messages$/);
  } finally {
    server.close();
  }
});
