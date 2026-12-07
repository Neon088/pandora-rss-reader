'use strict';
const { stripTags, firstMatch, decodeMarkup, normDate } = require('./text.cjs');

/* ---------------- RSS / Atom ---------------- */
function parseFeedRegex(xml) {
  const items = [];
  for (const raw of xml.split(/<item[\s>]/).slice(1)) {
    const b = raw.split(/<\/item>/)[0];
    const title = stripTags(firstMatch(/<title>([\s\S]*?)<\/title>/i, b));
    if (!title) continue;
    const link = stripTags(firstMatch(/<link[^>]*>([\s\S]*?)<\/link>/i, b) ||
                          firstMatch(/<link[^>]*href="([^"]+)"/i, b) || '');
    const descRaw = firstMatch(/<content:encoded>([\s\S]*?)<\/content:encoded>/i, b) ||
                    firstMatch(/<description>([\s\S]*?)<\/description>/i, b) || '';
    let desc = stripTags(descRaw);
    if (/^comments?$/i.test(desc)) desc = '';
    const descHtml = /<[a-zA-Z!\/]/.test(descRaw) ? decodeMarkup(descRaw).slice(0, 300000) : '';
    const date = normDate(firstMatch(/<pubDate>([\s\S]*?)<\/pubDate>/i, b) ||
                          firstMatch(/<dc:date>([\s\S]*?)<\/dc:date>/i, b));
    const author = stripTags(firstMatch(/<dc:creator>([\s\S]*?)<\/dc:creator>/i, b) ||
                              firstMatch(/<author>([\s\S]*?)<\/author>/i, b));
    const guid = stripTags(firstMatch(/<(?:guid|id)[^>]*>([\s\S]*?)<\/(?:guid|id)>/i, b));
    const commentsUrl = stripTags(firstMatch(/<comments[^>]*>([\s\S]*?)<\/comments>/i, b));
    items.push({ id: link || guid || title, guid, commentsUrl, title, url: link, desc, descHtml, date, author, meta: '' });
  }
  if (!items.length) {
    for (const raw of xml.split(/<entry[\s>]/).slice(1)) {
      const b = raw.split(/<\/entry>/)[0];
      const title = stripTags(firstMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, b));
      if (!title) continue;
      const link = firstMatch(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i, b) ||
                   firstMatch(/<link[^>]*href="([^"]+)"/i, b) || '';
      const descRaw = firstMatch(/<content[^>]*>([\s\S]*?)<\/content>/i, b) ||
                      firstMatch(/<summary[^>]*>([\s\S]*?)<\/summary>/i, b) || '';
      const desc = stripTags(descRaw);
      const descHtml = /<[a-zA-Z!\/]/.test(descRaw) ? decodeMarkup(descRaw).slice(0, 300000) : '';
      const date = normDate(firstMatch(/<updated>([\s\S]*?)<\/updated>/i, b) ||
                            firstMatch(/<published>([\s\S]*?)<\/published>/i, b));
      items.push({ id: link || title, title, url: link, desc, descHtml, date, author: '', meta: '' });
    }
  }
  return items.map((it, i) => Object.assign({ rank: i + 1 }, it));
}
async function parseFeed(xml) {
  try {
    return await require('./parse-feed.cjs')(xml);
  } catch (error) {
    // Standalone mode can still run without installed package dependencies.
    return parseFeedRegex(xml);
  }
}

module.exports = { parseFeed, parseFeedRegex };
