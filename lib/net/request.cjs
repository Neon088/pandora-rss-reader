'use strict';
/* Outbound HTTP(S) client: size/time limits, redirects, retries, proxies and the SSRF pinning. */
const http = require('http');
const https = require('https');
const net = require('net');
const { URL } = require('url');
const { assertPublicHttpTarget, isPublicAddress, pinPublicLookup } = require('./ssrf.cjs');
const path = require('path');
const {
  parseUpstreamProxy, proxyAuthorization,
  Socks5HttpsAgent, Socks5HttpAgent, UpstreamHttpsProxyAgent, UpstreamHttpProxyTunnelAgent
} = require('./proxy.cjs');
const { createCnIpChecker } = require('./cn-ip.cjs');
const { decodeText, decompress } = require('./decode.cjs');

const cnIp = createCnIpChecker(path.join(__dirname, '..', '..', 'cn-ip-ranges.json'));

/* A user-supplied RSS target resolved to a mainland-China IP: fetching it through an overseas proxy
   is both slow and unnecessary. Only applies to publicTarget requests (user feeds), never to trusted
   built-in endpoints or the translation/summary POSTs below. The IP was already resolved and validated
   by assertPublicHttpTarget, so this adds no DNS lookup and never weakens the SSRF guard. */
/* Well-known mainland domains (incl. sites that use an overseas CDN but are domestic services).
   Kept small and explicit — only clear-cut cases; ambiguous ones fall back to the IP check. */
const CN_DOMAIN_SUFFIXES = ['.cn', '.com.cn', '.net.cn', '.org.cn', '.gov.cn', '.edu.cn'];
const CN_DOMAIN_HINTS = ['ruanyifeng', 'sspai', 'ifanr', 'solidot', 'appinn', 'zhihu', 'weibo', 'bilibili', 'csdn', 'jianshu', 'ithome', 'oschina', 'cnblogs', '51cto', 'gitee', 'toutiao', 'qq.com', 'weixin', 'wechat', 'baidu', 'aliyun', 'taobao', 'jd.com', 'douban', '36kr', 'sina', '163.com', '126.com', 'qq.com'];
function isDomesticHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (CN_DOMAIN_SUFFIXES.some((s) => h === s.slice(1) || h.endsWith(s))) return true;
  /* 品牌提示按域名标签开头或完整域名后缀匹配，避免 mountsinai/messina/usinage 被 "sina" 误判。 */
  const labels = h.split('.');
  return CN_DOMAIN_HINTS.some((hint) => h === hint || h.endsWith('.' + hint)
    || labels.some((label) => label.startsWith(hint)));
}
function shouldBypassProxyForDomestic(config, opts, addresses, hostname) {
  if (config.directDomestic === false) return false;
  if (!opts.publicTarget) return false;
  if (isDomesticHostname(hostname)) return true;
  if (addresses && addresses.length && addresses.some(({ address }) => cnIp.isCnIp(address))) return true;
  return false;
}

