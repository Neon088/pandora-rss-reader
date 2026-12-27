'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolvePaths } = require('../lib/data-files.cjs');
const { createLibrary } = require('../lib/library.cjs');
const { createStandaloneServer } = require('../lib/standalone-server.cjs');
const backup = require('../lib/backup.cjs');

test('文献阅读工作流通过 HTTP 保存、查询和备份', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-workflow-'));
  const paths = resolvePaths(temp, { PANDORA_RSS_DATA_DIR: temp });
  const library = createLibrary({ paths });
  const reader = {
    getConfig: () => ({}),
    libraryList: library.listDocs, libraryGet: library.getDoc,
    libraryImport: library.importDocument, libraryAddNote: library.addNote,
    libraryAddHighlight: library.addHighlight, libraryAnnotations: library.listAnnotations,
    libraryUpdateReadingStatus: library.updateReadingStatus,
    backupExport: (res) => backup.writeBackupStream(temp, res),
    backupInspect: (req) => backup.receiveBackup(temp, req, false), backupStage: (req) => backup.receiveBackup(temp, req, true)
  };
  const server = createStandaloneServer(reader, path.join(__dirname, '..', 'public'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(route, body) {
    const response = await fetch(base + '/api/' + route, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const json = await response.json();
    assert.equal(response.status, 200, JSON.stringify(json));
    return json;
  }
  try {
    const imported = await request('library/import', {
      kind: 'web', title: '测试文章', blocks: [{ text: '完整正文', page: 12 }]
    });
    const id = imported.doc.id;
    await request('library/status', { docId: id, status: 'read', opened: true });
    await request('library/note', { docId: id, note: { blockId: 'b1', body: '阅读笔记' } });
    const { items } = await request('library/annotations');
    assert.equal(items[0].body, '阅读笔记');
    assert.equal(items[0].page, 12);
    assert.equal((await request('library')).docs[0].readingStatus, 'read');
    const snapshot = Buffer.from(await (await fetch(base + '/api/backup/export')).arrayBuffer());
    const upload = async (route) => (await fetch(base + '/api/' + route, { method: 'POST', body: snapshot })).json();
    const { info } = await upload('backup/inspect');
    assert.ok(info.files > 0);
    await upload('backup/stage');
    assert.ok(fs.existsSync(temp + '.restore-staging'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
    fs.rmSync(temp + '.restore-staging', { recursive: true, force: true });
  }
});
