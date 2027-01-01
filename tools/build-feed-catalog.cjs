'use strict';
/*
 * Build the bundled feed catalog from NewsNook's seed.json.
 *
 * NewsNook (https://github.com/t59688/newsnook) is AGPL-3.0; its *code* is not
 * copied here. The catalog DATA is assembled by NewsNook from third-party
 * sources with reuse-friendly licenses (Wikidata CC0-1.0, awesome-bilibili
 * CC0-1.0, Kagi Small Web / 中文独立博客 / YouTubeList MIT, awesome-telegram
 * CC-BY-4.0, Wechat2RSS NOASSERTION). See CATALOG-ATTRIBUTION.md.
 *
 * This script trims each feed to the fields the reader's local search needs
 * and writes a compact catalog with an attribution header. It is a build-time
 * tool only — not shipped to end users and not required at runtime.
 *
 * Usage: node tools/build-feed-catalog.cjs <path-to-seed.json> [out.json|.gz]
 */
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function fail(message) {
  console.error('build-feed-catalog: ' + message);
  process.exitCode = 1;
}

const seedPath = process.argv[2];
if (!seedPath) fail('usage: node tools/build-feed-catalog.cjs <seed.json> [out.json|.gz]');
if (!seedPath || !fs.existsSync(seedPath)) {
  fail('seed.json not found: ' + seedPath);
  process.exit(1);
}

let raw;
try { raw = JSON.parse(fs.readFileSync(seedPath, 'utf8')); }
catch (e) { fail('cannot parse seed.json: ' + e.message); process.exit(1); }

const feeds = Array.isArray(raw?.feeds) ? raw.feeds : (Array.isArray(raw) ? raw : null);
if (!feeds) { fail('seed.json has no feeds array'); process.exit(1); }

const out = [];
const seenUrl = new Set();
let skipped = 0;
for (const f of feeds) {
  if (!f || typeof f !== 'object') { skipped++; continue; }
  const url = String(f.url || '').trim();
  const title = String(f.title || '').trim();
  if (!url || !title || !/^https?:\/\//i.test(url)) { skipped++; continue; }
  if (f.nsfw === true) { skipped++; continue; }
  const key = url.replace(/\/$/, '');
  if (seenUrl.has(key)) { skipped++; continue; }
  seenUrl.add(key);

  const entry = { id: String(f.id || ''), title, url, category: String(f.category || ''), language: String(f.language || '') };
  const aliases = Array.isArray(f.aliases) ? f.aliases.filter((a) => typeof a === 'string' && a.trim()).slice(0, 6) : [];
  if (aliases.length) entry.aliases = aliases;
  const tags = Array.isArray(f.tags) ? f.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 4) : [];
  if (tags.length) entry.tags = tags;
  if (f.platform) entry.platform = String(f.platform);
  if (f.rsshubRoute) entry.route = String(f.rsshubRoute);
  out.push(entry);
}

const payload = {
  schemaVersion: 1,
  source: 'NewsNook RSS catalog (https://github.com/t59688/newsnook)',
  attribution: 'See CATALOG-ATTRIBUTION.md for per-source licenses and credits.',
  generatedFrom: 'seed.json',
  count: out.length,
  feeds: out
};

const outPath = process.argv[3] || path.join(__dirname, '..', 'feed-catalog.json.gz');
try {
  const json = JSON.stringify(payload) + '\n';
  fs.writeFileSync(outPath, outPath.endsWith('.gz') ? zlib.gzipSync(json, { level: 9 }) : json);
} catch (e) { fail('cannot write ' + outPath + ': ' + e.message); process.exit(1); }

const sizeMB = (fs.statSync(outPath).size / 1024 / 1024).toFixed(2);
console.log(`wrote ${out.length} feeds (skipped ${skipped}) to ${outPath} (${sizeMB} MB)`);
