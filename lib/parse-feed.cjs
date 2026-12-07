'use strict';

const { parseStringPromise } = require('xml2js');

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

async function parseFeed(xml) {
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

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = clean(row.title);
    if (!title) continue;
    const links = asArray(row.link);
    const linkNode = links.find((candidate) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const rel = candidate.$?.rel;
      return !rel || rel === 'alternate';
    });
    const link = clean(linkNode?.$?.href ?? row.link);
    const descSource = row['content:encoded'] ?? row.description ?? row.content ?? row.summary;
    let description = clean(descSource);
    // Hacker News RSS puts only a "Comments" link in description; that is not article content.
    if (/^comments?$/i.test(description)) description = '';
    // Keep the original HTML for rich rendering (bounded so one huge entry can't bloat the payload).
    let descHtml = '';
    const rawDesc = rawString(descSource);
    if (rawDesc && /<[a-zA-Z!\/]/.test(rawDesc)) descHtml = rawDesc.slice(0, 300000);
    const published = date(row.pubDate ?? row['dc:date'] ?? row.updated ?? row.published ?? row.date);
    const author = clean(row['dc:creator'] ?? row.author?.name ?? row.author);
    const guid = clean(row.guid ?? row.id);
    const commentsUrl = clean(row.comments?.href ?? row.comments);
    const id = link || guid || title;
    items.push({ id, guid, commentsUrl, title, url: link, desc: description, descHtml, date: published, author, meta: '', rank: items.length + 1 });
  }
  return items;
}

module.exports = parseFeed;
