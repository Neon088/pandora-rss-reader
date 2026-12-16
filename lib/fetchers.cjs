'use strict';
/* Hacker News feed enrichment (HN entries are regular RSS sources with a custom item shape). */
const { URL } = require('url');
const { stripTags } = require('./text.cjs');

function normalizeHackerNewsItem(item, story) {
  const result = { ...item };
  const discussionUrl = String(item.discussionUrl || item.commentsUrl || item.guid || '');
  const discussionId = (() => { try { return new URL(discussionUrl).searchParams.get('id') || ''; } catch { return ''; } })();
  result.discussionUrl = /^https?:\/\/news\.ycombinator\.com\/item\?id=\d+/i.test(discussionUrl)
    ? discussionUrl
    : (story?.id ? 'https://news.ycombinator.com/item?id=' + story.id : discussionUrl);
  result.storyId = String(story?.id ?? item.storyId ?? discussionId ?? '');
  result.score = Number(story?.score) || 0;
  result.commentsCount = Number(story?.descendants) || 0;
  result.author = story?.by || item.author || '';
  const storyUrl = String(story?.url || item.storyUrl || item.url || '').trim();
  if (/^https?:\/\//i.test(storyUrl) && !/news\.ycombinator\.com\/item\?id=/i.test(storyUrl)) result.url = storyUrl;
  result.storyUrl = result.url;
  if (story?.text) result.desc = stripTags(story.text);
  else if (/^comments?$/i.test(String(result.desc || '').trim())) result.desc = '';
  return result;
}
function isHackerNewsFeed(value) {
  try {
    const u = new URL(String(value || ''));
    return u.hostname.toLowerCase() === 'news.ycombinator.com' && /\/rss\/?$/i.test(u.pathname);
  } catch { return false; }
}

function createFetchers({ request, requestPublic }) {
  async function enrichHackerNewsItems(items) {
    let next = 0;
    const workers = Array.from({ length: Math.min(6, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        const discussionUrl = String(item.discussionUrl || item.commentsUrl || item.guid || '');
        let id = String(item.storyId || '');
        if (!id) { try { id = new URL(discussionUrl).searchParams.get('id') || ''; } catch {} }
        if (!/^\d+$/.test(id)) {
          /* Some HN feeds publish the story URL as <link> and the discussion URL as <guid>. */
          try { id = new URL(String(item.commentsUrl || item.guid || '')).searchParams.get('id') || ''; } catch {}
        }
        if (!/^\d+$/.test(id)) continue;
        item.discussionUrl = discussionUrl || 'https://news.ycombinator.com/item?id=' + id;
        item.storyId = id;
        item.storyUrl = item.url;
        try {
          const raw = await requestPublic('https://hacker-news.firebaseio.com/v0/item/' + id + '.json', { timeout: 9000 });
          const story = JSON.parse(raw);
          Object.assign(item, normalizeHackerNewsItem(item, story));
        } catch (error) {
          item.discussionUrl = discussionUrl || 'https://news.ycombinator.com/item?id=' + id;
          item.storyId = id;
          item.storyUrl = item.url;
          if (/^comments?$/i.test(String(item.desc || '').trim())) item.desc = '';
        }
      }
    });
    await Promise.all(workers);
    return items;
  }
  return { enrichHackerNewsItems };
}

module.exports = { createFetchers, normalizeHackerNewsItem, isHackerNewsFeed };
