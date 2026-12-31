'use strict';
/* Portable application-data snapshots. Restoration is staged until next startup
   so live in-memory stores cannot overwrite restored files. */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const FORMAT_STREAM = 'pandora-data-v2';
const MAX_STREAM_BYTES = 4 * 1024 * 1024 * 1024;
/* 订阅缓存、浏览器数据、锁和临时/备份副本都不带走（其中可能含 Cookies 或密钥）。 */
const skipped = (relative) => relative === 'cache' || relative.startsWith('cache/')
  || relative === 'electron-profile' || relative.startsWith('electron-profile/')
  || /\.tmp$/.test(relative) || /\.lock$/.test(relative) || /\.bak$/i.test(relative)
  || /^config\.json\./i.test(relative);
const SECRET = /(apikey|secretkey|password|token)$/i;
const BASE_OF = { summaryApiKey: 'summaryApiBase', translationApiKey: 'translationApiBase', anthropicApiKey: 'anthropicApiBase', genericApiKey: 'genericApiBase', ocrApiKey: 'ocrApiBase' };
const parseJson = (buffer) => { try { return JSON.parse(buffer.toString('utf8')) || {}; } catch { return {}; } };

/* 导出时去掉密钥和代理里的账号密码。 */
function stripSecrets(buffer) {
  const config = parseJson(buffer);
  for (const key of Object.keys(config)) if (SECRET.test(key)) delete config[key];
  if (config.upstreamProxy) config.upstreamProxy = String(config.upstreamProxy).replace(/\/\/[^/@]*@/, '//');
  return Buffer.from(JSON.stringify(config, null, 2));
}

/* 恢复时沿用本机密钥，但接口主机变了就不沿用：别人给的备份不能把你的密钥引到他的地址。 */
function keepLocalSecrets(root, staged) {
  const target = path.join(staged, 'config.json');
  const local = path.join(root, 'config.json');
  if (!fs.existsSync(local)) return;
  if (!fs.existsSync(target)) { fs.copyFileSync(local, target); return; }
  const mine = parseJson(fs.readFileSync(local));
  const theirs = parseJson(fs.readFileSync(target));
  const host = (value) => { try { return new URL(String(value)).origin; } catch { return String(value || ''); } };
  for (const key of Object.keys(mine)) {
    if (!SECRET.test(key) || theirs[key] || !mine[key]) continue;
    const base = BASE_OF[key];
    if (!base || host(theirs[base]) === host(mine[base])) theirs[key] = mine[key];
  }
  const proxy = String(mine.upstreamProxy || '');
  if (proxy && proxy.replace(/\/\/[^/@]*@/, '//') === theirs.upstreamProxy) theirs.upstreamProxy = proxy;
  fs.writeFileSync(target, JSON.stringify(theirs, null, 2), { mode: 0o600 });
}

function listFiles(root) {
  const out = [];
  (function visit(dir, prefix) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      if (skipped(relative)) continue;
      if (entry.isSymbolicLink()) throw new Error('备份数据中包含符号链接，请先移除链接：' + entry.name);
      if (entry.isDirectory()) visit(path.join(dir, entry.name), relative);
      else if (entry.isFile()) out.push(relative);
    }
  })(root, '');
  validateBackupPaths(out);
  return out;
}

function readForBackup(root, relative) {
  const data = fs.readFileSync(path.join(root, ...relative.split('/')));
  return relative === 'config.json' ? stripSecrets(data) : data;
}

/* 一行一个文件，边读边压缩边发送，内存里同时只有一个文件。 */
async function writeBackupStream(root, destination) {
  const files = listFiles(root);
  function* lines() {
    yield JSON.stringify({ format: FORMAT_STREAM, createdAt: new Date().toISOString(), files: files.length }) + '\n';
    for (const relative of files) yield JSON.stringify({ path: relative, data: readForBackup(root, relative).toString('base64') }) + '\n';
  }
  await pipeline(Readable.from(lines()), zlib.createGzip(), destination);
}

/* 读流式备份；给了 dir 就同时写出文件。文件数对不上说明下载不完整。 */
async function readBackupStream(source, dir) {
  const gunzip = zlib.createGunzip();
  const feeding = pipeline(source, gunzip);
  feeding.catch(() => {});
  let header = null;
  let count = 0;
  let bytes = 0;
  const seen = new Set();
  try {
    for await (const line of readline.createInterface({ input: gunzip, crlfDelay: Infinity })) {
      const value = JSON.parse(line);
      if (!header) {
        if (value.format !== FORMAT_STREAM) throw new Error('备份格式不正确');
        header = value;
        continue;
      }
      validatePath(value.path);
      const key = value.path.toLowerCase();
      if (seen.has(key)) throw new Error('备份文件路径无效');
      seen.add(key);
      const content = Buffer.from(String(value.data), 'base64');
      bytes += content.length;
      count += 1;
      if (count > MAX_FILES || bytes > MAX_STREAM_BYTES) throw new Error('备份超过上限（4 GiB）');
      if (dir) {
        const dest = path.join(dir, ...value.path.split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content, { mode: 0o600, flag: 'wx' });
      }
    }
    await feeding;
  } catch (error) {
    throw /备份/.test(error.message) ? error : new Error('备份文件损坏或不完整');
  }
  if (!header || header.files !== count) throw new Error('备份文件损坏或不完整');
  return { files: count, bytes, createdAt: String(header.createdAt || '') };
}

