import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const PACKAGE_DIR = fileURLToPath(new URL('.', import.meta.url))
const PUBLIC_DIR = join(PACKAGE_DIR, 'public')
const API_PREFIX = '/api/pandora-rss-reader'
const PANEL_BUILD = '20261207-19'

export const inject = ['webServer']

export function isLoopback(req) {
  const address = String(req.socket?.remoteAddress ?? req.connection?.remoteAddress ?? '')
  /* Strip the port and unwrap IPv6 brackets properly: a naive replace+split(':') turns
     "[::1]:55956" into "" and wrongly rejects legitimate IPv6 loopback requests. */
  const rawHost = String(req.headers?.host ?? '').trim()
  let host = rawHost
  if (host.startsWith('[')) {
    const close = host.indexOf(']')
    host = close > 0 ? host.slice(1, close) : host.slice(1)
  } else {
    host = host.split(':')[0]
  }
  host = host.toLowerCase()
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) return false
  const origin = String(req.headers?.origin ?? '').trim()
  if (origin && origin !== 'null') {
    let originHost = ''
    try { originHost = new URL(origin).hostname.toLowerCase() } catch { return false }
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(originHost)) return false
  }
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address) && req.headers?.['sec-fetch-site'] !== 'cross-site'
}

const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
function send(res, status, payload, type = 'application/json; charset=utf-8') {
  res.statusCode = status
  res.setHeader('content-type', type)
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', CONTENT_SECURITY_POLICY)
  res.end(type.startsWith('application/json') ? JSON.stringify(payload) : payload)
}

async function readBody(req, maxBytes = 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw Object.assign(new Error('请求内容过大'), { status: 413 })
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try { return JSON.parse(raw) } catch { throw Object.assign(new Error('JSON 格式无效'), { status: 400 }) }
}

