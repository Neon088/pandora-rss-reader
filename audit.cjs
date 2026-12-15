'use strict';
/*
 * End-to-end audit for Pandora RSS Reader.
 *   node audit.cjs            # static UI audit + live API audit
 *   node audit.cjs --static   # static only
 * Exit code 0 = all checks passed, 1 = failures found.
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const BASE = process.env.RSS_AUDIT_BASE || 'http://127.0.0.1:54110/api/pandora-rss-reader';
const failures = [];
const notes = [];
function ok(name, detail) { console.log('  ok   ' + name + (detail ? ' — ' + detail : '')); }
function bad(name, detail) { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
function check(name, cond, detail) { cond ? ok(name, detail) : bad(name, detail); }

/* ---------------- static UI audit ---------------- */
function staticAudit() {
  console.log('\n[static] public/index.html + public/app.js');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

  /* Strip comments, string literals and regex literals so prose never looks like code. */
  function stripCode(src) {
    let out = '';
    let i = 0;
    let mode = 'code'; // code | line | block | sq | dq | tpl | re | reclass
    let lastSignificant = '';
    while (i < src.length) {
      const c = src[i], n = src[i + 1];
      if (mode === 'code') {
        if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
        if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
        if (c === '/') {
          const prev = lastSignificant;
          if (!prev || '([{,;:=!&|?+-*~^%<>'.includes(prev)) { mode = 're'; i++; continue; }
        }
        if (c === "'") { mode = 'sq'; i++; continue; }
        if (c === '"') { mode = 'dq'; i++; continue; }
        if (c === '`') { mode = 'tpl'; i++; continue; }
        out += c;
        if (!/\s/.test(c)) lastSignificant = c;
        i++; continue;
      }
      if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c; lastSignificant = ''; } i++; continue; }
      if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i += 2; } else i++; continue; }
      if (mode === 'sq') { if (c === '\\') { i += 2; continue; } if (c === "'") { mode = 'code'; lastSignificant = "'"; } i++; continue; }
      if (mode === 'dq') { if (c === '\\') { i += 2; continue; } if (c === '"') { mode = 'code'; lastSignificant = '"'; } i++; continue; }
      if (mode === 'tpl') { if (c === '\\') { i += 2; continue; } if (c === '`') { mode = 'code'; lastSignificant = '`'; } i++; continue; }
      if (mode === 're') {
        if (c === '\\') { i += 2; continue; }
        if (c === '[') { mode = 'reclass'; i++; continue; }
        if (c === '/') { mode = 'code'; lastSignificant = '/'; i++; while (/[a-z]/i.test(src[i] || '')) i++; continue; }
        i++; continue;
      }
      if (mode === 'reclass') { if (c === '\\') { i += 2; continue; } if (c === ']') mode = 're'; i++; continue; }
    }
    return out;
  }
  const code = stripCode(js);

  const htmlIds = new Set([...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]));
  /* ids created at runtime by the JS itself */
  const jsCreated = new Set([
    ...[...code.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]),
    ...[...code.matchAll(/\.id\s*=\s*'([A-Za-z0-9_-]+)'/g)].map((m) => m[1])
  ]);
  const DYNAMIC_PREFIXES = ['proj-'];
  const jsIds = new Set([...code.matchAll(/\$\$?\('#([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
  const missing = [...jsIds].filter((id) => !htmlIds.has(id) && !jsCreated.has(id) && !DYNAMIC_PREFIXES.some((p) => id.startsWith(p)));
  check('每一处 $("#id") 都能在 HTML 或 JS 动态创建中找到', missing.length === 0, missing.join(', '));

  const bound = [...code.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)\.(?:onclick|oninput|onchange|onkeydown)\s*=/g)].map((m) => m[1]);
  const boundMissing = [...new Set(bound)].filter((id) => !htmlIds.has(id));
  check('所有事件绑定的元素都存在', boundMissing.length === 0, boundMissing.join(', '));

  /* function definitions vs calls (comments/strings already stripped) */
  const defined = new Set();
  for (const m of code.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) defined.add(m[1]);
  for (const m of code.matchAll(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g)) defined.add(m[1]);
  const builtins = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'new', 'do', 'else', 'try', 'finally', 'void', 'delete', 'in', 'of', 'case', 'throw', 'yield', 'await', 'instanceof',
    'JSON', 'Math', 'Set', 'Map', 'WeakMap', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Date', 'RegExp',
    'Promise', 'Error', 'URL', 'URLSearchParams', 'DOMParser', 'Blob', 'FormData', 'fetch', 'setTimeout',
    'clearTimeout', 'setInterval', 'clearInterval', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent',
    'decodeURIComponent', 'encodeURI', 'decodeURI', 'requestAnimationFrame', 'cancelAnimationFrame',
    'structuredClone', 'queueMicrotask', 'ResizeObserver', 'MutationObserver', 'AbortController',
    'IntersectionObserver', 'localStorage', 'sessionStorage', 'console', 'window', 'document', 'location', 'navigator',
    'history', 'customElements', 'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'requestIdleCallback'
  ]);
  const callRe = /(?:^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
  const unknown = new Map();
  let m;
  while ((m = callRe.exec(code))) {
    const name = m[1];
    if (defined.has(name) || builtins.has(name)) continue;
    const before = code.slice(Math.max(0, m.index - 12), m.index);
    if (/\bfunction\s*$/.test(before)) continue;
    unknown.set(name, (unknown.get(name) || 0) + 1);
  }
  check('没有调用未定义的本地函数', unknown.size === 0, [...unknown.entries()].map(([k, v]) => k + '×' + v).join(', '));

  /* forbidden dialog APIs */
  const forbidden = ['alert(', 'confirm(', 'prompt('].filter((api) => new RegExp('(^|[^.\\w])' + api.replace('(', '\\(')).test(js));
  check('未使用 alert/confirm/prompt', forbidden.length === 0, forbidden.join(', '));

  /* every schema-relevant assumption: app.js parses */
  try { new (require('vm').Script)(js, { filename: 'app.js' }); ok('app.js 语法可解析'); }
  catch (e) { bad('app.js 语法可解析', e.message); }

  /* src/ is the source of truth; public/app.js must equal its concatenation (run `npm run build` after editing src/) */
  {
    const srcDir = path.join(ROOT, 'src');
    const files = fs.readdirSync(srcDir).filter((f) => /^\d+-[a-z0-9-]+\.js$/.test(f))
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const joined = files.map((f) => fs.readFileSync(path.join(srcDir, f), 'utf8')).join('').replace(/\r?\n$/, '');
    check('public/app.js 与 src/ 拼接一致', files.length > 0 && joined === js,
      files.length ? (files.length + ' modules') : 'src/ empty');
  }

  /* referenced static assets exist */
  const scriptTag = /<script src="\/static\/app\.js(?:\?([^"]*))?"><\/script>/.exec(html);
  check('index.html 引用 /static/app.js', !!scriptTag);

  check('前端 Comments 占位过滤存在', /function itemDesc\(it\)/.test(js));
  check('浏览器缓存版本号已提升', /FEED_CACHE_V=3/.test(js));
  /* Cache-busting identifiers are duplicated across index.js (PANEL_BUILD), client.js
     (PANEL_BUILD), public/app.js (RR_BUILD) and the built query strings. Drift made the
     host serve a stale app.js after a code change, so assert they all agree. */
  {
    const panelBuilds = [
      /const PANEL_BUILD = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')),
      /const PANEL_BUILD = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')),
      /var RR_BUILD='([^']+)'/.test(js) ? /var RR_BUILD='([^']+)'/.exec(js) : null,
    ].filter(Boolean).map((m) => m[1]);
    const queryBuilds = [...new Set([...html.matchAll(/[?&]v=([0-9-]+)/g)].map((m) => m[1]))];
    const all = [...panelBuilds, ...queryBuilds];
    check('构建号在 index.js/client.js/app.js/构建产物中一致',
      all.length >= 4 && all.every((b) => b === all[0]),
      'values=' + all.join(','));
  }
  const renderListSource = js.slice(js.indexOf('function renderList()'), js.indexOf('function statBlock'));
  check('点击条目后保留选中索引', /if\(S\.idx<0\)S\.idx=0;/.test(renderListSource) && /if\(S\.idx>=a\.length\)S\.idx=a\.length-1;/.test(renderListSource) && !/^\s*S\.idx=0;/m.test(renderListSource));
  check('订阅源列表使用事件委托绑定', /nav\._delegated=true/.test(js) && /nav\.addEventListener\('click'/.test(js));
  check('切源/切视图有即时加载反馈', /正在切换到 /.test(js) && /正在加载/.test(js));
  check('有构建号与脚本错误可见化', /var RR_BUILD='/.test(js) && /addEventListener\('error'/.test(js));
  check('HN 正文优先用于翻译，不回退翻译 URL/标题', /if\(current&&isHackerNewsItem\(current\)\)/.test(js) && /Never fall through to title or URL as if it were article prose/.test(js));
  check('面板 iframe 使用构建号 URL', /PANEL_BUILD/.test(fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')) && /ui\?build=/.test(fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')));
  /* The panel's script URL must carry a cache-busting stamp. It used to be the compile-time
     PANEL_BUILD constant, which froze the URL for the whole Host lifetime and let the browser
     keep serving a stale app.js after the file changed on disk; the stamp now comes from the
     asset's mtime. Accept either form, but require a version parameter to be present. */
  check('/ui 注入带版本号的脚本地址', /app\.js\?v=\$\{(?:PANEL_BUILD|assetStamp\('app\.js'\))\}/.test(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')));
  check('面板脚本按文件 mtime 击穿缓存（改完即生效，无需重启宿主）', /function assetStamp/.test(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')) && /mtimeMs/.test(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')));
  /* Regression: the /ui route must rewrite EVERY panel script to the host prefix.
     Vendor bundles (marked, DOMPurify) load before app.js; leaving them unprefixed
     made them 404 on the DSH host, so README rendering silently degraded to escaped
     raw text. Assert each built <script src> resolves under the API prefix. */
  {
    const idx = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
    const built = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    /* The rewrite emits `${API_PREFIX}/static/vendor/${name}` inside a template
       literal, so match that shape rather than string concatenation. */
    const vendorPrefix = /\$\{API_PREFIX\}\/static\/vendor\/\$\{name\}/.test(idx);
    check('/ui 重写 vendor 脚本到宿主前缀', vendorPrefix);
    const srcs = [...built.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    const vendorSrcs = srcs.filter((s) => s.includes('/static/vendor/'));
    check('构建产物包含 vendor 脚本', vendorSrcs.length >= 1, 'found ' + vendorSrcs.length);
    /* Every vendor file present in the build must be name-matched by a serving route
       in index.js, otherwise the host would 404 it. */
    const builtVendorNames = vendorSrcs.map((s) => s.split('/').pop().split('?')[0]);
    check('vendor 脚本全部由 index.js 提供服务',
      builtVendorNames.every((n) => idx.includes("'static/vendor/" + n + "'")),
      'names=' + builtVendorNames.join(','));
    check('vendor 脚本由 index.js 提供服务', /static\/vendor\/marked\.umd\.js/.test(idx) && /static\/vendor\/purify\.min\.js/.test(idx));
    /* Vendored bundles must stay byte-identical to the declared npm versions, or the
       shipped parser silently diverges from what package.json claims. */
    const crypto = require('crypto');
    const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    const vendorPairs = [
      ['marked', path.join(ROOT, 'public', 'vendor', 'marked.umd.js'), path.join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js')],
      ['dompurify', path.join(ROOT, 'public', 'vendor', 'purify.min.js'), path.join(ROOT, 'node_modules', 'dompurify', 'dist', 'purify.min.js')],
    ];
    for (const [name, vendored, installed] of vendorPairs) {
      if (!fs.existsSync(vendored) || !fs.existsSync(installed)) { check(name + ' vendor 与 npm 版本一致', false, 'missing file'); continue; }
      check(name + ' vendor 与 npm 版本一致', sha(vendored) === sha(installed),
        name + '@' + JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version);
    }
    /* pnpm-lock.yaml must cover every dependency declared in package.json (direct +
       transitive), or a clean `pnpm install --frozen-lockfile` fails or silently
       skips the new libs. Verified end-to-end with pnpm 9.15.9 clean-room install. */
    {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      const lockPath = path.join(ROOT, 'pnpm-lock.yaml');
      if (!fs.existsSync(lockPath)) {
        check('pnpm-lock 覆盖全部依赖', false, 'pnpm-lock.yaml missing');
      } else {
        const lock = fs.readFileSync(lockPath, 'utf8');
        const missing = [];
        for (const [name, spec] of Object.entries(pkg.dependencies || {})) {
          const quoted = name.startsWith('@');
          const key = quoted ? "'" + name + '@' + spec + "':" : name + '@' + spec + ':';
          if (!lock.includes(key)) missing.push(name + '@' + spec);
        }
        check('pnpm-lock 覆盖全部依赖', missing.length === 0, missing.join(','));
      }
    }
  }
}

/* ---------------- live API audit ---------------- */
async function req(p, opt = {}) {
  const res = await fetch(BASE + p, opt);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

async function liveAudit() {
  console.log('\n[live] ' + BASE);
  let token;
  try {
    const t = await req('/token');
    token = t.json && t.json.token;
  } catch (e) {
    bad('读取面板 token', e.message);
    return;
  }
  if (!token) { bad('读取面板 token', 'no token'); return; }
  ok('读取面板 token', token.slice(0, 8) + '…');

  const H = { 'x-pandora-rss-reader-token': token };

  /* auth */
  const noAuth = await req('/api/state');
  check('无 token 访问被拒绝(401)', noAuth.status === 401, 'HTTP ' + noAuth.status);

  /* state / health / config */
  const state = await req('/api/state', { headers: H });
  check('/api/state 200', state.status === 200, 'HTTP ' + state.status);
  const sources = (state.json && state.json.sources) || [];
  check('/api/state 返回订阅源', sources.length > 0, sources.length + ' 个');
  check('/api/state 带 readingState', !!(state.json && state.json.readingState));

  const health = await req('/api/health', { headers: H });
  check('/api/health 200', health.status === 200 && !!health.json, JSON.stringify(health.json || {}));

  const config = await req('/api/config', { headers: H });
  check('/api/config 200', config.status === 200);
  /* Generic leak assertion: do not embed any real credential fragment here. Fail if the public
     config echoes a raw secret-shaped value or a raw secret field name. */
  const cfgText = JSON.stringify(config.json || {});
  const rawSecretField = /"(githubToken|translationApiKey|baiduSecretKey|deeplApiKey|googleTranslateApiKey)"\s*:/.test(cfgText);
  const rawSecretValue = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})/.test(cfgText);
  check('/api/config 不回传明文密钥', !rawSecretField && !rawSecretValue, rawSecretField ? 'raw secret field present' : 'masked/no raw secret');
  check('/api/config 报告翻译引擎', !!(config.json && config.json.translationProvider), config.json && config.json.translationProvider);

  /* every source loads and has clean data */
  let totalItems = 0;
  let hnItems = [];
  for (const src of sources) {
    const feed = await req('/api/feed?id=' + encodeURIComponent(src.id), { headers: H });
    const items = (feed.json && feed.json.items) || [];
    if (src.id === 'hn-top') hnItems = items;
    totalItems += items.length;
    const label = src.id + '(' + src.type + ')';
    if (feed.status !== 200) { bad('源可加载 ' + label, 'HTTP ' + feed.status + ' ' + (feed.json && feed.json.error)); continue; }
    if (!items.length) { bad('源可加载 ' + label, '0 条'); continue; }
    const noTitle = items.filter((i) => !String(i.title || '').trim()).length;
    const commentsStub = items.filter((i) => /^comments?$/i.test(String(i.desc || '').trim())).length;
    const noKey = items.filter((i) => !i.itemKey).length;
    const keys = new Set(items.map((i) => i.itemKey));
    const dup = items.length - keys.size;
    if (noTitle || commentsStub || noKey || dup) {
      bad('源数据质量 ' + label, ['无标题' + noTitle, 'Comments占位' + commentsStub, '缺itemKey' + noKey, '重复key' + dup].join(' '));
    } else {
      ok('源可加载且干净 ' + label, items.length + ' 条');
    }
    if (feed.json && feed.json.warning) notes.push(label + ' warning: ' + feed.json.warning);
  }
  check('所有源合计有内容', totalItems > 0, totalItems + ' 条');
  if (hnItems.length) {
    const story = hnItems.find((item) => item.storyId && item.storyUrl);
    check('HN 条目含原文与讨论链接', !!(story && /^https?:/.test(story.storyUrl) && /^https:\/\/news\.ycombinator\.com\/item\?id=/.test(story.discussionUrl || '')));
    check('HN 条目含分数/讨论元数据', !!(story && Number.isFinite(Number(story.score)) && Number.isFinite(Number(story.commentsCount))));
    if (story) {
      const article = await req('/api/article?url=' + encodeURIComponent(story.storyUrl), { headers: H });
      const articleReady = article.status === 200 && article.json && (String(article.json.text || '').length >= 80 || article.json.message);
      check('HN 原文提取接口返回可展示结果', articleReady, 'HTTP ' + article.status + (article.json && article.json.text ? ', ' + article.json.text.length + ' chars' : ''));
      if (article.status === 200 && article.json && article.json.text) {
        /* A cached hit is correct here: the body was translated once and stored under this itemKey.
           What must never happen is a URL-only translation being served as the article body. */
        const translationProbe = await req('/api/translate', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ text: article.json.text, provider: config.json.translationProvider || 'baidu', sourceLanguage: 'auto', targetLanguage: 'zh-CN', articleKey: String(story.itemKey), articleTitle: story.title, cacheOnly: true }) });
        const probeText = String((translationProbe.json && translationProbe.json.text) || '');
        check('HN 译文对应该文章正文而非链接', translationProbe.status === 200 && (!probeText || !/^https?:\/\//i.test(probeText.trim())), 'cached=' + String(translationProbe.json && translationProbe.json.cached));
      }
    }
  }

  /* readme endpoint */
  const readme = await req('/api/readme?owner=nodejs&repo=node', { headers: H });
  check('/api/readme 返回 200 或 404（未找到）', readme.status === 200 || readme.status === 404, 'HTTP ' + readme.status);
  const badReadme = await req('/api/readme?owner=../evil&repo=x', { headers: H });
  check('/api/readme 拒绝非法 owner', badReadme.status === 400, 'HTTP ' + badReadme.status);
  /* The file parameter accepts subdirectory paths (READMEs link docs/USAGE.md),
     so it is validated segment-wise. Traversal / absolute paths must still 400. */
  for (const evil of ['../../etc/passwd', '/absolute/path', 'a/..']) {
    const r = await req('/api/readme?owner=nodejs&repo=node&file=' + encodeURIComponent(evil), { headers: H });
    check('/api/readme 拒绝遍历路径 ' + evil, r.status === 400, 'HTTP ' + r.status);
  }

  /* reading state roundtrip on a throwaway key */
  const tempKey = 'v2:["__audit__","probe-' + Date.now() + '"]';
  const mark = await req('/api/reading-state/item', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'read', key: tempKey, enabled: true }) });
  const marked = !!(mark.json && mark.json.readingState && mark.json.readingState.read.includes(tempKey));
  check('阅读状态写入', mark.status === 200 && marked);
  const unmark = await req('/api/reading-state/item', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'read', key: tempKey, enabled: false }) });
  const cleaned = !!(unmark.json && unmark.json.readingState && !unmark.json.readingState.read.includes(tempKey));
  check('阅读状态删除且已清理', unmark.status === 200 && cleaned);

  const tooMany = await req('/api/reading-state/items', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'read', keys: Array.from({ length: 5001 }, (_, i) => 'k' + i), enabled: true }) });
  check('超量批量写入被拒绝(400)', tooMany.status === 400, 'HTTP ' + tooMany.status);

  /* current item */
  const cur = await req('/api/current-item', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ item: { id: 'audit-probe', title: 'probe' } }) });
  check('当前文章写入', cur.status === 200);
  await req('/api/current-item', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ item: null }) });

  /* translation endpoints */
  const tstate = await req('/api/translation-state?targetLanguage=zh-CN', { headers: H });
  check('/api/translation-state 200', tstate.status === 200 && Array.isArray(tstate.json && tstate.json.articleKeys));
  const variants = await req('/api/translation-variants', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ articleKey: 'audit-none', source: 'x', targetLanguage: 'zh-CN' }) });
  check('/api/translation-variants 200', variants.status === 200 && Array.isArray(variants.json && variants.json.variants));
  const badProvider = await req('/api/translation-provider', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ translationProvider: 'nope' }) });
  check('/api/translation-provider 拒绝未知引擎', badProvider.status >= 400, 'HTTP ' + badProvider.status);

  /* source validation (no writes on success path) */
  const badRss = await req('/api/sources', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x', type: 'rss', url: 'not-a-url' }) });
  check('非法 RSS 地址被拒绝(400)', badRss.status === 400, 'HTTP ' + badRss.status);
  const loopback = await req('/api/sources', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x', type: 'rss', url: 'http://127.0.0.1:8080/f.xml' }) });
  check('内网 RSS 地址被拒绝(400)', loopback.status === 400, (loopback.json && loopback.json.error) || '');
  const badType = await req('/api/sources', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x', type: 'nope', url: 'https://e.com/f.xml' }) });
  check('非法类型被拒绝(400)', badType.status === 400);

  /* unknown route */
  const unknown = await req('/api/nope', { headers: H });
  check('未知路由返回 404', unknown.status === 404, 'HTTP ' + unknown.status);

  /* proxy test (uses configured proxy; falls back to RSS connectivity) */
  try {
    const proxied = await req('/api/proxy-test', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({}) });
    check('代理测试可用', proxied.status === 200 && proxied.json && (proxied.json.ip || proxied.json.location), JSON.stringify(proxied.json || {}));
  } catch (e) { bad('代理测试可用', e.message); }

  /* UI + static asset served by host */
  const ui = await req('/ui');
  check('/ui 返回页面', ui.status === 200 && /RSS/.test(ui.text));
  check('/ui 注入宿主 token 脚本', /__RSS_READER__/.test(ui.text));
  const appjs = await req('/static/app.js');
  check('/static/app.js 可用且为新版本', appjs.status === 200 && /FEED_CACHE_V=3/.test(appjs.text) && /function itemDesc/.test(appjs.text));
  check('/static/app.js 禁止缓存', String(appjs.headers.get('cache-control') || '').includes('no-store'), String(appjs.headers.get('cache-control')));
}

(async () => {
  const staticOnly = process.argv.includes('--static');
  staticAudit();
  if (!staticOnly) await liveAudit();
  console.log('\n=== ' + (failures.length ? 'FAILED ' + failures.length + ' 项' : 'ALL CHECKS PASSED') + ' ===');
  if (notes.length) console.log('notes:\n - ' + notes.join('\n - '));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error('audit crashed:', e); process.exit(1); });
