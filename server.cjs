#!/usr/bin/env node
'use strict';
/*
 * Pandora RSS Reader — standalone entry point and reader core.
 *
 * `node server.cjs` starts the standalone web server (see lib/standalone-server.cjs); `require()`
 * returns the reader API used by the DSH plugin glue (index.js) and the agent tool. Every require of
 * this file builds a fresh reader instance bound to the data directory chosen at that moment
 * (DSH_RSS_READER_DATA_DIR, PANDORA_RSS_DATA_DIR or ./data), so the stateful modules below are
 * factories rather than module-level singletons.
 *
 * Modules (lib/):
 *   data-files      data directory layout, JSON persistence, legacy ./ -> ./data migration
 *   config          configuration store and settings API
 *   net/ssrf        public-address guard and DNS pinning
 *   net/proxy       HTTP CONNECT and SOCKS5 tunnels
 *   net/request     outbound HTTP client (limits, redirects, retries, proxies, pinning)
 *   net/proxy-test  "测试代理"
 *   feed-parse      RSS/Atom parsing (xml2js with a regex fallback)
 *   fetchers        Hacker News feed enrichment
 *   article         article body extraction
 *   cache           per-source feed cache (memory + disk)
 *   sources         subscription list and source loading
 *   reading-state   read / starred state and the current item
 *   translate       translation providers and translation cache
 *   routes          API route table shared with plugin mode
 *   standalone-server  standalone HTTP server (admission check + static files + routes)
 */
const { resolvePaths, migrateLegacyStandaloneData } = require('./lib/data-files.cjs');
const backup = require('./lib/backup.cjs');
const { createConfigStore } = require('./lib/config.cjs');
const { createHttpClient } = require('./lib/net/request.cjs');
const { createProxyTester } = require('./lib/net/proxy-test.cjs');
const { addressesForLookup, pinPublicLookup } = require('./lib/net/ssrf.cjs');
const { createFeedCache } = require('./lib/cache.cjs');
const { createFetchers, normalizeHackerNewsItem } = require('./lib/fetchers.cjs');
const { createArticleFetcher, extractArticleText, extractArticleHtml } = require('./lib/article.cjs');
const { createReadingState, getItemStateKey, readKeySource } = require('./lib/reading-state.cjs');
const { createStarredStore } = require('./lib/starred-store.cjs');
const { createSourceManager } = require('./lib/sources.cjs');
const { createArticleStore } = require('./lib/article-store.cjs');
const { createTranslator } = require('./lib/translate.cjs');
const { createSummarizer } = require('./lib/summarize.cjs');
const { createCatalog } = require('./lib/catalog.cjs');
const { createPresetService } = require('./lib/presets.cjs');
const { createStandaloneServer } = require('./lib/standalone-server.cjs');
const { createLibrary } = require('./lib/library.cjs');
const { createLibrarySearch } = require('./lib/library-search.cjs');
const { createLibraryChat } = require('./lib/library-chat.cjs');
const { createOcr } = require('./lib/ocr.cjs');

const paths = resolvePaths(__dirname, process.env);
backup.applyStagedBackup(paths.DATA_ROOT);
migrateLegacyStandaloneData(paths);

/* Static feed catalog: read-only bundled data, loaded and indexed once. */
const catalog = createCatalog(paths.CATALOG_FILE);
/* Scene presets: curated category bundles sharing the same lazy catalog instance. */
const presets = createPresetService(catalog);

/* Late-bound collaborators: config needs source/cache counts for publicConfig(), and saving settings
   clears caches owned by modules created after it. */
let sourceManager = null;
let feedCache = null;

const configStore = createConfigStore({
  CONFIG_FILE: paths.CONFIG_FILE,
  DEFAULT_CONFIG_FILE: paths.DEFAULT_CONFIG_FILE,
  getStats: () => ({ cacheFiles: feedCache.cacheFileCount(), sourceCount: sourceManager.getSourceCount() }),
  /* 只有 RSSHub 地址或代理设置变化才让订阅缓存过期；改翻译 Key 无需重抓所有源。 */
  onSaved: () => {
    if (config.rsshubBase !== cacheKeyConfig.rsshubBase || config.upstreamProxy !== cacheKeyConfig.upstreamProxy) {
      cacheKeyConfig = { rsshubBase: config.rsshubBase, upstreamProxy: config.upstreamProxy };
      feedCache.clearAllCache();
    }
  }
});
const { config } = configStore;
let cacheKeyConfig = { rsshubBase: config.rsshubBase, upstreamProxy: config.upstreamProxy };

