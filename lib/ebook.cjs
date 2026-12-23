'use strict';
/*
 * 电子书文字抽取（EPUB / MOBI / AZW3），零依赖，服务端完成。
 *
 * 为什么自己写而不用库：本项目把浏览器库全部放进 public/vendor，服务端依赖也刻意保持很少；
 * EPUB 只是一个 zip + XHTML，MOBI 的 PalmDOC 压缩是一段很小的 LZ77，都足以在这里直接实现。
 *
 * 支持范围（会随文件头实测，不猜）：
 *   - EPUB：container.xml → OPF → spine，按章节顺序抽 XHTML 的标题和段落。
 *   - MOBI / AZW3（PalmDB "BOOKMOBI"）：未压缩和 PalmDOC 压缩的文本记录。
 *     Huff/CDIC 压缩（compression = 17480，常见于 AZW3/KF8）这里不解码，
 *     会明确报错，而不是塞一堆乱码进文献库。
 *
 * 输出统一为 blocks：[{ type: 'h2' | 'p', text }]，交给 library.normalizeBlocks 编号。
 */
const zlib = require('zlib');
const path = require('path');
const { parseHTML } = require('linkedom');

const MAX_BLOCKS = 30000;

/* ---------- 通用：HTML → 段落块 ---------- */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©' };
function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } })
    .replace(/&([a-z]+);/gi, (m, n) => (Object.prototype.hasOwnProperty.call(ENTITIES, n) ? ENTITIES[n] : m));
}
function cleanText(text) {
  return decodeEntities(String(text || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}
/* 把一份 XHTML / HTML 拆成块：标题成 h2，段落级元素成 p；其余文本（如纯文本节点）按空行/句号聚合成段。 */
function htmlToBlocks(html, chapterTitle) {
  const out = [];
  let document;
  try { ({ document } = parseHTML(String(html || ''))); }
  catch { return out; }
  /* Never read <head>: EPUBs commonly put CSS there, and regex extraction used to turn
     @page/body rules into the first paragraph. Drop navigation and non-reading elements too. */
  document.querySelectorAll('head,style,script,noscript,template,svg,nav,header,footer,aside,form,iframe,button,meta,link,base').forEach((el) => el.remove());
  const root = document.body || document.documentElement;
  if (!root) return out;
  if (chapterTitle) out.push({ type: 'h2', text: cleanText(chapterTitle).slice(0, 8000) });
  const blockTags = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'FIGCAPTION', 'TD', 'TH', 'DT', 'DD']);
  const skipClass = /(?:pagebreak|page-break|separator|hidden|sr-only)/i;
  function add(type, value) {
    const text = cleanText(value).slice(0, 8000);
    if (!text || out.length >= MAX_BLOCKS) return;
    /* Ignore stray CSS declarations or generated page furniture if an EPUB placed them in body. */
    if (/^(?:@page\b|(?:html|body|\.?[\w-]+)\s*\{)/i.test(text)) return;
    out.push({ type, text });
  }
  function visit(node) {
    if (!node || out.length >= MAX_BLOCKS) return;
    if (node.nodeType === 3) {
      const text = cleanText(node.nodeValue || '');
      if (text.length >= 24) add('p', text);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName || '').toUpperCase();
    if (['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'NAV', 'HEAD', 'META', 'LINK'].includes(tag)) return;
    if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true' || skipClass.test(node.getAttribute('class') || '')) return;
    /* 很多电子书用 div 当段落：里面只有行内元素的 div 整体作为一段，短句也保留。 */
    const leafDiv = tag === 'DIV' && !node.querySelector('div,p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,table,ul,ol,section,article,figure,dl');
    if (leafDiv) { add('p', node.textContent || ''); return; }
    if (blockTags.has(tag)) {
      add(/^H[1-6]$/.test(tag) ? 'h2' : tag === 'PRE' ? 'code' : 'p', node.textContent || '');
      return;
    }
    /* Generic wrappers are traversed but not emitted, so nested sections never swallow their children. */
    for (const child of Array.from(node.childNodes || [])) visit(child);
  }
  for (const child of Array.from(root.childNodes || [])) visit(child);
  return out;
}

/* ---------- 极简 ZIP 读取（EPUB） ---------- */
function readZip(buffer) {
  /* 从尾部找中央目录结束记录。 */
  const END = 0x06054b50;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66000); i--) {
    if (buffer.readUInt32LE(i) === END) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 EPUB（找不到 zip 目录）');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const name = buffer.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    entries.set(name, { method, compSize, local });
  }
  function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    const lp = e.local;
    const nameLen = buffer.readUInt16LE(lp + 26);
    const extraLen = buffer.readUInt16LE(lp + 28);
    const start = lp + 30 + nameLen + extraLen;
    const data = buffer.slice(start, start + e.compSize);
    if (e.method === 0) return data;
    if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 20 * 1024 * 1024 });
    throw new Error('EPUB 内文件使用了不支持的压缩方式');
  }
  return { entries, read };
}

