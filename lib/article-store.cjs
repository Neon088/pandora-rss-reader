'use strict';
/* 订阅文章的长期数据：history/YYYY-MM.json 记录出现过的条目，article-notes.json 存划线、笔记和问答。 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { readJSON, writeJSON } = require('./data-files.cjs');

const clip = (value, max) => String(value ?? '').slice(0, max);
const monthOf = (ts) => new Date(ts).toISOString().slice(0, 7);
const slim = (item) => ({
  itemKey: clip(item.itemKey, 2000), title: clip(item.title, 500), desc: clip(item.desc, 500), url: clip(item.url, 2000),
  date: clip(item.date, 40), sourceId: clip(item.sourceId, 100), sourceName: clip(item.sourceName, 200)
});

function createArticleStore(root) {
  const DIR = path.join(root, 'history');
  const NOTES = path.join(root, 'article-notes.json');
  const months = new Map();
  const files = () => { try { return fs.readdirSync(DIR).filter((n) => /^\d{4}-\d{2}\.json$/.test(n)).map((n) => n.slice(0, 7)).sort().reverse(); } catch { return []; } };
  const load = (month) => {
    if (!months.has(month)) months.set(month, readJSON(path.join(DIR, month + '.json'), null) || {});
    return months.get(month);
  };
  const save = (month) => {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, month + '.json');
    if (!Object.keys(load(month)).length) { try { fs.unlinkSync(file); } catch {} months.delete(month); return; }
    if (!writeJSON(file, load(month))) throw new Error('无法保存历史记录');
  };
  let seen = null;
  const seenKeys = () => seen || (seen = new Set(files().flatMap((m) => Object.keys(load(m)))));

  /* 只追加没见过的条目，按首次收录时间归月。 */
  function record(source, items, now = Date.now()) {
    const known = seenKeys();
    const touched = new Set();
    for (const item of items || []) {
      if (!item.itemKey || known.has(item.itemKey)) continue;
      const at = item.seenAt || now;
      const month = monthOf(at);
      load(month)[item.itemKey] = { ...slim({ ...item, sourceId: source.id, sourceName: source.name }), seenAt: at };
      known.add(item.itemKey);
      touched.add(month);
    }
    touched.forEach(save);
  }
  function query({ from = 0, to = Infinity, q = '', sourceId = '', offset = 0, limit = 200 } = {}) {
    const needle = String(q).trim().toLowerCase();
    const hit = [];
    for (const month of files()) {
      for (const item of Object.values(load(month))) {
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
      for (const [key, item] of Object.entries(data)) {
        if (item.seenAt < before) { delete data[key]; seen?.delete(key); removed++; }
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
    return entry;
  }
  return { record, query, clean, getNotes, changeNotes };
}

module.exports = { createArticleStore };
