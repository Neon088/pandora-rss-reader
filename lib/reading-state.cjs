'use strict';
/* Read / starred state shared by the UI and the agent tool, plus the "current item" hand-off. */
const { createHash } = require('crypto');
const { readJSON, writeJSON } = require('./data-files.cjs');
const { withFileLock } = require('./data-files.cjs');

/* 退出时一次性补写所有实例的未落盘增量；用集合代替每实例 process.on('exit') 避免监听器超限。 */
const pendingFlushers = new Set();
process.on('exit', () => {
  for (const flush of pendingFlushers) { try { flush(); } catch {} }
});

const READING_STATE_LIMIT = 50000;
const READING_STATE_PRUNE_PER_SOURCE = 500;
function getItemStateKey(sourceId, item) {
  const rawKey = [item?.id, item?.url, item?.title]
    .map((value) => String(value ?? '').trim())
    .find(Boolean) || '';
  if (!rawKey) return '';
  const sid = String(sourceId ?? '');
  const key = 'v2:' + JSON.stringify([sid, rawKey]);
  if (key.length <= 2048) return key;
  /* Keys longer than the 2048 cap used to be sliced mid-JSON, so readKeySource() could not parse
     them and the entry could never be attributed to a source or pruned. Hash the oversized raw id
     instead: the stored value stays short, is still valid JSON, and remains source-scoped. */
  return ('v2:' + JSON.stringify([sid, 'sha256:' + createHash('sha256').update(rawKey).digest('hex')])).slice(0, 2048);
}
function readKeySource(key) {
  try {
    const parsed = JSON.parse(String(key).slice(3));
    return Array.isArray(parsed) ? String(parsed[0] ?? '') : '';
  } catch { return ''; }
}

