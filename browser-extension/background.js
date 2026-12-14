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
    subscribeToSite(url, info.linkUrl ? '' : (tab && tab.title) || '');
  }
});

/* Handle toolbar icon clicks. */
chrome.action.onClicked.addListener((tab) => {
  if (tab.url && tab.url.startsWith('http')) {
    subscribeToSite(tab.url, tab.title || '');
  }
});

/* Handle messages from content script. */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'subscribe' && message.url) {
    /* content.js sends document.title; fall back to sender.tab.title when present. */
    const title = String(message.title || (sender && sender.tab && sender.tab.title) || '');
    subscribeToSite(message.url, title);
    sendResponse({ ok: true });
  }
});

/* Main subscription logic: try feed discovery first, fall back to JSON-LD cards.
   `pageTitle` is the title of the page the user subscribed from (may be empty). */
async function subscribeToSite(url, pageTitle) {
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
      let added = 0, skipped = 0;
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
          else if (res.status === 409) { console.log('[Pandora RSS] Feed already exists, skipping'); }
          else { skipped++; console.warn('[Pandora RSS] Add failed:', res.status, feed.url); }
        } catch (e) { skipped++; console.warn('[Pandora RSS] Failed to add feed:', feed.url, e); }
      }
      console.log('[Pandora RSS] Added:', added, 'Skipped:', skipped);
      if (added > 0) {
        showNotification(`已订阅 ${added} 个源`, `成功添加到 Pandora RSS Reader${skipped ? `（${skipped} 个跳过）` : ''}。打开阅读器查看。`);
      } else {
        showNotification('订阅失败', '所有源都无法添加，可能已存在或地址无效。');
      }
      return;
    }

    /* Step 2: Fall back to JSON-LD card extraction. */
    console.log('[Pandora RSS] No feeds found, trying /api/cms/cards...');
    const cardsRes = await fetch(`${PANDORA_BASE}/api/cms/cards?url=${encodeURIComponent(url)}`);
    const cardsData = await cardsRes.json();
    console.log('[Pandora RSS] Cards result:', cardsData);

    if (cardsData.cards && cardsData.cards.length > 0) {
      showNotification(`提取到 ${cardsData.cards.length} 张卡片`, '该网站没有 RSS，但可通过 JSON-LD 查看信息流。已打开设置页。');
      openPandoraSettings('sources');
      return;
    }

    /* No feeds or cards found. */
    showNotification('未找到可订阅内容', '该网站既没有 RSS feed，也没有 JSON-LD 结构化数据。');
  } catch (error) {
    showNotification('连接失败', `无法连接到 Pandora RSS Reader (${PANDORA_BASE})。\n\n如果您使用 DSH 插件模式，RSS Reader 不在 8790 端口。\n请在 chrome.storage.sync 中设置 pandoraBase 为正确地址。`);
    console.error('[Pandora RSS] Connection failed to', PANDORA_BASE, ':', error);
  }
}

/* Show a desktop notification. */
function showNotification(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icon128.png',
    title: title,
    message: message
  });
}

/* Open Pandora RSS settings page in a new tab. */
function openPandoraSettings(tab) {
  chrome.tabs.create({ url: `${PANDORA_BASE}/#${tab}` });
}
