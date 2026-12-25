'use strict';
/* Service Worker 安装容错测试：核心资源缓存失败时 install 中止，可选资源（Three.js、pdf.js）
   缓存失败只记录警告、不阻断 install。用桩模拟 CacheStorage，不依赖浏览器。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');

function runInstall({ failCore = null, failOptional = [] }) {
  const cached = new Set();
  const cacheStub = {
    addAll(urls) { return Promise.all(urls.map((u) => this.add(u))); },
    add(url) {
      if (failCore && url.indexOf(failCore) >= 0) return Promise.reject(new Error('核心失败'));
      if (failOptional.some((u) => url.indexOf(u) >= 0)) return Promise.reject(new Error('可选失败'));
      cached.add(url);
      return Promise.resolve();
    }
  };
  const warns = [];
  const handlers = {};
  const selfStub = {
    addEventListener(type, fn) { handlers[type] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() }
  };
  const ctx = {
    caches: { open: () => Promise.resolve(cacheStub) },
    self: selfStub,
    console: { warn: (...a) => warns.push(a.join(' ')), log() {} },
    URL, Promise, Set, Map
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(sw, ctx);
  let settled = false, rejected = false;
  const event = { waitUntil: (p) => p.then(() => { settled = true; }).catch(() => { rejected = true; }) };
  handlers.install(event);
  return new Promise((resolve) => setTimeout(() => resolve({ settled, rejected, cached, warns }), 60));
}

test('可选资源缓存失败不阻断 install，核心资源仍被缓存', async () => {
  const result = await runInstall({ failOptional: ['/static/vendor/three.module.min.js'] });
  assert.equal(result.rejected, false, '可选资源失败时 install 不应整体失败');
  assert.equal(result.settled, true, 'install 应正常完成');
  assert.equal(result.cached.has('/static/vendor/three.module.min.js'), false, '失败的可选资源不应被缓存');
  assert.equal(result.cached.has('/index.html'), true, '核心资源应被缓存');
  assert.equal(result.cached.has('/static/vendor/three-loader.mjs'), true, '其他可选资源应被缓存');
  assert.ok(result.warns.some((w) => w.indexOf('three.module.min.js') >= 0), '应记录失败警告');
});

test('核心资源缓存失败时 install 中止', async () => {
  const result = await runInstall({ failCore: '/index.html' });
  assert.equal(result.rejected, true, '核心资源失败时 install 应中止');
  assert.equal(result.settled, false);
});

test('全部资源成功时 install 完成且无警告', async () => {
  const result = await runInstall({});
  assert.equal(result.rejected, false);
  assert.equal(result.settled, true);
  assert.equal(result.warns.length, 0, '无失败时不应有警告');
  assert.ok(result.cached.has('/static/vendor/three.module.min.js'), 'Three.js 应被预缓存');
  assert.ok(result.cached.has('/static/vendor/three-loader.mjs'), 'Three.js loader 应被预缓存');
});
