'use strict';
/*
 * Anthropic-compatible chat client.
 *
 * The Anthropic Messages API differs from OpenAI Chat Completions in three ways
 * that matter here:
 *   - the path is /v1/messages, not /v1/chat/completions;
 *   - the key goes in the `x-api-key` header (and `anthropic-version` is
 *     required), not in an `Authorization: Bearer` header;
 *   - `max_tokens` is mandatory and the answer arrives as an array of content
 *     blocks instead of a single string.
 *
 * Third-party gateways that speak the Anthropic protocol (one-api, new-api,
 * Cloudflare AI Gateway, …) use the same shape, so this covers them too.
 */
const { URL } = require('url');
const { postJson } = require('./request.cjs');

const ANTHROPIC_VERSION = '2023-06-01';

/* Accept a base URL in any of the shapes people paste:
     https://api.anthropic.com          -> .../v1/messages
     https://api.anthropic.com/v1       -> .../v1/messages
     https://api.anthropic.com/v1/messages -> unchanged
   A base that already ends in /messages is kept as it is. */
function anthropicEndpoint(base) {
  const value = String(base || '').trim();
  let endpoint;
  try { endpoint = new URL(value); } catch { throw new Error('Anthropic 兼容 API 地址无效'); }
  if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('Anthropic 兼容 API 仅支持 HTTP/HTTPS');
  /* Work on the path as a plain string: assigning '' to URL.pathname normalises it
     back to '/', so trimming the trailing slash on the URL object would loop forever. */
  let path = endpoint.pathname;
  while (path.endsWith('/')) path = path.slice(0, -1);
  const lower = path.toLowerCase();
  if (!lower.endsWith('/messages')) path = lower.endsWith('/v1') ? path + '/messages' : path + '/v1/messages';
  endpoint.pathname = path;
  return endpoint.toString();
}

/* Anthropic answers with a list of content blocks; join the text ones. */
function extractAnthropicText(result) {
  const blocks = result?.content;
  if (Array.isArray(blocks)) {
    return blocks
      .filter((block) => block && (block.type === 'text' || typeof block.text === 'string'))
      .map((block) => String(block.text || ''))
      .join('\n')
      .trim();
  }
  if (typeof result?.completion === 'string') return result.completion.trim();
  if (typeof result?.text === 'string') return result.text.trim();
  return '';
}

/* Anthropic 的 content 可能是字符串，也可能是内容块数组（OCR 传图片时就是数组）。
   数组必须原样透传：String(m.content) 会把图片块变成 "[object Object]"，
   模型根本收不到图片。 */
function normalizeAnthropicContent(content) {
  if (Array.isArray(content)) return content;
  return String(content ?? '');
}

/* Call an Anthropic-compatible /v1/messages endpoint.
   `system` is the instruction, `messages` the conversation, `maxTokens` the
   output cap (Anthropic requires it). */
async function callAnthropic({ base, apiKey, model, system, messages, maxTokens = 8192, proxy = '', label = 'Anthropic 接口' }) {
  const endpoint = anthropicEndpoint(base);
  const payload = {
    model,
    max_tokens: maxTokens,
    messages: messages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: normalizeAnthropicContent(m.content)
    }))
  };
  if (system) payload.system = String(system);
  const result = await postJson(endpoint, {
    'x-api-key': apiKey,
    'anthropic-version': ANTHROPIC_VERSION
  }, payload, label, proxy);
  const text = extractAnthropicText(result);
  if (!text) throw new Error(label + '没有返回内容');
  return text;
}

module.exports = { anthropicEndpoint, extractAnthropicText, callAnthropic, normalizeAnthropicContent, ANTHROPIC_VERSION };
