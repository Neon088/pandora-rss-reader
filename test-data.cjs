'use strict';
/*
 * Data-file layout checks: runtime user data (config with secrets, sources) must live in the
 * data directory, never in a Git-tracked file, and packaged defaults must be used as a read-only
 * fallback.
 *
 * Run: node test-data.cjs
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const defaultsSources = JSON.parse(fs.readFileSync(path.join(ROOT, 'sources.default.json'), 'utf8'));
const exampleConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));

// 1. The example config ships without any credential values.
for (const key of ['translationApiKey', 'baiduApiKey', 'baiduSecretKey', 'deeplApiKey', 'googleTranslateApiKey', 'upstreamProxy']) {
  assert.strictEqual(exampleConfig[key] ?? '', '', 'config.example.json must not carry a value for ' + key);
}
assert.ok(Array.isArray(defaultsSources), 'sources.default.json must be an array');

// 2. Runtime files are ignored and not tracked.
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
for (const entry of ['/config.json', '/sources.json', '/data/']) {
  assert.ok(gitignore.includes(entry), '.gitignore must list ' + entry);
}
if (fs.existsSync(path.join(ROOT, '.git'))) {
  let tracked = '';
  try { tracked = execFileSync('git', ['ls-files', '--', 'config.json', 'sources.json'], { cwd: ROOT, encoding: 'utf8' }); } catch {}
  assert.strictEqual(tracked.trim(), '', 'runtime data files must not be tracked by Git: ' + tracked);
}

// 3. package.json publishes the defaults, not runtime files.
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
for (const file of ['config.example.json', 'sources.default.json']) assert.ok(pkg.files.includes(file), 'package files must include ' + file);
for (const file of ['config.json', 'sources.json']) assert.ok(!pkg.files.includes(file), 'package files must not include ' + file);

// 4. Empty data dir: defaults are read, nothing is written until the user saves something.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-data-'));
const rootConfigBefore = fs.existsSync(path.join(ROOT, 'config.json')) ? fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8') : null;
try {
  process.env.DSH_RSS_READER_DATA_DIR = dataDir;
  delete require.cache[path.join(ROOT, 'server.cjs')];
  const reader = require(path.join(ROOT, 'server.cjs'));
  assert.deepStrictEqual(reader.listSources().map((s) => s.id), defaultsSources.map((s) => s.id), 'default sources must be used when the data dir has none');
  assert.strictEqual(reader.getConfig().rsshubBase, exampleConfig.rsshubBase);
  assert.ok(!fs.existsSync(path.join(dataDir, 'config.json')), 'loading must not write config.json');
  assert.strictEqual(reader.getConfig().configPath, path.join(dataDir, 'config.json'));

  // The public reader API (module.exports of server.cjs) is a stable contract for index.js and the agent tool.
  assert.deepStrictEqual(Object.keys(reader).sort(), ["addFolder", "addSource", "addressesForLookup", "backupExport", "backupInspect", "backupStage", "cancelBackgroundRefreshes", "deleteTranslationVariant", "extractArticleHtml", "extractArticleText", "getArticle", "getCatalogCategories", "getCatalogStats", "getConfig", "getCurrentItem", "discoverFeeds", "exportOpml", "extractSiteCards", "getInternalConfig", "getPresetFeeds", "getItemStateKey", "getReadingState", "getState", "importOpmlFeeds", "getTranslatedArticleKeys", "getTranslationVariant", "getTranslationVariants", "importReadingState", "libraryAddFolder", "queryHistory", "cleanHistory", "getArticleNotes", "changeArticleNotes", "startAutoRefresh", "serverPort", "listStarred", "libraryReorderFolders", "libraryAddHighlight", "libraryAddNote", "libraryAddQa", "libraryAnnotations", "libraryAsk", "libraryChatDoc", "libraryFile", "libraryFolders", "libraryGet", "libraryImport", "libraryList", "libraryMoveDoc", "libraryOcr", "libraryOcrSnippet", "ocrLanguages", "libraryUpdateHighlight", "libraryRemove", "libraryRemoveFolder", "libraryRemoveHighlight", "libraryRemoveNote", "libraryRemoveQa", "librarySearch", "libraryUpdateFolder", "libraryUpdateReadingStatus", "listFolders", "listPresets", "listSources", "loadFeed", "markItemState", "markItemsState", "moveSourceToFolder", "normalizeHackerNewsItem", "pinPublicLookup", "refreshSource", "refreshSourceNow", "removeFolder", "removeSource", "reorderFolders", "reorderSources", "searchCatalog", "setCurrentItem", "summarizeArticle", "testProxy", "translateText", "updateConfig", "updateFolder", "updateSource", "updateTranslationProvider"].sort());
  for (const [name, value] of Object.entries(reader)) assert.strictEqual(typeof value, 'function', name + ' must be a function');

  // Saving a secret writes it to the data dir only.
  reader.updateConfig({ translationApiKey: 'sk_test_secret_value' });
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.strictEqual(saved.translationApiKey, 'sk_test_secret_value');
  const rootConfigAfter = fs.existsSync(path.join(ROOT, 'config.json')) ? fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8') : null;
  assert.strictEqual(rootConfigAfter, rootConfigBefore, 'package-level config.json must not be touched');
  assert.ok(!/sk_test_secret_value/.test(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8')));

  // A user sources.json replaces the defaults entirely (an empty list stays empty).
  fs.writeFileSync(path.join(dataDir, 'sources.json'), '[]');
  delete require.cache[path.join(ROOT, 'server.cjs')];
  const reloaded = require(path.join(ROOT, 'server.cjs'));
  assert.deepStrictEqual(reloaded.listSources(), [], 'an explicitly empty user source list must not be refilled');
  reloaded.cancelBackgroundRefreshes();
} finally {
  delete process.env.DSH_RSS_READER_DATA_DIR;
  fs.rmSync(dataDir, { recursive: true, force: true });
}

// 5. Standalone mode honours PANDORA_RSS_DATA_DIR and defaults to ./data (never the package dir).
const standaloneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-reader-standalone-'));
try {
  const env = Object.assign({}, process.env, { PANDORA_RSS_DATA_DIR: standaloneDir });
  delete env.DSH_RSS_READER_DATA_DIR;
  const configPath = execFileSync(process.execPath, ['-e', "process.stdout.write(require('./server.cjs').getConfig().configPath)"], { cwd: ROOT, env, encoding: 'utf8' });
  assert.strictEqual(configPath, path.join(standaloneDir, 'config.json'));
  const { resolvePaths } = require(path.join(ROOT, 'lib', 'data-files.cjs'));
  assert.strictEqual(resolvePaths(ROOT, {}).DATA_ROOT, path.join(os.homedir(), '.pandora-rss-reader'), 'standalone default data dir must be ~/.pandora-rss-reader');
  assert.strictEqual(resolvePaths(ROOT, { DSH_RSS_READER_DATA_DIR: '/x/plugin' }).DATA_ROOT, '/x/plugin');
} finally {
  fs.rmSync(standaloneDir, { recursive: true, force: true });
}

console.log('data file layout checks passed');
