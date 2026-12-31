'use strict';
/*
 * Decode an HTTP response body into text: transparently decompress Content-Encoding
 * (gzip / deflate / br), then pick the character set from the HTTP Content-Type or the
 * HTML <meta charset> / <meta http-equiv="Content-Type"> and decode accordingly.
 *
 * Many Chinese news sites (e.g. Xinhua) still serve GBK/GB2312. Decoding those as UTF-8
 * yields the dreaded replacement-character mojibake. Node's built-in TextDecoder handles
 * gbk/gb2312/big5/shift_jis without any third-party dependency.
 */
const zlib = require('zlib');

const SUPPORTED = /^(?:utf-?8|gb2312|gbk|gb18030|big5|shift_?jis|euc-?jp|iso-?8859-?1|windows-?1252|koi8-?r)$/i;

function normalizeCharset(label) {
  if (!label) return '';
  const l = String(label).toLowerCase().replace(/^['"]|['"]$/g, '').trim();
  const alias = {
    'utf8': 'utf-8', 'utf-8': 'utf-8',
    'gb2312': 'gb18030', 'gbk': 'gb18030', 'gb18030': 'gb18030',
    'big5': 'big5', 'shift_jis': 'shift_jis', 'shift-jis': 'shift_jis', 'sjis': 'shift_jis',
    'euc-jp': 'euc-jp', 'iso-8859-1': 'iso-8859-1', 'latin1': 'iso-8859-1', 'windows-1252': 'windows-1252'
  };
  return alias[l] || (SUPPORTED.test(l) ? l : '');
}

/* Read charset from an HTTP Content-Type header value, e.g. "text/html; charset=gb2312". */
function charsetFromContentType(contentType) {
  const m = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(String(contentType || ''));
  return m ? normalizeCharset(m[1]) : '';
}

/* Read charset from the first ~4KB of an HTML document (meta charset / http-equiv). */
function charsetFromHtmlMeta(buffer) {
  const head = buffer.slice(0, 4096).toString('latin1');
  let m = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  if (m) return normalizeCharset(m[1]);
  m = /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9_-]+)/i.exec(head);
  if (m) return normalizeCharset(m[1]);
  m = /charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  return m ? normalizeCharset(m[1]) : '';
}

function decompress(buffer, contentEncoding, opts = {}) {
  const enc = String(contentEncoding || '').toLowerCase().trim();
  const maxOutputLength = Number(opts.maxOutputLength) || 64 * 1024 * 1024;
  const limits = { maxOutputLength };
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer, limits);
    if (enc === 'deflate') { try { return zlib.inflateSync(buffer, limits); } catch { return zlib.inflateRawSync(buffer, limits); } }
    if (enc === 'br') return zlib.brotliDecompressSync(buffer, limits);
  } catch (e) {
    if (e.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('响应解压后超过 ' + Math.round(maxOutputLength / 1024 / 1024) + ' MiB 限制');
    throw new Error('响应解压失败（' + enc + '）：' + e.message);
  }
  return buffer;
}

/* Decode a raw response body Buffer to a string. `headers` is a plain object with lower-cased keys. */
function decodeText(buffer, headers = {}) {
  const out = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const fromHeader = charsetFromContentType(headers['content-type']);
  const fromMeta = charsetFromHtmlMeta(out);
  const charset = fromHeader || fromMeta || 'utf-8';
  try {
    return new TextDecoder(charset).decode(out);
  } catch (e) {
    /* Unknown/unsupported charset (or a mislabelled header): fall back to UTF-8. */
    try { return new TextDecoder('utf-8').decode(out); }
    catch { return out.toString('utf8'); }
  }
}

function decodeBody(buffer, headers = {}, opts = {}) {
  const limit = opts.limit || 8 * 1024 * 1024;
  const out = decompress(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || ''), headers['content-encoding'], { maxOutputLength: limit });
  if (out.length > limit) throw new Error('上游响应超过 ' + Math.round(limit / 1024 / 1024) + ' MiB 限制');
  return decodeText(out, headers);
}

module.exports = { decodeBody, decodeText, decompress, charsetFromContentType, charsetFromHtmlMeta, normalizeCharset };
