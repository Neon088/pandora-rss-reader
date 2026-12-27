'use strict';
/* Reader configuration: defaults <- config.example.json <- <data>/config.json, plus the settings API. */
const { readJSON, writeJSON } = require('./data-files.cjs');
const { parseUpstreamProxy, upstreamProxyHint } = require('./net/proxy.cjs');
const { LANGUAGE_NAMES } = require('./translate.cjs');

/*
 * getStats() supplies { cacheFiles, sourceCount } for publicConfig(); onSaved() runs after a settings
 * update was persisted (the reader clears feed caches there).
 */
function createConfigStore({ CONFIG_FILE, DEFAULT_CONFIG_FILE, getStats = () => ({}), onSaved = () => {} }) {
  const config = Object.assign({
    port: 8790,
    rsshubBase: 'http://127.0.0.1:1200',
    upstreamProxy: '',
    translationProvider: '',
    translationApiBase: '',
    translationModel: '',
    translationApiKey: '',
    translationSourceLanguage: 'auto',
    translationTargetLanguage: 'zh-CN',
    baiduApiKey: '',
    baiduSecretKey: '',
    deeplApiKey: '',
    deeplApiType: 'free',
    googleTranslateApiKey: '',
    anthropicApiBase: '',
    anthropicModel: '',
    anthropicApiKey: '',
    genericApiBase: '',
    genericApiKey: '',
    genericApiKeyField: 'bearer',
    genericRequestTemplate: '',
    genericResponsePath: '',
    summaryApiBase: '',
    summaryModel: '',
    summaryApiKey: '',
    summaryPrompt: '',
    summaryProtocol: 'openai',
    translationProtocol: 'openai',
    /* OCR (扫描版 PDF 的文字识别)：默认走系统自带离线 OCR（Windows 用 WinRT OcrEngine，本地离线、无需模型、毫秒级）。
       ocrEngine:
         'auto'  = 优先系统自带离线 OCR，系统不支持时回退到 AI 视觉模型；
         'winrt' = 强制只用系统自带离线 OCR（绝不调用 AI）；
         'ai'    = 只用 AI 视觉模型（需用户在设置里单独配置）。
       ocrLang 为 Windows 自带 OCR 的识别语言（默认简体中文，对中英混排也效果好）。
       ocrApiBase/Model/Key/Protocol 只在 AI 模式下使用；留空则复用 AI 模型那组配置。 */
    ocrEngine: 'auto',
    ocrLang: 'auto',
    ocrApiBase: '',
    ocrModel: '',
    ocrApiKey: '',
    ocrProtocol: '',
    ocrMaxPages: 60,
    directDomestic: true,
    fallbackDirect: true,
    feverPassword: '',
    refreshMinutes: 30,
    cacheTTL: 5 * 60 * 1000
  }, readJSON(DEFAULT_CONFIG_FILE, {}), readJSON(CONFIG_FILE, {}));
  if (String(config.translationModel || '').trim().toLowerCase() === 'baidu' && !config.translationApiBase && !config.baiduApiKey) {
    config.translationProvider = 'baidu';
    config.translationModel = '';
    if (!config.baiduApiKey && config.translationApiKey) {
      config.baiduApiKey = config.translationApiKey;
      config.translationApiKey = '';
    }
  }
  if (!config.translationProvider && String(config.translationApiBase || '').toLowerCase().includes('baidubce.com')) {
    config.translationProvider = 'baidu';
    config.translationApiBase = '';
    config.translationModel = '';
    if (!config.baiduApiKey && config.translationApiKey) {
      config.baiduApiKey = config.translationApiKey;
      config.translationApiKey = '';
    }
  }
  function getTranslationProvider() {
    if (['openai', 'baidu', 'deepl', 'google', 'generic', 'anthropic'].includes(config.translationProvider)) return config.translationProvider;
    return String(config.translationApiBase || '').toLowerCase().includes('baidubce.com') ? 'baidu' : 'openai';
  }
  function publicConfig() {
    return {
      port: config.port, rsshubBase: config.rsshubBase,
      hasUpstreamProxy: !!config.upstreamProxy,
      upstreamProxyHint: config.upstreamProxy ? upstreamProxyHint(config.upstreamProxy) : '',
      directDomestic: config.directDomestic !== false,
      fallbackDirect: config.fallbackDirect !== false,
      hasFeverPassword: !!config.feverPassword,
      cacheTTL: config.cacheTTL, cacheMinutes: Math.round((config.cacheTTL || 300000) / 60000),
      translationProvider: getTranslationProvider(),
      translationApiBase: config.translationApiBase || '',
      translationModel: config.translationModel || '',
      hasTranslationApiKey: !!config.translationApiKey,
      translationKeyHint: config.translationApiKey ? '••••' + config.translationApiKey.slice(-4) : '',
      hasBaiduApiKey: !!config.baiduApiKey,
      hasBaiduCredentials: !!(config.baiduApiKey && config.baiduSecretKey),
      baiduApiKeyHint: config.baiduApiKey ? '••••' + config.baiduApiKey.slice(-4) : '',
      hasDeepLApiKey: !!config.deeplApiKey,
      deeplApiType: config.deeplApiType || 'free',
      hasGoogleTranslateApiKey: !!config.googleTranslateApiKey,
      anthropicApiBase: config.anthropicApiBase || '',
      anthropicModel: config.anthropicModel || '',
      hasAnthropicApiKey: !!config.anthropicApiKey,
      anthropicKeyHint: config.anthropicApiKey ? '••••' + config.anthropicApiKey.slice(-4) : '',
      genericApiBase: config.genericApiBase || '',
      genericApiKeyField: config.genericApiKeyField === undefined ? 'bearer' : config.genericApiKeyField,
      genericRequestTemplate: config.genericRequestTemplate || '',
      genericResponsePath: config.genericResponsePath || '',
      hasGenericApiKey: !!config.genericApiKey,
      summaryApiBase: config.summaryApiBase || '',
      summaryModel: config.summaryModel || '',
      hasSummaryApiKey: !!config.summaryApiKey,
      summaryKeyHint: config.summaryApiKey ? '••••' + config.summaryApiKey.slice(-4) : '',
      summaryPrompt: config.summaryPrompt || '',
      summaryProtocol: config.summaryProtocol === 'anthropic' ? 'anthropic' : 'openai',
      translationProtocol: config.translationProtocol === 'anthropic' ? 'anthropic' : 'openai',
      ocrEngine: ['auto', 'winrt', 'ai'].includes(config.ocrEngine) ? config.ocrEngine : 'auto',
      ocrLang: config.ocrLang || 'auto',
      ocrWinrtSupported: process.platform === 'win32',
      ocrApiBase: config.ocrApiBase || '',
      ocrModel: config.ocrModel || '',
      hasOcrApiKey: !!config.ocrApiKey,
      ocrKeyHint: config.ocrApiKey ? '••••' + config.ocrApiKey.slice(-4) : '',
      /* 留空表示跟随 AI 模型协议；返回解析后的实际协议供界面显示。 */
      ocrProtocol: config.ocrProtocol || (config.summaryProtocol === 'anthropic' ? 'anthropic' : 'openai'),
      ocrFollowsAiModel: !config.ocrApiBase && !config.ocrModel && !config.ocrApiKey,
      ocrMaxPages: Number(config.ocrMaxPages) || 60,
      translationSourceLanguage: config.translationSourceLanguage || 'auto',
      translationTargetLanguage: config.translationTargetLanguage || 'zh-CN',
      configPath: CONFIG_FILE, ...getStats()
    };
  }
  function updateTranslationProvider(provider) {
    if (!['openai', 'baidu', 'deepl', 'google', 'generic', 'anthropic'].includes(provider)) throw new Error('不支持的翻译引擎');
    config.translationProvider = provider;
    if (!writeJSON(CONFIG_FILE, config)) throw new Error('无法保存翻译引擎选择');
    return { translationProvider: getTranslationProvider() };
  }
  function updateReaderConfig(body) {
    const b = body && typeof body === 'object' ? body : {};
    /* 接口地址换到别的主机时，旧 Key 不能跟着发过去：没同时给新 Key 就清掉。 */
    const host = (value) => { try { return new URL(String(value).trim()).origin; } catch { return String(value || '').trim(); } };
    const keysCleared = [];
    for (const [base, key, label] of [['summaryApiBase', 'summaryApiKey', 'AI 模型'], ['translationApiBase', 'translationApiKey', '翻译'],
      ['anthropicApiBase', 'anthropicApiKey', 'Anthropic 翻译'], ['genericApiBase', 'genericApiKey', '通用翻译'], ['ocrApiBase', 'ocrApiKey', 'OCR']]) {
      if (typeof b[base] === 'string' && config[key] && host(b[base]) !== host(config[base]) && !String(b[key] || '').trim()) {
        config[key] = '';
        keysCleared.push(label);
      }
    }
    const nextUpstreamProxy = b.clearUpstreamProxy === true ? ''
      : (typeof b.upstreamProxy === 'string' && b.upstreamProxy.trim() ? parseUpstreamProxy(b.upstreamProxy).href : null);
    if (typeof b.rsshubBase === 'string' && b.rsshubBase.trim()) { config.rsshubBase = b.rsshubBase.trim(); if (config.rsshubBase.endsWith('/')) config.rsshubBase = config.rsshubBase.slice(0, -1); }
    if (nextUpstreamProxy !== null) config.upstreamProxy = nextUpstreamProxy;
    if (typeof b.directDomestic === 'boolean') config.directDomestic = b.directDomestic;
    if (typeof b.fallbackDirect === 'boolean') config.fallbackDirect = b.fallbackDirect;
    if (typeof b.feverPassword === 'string') config.feverPassword = b.feverPassword.trim();
    if (b.clearFeverPassword === true) config.feverPassword = '';
    if (b.cacheMinutes !== undefined) {
      const n = Number(b.cacheMinutes);
      if (Number.isFinite(n) && n >= 1 && n <= 1440) config.cacheTTL = Math.round(n * 60000);
    }
    if (typeof b.translationApiBase === 'string') config.translationApiBase = b.translationApiBase.trim().replace(/\/+$/, '');
    if (['openai', 'baidu', 'deepl', 'google', 'generic', 'anthropic'].includes(b.translationProvider)) config.translationProvider = b.translationProvider;
    if (['free', 'pro'].includes(b.deeplApiType)) config.deeplApiType = b.deeplApiType;
    const languageCodes = Object.keys(LANGUAGE_NAMES);
    if (b.translationSourceLanguage === 'auto' || languageCodes.includes(b.translationSourceLanguage)) config.translationSourceLanguage = b.translationSourceLanguage;
    if (languageCodes.includes(b.translationTargetLanguage)) config.translationTargetLanguage = b.translationTargetLanguage;
    if (typeof b.translationModel === 'string') config.translationModel = b.translationModel.trim().slice(0, 160);
    if (typeof b.translationApiKey === 'string' && b.translationApiKey.trim()) config.translationApiKey = b.translationApiKey.trim();
    if (b.clearTranslationApiKey === true) config.translationApiKey = '';
    if (typeof b.baiduApiKey === 'string' && b.baiduApiKey.trim()) config.baiduApiKey = b.baiduApiKey.trim();
    if (typeof b.baiduSecretKey === 'string' && b.baiduSecretKey.trim()) config.baiduSecretKey = b.baiduSecretKey.trim();
    if (b.clearBaiduCredentials === true) { config.baiduApiKey = ''; config.baiduSecretKey = ''; }
    if (typeof b.deeplApiKey === 'string' && b.deeplApiKey.trim()) config.deeplApiKey = b.deeplApiKey.trim();
    if (b.clearDeepLApiKey === true) config.deeplApiKey = '';
    if (typeof b.googleTranslateApiKey === 'string' && b.googleTranslateApiKey.trim()) config.googleTranslateApiKey = b.googleTranslateApiKey.trim();
    if (b.clearGoogleTranslateApiKey === true) config.googleTranslateApiKey = '';
    /* Anthropic 兼容翻译（独立于 OpenAI 那组，可同时配置） */
    if (typeof b.anthropicApiBase === 'string') config.anthropicApiBase = b.anthropicApiBase.trim().replace(/\/+$/, '');
    if (typeof b.anthropicModel === 'string') config.anthropicModel = b.anthropicModel.trim().slice(0, 160);
    if (typeof b.anthropicApiKey === 'string' && b.anthropicApiKey.trim()) config.anthropicApiKey = b.anthropicApiKey.trim();
    if (b.clearAnthropicApiKey === true) config.anthropicApiKey = '';
    /* 其他翻译引擎（通用 HTTP 接口） */
    if (typeof b.genericApiBase === 'string') config.genericApiBase = b.genericApiBase.trim();
    if (typeof b.genericApiKey === 'string' && b.genericApiKey.trim()) config.genericApiKey = b.genericApiKey.trim();
    if (b.clearGenericApiKey === true) config.genericApiKey = '';
    /* An empty key field is a valid choice ("不放（无鉴权）"), so it must not be
       replaced by the default — only an absent field falls back. */
    if (typeof b.genericApiKeyField === 'string') config.genericApiKeyField = b.genericApiKeyField.trim().slice(0, 80) || '';
    if (typeof b.genericRequestTemplate === 'string') config.genericRequestTemplate = b.genericRequestTemplate.slice(0, 4000);
    if (typeof b.genericResponsePath === 'string') config.genericResponsePath = b.genericResponsePath.trim().slice(0, 200);
    /* AI 总结（独立服务端模式使用；插件模式仍走 DSH 对话） */
    if (typeof b.summaryApiBase === 'string') config.summaryApiBase = b.summaryApiBase.trim().replace(/\/+$/, '');
    if (typeof b.summaryModel === 'string') config.summaryModel = b.summaryModel.trim().slice(0, 160);
    if (typeof b.summaryApiKey === 'string' && b.summaryApiKey.trim()) config.summaryApiKey = b.summaryApiKey.trim();
    if (b.clearSummaryApiKey === true) config.summaryApiKey = '';
    if (typeof b.summaryPrompt === 'string') config.summaryPrompt = b.summaryPrompt.slice(0, 2000);
    if (b.summaryProtocol === 'anthropic' || b.summaryProtocol === 'openai') config.summaryProtocol = b.summaryProtocol;
    if (b.translationProtocol === 'anthropic' || b.translationProtocol === 'openai') config.translationProtocol = b.translationProtocol;
    /* OCR（视觉模型识别扫描版 PDF） */
    if (typeof b.ocrApiBase === 'string') config.ocrApiBase = b.ocrApiBase.trim().replace(/\/+$/, '');
    if (typeof b.ocrModel === 'string') config.ocrModel = b.ocrModel.trim().slice(0, 160);
    if (typeof b.ocrApiKey === 'string' && b.ocrApiKey.trim()) config.ocrApiKey = b.ocrApiKey.trim();
    if (b.clearOcrApiKey === true) config.ocrApiKey = '';
    if (b.ocrProtocol === 'anthropic' || b.ocrProtocol === 'openai' || b.ocrProtocol === '') config.ocrProtocol = b.ocrProtocol;
    if (['auto', 'winrt', 'ai'].includes(b.ocrEngine)) config.ocrEngine = b.ocrEngine;
    if (typeof b.ocrLang === 'string') config.ocrLang = b.ocrLang.trim().slice(0, 40) || 'auto';
    if (b.ocrMaxPages !== undefined) {
      const n = Number(b.ocrMaxPages);
      if (Number.isFinite(n) && n >= 1 && n <= 500) config.ocrMaxPages = Math.round(n);
    }
    if (!writeJSON(CONFIG_FILE, config)) throw new Error('无法保存 RSS 配置');
    onSaved();
    return keysCleared.length ? { ...publicConfig(), keysCleared } : publicConfig();
  }
  return { config, getTranslationProvider, publicConfig, updateTranslationProvider, updateReaderConfig };
}

module.exports = { createConfigStore };