const httpClient = createHttpClient(config);
feedCache = createFeedCache(paths.CACHE_DIR);
const readingState = createReadingState(paths.READING_STATE_FILE);
const starredStore = createStarredStore(paths.STARRED_FILE, {
  findItem: (key) => {
    const sourceId = readKeySource(key);
    const hit = feedCache.cache.get(sourceId) || feedCache.readDisk(sourceId);
    const item = hit?.data?.items?.find((entry) => (entry.itemKey || getItemStateKey(sourceId, entry)) === key);
    if (!item) return null;
    const source = sourceManager.findSource(sourceId);
    return { ...item, sourceId, sourceName: source?.name || '' };
  },
  /* 快照功能之前的收藏：文章已滚掉时，键里通常还留着链接。 */
  stubItem: (key, allKeys) => {
    let sourceId = '', raw = key;
    if (key.startsWith('v2:')) {
      try { [sourceId, raw] = JSON.parse(key.slice(3)); } catch { return null; }
    } else if ([...allKeys].some((k) => k.startsWith('v2:') && k.endsWith(',' + JSON.stringify(key) + ']'))) {
      return null;
    }
    if (!/^https?:\/\//i.test(String(raw))) return null;
    return { url: raw, title: raw, desc: '收藏时还没有保存内容，点开尝试从原网页读取', sourceId, sourceName: sourceManager.findSource(sourceId)?.name || '', stub: true };
  }
});
const articleStore = createArticleStore(paths.DATA_ROOT);
sourceManager = createSourceManager({
  onItems: (source, items) => { try { articleStore.record(source, items); } catch (error) { console.warn('[history]', error.message); } },
  paths,
  config,
  feedCache,
  fetchers: createFetchers({ request: httpClient.request, requestPublic: httpClient.requestPublic }),
  requestPublic: httpClient.requestPublic,
  readingState
});
const translator = createTranslator({
  config,
  getTranslationProvider: configStore.getTranslationProvider,
  requestOnce: httpClient.requestOnce,
  TRANSLATION_CACHE_FILE: paths.TRANSLATION_CACHE_FILE,
  TRANSLATION_CACHE_DIR: paths.TRANSLATION_CACHE_DIR
});
const testUpstreamProxy = createProxyTester({ config, requestOnce: httpClient.requestOnce });
const fetchArticleText = createArticleFetcher({ requestPublic: httpClient.requestPublic });
const summarizer = createSummarizer({ config });

/* 文献库：imported papers / PDFs / blog links, block-structured, with highlights, notes and AI Q&A.
   The search index and the chat handler are built on top of the same library instance. */
const library = createLibrary({ paths, requestPublic: httpClient.requestPublic });
const librarySearch = createLibrarySearch({ library });
/* 升级前已经缓存的条目补录进历史（只追加没见过的）。 */
for (const source of sourceManager.listSources()) {
  const items = feedCache.readDisk(source.id)?.data?.items;
  if (!items) continue;
  try { articleStore.record(source, items.map((item) => ({ ...item, itemKey: item.itemKey || getItemStateKey(source.id, item) }))); }
  catch (error) { console.warn('[history]', error.message); }
}
/* 收藏变化后更新快照，并在后台补抓正文；抓不到不影响收藏本身。 */
let articleBackfill = Promise.resolve();
function syncStarred() {
  try { starredStore.sync(readingState.getReadingState().starred); }
  catch (error) { console.warn('[starred]', error.message); return; }
  articleBackfill = articleBackfill.then(async () => {
    for (const url of starredStore.missingArticles().slice(0, 20)) {
      try {
        const article = await fetchArticleText(url);
        if (article && (article.html || article.text)) starredStore.setArticle(url, article);
      } catch {}
    }
  });
}
function afterStarred(fn) {
  return (...args) => { const result = fn(...args); syncStarred(); return result; };
}
async function getArticle(url) {
  try {
    const article = await fetchArticleText(url);
    if (article && (article.html || article.text)) return article;
    return starredStore.getArticle(url) || article;
  } catch (error) {
    const saved = starredStore.getArticle(url);
    if (saved) return saved;
    throw error;
  }
}
const libraryChat = createLibraryChat({ config, library, search: librarySearch });
const ocr = createOcr({ config, library });

function getReaderState() {
  return { sources: sourceManager.listSources(), health: sourceManager.health(), readingState: readingState.getReadingState() };
}

/* 定时抓取全部订阅源（独立运行和插件模式都用）；config.json 里 refreshMinutes 设 0 可关闭。返回停止函数。 */
function startAutoRefresh() {
  const minutes = Number(config.refreshMinutes ?? 30);
  if (!(minutes > 0)) return () => {};
  const run = () => sourceManager.refreshAll().then(syncStarred).catch((error) => console.warn('[refresh]', error.message));
  const first = setTimeout(run, 10000);
  const timer = setInterval(run, Math.max(5, minutes) * 60000);
  first.unref?.();
  timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}

module.exports = {
  startAutoRefresh,
  serverPort: () => Number(process.env.PORT || config.port || 8790),
  queryHistory: (options) => articleStore.query(options),
  cleanHistory: (before) => articleStore.clean(before),
  getArticleNotes: (key) => articleStore.getNotes(key),
  changeArticleNotes: (key, item, kind, data, removeId) => articleStore.changeNotes(key, item, kind, data, removeId),
  getState: getReaderState,
  getReadingState: readingState.getReadingState,
  importReadingState: afterStarred(readingState.importReadingState),
  markItemState: afterStarred(readingState.markItemState),
  markItemsState: afterStarred(readingState.markItemsState),
  listStarred: () => { syncStarred(); return starredStore.list(); },
  getItemStateKey: readingState.getItemStateKey,
  addressesForLookup,
  pinPublicLookup,
  cancelBackgroundRefreshes: sourceManager.cancelBackgroundRefreshes,
  setCurrentItem: readingState.setCurrentItem,
  getCurrentItem: readingState.getCurrentItem,
  listSources: sourceManager.listSources,
  getConfig: configStore.publicConfig,
  getInternalConfig: () => configStore.config,
  getTranslatedArticleKeys: translator.getTranslatedArticleKeys,
  getTranslationVariants: translator.getTranslationVariants,
  getTranslationVariant: translator.getTranslationVariant,
  deleteTranslationVariant: translator.deleteTranslationVariant,
  updateConfig: configStore.updateReaderConfig,
  testProxy: testUpstreamProxy,
  updateTranslationProvider: configStore.updateTranslationProvider,
  translateText: translator.translateText,
  summarizeArticle: summarizer.summarize,
  addSource: sourceManager.addReaderSource,
  importOpmlFeeds: sourceManager.importOpmlFeeds,
  exportOpml: sourceManager.exportOpml,
  discoverFeeds: (siteUrl) => require('./lib/feed-discovery.cjs').discoverFeeds(siteUrl, httpClient.requestPublic),
  extractSiteCards: async (siteUrl) => {
    const html = await httpClient.requestPublic(siteUrl, { timeout: 12000, headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' } });
    const { extractJsonLdCards } = require('./lib/cms-cards.cjs');
    return extractJsonLdCards(html, siteUrl);
  },
  removeSource: afterStarred(sourceManager.removeReaderSource),
  refreshSource: (id) => feedCache.expireCache(id),
  refreshSourceNow: async (id) => {
    const source = sourceManager.findSource(id);
    if (!source) throw Object.assign(new Error('订阅源不存在'), { status: 404 });
    return sourceManager.loadSource(source, true);
  },
  updateSource: sourceManager.updateReaderSource,
  reorderSources: sourceManager.reorderReaderSources,
  listFolders: sourceManager.listFolders,
  addFolder: sourceManager.addFolder,
  updateFolder: sourceManager.updateFolder,
  removeFolder: sourceManager.removeFolder,
  reorderFolders: sourceManager.reorderFolders,
  moveSourceToFolder: sourceManager.moveSourceToFolder,
  loadFeed: sourceManager.loadReaderFeed,
  searchCatalog: catalog.search,
  getCatalogCategories: catalog.categories,
  getCatalogStats: catalog.stats,
  listPresets: presets.listPresets,
  getPresetFeeds: presets.feedsForPreset,
  getArticle,
  normalizeHackerNewsItem,
  extractArticleText,
  extractArticleHtml,
  /* ---- library API ---- */
  libraryList: library.listDocs,
  backupExport: (destination) => backup.writeBackupStream(paths.DATA_ROOT, destination),
  backupInspect: (source) => backup.receiveBackup(paths.DATA_ROOT, source, false),
  backupStage: (source) => backup.receiveBackup(paths.DATA_ROOT, source, true),
  libraryAnnotations: library.listAnnotations,
  libraryUpdateReadingStatus: library.updateReadingStatus,
  libraryFolders: library.listFolders,
  libraryReorderFolders: library.reorderFolders,
  libraryAddFolder: library.addFolder,
  libraryUpdateFolder: library.updateFolder,
  libraryRemoveFolder: library.removeFolder,
  libraryMoveDoc: library.moveDocToFolder,
  libraryGet: library.getDoc,
  libraryImport: library.importDocument,
  libraryRemove: library.removeDoc,
  libraryFile: library.originalFile,
  libraryAddHighlight: library.addHighlight,
  libraryRemoveHighlight: library.removeHighlight,
  libraryUpdateHighlight: library.updateHighlight,
  libraryAddNote: library.addNote,
  libraryAddQa: library.addQa,
  libraryRemoveQa: library.removeQa,
  libraryRemoveNote: library.removeNote,
  libraryAsk: libraryChat.askLibrary,
  libraryChatDoc: libraryChat.askDocument,
  libraryOcr: ocr.runOcr,
  libraryOcrSnippet: ocr.runSnippetOcr,
  ocrLanguages: ocr.listWinRtLanguages,
  librarySearch: (query, limit) => librarySearch.rank(query, { limit })
};

if (require.main === module) {
  const server = createStandaloneServer(module.exports, paths.PUBLIC);
  const PORT = module.exports.serverPort();
  startAutoRefresh();
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error('端口 ' + PORT + ' 已被占用。请先关闭正在运行的网页版服务，再启动另一个实例。');
    } else {
      console.error('Pandora RSS Reader 启动失败：' + error.message);
    }
    process.exitCode = 1;
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log('Pandora RSS Reader -> http://127.0.0.1:' + PORT + '/');
    console.log('sources:', sourceManager.getSourceCount(), '| rsshub:', config.rsshubBase, '| data:', paths.DATA_ROOT);
  });
}
