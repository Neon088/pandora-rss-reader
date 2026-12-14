'use strict';
/*
 * Build a compact CN IPv4 range table from APNIC's delegated registry.
 * Used only for the "domestic sources go direct" proxy-routing decision:
 * a feed whose resolved IP is in mainland China is fetched directly instead
 * of being sent through the (possibly overseas) upstream proxy.
 *
 * This is a build-time tool; output cn-ip-ranges.json ships with the package.
 * Usage: node tools/build-cn-ip-ranges.cjs [path-to-delegated-apnic-latest]
 *        (no path = fetch from APNIC over HTTPS)
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const SOURCE = 'https://ftp.apnic.net/apnic/stats/apnic/delegated-apnic-latest';

function toUint32(ip) {
  const p = String(ip).split('.').map(Number);
  return (((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0);
}

function parse(text) {
  const ranges = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('apnic|CN|ipv4|')) continue;
    const parts = line.split('|');
    // apnic|CN|ipv4|1.0.1.0|256|date|status
    const ip = parts[3];
    const count = Number(parts[4]);
    if (!ip || !Number.isFinite(count) || count <= 0) continue;
    const start = toUint32(ip);
    const end = (start + count - 1) >>> 0;
    ranges.push([start, end]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  // Merge adjacent/overlapping ranges.
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= ((last[1] + 1) >>> 0)) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function finish(ranges) {
  const payload = {
    source: SOURCE,
    description: 'Mainland China IPv4 ranges (APNIC delegated-apnic-latest, CN ipv4), merged.',
    generatedAt: new Date().toISOString().slice(0, 10),
    count: ranges.length,
    ranges
  };
  const out = path.join(__dirname, '..', 'cn-ip-ranges.json');
  fs.writeFileSync(out, JSON.stringify(payload) + '\n', 'utf8');
  console.log(`wrote ${ranges.length} merged CN IPv4 ranges to ${out} (${(fs.statSync(out).size / 1024).toFixed(1)} KB)`);
}

const localPath = process.argv[2];
if (localPath) {
  finish(parse(fs.readFileSync(localPath, 'utf8')));
} else {
  const req = https.get(SOURCE, { timeout: 30000 }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { data += c; });
    res.on('end', () => finish(parse(data)));
  });
  req.on('timeout', () => { req.destroy(new Error('APNIC fetch timeout')); });
  req.on('error', (e) => { console.error('build-cn-ip-ranges:', e.message); process.exitCode = 1; });
}