/* `config` is the live reader configuration object (upstreamProxy / rsshubBase are read per request). */
function createHttpClient(config) {
  async function requestOnce(urlStr, opts = {}, redirects = 0, deadline = 0) {
    let u;
    try { u = new URL(urlStr); } catch (e) { throw new Error('bad url: ' + urlStr); }
    const publicTargetAddresses = opts.publicTarget ? await assertPublicHttpTarget(u) : null;
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('仅支持 HTTP/HTTPS 上游地址');
    if (redirects >= 4) throw new Error('上游重定向次数过多');
    const singleTimeout = opts.timeout || 9000;
    const overallDeadline = deadline || Date.now() + singleTimeout * 5;
    return new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      let proxy;
      try { proxy = parseUpstreamProxy(Object.prototype.hasOwnProperty.call(opts, 'proxy') ? opts.proxy : config.upstreamProxy); } catch (error) { return reject(error); }
      const targetHostname = u.hostname.toLowerCase().replace('[', '').replace(']', '');
      const domesticDirect = shouldBypassProxyForDomestic(config, opts, publicTargetAddresses, targetHostname);
      const useProxy = proxy && !['localhost', '127.0.0.1', '::1'].includes(targetHostname) && !domesticDirect;
      const headers = Object.assign({
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        'Accept-Encoding': 'gzip, deflate, br'
      }, opts.headers || {});
      let settled = false;
      let overallTimer = null;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        if (overallTimer) clearTimeout(overallTimer);
        if (error) reject(error); else resolve(value);
      };
      let req;
      const onResponse = res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 4) {
          res.resume();
          finish(null, requestOnce(new URL(res.headers.location, u).href, opts, redirects + 1, overallDeadline));
          return;
        }
        if (res.statusCode === 304 && opts.allowNotModified) {
          res.resume();
          finish(null, { status: 304, headers: res.headers, text: '' });
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          finish(new Error('HTTP ' + res.statusCode + ' from ' + u.host));
          return;
        }
        /* Binary downloads (PDF imports) need a larger ceiling than the 8 MiB text cap; the size is
           still bounded so a hostile or mistaken URL cannot exhaust memory. */
        const maxBytes = opts.binary ? (Number(opts.maxBytes) || 64 * 1024 * 1024) : 8 * 1024 * 1024;
        const declaredBytes = Number(res.headers['content-length']);
        if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
          res.destroy();
          req.destroy();
          finish(new Error('上游响应超过 8 MiB 限制'));
          return;
        }
        /* Collect raw bytes and decode by the response's real charset (HTTP Content-Type first,
           then HTML <meta charset>). Decoding as UTF-8 unconditionally turned GBK Chinese pages
           (e.g. Xinhua) into replacement-character mojibake. decodeBody also inflates gzip/br. */
        const chunks = [];
        let bytes = 0;
        let overflow = false;
        res.on('data', chunk => {
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += b.length;
          if (bytes > maxBytes) {
            overflow = true;
            res.destroy();
            req.destroy();
            finish(new Error('上游响应超过 8 MiB 限制'));
            return;
          }
          chunks.push(b);
        });
        res.on('end', () => {
          if (overflow) return;
          /* opts.binary: hand back the decompressed BYTES instead of decoded text. The library
             importer needs real PDF bytes (arXiv downloads); decoding a PDF as text would corrupt
             it. Text responses keep the charset-aware decode below. */
          try {
            /* Decompress exactly once with the same ceiling as the raw response. decodeBody also
               inflates, so text responses use decodeText here to avoid a second decompression. */
            const raw = decompress(Buffer.concat(chunks), res.headers['content-encoding'], { maxOutputLength: maxBytes });
            if (opts.binary) return finish(null, { buffer: raw, headers: res.headers, status: res.statusCode });
            const text = decodeText(raw, res.headers);
            finish(null, opts.raw ? { status: res.statusCode, headers: res.headers, text } : text);
          }
          catch (error) { finish(error); }
        });
        res.on('aborted', () => finish(new Error('上游响应提前中断')));
        res.on('error', finish);
      };
      /* SSRF: for user-supplied targets (publicTarget) the host name was resolved locally and every answer
         checked to be public. Whatever the transport, the connection must go to one of those checked
         addresses; letting a proxy resolve the name again would reopen DNS-rebinding into the LAN as
         seen from the proxy. So proxies always receive the validated IP, while SNI, certificate checks
         and the Host header keep the original host name. */
      const pinnedAddress = publicTargetAddresses?.length ? publicTargetAddresses[0].address : '';
      const requestOptions = { headers, timeout: Math.min(singleTimeout, Math.max(1, overallDeadline - Date.now())) };
      if (useProxy && /^socks5:?$/i.test(String(proxy.protocol))) {
        /* Let the proxy resolve the hostname (ATYP DOMAINNAME) rather than pinning a locally resolved
           IP: local DNS can be poisoned for foreign sites, and a poisoned IP makes the tunnel黑洞.
           The local SSRF check above already confirmed the domain resolves to a public address. */
        requestOptions.agent = u.protocol === 'https:' ? new Socks5HttpsAgent(proxy, '', u.hostname) : new Socks5HttpAgent(proxy, '');
        req = mod.get(u, requestOptions, onResponse);
      } else if (useProxy && u.protocol === 'http:' && pinnedAddress) {
        /* HTTP proxy, plain-HTTP public target: CONNECT hostname:port (proxy resolves), then HTTP inside. */
        requestOptions.agent = new UpstreamHttpProxyTunnelAgent(proxy, '');
        req = http.get(u, requestOptions, onResponse);
      } else if (useProxy && u.protocol === 'http:') {
        /* Built-in trusted endpoints only (no publicTarget): classic absolute-form proxy request. */
        const proxyHeaders = Object.assign({}, headers, { Host: u.host });
        const authorization = proxyAuthorization(proxy);
        if (authorization) proxyHeaders['Proxy-Authorization'] = authorization;
        const proxyRequestOptions = { path: u.href, headers: proxyHeaders, timeout: Math.min(singleTimeout, Math.max(1, overallDeadline - Date.now())) };
        req = http.get(proxy, proxyRequestOptions, onResponse);
      } else {
        if (useProxy && u.protocol === 'https:') {
          /* HTTP proxy, HTTPS target: let the proxy resolve the hostname via CONNECT, instead of
             pinning the locally-resolved IP. On networks where local DNS is polluted (e.g. cn.nytimes.com
             / www.bbc.com resolving to a poisoned public IP), CONNECTing to that IP makes TLS hang —
             the proxy resolves the real address in its own network. The local SSRF check above still
             ran and confirmed the domain resolves to a public address, so this does not open up LAN
             access; the proxy is a user-configured trusted component. */
          requestOptions.agent = new UpstreamHttpsProxyAgent(proxy, '', u.hostname);
        } else if (publicTargetAddresses?.length) {
          /* Pin the address that was just validated so a second DNS answer can't redirect the request
             into the LAN (DNS rebinding). */
          requestOptions.lookup = pinPublicLookup(publicTargetAddresses);
        }
        req = mod.get(u, requestOptions, onResponse);
      }
      req.on('timeout', () => { const error = new Error('timeout: ' + urlStr); req.destroy(); finish(error); });
      req.on('error', error => finish(error));
      /* Overall wall-clock deadline across redirects and a slow-drip body: the message deliberately
         avoids the keywords of the retry regex so a stalled upstream is not retried. */
      overallTimer = setTimeout(() => {
        const error = new Error('上游请求超过总时限：' + urlStr);
        req.destroy();
        finish(error);
      }, Math.max(1, overallDeadline - Date.now()));
    });
  }
  async function request(urlStr, opts = {}) {
    let last;
    const deadline = Date.now() + (opts.timeout || 9000) * 5;
    for (let i = 0; i < 2; i++) {
      try { return await requestOnce(urlStr, opts, 0, deadline); }
      catch (e) {
        last = e;
        if (!/ECONNRESET|ETIMEDOUT|timeout|ECONNREFUSED|EAI_AGAIN|socket hang up|EPIPE/i.test(e.message)) throw e;
        await new Promise(r => setTimeout(r, 400 * (i + 1)));
      }
    }
    throw last;
  }
  /* Built-in public endpoints are trusted; RSSHub base comes from settings, so its reachability is what
     decides whether it may be local. That keeps a local RSSHub working while blocking a public name
     that quietly resolves into the LAN (the classic SSRF pivot). */
  function rsshubTargetAllowed() {
    try {
      const base = new URL(String(config.rsshubBase || ''));
      const hostname = base.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || (net.isIP(hostname) !== 0 && !isPublicAddress(hostname));
    } catch { return false; }
  }
  /* Network/transport failures that a direct retry might fix (proxy TLS refused, timeout, reset).
     HTTP status errors and SSRF rejections are NOT here — retrying those directly makes no sense. */
  const DIRECT_FALLBACK_ERROR = /disconnected before secure TLS|TLS|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|socket hang up|EPIPE|EAI_AGAIN|proxy CONNECT|FetchError|network socket/i;
  async function requestPublic(urlStr, opts = {}) {
    const effectiveProxy = Object.prototype.hasOwnProperty.call(opts, 'proxy') ? opts.proxy : config.upstreamProxy;
    try { return await request(urlStr, { ...opts, publicTarget: true }); }
    catch (error) {
      /* Only the RSSHub base itself may be local; a plain RSS source never borrows that exemption. */
      const isBaseRequest = (() => {
        try { return new URL(urlStr).origin === new URL(String(config.rsshubBase || '')).origin; } catch { return false; }
      })();
      if (isBaseRequest && rsshubTargetAllowed() && /非公网 IP|本机或本地域名|标准端口/.test(String(error?.message))) {
        return request(urlStr, opts);
      }
      /* Proxy failed on a connection-level error: retry once with a direct connection. Some sites
         (e.g. www.bbc.com here) are reachable directly but their TLS is rejected by the proxy node.
         Only when a proxy was actually in play and the switch is on; a direct request is not retried. */
      if (effectiveProxy && config.fallbackDirect !== false && DIRECT_FALLBACK_ERROR.test(String(error?.message ?? error))) {
        try { return await request(urlStr, { ...opts, proxy: '', publicTarget: true }); }
        catch { /* direct also failed — surface the original proxy error */ }
      }
      throw error;
    }
  }
  return { requestOnce, request, requestPublic, rsshubTargetAllowed };
}

