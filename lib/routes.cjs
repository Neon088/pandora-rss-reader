'use strict';
/*
 * Shared API route table.
 *
 * Both run modes mount exactly this table after their own admission check:
 *   - standalone (server.cjs): loopback socket + same-origin Host/Origin check;
 *   - DSH plugin (index.js):   loopback check + per-process token header.
 * Paths are given without a leading slash and without the plugin prefix, e.g. 'api/state'.
 *
 * A handler receives { req, url, params, body } where body() reads the JSON request body
 * (400 on malformed JSON, 413 when too large) and returns either a plain object (sent with 200)
 * or reply(status, payload). Errors carry their own .status; otherwise the route's errorStatus
 * (default 400) is used.
 */
const { send, readBody, httpError } = require('./http-util.cjs');
const { handleFeverRequest } = require('./fever.cjs');

const REPLY = Symbol('reply');
function reply(status, payload) {
  return { [REPLY]: true, status, payload };
}
/* Raw (non-JSON) reply: the dispatcher sends Buffers as-is with the given content type. */
function rawReply(status, payload, type) {
  return { [REPLY]: true, status, payload, type };
}

function decodeParam(value) {
  try { return decodeURIComponent(value); } catch { throw httpError(400, '路径参数编码无效'); }
}

/* Attach richer material to an article so the summary has something to work
   with. The GitHub trending feed carries only a repository's one-line
   description, which makes for a thin summary, so the repository README is
   fetched; a Hacker News entry carries only a link to its comments, so the
   article itself is fetched. Sources that already provide a body are left
   alone — no extra request. A failed fetch is not an error: the summary then
   runs on what the feed gave us. */
async function enrichArticleForSummary(reader, article) {
  const item = article && typeof article === 'object' ? article : {};
  const hasBody = Boolean(String(item.content || item['content:encoded'] || item.contentSnippet || '').trim());
  if (hasBody) return item;
  /* Hacker News entry: the feed only links to the discussion. */
  const storyUrl = String(item.storyUrl || item.url || '').trim();
  if (item.storyId && /^https?:\/\//i.test(storyUrl)) {
    try {
      const articleText = await reader.getArticle(storyUrl);
      const text = String(articleText?.text || articleText?.html || '').trim();
      if (text) return { ...item, articleText: text };
    } catch (error) { /* fall through to the feed text */ }
  }
  return item;
}

const STREAMED = Symbol('streamed');

