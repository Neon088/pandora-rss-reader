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
  /* Sort by leading number, then by name, so two modules sharing a number (e.g. 17-library.js and
     17-ui.js) always land in the same order on every machine. */
  .sort((a, b) => (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b));
if (!files.length) {
  console.error('src/ has no numbered module files');
  process.exit(1);
}

const contents = files.map((f) => fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));

/* Guard: the bundle is ONE IIFE opened in 00-entry.js and closed by the LAST module (99-tail.js).
   If any earlier module ENDS with `})();` it closes that IIFE early, and every later module is then
   evaluated in global scope — `$`, `S`, `api`, `esc` are undefined there, so the first call into
   such a module throws a ReferenceError. When that call sits before boot()'s try/catch, boot() dies
   silently and the panel stays on "正在加载…" forever (this really happened with 19-library.js).
   Fail the build instead of shipping it.
   Only the file's TRAILING close counts: inner IIFEs in the middle of a module are fine. */
const lastIndex = files.length - 1;
const closesOuterIife = (text) => /\}\)\(\);\s*$/.test(text);
const offenders = files.slice(0, lastIndex).filter((_, i) => closesOuterIife(contents[i]));
if (offenders.length) {
  console.error('build aborted: these modules end with "})();" but are not the last module: ' + offenders.join(', '));
  console.error('Only the final module (src/99-tail.js) may close the bundle IIFE.');
  process.exit(1);
}
if (!closesOuterIife(contents[lastIndex])) {
  console.error('build aborted: the last module (' + files[lastIndex] + ') must end with "})();" to close the IIFE.');
  process.exit(1);
}
/* The opener may be preceded by a leading block comment (00-entry.js starts with one). */
if (!/^\s*(?:\/\*[\s\S]*?\*\/\s*)*\(function\s*\(\)\s*\{/.test(contents[0])) {
  console.error('build aborted: the first module (' + files[0] + ') must open the IIFE with "(function(){".');
  process.exit(1);
}

let out = contents.join('');
// Every fragment ends with a newline; the assembled file ends without one.
out = out.replace(/\r?\n$/, '');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');
console.log('built public/app.js from ' + files.length + ' src modules, bytes=' + Buffer.byteLength(out));
