/* Pandora RSS Subscribe - Content Script
 * Injects a small floating button on pages that have detectable RSS or JSON-LD.
 * Clicking it triggers the same subscription flow as the context menu.
 */

(function () {
  'use strict';

  /* 订阅结果弹条（放在 Shadow DOM 里，不受网页样式影响）。 */
  let toastTimer = 0;
  function showToast(state, title, message) {
    let host = document.getElementById('pandora-rss-toast');
    if (!host) {
      host = document.createElement('div');
      host.id = 'pandora-rss-toast';
      host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
    }
    const color = { loading: '#888888', ok: '#2e9e5b', error: '#d64545' }[state] || '#888888';
    host.shadowRoot.innerHTML = '<style>div{position:fixed;top:20px;right:20px;z-index:2147483647;max-width:320px;padding:12px 16px;' +
      'border-radius:10px;background:#222;color:#fff;font:14px/1.5 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.3)}' +
      'b{display:block}small{opacity:.75;font-size:12px}</style><div role="status"><b></b><small></small></div>';
    const box = host.shadowRoot.querySelector('div');
    box.style.borderLeft = '4px solid ' + color;
    box.querySelector('b').textContent = title;
    box.querySelector('small').textContent = message || '';
    clearTimeout(toastTimer);
    if (state !== 'loading') toastTimer = setTimeout(() => host.remove(), 4500);
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.action === 'pandora-toast') {
      showToast(message.state, message.title, message.message);
      sendResponse({ shown: true });
    }
  });

  /* Check if the page has <link rel="alternate" type="application/rss+xml"> or JSON-LD ItemList. */
  function hasSubscribableContent() {
    const rssLinks = document.querySelectorAll('link[rel="alternate"][type*="rss"], link[rel="alternate"][type*="atom"]');
    if (rssLinks.length > 0) return true;

    const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of jsonLdScripts) {
      try {
        const data = JSON.parse(script.textContent);
        if (hasItemList(data)) return true;
      } catch (e) { /* skip malformed JSON */ }
    }
    return false;
  }

  /* Recursively check for schema.org ItemList in parsed JSON-LD. */
  function hasItemList(node) {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(hasItemList);
    const types = node['@type'];
    const typeList = Array.isArray(types) ? types : [types];
    if (typeList.some(t => typeof t === 'string' && /itemlist/i.test(t))) return true;
    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) {
      if (node[key] && hasItemList(node[key])) return true;
    }
    return false;
  }

  /* Create and inject the floating subscribe button. */
  function injectButton() {
    if (document.getElementById('pandora-rss-subscribe-btn')) return; /* already injected */

    const btn = document.createElement('div');
    btn.id = 'pandora-rss-subscribe-btn';
    btn.innerHTML = '📡 订阅';
    btn.title = '用 Pandora RSS 订阅此站';
    btn.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 999999;
      background: #CC785C;
      color: white;
      padding: 10px 16px;
      border-radius: 24px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      transition: all 0.2s ease;
      user-select: none;
    `;

    btn.addEventListener('mouseenter', () => { btn.style.transform = 'scale(1.05)'; });
    btn.addEventListener('mouseleave', () => { btn.style.transform = 'scale(1)'; });

    btn.addEventListener('click', () => {
      /* Send message to background script to handle subscription. */
      chrome.runtime.sendMessage({ action: 'subscribe', url: window.location.href, title: document.title });
      btn.remove();
    });

    document.body.appendChild(btn);
  }

  /* Only inject if the page has subscribable content. */
  if (hasSubscribableContent()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', injectButton);
    } else {
      injectButton();
    }
  }
})();
