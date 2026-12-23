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
    throw Object.assign(new Error('没有可用的视觉模型：缺少 ' + missing.join('、') + '。请先在「设置 → 后端 → AI 模型」里配置一个支持看图的模型（OCR 默认复用它），或单独填写 OCR 配置。'), { status: 400 });
  }
  return { useAnthropic, base, model, apiKey, protocol: useAnthropic ? 'anthropic' : 'openai', followsAi };
}

/* 把一页的识别结果切成段落块。模型输出已经是「段落空一行、标题单独成行」的纯文本。 */
function ocrTextToBlocks(text, page) {
  const nl = String.fromCharCode(10);
  const lines = String(text || '').split(/\r?\n/);
  const blocks = [];
  let current = [];
  function flush() {
    if (!current.length) return;
    const joined = current.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) blocks.push({ type: 'p', text: joined, page });
    current = [];
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    /* 标题识别：编号开头（1 / 1.2 / Abstract / 摘要 / 第一章）或整行短且无句末标点。 */
    const numbered = /^(\d+(?:\.\d+)*\.?\s+|[A-Z][A-Za-z\s]{2,40}$|摘\s*要|第一章|第[一二三四五六七八九十\d]+[章节])/;
    const looksHeading = (numbered.test(line) && line.length <= 80) ||
      (line.length <= 50 && !/[。！？.!?，,；;：:]$/.test(line) && !/\s/.test(line.slice(1)));
    if (looksHeading) {
      flush();
      blocks.push({ type: 'h2', text: line, page });
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

function createOcr({ config, library }) {
  async function callVision(cfg, imageBase64, page) {
    const dataUrl = 'data:image/png;base64,' + imageBase64;
    if (cfg.useAnthropic) {
      /* Anthropic Messages API：image 用 base64 source block。 */
      const text = await callAnthropic({
        base: cfg.base,
        apiKey: cfg.apiKey,
        model: cfg.model,
        system: OCR_SYSTEM_PROMPT,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageBase64 } },
            { type: 'text', text: '请识别这一页（第 ' + page + ' 页）的全部文字。' }
          ]
        }],
        maxTokens: 8192,
        proxy: config.upstreamProxy || '',
        label: 'OCR 接口'
      });
      return String(text ?? '').trim();
    }
    /* OpenAI Chat Completions：image_url 用 data URL。 */
    const endpoint = summaryEndpoint(cfg.base);
    const result = await postJson(endpoint, { Authorization: 'Bearer ' + cfg.apiKey }, {
      model: cfg.model,
      max_tokens: 8192,
      messages: [
        { role: 'system', content: OCR_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: '请识别这一页（第 ' + page + ' 页）的全部文字。' },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }
      ]
    }, 'OCR 接口', config.upstreamProxy || '');
    const text = result?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('OCR 接口没有返回内容'), { status: 502 });
    return text.trim();
  }

  /* 对一篇标记为 needsOcr 的文献跑 OCR：逐页识别 → 合并段落 → 回写 blocks。
     pages 是 [{ page, imageBase64 }]，由浏览器端 pdf.js 渲染后传上来。
     每页的结果按页合并进文献（块 id 固定为 p<页>-b<序号>），所以可以分批跑、
     只重试失败页，已经识别的页不会重来。 */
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
    const cfg = ocrConfig(config);
    const pageMap = {};
    const errors = [];
    let recognized = 0;
    for (const item of pages) {
      const page = Number(item?.page) || 0;
      const image = String(item?.imageBase64 ?? '');
      if (!image) { errors.push('第 ' + page + ' 页：没有图片数据'); continue; }
      if (image.length > MAX_IMAGE_CHARS) { errors.push('第 ' + page + ' 页：图片过大'); continue; }
      try {
        const text = await callVision(cfg, image, page);
        const pageBlocks = ocrTextToBlocks(text, page);
        pageMap[page] = pageBlocks;
        recognized += pageBlocks.length;
      } catch (e) {
        errors.push('第 ' + page + ' 页：' + String(e?.message ?? e));
      }
    }
    if (!Object.keys(pageMap).length) {
      throw Object.assign(new Error('OCR 没有识别出任何文字' + (errors.length ? '（' + errors.join('；') + '）' : '')), { status: 502 });
    }
    /* 回写：按页合并，保留文献 id 和原有划线；全部页识别完才清掉 needsOcr。 */
    const totalPages = Number(payload?.totalPages) || Number(doc.ocrTotalPages) || 0;
    const merged = library.mergeOcrPages(docId, pageMap, { totalPages });
    return {
      ok: true,
      docId,
      blocks: recognized,
      pages: pages.length,
      errors,
      donePages: merged?.donePages ?? [],
      totalPages: merged?.totalPages ?? totalPages,
      remaining: merged?.remaining ?? 0,
      needsOcr: merged?.doc?.needsOcr === true
    };
  }

  return { runOcr, ocrTextToBlocks, ocrConfig };
}

module.exports = { createOcr, ocrTextToBlocks, OCR_SYSTEM_PROMPT };