function parseEpub(buffer) {
  const zip = readZip(buffer);
  const container = zip.read('META-INF/container.xml')?.toString('utf8') || '';
  const opfPath = (container.match(/full-path\s*=\s*["']([^"']+)["']/) || [])[1];
  if (!opfPath) throw new Error('EPUB 缺少 container.xml 或 OPF 路径');
  const opf = zip.read(opfPath)?.toString('utf8') || '';
  if (!opf) throw new Error('EPUB 缺少 OPF 包文件');
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const title = cleanText((opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/) || [])[1] || '');
  const author = cleanText((opf.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/) || [])[1] || '');
  const manifest = new Map();
  const itemRe = /<item\b([^>]*)\/?>/g;
  let m;
  while ((m = itemRe.exec(opf))) {
    const id = (m[1].match(/\bid\s*=\s*["']([^"']+)["']/) || [])[1];
    const href = (m[1].match(/\bhref\s*=\s*["']([^"']+)["']/) || [])[1];
    const type = (m[1].match(/\bmedia-type\s*=\s*["']([^"']+)["']/) || [])[1] || '';
    const properties = (m[1].match(/\bproperties\s*=\s*["']([^"']+)["']/) || [])[1] || '';
    if (id && href) manifest.set(id, { href, type, properties });
  }
  const spine = [];
  const spineRe = /<itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["']/g;
  while ((m = spineRe.exec(opf))) spine.push(m[1]);
  const blocks = [];
  const chapterStarts = new Map();
  for (const idref of spine) {
    const item = manifest.get(idref);
    if (!item || !/x?html|xml/.test(item.type)) continue;
    const filePath = resolveEpubPath(opfDir, item.href);
    const html = zip.read(filePath)?.toString('utf8');
    if (!html) continue;
    chapterStarts.set(filePath, blocks.length);
    for (const b of htmlToBlocks(html)) {
      if (blocks.length >= MAX_BLOCKS) break;
      blocks.push(b);
    }
    if (blocks.length >= MAX_BLOCKS) break;
  }
  if (!blocks.length) throw new Error('EPUB 里没有抽到正文（可能是纯图片电子书）');
  const navItem = Array.from(manifest.values()).find((item) => /(?:^|\s)nav(?:\s|$)/i.test(item.properties));
  const ncxId = (opf.match(/<spine\b[^>]*\btoc\s*=\s*["']([^"']+)["']/i) || [])[1];
  const ncxItem = (ncxId && manifest.get(ncxId)) || Array.from(manifest.values()).find((item) => /ncx/i.test(item.type));
  let tocEntries = [];
  if (navItem) {
    const navPath = resolveEpubPath(opfDir, navItem.href);
    const navHtml = zip.read(navPath)?.toString('utf8') || '';
    try {
      const navDoc = parseHTML(navHtml).document;
      const navs = Array.from(navDoc.querySelectorAll('nav'));
      const tocNav = navs.find((el) => /toc/i.test((el.getAttribute('epub:type') || '') + ' ' + (el.getAttribute('role') || ''))) || navs[0];
      const root = tocNav || navDoc.body || navDoc.documentElement;
      tocEntries = Array.from(root.querySelectorAll('a[href]')).map((a) => ({
        title: cleanText(a.textContent || ''),
        href: a.getAttribute('href') || ''
      })).filter((entry) => entry.title && entry.href);
    } catch {}
  }
  if (!tocEntries.length && ncxItem) {
    const ncx = zip.read(resolveEpubPath(opfDir, ncxItem.href))?.toString('utf8') || '';
    try {
      const ncxDoc = parseHTML(ncx).document;
      tocEntries = Array.from(ncxDoc.querySelectorAll('navpoint')).map((point) => ({
        title: cleanText(point.querySelector('navlabel text')?.textContent || ''),
        href: point.querySelector('content[src]')?.getAttribute('src') || ''
      })).filter((entry) => entry.title && entry.href);
    } catch {}
  }
  const toc = [];
  for (const entry of tocEntries) {
    const filePath = resolveEpubPath(path.posix.dirname(navItem ? resolveEpubPath(opfDir, navItem.href) : resolveEpubPath(opfDir, ncxItem.href)), entry.href);
    const blockIndex = chapterStarts.get(filePath);
    if (blockIndex === undefined || !entry.title || toc.some((item) => item.blockIndex === blockIndex && item.title === entry.title)) continue;
    toc.push({ title: entry.title.slice(0, 500), blockIndex });
  }
  return { title, author, blocks, toc };
}

