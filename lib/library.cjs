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
const { readJSONFile, writeJSON } = require('./data-files.cjs');

const MAX_BLOCKS = 4000;
const MAX_BLOCK_CHARS = 8000;
const MAX_TITLE = 200;
const ARXIV_PDF_BASE = 'https://arxiv.org/pdf/';
const { extractEbook, htmlToBlocks } = require('./ebook.cjs');
const { createArticleFetcher } = require('./article.cjs');

/* 网页正文抓不到段落时，按句子把纯文本切成可读的块。 */
function textToBlocks(text) {
  const value = String(text || '').trim();
  if (!value) return [];
  const chunks = [];
  let rest = value;
  while (rest.length > 1200) {
    const cut = rest.lastIndexOf('。', 1200);
    const at = cut > 200 ? cut + 1 : 1200;
    chunks.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean).map((text) => ({ type: 'p', text }));
}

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
  /* 网页 / 博客导入：正文提取走现成的 article 提取器（自带 SSRF 防护，requestPublic 会拒绝内网地址）。 */
  const fetchArticleText = createArticleFetcher({ requestPublic });

  /* 数据文件损坏时不静默当成空库：先把原文件备份成 .corrupt-<时间戳>，
     再报错提示主人，绝不让下一次导入把旧索引整份盖掉。 */
  const warnings = [];
  function loadDataFile(file, label, fallback) {
    const result = readJSONFile(file);
    if (!result.exists) return fallback;
    if (result.ok) return result.value;
    const backup = file + '.corrupt-' + Date.now();
    try { fs.copyFileSync(file, backup); } catch (e) {}
    warnings.push(label + '文件损坏（' + String(result.error?.message ?? result.error) + '），已备份到 ' + backup + '；当前按空数据启动，请检查后从备份恢复。');
    console.warn('[pandora-rss-reader] ' + warnings[warnings.length - 1]);
    return fallback;
  }

  let index = loadDataFile(INDEX_FILE, '文献索引', null);
  if (!index || !Array.isArray(index.docs)) index = { docs: [] };
  let notes = loadDataFile(NOTES_FILE, '划线笔记', null);
  if (!notes || typeof notes !== 'object') notes = {};
  /* 分组（folders）：与订阅源的文件夹同一套模型 — { id, name }，文献通过可选的 folderId 引用；
     没有 folderId 的文献留在顶层。删除分组只把文献移回顶层，从不删文献。 */
  let folders = loadDataFile(LIB_FOLDERS_FILE, '文献分组', []);
  if (!Array.isArray(folders)) folders = [];
  /* 写失败必须报错给前端：悄悄吞掉的话，主人以为保存成功了，实际数据丢了。 */
  function persistIndex() {
    if (!writeJSON(INDEX_FILE, index)) throw Object.assign(new Error('无法保存文献索引，请检查数据目录是否可写'), { status: 500 });
  }
  function persistNotes() {
    if (!writeJSON(NOTES_FILE, notes)) throw Object.assign(new Error('无法保存划线与笔记，请检查数据目录是否可写'), { status: 500 });
  }
  function persistFolders() { if (!writeJSON(LIB_FOLDERS_FILE, folders)) throw new Error('无法保存文献分组'); }

  function docFile(id) { return path.join(DOCS_DIR, safeFileName(id) + '.json'); }
  function fileFor(id) { return path.join(FILES_DIR, safeFileName(id) + '.pdf'); }
  /* 单篇文献的正文文件同样要检查写入结果。 */
  function persistDoc(doc) {
    if (!writeJSON(docFile(doc.id), doc)) throw Object.assign(new Error('无法保存文献内容，请检查数据目录是否可写'), { status: 500 });
  }

  function findDoc(id) {
    return index.docs.find((d) => d.id === id) || null;
  }

  /* ---- listing ---- */
  function listDocs() {
    return index.docs.map((d) => ({
      id: d.id, kind: d.kind, title: d.title, author: d.author || '', source: d.source || '',
      url: d.url || '', lang: d.lang || '', blocks: Array.isArray(d.blocks) ? d.blocks.length : 0,
      importedAt: d.importedAt || 0, pages: d.pages || 0, needsOcr: d.needsOcr === true,
      folderId: d.folderId || '', format: d.format || '',
      hasFile: Boolean(safeFileName(d.id) && fs.existsSync(fileFor(d.id))),
      noteCount: countNotes(d.id)
    }));
  }

  /* ---- 分组（folders） ---- */
  function listFolders() { return folders.map((f) => ({ ...f })); }
  function addFolder(body) {
    const name = String(body?.name ?? '').trim().slice(0, 60);
    if (!name) throw Object.assign(new Error('分组名不能为空'), { status: 400 });
    if (folders.some((f) => f.name === name)) throw Object.assign(new Error('分组已存在：' + name), { status: 409 });
    const folder = { id: 'lf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), name };
    folders.push(folder);
    persistFolders();
    return { ...folder };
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
    if (fid) doc.folderId = fid; else delete doc.folderId;
    persistIndex();
    persistDoc(doc);
    return listDocs().find((d) => d.id === doc.id) || null;
  }
  function countNotes(id) {
    const entry = notes[id];
    if (!entry) return 0;
    return (Array.isArray(entry.highlights) ? entry.highlights.length : 0) +
      (Array.isArray(entry.notes) ? entry.notes.length : 0);
  }

  function getDoc(id) {
    const doc = findDoc(String(id || ''));
    if (!doc) return null;
    return {
      ...doc,
      blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
      highlights: (notes[doc.id]?.highlights) || [],
      notes: (notes[doc.id]?.notes) || []
    };
  }

  /* ---- import ---- */
  async function importDocument(payload) {
    const kind = ['pdf', 'ebook', 'arxiv', 'web'].includes(payload?.kind) ? payload.kind : 'web';
    /* let：arXiv 导入时会被改写成真正的 PDF 地址（url = pdfUrl）。 */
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
    } else if (kind === 'web' && !blocks.length) {
      /* 网页 / 博客链接：前端只给一个 URL，后端自己抓正文并切成段落块。
         没有正文就别入库，免得留下一个空壳文献。 */
      if (!url) throw Object.assign(new Error('请提供网页链接'), { status: 400 });
      let article;
      try {
        article = await fetchArticleText(url);
      } catch (error) {
        throw Object.assign(new Error(String(error?.message ?? error)), { status: error?.status || 400 });
      }
      if (!article || (!article.html && !article.text)) {
        throw Object.assign(new Error(String(article?.message ?? '没有可入库的内容：原网页没有可提取的正文')), { status: 400 });
      }
      const articleBlocks = article.html ? htmlToBlocks(article.html) : [];
      blocks = normalizeBlocks(articleBlocks.length ? articleBlocks : textToBlocks(article.text));
      if (!blocks.length) {
        throw Object.assign(new Error(String(article?.message ?? '没有可入库的内容：原网页没有可提取的正文')), { status: 400 });
      }
      url = article.url || url;
      if (!title) {
        /* 标题优先用文章自带的；没有就从第一个标题块里取；再没有就用链接。 */
        const heading = blocks.find((b) => /^h[1-6]$/.test(b.type))?.text;
        title = String(article.title || heading || '').trim().slice(0, MAX_TITLE);
      }
      if (!source) source = '网页';
    }

    /* needsOcr 是显式标记（扫描版 PDF 抽不出文字时由前端传入）：即使没有 blocks 也允许入库，
       这样原件能存下来、等 OCR 后再回填正文。 */
    if (!blocks.length && !buffer && payload?.needsOcr !== true) {
      throw Object.assign(new Error('没有可入库的内容：请提供正文段落或 PDF 文件'), { status: 400 });
    }
    if (!title) title = url || (buffer ? (kind === 'ebook' ? '未命名电子书' : '未命名 PDF') : '未命名文献');
    if (!blocks.length && buffer) needsOcr = true;

    /* Deduplicate by content hash: re-importing the same PDF updates in place instead of adding a
       second copy (the EasyRead behaviour the reader's marks depend on). */
    const hash = buffer ? sha256(buffer) : sha256(title + '|' + url + '|' + blocks.map((b) => b.text).join('\n'));
    const existing = index.docs.find((d) => d.sha256 === hash);
    const id = existing ? existing.id : hash.slice(0, 16);

    const doc = {
      id, kind, title, author, source: source || (kind === 'arxiv' ? 'arXiv' : kind === 'pdf' ? 'PDF 导入' : kind === 'ebook' ? (format ? format.toUpperCase() + ' 电子书' : '电子书') : '网页'),
      url, lang, blocks: blocks.length ? blocks : (existing?.blocks ?? []),
      ...(kind === 'ebook' ? { toc } : (Array.isArray(existing?.toc) ? { toc: existing.toc } : {})),
      ...(format ? { format } : {}),
      pages: pages || (existing?.pages ?? 0),
      needsOcr: needsOcr || (!blocks.length && Boolean(existing?.needsOcr)),
      /* 未指定分组时沿用原文献的分组（重新导入同一份 PDF 不应把文献踢出分组）。 */
      ...(folderId ? { folderId } : (existing?.folderId ? { folderId: existing.folderId } : {})),
      importedAt: Date.now(),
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
  }

  function removeDoc(id) {
    const target = String(id || '');
    const position = index.docs.findIndex((d) => d.id === target);
    if (position < 0) return false;
    index.docs.splice(position, 1);
    persistIndex();
    delete notes[target];
    persistNotes();
    try { fs.unlinkSync(docFile(target)); } catch {}
    try { fs.unlinkSync(fileFor(target)); } catch {}
    return true;
  }

  /* OCR 完成后回写段落块：替换 blocks、清掉 needsOcr，但保留文献 id 和已有划线/笔记。
     块 id 按新顺序重新分配（b1、b2…），所以 OCR 前的划线会失效——这是预期行为：
     扫描版在 OCR 前本来就没有 blocks，不可能有划线。 */
  function replaceBlocks(id, blocks) {
    const doc = findDoc(String(id || ''));
    if (!doc) return null;
    doc.blocks = normalizeBlocks(blocks);
    doc.needsOcr = false;
    doc.blocksImportedAt = Date.now();
    persistDoc(doc);
    persistIndex();
    return doc;
  }

  /* OCR 逐页合并：块 id 按页固定（p3-b2），补识别或重试失败页都不会让已有划线错位。
     pageMap: { [页码]: blocks[] }。只覆盖这些页，其余页的块原样保留。
     全部页都识别完之前不摘掉 needsOcr，主人可以续跑。 */
  function mergeOcrPages(id, pageMap, options = {}) {
    const doc = findDoc(String(id || ''));
    if (!doc) return null;
    const existing = Array.isArray(doc.blocks) ? doc.blocks : [];
    const isOcrBlock = (id) => /^p\d+-b\d+$/.test(String(id || ''));
    /* 文字抽取出来的块（b1、b2…）保持原样，OCR 块按页归组。 */
    const plain = existing.filter((b) => !isOcrBlock(b.id));
    const byPage = new Map();
    for (const block of existing) {
      const m = /^p(\d+)-b\d+$/.exec(String(block.id || ''));
      if (!m) continue;
      const page = Number(m[1]);
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page).push(block);
    }
    for (const [rawPage, blocks] of Object.entries(pageMap || {})) {
      const page = Number(rawPage);
      if (!Number.isFinite(page) || page < 1) continue;
      const list = Array.isArray(blocks) ? blocks : [];
      byPage.set(page, list.map((block, i) => ({
        id: 'p' + page + '-b' + (i + 1),
        type: String(block?.type ?? 'p'),
        text: String(block?.text ?? '').trim().slice(0, MAX_BLOCK_CHARS),
        page
      })).filter((block) => block.text));
    }
    const donePages = Array.from(byPage.keys()).sort((a, b) => a - b);
    const flatPages = donePages.map((page) => byPage.get(page)).flat();
    doc.blocks = plain.concat(flatPages);
    doc.ocrDonePages = donePages;
    const totalPages = Number(options.totalPages) || doc.ocrTotalPages || 0;
    doc.ocrTotalPages = totalPages;
    /* 还有页没识别就不摘 needsOcr，OCR 按钮会一直留着，可以续跑。 */
    doc.needsOcr = totalPages ? donePages.length < totalPages : false;
    doc.blocksImportedAt = Date.now();
    persistDoc(doc);
    persistIndex();
    return { doc, donePages, totalPages, remaining: Math.max(0, totalPages - donePages.length) };
  }

  /* ---- highlights / notes ---- */
  function noteEntry(id) {
    const key = String(id || '');
    if (!notes[key]) notes[key] = { highlights: [], notes: [] };
    if (!Array.isArray(notes[key].highlights)) notes[key].highlights = [];
    if (!Array.isArray(notes[key].notes)) notes[key].notes = [];
    return notes[key];
  }

  function addHighlight(id, highlight) {
    const entry = noteEntry(id);
    const item = {
      id: createHash('sha1').update(JSON.stringify(highlight) + Date.now() + Math.random()).digest('hex').slice(0, 12),
      blockId: String(highlight?.blockId ?? ''),
      quote: String(highlight?.quote ?? '').slice(0, 600),
      prefix: String(highlight?.prefix ?? '').slice(0, 64),
      suffix: String(highlight?.suffix ?? '').slice(0, 64),
      color: ['yellow', 'green', 'blue', 'pink'].includes(highlight?.color) ? highlight.color : 'yellow',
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

  /* 批量清除某篇文献的全部划线（笔记保留）：一次请求搞定，
     不要让前端一条条删 —— 几十条划线就是几十个请求。 */
  function clearHighlights(id) {
    const key = String(id || '');
    if (!findDoc(key)) throw Object.assign(new Error('文献不存在'), { status: 404 });
    const entry = notes[key];
    const count = entry && Array.isArray(entry.highlights) ? entry.highlights.length : 0;
    if (!count) return { cleared: 0 };
    if (!entry) notes[key] = { highlights: [], notes: [] };
    else entry.highlights = [];
    persistNotes();
    return { cleared: count };
  }

  function addNote(id, note) {
    const entry = noteEntry(id);
    const item = {
      id: createHash('sha1').update(JSON.stringify(note) + Date.now() + Math.random()).digest('hex').slice(0, 12),
      blockId: String(note?.blockId ?? ''),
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
    listDocs, getDoc, importDocument, removeDoc,
    listFolders, addFolder, updateFolder, removeFolder, moveDocToFolder,
    addHighlight, removeHighlight, clearHighlights, addNote, removeNote,
    originalFile, normalizeBlocks, sha256, replaceBlocks, mergeOcrPages,
    libraryWarnings: () => warnings.slice()
  };
}

/* Accept "2301.12345", "https://arxiv.org/abs/2301.12345v2", "arxiv:2301.12345". */
function parseArxivId(input) {
  const text = String(input ?? '').trim();
  const m = text.match(/(\d{4}\.\d{4,5})(v\d+)?/);
  return m ? m[1] + (m[2] ?? '') : '';
}

module.exports = { createLibrary, parseArxivId, normalizeBlocks };
