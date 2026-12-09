'use strict';
/*
 * Generic translation endpoint for engines that are none of the built-in ones.
 *
 * Tencent, NetEase, Youdao, Volcengine and friends all speak their own private
 * HTTP format, so there is no single protocol to cover them. What they do share
 * is the shape of a translation call: POST some JSON, read the translated text
 * out of the reply. This module lets the user describe that shape in the
 * settings, so any other engine can be plugged in without a code change.
 *
 * Settings:
 *   genericApiBase    request URL (may contain {text} {source} {target} placeholders)
 *   genericApiKey     sent as a bearer token
 *   genericApiKeyField   where the key goes: 'bearer' | 'header:<name>' | 'query:<name>'
 *   genericRequestTemplate  JSON body template; {text} {source} {target} {key} are replaced
 *   genericResponsePath     dot path to the translated text in the reply
 *                      (e.g. "data.translations.0.text" or "result.translated")
 */
const { postJson } = require('./net/request.cjs');

/* Replace {placeholders} in a template string. Unknown placeholders are left
   alone so a literal brace in the body is not lost. */
function fillTemplate(template, values) {
  return String(template ?? '').replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
}

/* Read a dotted path out of a parsed reply: "data.translations.0.text". */
function readPath(source, path) {
  const parts = String(path || '').split('.').filter(Boolean);
  let current = source;
  for (const part of parts) {
    if (current == null) return '';
    if (/^\d+$/.test(part)) current = Array.isArray(current) ? current[Number(part)] : undefined;
    else current = current[part];
  }
  if (current == null) return '';
  return typeof current === 'string' ? current : JSON.stringify(current);
}

function genericHeaders(config, values) {
  const headers = { 'Content-Type': 'application/json;charset=utf-8' };
  const key = String(config.genericApiKey || '');
  if (!key) return headers;
  const where = String(config.genericApiKeyField || 'bearer');
  if (where === 'bearer') headers.Authorization = 'Bearer ' + key;
  else if (where.startsWith('header:')) headers[where.slice(7).trim()] = key;
  else if (where.startsWith('query:')) { /* handled by the caller, which builds the URL */ }
  return headers;
}

/* Build the request URL: the key may travel as a query parameter, and the
   template may carry {text} {source} {target} placeholders in the path. */
function genericUrl(config, values) {
  let url = String(config.genericApiBase || '').trim();
  if (!url) throw new Error('请先填写「其他翻译引擎」的请求地址');
  url = fillTemplate(url, values);
  const where = String(config.genericApiKeyField || 'bearer');
  if (where.startsWith('query:') && config.genericApiKey) {
    const sep = url.includes('?') ? '&' : '?';
    url += sep + encodeURIComponent(where.slice(6).trim()) + '=' + encodeURIComponent(config.genericApiKey);
  }
  return url;
}

function genericBody(config, values) {
  const template = String(config.genericRequestTemplate || '').trim();
  if (!template) {
    /* No template given: send the most common shape (text/source/target). */
    return { text: values.text, source: values.source, target: values.target };
  }
  let body;
  try { body = JSON.parse(fillTemplate(template, values)); }
  catch { throw new Error('「其他翻译引擎」的请求模板不是有效的 JSON'); }
  return body;
}

async function translateWithGeneric(input, sourceLanguage, targetLanguage, config, options = {}) {
  const values = {
    text: input,
    source: sourceLanguage,
    target: targetLanguage,
    key: config.genericApiKey || ''
  };
  const url = genericUrl(config, values);
  const headers = genericHeaders(config, values);
  const body = genericBody(config, values);
  const result = await postJson(url, headers, body, '翻译接口', options.proxy || '');
  const path = String(config.genericResponsePath || '').trim();
  let text;
  if (path) {
    text = readPath(result, path);
  } else {
    /* No path configured: try the shapes the common engines use. */
    text = result?.translatedText || result?.translation || result?.text ||
      result?.data?.translatedText || result?.data?.translation ||
      result?.data?.result || result?.result?.translated || result?.result?.translations?.[0]?.text ||
      (typeof result === 'string' ? result : '');
    if (Array.isArray(result?.translations)) text = result.translations[0]?.text || '';
    if (Array.isArray(result?.data?.translations)) text = result.data.translations[0]?.text || '';
  }
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('「其他翻译引擎」没有返回译文；请检查「响应取值路径」是否填对');
  }
  return text;
}

module.exports = { translateWithGeneric, fillTemplate, readPath, genericUrl, genericBody, genericHeaders };
