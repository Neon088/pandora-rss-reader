'use strict';
/*
 * JSON-LD ItemList card extraction — a lightweight "turn any site into a feed" fallback.
 * Reads <script type="application/ld+json"> blocks from an HTML page, finds schema.org
 * ItemList structures, and normalizes their entries into feed-like cards. This is the
 * smallest, most portable slice of the CMS-catalog idea: pure parsing over already-fetched
 * HTML, no crawling, no remote code execution, no AGPL source copied.
 */
const { DOMParser } = require('linkedom');
const { URL } = require('url');

function absoluteUrl(value, base) {
  const s = String(value || '').trim();
  if (!s) return '';
  try { return new URL(s, base).href; } catch { return ''; }
}

function firstString(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function imageUrl(value, base) {
  if (!value) return '';
  if (typeof value === 'string') return absoluteUrl(value, base);
  if (Array.isArray(value)) return imageUrl(value[0], base);
  if (typeof value === 'object') {
    return absoluteUrl(firstString(value.url, value.contentUrl, value.thumbnailUrl), base);
  }
  return '';
}

/* Flatten an item entry (which may be a URL string, an object, or wrapped in `item`). */
function normalizeItem(entry, base) {
  let obj = entry;
  if (typeof entry === 'string') return { title: entry, url: absoluteUrl(entry, base) };
  if (!entry || typeof entry !== 'object') return null;
  if (entry.item && typeof entry.item === 'object') obj = entry.item;
  else if (typeof entry.item === 'string') return { title: entry.name || entry.item, url: absoluteUrl(entry.item, base) };
  const url = absoluteUrl(firstString(obj.url, obj.link, entry.url), base);
  if (!url) return null;
  const title = firstString(obj.name, obj.title, obj.headline, entry.name, entry.title);
  const description = firstString(obj.description, obj.summary, obj.articleBody).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300);
  const datePublished = firstString(obj.datePublished, obj.dateCreated, obj.uploadDate);
  const image = imageUrl(obj.image, base);
  const authorRaw = obj.author;
  const author = authorRaw && typeof authorRaw === 'object' ? firstString(authorRaw.name) : firstString(authorRaw);
  return { title: title || url, url, description, datePublished, image, author };
}

/* Recursively collect every ItemList object from a parsed JSON-LD value. */
function collectItemLists(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) collectItemLists(n, out); return; }
  const types = node['@type'];
  const typeList = Array.isArray(types) ? types : [types];
  if (typeList.some((t) => typeof t === 'string' && /itemlist/i.test(t))) out.push(node);
  for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) {
    if (node[key]) collectItemLists(node[key], out);
  }
}

/* Extract JSON-LD cards from an HTML page. Returns {cards, lists} where lists is the number
   of ItemList structures found. */
function extractJsonLdCards(html, baseUrl) {
  const text = String(html || '');
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  const lists = [];
  for (const s of scripts) {
    const raw = String(s.textContent || '').trim();
    if (!raw) continue;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; }
    collectItemLists(parsed, lists);
  }
  const seen = new Set();
  const cards = [];
  for (const list of lists) {
    const elements = Array.isArray(list.itemListElement) ? list.itemListElement : [];
    for (const el of elements) {
      const item = normalizeItem(el, baseUrl);
      if (!item || seen.has(item.url)) continue;
      seen.add(item.url);
      cards.push(item);
    }
  }
  return { cards, lists: lists.length };
}

module.exports = { extractJsonLdCards, normalizeItem, collectItemLists, absoluteUrl };
