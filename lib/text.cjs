'use strict';
/* Small markup / text helpers shared by the feed, article and translation modules. */
/* ---------------- text helpers ---------------- */
function decodeMarkup(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/gi, '&');
}
function stripTags(s) {
  return decodeMarkup(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function toNum(s) {
  const t = stripTags(s);
  const m = t.match(/[\d,]+/);
  return m ? parseInt(m[0].replace(/,/g, ''), 10) : 0;
}
function firstMatch(re, s) { const m = s.match(re); return m ? m[1] : ''; }
function normDate(s) {
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d.getTime()) ? String(s) : d.toISOString();
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { decodeMarkup, stripTags, toNum, firstMatch, normDate, escapeHtml };