function createReadingState(READING_STATE_FILE) {
  /* State is capped, so prune the oldest entries of a deleted source before writing the new source list:
     otherwise a removed feed would keep occupying the cap forever and push out live entries. */
  function pruneReadingStateForSource(sourceId) {
    const id = String(sourceId ?? '');
    if (!id) return { read: 0, starred: 0 };
    const counts = { read: 0, starred: 0 };
    const pruned = { read: [], starred: [] };
    for (const kind of ['read', 'starred']) {
      const before = readingState[kind].slice();
      const kept = before.filter((key) => {
        const hit = readKeySource(key) === id;
        if (hit) counts[kind] += 1;
        return !hit;
      });
      pruned[kind] = before.filter((key) => readKeySource(key) === id);
      readingState[kind] = kept;
    }
    if (counts.read || counts.starred) {
      readingState.initialized = true;
      for (const kind of ['read', 'starred']) {
        if (!counts[kind]) continue;
        const disk = readJSON(READING_STATE_FILE, null);
        const all = Array.from(new Set([...(disk?.[kind] || []), ...pruned[kind]]));
        const removed = all.filter((key) => readKeySource(key) === id);
        if (removed.length) pendingOps.push({ kind, enabled: false, keys: removed });
      }
      try { schedulePersist(true); } catch {}
    }
    return counts;
  }
  const savedReadingState = readJSON(READING_STATE_FILE, null);
  let readingState = {
    initialized: savedReadingState?.initialized === true,
    /* Legacy bare keys (pre-v2) sat first in the array; keep them instead of silently dropping
       older history on load — the page migrates them to source-scoped keys on first render. */
    read: Array.isArray(savedReadingState?.read) ? Array.from(new Set(savedReadingState.read.map((key) => String(key ?? '')).filter(Boolean))).slice(-READING_STATE_LIMIT) : [],
    starred: Array.isArray(savedReadingState?.starred) ? Array.from(new Set(savedReadingState.starred.map((key) => String(key ?? '')).filter(Boolean))).slice(-READING_STATE_LIMIT) : []
  };
  let currentItem = null;
  /* 写盘合并约 1 秒一次；每次只把增量操作应用到磁盘最新内容，避免多进程互相覆盖。
     收藏状态立即写盘，退出时补写所有未落盘的增量。 */
  let pendingOps = [];
  let pendingImport = null;
  let persistTimer = null;
  function setCurrentItem(item) {
    if (!item || typeof item !== 'object') { currentItem = null; return null; }
    const serialized = JSON.stringify(item);
    if (Buffer.byteLength(serialized, 'utf8') > 512 * 1024) throw new Error('当前文章内容过大，无法传给 AI 对话');
    currentItem = JSON.parse(serialized);
    return currentItem;
  }
  function getCurrentItem() { return currentItem ? JSON.parse(JSON.stringify(currentItem)) : null; }
  function applyOp(state, op) {
    const values = new Set(state[op.kind]);
    for (const key of op.keys) op.enabled ? values.add(key) : values.delete(key);
    let next = Array.from(values);
    if (next.length > READING_STATE_LIMIT) next = next.slice(-READING_STATE_LIMIT);
    state[op.kind] = next;
  }
  function flushReadingState() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (!pendingOps.length && !pendingImport) return;
    const ops = pendingOps;
    const imported = pendingImport;
    pendingOps = [];
    pendingImport = null;
    try {
      withFileLock(READING_STATE_FILE, () => {
        const disk = readJSON(READING_STATE_FILE, null);
        let state = {
          initialized: disk?.initialized === true,
          read: Array.isArray(disk?.read) ? disk.read.map(String) : [],
          starred: Array.isArray(disk?.starred) ? disk.starred.map(String) : []
        };
        if (imported) {
          state.read = imported.read.slice();
          state.starred = imported.starred.slice();
          state.initialized = true;
        } else {
          for (const op of ops) applyOp(state, op);
          if (ops.length) state.initialized = true;
        }
        if (!writeJSON(READING_STATE_FILE, state)) throw new Error('无法保存 RSS 阅读状态');
        readingState = state;
      });
    } catch (error) {
      /* 写盘失败时把增量放回队列，避免静默丢状态。 */
      pendingOps = ops.concat(pendingOps);
      if (imported && !pendingImport) pendingImport = imported;
      throw error;
    }
  }
  function schedulePersist(immediate = false) {
    if (immediate) return flushReadingState();
    if (!persistTimer) {
      persistTimer = setTimeout(() => { persistTimer = null; try { flushReadingState(); } catch (error) { console.warn('[reading-state] ' + error.message); } }, 1000);
      if (persistTimer.unref) persistTimer.unref();
    }
  }
  function markItemsState(kind, keys, enabled) {
    if (kind !== 'read' && kind !== 'starred') throw new Error('未知阅读状态类型');
    if (!Array.isArray(keys) || keys.length > 5000) throw Object.assign(new Error('文章列表无效或一次最多更新 5000 篇'), { status: 400, code: 'TOO_MANY_KEYS' });
    const normalized = Array.from(new Set(keys.map((key) => String(key ?? '').trim().slice(0, 2048)).filter(Boolean)));
    const values = new Set(readingState[kind]);
    normalized.forEach((key) => enabled ? values.add(key) : values.delete(key));
    if (kind === 'starred' && !enabled) {
      for (const key of normalized) {
        if (!key.startsWith('v2:')) continue;
        try { values.delete(String(JSON.parse(key.slice(3))[1])); } catch {}
      }
    }
    let next = Array.from(values);
    if (next.length > READING_STATE_LIMIT) {
      /* Drop the oldest entries of the *current* source first, then the oldest globally, so one
         very large feed can't evict every other source's history. */
      const incoming = new Set(normalized);
      const sourceOf = new Map();
      for (const key of normalized) sourceOf.set(key, readKeySource(key));
      const hotSources = new Set(sourceOf.values());
      const droppable = [];
      const keptOthers = [];
      const keptHot = [];
      for (const key of next) {
        if (incoming.has(key)) { keptOthers.push(key); continue; }
        if (hotSources.has(readKeySource(key))) droppable.push(key); else keptOthers.push(key);
      }
      const overflow = next.length - READING_STATE_LIMIT;
      const trimmedHot = droppable.slice(overflow);
      next = keptOthers.concat(trimmedHot);
      if (next.length > READING_STATE_LIMIT) next = next.slice(-READING_STATE_LIMIT);
    }
    readingState[kind] = next;
    readingState.initialized = true;
    pendingOps.push({ kind, enabled, keys: normalized });
    schedulePersist(kind === 'starred');
    return getReadingState();
  }
  function markItemState(kind, key, enabled) {
    const itemKey = String(key ?? '').trim().slice(0, 2048);
    if (!itemKey) throw new Error('文章标识不能为空');
    return markItemsState(kind, [itemKey], enabled);
  }
  function importReadingState(payload) {
    if (readingState.initialized) return { imported: false, state: getReadingState() };
    const bounded = (value) => Array.isArray(value) ? Array.from(new Set(value.map((x) => String(x).slice(0, 2048)).filter(Boolean))).slice(-50000) : [];
    readingState.read = bounded(payload?.read);
    readingState.starred = bounded(payload?.starred);
    readingState.initialized = true;
    pendingImport = { read: readingState.read.slice(), starred: readingState.starred.slice() };
    schedulePersist(true);
    return { imported: true, state: getReadingState() };
  }
  function getReadingState() {
    return { initialized: readingState.initialized, read: readingState.read.slice(), starred: readingState.starred.slice() };
  }
  pendingFlushers.add(flushReadingState);
  return { getItemStateKey, readKeySource, pruneReadingStateForSource, setCurrentItem, getCurrentItem, markItemsState, markItemState, importReadingState, getReadingState, flushReadingState };
}

module.exports = { createReadingState, getItemStateKey, readKeySource, READING_STATE_LIMIT, READING_STATE_PRUNE_PER_SOURCE };