function buildTool(reader) {
  return {
    name: 'rss_reader',
    description: 'Use the shared RSS reader. When the user asks about the article currently open in the RSS panel, call get_current_item first to retrieve it for summarization, explanation, translation, or discussion. Also list/search/read feed items, refresh sources, and share read/star state with the UI and other agents.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list_sources', 'list_items', 'get_item', 'get_current_item', 'set_item_state', 'refresh_source', 'mark_all_read'], description: 'RSS reader operation. refresh_source and get_item require sourceId; set_item_state requires itemKey returned by list_items; mark_all_read optionally takes sourceId.' },
        sourceId: { type: 'string', description: 'Source id. Omit for list_items to search all sources.' },
        itemId: { type: 'string', description: 'Feed item id, used by get_item.' },
        itemKey: { type: 'string', description: 'Stable itemKey returned by list_items, required by set_item_state.' },
        query: { type: 'string', description: 'Optional case-insensitive search over title, summary, author and source name.' },
        filter: { type: 'string', enum: ['all', 'unread', 'starred'], description: 'Optional item state filter; defaults to all.' },
        kind: { type: 'string', enum: ['read', 'starred'], description: 'State to change for set_item_state.' },
        enabled: { type: 'boolean', description: 'Whether the item is read or starred.' },
        limit: { type: 'number', description: 'Maximum returned items (1–50, default 20).' },
        refresh: { type: 'boolean', description: 'Fetch from upstream instead of using a fresh cache.' }
      },
      required: ['action']
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    timeoutMs: 45000,
    async execute(input = {}) {
      const action = String(input.action ?? '')
      if (action === 'list_sources') return { sources: reader.listSources(), readingState: reader.getReadingState() }
      if (action === 'get_current_item') { const item = reader.getCurrentItem(); return { item, ...(item ? {} : { message: '阅读器当前没有已选中的文章。' }) } }
      if (action === 'set_item_state') {
        if (!['read', 'starred'].includes(input.kind)) throw new Error('kind must be read or starred')
        if (typeof input.itemKey !== 'string' || !input.itemKey.trim()) throw new Error('itemKey returned by list_items is required')
        return { readingState: reader.markItemState(input.kind, input.itemKey, input.enabled === true) }
      }
      if (action === 'mark_all_read') {
        const all = reader.listSources()
        const only = input.sourceId ? all.filter((source) => source.id === input.sourceId) : all
        if (!only.length) return { ok: true, marked: 0, message: input.sourceId ? '订阅源不存在' : '没有可标记的订阅源' }
        const feeds = await Promise.all(only.map(async (source) => {
          try { return await reader.loadFeed(source.id, false) } catch { return { source, items: [] } }
        }))
        const marked = []
        for (const feed of feeds) {
          for (const item of feed.items ?? []) {
            const key = String(item.itemKey || reader.getItemStateKey(feed.source?.id, item) || '')
            if (key) marked.push(key)
          }
        }
        if (marked.length) reader.markItemsState('read', marked, true)
        return { ok: true, marked: marked.length, sources: only.map((source) => source.id) }
      }
      if (action === 'refresh_source' && !input.sourceId) throw new Error('sourceId is required for refresh_source')
      if (!['list_items', 'get_item', 'refresh_source'].includes(action)) throw new Error('Unknown RSS reader action')
      const sources = reader.listSources()
      const selected = input.sourceId ? sources.filter((source) => source.id === input.sourceId) : sources
      if (!selected.length) {
        if (sources.length === 0 && action === 'list_items' && !input.sourceId) return { items: [], count: 0, sources: [], readingState: reader.getReadingState() }
        throw new Error('RSS source not found')
      }
      if (action === 'get_item' && !input.sourceId) throw new Error('sourceId is required for get_item to avoid ambiguous item ids')
      const feeds = await Promise.all(selected.map(async (source) => {
        try { return await reader.loadFeed(source.id, input.refresh === true || action === 'refresh_source') }
        catch (error) { return { source, items: [], error: String(error?.message ?? error) } }
      }))
      if (action === 'refresh_source' && feeds[0]?.error) throw new Error('刷新订阅源失败：' + feeds[0].error)
      const state = reader.getReadingState()
      const read = new Set(state.read)
      const starred = new Set(state.starred)
      let items = feeds.flatMap((feed) => (feed.items ?? []).map((item) => ({
        ...item,
        sourceId: feed.source?.id,
        sourceName: feed.source?.name,
        itemKey: String(item.itemKey || reader.getItemStateKey(feed.source?.id, item) || ''),
        isRead: Boolean(item.itemKey || reader.getItemStateKey(feed.source?.id, item)) && read.has(String(item.itemKey || reader.getItemStateKey(feed.source?.id, item))),
        isStarred: Boolean(item.itemKey || reader.getItemStateKey(feed.source?.id, item)) && starred.has(String(item.itemKey || reader.getItemStateKey(feed.source?.id, item)))
      })))
      if (action === 'refresh_source') {
        const feed = feeds[0]
        if (feed.error) throw new Error('刷新订阅源失败：' + feed.error)
        return { ok: true, source: feed.source, count: feed.items?.length ?? 0, updatedAt: feed.updatedAt ?? null }
      }
      if (action === 'get_item') {
        const found = items.find((item) => String(item.id ?? item.url ?? item.title) === String(input.itemId))
        if (!found) throw new Error('RSS item not found')
        return { item: found }
      }
      const query = String(input.query ?? '').trim().toLocaleLowerCase()
      if (query) items = items.filter((item) => [item.title, item.desc, item.descZh, item.author, item.sourceName].some((part) => String(part ?? '').toLocaleLowerCase().includes(query)))
      if (input.filter === 'unread') items = items.filter((item) => !item.isRead)
      if (input.filter === 'starred') items = items.filter((item) => item.isStarred)
      const limit = Math.max(1, Math.min(50, Number(input.limit) || 20))
      return { items: items.slice(0, limit), count: items.length, sources: feeds.map((feed) => ({ ...feed.source, warning: feed.warning ?? null, error: feed.error ?? null })), readingState: state }
    }
  }
}

