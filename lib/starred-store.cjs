'use strict';
/* 收藏快照：订阅源只保留最近的条目，收藏时把内容另存一份，滚掉后仍能打开。 */
const { readJSON, writeJSON } = require('./data-files.cjs');

const MAX_FIELD = 200 * 1024;

function createStarredStore(FILE, { findItem, stubItem = () => null }) {
  let items = readJSON(FILE, null);
  if (!items || typeof items !== 'object' || Array.isArray(items)) items = {};
  const persist = () => { if (!writeJSON(FILE, items)) throw new Error('无法保存收藏内容'); };

  function trim(item) {
    const out = {};
    for (const [key, value] of Object.entries(item)) {
      out[key] = typeof value === 'string' ? value.slice(0, MAX_FIELD) : value;
    }
    return out;
  }
  /* 按收藏键同步：新收藏的从缓存里取内容，取消收藏的删掉。 */
  function sync(starredKeys) {
    const wanted = new Set(starredKeys);
    let changed = false;
    for (const key of Object.keys(items)) {
      if (!wanted.has(key)) { delete items[key]; changed = true; }
    }
    for (const key of wanted) {
      if (items[key] && !items[key].stub) continue;
      const found = findItem(key) || (items[key] ? null : stubItem(key, wanted));
      if (!found) continue;
      items[key] = { ...trim(found), itemKey: key, savedAt: Date.now() };
      changed = true;
    }
    if (changed) persist();
  }
  function setArticle(url, article) {
    let changed = false;
    for (const item of Object.values(items)) {
      if (item.url !== url || item.article) continue;
      item.article = article; changed = true;
      if (item.stub && article.title) item.title = String(article.title).slice(0, 500);
    }
    if (changed) persist();
  }
  function getArticle(url) {
    return Object.values(items).find((item) => item.url === url && item.article)?.article || null;
  }
  const list = () => Object.values(items).sort((a, b) => b.savedAt - a.savedAt).map(({ article, ...item }) => item);
  const missingArticles = () => Object.values(items).filter((item) => item.url && !item.article).map((item) => item.url);

  return { sync, list, setArticle, getArticle, missingArticles };
}

module.exports = { createStarredStore };