function createRoutes(reader) {
  return [
    { method: 'GET', path: 'api/state', handler: () => reader.getState() },
    { method: 'GET', path: 'api/health', handler: () => reader.getState().health },

    { method: 'GET', path: 'api/config', handler: () => reader.getConfig() },
    { method: 'GET', path: 'api/ocr/languages', handler: async () => reader.ocrLanguages() },
    { method: 'POST', path: 'api/config', handler: async ({ body }) => ({ ok: true, config: reader.updateConfig(await body()) }) },
    { method: 'POST', path: 'api/proxy-test', errorStatus: 502, handler: async ({ body }) => reader.testProxy((await body()).proxy) },

    { method: 'POST', path: 'api/translation-provider', handler: async ({ body }) => reader.updateTranslationProvider((await body()).translationProvider) },
    { method: 'GET', path: 'api/translation-state', handler: ({ url }) => ({ articleKeys: reader.getTranslatedArticleKeys(url.searchParams.get('targetLanguage') ?? '') }) },
    {
      method: 'POST', path: 'api/translation-variants', handler: async ({ body }) => {
        const b = await body();
        return { variants: reader.getTranslationVariants(String(b.articleKey ?? ''), String(b.source ?? ''), String(b.targetLanguage ?? 'zh-CN')) };
      }
    },
    {
      method: 'POST', path: 'api/translation-variant', handler: async ({ body }) => {
        const b = await body();
        const variant = reader.getTranslationVariant(b.cacheKey, b.articleKey, b.sourceHash, b.targetLanguage);
        return variant || reply(404, { error: '译本不存在或已过期' });
      }
    },
    {
      method: 'POST', path: 'api/translation-variant-delete', handler: async ({ body }) => {
        const b = await body();
        const result = reader.deleteTranslationVariant(b.cacheKey, b.articleKey);
        return result.deleted ? result : reply(404, { error: '译本不存在或已被删除' });
      }
    },
    {
      method: 'POST', path: 'api/translate', handler: async ({ body }) => {
        const b = await body();
        return reader.translateText(b.text, { provider: b.provider, sourceLanguage: b.sourceLanguage, targetLanguage: b.targetLanguage, articleKey: b.articleKey, articleTitle: b.articleTitle, cacheOnly: b.cacheOnly === true });
      }
    },
    /* AI summary for the standalone server (the plugin build uses the DSH chat instead).
       GitHub trending entries carry only a one-line description, so the repository
       README is fetched first and used as the material; a missing README is not an
       error, the summary just runs on what the feed provided. */
    {
      method: 'POST', path: 'api/summarize', errorStatus: 502, handler: async ({ body }) => {
        const b = await body();
        const article = await enrichArticleForSummary(reader, b.article || {});
        return reader.summarizeArticle(article, { prompt: b.prompt });
      }
    },

    { method: 'GET', path: 'api/history', handler: ({ url }) => {
      const p = url.searchParams;
      return reader.queryHistory({ from: Number(p.get('from')) || 0, to: Number(p.get('to')) || Infinity, q: p.get('q') || '', sourceId: p.get('source') || '', offset: Number(p.get('offset')) || 0 });
    } },
    { method: 'POST', path: 'api/history/clean', handler: async ({ body }) => {
      const before = Number((await body()).before);
      if (!(before > 0)) throw Object.assign(new Error('缺少清理日期'), { status: 400 });
      return { removed: reader.cleanHistory(before) };
    } },
    { method: 'GET', path: 'api/article-notes', handler: ({ url }) => reader.getArticleNotes(url.searchParams.get('key') || '') },
    { method: 'POST', path: 'api/article-notes', handler: async ({ body }) => {
      const b = await body();
      return reader.changeArticleNotes(String(b.key || ''), b.item || {}, b.kind, b.data, b.removeId);
    } },
    { method: 'GET', path: 'api/sources', handler: () => ({ sources: reader.listSources() }) },
    { method: 'POST', path: 'api/sources', handler: async ({ body }) => ({ ok: true, source: await reader.addSource(await body()) }) },
    { method: 'GET', path: 'api/folders', handler: () => ({ folders: reader.listFolders() }) },
    { method: 'POST', path: 'api/folders', handler: async ({ body }) => ({ ok: true, folder: reader.addFolder(await body()) }) },
    {
      method: 'PUT', path: 'api/folders', handler: async ({ body }) => {
        const folder = reader.updateFolder(await body());
        return folder ? { ok: true, folder } : reply(404, { error: '文件夹不存在' });
      }
    },
    { method: 'PUT', path: 'api/folders/order', handler: async ({ body }) => ({ ok: true, folders: reader.reorderFolders(...await body().then((b) => [b.ids, b.before])) }) },
    {
      method: 'DELETE', path: /^api\/folders\/([^/]+)$/, handler: ({ params }) =>
        reader.removeFolder(decodeParam(params[0])) ? { ok: true } : reply(404, { error: '文件夹不存在' })
    },
    { method: 'POST', path: 'api/sources/move', handler: async ({ body }) => {
      const b = await body();
      return { ok: true, source: reader.moveSourceToFolder(b.id, b.folderId ?? '') };
    } },
    {
      method: 'PUT', path: 'api/sources/order', handler: async ({ body }) => {
        const b = await body();
        return { ok: true, sources: reader.reorderSources(b.ids) };
      }
    },
    {
      method: 'PUT', path: 'api/sources', handler: async ({ body }) => {
        const source = reader.updateSource(await body());
        return source ? { ok: true, source } : reply(404, { error: '订阅源不存在' });
      }
    },
    {
      method: 'DELETE', path: /^api\/sources\/([^/]+)$/, handler: ({ params }) =>
        reader.removeSource(decodeParam(params[0])) ? { ok: true } : reply(404, { error: '订阅源不存在' })
    },
    {
      method: 'POST', path: /^api\/sources\/([^/]+)\/refresh$/, errorStatus: 502, handler: async ({ params }) => {
        const feed = await reader.refreshSourceNow(decodeParam(params[0]));
        return { ok: true, count: feed.items?.length ?? 0, updatedAt: feed.updatedAt ?? null, stale: feed.stale === true };
      }
    },
    { method: 'GET', path: 'api/feed', errorStatus: 502, handler: ({ url }) => reader.loadFeed(url.searchParams.get('id'), url.searchParams.get('refresh') === '1') },
    { method: 'GET', path: 'api/opml/export', handler: () => ({ opml: reader.exportOpml() }) },
    { method: 'POST', path: 'api/opml/import', handler: async ({ body }) => {
      const b = await body();
      const { parseOpml } = require('./opml.cjs');
      const feeds = parseOpml(b.opml);
      return reader.importOpmlFeeds(feeds);
    } },
    { method: 'GET', path: 'api/discover', errorStatus: 502, handler: ({ url }) => reader.discoverFeeds(url.searchParams.get('url') ?? '') },
    { method: 'GET', path: 'api/cms/cards', errorStatus: 502, handler: ({ url }) => reader.extractSiteCards(url.searchParams.get('url') ?? '') },
    {
      method: 'GET', path: 'api/catalog/search', handler: ({ url }) => reader.searchCatalog(
        url.searchParams.get('q') ?? '',
        {
          category: url.searchParams.get('category') ?? '',
          language: url.searchParams.get('language') ?? '',
          limit: url.searchParams.get('limit') ?? 20,
          offset: url.searchParams.get('offset') ?? 0
        }
      )
    },
    { method: 'GET', path: 'api/catalog/stats', handler: () => reader.getCatalogStats() },
    { method: 'GET', path: 'api/catalog/categories', handler: () => ({ categories: reader.getCatalogCategories() }) },
    { method: 'GET', path: 'api/presets', handler: () => ({ presets: reader.listPresets() }) },
    { method: 'GET', path: 'api/presets/feeds', handler: ({ url }) => reader.getPresetFeeds(url.searchParams.get('id') ?? '', { perCategory: url.searchParams.get('perCategory') ?? 6 }) },
    { method: 'GET', path: 'api/article', handler: ({ url }) => reader.getArticle(url.searchParams.get('url') ?? '') },

    { method: 'GET', path: 'api/reading-state', handler: () => reader.getReadingState() },
    { method: 'GET', path: 'api/starred', handler: () => ({ items: reader.listStarred() }) },
    { method: 'POST', path: 'api/reading-state/import', handler: async ({ body }) => reader.importReadingState(await body()) },
    {
      method: 'POST', path: 'api/reading-state/item', handler: async ({ body }) => {
        const b = await body();
        return { readingState: reader.markItemState(b.kind, b.key, b.enabled === true) };
      }
    },
    {
      method: 'POST', path: 'api/reading-state/items', handler: async ({ body }) => {
        const b = await body();
        return { readingState: reader.markItemsState(b.kind, b.keys, b.enabled === true) };
      }
    },
    { method: 'POST', path: 'api/current-item', handler: async ({ body }) => ({ ok: true, item: reader.setCurrentItem((await body()).item) }) },

    /* ---- 文献库（Library）：PDF / arXiv / 博客链接导入，中英对照阅读，划线批注，AI 问答 ----
       PDF uploads arrive base64-encoded inside the JSON body (the panel extracts the text with
       pdf.js in the browser and posts the blocks back, so the Node side stays dependency-free). */
    { method: 'GET', path: 'api/library', handler: () => ({ docs: reader.libraryList() }) },
  /* 备份直接走流，不经过 JSON 正文。 */
  { method: 'GET', path: 'api/backup/export', handler: async ({ res }) => {
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    try { await reader.backupExport(res); } catch (error) { res.destroy(error); }
    return STREAMED;
  } },
  { method: 'POST', path: 'api/backup/inspect', handler: async ({ req }) => ({ info: await reader.backupInspect(req) }) },
  { method: 'POST', path: 'api/backup/stage', handler: async ({ req }) => ({ info: await reader.backupStage(req) }) },
  { method: 'GET', path: 'api/library/annotations', handler: () => ({ items: reader.libraryAnnotations() }) },
  { method: 'POST', path: 'api/library/status', handler: async ({ body }) => {
    const b = await body();
    return { ok: true, doc: reader.libraryUpdateReadingStatus(b.docId, b.status, b.opened === true) };
  } },
    /* 文献分组：与订阅源文件夹同构（{ id, name }），文献经 folderId 引用。 */
    { method: 'GET', path: 'api/library/folders', handler: () => ({ folders: reader.libraryFolders() }) },
    { method: 'PUT', path: 'api/library/folders/order', handler: async ({ body }) => ({ ok: true, folders: reader.libraryReorderFolders(...await body().then((b) => [b.ids, b.before])) }) },
    { method: 'POST', path: 'api/library/folders', handler: async ({ body }) => ({ ok: true, folder: reader.libraryAddFolder(await body()) }) },
    {
      method: 'PUT', path: 'api/library/folders', handler: async ({ body }) => {
        const folder = reader.libraryUpdateFolder(await body());
        return folder ? { ok: true, folder } : reply(404, { error: '分组不存在' });
      }
    },
    {
      method: 'DELETE', path: /^api\/library\/folders\/([^/]+)$/, handler: ({ params }) =>
        reader.libraryRemoveFolder(decodeParam(params[0])) ? { ok: true } : reply(404, { error: '分组不存在' })
    },
    { method: 'POST', path: 'api/library/move', handler: async ({ body }) => {
      const b = await body();
      return { ok: true, doc: reader.libraryMoveDoc(String(b.docId ?? ''), b.folderId ?? '') };
    } },
    /* PDF uploads arrive base64-encoded inside the JSON body (≈1.37× the file size), so this route
       needs a much larger body cap than the 1 MiB default — a 20 MB PDF would otherwise fail with 413. */
    { method: 'POST', path: 'api/library/import', errorStatus: 502, maxBody: 96 * 1024 * 1024, handler: async ({ body }) => reader.libraryImport(await body()) },
    {
      method: 'GET', path: 'api/library/doc', handler: ({ url }) => {
        const doc = reader.libraryGet(String(url.searchParams.get('id') ?? ''));
        return doc || reply(404, { error: '文献不存在' });
      }
    },
    {
      method: 'DELETE', path: /^api\/library\/([^/]+)$/, handler: ({ params }) =>
        reader.libraryRemove(decodeParam(params[0])) ? { ok: true } : reply(404, { error: '文献不存在' })
    },
    {
      method: 'POST', path: 'api/library/highlight', handler: async ({ body }) => {
        const b = await body();
        return { ok: true, highlight: reader.libraryAddHighlight(String(b.docId ?? ''), b.highlight || {}) };
      }
    },
    {
      method: 'POST', path: 'api/library/highlight-delete', handler: async ({ body }) => {
        const b = await body();
        const deleted = reader.libraryRemoveHighlight(String(b.docId ?? ''), String(b.id ?? ''));
        return { ok: true, deleted };
      }
    },
    {
      method: 'POST', path: 'api/library/highlight-update', handler: async ({ body }) => {
        const b = await body();
        const item = reader.libraryUpdateHighlight(String(b.docId ?? ''), String(b.id ?? ''), b.patch || {});
        return item ? { ok: true, highlight: item } : reply(404, { error: '划线不存在' });
      }
    },
    {
      method: 'POST', path: 'api/library/ocr-snippet', errorStatus: 502, maxBody: 16 * 1024 * 1024,
      handler: async ({ body }) => reader.libraryOcrSnippet(await body())
    },
    {
      method: 'POST', path: 'api/library/note', handler: async ({ body }) => {
        const b = await body();
        return { ok: true, note: reader.libraryAddNote(String(b.docId ?? ''), b.note || {}) };
      }
    },
    {
      method: 'POST', path: 'api/library/note-delete', handler: async ({ body }) => {
        const b = await body();
        const deleted = reader.libraryRemoveNote(String(b.docId ?? ''), String(b.id ?? ''));
        return { ok: true, deleted };
      }
    },
    /* 问答记录：带 remove 时删除一条，否则追加一条。 */
    {
      method: 'POST', path: 'api/library/qa', handler: async ({ body }) => {
        const b = await body();
        const id = String(b.docId ?? '');
        if (b.remove) return { ok: reader.libraryRemoveQa(id, String(b.remove)) };
        return { ok: true, turn: reader.libraryAddQa(id, b.turn || {}) };
      }
    },
    { method: 'POST', path: 'api/library/ask', errorStatus: 502, handler: async ({ body }) => reader.libraryAsk(await body()) },
    { method: 'POST', path: 'api/library/chat-doc', errorStatus: 502, handler: async ({ body }) => reader.libraryChatDoc(await body()) },
    /* 扫描版 PDF 的 OCR：浏览器端 pdf.js 渲染每页成 PNG，逐页传上来给视觉模型识别。 */
    /* OCR sends one base64 PNG per page (2× scale), so a 60-page scan easily exceeds the default cap. */
    { method: 'POST', path: 'api/library/ocr', errorStatus: 502, maxBody: 96 * 1024 * 1024, handler: async ({ body }) => reader.libraryOcr(await body()) },
    /* PDF 原件下载（OCR 渲染用）：返回原始 PDF 字节。 */
    {
      method: 'GET', path: 'api/library/file', errorStatus: 404, handler: ({ url }) => {
        const id = String(url.searchParams.get('id') ?? '');
        const buffer = reader.libraryFile(id);
        if (!buffer) return reply(404, { error: '文献没有 PDF 原件' });
        return rawReply(200, buffer, 'application/pdf');
      }
    },
    {
      method: 'GET', path: 'api/library/search', handler: ({ url }) => ({
        hits: reader.librarySearch(String(url.searchParams.get('q') ?? ''), Number(url.searchParams.get('limit')) || 8)
      })
    }
  ];
}

