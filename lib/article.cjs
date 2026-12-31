'use strict';
/* Article body extraction (rich HTML with a tag whitelist, and plain text). */
const { URL } = require('url');
const { stripTags, escapeHtml, decodeMarkup } = require('./text.cjs');

const ARTICLE_ALLOWED_TAGS = new Set(['P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'STRONG', 'EM', 'B', 'I', 'A', 'IMG', 'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'SUP', 'SUB']);
const ARTICLE_DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'FORM', 'IFRAME', 'BUTTON', 'VIDEO', 'AUDIO', 'INPUT', 'SELECT', 'TEXTAREA', 'LINK', 'META', 'BASE']);
/* Rewrite an article fragment into safe HTML: keep paragraphs, headings, lists and images, drop
   everything else. The frontend renders this with a whitelist too, so both ends stay defensive. */
const ARTICLE_BLOCK_TAGS = new Set(['P', 'DIV', 'SECTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TR', 'FIGURE', 'FIGCAPTION', 'ARTICLE']);
function extractArticleHtml(html, baseUrl) {
  let source = String(html || '');
  source = source.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button|video|audio)[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const article = source.match(/<(?:article|main)[^>]*>([\s\S]*?)<\/(?:article|main)\s*>/i);
  if (article) source = article[1];
  /* Walk the markup token by token instead of nesting regexes: nested tags were being swallowed by
     the outer match, which dropped links and images inside paragraphs. */
  const tokenRe = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g;
  const out = [];
  const stack = [];
  let match;
  let cursor = 0;
  const closeOpen = () => {
    while (stack.length) out.push('</' + stack.pop().toLowerCase() + '>');
  };
  const pushText = (raw, keepSpace) => {
    const text = stripTags(raw);
    if (!text) { if (keepSpace && /\s/.test(String(raw || ''))) out.push(' '); return; }
    out.push((keepSpace && /^\s/.test(String(raw || '')) ? ' ' : '') + escapeHtml(text) + (keepSpace && /\s$/.test(String(raw || '')) ? ' ' : ''));
  };
  while ((match = tokenRe.exec(source))) {
    pushText(source.slice(cursor, match.index), true);
    cursor = tokenRe.lastIndex;
    if (match[0].startsWith('<!')) continue;
    if (match[1]) {
      const name = match[1].toUpperCase();
      if (ARTICLE_DROP_TAGS.has(name)) continue;
      const index = stack.lastIndexOf(name);
      if (index >= 0) { out.push('</' + name.toLowerCase() + '>'); stack.length = index; }
      continue;
    }
    const name = match[2].toUpperCase();
    const attrs = match[3] || '';
    const selfClosing = /\/>$/.test(match[0]);
    if (ARTICLE_DROP_TAGS.has(name)) continue;
    if (name === 'IMG') {
      const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i) || attrs.match(/\bdata-src\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      /* Attribute values are HTML-encoded, not URI-encoded: decodeMarkup restores &amp; and other
         entities without mangling literal '%' in image URLs or dropping query parameters. */
      let src = decodeMarkup(String(srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3]) || '' : '')).trim();
      if (!src || /^(javascript|data):/i.test(src)) continue;
      try { src = new URL(src, baseUrl).href; } catch { continue; }
      if (!/^https?:/i.test(src)) continue;
      const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const alt = decodeMarkup(String(altMatch ? (altMatch[1] ?? altMatch[2]) || '' : ''));
      out.push('<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '" loading="lazy">');
      continue;
    }
    if (name === 'BR' || name === 'HR') { out.push('<' + name.toLowerCase() + '>'); continue; }
    if (name === 'A') {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      let href = decodeMarkup(String(hrefMatch ? (hrefMatch[1] ?? hrefMatch[2]) || '' : '')).trim();
      if (!href || /^(javascript|data):/i.test(href)) continue;
      try { href = new URL(href, baseUrl).href; } catch { continue; }
      out.push('<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener">');
      if (!selfClosing) stack.push('A');
      continue;
    }
    if (!ARTICLE_ALLOWED_TAGS.has(name)) continue;
    /* LI stays inside UL/OL; any other block closes the previous sibling block. */
    if (name !== 'LI' && ARTICLE_BLOCK_TAGS.has(name) && stack.length && ARTICLE_BLOCK_TAGS.has(stack[stack.length - 1])) closeOpen();
    out.push('<' + name.toLowerCase() + '>');
    if (!selfClosing) stack.push(name);
  }
  pushText(source.slice(cursor), true);
  while (stack.length) out.push('</' + stack.pop().toLowerCase() + '>');
  const htmlOut = out.join('').replace(/\s{3,}/g, ' ').trim();
  return htmlOut.length > 120000 ? htmlOut.slice(0, 120000) : htmlOut;
}
function extractArticleText(html) {
  let text = String(html || '')
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button)[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const article = text.match(/<(?:article|main)[^>]*>([\s\S]*?)<\/(?:article|main)\s*>/i);
  if (article) text = article[1];
  text = stripTags(text).replace(/\s+/g, ' ').trim();
  return text.length > 40000 ? text.slice(0, 40000) : text;
}

