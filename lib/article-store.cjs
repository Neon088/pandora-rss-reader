'use strict';
/* 订阅文章的长期数据：history/YYYY-MM.jsonl 逐行追加出现过的条目，article-notes.json 存划线、笔记和问答。 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { readJSON, writeJSON, withFileLock } = require('./data-files.cjs');

const clip = (value, max) => String(value ?? '').slice(0, max);
const monthOf = (ts) => new Date(ts).toISOString().slice(0, 7);
const slim = (item) => ({
  itemKey: clip(item.itemKey, 2000), title: clip(item.title, 500), desc: clip(item.desc, 500), url: clip(item.url, 2000),
  date: clip(item.date, 40), sourceId: clip(item.sourceId, 100), sourceName: clip(item.sourceName, 200)
});

function createArticleStore(root) {
  const DIR = path.join(root, 'history');
  const NOTES = path.join(root, 'article-notes.json');
  const LOCK = path.join(root, '.history.lock');
  const months = new Map();
  const monthFile = (month) => path.join(DIR, month + '.jsonl');
  const legacyFile = (month) => path.join(DIR, month + '.json');
  const files = () => {
    try {
      return fs.readdirSync(DIR)
        .filter((n) => /^\d{4}-\d{2}\.(jsonl|json)$/.test(n))
        .map((n) => n.slice(0, 7))
        .sort()
        .reverse();
    } catch { return []; }
  };
  const readLines = (file) => {
    const out = new Map();
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item && item.itemKey) out.set(item.itemKey, item);
      } catch {}
    }
    return out;
  };
  /* 旧版整月 .json 在首次读取时转成 .jsonl，原文件改名 .bak 保留。 */
  const migrateLegacy = (month) => {
    const oldFile = legacyFile(month);
    if (!fs.existsSync(oldFile)) return;
    const old = readJSON(oldFile, null);
    const data = old && typeof old === 'object' && !Array.isArray(old) ? old : {};
    const lines = Object.values(data).filter((x) => x && x.itemKey).map((x) => JSON.stringify(x));
    if (lines.length) fs.writeFileSync(monthFile(month), lines.join('\n') + '\n', { mode: 0o600 });
    try { fs.renameSync(oldFile, oldFile + '.bak'); } catch {}
  };
  const load = (month) => {
    if (!months.has(month)) {
      migrateLegacy(month);
      const file = monthFile(month);
      months.set(month, fs.existsSync(file) ? readLines(file) : new Map());
    }
    return months.get(month);
  };
  const save = (month) => {
    const data = load(month);
    if (!data.size) { try { fs.unlinkSync(monthFile(month)); } catch {} months.delete(month); return; }
    fs.mkdirSync(DIR, { recursive: true });
    const lines = Array.from(data.values()).map((item) => JSON.stringify(item));
    const file = monthFile(month);
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, file);
  };
  let seen = null;
  const seenKeys = () => seen || (seen = new Set(files().flatMap((m) => load(m).keys())));

  /* 只追加没见过的条目，按首次收录时间归月；一行一条，不再整月重写。 */
  function record(source, items, now = Date.now()) {
    const known = seenKeys();
    const appended = new Map();
    for (const item of items || []) {
      if (!item.itemKey || known.has(item.itemKey)) continue;
      const at = item.seenAt || now;
      const month = monthOf(at);
      const entry = { ...slim({ ...item, sourceId: source.id, sourceName: source.name }), seenAt: at };
      if (!appended.has(month)) appended.set(month, []);
      appended.get(month).push(entry);
      known.add(item.itemKey);
      load(month).set(item.itemKey, entry);
    }
    if (!appended.size) return;
    withFileLock(LOCK, () => {
      fs.mkdirSync(DIR, { recursive: true });
      for (const [month, entries] of appended) {
        fs.appendFileSync(monthFile(month), entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
      }
    });
  }
  function query({ from = 0, to = Infinity, q = '', sourceId = '', offset = 0, limit = 200 } = {}) {
    const needle = String(q).trim().toLowerCase();
    const hit = [];
    for (const month of files()) {
      for (const item of load(month).values()) {
        if (item.seenAt < from || item.seenAt > to) continue;
        if (sourceId && item.sourceId !== sourceId) continue;
        if (needle && !(item.title + ' ' + item.desc).toLowerCase().includes(needle)) continue;
        hit.push(item);
      }
    }
    hit.sort((a, b) => b.seenAt - a.seenAt);
    return { total: hit.length, items: hit.slice(offset, offset + limit) };
  }
  /* 清理早于 before 的记录。收藏内容和划线笔记另存，不受影响。 */
  function clean(before) {
    let removed = 0;
    for (const month of files()) {
      const data = load(month);
      for (const [key, item] of Array.from(data.entries())) {
        if (item.seenAt < before) { data.delete(key); seen?.delete(key); removed++; }
      }
      save(month);
    }
    return removed;
  }

  let notes = null;
  const allNotes = () => notes || (notes = readJSON(NOTES, null) || {});
  const empty = () => ({ highlights: [], notes: [], qa: [] });
  const getNotes = (key) => allNotes()[key] || empty();
  function changeNotes(key, item, kind, data, removeId) {
    if (!key || !['highlights', 'notes', 'qa'].includes(kind)) throw Object.assign(new Error('参数无效'), { status: 400 });
    withFileLock(NOTES, () => {
      const fresh = readJSON(NOTES, null);
      if (fresh && typeof fresh === 'object') notes = fresh;
      const entry = allNotes()[key] || { ...empty(), item: slim({ ...item, itemKey: key }) };
      if (removeId) entry[kind] = entry[kind].filter((x) => x.id !== removeId);
      else {
        entry[kind] = [...entry[kind], {
          id: randomUUID(), createdAt: Date.now(), quote: clip(data?.quote, 2000), color: clip(data?.color, 20),
          body: clip(data?.body, 4000), question: clip(data?.question, 4000), answer: clip(data?.answer, 20000)
        }].slice(-200);
      }
      allNotes()[key] = entry;
      if (!writeJSON(NOTES, allNotes())) throw new Error('无法保存标注');
    });
    return allNotes()[key];
  }
  return { record, query, clean, getNotes, changeNotes };
}

module.exports = { createArticleStore };
