'use strict';
/*
 * 文献库（Library）— imported papers, PDFs and blog links stored as block-structured JSON.
 *
 * Design notes (see docs for the EasyRead-style model this follows):
 *   - Every document is split into stable paragraph blocks with an id (`b1`, `b2`, ...). The id never
 *     changes once assigned, so highlights, notes and AI citations can all hang off it.
 *   - A document's text lives in `lib/library/docs/<id>.json`; the original upload bytes (PDFs) are
 *     kept in `lib/library/files/<id>.pdf` so the reader can offer "open original".
 *   - Highlights / notes are stored SEPARATELY in `notes.json`, keyed by document id. Re-importing a
 *     document (new bytes) rebuilds the blocks but never wipes the reader's marks.
 *   - PDF text extraction happens in the BROWSER (pdf.js) and the blocks are posted back; this module
 *     only stores and serves them. That keeps the Node side dependency-free (no native PDF libs),
 *     matching the project's "five runtime deps" constraint.
 *
 * Block shape:
 *   { id, type: 'p'|'h1'..'h6'|'li'|'quote'|'code', text, page? }
 * Document shape:
 *   { id, kind: 'pdf'|'arxiv'|'web', title, author?, source?, url?, lang?, blocks: [...],
 *     importedAt, bytes?, pages?, needsOcr?, sha256 }
 */
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { readJSON, writeJSON, withFileLock, fileStamp } = require('./data-files.cjs');

const MAX_BLOCKS = 30000;
const MAX_BLOCK_CHARS = 8000;
const MAX_TITLE = 200;
const ARXIV_PDF_BASE = 'https://arxiv.org/pdf/';
const { extractEbook, htmlToBlocks } = require('./ebook.cjs');
const { createArticleFetcher } = require('./article.cjs');

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/* Normalise a caller-supplied block list: keep only text blocks, cap sizes, assign stable ids.
   Ids are positional (`b1`...) so a re-import of identical content yields identical ids, which keeps
   existing highlights attached to the same paragraph. */
function normalizeBlocks(input) {
  const raw = Array.isArray(input) ? input : [];
  const blocks = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text ?? '').replace(/\r\n/g, '\n').trim();
    if (!text) continue;
    let type = String(item.type ?? 'p').toLowerCase();
    if (!/^(p|h[1-6]|li|quote|code)$/.test(type)) type = 'p';
    const page = Number.isFinite(Number(item.page)) ? Number(item.page) : null;
    blocks.push({ type, text: text.slice(0, MAX_BLOCK_CHARS), ...(page ? { page } : {}) });
    if (blocks.length >= MAX_BLOCKS) break;
  }
  return blocks.map((block, i) => ({ id: 'b' + (i + 1), ...block }));
}

function safeFileName(id) {
  return /^[a-f0-9]{8,64}$/i.test(String(id)) ? String(id) : null;
}