/* 上传内容：gzip 开头是新格式，否则按旧版 JSON 备份处理。 */
async function receiveBackup(root, source, stage) {
  const pending = root + '.restore-staging';
  if (stage && fs.existsSync(pending)) throw new Error('已有待恢复数据，请先重启应用完成恢复');
  const upload = root + '.restore-upload-' + process.pid + '-' + Date.now();
  const preparing = upload + '-files';
  try {
    await pipeline(source, fs.createWriteStream(upload, { mode: 0o600 }));
    const head = Buffer.alloc(2);
    const fd = fs.openSync(upload, 'r');
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (head[0] !== 0x1f || head[1] !== 0x8b) {
      if (fs.statSync(upload).size > 512 * 1024 * 1024) throw new Error('旧格式备份超过 512 MiB');
      const legacy = JSON.parse(fs.readFileSync(upload, 'utf8'));
      return stage ? stageBackup(root, legacy) : inspectBackup(legacy);
    }
    if (!stage) return await readBackupStream(fs.createReadStream(upload));
    fs.mkdirSync(preparing);
    const info = await readBackupStream(fs.createReadStream(upload), preparing);
    keepLocalSecrets(root, preparing);
    fs.renameSync(preparing, pending);
    return info;
  } finally {
    fs.rmSync(upload, { force: true });
    fs.rmSync(preparing, { recursive: true, force: true });
  }
}
const FORMAT = 'pandora-data-v1';
const MAX_FILES = 100000;
/* Keep the complete JSON payload below the 512 MiB restore request cap. */
const MAX_BYTES = 256 * 1024 * 1024;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;
const BASE64_LENGTH = Math.ceil(MAX_BYTES / 3) * 4;

function validatePath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.startsWith('/') || value.endsWith('/')) {
    throw new Error('备份文件路径无效');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.length > 255 ||
    /[\\:\x00-\x1f<>|"?*]/.test(part) || /[. ]$/.test(part) || WINDOWS_RESERVED.test(part))) {
    throw new Error('备份文件路径无效');
  }
}

function validateBackupPaths(paths) {
  const seen = new Set();
  for (const value of paths) {
    validatePath(value);
    const key = value.toLowerCase();
    if (seen.has(key)) throw new Error('备份文件路径无效');
    seen.add(key);
  }
}

function collectBackup(root) {
  const files = [];
  let bytes = 0;
  function visit(dir, prefix) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('备份数据中包含符号链接，请先移除链接：' + entry.name);
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      if (skipped(relative)) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(absolute, relative);
      else if (entry.isFile()) {
        const stat = fs.statSync(absolute);
        bytes += stat.size;
        if (files.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('资料库超过当前 JSON 备份容量上限（256 MiB）');
        files.push({ path: relative, data: readForBackup(root, relative).toString('base64') });
      }
    }
  }
  visit(root, '');
  validateBackupPaths(files.map((file) => file.path));
  return { format: FORMAT, createdAt: new Date().toISOString(), files };
}

function inspectBackup(backup) {
  if (!backup || backup.format !== FORMAT || !Array.isArray(backup.files)) throw new Error('备份格式不正确');
  if (backup.files.length > MAX_FILES) throw new Error('备份文件数量超过上限');
  const seen = new Set();
  let entries = 0;
  let bytes = 0;
  for (const file of backup.files) {
    if (!file || typeof file.path !== 'string' || typeof file.data !== 'string') throw new Error('备份文件条目不完整');
    validatePath(file.path);
    const pathKey = file.path.toLowerCase();
    if (seen.has(pathKey)) throw new Error('备份文件路径无效');
    if (file.data.length > BASE64_LENGTH) throw new Error('备份总大小超过上限（256 MiB）');
    entries += 1;
    const content = Buffer.from(file.data, 'base64');
    if (content.toString('base64') !== file.data) throw new Error('备份文件内容不完整');
    bytes += content.length;
    if (bytes > MAX_BYTES) throw new Error('备份总大小超过上限（256 MiB）');
    seen.add(pathKey);
  }
  return { files: entries, bytes, createdAt: typeof backup.createdAt === 'string' ? backup.createdAt : '' };
}

function stageBackup(root, backup) {
  const info = inspectBackup(backup);
  const pending = root + '.restore-staging';
  if (fs.existsSync(pending)) throw new Error('已有待恢复数据，请先重启应用完成恢复');
  const preparing = root + '.restore-preparing-' + process.pid + '-' + Date.now();
  fs.mkdirSync(preparing, { recursive: false });
  try {
    for (const file of backup.files) {
      /* 旧备份可能含 electron-profile / 锁文件，Windows 上恢复会因文件占用失败。 */
      if (skipped(file.path)) continue;
      const dest = path.join(preparing, ...file.path.split('/'));
      if (!path.resolve(dest).startsWith(path.resolve(preparing) + path.sep)) throw new Error('备份文件路径无效');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(file.data, 'base64'), { mode: 0o600, flag: 'wx' });
    }
    keepLocalSecrets(root, preparing);
    fs.renameSync(preparing, pending);
  } catch (error) {
    fs.rmSync(preparing, { recursive: true, force: true });
    throw error;
  }
  return info;
}

function applyStagedBackup(root) {
  const pending = root + '.restore-staging';
  if (!fs.existsSync(pending)) return;
  /* 同一毫秒内恢复两次时名字会重复，重命名会失败：已存在就加序号。 */
  const stamp = root + '.before-restore-' + Date.now();
  let previous = stamp;
  for (let n = 1; fs.existsSync(previous); n++) previous = stamp + '-' + n;
  const exists = fs.existsSync(root);
  if (exists) fs.renameSync(root, previous);
  try { fs.renameSync(pending, root); }
  catch (error) {
    if (exists) fs.renameSync(previous, root);
    throw error;
  }
}

module.exports = { collectBackup, inspectBackup, stageBackup, applyStagedBackup, writeBackupStream, receiveBackup };
