'use strict';
/* 单篇 AI 问答：引用编号统一用段落块 id（[bN]），出处只返回真正被引用的段落，并带 docId。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createLibrary } = require('../lib/library.cjs');
const { createLibraryChat, extractCitedBlockIds } = require('../lib/library-chat.cjs');
const { createLibrarySearch } = require('../lib/library-search.cjs');

function tempPaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-chat-'));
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

function startModelServer(answer) {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received.push(JSON.parse(body || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: answer } }] }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, received, base: 'http://127.0.0.1:' + server.address().port });
    });
  });
}

async function setup(answer) {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: async () => ({ buffer: Buffer.from('%PDF-1.7\nx') }) });
  const imported = await library.importDocument({
    kind: 'pdf',
    pdfBase64: Buffer.from('%PDF-1.7\nx').toString('base64'),
    title: '测试文献',
    blocks: [
      { type: 'p', text: '第一段内容，讲的是背景。' },
      { type: 'p', text: '第二段内容，讲的是方法。' },
      { type: 'p', text: '第三段内容，讲的是结论。' }
    ]
  });
  const model = await startModelServer(answer);
  const config = {
    summaryProtocol: 'openai',
    summaryApiBase: model.base,
    summaryModel: 'test-model',
    summaryApiKey: 'k',
    upstreamProxy: ''
  };
  const chat = createLibraryChat({ config, library, search: { rank: () => [], invalidate() {} } });
  return { library, chat, model, docId: imported.doc.id };
}

test('引用编号解析：支持 b3 与 p3-b2', () => {
  assert.deepEqual(extractCitedBlockIds('见 [b3] 和 [b1]，还有 [p3-b2]。'), ['b3', 'b1', 'p3-b2']);
  assert.deepEqual(extractCitedBlockIds('没有引用'), []);
});

test('单篇问答：出处只包含被引用的段落，并且带 docId', async () => {
  const { chat, model, docId } = await setup('方法在第二段里说明 [b2]。');
  try {
    const result = await chat.askDocument({ docId, question: '方法是什么？' });
    assert.equal(result.sources.length, 1, '只应返回真正被引用的段落');
    assert.equal(result.sources[0].blockId, 'b2');
    assert.equal(result.sources[0].docId, docId, '出处必须带 docId，否则点了没反应');
    /* 提示词里用的是段落编号，不是 [S1]。 */
    const sent = model.received[0];
    const prompt = sent.messages.map((m) => m.content).join('\n');
    assert.match(prompt, /\[b1\]/);
    assert.doesNotMatch(prompt, /\[S1\]/);
    assert.match(sent.messages[0].content, /\[b3\]|段落编号/);
  } finally {
    model.server.close();
  }
});

test('单篇问答：没有引用时不再返回整篇段落当出处', async () => {
  const { chat, model, docId } = await setup('这段话没有引用任何编号。');
  try {
    const result = await chat.askDocument({ docId, question: '讲了什么？' });
    assert.deepEqual(result.sources, []);
  } finally {
    model.server.close();
  }
});

test('长文献：先在本文内检索再回答，不会只问到前面一部分', async () => {
  const paths = tempPaths();
  const library = createLibrary({ paths, requestPublic: async () => ({ buffer: Buffer.from('%PDF-1.7\nx') }) });
  /* 60 段、每段 800 字，远超 30000 字预算；关键内容在最后一段。 */
  const blocks = [];
  for (let i = 1; i <= 60; i += 1) {
    blocks.push({ type: 'p', text: '第 ' + i + ' 段：' + '铺垫内容。'.repeat(140) + (i === 60 ? '量子纠缠实验的关键结论是独特效应。' : '') });
  }
  const imported = await library.importDocument({
    kind: 'pdf',
    pdfBase64: Buffer.from('%PDF-1.7\nx').toString('base64'),
    title: '长文献',
    blocks
  });
  const model = await startModelServer('结论见 [b60]。');
  const search = createLibrarySearch({ library });
  const config = {
    summaryProtocol: 'openai',
    summaryApiBase: model.base,
    summaryModel: 'test-model',
    summaryApiKey: 'k',
    upstreamProxy: ''
  };
  const chat = createLibraryChat({ config, library, search });
  try {
    const result = await chat.askDocument({ docId: imported.doc.id, question: '量子纠缠实验的结论是什么？' });
    const prompt = model.received[0].messages.map((m) => m.content).join('\n');
    assert.match(prompt, /量子纠缠实验的关键结论/, '应检索到靠后的相关段落');
    assert.ok(result.retrieved > 0, '应走了检索路径');
    assert.equal(result.sources[0].blockId, 'b60');
    assert.equal(result.sources[0].docId, imported.doc.id);
  } finally {
    model.server.close();
  }
});