function createLibrary({ paths, requestPublic }) {
  const DOCS_DIR = paths.LIBRARY_DOCS_DIR;
  const FILES_DIR = path.join(paths.LIBRARY_DIR, 'files');
  const INDEX_FILE = paths.LIBRARY_INDEX_FILE;
  const NOTES_FILE = paths.LIBRARY_NOTES_FILE;
  const LIB_FOLDERS_FILE = paths.LIBRARY_FOLDERS_FILE;

  /* 文件存在但解析失败时先备份，避免下一次写入把原数据覆盖掉。 */
  for (const file of [INDEX_FILE, NOTES_FILE, LIB_FOLDERS_FILE]) {
    if (!fs.existsSync(file)) continue;
    try { JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch {
      const backup = file + '.corrupt-' + Date.now();
      fs.copyFileSync(file, backup);
      console.warn('[library] 数据文件损坏，已备份到 ' + backup);
    }
  }

  let index = readJSON(INDEX_FILE, null);
  if (!index || !Array.isArray(index.docs)) index = { docs: [] };
  let notes = readJSON(NOTES_FILE, null);
  if (!notes || typeof notes !== 'object') notes = {};
  /* 分组（folders）：与订阅源的文件夹同一套模型 — { id, name }，文献通过可选的 folderId 引用；
     没有 folderId 的文献留在顶层。删除分组只把文献移回顶层，从不删文献。 */
  let folders = readJSON(LIB_FOLDERS_FILE, []);
  if (!Array.isArray(folders)) folders = [];

  /* 多进程共用数据目录：写前加锁并在锁内重载，避免整份覆盖另一个进程刚写的内容。 */
  const LIB_LOCK = INDEX_FILE + '.lock';
  const withLibraryLock = (fn) => withFileLock(LIB_LOCK, () => {
    reloadIndexIfChanged();
    reloadNotesIfChanged();
    reloadFoldersIfChanged();
    return fn();
  });
  let notesStamp = fileStamp(NOTES_FILE);
  let indexStamp = fileStamp(INDEX_FILE);
  let foldersStamp = fileStamp(LIB_FOLDERS_FILE);
  function reloadNotesIfChanged() {
    const now = dataStamp(NOTES_FILE);
    if (now === notesStamp) return false;
    const fresh = readJSON(NOTES_FILE, null);
    if (fresh && typeof fresh === 'object') notes = fresh;
    notesStamp = now;
    return true;
  }
  function reloadIndexIfChanged() {
    const now = dataStamp(INDEX_FILE);
    if (now === indexStamp) return false;
    const fresh = readJSON(INDEX_FILE, null);
    if (fresh && Array.isArray(fresh.docs)) index = fresh;
    indexStamp = now;
    return true;
  }
  function reloadFoldersIfChanged() {
    const now = dataStamp(LIB_FOLDERS_FILE);
    if (now === foldersStamp) return false;
    const fresh = readJSON(LIB_FOLDERS_FILE, []);
    if (Array.isArray(fresh)) folders = fresh;
    foldersStamp = now;
    return true;
  }
  function dataStamp(file) { return fileStamp(file); }

  /* index.json 只存书目信息，正文按篇存在 docs/<id>.json，只在导入和 OCR 时写。 */
  function persistIndex() {
    const slim = { ...index, docs: index.docs.map(({ blocks, ...meta }) => ({ ...meta, blockCount: (blocks || []).length })) };
    if (!writeJSON(INDEX_FILE, slim)) throw new Error('无法保存文献索引');
    indexStamp = dataStamp(INDEX_FILE);
  }
  function persistDoc(doc) { if (!writeJSON(docFile(doc.id), doc)) throw new Error('无法保存文献正文'); }
  function persistNotes() {
    if (!writeJSON(NOTES_FILE, notes)) throw new Error('无法保存划线和笔记');
    notesStamp = dataStamp(NOTES_FILE);
  }
  function persistFolders() {
    if (!writeJSON(LIB_FOLDERS_FILE, folders)) throw new Error('无法保存文献分组');
    foldersStamp = dataStamp(LIB_FOLDERS_FILE);
  }

  function docFile(id) { return path.join(DOCS_DIR, safeFileName(id) + '.json'); }

  /* 读回正文；旧版把正文放在索引里，先写成单独文件（并备份旧索引）再瘦身。 */
  (function loadBlocks() {
    const legacy = index.docs.filter((d) => Array.isArray(d.blocks));
    for (const d of index.docs) {
      if (!Array.isArray(d.blocks)) d.blocks = readJSON(docFile(d.id), null)?.blocks || [];
    }
    if (!legacy.length) return;
    try {
      const backup = INDEX_FILE + '.pre-split';
      if (!fs.existsSync(backup)) fs.copyFileSync(INDEX_FILE, backup);
      legacy.forEach(persistDoc);
      persistIndex();
    } catch (error) { console.warn('[library] 索引迁移未完成，保留原文件：' + error.message); }
  })();
  function fileFor(id) { return path.join(FILES_DIR, safeFileName(id) + '.pdf'); }

  function findDoc(id) {
    return index.docs.find((d) => d.id === id) || null;
  }

  /* ---- listing ---- */
  function listDocs() {
    reloadIndexIfChanged();
    reloadNotesIfChanged();
    return index.docs.map((d) => ({
      id: d.id, kind: d.kind, title: d.title, author: d.author || '', source: d.source || '',
      url: d.url || '', lang: d.lang || '', blocks: Array.isArray(d.blocks) ? d.blocks.length : 0,
      importedAt: d.importedAt || 0, pages: d.pages || 0, needsOcr: d.needsOcr === true,
      folderId: d.folderId || '', format: d.format || '',
      readingStatus: d.readingStatus || 'unread', lastReadAt: d.lastReadAt || 0,
      contentRevision: Number(d.contentRevision) || 0,
      hasFile: Boolean(safeFileName(d.id) && fs.existsSync(fileFor(d.id))),
      noteCount: countNotes(d.id)
    }));
  }

  /* ---- 分组（folders） ---- */
  function listFolders() { reloadFoldersIfChanged(); return folders.map((f) => ({ ...f })); }
  function addFolder(body) {
    const name = String(body?.name ?? '').trim().slice(0, 60);
    if (!name) throw Object.assign(new Error('分组名不能为空'), { status: 400 });
    if (folders.some((f) => f.name === name)) throw Object.assign(new Error('分组已存在：' + name), { status: 409 });
    const folder = { id: 'lf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), name };
    folders.push(folder);
    persistFolders();
    return { ...folder };
  }
  function releaseAnchor(docId) {
    if (!folders.some((f) => f.before === docId)) return;
    const shown = listDocs().filter((d) => !d.folderId).map((d) => d.id);
    const at = shown.indexOf(docId);
    const next = at >= 0 ? shown[at + 1] : null;
    for (const f of folders) {
      if (f.before !== docId) continue;
      if (next) f.before = next; else delete f.before;
    }
    persistFolders();
  }
  function reorderFolders(ids, before) {
    if (!Array.isArray(ids)) throw Object.assign(new Error('需要分组 ID 数组'), { status: 400 });
    const next = [...new Set(ids.map((id) => folders.find((f) => f.id === String(id))).filter(Boolean))];
    folders = next.concat(folders.filter((f) => !next.includes(f)));
    if (before && typeof before === 'object') {
      for (const f of folders) {
        const anchor = String(before[f.id] ?? '');
        if (anchor) f.before = anchor; else delete f.before;
      }
    }
    persistFolders();
    return folders.map((f) => ({ ...f }));
  }
  function updateFolder(body) {
    const id = String(body?.id ?? '');
    const folder = folders.find((f) => f.id === id);
    if (!folder) return null;
    const name = String(body?.name ?? '').trim().slice(0, 60);
    if (name) {
      if (folders.some((f) => f.id !== id && f.name === name)) throw Object.assign(new Error('分组已存在：' + name), { status: 409 });
      folder.name = name;
      persistFolders();
    }
    return { ...folder };
  }
  function removeFolder(id) {
    const target = String(id || '');
    const before = folders.length;
    folders = folders.filter((f) => f.id !== target);
    if (folders.length === before) return false;
    /* 分组里的文献移回顶层；分组本身不保存顺序之外的任何状态。 */
    let moved = false;
    for (const d of index.docs) {
      if (d.folderId === target) { delete d.folderId; moved = true; }
    }
    if (moved) persistIndex();
    persistFolders();
    return true;
  }
  /* 把一篇文献移入分组（folderId）或移回顶层（folderId: ''）。 */
  function moveDocToFolder(docId, folderId) {
    const doc = findDoc(String(docId || ''));
    if (!doc) throw Object.assign(new Error('文献不存在'), { status: 404 });
    const fid = String(folderId ?? '').trim();
    if (fid && !folders.some((f) => f.id === fid)) throw Object.assign(new Error('分组不存在'), { status: 404 });
    if (fid) { releaseAnchor(doc.id); doc.folderId = fid; } else delete doc.folderId;
    persistIndex();
    return listDocs().find((d) => d.id === doc.id) || null;
  }
  function countNotes(id) {
    reloadNotesIfChanged();
    const entry = notes[id];
    if (!entry) return 0;
    return (Array.isArray(entry.highlights) ? entry.highlights.length : 0) +
      (Array.isArray(entry.notes) ? entry.notes.length : 0);
  }

  function listAnnotations() {
    reloadIndexIfChanged();
    reloadNotesIfChanged();
    const result = [];
    for (const doc of index.docs) {
      const entry = notes[doc.id] || {};
      const blocks = new Map((doc.blocks || []).map((b) => [b.id, b]));
      for (const [kind, items] of [['highlight', entry.highlights], ['note', entry.notes]]) {
        for (const item of Array.isArray(items) ? items : []) {
          const block = blocks.get(item.blockId);
          result.push({ ...item, kind, docId: doc.id, title: doc.title,
            page: item.page || block?.page || null, excerpt: item.quote || block?.text?.slice(0, 600) || '' });
        }
      }
    }
    return result.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function updateReadingStatus(id, status, opened = false) {
    const doc = findDoc(String(id || ''));
    if (!doc) throw Object.assign(new Error('文献不存在'), { status: 404 });
    if (!['unread', 'reading', 'read'].includes(status)) {
      throw Object.assign(new Error('未知阅读状态'), { status: 400 });
    }
    doc.readingStatus = status;
    if (opened) doc.lastReadAt = Date.now();
    persistIndex();
    return { id: doc.id, readingStatus: doc.readingStatus, lastReadAt: doc.lastReadAt || 0 };
  }

  function getDoc(id) {
    reloadIndexIfChanged();
    reloadNotesIfChanged();
    const doc = findDoc(String(id || ''));
    if (!doc) return null;
    let blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    if (safeFileName(doc.id)) {
      const body = readJSON(docFile(doc.id), null);
      if (body && Array.isArray(body.blocks)) blocks = body.blocks;
    }
    return {
      ...doc,
      blocks,
      highlights: (notes[doc.id]?.highlights) || [],
      notes: (notes[doc.id]?.notes) || [],
      qa: (notes[doc.id]?.qa) || []
    };
  }

  /* ---- import ---- */
  async function importDocument(payload) {
    const kind = ['pdf', 'ebook', 'arxiv', 'web'].includes(payload?.kind) ? payload.kind : 'web';
    let url = String(payload?.url ?? '').trim();
    let title = String(payload?.title ?? '').trim().slice(0, MAX_TITLE);
    let author = String(payload?.author ?? '').trim().slice(0, 200);
    let lang = String(payload?.lang ?? '').trim().slice(0, 16);
    let blocks = normalizeBlocks(payload?.blocks);
    let toc = [];
    let pages = Number(payload?.pages) || 0;
    let source = String(payload?.source ?? '').trim().slice(0, 120);
    let buffer = null;
    let needsOcr = payload?.needsOcr === true;
    let format = String(payload?.format ?? '').trim().slice(0, 16);
    const folderId = String(payload?.folderId ?? '').trim();
    if (folderId && !folders.some((f) => f.id === folderId)) {
      throw Object.assign(new Error('分组不存在'), { status: 404 });
    }

    if (kind === 'ebook') {
      /* 电子书（EPUB / MOBI / AZW3）：服务端直接抽取正文，原件同样留存。 */
      buffer = payload?.fileBase64 ? Buffer.from(String(payload.fileBase64), 'base64') : null;
      if (!buffer || !buffer.length) throw Object.assign(new Error('请选择电子书文件'), { status: 400 });
      let book;
      try {
        book = extractEbook(buffer, String(payload?.filename ?? ''));
      } catch (e) {
        throw Object.assign(new Error('电子书解析失败：' + String(e?.message ?? e)), { status: e?.status || 400 });
      }
      format = book.format;
      if (!title) title = book.title;
      if (!author) author = book.author || '';
      blocks = normalizeBlocks(book.blocks);
      toc = (Array.isArray(book.toc) ? book.toc : []).map((item) => ({
        title: String(item?.title ?? '').slice(0, 500),
        blockId: blocks[Number(item?.blockIndex)]?.id || ''
      })).filter((item) => item.title && item.blockId);
      needsOcr = false;
    } else if (kind === 'web' && !blocks.length && url) {
      /* 只给了链接：经 requestPublic（带 SSRF 防护）抓取并提取正文。 */
      const article = await createArticleFetcher({ requestPublic })(url);
      blocks = normalizeBlocks(htmlToBlocks('<html><body>' + (article.html || '') + '</body></html>'));
      if (!blocks.length && article.text) blocks = normalizeBlocks([{ type: 'p', text: article.text }]);
      if (!blocks.length) throw Object.assign(new Error(article.message || '没有提取到网页正文'), { status: 502 });
      if (!title) title = String(article.title || '').slice(0, MAX_TITLE);
    } else if (kind === 'pdf' || kind === 'arxiv') {
      /* arXiv: accept a bare id, an abs URL or a pdf URL, and download the PDF ourselves. */
      const arxivId = kind === 'arxiv' ? parseArxivId(url || payload?.arxivId || '') : '';
      if (kind === 'arxiv' && arxivId) {
        const pdfUrl = ARXIV_PDF_BASE + arxivId;
        const res = await requestPublic(pdfUrl, {
          binary: true, maxBytes: 64 * 1024 * 1024, timeout: 60000,
          headers: { Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.8' }
        });
        buffer = res?.buffer;
        if (!buffer || !buffer.length) throw Object.assign(new Error('arXiv PDF 下载失败'), { status: 502 });
        url = pdfUrl;
        if (!title) title = 'arXiv ' + arxivId;
        if (!source) source = 'arXiv';
      } else if (payload?.pdfBase64) {
        buffer = Buffer.from(String(payload.pdfBase64), 'base64');
      }
      if (buffer && !/^%PDF-/.test(buffer.slice(0, 5).toString('latin1'))) {
        throw Object.assign(new Error('上传的内容不是有效的 PDF 文件'), { status: 400 });
      }
    }

    /* needsOcr 是显式标记（扫描版 PDF 抽不出文字时由前端传入）：即使没有 blocks 也允许入库，
       这样原件能存下来、等 OCR 后再回填正文。 */
    if (!blocks.length && !buffer && payload?.needsOcr !== true) {
      throw Object.assign(new Error('没有可入库的内容：请提供正文段落或 PDF 文件'), { status: 400 });
    }
    if (!title) title = url || (buffer ? (kind === 'ebook' ? '未命名电子书' : '未命名 PDF') : '未命名文献');
    if (!blocks.length && buffer) needsOcr = true;

    const hash = buffer ? sha256(buffer) : sha256(title + '|' + url + '|' + blocks.map((b) => b.text).join('\n'));
    return withLibraryLock(() => {
      /* Deduplicate by content hash under the lock: re-importing the same PDF updates in place. */
      const existing = index.docs.find((d) => d.sha256 === hash);
      const id = existing ? existing.id : hash.slice(0, 16);

      const doc = {
        id, kind, title, author, source: source || (kind === 'arxiv' ? 'arXiv' : kind === 'pdf' ? 'PDF 导入' : kind === 'ebook' ? (format ? format.toUpperCase() + ' 电子书' : '电子书') : '网页'),
        readingStatus: existing?.readingStatus || 'unread', lastReadAt: existing?.lastReadAt || 0,
        url, lang, blocks: blocks.length ? blocks : (existing?.blocks ?? []),
        ...(kind === 'ebook' ? { toc } : (Array.isArray(existing?.toc) ? { toc: existing.toc } : {})),
        ...(format ? { format } : {}),
        pages: pages || (existing?.pages ?? 0),
        needsOcr: needsOcr || (!blocks.length && Boolean(existing?.needsOcr)),
        /* 未指定分组时沿用原文献的分组（重新导入同一份 PDF 不应把文献踢出分组）。 */
        ...(folderId ? { folderId } : (existing?.folderId ? { folderId: existing.folderId } : {})),
        ...(existing?.ocrDonePages ? { ocrDonePages: existing.ocrDonePages } : {}),
        importedAt: Date.now(),
        contentRevision: (Number(existing?.contentRevision) || 0) + 1,
        sha256: hash,
        bytes: buffer ? buffer.length : (existing?.bytes ?? 0)
      };

      if (buffer) {
        fs.mkdirSync(FILES_DIR, { recursive: true });
        fs.writeFileSync(fileFor(id), buffer);
      }
      fs.mkdirSync(DOCS_DIR, { recursive: true });
      persistDoc(doc);

      const position = existing ? index.docs.findIndex((d) => d.id === id) : -1;
      if (position >= 0) index.docs[position] = doc;
      else index.docs.unshift(doc);
      persistIndex();
      return { ok: true, updated: Boolean(existing), doc: { ...doc, blocks: doc.blocks.length } };
    });
  }

  function removeDoc(id) {
    reloadIndexIfChanged();
    reloadNotesIfChanged();
    const target = String(id || '');
    const position = index.docs.findIndex((d) => d.id === target);
    if (position < 0) return false;
    releaseAnchor(target);
    index.docs.splice(position, 1);
    persistIndex();
    delete notes[target];
    persistNotes();
    try { fs.unlinkSync(docFile(target)); } catch {}
    try { fs.unlinkSync(fileFor(target)); } catch {}
    return true;
  }

  /* OCR 分批回写：只替换本批识别成功的页，其余页保留。块 id 按页编号（p3-b2），
     补识别其他页时已有划线不会错位。全部页完成后才清除 needsOcr。 */
  function mergeOcrBlocks(id, blocks, donePages, totalPages) {
    const doc = findDoc(String(id || ''));
    if (!doc) return null;
    const done = new Set(donePages);
    const perPage = new Map();
    const added = normalizeBlocks(blocks).map((block) => {
      const n = (perPage.get(block.page) || 0) + 1;
      perPage.set(block.page, n);
      return { ...block, id: 'p' + block.page + '-b' + n };
    });
    doc.blocks = (doc.blocks || []).filter((b) => !done.has(b.page)).concat(added)
      .sort((a, b) => (a.page || 0) - (b.page || 0));
    doc.ocrDonePages = [...new Set([...(doc.ocrDonePages || []), ...done])].sort((a, b) => a - b);
    doc.pages = doc.pages || totalPages;
    doc.needsOcr = doc.ocrDonePages.length < doc.pages;
    doc.blocksImportedAt = Date.now();
    doc.contentRevision = (Number(doc.contentRevision) || 0) + 1;
    persistDoc(doc);
    persistIndex();
    return doc;
  }

  /* ---- highlights / notes ---- */
  function noteEntry(id) {
    reloadNotesIfChanged();
    const key = String(id || '');
    if (!notes[key]) notes[key] = { highlights: [], notes: [] };
    if (!Array.isArray(notes[key].highlights)) notes[key].highlights = [];
    if (!Array.isArray(notes[key].notes)) notes[key].notes = [];
    return notes[key];
  }

  function addHighlight(id, highlight) {
    /* PDF 原页记号笔高亮：保存页码与归一化笔迹点（0..1），复用同一 highlights 存储、删除与备份链路。 */
    if (highlight?.kind === 'pdf-marker') {
      const page = Math.round(Number(highlight.page));
      if (!Number.isInteger(page) || page < 1 || page > 100000) {
        throw Object.assign(new Error('记号笔页码无效'), { status: 400 });
      }
      const raw = Array.isArray(highlight.points) ? highlight.points.slice(0, 600) : [];
      const points = [];
      for (const pt of raw) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = Number(pt[0]), y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push([Math.round(Math.max(0, Math.min(1, x)) * 10000) / 10000, Math.round(Math.max(0, Math.min(1, y)) * 10000) / 10000]);
      }
      if (points.length < 2) throw Object.assign(new Error('记号笔笔迹无效'), { status: 400 });
      const swNum = Number(highlight.strokeWidth);
      const strokeWidth = Math.round((Number.isFinite(swNum) ? Math.max(0.008, Math.min(0.09, swNum)) : 0.028) * 10000) / 10000;
      /* 框选（跨行/跨列）可带多段线段：segments 每段是 [x0,y0,x1,y1]（归一化）。 */
      const rawSegs = Array.isArray(highlight.segments) ? highlight.segments.slice(0, 200) : [];
      const segments = [];
      for (const seg of rawSegs) {
        if (!Array.isArray(seg) || seg.length < 4) continue;
        const vals = seg.slice(0, 4).map((v) => Number(v));
        if (vals.some((v) => !Number.isFinite(v))) continue;
        const clamped = vals.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000);
        segments.push(clamped);
      }
      const item = {
        id: createHash('sha1').update(JSON.stringify(highlight) + Date.now() + Math.random()).digest('hex').slice(0, 12),
        kind: 'pdf-marker',
        page,
        blockId: 'pdf-p' + page,
        points,
        ...(segments.length ? { segments } : {}),
        strokeWidth,
        quote: 'PDF 第 ' + page + ' 页记号笔',
        prefix: '',
        suffix: '',
        color: ['yellow', 'green', 'blue', 'pink'].includes(highlight.color) ? highlight.color : 'yellow',
        note: String(highlight?.note ?? '').slice(0, 2000),
        createdAt: Date.now()
      };
      const entry = noteEntry(id);
      entry.highlights.unshift(item);
      persistNotes();
      return item;
    }
    const entry = noteEntry(id);
    const item = {
      id: createHash('sha1').update(JSON.stringify(highlight) + Date.now() + Math.random()).digest('hex').slice(0, 12),
      blockId: String(highlight?.blockId ?? ''),
      quote: String(highlight?.quote ?? '').slice(0, 600),
      prefix: String(highlight?.prefix ?? '').slice(0, 64),
      suffix: String(highlight?.suffix ?? '').slice(0, 64),
      color: ['yellow', 'green', 'blue', 'pink'].includes(highlight?.color) ? highlight.color : 'yellow',
      ...(highlight?.role === 'translation' ? {
        role: 'translation',
        language: String(highlight.language ?? '').slice(0, 16),
        provider: String(highlight.provider ?? '').slice(0, 20),
        translationText: String(highlight.translationText ?? '').slice(0, 30000),
        translationVersion: String(highlight.translationVersion ?? '').slice(0, 100)
      } : {}),
      note: String(highlight?.note ?? '').slice(0, 2000),
      createdAt: Date.now()
    };
    if (!item.quote || !item.blockId) throw Object.assign(new Error('划线缺少段落或原文'), { status: 400 });
    entry.highlights.unshift(item);
    persistNotes();
    return item;
  }

  function removeHighlight(id, highlightId) {
    const entry = noteEntry(id);
    const before = entry.highlights.length;
    entry.highlights = entry.highlights.filter((h) => h.id !== String(highlightId));
    if (entry.highlights.length === before) return false;
    persistNotes();
    return true;
  }

  /* 更新划线/记号笔的可写字段（当前用于 OCR 识别后回填原文 quote）。 */
  function updateHighlight(id, highlightId, patch) {
    const entry = noteEntry(id);
    const item = entry.highlights.find((h) => h.id === String(highlightId));
    if (!item) return null;
    if (patch && patch.quote !== undefined) item.quote = String(patch.quote ?? '').trim().slice(0, 600);
    if (patch && patch.note !== undefined) item.note = String(patch.note ?? '').slice(0, 2000);
    if (patch && patch.manual !== undefined) item.manual = patch.manual === true;
    if (patch && patch.ocrVersion !== undefined) item.ocrVersion = Math.round(Number(patch.ocrVersion) || 0);
    /* 橡皮擦按轨迹擦除后回写剩余笔迹几何 */
    if (patch && Array.isArray(patch.segments)) {
      const segs = [];
      for (const seg of patch.segments.slice(0, 400)) {
        if (!Array.isArray(seg) || seg.length < 4) continue;
        const vals = seg.slice(0, 4).map((v) => Number(v));
        if (vals.some((v) => !Number.isFinite(v))) continue;
        segs.push(vals.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000));
      }
      item.segments = segs;
      item.points = segs.length
        ? [[segs[0][0], segs[0][1]], [segs[segs.length - 1][2], segs[segs.length - 1][3]]]
        : [];
    }
    if (patch && Array.isArray(patch.points)) {
      const pts = [];
      for (const pt of patch.points.slice(0, 1200)) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = Number(pt[0]), y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        pts.push([Math.round(Math.max(0, Math.min(1, x)) * 10000) / 10000, Math.round(Math.max(0, Math.min(1, y)) * 10000) / 10000]);
      }
      item.points = pts;
    }
    persistNotes();
    return item;
  }

  /* 问答记录：每篇保留最近 100 条。 */
  function addQa(id, turn) {
    if (!findDoc(String(id || ''))) throw Object.assign(new Error('文献不存在'), { status: 404 });
    const item = {
      id: createHash('sha1').update(String(turn?.question) + Date.now() + Math.random()).digest('hex').slice(0, 12),
      question: String(turn?.question ?? '').slice(0, 4000),
      answer: String(turn?.answer ?? '').slice(0, 20000),
      scope: turn?.scope === '*' ? '*' : String(id),
      sources: (Array.isArray(turn?.sources) ? turn.sources : []).slice(0, 20).map((s) => ({
        docId: String(s?.docId ?? ''), blockId: String(s?.blockId ?? ''), title: String(s?.title ?? '').slice(0, 100)
      })),
      createdAt: Date.now()
    };
    if (!item.question || !item.answer) throw Object.assign(new Error('问答记录不完整'), { status: 400 });
    const entry = noteEntry(id);
    entry.qa = [...(entry.qa || []), item].slice(-100);
    persistNotes();
    return item;
  }

  function removeQa(id, qaId) {
    const entry = noteEntry(id);
    const before = (entry.qa || []).length;
    entry.qa = (entry.qa || []).filter((t) => t.id !== qaId);
    if (entry.qa.length === before) return false;
    persistNotes();
    return true;
  }

  function addNote(id, note) {
    const entry = noteEntry(id);
    const item = {
      id: createHash('sha1').update(JSON.stringify(note) + Date.now() + Math.random()).digest('hex').slice(0, 12),
      blockId: String(note?.blockId ?? ''),
      ...(note?.role === 'translation' ? {
        role: 'translation', quote: String(note.quote ?? '').slice(0, 600),
        language: String(note.language ?? '').slice(0, 16)
      } : {}),
      body: String(note?.body ?? '').slice(0, 8000),
      createdAt: Date.now()
    };
    if (!item.body.trim()) throw Object.assign(new Error('笔记内容为空'), { status: 400 });
    entry.notes.unshift(item);
    persistNotes();
    return item;
  }

  function removeNote(id, noteId) {
    const entry = noteEntry(id);
    const before = entry.notes.length;
    entry.notes = entry.notes.filter((n) => n.id !== String(noteId));
    if (entry.notes.length === before) return false;
    persistNotes();
    return true;
  }

  /* ---- original file ---- */
  function originalFile(id) {
    const file = fileFor(String(id || ''));
    if (!safeFileName(id) || !fs.existsSync(file)) return null;
    return fs.readFileSync(file);
  }

  return {
    listDocs, getDoc, importDocument, listAnnotations, listFolders, originalFile, normalizeBlocks, sha256,
    ...Object.fromEntries([
      ['removeDoc', removeDoc], ['updateReadingStatus', updateReadingStatus],
      ['addFolder', addFolder], ['updateFolder', updateFolder], ['reorderFolders', reorderFolders],
      ['removeFolder', removeFolder], ['moveDocToFolder', moveDocToFolder],
      ['addHighlight', addHighlight], ['removeHighlight', removeHighlight], ['updateHighlight', updateHighlight],
      ['addNote', addNote], ['removeNote', removeNote], ['addQa', addQa], ['removeQa', removeQa],
      ['mergeOcrBlocks', mergeOcrBlocks]
    ].map(([name, fn]) => [name, (...args) => withLibraryLock(() => fn(...args))]))
  };
}

/* Accept "2301.12345", "https://arxiv.org/abs/2301.12345v2", "arxiv:2301.12345". */
function parseArxivId(input) {
  const text = String(input ?? '').trim();
  const m = text.match(/(\d{4}\.\d{4,5})(v\d+)?/);
  return m ? m[1] + (m[2] ?? '') : '';
}

module.exports = { createLibrary, parseArxivId, normalizeBlocks };
