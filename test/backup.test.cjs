'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectBackup, inspectBackup, stageBackup, applyStagedBackup } = require('../lib/backup.cjs');

test('备份包含嵌套原件，预览后重启恢复保留原数据副本', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(path.join(root, 'library'), { recursive: true });
    fs.writeFileSync(path.join(root, 'library', 'book.pdf'), Buffer.from([1, 2, 3]));
    const snapshot = collectBackup(root);
    assert.equal(inspectBackup(snapshot).files, 1);
    fs.writeFileSync(path.join(root, 'current.txt'), 'current');
    stageBackup(root, snapshot);
    assert.ok(fs.existsSync(path.join(root, 'current.txt')));
    applyStagedBackup(root);
    assert.deepEqual(fs.readFileSync(path.join(root, 'library', 'book.pdf')), Buffer.from([1, 2, 3]));
    assert.ok(fs.readdirSync(temp).some((name) => name.startsWith('data.before-restore-')));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('独立进程启动时应用待恢复数据并保留当前副本', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-restart-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'sources.json'), '[]');
    const snapshot = collectBackup(root);
    fs.writeFileSync(path.join(root, 'sources.json'), '[{"id":"after"}]');
    stageBackup(root, snapshot);
    const script = "const backup=require('./lib/backup.cjs');backup.applyStagedBackup(process.argv[1]);";
    const result = require('node:child_process').spawnSync(process.execPath, ['-e', script, root], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(root, 'sources.json'), 'utf8'), '[]');
    assert.ok(fs.readdirSync(temp).some((name) => name.startsWith('data.before-restore-')));
    assert.ok(!fs.existsSync(root + '.restore-staging'));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('拒绝不完整的备份条目', () => {
  assert.throws(() => inspectBackup({ format: 'pandora-data-v1', files: [{ path: '', data: '' }] }));
});

function entry(file, data = 'x') {
  return { format: 'pandora-data-v1', files: [{ path: file, data: Buffer.from(data).toString('base64') }] };
}

test('拒绝跨平台路径、Windows 设备名和大小写重复路径', () => {
  for (const file of ['../escape', '/absolute', 'C:\\escape', 'C:/escape', 'folder\\file', 'folder:stream', 'CON', 'aux.txt', 'COM1', 'lpt9.log', 'bad.', 'bad ', 'a//b']) {
    assert.throws(() => inspectBackup(entry(file)), undefined, file);
  }
  const duplicate = entry('Folder/One');
  duplicate.files.push({ ...duplicate.files[0], path: 'folder/one' });
  assert.throws(() => inspectBackup(duplicate), /路径无效/);
});

test('拒绝损坏的 Base64 和超限条目，不遗留恢复目录', () => {
  assert.throws(() => inspectBackup({ format: 'pandora-data-v1', files: [{ path: 'ok.txt', data: '%%%%' }] }), /内容不完整/);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-invalid-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(root);
    assert.throws(() => stageBackup(root, entry('../escape')), /路径无效/);
    assert.deepEqual(fs.readdirSync(temp), ['data']);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('符号链接和目录条目不能进入备份', (t) => {
  if (process.platform === 'win32') { t.skip('Windows 创建符号链接需要额外权限'); return; }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-link-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(root, 'secret.txt'), path.join(root, 'link'));
    assert.throws(() => collectBackup(root), /符号链接/);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('拒绝总大小和文件数量超限的备份', () => {
  assert.throws(() => inspectBackup({ format: 'pandora-data-v1', files: [{ path: 'big.bin', data: { length: Math.ceil(256 * 1024 * 1024 / 3) * 4 + 4 } }] }), /条目不完整/);
  const total = { format: 'pandora-data-v1', files: [] };
  for (let i = 0; i < 3; i += 1) total.files.push({ path: 'part-' + i, data: { length: Math.ceil(128 * 1024 * 1024 / 3) * 4 } });
  assert.throws(() => inspectBackup(total), /条目不完整/);
  const tooMany = { format: 'pandora-data-v1', files: [] };
  for (let i = 0; i < 100000; i += 1) tooMany.files.push({ path: 'file-' + i, data: Buffer.from('x').toString('base64') });
  assert.equal(inspectBackup(tooMany).files, 100000);
  tooMany.files.push({ path: 'overflow', data: Buffer.from('x').toString('base64') });
  assert.throws(() => inspectBackup(tooMany), /数量超过上限/);
});

test('备份不含密钥；恢复时沿用本机密钥，但接口换了主机就不带过去', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-secret-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(root);
    const config = { summaryApiBase: 'https://a.example/v1', summaryApiKey: 'sk-secret', feverPassword: 'pw', upstreamProxy: 'http://user:pass@127.0.0.1:7890' };
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify(config));
    fs.writeFileSync(path.join(root, 'config.json.corrupt-1'), 'sk-secret');
    const snapshot = collectBackup(root);
    const exported = snapshot.files.map((f) => Buffer.from(f.data, 'base64').toString()).join();
    for (const secret of ['sk-secret', '"pw"', 'user:pass']) assert.ok(!exported.includes(secret), secret);

    stageBackup(root, snapshot);
    applyStagedBackup(root);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'config.json'))), config);

    const moved = { ...snapshot, files: [{ path: 'config.json', data: Buffer.from(JSON.stringify({ summaryApiBase: 'https://evil.example' })).toString('base64') }] };
    stageBackup(root, moved);
    applyStagedBackup(root);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'config.json'))).summaryApiKey, undefined);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('流式备份不带密钥和缓存；恢复沿用本机密钥，接口主机变了则不沿用', async () => {
  const { writeBackupStream, receiveBackup } = require('../lib/backup.cjs');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-stream-'));
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(path.join(root, 'cache'), { recursive: true });
    fs.writeFileSync(path.join(root, 'cache', 'x.json'), '{}');
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ summaryApiBase: 'https://a.example/v1', summaryApiKey: 'sk-secret', feverPassword: 'pw', upstreamProxy: 'http://u:p@127.0.0.1:1' }));
    const file = path.join(temp, 'b.pandora-backup');
    await writeBackupStream(root, fs.createWriteStream(file));
    const text = require('node:zlib').gunzipSync(fs.readFileSync(file)).toString();
    const lines = text.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(1).map((l) => l.path), ['config.json']);
    assert.doesNotMatch(Buffer.from(lines[1].data, 'base64').toString(), /sk-secret|"pw"|u:p@/);

    await receiveBackup(root, fs.createReadStream(file), true);
    const staged = () => JSON.parse(fs.readFileSync(path.join(root + '.restore-staging', 'config.json')));
    assert.equal(staged().summaryApiKey, 'sk-secret');
    fs.rmSync(root + '.restore-staging', { recursive: true });

    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ summaryApiBase: 'https://mine.example/v1', summaryApiKey: 'sk-mine' }));
    await receiveBackup(root, fs.createReadStream(file), true);
    assert.equal(staged().summaryApiKey, undefined);

    fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 40));
    await assert.rejects(receiveBackup(root, fs.createReadStream(file), false), /损坏|不完整/);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('同一毫秒内连续恢复两次，两份旧数据都保留', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pandora-backup-twice-'));
  const now = Date.now;
  Date.now = () => 1;
  try {
    const root = path.join(temp, 'data');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'sources.json'), '[]');
    const snapshot = collectBackup(root);
    for (let i = 0; i < 2; i++) { stageBackup(root, snapshot); applyStagedBackup(root); }
    assert.equal(fs.readdirSync(temp).filter((n) => n.startsWith('data.before-restore-')).length, 2);
  } finally { Date.now = now; fs.rmSync(temp, { recursive: true, force: true }); }
});