function matchRoute(route, path) {
  if (typeof route.path === 'string') return route.path === path ? [] : null;
  const match = path.match(route.path);
  return match ? match.slice(1) : null;
}

/*
 * Build the API dispatcher for a reader instance.
 * handle(req, res, path, url) resolves to true when it answered the request (including 404 for an
 * unknown api/ path) and never rejects.
 */
function createApiHandler(reader, options = {}) {
  const routes = createRoutes(reader);
  const onError = typeof options.onError === 'function' ? options.onError : () => {};
  const configProvider = typeof options.getConfig === 'function' ? options.getConfig : () => ({});

  return async function handleApi(req, res, path, url) {
    /* Fever API: POST /fever with form-encoded body. Handled before the JSON route table because
       it uses a different content type and response format. Read the raw body directly (not via
       readBody which expects JSON). */
    if ((path === 'fever' || path === 'api/fever') && req.method === 'POST') {
      try {
        const chunks = [];
        let size = 0;
        await new Promise((resolve, reject) => {
          req.on('data', (chunk) => { size += chunk.length; if (size > 1024 * 1024) { reject(httpError(413, '请求内容过大')); return; } chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); });
          req.on('end', resolve);
          req.on('error', reject);
        });
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const result = await handleFeverRequest(reader, configProvider(), {
          ...Object.fromEntries(url?.searchParams || []), ...Object.fromEntries(new URLSearchParams(rawBody))
        });
        return send(res, 200, result);
      } catch (error) {
        onError(error, { path: 'fever' });
        return send(res, Number(error?.status) || 500, { error: String(error?.message ?? error) });
      }
    }

    const candidates = routes.filter((route) => matchRoute(route, path) !== null);
    const route = candidates.find((entry) => entry.method === req.method);
    if (!route) {
      if (candidates.length) return send(res, 405, { error: '不支持的请求方法' });
      return send(res, 404, { error: '未知的 Pandora RSS Reader 路由' });
    }
    try {
      /* route.maxBody raises the default 1 MiB JSON cap for the routes that carry base64 payloads
         (library PDF import and OCR page images). The stream is still bounded, so a runaway upload
         cannot exhaust memory. */
      const result = await route.handler({ req, res, url, params: matchRoute(route, path), body: () => readBody(req, route.maxBody) });
      if (result === STREAMED) return undefined;
      if (result && result[REPLY]) return send(res, result.status, result.payload, result.type);
      return send(res, 200, result);
    } catch (error) {
      onError(error, route);
      const status = Number(error?.status) || route.errorStatus || 400;
      return send(res, status, { error: String(error?.message ?? error) });
    }
  };
}

module.exports = { createApiHandler, createRoutes, reply };
