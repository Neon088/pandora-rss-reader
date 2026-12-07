'use strict';
/* Built-in source types: GitHub Trending, HelloGitHub (monthly + picks) and Hacker News enrichment. */
const { URL } = require('url');
const { stripTags, toNum, firstMatch } = require('./text.cjs');

/* ---------------- GitHub Trending ---------------- */
const LANG_COLOR = {
  Python: '#3572A5', TypeScript: '#3178c6', Shell: '#89e051', C: '#555555', 'C++': '#f34b7d',
  HTML: '#e34c26', JavaScript: '#f1e05a', Rust: '#dea584', Go: '#00ADD8', Ruby: '#701516',
  Java: '#b07219', Jupyter: '#DA5B0B', Swift: '#F05138', Kotlin: '#A97BFF', 'C#': '#178600', Unknown: '#888'
};
function langColor(l) { return LANG_COLOR[l] || '#CC785C'; }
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
  async function fetchGithubTrending(src) {
    const html = await request('https://github.com' + (src.path || '/trending?since=daily'));
    const blocks = html.split(/<article class="Box-row">/).slice(1);
    const items = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i].split('</article>')[0];
      const h2 = b.indexOf('<h2');
      if (h2 < 0) continue;
      const link = firstMatch(/<a[^>]+href="\/([^"?#]+)"/, b.slice(h2));
      if (!link || !link.includes('/')) continue;
      const parts = link.split('/');
      const desc = stripTags(firstMatch(/<p class="col-9[^"]*">([\s\S]*?)<\/p>/i, b));
      const lang = stripTags(firstMatch(/itemprop="programmingLanguage">([^<]+)</i, b)) || 'Unknown';
      items.push({
        id: link, rank: i + 1, owner: parts[0], name: parts[1],
        title: parts[0] + ' / ' + parts[1],
        url: 'https://github.com/' + link,
        desc, descZh: '', lang,
        stars: toNum(firstMatch(/href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/i, b)),
        forks: toNum(firstMatch(/href="\/[^"]+\/forks"[^>]*>([\s\S]*?)<\/a>/i, b)),
        today: toNum(firstMatch(/([\d,]+)\s*stars?\s+(?:today|this week|this month)/i, b)),
        color: langColor(lang), date: '', author: parts[0], meta: ''
      });
    }
    if (!items.length) throw new Error('GitHub Trending 页面结构变化，未解析到仓库');
    return items;
  }
  /* ---------------- HelloGitHub 月刊 (direct) ---------------- */
  async function fetchOneVolume(n) {
    const html = await request('https://hellogithub.com/periodical/volume/' + n);
    const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) throw new Error('未找到 __NEXT_DATA__');
    const v = JSON.parse(m[1]).props.pageProps.volume;
    if (!v || !v.data) throw new Error('月刊数据为空');
    const sections = v.data.map(g => ({
      title: g.category_name,
      projects: (g.items || []).map(p => ({
        name: p.name, url: p.github_url,
        stars: p.stars || 0, forks: p.forks || 0, watch: p.watch || 0,
        desc: p.description || '', descEn: p.description_en || '',
        image: p.image_path ? ('https://img.hellogithub.com' + p.image_path) : ''
      }))
    })).filter(s => s.projects.length);
    const total = sections.reduce((a, s) => a + s.projects.length, 0);
    return {
      id: 'hg-' + n, rank: 0, title: '《HelloGitHub》第 ' + n + ' 期',
      url: 'https://hellogithub.com/periodical/volume/' + n,
      desc: '本期收录 ' + total + ' 个开源项目', date: v.publish_at || '', sections
    };
  }
  async function fetchHelloGitHub(src) {
    let nums = [];
    const p = String(src.path || '').trim();
    if (/^\d+(,\d+)*$/.test(p)) nums = p.split(',').map(x => parseInt(x, 10)).filter(Boolean);
    else {
      const rss = await request('https://hellogithub.com/rss');
      const re = /<link>\s*(?:<!\[CDATA\[)?\s*https?:\/\/hellogithub\.com\/periodical\/volume\/(\d+)/g;
      let m; const seen = new Set();
      while ((m = re.exec(rss)) && nums.length < 3) {
        const n = parseInt(m[1], 10);
        if (!seen.has(n)) { seen.add(n); nums.push(n); }
      }
      if (!nums.length) nums = [128];
    }
    const out = [];
    for (let i = 0; i < nums.length; i += 3) {
      const rs = await Promise.all(nums.slice(i, i + 3).map(n => fetchOneVolume(n).catch(() => null)));
      rs.forEach(x => { if (x) out.push(x); });
    }
    if (!out.length) throw new Error('HelloGitHub 月刊抓取失败');
    out.forEach((it, i) => { it.rank = i + 1; });
    return out;
  }
  /* ---------------- HelloGitHub 精选 (API) ---------------- */
  async function fetchHelloGitHubHome(src) {
    const pages = Math.max(1, Math.min(5, parseInt(src.pages, 10) || 2));
    const all = [];
    for (let p = 1; p <= pages; p++) {
      const txt = await request('https://api.hellogithub.com/v1/' + (p > 1 ? '?page=' + p : ''));
      let j;
      try { j = JSON.parse(txt); } catch (e) { throw new Error('精选接口返回非 JSON'); }
      if (!j || !Array.isArray(j.data)) throw new Error('精选接口数据结构变化');
      all.push(...j.data);
      if (!j.has_more) break;
    }
    if (!all.length) throw new Error('HelloGitHub 精选为空');
    return all.map((it, i) => ({
      id: it.item_id || it.full_name, rank: i + 1,
      owner: it.author || '', name: it.name || it.full_name,
      title: it.title || it.full_name, titleZh: it.title || '', titleEn: it.title_en || '',
      url: it.full_name ? ('https://github.com/' + it.full_name)
           : (it.item_id ? ('https://hellogithub.com/repository/' + it.item_id) : ''),
      desc: it.summary || '', descZh: it.summary || '', descEn: it.summary_en || '',
      lang: it.primary_lang || 'Unknown', color: langColor(it.primary_lang),
      clicks: it.clicks_total || 0, comments: it.comment_total || 0,
      stars: it.clicks_total || 0, forks: it.comment_total || 0,
      image: it.author_avatar_path ? ('https://img.hellogithub.com' + it.author_avatar_path) : '',
      date: it.updated_at || '', author: it.author || '', meta: '', metrics: 'clicks'
    }));
  }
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
  return { fetchGithubTrending, fetchOneVolume, fetchHelloGitHub, fetchHelloGitHubHome, enrichHackerNewsItems };
}

module.exports = { createFetchers, normalizeHackerNewsItem, isHackerNewsFeed, langColor, LANG_COLOR };
