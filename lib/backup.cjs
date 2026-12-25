'use strict';
/* Portable application-data snapshots. Restoration is staged until next startup
   so live in-memory stores cannot overwrite restored files. */
const fs = require('node:fs');
const path = require('node:path');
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
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(absolute, relative);
      else if (entry.isFile()) {
        const stat = fs.statSync(absolute);
        bytes += stat.size;
        if (files.length >= MAX_FILES || bytes > MAX_BYTES) throw new Error('资料库超过当前 JSON 备份容量上限（256 MiB）');
        files.push({ path: relative, data: fs.readFileSync(absolute).toString('base64') });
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
      const dest = path.join(preparing, ...file.path.split('/'));
      if (!path.resolve(dest).startsWith(path.resolve(preparing) + path.sep)) throw new Error('备份文件路径无效');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(file.data, 'base64'), { mode: 0o600, flag: 'wx' });
    }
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
  const previous = root + '.before-restore-' + Date.now();
  const exists = fs.existsSync(root);
  if (exists) fs.renameSync(root, previous);
  try { fs.renameSync(pending, root); }
  catch (error) {
    if (exists) fs.renameSync(previous, root);
    throw error;
  }
}

module.exports = { collectBackup, inspectBackup, stageBackup, applyStagedBackup };
