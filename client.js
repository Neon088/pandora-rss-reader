window.__ModuleLoader__.load({
  id: 'pandora-rss-reader',
  factory(require) {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement
    const PANEL_ID = 'pandora-rss-reader'
    const PANEL_BUILD = '20261209-20'
    const CHAT_SLOT = 'pandora-rss-reader.chat'
    const inject = ['slots']
    let chatScope = null
    const inputBridge = { actions: null, sources: new Map(), last: null, pending: null }
    /* The DSH conversation pane sits next to the reader with a fixed width. Let the
       user drag it: the width is kept in localStorage so it survives a reload. */
    const CHAT_WIDTH_KEY = 'pandora-rss-reader.chatWidth'
    const CHAT_WIDTH_MIN = 300
    const CHAT_WIDTH_MAX = 1600
    const CHAT_WIDTH_DEFAULT = 420
    function readChatWidth() {
      try {
        const raw = Number(window.localStorage.getItem(CHAT_WIDTH_KEY))
        if (Number.isFinite(raw) && raw >= CHAT_WIDTH_MIN && raw <= CHAT_WIDTH_MAX) return raw
      } catch (e) {}
      return CHAT_WIDTH_DEFAULT
    }
    function writeChatWidth(value) {
      try { window.localStorage.setItem(CHAT_WIDTH_KEY, String(value)) } catch (e) {}
    }

    function finishPendingDraft(ok, message) {
      const job = inputBridge.pending
      if (!job) return
      inputBridge.pending = null
      if (job.timer) clearTimeout(job.timer)
      try { job.reply(ok, message) } catch {}
    }

    function syncInputBridge() {
      const chat = inputBridge.sources.get('chat')
      const dock = inputBridge.sources.get('dock')
      const header = inputBridge.sources.get('header')
      const next = chat !== undefined ? chat : dock !== undefined ? dock : header !== undefined ? header : inputBridge.last
      inputBridge.actions = next === undefined || next === null ? null : next
    }

    function flushPendingDraft(actions) {
      const job = inputBridge.pending
      if (!job || !actions) return
      try {
        if (typeof actions.setDraft !== 'function') throw new Error('当前对话没有提供草稿输入能力')
        actions.setDraft(job.text)
        if (typeof actions.persistDraft === 'function') actions.persistDraft()
        finishPendingDraft(true, '总结内容已填入当前对话输入框，请检查后手动发送')
      } catch (error) {
        finishPendingDraft(false, '填入总结内容失败：' + String(error?.message ?? error))
      }
    }

    function attachInputActions(owner, actions) {
      if (!actions) return () => {}
      inputBridge.sources.set(owner, actions)
      inputBridge.last = actions
      syncInputBridge()
      if (owner === 'chat') flushPendingDraft(actions)
      return () => {
        if (inputBridge.sources.get(owner) !== actions) return
        inputBridge.sources.delete(owner)
        syncInputBridge()
      }
    }

    function InputBridge(props) {
      const actions = props?.inputActions
      React.useEffect(() => attachInputActions('header', actions), [actions])
      return null
    }

    function DockInputBridge(props) {
      const actions = props?.inputActions
      React.useEffect(() => attachInputActions('dock', actions), [actions])
      return null
    }

    function Glyph() {
      return h('span', {
        'aria-hidden': true,
        style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, color: 'currentColor' }
      }, h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'currentColor', focusable: false },
        h('path', { d: 'M10 0 11.55 8.45 20 10l-8.45 1.55L10 20l-1.55-8.45L0 10l8.45-1.55z' })))
    }

    function ChatView({ renderSlot }) {
      return renderSlot('conversation.session', { view: 'chat' })
    }

    function NativeChat({ sessionId, inputActions, useSession, useConversation, useSessions, renderFactorySlot, renderSlot }) {
      const session = useSession((value) => value)
      React.useEffect(() => attachInputActions('chat', inputActions), [inputActions])
      const conversation = useConversation((value) => value)
      const blank = useSessions((value) => value.byId[sessionId]?.blank)
      if (typeof renderFactorySlot !== 'function') return h('div', { style: { padding: 20 } }, '当前 DSH 没有提供内嵌对话视图。')
      const active = conversation.activeTargets.size > 0 || (!session.blank && !session.awaitingFirstTurn) || session.running
      const settling = !active && session.openState === 'loading' && blank !== true
      const hero = !active && (session.openState === 'open' || blank === true)
      try {
        return renderFactorySlot('conversation.content', {
          variant: 'embedded',
          phase: settling ? 'settling' : hero ? 'hero' : 'active',
          hero
        }, {
          slots: { views: ChatView },
          fallback: h('div', { style: { padding: 20 } }, '当前 DSH 没有提供内嵌对话视图。')
        })
      } catch (error) {
        return h('div', { style: { padding: 20 } }, '打开 AI 对话失败：' + String(error?.message ?? error))
      }
    }

    async function acquireChatSession() {
      const scope = chatScope
      if (!scope) throw new Error('DSH 对话服务尚未就绪')
      const { sessions, uiSession, uiWorkspace } = scope
      if (!sessions || !uiSession) throw new Error('DSH 对话服务不可用')
      const binding = uiSession.current.getSnapshot()
      let sessionId = typeof binding?.key === 'string' && binding.key ? binding.key : undefined
      if (!sessionId) {
        const items = uiWorkspace?.workspaces?.list?.getSnapshot?.().items ?? []
        const workspaceId = items[0]?.workspaceId
        if (!workspaceId) throw new Error('没有可用的工作区，请先返回对话页面')
        sessionId = await sessions.create({ workspaceId })
      }
      const reference = sessions.retain(sessionId, { source: PANEL_ID })
      return { sessionId, reference, release: () => reference.release() }
    }

    function ReaderPanel(props) {
      const kit = props || {}
      const [chat, setChat] = React.useState(null)
      const [chatError, setChatError] = React.useState('')
      const [chatWidth, setChatWidth] = React.useState(readChatWidth)
      const [dragging, setDragging] = React.useState(false)
      const owned = React.useRef(null)
      const iframeRef = React.useRef(null)
      const toggling = React.useRef(false)
      const canRenderChat = typeof kit.renderSlot === 'function' && typeof kit.SessionProvider === 'function'

      /* Drag the divider to resize the conversation pane.
         Two things matter here:
         - the handle captures the pointer, so the drag keeps working when the
           pointer passes over the reader iframe (an iframe swallows the events
           its own document would otherwise get, which froze the drag);
         - the width is kept in a variable outside the move handler: it is read
           again when the drag ends, and a local inside the handler would not be
           in scope there. */
      function startChatResize(event) {
        if (event.button !== undefined && event.button !== 0) return
        const container = event.currentTarget.parentElement
        if (!container) return
        setDragging(true)
        const startX = event.clientX
        const startWidth = chatWidth
        const total = container.getBoundingClientRect().width || 0
        let next = startWidth
        const onMove = (moveEvent) => {
          const max = Math.max(CHAT_WIDTH_MIN, Math.min(CHAT_WIDTH_MAX, total - 240))
          next = Math.round(Math.max(CHAT_WIDTH_MIN, Math.min(max, startWidth - (moveEvent.clientX - startX))))
          setChatWidth(next)
        }
        const onUp = () => {
          setDragging(false)
          document.removeEventListener('pointermove', onMove)
          document.removeEventListener('pointerup', onUp)
          document.removeEventListener('pointercancel', onUp)
          try { document.body.style.cursor = '' } catch (e) {}
          writeChatWidth(next)
        }
        /* Capture the pointer on the handle: with the capture active the browser
           keeps sending the moves to it, even while the pointer is over the
           reader's iframe. */
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch (e) {}
        document.addEventListener('pointermove', onMove)
        document.addEventListener('pointerup', onUp)
        document.addEventListener('pointercancel', onUp)
        try { document.body.style.cursor = 'col-resize' } catch (e) {}
        event.preventDefault()
      }

      React.useEffect(() => {
        if (!dragging) return
        const onKey = (event) => { if (event.key === 'Escape') document.dispatchEvent(new Event('pointerup')) }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [dragging])

      /* When the window itself gets narrower, a width saved for a wide window no
         longer fits: the reader must keep at least 240px, so the chat gives way. */
      React.useEffect(() => {
        function clamp() {
          const row = iframeRef.current?.parentElement
          if (!row) return
          const total = row.getBoundingClientRect().width || 0
          if (!total) return
          const max = Math.max(CHAT_WIDTH_MIN, Math.min(CHAT_WIDTH_MAX, total - 240))
          setChatWidth((current) => (current > max ? max : current))
        }
        window.addEventListener('resize', clamp)
        clamp()
        return () => window.removeEventListener('resize', clamp)
      }, [chat])

      function syncChatButton() {
        try {
          iframeRef.current?.contentWindow?.postMessage({ type: 'pandora-rss-reader:chat-state', open: !!chat, error: chatError }, window.location.origin)
        } catch {}
      }

      React.useEffect(() => { syncChatButton() }, [chat, chatError])
      React.useEffect(() => {
        function replyToFrame(requestId, ok, message) {
          try { iframeRef.current?.contentWindow?.postMessage({ type: 'pandora-rss-reader:summary-result', requestId, ok, message }, window.location.origin) } catch {}
        }
        function onFrameMessage(event) {
          if (event.source !== iframeRef.current?.contentWindow || event.origin !== window.location.origin) return
          if (event.data?.type === 'pandora-rss-reader:toggle-chat') void toggleChat()
          if (event.data?.type === 'pandora-rss-reader:open-chat' && !chat) void toggleChat()
          if (event.data?.type === 'pandora-rss-reader:submit-summary') {
            const text = typeof event.data.text === 'string' ? event.data.text.trim() : ''
            const requestId = String(event.data.requestId ?? '')
            if (!text) { replyToFrame(requestId, false, '没有可填入的总结内容'); return }
            if (!canRenderChat) { replyToFrame(requestId, false, '当前 DSH 没有提供内嵌对话视图'); return }
            if (inputBridge.pending) { replyToFrame(requestId, false, '已有一条总结内容正在填入'); return }
            inputBridge.pending = {
              text,
              timer: setTimeout(() => finishPendingDraft(false, '等待对话输入框超时，请重新点击 AI 总结'), 15000),
              reply: (ok, message) => replyToFrame(requestId, ok, message)
            }
            const chatActions = inputBridge.sources.get('chat')
            if (chat && chatActions) flushPendingDraft(chatActions)
            else if (!chat) void toggleChat()
          }
        }
        window.addEventListener('message', onFrameMessage)
        return () => window.removeEventListener('message', onFrameMessage)
      }, [chat, canRenderChat])
      React.useEffect(() => () => {
        try { owned.current?.release() } catch {}
        owned.current = null
      }, [])

      async function toggleChat() {
        if (!chat && !canRenderChat) {
          setChatError('当前 DSH 没有提供内嵌对话视图')
          return
        }
        if (toggling.current) return
        toggling.current = true
        setChatError('')
        if (chat) {
          try { owned.current?.release() } catch {}
          owned.current = null
          setChat(null)
          toggling.current = false
          return
        }
        try {
          const acquired = await acquireChatSession()
          owned.current = acquired
          setChat(acquired)
        } catch (error) {
          setChatError(String(error?.message ?? error))
          if (inputBridge.pending) finishPendingDraft(false, '打开 AI 对话失败：' + String(error?.message ?? error))
        } finally {
          toggling.current = false
        }
      }

      const chatPane = chat && canRenderChat ? h('div', { style: { display: 'flex', flex: '0 0 ' + chatWidth + 'px', width: chatWidth, minWidth: CHAT_WIDTH_MIN, maxWidth: CHAT_WIDTH_MAX, height: '100%', borderLeft: '1px solid var(--dsw-alias-border-primary, #e5e7eb)' } },
        h(kit.SessionProvider, { session: chat.reference }, kit.renderSlot(CHAT_SLOT, {}))) : null

      return h('div', { style: { display: 'flex', width: '100%', height: '100%', minHeight: 0, minWidth: 0 } },
        h('iframe', {
          ref: iframeRef,
          title: 'Pandora RSS Reader',
          src: '/api/pandora-rss-reader/ui?build=' + PANEL_BUILD,
          onLoad: syncChatButton,
          sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups',
          referrerPolicy: 'same-origin',
          style: { display: 'block', flex: '1 1 0', width: '100%', minWidth: 0, height: '100%', border: 0 }
        }),
        chatPane
          ? h('div', {
            role: 'separator',
            'aria-orientation': 'vertical',
            'aria-label': '拖动调整对话面板宽度',
            title: '拖动调整对话面板宽度',
            onPointerDown: startChatResize,
            style: {
              flex: '0 0 6px', width: 6, height: '100%', cursor: 'col-resize',
              background: dragging ? 'var(--dsw-alias-border-primary, #e5e7eb)' : 'transparent',
              position: 'relative', touchAction: 'none', userSelect: 'none'
            }
          })
          : null,
        chatPane)
    }

    function apply(ctx) {
      if (!ctx || !ctx.slots) {
        console.warn('[pandora-rss-reader] slots service unavailable; client panel skipped')
        return
      }
      if (typeof ctx.inject === 'function') {
        ctx.inject(['sessions', 'uiSession', 'uiWorkspace'], (scope) => {
          chatScope = scope
          return () => { chatScope = null }
        })
      }
      ctx.effect(() => {
        const releaseList = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 40,
          label: () => 'Pandora RSS Reader'
        }, Glyph))
        const releaseMain = ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          children: { [CHAT_SLOT]: { kind: 'single', scope: 'session' } }
        }, ReaderPanel))
        const releaseChat = ctx.slots.inject(CHAT_SLOT, () => ctx.slots.register({ name: CHAT_SLOT }, NativeChat))
        const releaseInputBridge = ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'pandora-rss-reader-input-bridge',
          order: 999
        }, InputBridge))
        const releaseDockBridge = ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'pandora-rss-reader-dock-bridge',
          order: 999
        }, DockInputBridge))
        return () => {
          try { releaseDockBridge?.() } catch (error) { console.error('[pandora-rss-reader] release dock bridge failed', error) }
          try { releaseInputBridge?.() } catch (error) { console.error('[pandora-rss-reader] release input bridge failed', error) }
          try { releaseChat?.() } catch (error) { console.error('[pandora-rss-reader] release chat slot failed', error) }
          try { releaseMain?.() } catch (error) { console.error('[pandora-rss-reader] release main panel failed', error) }
          try { releaseList?.() } catch (error) { console.error('[pandora-rss-reader] release sidebar item failed', error) }
        }
      }, 'pandora-rss-reader: sidebar panel')
    }

    return Object.assign(module.exports, { apply, inject, ReaderPanel, NativeChat })
  }
})