/* Mozilla Readability: precise main-article extraction that drops navigation, footers,
   share bars and other chrome which the regex extractor above used to let through.
   Runs in Node via linkedom (pure JS DOM), no browser. Returns null on failure so callers
   can fall back to the legacy extractor. The returned HTML is still passed through our
   own tag whitelist by the caller before being rendered. */
async function extractWithReadability(html, baseUrl) {
  let content = '';
  let textContent = '';
  let title = '';
  try {
    const { Readability } = await import('@mozilla/readability');
    const { parseHTML } = await import('linkedom');
    const { document } = parseHTML(String(html || ''), String(baseUrl || ''));
    /* Readability needs a document whose baseURI matches the article, so relative
       image/link URLs resolve. linkedom honours a <base> tag — inject one when absent. */
    if (baseUrl && !document.querySelector('base')) {
      const base = document.createElement('base');
      base.setAttribute('href', String(baseUrl));
      const head = document.head || document.documentElement;
      if (head && head.insertBefore) head.insertBefore(base, head.firstChild);
    }
    const reader = new Readability(document, { charThreshold: 80 });
    const article = reader.parse();
    if (!article) return null;
    content = String(article.content || '');
    textContent = String(article.textContent || '').replace(/\s+/g, ' ').trim();
    title = String(article.title || '');
  } catch (e) {
    return null;
  }
  if (!content && !textContent) return null;
  /* Whitelist-clean the extracted HTML using the same tag policy as the legacy path. */
  const safeHtml = content ? extractArticleHtml(content, baseUrl) : '';
  const finalText = textContent || (safeHtml ? stripTags(safeHtml).replace(/\s+/g, ' ').trim() : '');
  return { html: safeHtml, text: finalText.slice(0, 40000), title };
}

function createArticleFetcher({ requestPublic }) {
  async function fetchArticleText(inputUrl) {
    let url;
    try { url = new URL(String(inputUrl || '')); } catch { throw Object.assign(new Error('文章地址无效'), { status: 400 }); }
    if (!['http:', 'https:'].includes(url.protocol)) throw Object.assign(new Error('文章地址只支持 HTTP/HTTPS'), { status: 400 });
    /* A single unreachable article must not look like a broken reader: report it and fall back to the
       HN discussion link instead of surfacing a raw transport error. */
    let html;
    try {
      html = await requestPublic(url.href, { timeout: 12000, headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' } });
    } catch (error) {
      return { url: url.href, text: '', html: '', message: '无法打开原文页面：' + String(error?.message ?? error) + '。请点击「打开原文」查看。' };
    }
    /* Prefer Mozilla Readability for a clean main-article body (no nav/footer/share chrome);
       fall back to the legacy regex extractor when Readability finds nothing or errors. */
    const readable = await extractWithReadability(html, url.href);
    const richHtml = readable && readable.html ? readable.html : extractArticleHtml(html, url.href);
    const text = readable && readable.text ? readable.text : extractArticleText(html);
    /* JS-only pages return almost no server-rendered HTML. Only treat it as "no body" when BOTH the
       text and the markup are essentially empty. A clean, short article (e.g. a photo caption or a
       news brief) extracted by Readability is legitimate content — don't discard it with a size gate. */
    const hasText = text.trim().length >= 20;
    const hasMarkup = String(richHtml || '').replace(/<[^>]+>/g, '').trim().length >= 20;
    if (!hasText && !hasMarkup) {
      return { url: url.href, text: '', html: '', message: '原文网站未提供可提取的正文，请点击「打开原文」查看。' };
    }
    return { url: url.href, text: text || stripTags(richHtml), html: richHtml, title: readable?.title || '', extractor: readable ? 'readability' : 'regex' };
  }
  return fetchArticleText;
}

module.exports = { extractArticleHtml, extractArticleText, extractWithReadability, createArticleFetcher, ARTICLE_ALLOWED_TAGS, ARTICLE_DROP_TAGS, ARTICLE_BLOCK_TAGS };
