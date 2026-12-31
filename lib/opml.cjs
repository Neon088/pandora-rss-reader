'use strict';
/*
 * OPML import/export for Pandora RSS Reader — implemented independently.
 * OPML 2.0 is a simple XML outline format: <outline text=".." title=".." xmlUrl="..">.
 * We parse with linkedom's DOMParser (already a dependency for Readability) and export by
 * building the XML text directly. Design intent follows common OPML conventions; no code is
 * copied from any AGPL source.
 */
const { DOMParser } = require('linkedom');

/* Parse an OPML document into a flat list of {name, url, category?, htmlUrl?}.
   Nested <outline> elements without xmlUrl are treated as categories. */
function parseOpml(xml) {
  const text = String(xml || '');
  if (!/<opml[\s>]/i.test(text) && !/<outline[\s>]/i.test(text)) {
    throw new Error('不是有效的 OPML 文档（缺少 <opml> / <outline>）');
  }
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) throw new Error('OPML XML 解析失败：' + (parserError.textContent || '').slice(0, 160));
  const out = [];
  const seen = new Set();

  function walk(node, category) {
    const children = Array.from(node.children || []).filter((c) => String(c.tagName || '').toLowerCase() === 'outline');
    for (const el of children) {
      const xmlUrl = String(el.getAttribute('xmlUrl') || el.getAttribute('xmlurl') || '').trim();
      const title = String(el.getAttribute('title') || el.getAttribute('text') || '').trim();
      const htmlUrl = String(el.getAttribute('htmlUrl') || el.getAttribute('htmlurl') || '').trim();
      if (xmlUrl) {
        const key = xmlUrl.replace(/\/+$/, '');
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ name: title || xmlUrl, url: xmlUrl, htmlUrl: htmlUrl || '', category: category || '' });
        }
      } else if (title) {
        walk(el, title); /* nested outline folder -> category */
      }
    }
  }
  /* OPML outlines live inside <body>, not directly under <opml>; start there. */
  const body = doc.querySelector('body') || doc.documentElement;
  walk(body, '');
  return out;
}

/* Escape XML attribute text. */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;');
}

/* Build an OPML 2.0 document from a list of sources.
    Sources: [{name, url|path/type, category?}]. Sources with a category/folder are nested inside
    an <outline text="..."> folder; uncategorized sources sit directly under <body>. Only rss-type
    sources with an http(s) url are exported; RSSHub sources have no portable feed URL and are skipped. */
function buildOpml(sources, title = 'Pandora RSS Reader 订阅') {
  const byCategory = new Map();
  const loose = [];
  for (const s of sources || []) {
    if (!s || s.type !== 'rss') continue;
    const url = String(s.url || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const cat = String(s.category || '').trim();
    if (!cat) { loose.push({ name: String(s.name || url).trim() || url, url }); continue; }
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push({ name: String(s.name || url).trim() || url, url });
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>' + esc(title) + '</title>',
    '    <dateCreated>' + new Date().toISOString() + '</dateCreated>',
    '  </head>',
    '  <body>'
  ];
  for (const f of loose) {
    lines.push('    <outline type="rss" text="' + esc(f.name) + '" title="' + esc(f.name) + '" xmlUrl="' + esc(f.url) + '" htmlUrl="' + esc(f.url) + '"/>');
  }
  for (const [cat, feeds] of byCategory) {
    lines.push('    <outline text="' + esc(cat) + '" title="' + esc(cat) + '">');
    for (const f of feeds) {
      lines.push('      <outline type="rss" text="' + esc(f.name) + '" title="' + esc(f.name) + '" xmlUrl="' + esc(f.url) + '" htmlUrl="' + esc(f.url) + '"/>');
    }
    lines.push('    </outline>');
  }
  lines.push('  </body>', '</opml>');
  return lines.join('\n') + '\n';
}

module.exports = { parseOpml, buildOpml };