/* POST a JSON payload and parse the JSON reply.
   `label` names the caller in error messages ('翻译接口', 'AI 总结接口', ...).
   `proxy` is the upstream proxy URL from the settings: the AI endpoints
   (OpenAI, Anthropic) are unreachable from mainland China without one, and
   the feed scrapers already use the same proxy. */
function postJson(urlString, headers, payload, label = '翻译接口', proxy = '') {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlString); } catch { reject(new Error(label + '地址无效')); return; }
    const transport = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
    if (!transport) { reject(new Error(label + '仅支持 HTTP/HTTPS')); return; }
    let upstream = null;
    try { upstream = parseUpstreamProxy(proxy); } catch (error) { reject(error); return; }
    const targetHostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    /* A local endpoint (Ollama on 127.0.0.1) must never be tunnelled through the
       upstream proxy — the proxy cannot reach the machine's own loopback. */
    const useProxy = upstream && !['localhost', '127.0.0.1', '::1'].includes(targetHostname);
    const data = Buffer.from(JSON.stringify(payload));
    const requestHeaders = { ...headers, 'Content-Type': 'application/json;charset=utf-8', 'Content-Length': data.length };
    const requestOptions = { method: 'POST', headers: requestHeaders, timeout: 60000 };
    let req;
    if (useProxy && u.protocol === 'https:') {
      /* HTTPS through an HTTP proxy: CONNECT tunnel, then TLS over it. */
      requestOptions.agent = new UpstreamHttpsProxyAgent(upstream, '', u.hostname);
      req = transport.request(u, requestOptions, onResponse);
    } else if (useProxy) {
      /* Plain HTTP through an HTTP proxy: absolute-form request line. */
      const proxyHeaders = { ...requestHeaders, Host: u.host };
      const authorization = proxyAuthorization(upstream);
      if (authorization) proxyHeaders['Proxy-Authorization'] = authorization;
      req = http.request(upstream, { method: 'POST', path: u.href, headers: proxyHeaders, timeout: 60000 }, onResponse);
    } else {
      req = transport.request(u, requestOptions, onResponse);
    }
    function onResponse(res) {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; if (text.length > 2e6) req.destroy(new Error(label + '响应过大')); });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(text || '{}'); } catch { reject(new Error(label + '返回了无效 JSON')); return; }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const detail = parsed?.error?.message || parsed?.message || parsed?.error?.error?.message || ('HTTP ' + res.statusCode);
          reject(new Error(label + '请求失败：' + String(detail).slice(0, 300))); return;
        }
        resolve(parsed);
      });
    }
    req.on('timeout', () => req.destroy(new Error(label + '请求超时')));
    req.on('error', reject);
    req.end(data);
  });
}

module.exports = { createHttpClient, postJson, isDomesticHostname, shouldBypassProxyForDomestic };
