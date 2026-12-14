'use strict';
/*
 * Feed discovery: given a website URL, find its RSS/Atom feed(s).
 * Strategy (no crawling, no code execution from remote sources):
 *   1. Fetch the page HTML (via the shared SSRF-guarded requestPublic).
 *   2. Read <link rel="alternate" type="application/rss+xml|atom+xml"> elements.
 *   3. Try a small set of well-known feed paths on the site root if none were found
 *      or to supplement. Each candidate is probed with a lightweight parse check.
 * RSSHub routes are only treated as declarations (from the catalog), never executed.
 */
const { URL } = require('url');
const { DOMParser } = require('linkedom');

const COMMON_PATHS = ['/feed', '/rss', '/atom.xml', '/feed.xml', '/rss.xml', '/index.xml', '/feed/', '/rss/'];

function absoluteFeedUrl(href, pageUrl) {
  try { return new URL(href, pageUrl).href; } catch { return ''; }
}

/* Extract <link rel=alternate type=rss/atom> hrefs from HTML. */
function extractAlternateLinks(html, pageUrl) {
  const out = [];
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const links = doc.querySelectorAll('link');
    for (const el of links) {
      const rel = String(el.getAttribute('rel') || '').toLowerCase();
      const type = String(el.getAttribute('type') || '').toLowerCase();
      const href = String(el.getAttribute('href') || '').trim();
      if (!href) continue;
      if (/\balternate\b/.test(rel) && /(rss|atom|feed)/.test(type)) {
        const abs = absoluteFeedUrl(href, pageUrl);
        if (abs && !out.some((u) => u.url === abs)) out.push({ url: abs, title: String(el.getAttribute('title') || '').trim(), type });
      }
    }
  } catch {}
  return out;
}

/* Loose check that a response looks like RSS/Atom XML (not an HTML error page). */
function looksLikeFeed(text) {
  const s = String(text || '').slice(0, 4096).toLowerCase();
  return /<rss[\s>]/.test(s) || /<feed[\s>]/.test(s) || /<rdf:rdf[\s>]/.test(s) || /<opml[\s>]/.test(s);
}

/* Discover feeds for a website URL. `requestPublic` is the shared guarded fetch. */
async function discoverFeeds(siteUrl, requestPublic, options = {}) {
  let u;
  try { u = new URL(String(siteUrl || '')); } catch { throw Object.assign(new Error('请输入有效的网址'), { status: 400 }); }
  if (!['http:', 'https:'].includes(u.protocol)) throw Object.assign(new Error('仅支持 HTTP/HTTPS 网址'), { status: 400 });
  const timeout = options.timeout || 8000;
  const found = [];
  const seen = new Set();

  function addFeed(url, title, source) {
    const key = url.replace(/\/+$/, '');
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ url, title: title || url, source });
  }

  /* 1. Read alternate links from the page itself. */
  let pageHtml = '';
  try {
    pageHtml = await requestPublic(u.href, { timeout, headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' } });
    for (const link of extractAlternateLinks(pageHtml, u.href)) addFeed(link.url, link.title, 'link');
  } catch (e) {
    /* If the page itself is unreachable, still try common paths below. */
  }

  /* 2. Probe common feed paths on the site root (cheap HEAD-like GET with a small cap). */
  if (found.length < 3) {
    const origin = u.origin;
    const probes = COMMON_PATHS.map((p) => origin + p);
    const results = await Promise.all(probes.map(async (url) => {
      try {
        const text = await requestPublic(url, { timeout: Math.min(timeout, 6000), headers: { Accept: 'application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5' } });
        return looksLikeFeed(text) ? { url, text } : null;
      } catch { return null; }
    }));
    for (const r of results) {
      if (!r) continue;
      /* Derive a title from <title> if possible. */
      let title = '';
      try {
        const doc = new DOMParser().parseFromString(r.text, 'text/xml');
        const t = doc.querySelector('title');
        if (t && t.textContent) title = t.textContent.trim();
      } catch {}
      addFeed(r.url, title, 'probe');
    }
  }

  return { site: u.href, feeds: found };
}

module.exports = { discoverFeeds, extractAlternateLinks, looksLikeFeed, COMMON_PATHS };
