'use strict';
/* Subscription list, per-source loading (dedup, TTL cache, stale fallback, background retry). */
const { URL } = require('url');
const { readJSON, writeJSON, withFileLock, fileStamp } = require('./data-files.cjs');
const { assertPublicHttpTarget, isPrivateLiteral } = require('./net/ssrf.cjs');
const { parseFeed } = require('./feed-parse.cjs');
const { isHackerNewsFeed } = require('./fetchers.cjs');

function createSourceManager(deps) {
  const { paths, config, feedCache, fetchers, requestPublic, readingState } = deps;
  const { SOURCES_FILE, DEFAULT_SOURCES_FILE, FOLDERS_FILE } = paths;
  const { cache, readDisk, writeDisk, dropCache } = feedCache;
  const { enrichHackerNewsItems } = fetchers;
  const { getItemStateKey, pruneReadingStateForSource } = readingState;

  /* User data first, then the packaged defaults. The defaults are only copied into the data dir when the
     user changes the list, so an untouched install keeps picking up updated defaults. */
  let sources = readJSON(SOURCES_FILE, null);
  if (!Array.isArray(sources)) sources = readJSON(DEFAULT_SOURCES_FILE, null);
  if (!Array.isArray(sources)) {
    sources = [];
    writeJSON(SOURCES_FILE, sources);
  }
  let folders = readJSON(FOLDERS_FILE, []);
  if (!Array.isArray(folders)) folders = [];
  let sourcesStamp = fileStamp(SOURCES_FILE);
  let foldersStamp = fileStamp(FOLDERS_FILE);

  /* Two processes can share one data directory. Every read refreshes from disk when the stamp
     changes; every mutation runs under an exclusive lock and reloads before applying its change. */
  function reloadIfChanged() {
    const s = fileStamp(SOURCES_FILE);
    if (s !== sourcesStamp) {
      const disk = readJSON(SOURCES_FILE, null);
      if (Array.isArray(disk)) sources = disk;
      sourcesStamp = s;
    }
    const f = fileStamp(FOLDERS_FILE);
    if (f !== foldersStamp) {
      const disk = readJSON(FOLDERS_FILE, []);
      if (Array.isArray(disk)) folders = disk;
      foldersStamp = f;
    }
  }
  function withSourcesLock(fn) {
    return withFileLock(SOURCES_FILE, () => { reloadIfChanged(); return fn(); });
  }
  function persistSources() {
    if (!writeJSON(SOURCES_FILE, sources)) return false;
    sourcesStamp = fileStamp(SOURCES_FILE);
    return true;
  }
  function persistFolders() {
    if (!writeJSON(FOLDERS_FILE, folders)) throw new Error('无法保存文件夹');
    foldersStamp = fileStamp(FOLDERS_FILE);
  }

  // Stale data is returned immediately, then the upstream is retried in the background.
  // This runs in plugin mode too: the Host lives as long as DSH, and the timer is cleared on disposal.
  const bgPending = new Set();
  const bgTimers = new Set();
  const BG_RETRY_DELAY = 30000;
  /* 订阅源只给最近几十条：和上次缓存合并，没打开期间滚掉的文章也能看到。 */
  const HISTORY_LIMIT = 200;
  const HISTORY_DAYS = 30;
  function withHistory(src, data) {
    const previous = (cache.get(src.id) || readDisk(src.id))?.data?.items || [];
    const now = Date.now();
    const keyFor = (item) => item.itemKey || getItemStateKey(src.id, item);
    const seen = new Map(previous.map((item) => [keyFor(item), item.seenAt]));
    const fresh = data.items.map((item) => ({ ...item, seenAt: seen.get(keyFor(item)) || now }));
    const current = new Set(fresh.map(keyFor));
    const older = previous.filter((item) => !current.has(keyFor(item)) && now - (item.seenAt || now) < HISTORY_DAYS * 86400000)
      .map((item) => ({ ...item, seenAt: item.seenAt || now }));
    deps.onItems?.(src, fresh.concat(older));
    return { ...data, items: fresh.concat(older).slice(0, Math.max(HISTORY_LIMIT, fresh.length)) };
  }
  async function refreshAll() {
    reloadIfChanged();
    const queue = sources.slice();
    const worker = async () => {
      for (let src = queue.shift(); src; src = queue.shift()) {
        try { await loadSource(src, true); } catch {}
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  function scheduleBackgroundRefresh(src) {
    if (!src || bgPending.has(src.id)) return;
    bgPending.add(src.id);
    const timer = setTimeout(async () => {
      bgTimers.delete(timer);
      try {
        const d = withHistory(src, await fetchSource(src));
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
    let url;
    if (src.type === 'rsshub') url = config.rsshubBase.replace(/\/$/, '') + '/' + String(src.path || '').replace(/^\//, '');
    else url = src.url || src.path;
    if (!url) throw new Error('源没有配置地址');
    /* ETag / Last-Modified 条件抓取省掉重复全量下载；Hacker News 的分数会变化，必须每次重抓。 */
    const validators = {};
    let previous = null;
    if (!isHackerNewsFeed(url)) {
      previous = readDisk(src.id)?.data || cache.get(src.id)?.data || null;
      if (previous?.etag) validators['If-None-Match'] = previous.etag;
      if (previous?.lastModified) validators['If-Modified-Since'] = previous.lastModified;
    }
    const useValidators = Object.keys(validators).length > 0;
    const response = await requestPublic(url, {
      raw: useValidators,
      allowNotModified: useValidators,
      ...(useValidators ? { headers: validators } : {})
    });
    if (response && response.status === 304 && previous?.items?.length) {
      return { ...previous, updatedAt: new Date().toISOString(), notModified: true };
    }
    const xml = typeof response === 'string' ? response : String(response?.text || '');
    const headers = response && typeof response === 'object' ? (response.headers || {}) : {};
    items = await parseFeed(xml, url);
    if (!items.length) throw new Error('未解析到条目（可能不是 RSS/Atom，或该站点拒绝了抓取）');
    if (src.type === 'rss' && isHackerNewsFeed(url)) items = await enrichHackerNewsItems(items);
    return {
      source: { id: src.id, name: src.name, type: src.type },
      items: items.map((item) => ({ ...item, itemKey: getItemStateKey(src.id, item) })),
      updatedAt: new Date().toISOString(),
      etag: String(headers.etag || ''),
      lastModified: String(headers['last-modified'] || '')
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
      const fetched = await fetchSource(src);
      fetched.items = (fetched.items || []).map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(src.id, item) }));
      const data = withHistory(src, fetched);
      cache.set(key, { ts: Date.now(), data });
      writeDisk(key, data);
      return data;
    } catch (e) {
      let stale = hit || disk;
      if (stale) {
        const d = stale.data || stale;
        scheduleBackgroundRefresh(src);
        /* Keep the original notice and append the fetch error. */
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
  /* Caller must hold withSourcesLock when folderId/import side effects are involved. */
  function addReaderSourceUnlocked(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const allowed = new Set(['rsshub', 'rss']);
    const type = String(b.type ?? '').trim();
    const name = String(b.name ?? '').trim();
    const invalid = message => Object.assign(new Error(message), { status: 400 });
    if (!name || !allowed.has(type)) throw invalid('需要有效的名称和订阅类型');
    let feedUrl;
    if (type === 'rss') {
      try { feedUrl = new URL(String(b.url ?? '').trim()); } catch { throw invalid('RSS 地址必须是有效的 HTTP/HTTPS URL'); }
      if (!['http:', 'https:'].includes(feedUrl.protocol) || !feedUrl.hostname) throw invalid('RSS 地址只支持 HTTP/HTTPS');
      if (feedUrl.username || feedUrl.password) throw invalid('RSS 地址不能包含用户名或密码（如需认证请改用代理，或使用公开 feed）');
      if (/^\d+$/.test(feedUrl.hostname)) throw invalid('请使用标准 IPv4 地址格式');
    }
    const source = {
      id: 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      name: name.slice(0, 60), type,
      path: String(b.path ?? '').trim().slice(0, 1000),
      url: String(b.url ?? '').trim().slice(0, 2048),
      icon: String(b.icon ?? name[0]).slice(0, 8),
      color: String(b.color ?? '#CC785C').slice(0, 32)
    };
    if (type === 'rss') {
      source.url = feedUrl.href;
    }
    if ((type === 'rss' && !source.url) || (type === 'rsshub' && !source.path)) throw invalid('RSS 源需要地址或 RSSHub 路径');
    /* RSSHub sources all have an empty url; deduplicate those by normalized path instead. */
    const norm = (value) => String(value || '').replace(/\/+$/, '');
    const key = type === 'rsshub' ? norm(source.path) : norm(source.url);
    const duplicate = sources.find((s) => s.type === type && (type === 'rsshub' ? norm(s.path) === key : norm(s.url) === key));
    if (duplicate) throw Object.assign(new Error('该订阅源已存在：' + duplicate.name), { status: 409 });
    sources.push(source);
    if (!persistSources()) {
      sources.pop();
      throw new Error('无法保存订阅源');
    }
    return { ...source };
  }
  async function addReaderSource(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    if (String(b.type ?? '').trim() === 'rss') {
      let feedUrl;
      try { feedUrl = new URL(String(b.url ?? '').trim()); } catch { throw Object.assign(new Error('RSS 地址必须是有效的 HTTP/HTTPS URL'), { status: 400 }); }
      try { await assertPublicHttpTarget(feedUrl); }
      catch (error) { throw Object.assign(new Error(error.message), { status: 400 }); }
    }
    return withSourcesLock(() => addReaderSourceUnlocked(b));
  }
  function removeReaderSource(id) {
    const removed = withSourcesLock(() => {
      const before = sources.length;
      releaseAnchor(id);
      sources = sources.filter((source) => source.id !== id);
      if (sources.length === before) return false;
      if (!persistSources()) throw new Error('无法保存订阅源');
      return true;
    });
    if (!removed) return false;
    dropCache(id);
    pruneReadingStateForSource(id);
    return true;
  }
  function updateReaderSource(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const id = String(b.id ?? '').trim();
    const updated = withSourcesLock(() => {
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
      if (b.type !== undefined && b.type !== current.type) throw Object.assign(new Error('不支持修改订阅类型，请删除后重新添加'), { status: 400 });
      const index = sources.findIndex((source) => source.id === id);
      sources[index] = next;
      if (!persistSources()) {
        sources[index] = current;
        throw new Error('无法保存订阅源');
      }
      return { ...next };
    });
    if (updated) dropCache(id);
    return updated;
  }
  async function loadReaderFeed(id, force = false) {
    reloadIfChanged();
    const source = sources.find((entry) => entry.id === String(id));
    if (!source) throw Object.assign(new Error(sources.length ? '订阅源不存在' : '没有订阅源'), { status: 404 });
    const result = await loadSource(source, force);
    if (result && Array.isArray(result.items)) {
      result.items = result.items.map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(source.id, item) }));
    }
    return result;
  }
  /* Import feeds parsed from OPML. Reuses addReaderSource's validation (public-target SSRF guard,
     no credentials, dedup by URL) and recreates OPML folders (categories) as local folders. An
     individual bad feed is skipped rather than aborting the whole import. */
  async function importOpmlFeeds(feeds) {
    const result = { added: 0, skipped: [] };
    /* Every feed needs the public-target guard before we take the sync lock. */
    const checked = [];
    for (const f of feeds || []) {
      const url = String(f?.url || '').trim();
      let reason = '';
      if (!/^https?:\/\//i.test(url)) reason = '无效地址';
      else {
        try { await assertPublicHttpTarget(new URL(url)); }
        catch (error) { reason = String(error?.message || error); }
      }
      checked.push({ f, url, reason });
    }
    return withSourcesLock(() => {
      const existing = new Set(sources.map((s) => String(s.url || '').replace(/\/+$/, '')));
      for (const { f, url, reason } of checked) {
        const key = url.replace(/\/+$/, '');
        if (reason || existing.has(key)) {
          result.skipped.push({ name: String(f?.name || ''), url, reason: existing.has(key) ? '已存在' : reason });
          continue;
        }
        try {
          const added = addReaderSourceUnlocked({ name: String(f.name || url).slice(0, 60), type: 'rss', url });
          const cat = String(f?.category || '').trim();
          if (cat && cat !== '未分类') {
            let folder = folders.find((x) => x.name === cat);
            if (!folder) {
              folder = { id: 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), name: cat.slice(0, 60) };
              folders.push(folder);
              persistFolders();
            }
            added.folderId = folder.id;
            sources[sources.length - 1].folderId = folder.id;
            persistSources();
          }
          existing.add(key);
          result.added++;
        } catch (error) {
          result.skipped.push({ name: String(f?.name || ''), url, reason: String(error?.message || error) });
        }
      }
      return result;
    });
  }

  /* ---------------- folders (tree structure for the sidebar) ----------------
     A folder is { id, name }. Sources reference it via an optional `folderId`; sources without one
     render at the top level, so existing installs are unaffected. Folder order in the array is the
     display order. Deleting a folder moves its sources back to the top level (never deletes them). */
  function listFolders() { reloadIfChanged(); return folders.map((f) => ({ ...f })); }
  function addFolder(body) {
    return withSourcesLock(() => {
      const name = String(body?.name ?? '').trim().slice(0, 60);
      if (!name) throw Object.assign(new Error('文件夹名称不能为空'), { status: 400 });
      if (folders.some((f) => f.name === name)) throw Object.assign(new Error('文件夹已存在：' + name), { status: 409 });
      const folder = { id: 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), name };
      folders.push(folder);
      persistFolders();
      return { ...folder };
    });
  }
  function updateFolder(body) {
    return withSourcesLock(() => {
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
    });
  }
  function removeFolder(id) {
    return withSourcesLock(() => {
      const before = folders.length;
      const removed = folders.find((f) => f.id === id);
      folders = folders.filter((f) => f.id !== id);
      if (folders.length === before) return false;
      /* Sources in the removed folder go back to the top level. */
      let moved = false;
      for (const s of sources) if (s.folderId === id) { delete s.folderId; moved = true; }
      persistFolders();
      if (moved && !persistSources()) throw new Error('无法保存订阅源');
      return !!removed;
    });
  }
  /* 条目离开顶层前，把指向它的文件夹顺延到下一个顶层条目。 */
  function releaseAnchor(sourceId) {
    if (!folders.some((f) => f.before === sourceId)) return;
    const top = sources.filter((s) => !s.folderId);
    const at = top.findIndex((s) => s.id === sourceId);
    const next = at >= 0 ? top[at + 1] : null;
    for (const f of folders) {
      if (f.before !== sourceId) continue;
      if (next) f.before = next.id; else delete f.before;
    }
    persistFolders();
  }
  function reorderFolders(orderedIds, before) {
    return withSourcesLock(() => {
      if (!Array.isArray(orderedIds)) throw Object.assign(new Error('需要文件夹 ID 数组'), { status: 400 });
      const byId = new Map(folders.map((f) => [f.id, f]));
      const next = [];
      for (const raw of orderedIds) { const f = byId.get(String(raw ?? '')); if (f && !next.includes(f)) next.push(f); }
      for (const f of folders) if (!next.includes(f)) next.push(f);
      folders = next;
      if (before && typeof before === 'object') {
        for (const f of folders) {
          const anchor = String(before[f.id] ?? '');
          if (anchor) f.before = anchor; else delete f.before;
        }
      }
      persistFolders();
      return folders.map((f) => ({ ...f }));
    });
  }
  /* Move a source into a folder (folderId) or back to the top level (folderId: ''). */
  function moveSourceToFolder(sourceId, folderId) {
    return withSourcesLock(() => {
      const s = sources.find((x) => x.id === String(sourceId ?? ''));
      if (!s) throw Object.assign(new Error('订阅源不存在'), { status: 404 });
      const fid = String(folderId ?? '').trim();
      if (fid && !folders.some((f) => f.id === fid)) throw Object.assign(new Error('文件夹不存在'), { status: 404 });
      if (fid) { releaseAnchor(s.id); s.folderId = fid; } else delete s.folderId;
      if (!persistSources()) throw new Error('无法保存订阅源');
      return { ...s };
    });
  }

  /* Reorder the subscription list to match `orderedIds`. Ids not present are ignored; sources
     missing from the list keep their relative order and go to the end. Returns the new list. */
  function reorderReaderSources(orderedIds) {
    return withSourcesLock(() => {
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
      if (!persistSources()) throw new Error('无法保存订阅源');
      return sources.map((s) => ({ ...s }));
    });
  }

  function exportOpml() {
    reloadIfChanged();
    const { buildOpml } = require('./opml.cjs');
    const folderNames = new Map(folders.map((f) => [f.id, f.name]));
    return buildOpml(sources.map((s) => ({ ...s, category: folderNames.get(s.folderId) || '' })));
  }

  function health() {
    reloadIfChanged();
    return { rsshubBase: config.rsshubBase, cacheTTL: config.cacheTTL, sourceCount: sources.length };
  }

  return {
    listSources: () => { reloadIfChanged(); return sources.map((source) => ({ ...source })); },
    getSourceCount: () => { reloadIfChanged(); return sources.length; },
    findSource: (id) => { reloadIfChanged(); return sources.find((entry) => entry.id === String(id)); },
    addReaderSource, removeReaderSource, updateReaderSource, reorderReaderSources,
    listFolders, addFolder, updateFolder, removeFolder, reorderFolders, moveSourceToFolder,
    importOpmlFeeds, exportOpml,
    loadSource, loadReaderFeed, fetchSource, refreshAll,
    scheduleBackgroundRefresh, cancelBackgroundRefreshes,
    health
  };
}

module.exports = { createSourceManager };
