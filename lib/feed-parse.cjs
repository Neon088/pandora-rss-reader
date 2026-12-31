'use strict';
const { URL } = require('url');
const { stripTags, firstMatch, decodeMarkup, normDate } = require('./text.cjs');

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

/* ---------------- RSS / Atom ---------------- */
function parseFeedRegex(xml, feedUrl = '') {
  const items = [];
  for (const raw of xml.split(/<item[\s>]/).slice(1)) {
    const b = raw.split(/<\/item>/)[0];
    const titleRaw = stripTags(firstMatch(/<title>([\s\S]*?)<\/title>/i, b));
    const linkRaw = stripTags(firstMatch(/<link[^>]*>([\s\S]*?)<\/link>/i, b) ||
                          firstMatch(/<link[^>]*href="([^"]+)"/i, b) || '');
    const link = resolveUrl(linkRaw, feedUrl);
    const descRaw = firstMatch(/<content:encoded>([\s\S]*?)<\/content:encoded>/i, b) ||
                    firstMatch(/<description>([\s\S]*?)<\/description>/i, b) || '';
    let desc = stripTags(descRaw);
    if (/^comments?$/i.test(desc)) desc = '';
    const descHtml = /<[a-zA-Z!\/]/.test(descRaw) ? resolveHtmlUrls(decodeMarkup(descRaw).slice(0, 300000), feedUrl) : '';
    const date = normDate(firstMatch(/<pubDate>([\s\S]*?)<\/pubDate>/i, b) ||
                          firstMatch(/<dc:date>([\s\S]*?)<\/dc:date>/i, b));
    const author = stripTags(firstMatch(/<dc:creator>([\s\S]*?)<\/dc:creator>/i, b) ||
                             firstMatch(/<author>([\s\S]*?)<\/author>/i, b));
    const guid = stripTags(firstMatch(/<(?:guid|id)[^>]*>([\s\S]*?)<\/(?:guid|id)>/i, b));
    const commentsUrl = resolveUrl(stripTags(firstMatch(/<comments[^>]*>([\s\S]*?)<\/comments>/i, b)), feedUrl);
    const title = titleRaw || desc.replace(/\s+/g, ' ').slice(0, 60) || linkRaw || guid;
    items.push({ id: linkRaw || guid || title, guid, commentsUrl, title, url: link, desc, descHtml, date, author, meta: '' });
  }
  if (!items.length) {
    for (const raw of xml.split(/<entry[\s>]/).slice(1)) {
      const b = raw.split(/<\/entry>/)[0];
      const titleRaw = stripTags(firstMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, b));
      const linkRaw = firstMatch(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i, b) ||
                   firstMatch(/<link[^>]*href="([^"]+)"/i, b) || '';
      const link = resolveUrl(linkRaw, feedUrl);
      const descRaw = firstMatch(/<content[^>]*>([\s\S]*?)<\/content>/i, b) ||
                      firstMatch(/<summary[^>]*>([\s\S]*?)<\/summary>/i, b) || '';
      const desc = stripTags(descRaw);
      const descHtml = /<[a-zA-Z!\/]/.test(descRaw) ? resolveHtmlUrls(decodeMarkup(descRaw).slice(0, 300000), feedUrl) : '';
      const date = normDate(firstMatch(/<updated>([\s\S]*?)<\/updated>/i, b) ||
                            firstMatch(/<published>([\s\S]*?)<\/published>/i, b));
      const title = titleRaw || desc.replace(/\s+/g, ' ').slice(0, 60) || linkRaw;
      items.push({ id: linkRaw || title, title, url: link, desc, descHtml, date, author: '', meta: '' });
    }
  }
  return items.map((it, i) => Object.assign({ rank: i + 1 }, it));
}
async function parseFeed(xml, feedUrl = '') {
  try {
    return await require('./parse-feed.cjs')(xml, feedUrl);
  } catch (error) {
    // Standalone mode can still run without installed package dependencies.
    return parseFeedRegex(xml, feedUrl);
  }
}

module.exports = { parseFeed, parseFeedRegex };
