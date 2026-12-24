'use strict';
/* Per-source feed cache: in-memory Map plus JSON files under <data>/cache. */
const fs = require('fs');
const path = require('path');
const { readJSON } = require('./data-files.cjs');

function createFeedCache(CACHE_DIR) {
  /* ---------------- cache helpers ---------------- */
  const cache = new Map();
  function cacheFile(id) {
    return path.join(CACHE_DIR, String(id).replace(/[^a-z0-9_-]/gi, '_') + '.json');
  }
  function readDisk(id) {
    const j = readJSON(cacheFile(id), null);
    return j && j.ts && j.data && j.data.items ? j : null;
  }
  function writeDisk(id, data) {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(cacheFile(id), JSON.stringify({ ts: Date.now(), data }), 'utf8');
    } catch (e) {}
  }
  function dropCache(id) {
    cache.delete(id);
    try { fs.unlinkSync(cacheFile(id)); } catch (e) {}
  }
  /* 让缓存过期但保留内容：下次读取会重新抓取，历史条目还在。 */
  function expire(file) {
    try {
      const j = readJSON(file, null);
      if (j?.data?.items) fs.writeFileSync(file, JSON.stringify({ ts: 1, data: j.data }), 'utf8');
    } catch (e) {}
  }
  function expireCache(id) {
    cache.delete(id);
    expire(cacheFile(id));
  }
  function clearAllCache() {
    cache.clear();
    try {
      for (const f of fs.readdirSync(CACHE_DIR)) {
        if (f.endsWith('.json')) expire(path.join(CACHE_DIR, f));
      }
    } catch (e) {}
  }
  function cacheFileCount() {
    try { return fs.readdirSync(CACHE_DIR).filter(f => f.endsWith('.json')).length; }
    catch (e) { return 0; }
  }
  return { cache, cacheFile, readDisk, writeDisk, dropCache, expireCache, clearAllCache, cacheFileCount };
}

module.exports = { createFeedCache };
