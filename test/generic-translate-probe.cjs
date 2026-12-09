'use strict';
/* Checks for the generic ("其他翻译引擎") request/response adapter. */
const { fillTemplate, readPath, genericUrl, genericBody } = require('../lib/translate-generic.cjs');

let failed = 0;
const check = (label, got, expected) => {
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  if (ok) console.log('ok  ', label, '->', JSON.stringify(got));
  else { console.error('FAIL', label, '->', JSON.stringify(got), 'expected', JSON.stringify(expected)); failed++; }
};

/* Placeholders are replaced; unknown ones are left alone. */
check('fillTemplate', fillTemplate('a={text} b={nope} c={target}', { text: 'X', target: 'zh' }), 'a=X b={nope} c=zh');

/* The reply path is read out of the parsed JSON. */
check('readPath', readPath({ data: { translations: [{ text: '译' }] } }, 'data.translations.0.text'), '译');
check('readPath missing', readPath({ a: 1 }, 'b.c.d'), '');

/* The key travels as a bearer token, as a header or as a query parameter. */
const cfg = { genericApiBase: 'https://api.example.com/translate', genericApiKey: 'k1', genericApiKeyField: 'query:appid' };
check('genericUrl query key', genericUrl(cfg, { text: 't' }), 'https://api.example.com/translate?appid=k1');
const cfgHeader = { ...cfg, genericApiKeyField: 'header:X-Api-Key' };
check('genericUrl header key', genericUrl(cfgHeader, { text: 't' }), 'https://api.example.com/translate');

/* The body template is JSON with the placeholders filled in. */
check('genericBody template', genericBody({ genericRequestTemplate: '{"q":"{text}","to":"{target}"}' }, { text: 'hello', target: 'zh' }), { q: 'hello', to: 'zh' });
check('genericBody default', genericBody({}, { text: 'hello', target: 'zh' }), { text: 'hello', source: undefined, target: 'zh' });

/* A broken template is reported, not thrown as a raw parse error. */
let message = '';
try { genericBody({ genericRequestTemplate: 'not json' }, { text: 't' }); }
catch (e) { message = e.message; }
check('genericBody invalid json throws', /有效的 JSON/.test(message), true);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('generic translation checks passed');
