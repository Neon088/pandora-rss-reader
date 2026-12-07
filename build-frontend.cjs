// Inject the reader CSS into the standalone frontend template.
// The CSS is vendored as frontend.css inside this package so the build no longer depends on
// a file outside the directory. If frontend.css is absent we still fall back to the legacy
// ../trend-reader.html <style> block for backward compatibility.
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const localCss = path.join(ROOT, 'frontend.css');
let css;
if (fs.existsSync(localCss)) {
  css = fs.readFileSync(localCss, 'utf8');
} else {
  const src = fs.readFileSync(path.join(ROOT, '..', 'trend-reader.html'), 'utf8');
  const styleMatch = src.match(/<style>([\s\S]*?)<\/style>/);
  if (!styleMatch) throw new Error('style block not found in trend-reader.html');
  css = styleMatch[1];
}
const tpl = fs.readFileSync(path.join(ROOT, 'frontend-template.html'), 'utf8');
if (!tpl.includes('<!--STYLE-->')) throw new Error('STYLE placeholder missing');
const out = tpl.replace('<!--STYLE-->', css);
const dir = path.join(ROOT, 'public');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'index.html'), out, 'utf8');
console.log('built public/index.html bytes=' + Buffer.byteLength(out));
