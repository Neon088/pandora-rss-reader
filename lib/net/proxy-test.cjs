'use strict';
/* Settings "测试代理": egress IP lookup through the proxy, with an RSS reachability fallback. */
const { upstreamProxyHint } = require('./proxy.cjs');
const { parseFeed } = require('../feed-parse.cjs');

function createProxyTester({ config, requestOnce }) {
  async function testUpstreamProxy(proxyOverride) {
    /* Empty input means use the configured proxy. The settings field is prefilled with its masked URL,
       so accept that exact visible value as a reference to the saved credential-bearing URL. */
    const entered = String(proxyOverride ?? '').trim();
    const savedHint = config.upstreamProxy ? (() => { try { return upstreamProxyHint(config.upstreamProxy); } catch { return ''; } })() : '';
    const proxy = !entered || (savedHint && entered === savedHint) ? config.upstreamProxy : entered;
    if (!proxy) throw Object.assign(new Error('尚未配置代理'), { status: 400 });
    try {
      const raw = await requestOnce('https://api.ipify.org?format=json', { timeout: 15000, proxy, headers: { Accept: 'application/json' } });
      let result;
      try { result = JSON.parse(raw); } catch { throw new Error('出口 IP 查询服务返回了无法识别的数据'); }
      if (!result.ip) throw new Error('出口 IP 查询结果缺少 IP');
      return { ip: String(result.ip), countryCode: '', regionCode: '', city: '', location: '出口 IP' };
    } catch (ipError) {
      /* Some networks deny public IP-echo services (e.g. with 403). Verify the proxy against a feed
         the reader actually consumes; this avoids reporting a working proxy as broken. */
      try {
        const rss = await requestOnce('https://news.ycombinator.com/rss', { timeout: 15000, proxy, headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
        const items = await parseFeed(rss);
        if (!items.length) throw new Error('RSS 验证地址没有返回条目');
        return { ip: '', countryCode: '', regionCode: '', city: '', location: '代理可访问 RSS 源（出口 IP 查询受限）' };
      } catch (feedError) {
        throw new Error('代理测试失败：IP 查询与 RSS 连通性检查均未通过；IP 查询：' + ipError.message + '；RSS：' + feedError.message);
      }
    }
  }
  return testUpstreamProxy;
}

module.exports = { createProxyTester };
