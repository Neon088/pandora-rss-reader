'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isDomesticHostname, shouldBypassProxyForDomestic } = require('../lib/net/request.cjs');

test('domestic hostname suffixes', () => {
  for (const h of ['gov.cn', 'example.com.cn', 'news.cn', 'site.net.cn', 'uni.edu.cn']) {
    assert.equal(isDomesticHostname(h), true, h + ' should be domestic');
  }
});

test('known domestic service domains', () => {
  for (const h of ['www.ruanyifeng.com', 'sspai.com', 'www.ifanr.com', 'zhihu.com', 'www.bilibili.com', '36kr.com']) {
    assert.equal(isDomesticHostname(h), true, h + ' should be domestic');
  }
});

test('foreign hostnames stay foreign', () => {
  for (const h of ['github.com', 'api.openai.com', 'www.theverge.com', 'feeds.arstechnica.com', 'news.ycombinator.com']) {
    assert.equal(isDomesticHostname(h), false, h + ' should NOT be domestic');
  }
});

test('routing decision: publicTarget + domestic host bypasses proxy', () => {
  const cfg = { directDomestic: true };
  assert.equal(shouldBypassProxyForDomestic(cfg, { publicTarget: true }, [], 'sspai.com'), true);
  assert.equal(shouldBypassProxyForDomestic(cfg, { publicTarget: true }, [{ address: '8.8.8.8' }], 'www.ruanyifeng.com'), true);
  assert.equal(shouldBypassProxyForDomestic(cfg, { publicTarget: true }, [{ address: '1.0.1.0' }], 'example.com'), true); // CN IP
});

test('routing decision: switch off / non-public / foreign -> keep proxy', () => {
  assert.equal(shouldBypassProxyForDomestic({ directDomestic: false }, { publicTarget: true }, [], 'sspai.com'), false);
  assert.equal(shouldBypassProxyForDomestic({ directDomestic: true }, {}, [], 'sspai.com'), false); // trusted built-in endpoint
  assert.equal(shouldBypassProxyForDomestic({ directDomestic: true }, { publicTarget: true }, [{ address: '8.8.8.8' }], 'github.com'), false);
});
