'use strict';
/* Quick check of the Anthropic-compatible helpers (endpoint shapes + text extraction). */
const { anthropicEndpoint, extractAnthropicText } = require('../lib/net/anthropic.cjs');

const cases = [
  ['https://api.anthropic.com', 'https://api.anthropic.com/v1/messages'],
  ['https://api.anthropic.com/v1', 'https://api.anthropic.com/v1/messages'],
  ['https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1/messages'],
  ['https://api.anthropic.com/', 'https://api.anthropic.com/v1/messages'],
  ['https://gateway.example.com/anthropic', 'https://gateway.example.com/anthropic/v1/messages']
];
let failed = 0;
for (const [input, expected] of cases) {
  const got = anthropicEndpoint(input);
  if (got !== expected) { console.error('FAIL', input, '->', got, 'expected', expected); failed++; }
  else console.log('ok  ', input, '->', got);
}
const text = extractAnthropicText({ content: [{ type: 'text', text: 'hi' }, { type: 'tool_use' }, { type: 'text', text: 'there' }] });
if (text !== 'hi\nthere') { console.error('FAIL text extraction:', JSON.stringify(text)); failed++; }
else console.log('ok   text extraction ->', JSON.stringify(text));

/* The OpenAI-compatible builders must not hang on a base address without a path:
   URL.pathname normalises '' back to '/', so trimming on the URL object loops forever. */
const { translationEndpoint } = require('../lib/translate.cjs');
const { summaryEndpoint } = require('../lib/summarize.cjs');
const openaiCases = [
  ['https://api.openai.com', 'https://api.openai.com/v1/chat/completions'],
  ['https://api.openai.com/v1', 'https://api.openai.com/v1/chat/completions'],
  ['https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/chat/completions']
];
for (const [input, expected] of openaiCases) {
  const got = translationEndpoint(input);
  if (got !== expected) { console.error('FAIL translationEndpoint', input, '->', got); failed++; }
  else console.log('ok   translationEndpoint', input, '->', got);
  const got2 = summaryEndpoint(input);
  if (got2 !== expected) { console.error('FAIL summaryEndpoint', input, '->', got2); failed++; }
  else console.log('ok   summaryEndpoint   ', input, '->', got2);
}

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('anthropic helper checks passed');