function resolveEpubPath(base, href) {
  let clean = String(href || '').split('#')[0].split('?')[0];
  try { clean = decodeURIComponent(clean); } catch {}
  return path.posix.normalize(path.posix.join(base || '', clean)).replace(/^\.\//, '');
}

/* ---------- PalmDB / MOBI ---------- */
function palmDocDecompress(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const c = data[i++];
    if (c === 0) { out.push(0); continue; }
    /* 0x01..0x08：后面跟 c 个原样字节。 */
    if (c <= 8) { for (let k = 0; k < c && i < data.length; k++) out.push(data[i++]); continue; }
    /* 0x09..0x7F：单个原样字节。 */
    if (c < 0x80) { out.push(c); continue; }
    function backref(distance, length) {
      /* 距离为 0 或越界说明读到了记录末尾的附加数据（不属于正文）或二进制记录：参照实现
         （KindleUnpack）对前者是容忍的，这里同样不中断，只是不复制。 */
      if (!(distance >= 1) || distance > out.length) return;
      for (let k = 0; k < length; k++) out.push(out[out.length - distance]);
    }
    if (c >= 0xc0) {
      /* 0xC0..0xDF：固定两字节——空格加 (c ^ 0x80)，这是正文里最常见的「 空格+小写字母」。 */
      out.push(0x20);
      out.push(c ^ 0x80);
      continue;
    }
    /* 0x80..0xBF：10LLLDDD DDDDDDDD——3 位长度（+3）、11 位距离的回溯。 */
    const b1 = data[i++];
    const pair = (c << 8) | b1;
    backref((pair >> 3) & 0x7ff, (pair & 7) + 3);
  }
  return Buffer.from(out);
}

