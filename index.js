import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const PACKAGE_DIR = fileURLToPath(new URL('.', import.meta.url))
const PUBLIC_DIR = join(PACKAGE_DIR, 'public')
const API_PREFIX = '/api/pandora-rss-reader'
const PANEL_BUILD = '20261215-48'

/* Cache-busting stamp for a static asset: derived from the file's mtime so that editing app.js on
   disk immediately changes the script URL the panel requests. Without this the browser would keep
   serving its cached copy under the old ?v=<build id> URL and the panel would silently run stale
   code until the Host was restarted. */
function assetStamp (name) {
  try {
    const st = statSync(join(PUBLIC_DIR, name))
    return String(Math.floor(st.mtimeMs))
  } catch {
    return PANEL_BUILD
  }
}

/* Same as assetStamp but for files under public/vendor/. */
function vendorStamp (name) {
  try {
    const st = statSync(join(PUBLIC_DIR, 'vendor', name))
    return String(Math.floor(st.mtimeMs))
  } catch {
    return PANEL_BUILD
  }
}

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
  if (isExtensionRequest(req)) return extensionAllowed(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)
  const origin = String(req.headers?.origin ?? '').trim()
  if (origin && origin !== 'null') {
    let originHost = ''
    try { originHost = new URL(origin).hostname.toLowerCase() } catch { return false }
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(originHost)) return false
  }
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address) && req.headers?.['sec-fetch-site'] !== 'cross-site'
}

/* Response helpers and the API route table are shared with the standalone server (server.cjs). */
const { send } = require('./lib/http-util.cjs')
const { createApiHandler } = require('./lib/routes.cjs')
const { isExtensionRequest, extensionAllowed } = require('./lib/origin-policy.cjs')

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
    /* 插件热重载时同时清掉 lib/*.cjs 的 require 缓存，否则只清 server.cjs 仍会复用内存里的旧 library.cjs。 */
    const libRoot = join(PACKAGE_DIR, 'lib')
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(libRoot + '\\') || key.startsWith(libRoot + '/')) delete require.cache[key]
    }
    delete require.cache[corePath]
    reader = require(corePath)
  }
  finally {
    if (previousDataDir === undefined) delete process.env.DSH_RSS_READER_DATA_DIR
    else process.env.DSH_RSS_READER_DATA_DIR = previousDataDir
  }

  const token = randomBytes(32).toString('hex')
  const apiHandler = createApiHandler(reader, { onError: (error) => logger.warn?.('[pandora-rss-reader] ' + String(error?.message ?? error)) })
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
        /* Cache-bust with the CURRENT file mtime, not the build id compiled into this file.
           The plugin loads once per DSH process, so a constant build id would keep serving the
           browser's cached copy of the previous app.js after the file changed on disk — the panel
           would silently run stale code. Deriving the query from the file's mtime makes every
           edit take effect on the next panel reload, without restarting the Host. */
        .replace(/<script src="\/static\/vendor\/(marked\.umd\.js|purify\.min\.js|pdf\.min\.mjs|pdf\.worker\.min\.mjs)(?:\?[^\"]*)?"><\/script>/g,
          (_m, name) => `<script src="${API_PREFIX}/static/vendor/${name}?v=${vendorStamp(name)}"></script>`)
        .replace(/<script src="\/static\/app\.js(?:\?[^\"]*)?"><\/script>/, `<script src="${API_PREFIX}/static/app.js?v=${assetStamp('app.js')}"></script>`)
        .replace(/<link rel="manifest" href="\/manifest\.json">/, `<link rel="manifest" href="${API_PREFIX}/manifest.json">`)
        .replace('<body data-rss-runtime="">', `<body data-rss-runtime='${JSON.stringify({ base: API_PREFIX, token, build: PANEL_BUILD })}'>`)
      return send(res, 200, html, 'text/html; charset=utf-8')
    }
    if (route === 'static/app.js' && req.method === 'GET') {
      const scriptPath = join(PUBLIC_DIR, 'app.js')
      return existsSync(scriptPath) ? send(res, 200, readFileSync(scriptPath), 'application/javascript; charset=utf-8') : send(res, 404, { error: '阅读器脚本文件缺失' })
    }
    /* Vendored browser libraries (marked, DOMPurify, pdf.js). Served unauthenticated like
       static/app.js because the panel loads them before it holds a token; they are
       static, read-only assets resolved by exact allowlisted name, never by path
       join against user input. */
    const VENDOR_FILES = {
      'static/vendor/marked.umd.js': 'marked.umd.js',
      'static/vendor/purify.min.js': 'purify.min.js',
      'static/vendor/pdf.min.mjs': 'pdf.min.mjs',
      'static/vendor/pdf.worker.min.mjs': 'pdf.worker.min.mjs',
      'static/vendor/pdf-loader.mjs': 'pdf-loader.mjs'
    }
    if (Object.prototype.hasOwnProperty.call(VENDOR_FILES, route)) {
      const vendorPath = join(PUBLIC_DIR, 'vendor', VENDOR_FILES[route])
      const type = route.endsWith('.mjs') ? 'text/javascript; charset=utf-8' : 'application/javascript; charset=utf-8'
      return existsSync(vendorPath) ? send(res, 200, readFileSync(vendorPath), type) : send(res, 404, { error: '阅读器依赖脚本缺失' })
    }
    /* PWA assets: served unauthenticated like static/app.js because the panel and service worker
       need them before/without a token. Both are static, read-only files resolved by exact name. */
    if (route === 'manifest.json' && req.method === 'GET') {
      const p = join(PUBLIC_DIR, 'manifest.json')
      return existsSync(p) ? send(res, 200, readFileSync(p), 'application/manifest+json; charset=utf-8') : send(res, 404, { error: 'PWA manifest 缺失' })
    }
    if (route === 'sw.js' && req.method === 'GET') {
      const p = join(PUBLIC_DIR, 'sw.js')
      return existsSync(p) ? send(res, 200, readFileSync(p), 'application/javascript; charset=utf-8') : send(res, 404, { error: 'Service Worker 缺失' })
    }
    if (route === 'token' && req.method === 'GET') return send(res, 200, { token })
    if (String(req.headers?.['x-pandora-rss-reader-token'] ?? '') !== token) return send(res, 401, { error: '阅读器凭证缺失或已失效，请刷新面板' })

    return apiHandler(req, res, route, url)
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
    const stopRefresh = reader.startAutoRefresh?.()
    return () => {
      try { stopRefresh?.() } catch {}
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
