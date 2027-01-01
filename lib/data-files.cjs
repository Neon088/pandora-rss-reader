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
function writeJSON(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    /* Data files may contain API keys / reading history: write owner-only where the OS supports it. */
    /* 先写临时文件再改名，中途崩溃不会留下半个文件。 */
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (e) {}
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    return false;
  }
}

/* Cross-process exclusive lock for read-modify-write sequences. Multiple processes can share one
   DATA_ROOT (standalone web + DSH plugin, or two desktop launches); without a lock their in-memory
   copies silently overwrite each other. The lock is only held around synchronous file work. */
function withFileLock(file, fn) {
  const lock = file + '.lock';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + 10000;
  let fd = null;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  while (true) {
    try { fd = fs.openSync(lock, 'wx', 0o600); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      /* Break a lock left behind by a crashed process. */
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.unlinkSync(lock);
      } catch {}
      if (Date.now() >= deadline) throw new Error('数据文件被其他进程占用，请稍后重试');
      Atomics.wait(wait, 0, 0, 20);
    }
  }
  try { return fn(); }
  finally {
    try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(lock); } catch {}
  }
}

/* Cheap fingerprint for detecting that another process rewrote a JSON file since our last load. */
function fileStamp(file) {
  try {
    const stat = fs.statSync(file);
    return stat.mtimeMs + ':' + stat.size;
  } catch { return ''; }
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
    STARRED_FILE: path.join(DATA_ROOT, 'starred-items.json'),
    CACHE_DIR: path.join(DATA_ROOT, 'cache'),
    TRANSLATION_CACHE_FILE: path.join(DATA_ROOT, 'translation-cache.json'),
    TRANSLATION_CACHE_DIR: path.join(DATA_ROOT, 'translations'),
    FOLDERS_FILE: path.join(DATA_ROOT, 'folders.json'),
    CATALOG_FILE: path.join(root, 'feed-catalog.json.gz'),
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

module.exports = { readJSON, writeJSON, withFileLock, fileStamp, resolvePaths, migrateLegacyStandaloneData };
