'use strict';
/* Data directory layout and JSON persistence helpers. */
const fs = require('fs');
const os = require('os');
const path = require('path');

/* ---------------- config / state ---------------- */
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return fallback; }
}
/* 区分「文件不存在」和「文件存在但解析失败」：后者绝不能当成空数据，
   否则下一次写入就会把旧数据整份盖掉。 */
function readJSONFile(file) {
  if (!fs.existsSync(file)) return { exists: false, ok: true, value: null, error: null };
  try {
    return { exists: true, ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')), error: null };
  } catch (error) {
    return { exists: true, ok: false, value: null, error };
  }
}
/* 原子写：先写临时文件再 rename。写一半断电不会留下半个 JSON，
   读的时候要么是旧文件要么是完整的新文件。 */
function writeJSON(file, obj) {
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    /* Data files may contain API keys / reading history: write owner-only where the OS supports it. */
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (e) {}
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    return false;
  }
}

/* Runtime data (config with API keys / proxy credentials, sources, reading state, caches) must never
   live in a file Git tracks. Plugin mode passes its data dir (~/.pandora-rss-reader) through
   DSH_RSS_READER_DATA_DIR; standalone mode honours PANDORA_RSS_DATA_DIR and otherwise uses the
   SAME ~/.pandora-rss-reader directory, so both run modes share one configuration, one source
   list and one reading history. The package directory's ./data is only a legacy location that
   is migrated on first start (see migrateLegacyStandaloneData). */
function resolvePaths(root, env = process.env) {
  const DATA_ROOT = env.DSH_RSS_READER_DATA_DIR || env.PANDORA_RSS_DATA_DIR || path.join(os.homedir(), '.pandora-rss-reader');
  return {
    ROOT: root,
    PLUGIN_MODE: Boolean(env.DSH_RSS_READER_DATA_DIR),
    LEGACY_STANDALONE_DATA: !env.DSH_RSS_READER_DATA_DIR && !env.PANDORA_RSS_DATA_DIR,
    DATA_ROOT,
    DEFAULT_CONFIG_FILE: path.join(root, 'config.example.json'),
    DEFAULT_SOURCES_FILE: path.join(root, 'sources.default.json'),
    PUBLIC: path.join(root, 'public'),
    SOURCES_FILE: path.join(DATA_ROOT, 'sources.json'),
    CONFIG_FILE: path.join(DATA_ROOT, 'config.json'),
    READING_STATE_FILE: path.join(DATA_ROOT, 'reading-state.json'),
    CACHE_DIR: path.join(DATA_ROOT, 'cache'),
    TRANSLATION_CACHE_FILE: path.join(DATA_ROOT, 'translation-cache.json'),
    TRANSLATION_CACHE_DIR: path.join(DATA_ROOT, 'translations'),
    FOLDERS_FILE: path.join(DATA_ROOT, 'folders.json'),
    CATALOG_FILE: path.join(root, 'feed-catalog.json'),
    /* Library (文献库): imported PDFs / arXiv papers / blog links, stored as block-structured
       JSON plus the original upload bytes, with highlights and notes kept separately so re-importing
       a document never wipes the reader's marks. */
    LIBRARY_DIR: path.join(DATA_ROOT, 'library'),
    LIBRARY_INDEX_FILE: path.join(DATA_ROOT, 'library', 'index.json'),
    LIBRARY_DOCS_DIR: path.join(DATA_ROOT, 'library', 'docs'),
    LIBRARY_NOTES_FILE: path.join(DATA_ROOT, 'library', 'notes.json'),
    LIBRARY_FOLDERS_FILE: path.join(DATA_ROOT, 'library', 'folders.json')
  };
}

/* One-time migration for standalone installs that predate ./data: earlier versions kept the runtime
   files in the package directory itself. Copy (never move) them into the new data directory the
   first time it is created, so upgrading keeps settings and reading history. */
function migrateLegacyStandaloneData(paths) {
  const { ROOT, DATA_ROOT } = paths;
  if (!paths.LEGACY_STANDALONE_DATA || fs.existsSync(DATA_ROOT)) return;
  /* Older standalone installs kept the runtime files in the package directory's ./data
     sub-folder; the oldest ones kept them directly in the package directory. Check the
     sub-folder first, then the package root. */
  const legacyRoots = [path.join(ROOT, 'data'), ROOT];
  const entries = ['config.json', 'sources.json', 'reading-state.json', 'translation-cache.json', 'cache', 'translations'];
  for (const legacyRoot of legacyRoots) {
    const present = entries.filter((name) => fs.existsSync(path.join(legacyRoot, name)));
    if (!present.length) continue;
    try {
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      for (const name of present) fs.cpSync(path.join(legacyRoot, name), path.join(DATA_ROOT, name), { recursive: true, errorOnExist: false, force: false });
      console.log('[pandora-rss-reader] copied legacy runtime data from ' + legacyRoot + ' into ' + DATA_ROOT + ': ' + present.join(', '));
      return;
    } catch (e) {
      console.warn('[pandora-rss-reader] legacy data migration failed: ' + e.message);
    }
  }
}

module.exports = { readJSON, readJSONFile, writeJSON, resolvePaths, migrateLegacyStandaloneData };