function parseMobi(buffer, hint) {
  const name = buffer.slice(0, 32).toString('latin1').replace(/\0.*$/, '').trim();
  /* PalmDB 头：name[32] attributes[2] version[2] 日期等[24]，然后 type[4] 在 60、creator[4] 在 64。 */
  const type = buffer.slice(60, 64).toString('latin1');
  const creator = buffer.slice(64, 68).toString('latin1');
  if (type !== 'BOOK' || creator !== 'MOBI') throw new Error('不是有效的 MOBI / AZW3 文件（文件头 ' + type + '/' + creator + '）');
  const numRecords = buffer.readUInt16BE(76);
  if (!(numRecords > 1)) throw new Error('MOBI 文件没有文本记录');
  const offsets = [];
  for (let n = 0; n < numRecords; n++) offsets.push(buffer.readUInt32BE(78 + n * 8));
  const rec0 = buffer.slice(offsets[0], offsets[1]);
  const compression = rec0.readUInt16BE(0);
  if (rec0.length >= 14 && rec0.readUInt16BE(12) !== 0) throw Object.assign(new Error('这本书带有 DRM 加密，无法导入'), { status: 400 });
  /* 文本记录数在 PalmDOC 头偏移 8 处；不合理时退化为「一直解到解不动为止」。 */
  const declared = rec0.length >= 10 ? rec0.readUInt16BE(8) : 0;
  const textRecordCount = declared >= 1 && declared < numRecords ? declared : numRecords - 1;
  /* trailing entries：每条文本记录末尾有若干「附加数据」，不属于正文，解码前必须切掉。
     算法与 KindleUnpack 的 trimTrailingDataEntries 一致：
       - MOBI 头长度 ≥ 0xE4 且版本 ≥ 5 时，0xF2 处的 u16 是附加数据标志；
       - 标志 bit0 = 末尾有「多字节覆盖」字节：数量 = (最后一字节 & 3) + 1；
       - 其余每个置位的 bit 代表一个「尾部项」：其大小由末尾 4 字节内的逆向变长整数给出。 */
  const mobiHeaderLength = rec0.readUInt32BE(20);
  const mobiVersion = rec0.length >= 0x6c ? rec0.readUInt32BE(0x68) : 0;
  let extraFlags = 0;
  if (rec0.slice(16, 20).toString('latin1') === 'MOBI' && mobiHeaderLength >= 0xe4 && mobiVersion >= 5 && rec0.length > 0xf3) extraFlags = rec0.readUInt16BE(0xf2);
  const multibyte = extraFlags & 1;
  let trailers = 0;
  for (let f = extraFlags >> 1; f > 0; f >>= 1) if (f & 1) trailers++;
  function trailerSize(data) {
    let num = 0;
    for (const b of data.slice(-4)) {
      if (b & 0x80) num = 0;
      num = (num << 7) | (b & 0x7f);
    }
    return num;
  }
  function trimExtra(rec) {
    let data = rec;
    for (let t = 0; t < trailers && data.length; t++) {
      const num = trailerSize(data);
      data = data.slice(0, Math.max(0, data.length - num));
    }
    if (multibyte && data.length) {
      const num = (data[data.length - 1] & 3) + 1;
      data = data.slice(0, Math.max(0, data.length - num));
    }
    return data;
  }
  if (compression === 17480) {
    throw Object.assign(new Error('这本书使用 Huff/CDIC 压缩（常见于 AZW3），当前版本还解不了。请先用 Calibre 转成 EPUB 或普通 MOBI 再导入。'), { status: 400 });
  }
  if (compression !== 1 && compression !== 2) throw new Error('MOBI 使用了未知的压缩方式：' + compression);
  const parts = [];
  for (let n = 1; n <= Math.min(textRecordCount, numRecords - 1); n++) {
    let rec = buffer.slice(offsets[n], offsets[n + 1] ?? buffer.length);
    /* 越过文本记录后的索引 / 图片等二进制记录：PalmDOC 解码会在这里回溯越界，未压缩时看开头魔数。 */
    const magic = rec.slice(0, 8).toString('latin1');
    if (/^(FDST|FLIS|FCIS|SRCS|CVW|RESC|PAGE|Skeleton|BOOKMOBI|\x89PNG|\xff\xd8\xff|GIF8)/.test(magic)) break;
    if (extraFlags) rec = trimExtra(rec);
    try {
      parts.push(compression === 2 ? palmDocDecompress(rec) : rec);
    } catch (e) {
      if (n === 1) throw e;
      break;
    }
  }
  let text = Buffer.concat(parts);
  /* 文本记录之间可能夹着 mb4 后缀（UTF-8 多字节跨记录的 0x04 填充），去掉。 */
  const charset = rec0.length >= 32 ? rec0.readUInt32BE(28) : 65001;
  const encoding = charset === 1252 ? 'latin1' : 'utf8';
  if (encoding === 'utf8') {
    const cleaned = Buffer.alloc(text.length);
    let w = 0;
    for (let i = 0; i < text.length; i++) if (text[i] !== 0x04) cleaned[w++] = text[i];
    text = cleaned.slice(0, w);
  }
  /* 正文里偶有单个 0x00（旧版制作工具的占位），对阅读没有意义，去掉。 */
  const html = text.toString(encoding).replace(/\0/g, '');
  const blocks = htmlToBlocks(html);
  if (!blocks.length) throw new Error('MOBI 里没有抽到正文');
  /* 标题按常见位置依次找：dc:title、ArticleTitle 元信息、<title>、首个 booktitle 标题，最后退回文件名。 */
  const pick = (re) => cleanText((html.match(re) || [])[1] || '');
  const title = pick(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)
    || pick(/<meta[^>]+name=["']ArticleTitle["'][^>]+content=["']([^"']+)["']/i)
    || pick(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']ArticleTitle["']/i)
    /* KF8 每个章节都带自己的 <title>（封面页的标题就是 "Cover"），所以先看正文里的第一个标题。 */
    || ((blocks.find((b) => b.type === 'h2') || {}).text || '')
    || pick(/<title[^>]*>([\s\S]*?)<\/title>/i)
    || name.replace(/\.(mobi|azw3?|prc)$/i, '')
    || '';
  const author = pick(/<meta[^>]+name=["']Author["'][^>]+content=["']([^"']+)["']/i);
  return { title, author, blocks, format: hint || (name.toLowerCase().endsWith('.azw3') ? 'azw3' : 'mobi') };
}

/* ---------- 入口 ---------- */
function detectFormat(buffer, filename) {
  const ext = String(filename || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (buffer.slice(0, 4).toString('latin1') === 'PK\x03\x04') return 'epub';
  if (buffer.slice(60, 68).toString('latin1') === 'BOOKMOBI') return ext === 'azw3' ? 'azw3' : 'mobi';
  if (['epub', 'mobi', 'azw3', 'azw'].includes(ext)) return ext;
  return '';
}

function extractEbook(buffer, filename) {
  const format = detectFormat(buffer, filename);
  if (!format) throw Object.assign(new Error('无法识别的电子书格式（支持 .epub / .mobi / .azw3）'), { status: 400 });
  const result = format === 'epub' ? parseEpub(buffer) : parseMobi(buffer, format);
  return { format, ...result };
}

module.exports = { extractEbook, parseEpub, parseMobi, htmlToBlocks, palmDocDecompress, detectFormat };
