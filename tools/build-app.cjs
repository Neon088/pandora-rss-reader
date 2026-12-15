// build-app.cjs — assemble the numbered src/*.js fragments into public/app.js
// Usage: node tools/build-app.cjs
//
// src/ is the editable source: each file is one section of the panel script
// (same IIFE scope, loaded in numeric filename order). The browser still loads
// a single public/app.js, so the host, the service worker and the DSH plugin
// need no changes. Never hand-edit public/app.js — edit src/ and rebuild.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'public', 'app.js');

const files = fs.readdirSync(SRC_DIR)
  .filter((f) => /^\d+-[a-z0-9-]+\.js$/.test(f))
  .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
if (!files.length) {
  console.error('src/ has no numbered module files');
  process.exit(1);
}

let out = files.map((f) => fs.readFileSync(path.join(SRC_DIR, f), 'utf8')).join('');
// Every fragment ends with a newline; the assembled file ends without one.
out = out.replace(/\r?\n$/, '');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');
console.log('built public/app.js from ' + files.length + ' src modules, bytes=' + Buffer.byteLength(out));