export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? { info() {}, warn() {}, error() {} }
  const dataDir = resolve(String(config.dataDir || join(homedir(), '.pandora-rss-reader')))
  mkdirSync(dataDir, { recursive: true })
  const previousDataDir = process.env.DSH_RSS_READER_DATA_DIR
  process.env.DSH_RSS_READER_DATA_DIR = dataDir
  let reader
  try {
    const corePath = require.resolve('./server.cjs')
    delete require.cache[corePath]
    reader = require(corePath)
  }
  finally {
    if (previousDataDir === undefined) delete process.env.DSH_RSS_READER_DATA_DIR
    else process.env.DSH_RSS_READER_DATA_DIR = previousDataDir
  }

  const token = randomBytes(32).toString('hex')
  /* webServer does not necessarily await our return value, so a rejected promise would surface as an
     unhandled rejection and terminate the whole Host. The async body must never be able to reject. */
  const handleRequest = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const admissionService = (() => { try { return ctx.get?.('connection') ?? ctx.connection } catch { return undefined } })()
    let rejection
    try { rejection = admissionService?.requestRejection?.(req) } catch { rejection = undefined }
    if (rejection === 403 || !isLoopback(req) || req.headers?.['sec-fetch-site'] === 'cross-site') {
      return send(res, 403, { error: '本机 Pandora RSS Reader 拒绝跨站或非本机请求' })
    }
    const route = url.pathname.slice(API_PREFIX.length).replace(/^\/+/, '').replace(/\/+$/, '')
    if (route === 'ui' && req.method === 'GET') {
      const htmlPath = join(PUBLIC_DIR, 'index.html')
      if (!existsSync(htmlPath)) return send(res, 404, { error: '阅读器页面文件缺失' })
      const html = readFileSync(htmlPath, 'utf8')
        /* Rewrite every panel script to the host prefix. Vendor bundles must be
           rewritten too: they load before app.js, and an un-prefixed /static/vendor/...
           path does not exist on the host, so marked/DOMPurify would 404 and README
           rendering would silently fall back to escaped raw text. */
        .replace(/<script src="\/static\/vendor\/(marked\.umd\.js|purify\.min\.js)(?:\?[^\"]*)?"><\/script>/g,
          (_m, name) => `<script src="${API_PREFIX}/static/vendor/${name}?v=${PANEL_BUILD}"></script>`)
        .replace(/<script src="\/static\/app\.js(?:\?[^\"]*)?"><\/script>/, `<script>window.__RSS_READER__={base:${JSON.stringify(API_PREFIX)},token:${JSON.stringify(token)},build:${JSON.stringify(PANEL_BUILD)}};</script><script src="${API_PREFIX}/static/app.js?v=${PANEL_BUILD}"></script>`)
      return send(res, 200, html, 'text/html; charset=utf-8')
    }
    if (route === 'static/app.js' && req.method === 'GET') {
      const scriptPath = join(PUBLIC_DIR, 'app.js')
      return existsSync(scriptPath) ? send(res, 200, readFileSync(scriptPath), 'application/javascript; charset=utf-8') : send(res, 404, { error: '阅读器脚本文件缺失' })
    }
    /* Vendored browser libraries (marked, DOMPurify). Served unauthenticated like
       static/app.js because the panel loads them before it holds a token; they are
       static, read-only assets resolved by exact allowlisted name, never by path
       join against user input. */
    if (route === 'static/vendor/marked.umd.js' || route === 'static/vendor/purify.min.js') {
      const vendorPath = join(PUBLIC_DIR, 'vendor', route === 'static/vendor/marked.umd.js' ? 'marked.umd.js' : 'purify.min.js')
      return existsSync(vendorPath) ? send(res, 200, readFileSync(vendorPath), 'application/javascript; charset=utf-8') : send(res, 404, { error: '阅读器依赖脚本缺失' })
    }
    if (route === 'token' && req.method === 'GET') return send(res, 200, { token })
    if (String(req.headers?.['x-pandora-rss-reader-token'] ?? '') !== token) return send(res, 401, { error: '阅读器凭证缺失或已失效，请刷新面板' })

    try {
      if (route === 'api/state' && req.method === 'GET') return send(res, 200, reader.getState())
      if (route === 'api/health' && req.method === 'GET') return send(res, 200, reader.getState().health)
      if (route === 'api/config' && req.method === 'GET') return send(res, 200, reader.getConfig())
      if (route === 'api/config' && req.method === 'POST') return send(res, 200, { ok: true, config: reader.updateConfig(await readBody(req)) })
      if (route === 'api/proxy-test' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, await reader.testProxy(b.proxy))
      }
      if (route === 'api/translation-provider' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, reader.updateTranslationProvider(b.translationProvider)) }
      if (route === 'api/translation-state' && req.method === 'GET') return send(res, 200, { articleKeys: reader.getTranslatedArticleKeys(url.searchParams.get('targetLanguage') ?? '') })
      if (route === 'api/translation-variants' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, { variants: reader.getTranslationVariants(String(b.articleKey ?? ''), String(b.source ?? ''), String(b.targetLanguage ?? 'zh-CN')) })
      }
      if (route === 'api/translation-variant' && req.method === 'POST') {
        const b = await readBody(req)
        const variant = reader.getTranslationVariant(b.cacheKey, b.articleKey, b.sourceHash, b.targetLanguage)
        return variant ? send(res, 200, variant) : send(res, 404, { error: '译本不存在或已过期' })
      }
      if (route === 'api/translation-variant-delete' && req.method === 'POST') {
        const b = await readBody(req)
        const result = reader.deleteTranslationVariant(b.cacheKey, b.articleKey)
        return result.deleted ? send(res, 200, result) : send(res, 404, { error: '译本不存在或已被删除' })
      }
      if (route === 'api/translate' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, await reader.translateText(b.text, { provider: b.provider, sourceLanguage: b.sourceLanguage, targetLanguage: b.targetLanguage, articleKey: b.articleKey, articleTitle: b.articleTitle, cacheOnly: b.cacheOnly === true }))
      }
      if (route === 'api/sources' && req.method === 'POST') return send(res, 200, { ok: true, source: await reader.addSource(await readBody(req)) })
      if (route === 'api/sources' && req.method === 'GET') return send(res, 200, { sources: reader.listSources() })
      if (route === 'api/sources' && req.method === 'PUT') {
        const source = reader.updateSource(await readBody(req))
        return source ? send(res, 200, { ok: true, source }) : send(res, 404, { error: '订阅源不存在' })
      }
      const sourceMatch = route.match(/^api\/sources\/([^/]+)(?:\/(refresh))?$/)
      if (sourceMatch && req.method === 'DELETE' && !sourceMatch[2]) return reader.removeSource(decodeURIComponent(sourceMatch[1])) ? send(res, 200, { ok: true }) : send(res, 404, { error: '订阅源不存在' })
      if (sourceMatch && req.method === 'POST' && sourceMatch[2]) {
        const feed = await reader.refreshSourceNow(decodeURIComponent(sourceMatch[1]))
        return send(res, 200, { ok: true, count: feed.items?.length ?? 0, updatedAt: feed.updatedAt ?? null, stale: feed.stale === true })
      }
      if (route === 'api/feed' && req.method === 'GET') return send(res, 200, await reader.loadFeed(url.searchParams.get('id'), url.searchParams.get('refresh') === '1'))
      if (route === 'api/recommended' && req.method === 'GET') return send(res, 200, { recommended: reader.getRecommended() })
      if (route === 'api/readme' && req.method === 'GET') return send(res, 200, await reader.getReadme(url.searchParams.get('owner') ?? '', url.searchParams.get('repo') ?? '', url.searchParams.get('file') ?? ''))
      if (route === 'api/reading-state' && req.method === 'GET') return send(res, 200, reader.getReadingState())
      if (route === 'api/reading-state/import' && req.method === 'POST') return send(res, 200, reader.importReadingState(await readBody(req)))
      if (route === 'api/reading-state/item' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, { readingState: reader.markItemState(b.kind, b.key, b.enabled === true) })
      }
      if (route === 'api/reading-state/items' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, { readingState: reader.markItemsState(b.kind, b.keys, b.enabled === true) })
      }
      if (route === 'api/article' && req.method === 'GET') {
        const address = url.searchParams.get('url') ?? ''
        return send(res, 200, await reader.getArticle(address))
      }
      if (route === 'api/current-item' && req.method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, { ok: true, item: reader.setCurrentItem(b.item) })
      }
      return send(res, 404, { error: '未知的 Pandora RSS Reader 路由' })
    } catch (error) {
      logger.warn?.('[pandora-rss-reader] ' + String(error?.message ?? error))
      return send(res, error.status ?? 400, { error: String(error?.message ?? error) })
    }
  }
  const handler = (req, res) => {
    handleRequest(req, res).catch((error) => {
      logger.warn?.('[pandora-rss-reader] uncaught: ' + String(error?.message ?? error))
      try { send(res, error?.status ?? 500, { error: String(error?.message ?? error) }) } catch {}
    })
  }

  ctx.effect?.(() => {
    let webServer
    try { webServer = ctx.get?.('webServer') ?? ctx.webServer } catch { webServer = ctx.webServer }
    if (!webServer || typeof webServer.register !== 'function') {
      logger.warn?.('[pandora-rss-reader] webServer service unavailable; UI route skipped')
      return () => { try { reader.cancelBackgroundRefreshes?.() } catch {} }
    }
    const disposeRoutes = webServer.register({ kind: 'prefix', path: API_PREFIX, handler })
    return () => {
      try { disposeRoutes?.() } catch {}
      try { reader.cancelBackgroundRefreshes?.() } catch {}
    }
  }, 'pandora-rss-reader: web routes')

  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (toolCtx) => {
      if (typeof toolCtx.effect === 'function') toolCtx.effect(() => toolCtx.tools.register(buildTool(reader)), 'pandora-rss-reader: agent tool')
      else toolCtx.tools.register(buildTool(reader))
    })
  }
  logger.info?.('[pandora-rss-reader] host module initialized')
}
