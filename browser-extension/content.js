/* Pandora RSS Subscribe - Content Script
 * Injects a small floating button on pages that have detectable RSS or JSON-LD.
 * Clicking it triggers the same subscription flow as the context menu.
 */

(function () {
  'use strict';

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
      btn.textContent = '✓ 已发送';
      setTimeout(() => { btn.remove(); }, 2000);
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
