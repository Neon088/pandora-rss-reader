/* Pandora RSS Subscribe - Background Service Worker
 * Handles context menu ("Subscribe with Pandora RSS") and toolbar action clicks.
 * Calls the local Pandora RSS Reader API to discover feeds or extract JSON-LD cards.
 */

/* Server address: configurable via chrome.storage.local (sync requires Chrome sign-in which may not
   be available; local works offline and doesn't depend on account state). Defaults to standalone port. */
let PANDORA_BASE = 'http://127.0.0.1:8790';
try {
  chrome.storage.local.get(['pandoraBase'], (result) => {
    if (result && result.pandoraBase) PANDORA_BASE = result.pandoraBase;
  });
} catch (e) {
  console.warn('[Pandora RSS] storage.local unavailable, using default:', e);
}

console.log('[Pandora RSS] Service Worker started, PANDORA_BASE =', PANDORA_BASE);

/* Create context menu on install. */
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'subscribe-pandora',
    title: '订阅此站 (Pandora RSS)',
    contexts: ['page', 'link']
  });
});

/* Handle context menu clicks. */
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'subscribe-pandora') {
    const url = info.linkUrl || tab.url;
    /* Pass the page title from the actual tab the user clicked — never guess via tabs.query,
       which in a service worker can resolve to an unrelated window's active tab. */
    subscribeToSite(url, info.linkUrl ? '' : (tab && tab.title) || '', tab && tab.id);
  }
});

/* Handle toolbar icon clicks. */
chrome.action.onClicked.addListener((tab) => {
  if (tab.url && tab.url.startsWith('http')) {
    subscribeToSite(tab.url, tab.title || '', tab.id);
  }
});

/* Handle messages from content script. */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'subscribe' && message.url) {
    /* content.js sends document.title; fall back to sender.tab.title when present. */
    const title = String(message.title || (sender && sender.tab && sender.tab.title) || '');
    subscribeToSite(message.url, title, sender && sender.tab && sender.tab.id);
    sendResponse({ ok: true });
  }
});

/* Main subscription logic: try feed discovery first, fall back to JSON-LD cards.
   `pageTitle` is the title of the page the user subscribed from (may be empty). */
async function subscribeToSite(url, pageTitle, tabId) {
  notifyTabId = tabId;
  showStatus('loading', '正在订阅…', '');
  console.log('[Pandora RSS] Starting subscription for:', url, '| title:', pageTitle);
  try {
    /* Step 1: Try feed discovery via /api/discover */
    console.log('[Pandora RSS] Calling /api/discover...');
    const discoverRes = await fetch(`${PANDORA_BASE}/api/discover?url=${encodeURIComponent(url)}`);
    const discoverData = await discoverRes.json();
    console.log('[Pandora RSS] Discover result:', discoverData);

    if (discoverData.feeds && discoverData.feeds.length > 0) {
      /* Found RSS feeds — subscribe to ALL of them automatically via POST /api/sources. */
      console.log('[Pandora RSS] Subscribing to', discoverData.feeds.length, 'feeds...');
      let added = 0, skipped = 0, existed = 0;
      /* Display name priority: page <title> (passed in) > hostname > feed title. */
      pageTitle = String(pageTitle || '').trim();

      for (const feed of discoverData.feeds) {
        try {
          let displayName = pageTitle;
          if (!displayName) {
            try { displayName = new URL(url).hostname.replace(/^www\./, ''); } catch {}
          }
          if (!displayName) displayName = feed.title || feed.url;
          const res = await fetch(`${PANDORA_BASE}/api/sources`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: displayName, type: 'rss', url: feed.url })
          });
          if (res.ok) { added++; }
          else if (res.status === 409) { existed++; }
          else { skipped++; console.warn('[Pandora RSS] Add failed:', res.status, feed.url); }
        } catch (e) { skipped++; console.warn('[Pandora RSS] Failed to add feed:', feed.url, e); }
      }
      console.log('[Pandora RSS] Added:', added, 'Skipped:', skipped);
      if (added > 0) {
        const rest = [existed ? `${existed} 个之前已订阅` : '', skipped ? `${skipped} 个失败` : ''].filter(Boolean).join('，');
        showStatus('ok', `订阅成功：新增 ${added} 个源`, rest);
      } else if (existed && !skipped) {
        showStatus('ok', '已经订阅过了', '阅读器里已有这个网站的源。');
      } else {
        showStatus('error', '订阅失败', '源地址无法添加，可能无效或阅读器拒绝了请求。');
      }
      return;
    }

    /* Step 2: Fall back to JSON-LD card extraction. */
    console.log('[Pandora RSS] No feeds found, trying /api/cms/cards...');
    const cardsRes = await fetch(`${PANDORA_BASE}/api/cms/cards?url=${encodeURIComponent(url)}`);
    const cardsData = await cardsRes.json();
    console.log('[Pandora RSS] Cards result:', cardsData);

    if (cardsData.cards && cardsData.cards.length > 0) {
      showStatus('error', '没有订阅成功', `该网站没有 RSS，只找到 ${cardsData.cards.length} 张结构化卡片。已打开阅读器设置页。`);
      openPandoraSettings('sources');
      return;
    }

    /* No feeds or cards found. */
    showStatus('error', '订阅失败', '没有找到这个网站的 RSS 源。');
  } catch (error) {
    showStatus('error', '订阅失败：连不上阅读器', `请确认 Pandora RSS Reader 已启动（${PANDORA_BASE}）。`);
    console.error('[Pandora RSS] Connection failed to', PANDORA_BASE, ':', error);
  }
}

/* 结果提示：页面内弹条为主，图标角标辅助；页面里弹不了（如浏览器内部页）才用系统通知。 */
let notifyTabId;
function showStatus(state, title, message) {
  const badge = { loading: ['…', '#888888'], ok: ['✓', '#2e9e5b'], error: ['!', '#d64545'] }[state];
  chrome.action.setBadgeText({ text: badge[0] });
  chrome.action.setBadgeBackgroundColor({ color: badge[1] });
  if (state !== 'loading') setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
  const fallback = () => {
    if (state === 'loading') return;
    chrome.notifications.create({ type: 'basic', iconUrl: 'icon128.png', title, message: message || title });
  };
  if (notifyTabId === undefined || notifyTabId === null) return fallback();
  chrome.tabs.sendMessage(notifyTabId, { action: 'pandora-toast', state, title, message }, (reply) => {
    if (chrome.runtime.lastError || !reply) fallback();
  });
}

/* Open Pandora RSS settings page in a new tab. */
function openPandoraSettings(tab) {
  chrome.tabs.create({ url: `${PANDORA_BASE}/#${tab}` });
}
