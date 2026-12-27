'use strict';
/*
 * 扫描版 PDF 的 OCR — 走视觉模型，逐页识别。
 *
 * 为什么不用 Tesseract：主人选了视觉模型 API。文字版 PDF 在浏览器里用 pdf.js 抽文字层就够了；
 * 扫描版没有文字层，只能把每页渲染成图片喂给看得懂图的模型（GPT-4o / Qwen-VL / Claude 等）。
 *
 * 流程：
 *   1. 浏览器端用 pdf.js 把 PDF 每页渲染成 PNG（canvas → toDataURL），按页上传；
 *   2. 后端逐页调视觉模型，提示词要求「只输出文字，保留段落和标题层级」；
 *   3. 每页结果按段落切块，回写进文献的 blocks，清掉 needsOcr 标记。
 *
 * 模型配置：默认复用 AI 总结那组（summaryApiBase/Model/Key/Protocol）；主人在设置里单独填了
 * ocrApiBase/ocrModel/ocrApiKey 就用那组。这样没配 OCR 的主人也能直接用总结的模型（如果它看得懂图）。
 *
 * 安全/成本：每页一张图，token 消耗不小，所以有 ocrMaxPages 上限（默认 60 页），超出会报错让主人
 * 分批处理。图片以 base64 data URL 传，不落盘。
 */
const { createWinRtOcr } = require('./winrt-ocr.cjs');
const { postJson } = require('./net/request.cjs');
const { callAnthropic, anthropicEndpoint } = require('./net/anthropic.cjs');
const { summaryEndpoint } = require('./summarize.cjs');

const OCR_SYSTEM_PROMPT = [
  '你是 OCR 文字识别助手。用户会给你一页文档的图片，请把图片里的文字完整提取出来。',
  '要求：只输出识别到的文字，不要加任何解释、前言或后缀；',
  '保留原有的段落划分（段落之间空一行）和标题层级（标题单独成行）；',
  '数学公式用 LaTeX 表示；表格用 Markdown 表格；图片、图表只输出其标题或说明文字；',
  '识别不清或确实没有文字的地方，输出空行跳过，不要编造内容。'
].join('\n');

const MAX_IMAGE_CHARS = 8 * 1024 * 1024; // base64 上限，约 6MB 原图

function ocrConfig(config) {
  /* 默认直接复用 AI 模型那组配置（主人一般用带视觉的 AI 模型）；
     只有主人显式填了 OCR 专属字段才用那组。协议也跟随 AI 模型，除非单独指定。 */
  const followsAi = !config.ocrApiBase && !config.ocrModel && !config.ocrApiKey;
  const useAnthropic = config.ocrProtocol
    ? config.ocrProtocol === 'anthropic'
    : config.summaryProtocol === 'anthropic';
  const base = config.ocrApiBase || config.summaryApiBase || (useAnthropic ? config.anthropicApiBase : config.translationApiBase);
  const model = config.ocrModel || config.summaryModel || (useAnthropic ? config.anthropicModel : config.translationModel);
  const apiKey = config.ocrApiKey || config.summaryApiKey || (useAnthropic ? config.anthropicApiKey : config.translationApiKey);
  const missing = [];
  if (!base) missing.push('API 地址');
  if (!model) missing.push('模型');
  if (!apiKey) missing.push('API Key');
  if (missing.length) {
    throw Object.assign(new Error('没有可用的视觉模型：缺少 ' + missing.join('、') + '。请在「设置 → OCR」里配置一个支持看图的模型，或把 OCR 引擎切回「Windows 自带离线识别」。'), { status: 400 });
  }
  return { useAnthropic, base, model, apiKey, protocol: useAnthropic ? 'anthropic' : 'openai', followsAi };
}

/* 把一页 OCR 出的文字整理成「正常段落」块：
   - Windows 自带 OCR 按视觉行返回（一行一行文字，没有空行分段），不能一行当成一段或当成标题；
   - 只有明确的章节/编号行才算标题；其余行合并成段落，在句末（。！？.!?）且长度足够时分段。 */
