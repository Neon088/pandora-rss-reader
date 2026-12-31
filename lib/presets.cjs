'use strict';
/*
 * Scene presets: curated bundles of categories from the bundled feed catalog.
 * A preset is a named theme mapped to catalog categories; applying it subscribes
 * a sensible selection of feeds from those categories (Chinese sources first).
 * Pure data + filtering over the local catalog — no network, no AGPL code copied.
 */
const { createCatalog } = require('./catalog.cjs');

/* 8 mutually-exclusive themes, mapping to catalog category names. */
const PRESETS = [
  { id: 'cn', name: '中国资讯', desc: '国内新闻、财经、社会与华语媒体', categories: ['新闻', '政治与地缘', '商业与经济', '金融与理财', '生活方式', '文化与思想'] },
  { id: 'world', name: '全球视野', desc: '国际新闻、地缘政治与全球观察', categories: ['国际新闻', '政治与地缘', '新闻', '军事与国防', '历史与考古'] },
  { id: 'finance', name: '财经商业', desc: '经济、金融、创业与商业分析', categories: ['商业与经济', '金融与理财', '创业', '新闻'] },
  { id: 'tech', name: '科技数码', desc: '编程、开发工具、科技媒体与数码产品', categories: ['编程', '前端开发', '后端开发', '开发工具', '工程与技术', '科技媒体', '产品与设计', '手机与移动技术', 'Apple', '软件与开源', '信息安全', '人工智能'] },
  { id: 'ai', name: 'AI 前沿', desc: '人工智能研究、AI 工具与大模型动态', categories: ['人工智能', '人工智能研究', 'AI 工具', '科学研究'] },
  { id: 'science', name: '科学知识', desc: '科学研究、航天、医学与环境', categories: ['科学研究', '航天与太空', '医学与公共卫生', '林业与环境', '教育与技术', '历史与考古'] },
  { id: 'humanities', name: '深度人文', desc: '文化思想、图书、随笔与艺术', categories: ['文化与思想', '图书', '随笔', '电影', '音乐', '摄影', '时尚', '建筑'] },
  { id: 'life', name: '文体生活', desc: '体育、美食、旅行、游戏与生活方式', categories: ['体育', '足球', '网球', '美食', '旅行', '游戏', '生活方式', '美妆', '汽车', '摄影'] }
];

/* Accepts an existing catalog instance so startup parses the 10.7 MB directory only once;
   a path is still accepted for standalone/test callers. */
function createPresetService(catalogOrPath) {
  const catalog = (catalogOrPath && typeof catalogOrPath === 'object' && typeof catalogOrPath.search === 'function')
    ? catalogOrPath
    : createCatalog(catalogOrPath);

  function listPresets() {
    return PRESETS.map((p) => ({
      id: p.id, name: p.name, desc: p.desc, categories: p.categories.slice(),
      available: p.categories.reduce((n, c) => n + catalog.search('', { category: c, limit: 1 }).total, 0)
    }));
  }

  /* Pick feeds for a preset: for each category, prefer Chinese-language sources, cap per category
     to keep the list manageable, de-dupe by URL, and return subscribe-ready entries. */
  function feedsForPreset(presetId, options = {}) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) throw Object.assign(new Error('场景预设不存在'), { status: 404 });
    const perCategory = Math.max(1, Math.min(50, Number(options.perCategory) || 6));
    const seen = new Set();
    const out = [];
    for (const cat of preset.categories) {
      const zh = catalog.search('', { category: cat, language: 'zh', limit: perCategory }).items;
      const rest = zh.length < perCategory
        ? catalog.search('', { category: cat, limit: perCategory }).items
        : [];
      const merged = zh.concat(rest);
      let count = 0;
      for (const f of merged) {
        const key = String(f.url || '').replace(/\/+$/, '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(f);
        count++;
        if (count >= perCategory) break;
      }
    }
    return { preset: preset.id, name: preset.name, feeds: out };
  }

  return { listPresets, feedsForPreset, get count() { return PRESETS.length; } };
}

module.exports = { createPresetService, PRESETS };
