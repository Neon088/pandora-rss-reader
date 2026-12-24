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
const { createConfigStore } = require('./lib/config.cjs');
const { createHttpClient } = require('./lib/net/request.cjs');
const { createProxyTester } = require('./lib/net/proxy-test.cjs');
const { addressesForLookup, pinPublicLookup } = require('./lib/net/ssrf.cjs');
const { createFeedCache } = require('./lib/cache.cjs');
const { createFetchers, normalizeHackerNewsItem } = require('./lib/fetchers.cjs');
const { createArticleFetcher, extractArticleText, extractArticleHtml } = require('./lib/article.cjs');
const { createReadingState } = require('./lib/reading-state.cjs');
const { createSourceManager } = require('./lib/sources.cjs');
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
migrateLegacyStandaloneData(paths);

/* Static feed catalog: read-only bundled data, loaded and indexed once. */
const catalog = createCatalog(paths.CATALOG_FILE);
/* Scene presets: curated category bundles over the same catalog. */
const presets = createPresetService(paths.CATALOG_FILE);

/* Late-bound collaborators: config needs source/cache counts for publicConfig(), and saving settings
   clears caches owned by modules created after it. */
let sourceManager = null;
let feedCache = null;

const configStore = createConfigStore({
  CONFIG_FILE: paths.CONFIG_FILE,
  DEFAULT_CONFIG_FILE: paths.DEFAULT_CONFIG_FILE,
  getStats: () => ({ cacheFiles: feedCache.cacheFileCount(), sourceCount: sourceManager.getSourceCount() }),
  onSaved: () => { feedCache.clearAllCache(); }
});
const { config } = configStore;

const httpClient = createHttpClient(config);
feedCache = createFeedCache(paths.CACHE_DIR);
const readingState = createReadingState(paths.READING_STATE_FILE);
sourceManager = createSourceManager({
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
const libraryChat = createLibraryChat({ config, library, search: librarySearch });
const ocr = createOcr({ config, library });

function getReaderState() {
  return { sources: sourceManager.listSources(), health: sourceManager.health(), readingState: readingState.getReadingState() };
}

module.exports = {
  getState: getReaderState,
  getReadingState: readingState.getReadingState,
  importReadingState: readingState.importReadingState,
  markItemState: readingState.markItemState,
  markItemsState: readingState.markItemsState,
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
  removeSource: sourceManager.removeReaderSource,
  refreshSource: (id) => feedCache.dropCache(id),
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
  getArticle: fetchArticleText,
  normalizeHackerNewsItem,
  extractArticleText,
  extractArticleHtml,
  /* ---- library API ---- */
  libraryList: library.listDocs,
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
  libraryAddNote: library.addNote,
  libraryAddQa: library.addQa,
  libraryRemoveQa: library.removeQa,
  libraryRemoveNote: library.removeNote,
  libraryAsk: libraryChat.askLibrary,
  libraryChatDoc: libraryChat.askDocument,
  libraryOcr: ocr.runOcr,
  librarySearch: (query, limit) => { librarySearch.invalidate(); return librarySearch.rank(query, { limit }); }
};

if (require.main === module) {
  const server = createStandaloneServer(module.exports, paths.PUBLIC);
  const PORT = Number(process.env.PORT || config.port || 8790);
  server.listen(PORT, '127.0.0.1', () => {
    console.log('Pandora RSS Reader -> http://127.0.0.1:' + PORT + '/');
    console.log('sources:', sourceManager.getSourceCount(), '| rsshub:', config.rsshubBase, '| data:', paths.DATA_ROOT);
  });
}