function ocrTextToBlocks(text, page) {
  const clean = String(text || '').split(/\r?\n/).map((raw) => {
    let s = String(raw || '').trim();
    let prev;
    do {
      prev = s;
      s = s.replace(/([\u3000-\u303f\u3400-\u9fff\uff00-\uffef])[ \t]+(?=[\u3000-\u303f\u3400-\u9fff\uff00-\uffef])/g, '$1');
    } while (s !== prev);
    return s;
  }).filter(Boolean);

  function isHeading(line) {
    const s = String(line || '').trim();
    if (!s || s.length > 36) return false;
    const last = s.charAt(s.length - 1);
    if ('。，,；;：:”’）)]'.indexOf(last) >= 0) return false;
    if (/^第[一二三四五六七八九十百\d]+[章节回部篇卷](\s*\S+)?$/.test(s)) return true;
    if (/^[一二三四五六七八九十]+、\S{2,}$/.test(s)) return true;
    if (/^\d+(?:\.\d+)+\s*\S{2,}$/.test(s) || /^\d+[、.]\s*\S{3,}$/.test(s)) return true;
    if (/^(序\s*言|前\s*言|目\s*录|摘\s*要|绪\s*论|结\s*语|后\s*记|Abstract)$/i.test(s)) return true;
    return false;
  }
  function joinLines(a, b) {
    if (!a) return b;
    if (/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]$/.test(a) && /^[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(b)) return a + b;
    return a + ' ' + b;
  }

  const blocks = [];
  let cur = '';
  let curType = 'p';
  function flush() {
    const t = cur.trim();
    if (t) blocks.push({ type: curType, text: t, page });
    cur = '';
    curType = 'p';
  }

  for (const line of clean) {
    if (isHeading(line)) {
      flush();
      blocks.push({ type: 'h2', text: line, page });
      continue;
    }
    cur = joinLines(cur, line);
    const endsSentence = /[。！？!?][」』”’）)\]]?$/.test(line);
    if ((endsSentence && cur.length >= 28) || cur.length >= 260) flush();
  }
  flush();
  return blocks;
}

/* 由逐行结果（含行首 x 坐标）还原段落：
   - 正文段首通常比其余行缩进约 2 个字；行首明显右移即开始新段，不再靠句号判断（扫版 OCR 经常丢句末标点）；
   - 依行宽自适应缩进阈值，并在段末补上缺失的句号，让段落读起来连贯。 */
function ocrLinesToBlocks(lines, page) {
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ text: String(l.text || '').trim(), x: Number(l.x) || 0, y: Number(l.y) || 0, h: Number(l.h) || 0 }))
    .filter((l) => l.text);
  if (!clean.length) return [];
  clean.sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
  /* 去掉页码类孤立短数字（整页最后一行、纯 1~3 位数字） */
  if (clean.length > 3) {
    const last = clean[clean.length - 1];
    if (/^[0-9]{1,3}$/.test(last.text)) clean.pop();
  }
  const body = clean.filter((l) => l.text.length >= 8);
  const hs = body.map((l) => l.h).filter((v) => v > 0).sort((a, b) => a - b);
  const avgH = hs.length ? hs[Math.floor(hs.length / 2)] : 24;
  const xs = body.map((l) => l.x).sort((a, b) => a - b);
  const medX = xs.length ? xs[Math.floor(xs.length / 2)] : 0;
  const indentThreshold = Math.max(avgH * 0.9, 10);

  function heading(text) {
    const s = String(text || '').trim();
    if (!s || s.length > 36) return false;
    const last = s.charAt(s.length - 1);
    if ('。，,；;：:”’）)]'.indexOf(last) >= 0) return false;
    if (/^第[一二三四五六七八九十百\d]+[章节回部篇卷](\s*\S+)?$/.test(s)) return true;
    if (/^[一二三四五六七八九十]+、\S{2,}$/.test(s)) return true;
    if (/^\d+(?:\.\d+)+\s*\S{2,}$/.test(s) || /^\d+[、.]\s*\S{3,}$/.test(s)) return true;
    if (/^(序\s*言|前\s*言|目\s*录|摘\s*要|绪\s*论|结\s*语|后\s*记|Abstract)$/i.test(s)) return true;
    return false;
  }
  function joinCjk(a, b) {
    if (!a) return b;
    if (/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]$/.test(a) && /^[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(b)) return a + b;
    return a + ' ' + b;
  }
  function ensureStop(t) {
    if (!t) return t;
    const last = t.charAt(t.length - 1);
    if ('。！？!?…”’）)]'.indexOf(last) >= 0) return t;
    if ('"\''.indexOf(last) >= 0 && /[。！？!?]$/.test(t.slice(0, -1))) return t;
    return t + '。';
  }

  const blocks = [];
  let cur = '';
  function flush(addStop) {
    let t = cur.trim();
    if (t) {
      if (addStop) t = ensureStop(t);
      blocks.push({ type: 'p', text: t, page });
    }
    cur = '';
  }
  for (const l of clean) {
    if (heading(l.text)) {
      flush(false);
      blocks.push({ type: 'h2', text: l.text, page });
      continue;
    }
    /* 行首明显右移 = 新段落开始（段首缩进） */
    const indented = cur && l.x > medX + indentThreshold;
    if (indented) flush(true);
    cur = joinCjk(cur, l.text);
    if (cur.length >= 420) flush(true);
  }
  flush(false);
  return blocks;
}

