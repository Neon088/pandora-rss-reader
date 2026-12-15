'use strict';
/* Subscription list, per-source loading (dedup, TTL cache, stale fallback, background retry). */
const { URL } = require('url');
const { readJSON, writeJSON } = require('./data-files.cjs');
const { assertPublicHttpTarget, isPrivateLiteral } = require('./net/ssrf.cjs');
const { parseFeed } = require('./feed-parse.cjs');
const { isHackerNewsFeed } = require('./fetchers.cjs');

function createSourceManager(deps) {
  const { paths, config, feedCache, fetchers, requestPublic, applyGlossary, readingState } = deps;
  const { SOURCES_FILE, DEFAULT_SOURCES_FILE, GITHUB_FALLBACK, HELLOGITHUB_FALLBACK, FOLDERS_FILE } = paths;
  const { cache, readDisk, writeDisk, dropCache } = feedCache;
  const { fetchGithubTrending, fetchHelloGitHub, fetchHelloGitHubHome, enrichHackerNewsItems } = fetchers;
  const { getItemStateKey, pruneReadingStateForSource } = readingState;

  /* User data first, then the packaged defaults. The defaults are only copied into the data dir when the
     user changes the list, so an untouched install keeps picking up updated defaults. */
  let sources = readJSON(SOURCES_FILE, null);
  if (!Array.isArray(sources)) sources = readJSON(DEFAULT_SOURCES_FILE, null);
  if (!Array.isArray(sources)) {
    sources = [
      { id: 'gh-daily', name: 'GitHub 今日趋势', type: 'github', path: '/trending?since=daily', icon: 'G', color: '#CC785C' },
      { id: 'gh-weekly', name: 'GitHub 本周趋势', type: 'github', path: '/trending?since=weekly', icon: 'G', color: '#CC785C' },
      { id: 'hg-volume', name: 'HelloGitHub 月刊', type: 'hellogithub', path: '', icon: 'H', color: '#e0526b' },
      { id: 'hg-home', name: 'HelloGitHub 开源精选', type: 'hellogithub-home', path: '', pages: 2, icon: 'H', color: '#e0526b' },
      { id: 'hn-top', name: 'Hacker News 今日', type: 'rss', url: 'https://news.ycombinator.com/rss', icon: 'Y', color: '#ff7500' }
    ];
    writeJSON(SOURCES_FILE, sources);
  }

  /* ---------------- fallbacks ---------------- */
  function readGithubFallback(src) {
    const j = readJSON(GITHUB_FALLBACK, null);
    if (!j || !j.items || !j.items.length) return null;
    return { source: { id: src.id, name: src.name, type: src.type }, items: j.items, updatedAt: j.updatedAt };
  }
  function readHelloGitHubFallback(src) {
    const j = readJSON(HELLOGITHUB_FALLBACK, null);
    if (!j || !j.items || !j.items.length) return null;
    return { source: { id: src.id, name: src.name, type: src.type }, items: j.items, updatedAt: j.updatedAt };
  }
  // Stale data is returned immediately, then the upstream is retried in the background.
  // This runs in plugin mode too: the Host lives as long as DSH, and the timer is cleared on disposal.
  const bgPending = new Set();
  const bgTimers = new Set();
  const BG_RETRY_DELAY = 30000;
  function scheduleBackgroundRefresh(src) {
    if (!src || bgPending.has(src.id)) return;
    bgPending.add(src.id);
    const timer = setTimeout(async () => {
      bgTimers.delete(timer);
      try {
        const d = await fetchSource(src);
        cache.set(src.id, { ts: Date.now(), data: d });
        writeDisk(src.id, d);
      } catch (e) {}
      finally { bgPending.delete(src.id); }
    }, BG_RETRY_DELAY);
    if (typeof timer.unref === 'function') timer.unref();
    bgTimers.add(timer);
  }
  function cancelBackgroundRefreshes() {
    for (const timer of bgTimers) clearTimeout(timer);
    bgTimers.clear();
    bgPending.clear();
  }
  /* ---------------- source loading ---------------- */
  async function fetchSource(src) {
    let items;
    if (src.type === 'github') items = await fetchGithubTrending(src);
    else if (src.type === 'hellogithub') items = await fetchHelloGitHub(src);
    else if (src.type === 'hellogithub-home') items = await fetchHelloGitHubHome(src);
    else {
      let url;
      if (src.type === 'rsshub') url = config.rsshubBase.replace(/\/$/, '') + '/' + String(src.path || '').replace(/^\//, '');
      else url = src.url || src.path;
      if (!url) throw new Error('源没有配置地址');
      items = await parseFeed(await requestPublic(url));
      if (!items.length) throw new Error('未解析到条目（可能不是 RSS/Atom，或该站点拒绝了抓取）');
      if (src.type === 'rss' && isHackerNewsFeed(url)) items = await enrichHackerNewsItems(items);
    }
    return {
      source: { id: src.id, name: src.name, type: src.type },
      items: items.map((item) => ({ ...applyGlossary(item), itemKey: getItemStateKey(src.id, item) })),
      updatedAt: new Date().toISOString()
    };
  }
  async function loadSourceUnshared(src, force) {
    const key = src.id, ttl = config.cacheTTL || 300000;
    const hit = cache.get(key);
    if (!force && hit && Date.now() - hit.ts < ttl) return hit.data;
    const disk = readDisk(key);
    if (!force && disk && Date.now() - disk.ts < ttl) {
      cache.set(key, { ts: disk.ts, data: disk.data });
      return disk.data;
    }
    try {
      const data = await fetchSource(src);
      data.items = (data.items || []).map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(src.id, item) }));
      cache.set(key, { ts: Date.now(), data });
      writeDisk(key, data);
      return data;
    } catch (e) {
      let stale = hit || disk;
      if (!stale && (src.type === 'github' || src.type === 'hellogithub')) {
        const fb = src.type === 'hellogithub' ? readHelloGitHubFallback(src) : readGithubFallback(src);
        if (fb) {
          cache.set(key, { ts: Date.now() - ttl + 30000, data: fb });
          scheduleBackgroundRefresh(src);
          return Object.assign({}, fb, { warning: '抓取失败，显示内置快照', stale: true, fallback: true, items: fb.items.map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(src.id, item) })) });
        }
      }
      if (stale) {
        const d = stale.data || stale;
        scheduleBackgroundRefresh(src);
        /* Keep the original notice (e.g. "内置快照") and append the fetch error, so the reader can tell
           a bundled snapshot from an old cache instead of losing that distinction. */
        const previous = d.warning ? d.warning + '；' : '';
        return Object.assign({}, d, { warning: previous + '刷新失败：' + e.message, stale: true, items: (d.items || []).map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(src.id, item) })) });
      }
      throw e;
    }
  }
  const sourceLoads = new Map();
  async function loadSource(src, force = false) {
    const key = String(src.id);
    const current = sourceLoads.get(key);
    if (current) {
      if (!force || current.force) return current.promise;
      try { await current.promise; } catch {}
      return loadSource(src, force);
    }
    const promise = loadSourceUnshared(src, force);
    sourceLoads.set(key, { force: !!force, promise });
    try {
      return await promise;
    } finally {
      if (sourceLoads.get(key)?.promise === promise) sourceLoads.delete(key);
    }
  }
  async function addReaderSource(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const allowed = new Set(['github', 'hellogithub', 'hellogithub-home', 'rsshub', 'rss']);
    const type = String(b.type ?? '').trim();
    const name = String(b.name ?? '').trim();
    const invalid = message => Object.assign(new Error(message), { status: 400 });
    if (!name || !allowed.has(type)) throw invalid('需要有效的名称和订阅类型');
    const source = {
      id: 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      name: name.slice(0, 60), type,
      path: String(b.path ?? '').trim().slice(0, 1000),
      url: String(b.url ?? '').trim().slice(0, 2048),
      icon: String(b.icon ?? name[0]).slice(0, 8),
      color: String(b.color ?? '#CC785C').slice(0, 32)
    };
    if (b.pages !== undefined) {
      const pages = Number(b.pages);
      if (!Number.isFinite(pages)) throw invalid('pages 必须是有效数字');
      source.pages = Math.max(1, Math.min(5, Math.floor(pages)));
    }
    if (type === 'rss') {
      let feedUrl;
      try { feedUrl = new URL(source.url); } catch { throw invalid('RSS 地址必须是有效的 HTTP/HTTPS URL'); }
      if (!['http:', 'https:'].includes(feedUrl.protocol) || !feedUrl.hostname) throw invalid('RSS 地址只支持 HTTP/HTTPS');
      if (feedUrl.username || feedUrl.password) throw invalid('RSS 地址不能包含用户名或密码（如需认证请改用代理，或使用公开 feed）');
      if (/^\d+$/.test(feedUrl.hostname)) throw invalid('请使用标准 IPv4 地址格式');
      try { await assertPublicHttpTarget(feedUrl); } catch (error) { throw invalid(error.message); }
      source.url = feedUrl.href;
    }
    if ((type === 'rss' && !source.url) || (type === 'rsshub' && !source.path)) throw invalid('RSS 源需要地址或 RSSHub 路径');
    /* Deduplicate by normalized URL (trailing slash stripped) to prevent the same feed being added
       multiple times via browser extension, OPML import, or manual entry. */
    const normalizedUrl = source.url.replace(/\/+$/, '');
    const duplicate = sources.find((s) => String(s.url || '').replace(/\/+$/, '') === normalizedUrl);
    if (duplicate) throw Object.assign(new Error('该订阅源已存在：' + duplicate.name), { status: 409 });
    sources.push(source);
    if (!writeJSON(SOURCES_FILE, sources)) {
      sources.pop();
      throw new Error('无法保存订阅源');
    }
    return { ...source };
  }
  function removeReaderSource(id) {
    const before = sources.length;
    sources = sources.filter((source) => source.id !== id);
    if (sources.length === before) return false;
    if (!writeJSON(SOURCES_FILE, sources)) throw new Error('无法保存订阅源');
    dropCache(id);
    pruneReadingStateForSource(id);
    return true;
  }
  function updateReaderSource(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const id = String(b.id ?? '').trim();
    const current = sources.find((source) => source.id === id);
    if (!current) return null;
    const next = { ...current };
    if (typeof b.name === 'string' && b.name.trim()) next.name = b.name.trim().slice(0, 60);
    if (typeof b.path === 'string') next.path = b.path.trim().slice(0, 1000);
    if (typeof b.url === 'string' && b.url.trim()) {
      let feedUrl;
      try { feedUrl = new URL(b.url.trim()); } catch { throw Object.assign(new Error('RSS 地址必须是有效的 HTTP/HTTPS URL'), { status: 400 }); }
      if (!['http:', 'https:'].includes(feedUrl.protocol) || !feedUrl.hostname) throw Object.assign(new Error('RSS 地址只支持 HTTP/HTTPS'), { status: 400 });
      if (feedUrl.username || feedUrl.password) throw Object.assign(new Error('RSS 地址不能包含用户名或密码'), { status: 400 });
      /* Editing a source must enforce the same public-target rule as adding one, otherwise a
         renamed source could quietly point at loopback / RFC1918 and the invariant documented for
         "add source" would no longer hold. The fetch path still re-validates via assertPublicHttpTarget. */
      const updateHost = feedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (!updateHost || updateHost === 'localhost' || updateHost.endsWith('.localhost') || updateHost.endsWith('.local') || isPrivateLiteral(updateHost)) {
        throw Object.assign(new Error('RSS 上游地址不能指向本机、内网或非公网 IP'), { status: 400 });
      }
      next.url = feedUrl.href;
    }
    if (b.pages !== undefined) {
      const pages = Number(b.pages);
      if (Number.isFinite(pages)) next.pages = Math.max(1, Math.min(5, Math.floor(pages)));
    }
    if (b.type !== undefined && b.type !== current.type) throw Object.assign(new Error('不支持修改订阅类型，请删除后重新添加'), { status: 400 });
    const index = sources.findIndex((source) => source.id === id);
    sources[index] = next;
    if (!writeJSON(SOURCES_FILE, sources)) {
      sources[index] = current;
      throw new Error('无法保存订阅源');
    }
    dropCache(id);
    return { ...next };
  }
  async function loadReaderFeed(id, force = false) {
    const source = sources.find((entry) => entry.id === String(id));
    if (!source) throw Object.assign(new Error(sources.length ? '订阅源不存在' : '没有订阅源'), { status: 404 });
    const result = await loadSource(source, force);
    if (result && Array.isArray(result.items)) {
      result.items = result.items.map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(source.id, item) }));
    }
    return result;
  }
  /* Import feeds parsed from OPML. Reuses addReaderSource's validation (public-target SSRF guard,
     no credentials, dedup by URL) and adds them one by one; an individual bad feed is skipped rather
     than aborting the whole import. Returns {added, skipped:[{name,url,reason}]}. */
  async function importOpmlFeeds(feeds) {
    const result = { added: 0, skipped: [] };
    const existing = new Set(sources.map((s) => String(s.url || '').replace(/\/+$/, '')));
    for (const f of feeds || []) {
      const url = String(f?.url || '').trim();
      const key = url.replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(url) || existing.has(key)) {
        result.skipped.push({ name: String(f?.name || ''), url, reason: existing.has(key) ? '已存在' : '无效地址' });
        continue;
      }
      try {
        const added = await addReaderSource({ name: String(f.name || url).slice(0, 60), type: 'rss', url });
        existing.add(key);
        result.added++;
      } catch (error) {
        result.skipped.push({ name: String(f?.name || ''), url, reason: String(error?.message || error) });
      }
    }
    return result;
  }

  /* ---------------- folders (tree structure for the sidebar) ----------------
     A folder is { id, name }. Sources reference it via an optional `folderId`; sources without one
     render at the top level, so existing installs are unaffected. Folder order in the array is the
     display order. Deleting a folder moves its sources back to the top level (never deletes them). */
  let folders = readJSON(FOLDERS_FILE, []);
  if (!Array.isArray(folders)) folders = [];
  function persistFolders() {
    if (!writeJSON(FOLDERS_FILE, folders)) throw new Error('无法保存文件夹');
  }
  function listFolders() { return folders.map((f) => ({ ...f })); }
  function addFolder(body) {
    const name = String(body?.name ?? '').trim().slice(0, 60);
    if (!name) throw Object.assign(new Error('文件夹名称不能为空'), { status: 400 });
    if (folders.some((f) => f.name === name)) throw Object.assign(new Error('文件夹已存在：' + name), { status: 409 });
    const folder = { id: 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), name };
    folders.push(folder);
    persistFolders();
    return { ...folder };
  }
  function updateFolder(body) {
    const id = String(body?.id ?? '').trim();
    const folder = folders.find((f) => f.id === id);
    if (!folder) return null;
    if (typeof body.name === 'string') {
      const name = body.name.trim().slice(0, 60);
      if (!name) throw Object.assign(new Error('文件夹名称不能为空'), { status: 400 });
      if (folders.some((f) => f.id !== id && f.name === name)) throw Object.assign(new Error('文件夹已存在：' + name), { status: 409 });
      folder.name = name;
    }
    persistFolders();
    return { ...folder };
  }
  function removeFolder(id) {
    const before = folders.length;
    const removed = folders.find((f) => f.id === id);
    folders = folders.filter((f) => f.id !== id);
    if (folders.length === before) return false;
    /* Sources in the removed folder go back to the top level. */
    let moved = false;
    for (const s of sources) if (s.folderId === id) { delete s.folderId; moved = true; }
    persistFolders();
    if (moved && !writeJSON(SOURCES_FILE, sources)) throw new Error('无法保存订阅源');
    return !!removed;
  }
  function reorderFolders(orderedIds) {
    if (!Array.isArray(orderedIds)) throw Object.assign(new Error('需要文件夹 ID 数组'), { status: 400 });
    const byId = new Map(folders.map((f) => [f.id, f]));
    const next = [];
    for (const raw of orderedIds) { const f = byId.get(String(raw ?? '')); if (f && !next.includes(f)) next.push(f); }
    for (const f of folders) if (!next.includes(f)) next.push(f);
    folders = next;
    persistFolders();
    return folders.map((f) => ({ ...f }));
  }
  /* Move a source into a folder (folderId) or back to the top level (folderId: ''). */
  function moveSourceToFolder(sourceId, folderId) {
    const s = sources.find((x) => x.id === String(sourceId ?? ''));
    if (!s) throw Object.assign(new Error('订阅源不存在'), { status: 404 });
    const fid = String(folderId ?? '').trim();
    if (fid && !folders.some((f) => f.id === fid)) throw Object.assign(new Error('文件夹不存在'), { status: 404 });
    if (fid) s.folderId = fid; else delete s.folderId;
    if (!writeJSON(SOURCES_FILE, sources)) throw new Error('无法保存订阅源');
    return { ...s };
  }

  /* Reorder the subscription list to match `orderedIds`. Ids not present are ignored; sources
     missing from the list keep their relative order and go to the end. Returns the new list. */
  function reorderReaderSources(orderedIds) {
    if (!Array.isArray(orderedIds)) throw Object.assign(new Error('需要订阅源 ID 数组'), { status: 400 });
    const byId = new Map(sources.map((s) => [s.id, s]));
    const next = [];
    for (const raw of orderedIds) {
      const id = String(raw ?? '');
      const s = byId.get(id);
      if (s && !next.includes(s)) next.push(s);
    }
    for (const s of sources) if (!next.includes(s)) next.push(s);
    sources = next;
    if (!writeJSON(SOURCES_FILE, sources)) throw new Error('无法保存订阅源');
    return sources.map((s) => ({ ...s }));
  }

  function exportOpml() {
    const { buildOpml } = require('./opml.cjs');
    return buildOpml(sources.map((s) => ({ ...s })));
  }

  function health() {
    return { hasToken: !!config.githubToken, rsshubBase: config.rsshubBase, cacheTTL: config.cacheTTL, sourceCount: sources.length };
  }

  return {
    listSources: () => sources.map((source) => ({ ...source })),
    getSourceCount: () => sources.length,
    findSource: (id) => sources.find((entry) => entry.id === String(id)),
    addReaderSource, removeReaderSource, updateReaderSource, reorderReaderSources,
    listFolders, addFolder, updateFolder, removeFolder, reorderFolders, moveSourceToFolder,
    importOpmlFeeds, exportOpml,
    loadSource, loadReaderFeed, fetchSource,
    scheduleBackgroundRefresh, cancelBackgroundRefreshes,
    health
  };
}

module.exports = { createSourceManager };
