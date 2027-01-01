'use strict';
/*
 * Local feed-catalog search — implemented independently for Pandora RSS Reader.
 *
 * Loads the bundled catalog once, builds a normalized search index, and answers
 * keyword queries entirely in-process (no network, no external service). The
 * design goal is the same as many local catalogs — normalize once, score prefix
 * matches above substring matches, tolerate a single typo — but this code was
 * written from scratch here and does not copy any AGPL-licensed implementation.
 */
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function nfkc(s) {
  try { return String(s || '').normalize('NFKC'); }
  catch { return String(s || ''); }
}

function normalize(s) {
  return nfkc(s).toLowerCase().replace(/[\s_\-/.]+/g, '').trim();
}

/* Bounded, single-edit tolerance for a single short token: one insert/delete/
   substitute/transposition. Anchored at both ends (first+last char must match)
   to avoid wild false positives. Only used when the query is a lone 3–24 char
   token and no prefix/substring match was strong enough. */
function oneEditApart(a, b) {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length < 3 || b.length < 3) return false;
  if (a[0] !== b[0] || a[a.length - 1] !== b[b.length - 1]) return false;
  if (a.length === b.length) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        diff++;
        if (diff > 1) return false;
        if (i + 1 < a.length) {
          if (a[i] === b[i + 1] && a[i + 1] === b[i]) { i++; continue; }
        }
      }
    }
    return diff === 1;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) { i++; j++; }
    else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

function createCatalog(catalogPath) {
  let feeds = [];
  let loadError = null;
  let loaded = false;
  /* 目录（gzip 压缩）延迟到首次检索/预设调用时再加载，不拖慢启动。 */
  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    try {
      const raw = fs.readFileSync(catalogPath);
      const text = catalogPath.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
      const data = JSON.parse(text);
      feeds = Array.isArray(data?.feeds) ? data.feeds : [];
    } catch (e) {
      loadError = String(e?.message || e);
    }
  }

  /* Build a normalized haystack per feed: title + aliases + tags + category. */
  let index = [];
  let indexBuilt = false;
  function buildIndex() {
    ensureLoaded();
    if (indexBuilt) return;
    indexBuilt = true;
    index = feeds.map((f) => {
    const title = String(f.title || '');
    const normTitle = normalize(title);
    const extras = [];
    if (Array.isArray(f.aliases)) for (const a of f.aliases) extras.push(normalize(a));
    if (Array.isArray(f.tags)) for (const t of f.tags) extras.push(normalize(t));
    if (f.category) extras.push(normalize(f.category));
    if (f.platform) extras.push(normalize(f.platform));
    return { feed: f, normTitle, extras };
    });
  }

  function score(entry, tokens) {
    const title = entry.normTitle;
    const hay = title + ' ' + entry.extras.join(' ');
    let total = 0;
    for (const tok of tokens) {
      let best = 0;
      if (title === tok) best = 12;
      else if (title.startsWith(tok)) best = 8;
      else if (title.includes(tok)) best = 6;
      else if (hay.startsWith(tok)) best = 4;
      else if (hay.includes(tok)) best = 3;
      if (!best && entry.extras.some((x) => x === tok)) best = 5;
      if (!best && tokens.length === 1 && tok.length >= 3 && tok.length <= 24) {
        const words = [title, ...entry.extras];
        if (words.some((w) => w.length >= 3 && w.length <= 40 && oneEditApart(tok, w))) best = 1;
      }
      if (!best) return 0; /* every token must match somewhere */
      total += best;
    }
    return total;
  }

  /* Public: search(query, {category, language, limit, offset}). */
  function search(query, options = {}) {
    buildIndex();
    if (loadError) return { error: '目录数据加载失败：' + loadError, total: 0, items: [] };
    const q = nfkc(query || '').trim();
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 20));
    const offset = Math.max(0, Number(options.offset) || 0);
    const category = options.category ? normalize(options.category) : '';
    const language = options.language ? String(options.language) : '';
    const tokens = q ? normalize(q).split(/[\s,，]+/).filter(Boolean) : [];

    let pool = index;
    if (category) pool = pool.filter((e) => normalize(e.feed.category || '') === category);
    if (language) pool = pool.filter((e) => String(e.feed.language || '') === language);

    let matched;
    if (!tokens.length) {
      /* Empty query: return the curated/Chinese subset first, then by title. */
      matched = pool.slice().sort((a, b) => {
        const az = String(a.feed.language) === 'zh' ? 0 : 1;
        const bz = String(b.feed.language) === 'zh' ? 0 : 1;
        if (az !== bz) return az - bz;
        return String(a.feed.title).localeCompare(String(b.feed.title), 'zh');
      }).map((e) => ({ entry: e, s: 0 }));
    } else {
      matched = [];
      for (const entry of pool) {
        const s = score(entry, tokens);
        if (s > 0) matched.push({ entry, s });
      }
      matched.sort((a, b) => b.s - a.s || String(a.entry.feed.title).localeCompare(String(b.entry.feed.title), 'zh'));
    }

    const total = matched.length;
    const items = matched.slice(offset, offset + limit).map(({ entry }) => {
      const f = entry.feed;
      /* Every catalog url is already a complete, fetchable feed URL (RSSHub-generated
         ones included), so subscribe as a plain `rss` source — no local RSSHub needed. */
      const out = { id: String(f.id || ''), name: String(f.title || ''), url: String(f.url || ''), category: String(f.category || ''), type: 'rss' };
      if (f.language) out.language = String(f.language);
      if (f.platform) out.platform = String(f.platform);
      return out;
    });
    return { query: q, total, offset, limit, items };
  }

  function categories() {
    ensureLoaded();
    const map = new Map();
    for (const f of feeds) {
      const c = String(f.category || ' uncategorized');
      map.set(c, (map.get(c) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
  }

  function stats() {
    ensureLoaded();
    return { count: feeds.length, categories: categories().length, loadError };
  }

  return { search, categories, stats, get count() { ensureLoaded(); return feeds.length; } };
}

module.exports = { createCatalog };