function createOcr({ config, library }) {
  async function callVision(cfg, imageBase64, page, options = {}) {
    const system = options.systemPrompt || OCR_SYSTEM_PROMPT;
    const userPrompt = options.userPrompt || ('请识别这一页（第 ' + page + ' 页）的全部文字。');
    const maxTokens = Number(options.maxTokens) || 8192;
    const allowEmpty = options.allowEmpty === true;
    const dataUrl = 'data:image/png;base64,' + imageBase64;
    if (cfg.useAnthropic) {
      /* Anthropic Messages API：image 用 base64 source block。 */
      const text = await callAnthropic({
        base: cfg.base,
        apiKey: cfg.apiKey,
        model: cfg.model,
        system,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageBase64 } },
            { type: 'text', text: userPrompt }
          ]
        }],
        maxTokens,
        proxy: config.upstreamProxy || '',
        label: 'OCR 接口'
      });
      const trimmed = String(text ?? '').trim();
      if (!trimmed && !allowEmpty) throw Object.assign(new Error('OCR 接口没有返回内容'), { status: 502 });
      return trimmed;
    }
    /* OpenAI Chat Completions：image_url 用 data URL。 */
    const endpoint = summaryEndpoint(cfg.base);
    const result = await postJson(endpoint, { Authorization: 'Bearer ' + cfg.apiKey }, {
      model: cfg.model,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }
      ]
    }, 'OCR 接口', config.upstreamProxy || '');
    const text = result?.choices?.[0]?.message?.content;
    if ((typeof text !== 'string' || !text.trim()) && !allowEmpty) throw Object.assign(new Error('OCR 接口没有返回内容'), { status: 502 });
    return String(text ?? '').trim();
  }

  /* 局部高亮 OCR 限流：同时最多 2 个视觉请求在跑，避免多条高亮并发打爆上游限流（429）。 */
  let snippetActive = 0;
  const snippetQueue = [];
  function enqueueSnippet(task) {
    return new Promise((resolve, reject) => {
      snippetQueue.push({ task, resolve, reject });
      pumpSnippets();
    });
  }
  function pumpSnippets() {
    while (snippetActive < 2 && snippetQueue.length) {
      const item = snippetQueue.shift();
      snippetActive++;
      Promise.resolve()
        .then(item.task)
        .then((v) => item.resolve(v), (e) => item.reject(e))
        .finally(() => { snippetActive--; pumpSnippets(); });
    }
  }

  const winrt = createWinRtOcr();

  /* 引擎选择（默认 Windows 自带离线 OCR；用户在设置里单独选 AI 才用视觉模型）：
       auto  = 优先 Windows 自带离线 OCR（不可用时，如非 Windows 系统，回退到 AI 模型）；
       winrt = 强制只用 Windows 自带离线 OCR（绝不调用 AI）；
       ai    = 只用 AI 视觉模型。 */
  async function resolveOcrEngine() {
    const mode = config.ocrEngine || 'auto';
    if (mode === 'ai') return 'ai';
    const ok = await winrt.isAvailable();
    if (mode === 'winrt') {
      if (!ok) throw Object.assign(new Error('当前环境不支持 Windows 自带离线 OCR（需在 Windows 10/11 上运行）'), { status: 400 });
      return 'winrt';
    }
    return ok ? 'winrt' : 'ai';
  }

  function ocrLang(payload) {
    return String(payload?.lang || config.ocrLang || 'auto').trim() || 'auto';
  }
  /* 把用户填的语言名/代码解析成 Windows 已安装的识别语言标签；未安装时给出明确指引。 */
  async function resolveWinRtLang(payload) {
    const raw = ocrLang(payload);
    if (!raw || /^(auto|自动|自动检测)$/i.test(raw)) return 'auto';
    const key = raw.toLowerCase().replace(/[_]/g, '-');
    const aliases = {
      '中文': 'zh-Hans-CN', '简体中文': 'zh-Hans-CN', '简体': 'zh-Hans-CN', 'chinese': 'zh-Hans-CN', 'zh': 'zh-Hans-CN', 'zh-cn': 'zh-Hans-CN',
      '英文': 'en-US', '英语': 'en-US', 'english': 'en-US', 'en': 'en-US',
      '日文': 'ja-JP', '日语': 'ja-JP', '日本語': 'ja-JP', 'japanese': 'ja-JP', 'ja': 'ja-JP',
      '繁体中文': 'zh-Hant-TW', '繁體中文': 'zh-Hant-TW',
    };
    const want = aliases[key] || raw;
    const supported = await winrt.supported();
    const wl = want.toLowerCase();
    let match = supported.find((l) => l.toLowerCase() === wl) || supported.find((l) => l.toLowerCase().split('-')[0] === wl.split('-')[0]);
    if (!match) {
      const available = supported.length ? supported.join('、') : '未检测到可用的识别语言';
      throw Object.assign(new Error('系统未安装离线识别语言「' + raw + '」。请打开 Windows「设置 → 时间和语言 → 语言和区域 → 添加语言」安装对应语言包（需要包含“基本键入/OCR”支持），装好后回来重试。当前系统可用：' + available), { status: 400, code: 'OCR_LANG_MISSING' });
    }
    return match;
  }
  async function listWinRtLanguages() {
    const ok = await winrt.isAvailable();
    return { ok: true, platform: process.platform, available: ok, supported: ok ? await winrt.supported() : [] };
  }

  /* 只识别一张局部高亮截图的文字，返回纯文本；绝不写回文献 blocks 或改动 OCR 完成页状态。 */
  function runSnippetOcr(payload) {
    const image = String(payload?.imageBase64 ?? '');
    if (!image) throw Object.assign(new Error('没有要识别的图片数据'), { status: 400 });
    if (image.length > MAX_IMAGE_CHARS) throw Object.assign(new Error('局部截图过大'), { status: 400 });
    const page = Math.max(1, Number(payload?.page) || 1);
    const mode = config.ocrEngine || 'auto';

    return enqueueSnippet(async () => {
      const engine = await resolveOcrEngine();
      if (engine === 'winrt') {
        const lang = await resolveWinRtLang(payload);
        try {
          const texts = await winrt.recognize([image], lang);
          const text = String(texts[0] || '').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 600);
          if (text || mode === 'winrt') return { ok: true, text, engine: 'winrt' };
        } catch (e) {
          if (mode === 'winrt' || e.code === 'OCR_LANG_MISSING') throw e;
        }
      }
      /* AI 视觉识别（engine==='ai' 或 auto 模式下 WinRT 没识别出来时的兜底） */
      try {
        const cfg = ocrConfig(config);
        const systemPrompt = [
          '你是 OCR 文字识别助手。用户给你一张文档高亮区域的局部截图（图片已裁剪到高亮部分）。',
          '只把图片里出现的文字原样读出来，按从左到右（横排）或从上到下（竖排）的顺序连成一行文字。',
          '硬性要求：',
          '1. 只输出图片里实际看到的文字，绝对不要编造、补全上下文或输出图片外的文字；',
          '2. 不要解释、前言、引号或 Markdown；',
          '3. 忽略高亮底色、边框与装饰线条；',
          '4. 若图中确实没有可辨认的文字，只输出一个空字符串。'
        ].join('\n');
        const isLocalRouter = /127\.0\.0\.1|localhost/.test(String(cfg.base || ''));
        const candidates = [cfg.model];
        if (isLocalRouter) {
          ['amd-ai/Qwen3.8-27B', 'amd-ai/Gemma-4-31B-IT'].forEach((m) => { if (m && m !== cfg.model) candidates.push(m); });
        }
        let lastErr = null;
        for (const model of candidates) {
          try {
            const text = await callVision({ ...cfg, model }, image, page, {
              systemPrompt,
              userPrompt: '识别这段截图里的文字，只输出识别到的原文。',
              maxTokens: 1024,
              allowEmpty: true
            });
            const cleaned = String(text || '').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 600);
            return { ok: true, text: cleaned, engine: 'ai', model };
          } catch (e) { lastErr = e; }
        }
        throw lastErr || Object.assign(new Error('OCR 识别失败'), { status: 502 });
      } catch (e) {
        if (engine === 'ai') throw e;
        /* auto 模式兜底 AI 也没配或也失败：静默返回空文本，由下一次打开时重试 */
        return { ok: true, text: '', engine: 'winrt' };
      }
    });
  }

  /* 对一篇标记为 needsOcr 的文献跑 OCR：默认走 Windows 自带离线 OCR 逐页识别 → 合并段落 → 回写 blocks。
     只有用户单独配置使用 AI（ocrEngine==='ai'）时才调视觉模型。 */
  async function runOcr(payload) {
    const docId = String(payload?.docId ?? '');
    const doc = library.getDoc(docId);
    if (!doc) throw Object.assign(new Error('文献不存在'), { status: 404 });
    const pages = Array.isArray(payload?.pages) ? payload.pages : [];
    if (!pages.length) throw Object.assign(new Error('没有要识别的页面'), { status: 400 });
    const maxPages = Number(config.ocrMaxPages) || 60;
    if (pages.length > maxPages) {
      throw Object.assign(new Error('一次最多识别 ' + maxPages + ' 页（当前 ' + pages.length + ' 页），请分批处理或调高设置里的 OCR 页数上限'), { status: 400 });
    }
    const engine = await resolveOcrEngine();
    const blocks = [];
    const errors = [];
    const done = [];
    const valid = [];
    for (const item of pages) {
      const page = Number(item?.page) || 0;
      const image = String(item?.imageBase64 ?? '');
      if (!image) { errors.push('第 ' + page + ' 页：没有图片数据'); continue; }
      if (image.length > MAX_IMAGE_CHARS) { errors.push('第 ' + page + ' 页：图片过大'); continue; }
      valid.push({ page, image });
    }

    if (engine === 'winrt') {
      /* Windows 自带离线识别：批量交给常驻子进程，毫秒~百毫秒级一页 */
      const lang = await resolveWinRtLang(payload);
      const detail = await winrt.recognizeLines(valid.map((v) => v.image), lang);
      for (let i = 0; i < valid.length; i++) {
        const { page } = valid[i];
        try {
          const lines = detail[i] || [];
          const pageBlocks = lines.length ? ocrLinesToBlocks(lines, page) : [];
          blocks.push(...pageBlocks);
          done.push(page);
        } catch (e) {
          errors.push('第 ' + page + ' 页：' + String(e?.message ?? e));
        }
      }
    } else {
      const cfg = ocrConfig(config);
      for (const { page, image } of valid) {
        try {
          const text = await callVision(cfg, image, page);
          const pageBlocks = ocrTextToBlocks(text, page);
          blocks.push(...pageBlocks);
          done.push(page);
        } catch (e) {
          errors.push('第 ' + page + ' 页：' + String(e?.message ?? e));
        }
      }
    }
    if (!blocks.length) {
      throw Object.assign(new Error('OCR 没有识别出任何文字' + (errors.length ? '（' + errors.join('；') + '）' : '')), { status: 502 });
    }
    const saved = library.mergeOcrBlocks(docId, blocks, done, Number(payload?.totalPages) || doc.pages || pages.length);
    return { ok: true, docId, blocks: blocks.length, pages: pages.length, errors, needsOcr: saved.needsOcr, engine };
  }

  return { runOcr, runSnippetOcr, ocrTextToBlocks, ocrLinesToBlocks, ocrConfig, listWinRtLanguages };
}

module.exports = { createOcr, ocrTextToBlocks, ocrLinesToBlocks, OCR_SYSTEM_PROMPT };
