'use strict';

const { parseStringPromise } = require('xml2js');
const { URL } = require('url');

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function scalar(value) {
  if (Array.isArray(value)) return scalar(value[0]);
  if (value && typeof value === 'object') return scalar(value._ ?? value['#text'] ?? '');
  return String(value ?? '');
}

/* Preserve the raw markup (for rich rendering) instead of stripping it. */
function rawString(value) {
  if (Array.isArray(value)) return value.map(rawString).join('');
  if (value && typeof value === 'object') return rawString(value._ ?? value['#text'] ?? '');
  return value === undefined || value === null ? '' : String(value);
}

/* xml2js represents Atom <content type="xhtml"><div>...</div></content> as nested objects with
   attributes under `$`; serialize the children back into HTML so xhtml bodies are not lost. */
function escAttr(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function serializeChildren(value) {
  if (Array.isArray(value)) return value.map(serializeChildren).join('');
  if (value === undefined || value === null) return '';
  if (typeof value !== 'object') return String(value);
  const text = value._ !== undefined ? String(value._) : '';
  const children = Object.keys(value)
    .filter((key) => key !== '$' && key !== '_')
    .map((tag) => asArray(value[tag]).map((child) => {
      const attrs = child && child.$ ? Object.entries(child.$).map(([k, v]) => ' ' + k + '="' + escAttr(v) + '"').join('') : '';
      return '<' + tag + attrs + '>' + serializeChildren(child) + '</' + tag + '>';
    }).join('')).join('');
  return text + children;
}

function clean(value) {
  const input = scalar(value);
  let output = '';
  let insideTag = false;
  for (const char of input) {
    if (char === '<') { insideTag = true; output += ' '; continue; }
    if (char === '>') { insideTag = false; continue; }
    if (!insideTag) output += char;
  }
  return output
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .trim();
}

function date(value) {
  const raw = clean(value);
  if (!raw) return '';
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString();
}

function resolveUrl(value, base) {
  if (!value || !base) return value || '';
  try { return new URL(value, base).href; } catch { return value; }
}
function resolveHtmlUrls(html, base) {
  if (!html || !base) return html;
  return html.replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi, (full, attr, quote, value) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(value.trim())) return full;
    try { return attr + '=' + quote + new URL(value, base).href + quote; } catch { return full; }
  });
}

async function parseFeed(xml, feedUrl = '') {
  const doc = await parseStringPromise(String(xml), {
    explicitArray: false,
    explicitRoot: true,
    trim: true,
    normalize: false,
    attrkey: '$',
    charkey: '_'
  });
  const root = doc?.rss?.channel ?? doc?.feed ?? doc?.RDF?.channel ?? {};
  const rows = asArray(root.item ?? root.entry ?? doc?.['rdf:RDF']?.item);
  const items = [];
  const base = root.$?.['xml:base'] ? resolveUrl(root.$['xml:base'], feedUrl) : feedUrl;

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rowBase = row.$?.['xml:base'] ? resolveUrl(row.$['xml:base'], base) : base;
    const links = asArray(row.link);
    const linkNode = links.find((candidate) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const rel = candidate.$?.rel;
      return !rel || rel === 'alternate';
    });
    const rawLink = clean(linkNode?.$?.href ?? row.link);
    const link = resolveUrl(rawLink, rowBase);
    const descSource = row['content:encoded'] ?? row.description ?? row.content ?? row.summary;
    let rawDesc = rawString(descSource);
    if (/xhtml/i.test(String(descSource?.$?.type || '')) && descSource && typeof descSource === 'object') {
      rawDesc = serializeChildren(descSource.div ?? descSource);
    }
    let description = clean(rawDesc);
    // Hacker News RSS puts only a "Comments" link in description; that is not article content.
    if (/^comments?$/i.test(description)) description = '';
    // Keep the original HTML for rich rendering (bounded so one huge entry can't bloat the payload).
    let descHtml = '';
    if (rawDesc && /<[a-zA-Z!\/]/.test(rawDesc)) descHtml = resolveHtmlUrls(rawDesc.slice(0, 300000), rowBase);
    /* Mastodon and other microblog feeds omit <title>; derive one from the body or link so the
       entry is not silently dropped. */
    const title = clean(row.title) || description.replace(/\s+/g, ' ').slice(0, 60) || link || rawLink;
    const published = date(row.pubDate ?? row['dc:date'] ?? row.updated ?? row.published ?? row.date);
    const author = clean(row['dc:creator'] ?? row.author?.name ?? row.author);
    const guid = clean(row.guid ?? row.id);
    const commentsUrl = resolveUrl(clean(row.comments?.href ?? row.comments), rowBase);
    /* Keep the original (unresolved) link as the state key so existing read history stays valid
       when a feed previously returned relative links. */
    const id = rawLink || guid || title;
    items.push({ id, guid, commentsUrl, title, url: link, desc: description, descHtml, date: published, author, meta: '', rank: items.length + 1 });
  }
  return items;
}

module.exports = parseFeed;
