'use strict';
/* Upstream proxy support: HTTP (absolute-form / CONNECT) and SOCKS5 (RFC 1928 + 1929). */
const http = require('http');
const https = require('https');
const tls = require('tls');
const net = require('net');
const { URL } = require('url');

function once(callback) {
  let called = false;
  return (...args) => { if (called) return; called = true; callback(...args); };
}
/* ---------------- http helpers ---------------- */
/* SOCKS5 support: many local proxies (Clash/v2ray defaults) speak SOCKS, not HTTP CONNECT.
   socks5Connect() performs the RFC 1928 handshake (with RFC 1929 username/password when the proxy
   URL carries credentials) and hands back a raw TCP socket to the target. The HTTPS agent wraps that
   socket in TLS itself (SNI = target host name); the HTTP agent uses it as-is. */
function socks5Connect(proxy, targetHost, targetPort, callback) {
  const done = once(callback);
  const host = String(targetHost || '').replace(/^\[|\]$/g, '');
  const port = Number(targetPort);
  const username = proxy.username ? decodeURIComponent(proxy.username) : '';
  const password = proxy.password ? decodeURIComponent(proxy.password) : '';
  const socket = net.connect(Number(proxy.port) || 1080, proxy.hostname.replace(/^\[|\]$/g, ''), () => {
    socket.write(username ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
  });
  let stage = 'method';
  let buffer = Buffer.alloc(0);
  const fail = (message) => { socket.destroy(); done(new Error(message)); };
  const sendConnect = () => {
    stage = 'connect';
    const portBuffer = Buffer.alloc(2);
    portBuffer.writeUInt16BE(port);
    let address;
    if (net.isIPv4(host)) address = Buffer.concat([Buffer.from([0x01]), Buffer.from(host.split('.').map(Number))]);
    else if (net.isIPv6(host)) address = Buffer.concat([Buffer.from([0x04]), ipv6ToBuffer(host)]);
    else {
      const name = Buffer.from(host, 'utf8');
      if (!name.length || name.length > 255) return fail('SOCKS5 目标主机名无效');
      address = Buffer.concat([Buffer.from([0x03, name.length]), name]);
    }
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), address, portBuffer]));
  };
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (stage === 'method') {
      if (buffer.length < 2) return;
      const method = buffer[1];
      buffer = buffer.subarray(2);
      if (method === 0x00) return sendConnect();
      if (method === 0x02 && username) {
        stage = 'auth';
        const user = Buffer.from(username, 'utf8');
        const pass = Buffer.from(password, 'utf8');
        if (user.length > 255 || pass.length > 255) return fail('SOCKS5 用户名或密码过长');
        socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]));
        return;
      }
      return fail(method === 0x02 ? 'SOCKS5 代理要求用户名和密码' : 'SOCKS5 代理不接受可用的认证方式');
    }
    if (stage === 'auth') {
      if (buffer.length < 2) return;
      const status = buffer[1];
      buffer = buffer.subarray(2);
      if (status !== 0x00) return fail('SOCKS5 代理认证失败');
      return sendConnect();
    }
    if (stage === 'connect') {
      if (buffer.length < 5) return;
      if (buffer[0] !== 0x05 || buffer[1] !== 0x00) return fail('SOCKS5 代理连接失败：状态 ' + buffer[1]);
      const atyp = buffer[3];
      const length = 4 + (atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? 1 + buffer[4] : 0) + 2;
      if (length <= 6) return fail('SOCKS5 代理返回了无法识别的地址类型');
      if (buffer.length < length) return;
      const rest = buffer.subarray(length);
      stage = 'done';
      socket.removeListener('data', onData);
      socket.setTimeout(0);
      if (rest.length) socket.unshift(rest);
      done(null, socket);
    }
  };
  socket.on('data', onData);
  socket.on('error', (error) => done(error));
  socket.setTimeout(12000, () => socket.destroy(new Error('SOCKS5 代理连接超时')));
}
function ipv6ToBuffer(address) {
  const [head, tail = ''] = address.split('::');
  const parse = (part) => part ? part.split(':') : [];
  let headParts = parse(head);
  let tailParts = parse(tail);
  const expand = (parts) => parts.flatMap((part) => net.isIPv4(part)
    ? [((+part.split('.')[0] << 8) | +part.split('.')[1]).toString(16), ((+part.split('.')[2] << 8) | +part.split('.')[3]).toString(16)]
    : [part]);
  headParts = expand(headParts);
  tailParts = expand(tailParts);
  const fill = address.includes('::') ? Array(8 - headParts.length - tailParts.length).fill('0') : [];
  const groups = headParts.concat(fill, tailParts);
  const out = Buffer.alloc(16);
  groups.forEach((group, i) => out.writeUInt16BE(parseInt(group || '0', 16), i * 2));
  return out;
}
class Socks5HttpsAgent extends https.Agent {
  constructor(proxy, targetAddress, servername) { super({ keepAlive: false }); this.proxy = proxy; this.targetAddress = targetAddress || ''; this.servername = servername || ''; }
  createConnection(options, callback) {
    const done = once(callback);
    const host = this.targetAddress || String(options.hostname || options.host || '');
    const servername = String(this.servername || options.servername || options.hostname || options.host || '').replace(/^\[|\]$/g, '');
    socks5Connect(this.proxy, host, Number(options.port || 443), (error, socket) => {
      if (error) return done(error);
      startTlsOverTunnel(socket, servername, done);
    });
    return undefined;
  }
}
class Socks5HttpAgent extends http.Agent {
  constructor(proxy, targetAddress) { super({ keepAlive: false }); this.proxy = proxy; this.targetAddress = targetAddress || ''; }
  createConnection(options, callback) {
    socks5Connect(this.proxy, this.targetAddress || String(options.hostname || options.host || ''), Number(options.port || 80), callback);
    return undefined;
  }
}
function parseUpstreamProxy(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  let proxy;
  try { proxy = new URL(raw); } catch { throw new Error('代理地址格式无效'); }
  /* Accept socks5:// as well: local Clash/v2ray instances usually listen as SOCKS5, and treating
     that port as an HTTP CONNECT proxy makes every HTTPS request fail with a TLS reset. */
  if (/^socks5:?$/i.test(proxy.protocol)) { proxy.protocol = 'socks5:'; }
  else if (proxy.protocol !== 'http:') {
    throw new Error('代理仅支持 http://主机:端口 或 socks5://主机:端口 格式');
  }
  /* socks5: is not a WHATWG "special" scheme, so its empty path parses as '' instead of '/'. */
  if (!proxy.hostname || !['', '/'].includes(proxy.pathname) || proxy.search || proxy.hash) {
    throw new Error('代理地址格式无效');
  }
  if (proxy.username && !proxy.password) throw new Error('代理认证需同时提供用户名和密码');
  return proxy;
}
/* Credential-free display form of the saved proxy URL (scheme://host:port). */
function upstreamProxyHint(value) {
  const proxy = new URL(value);
  const host = proxy.hostname.replace('[', '').replace(']', '');
  const defaultPort = /^socks5:?$/i.test(proxy.protocol) ? '1080' : '80';
  return proxy.protocol + '//' + (host.includes(':') ? '[' + host + ']' : host) + ':' + (proxy.port || defaultPort);
}
function proxyAuthorization(proxy) {
  if (!proxy || (!proxy.username && !proxy.password)) return '';
  return 'Basic ' + Buffer.from(decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password)).toString('base64');
}
/* Open an HTTP CONNECT tunnel through `proxy` to targetHost:targetPort and hand back the raw socket. */
function httpConnectTunnel(proxy, targetHost, targetPort, callback) {
  const done = once(callback);
  const headers = {};
  const authorization = proxyAuthorization(proxy);
  if (authorization) headers['Proxy-Authorization'] = authorization;
  const host = String(targetHost).replace(/^\[|\]$/g, '');
  const connectHost = host.includes(':') ? '[' + host + ']' : host;
  const tunnel = http.request({ method: 'CONNECT', host: proxy.hostname.replace(/^\[|\]$/g, ''), port: proxy.port ? Number(proxy.port) : 80, path: connectHost + ':' + targetPort, headers, timeout: 9000 });
  tunnel.once('connect', (res, socket, head) => {
    if (res.statusCode !== 200) {
      socket.destroy();
      done(new Error('代理 CONNECT 失败：HTTP ' + res.statusCode));
      return;
    }
    if (head && head.length) socket.unshift(head);
    done(null, socket);
  });
  tunnel.once('timeout', () => tunnel.destroy(new Error('代理连接超时')));
  tunnel.once('error', done);
  tunnel.end();
}
/* Start TLS on an already-tunnelled socket. Certificate verification and SNI use the original host
   name, even when the tunnel itself was opened to a validated IP address. */
function startTlsOverTunnel(socket, servername, done) {
  const name = String(servername || '').replace(/^\[|\]$/g, '');
  const options = { socket, host: name };
  if (name && !net.isIP(name)) options.servername = name;
  const secureSocket = tls.connect(options);
  secureSocket.once('secureConnect', () => done(null, secureSocket));
  secureSocket.once('error', done);
}
class UpstreamHttpsProxyAgent extends https.Agent {
  constructor(proxy, targetAddress, servername) { super({ keepAlive: false }); this.proxy = proxy; this.targetAddress = targetAddress || ''; this.servername = servername || ''; }
  createConnection(options, callback) {
    const done = once(callback);
    const targetHost = this.targetAddress || options.hostname || options.host;
    httpConnectTunnel(this.proxy, targetHost, Number(options.port || 443), (error, socket) => {
      if (error) return done(error);
      startTlsOverTunnel(socket, this.servername || options.servername || options.hostname || targetHost, done);
    });
    return undefined;
  }
}
/* Plain-HTTP target through an HTTP proxy, pinned to a validated IP. An absolute-form request
   (GET http://ip/...) would make the proxy replace the Host header with the IP (RFC 9112 3.2.2), which
   breaks virtual hosting; tunnelling with CONNECT ip:80 keeps the original Host header intact. */
class UpstreamHttpProxyTunnelAgent extends http.Agent {
  constructor(proxy, targetAddress) { super({ keepAlive: false }); this.proxy = proxy; this.targetAddress = targetAddress || ''; }
  createConnection(options, callback) {
    httpConnectTunnel(this.proxy, this.targetAddress || options.hostname || options.host, Number(options.port || 80), callback);
    return undefined;
  }
}

module.exports = {
  once, socks5Connect, ipv6ToBuffer, parseUpstreamProxy, upstreamProxyHint, proxyAuthorization,
  httpConnectTunnel, startTlsOverTunnel,
  Socks5HttpsAgent, Socks5HttpAgent, UpstreamHttpsProxyAgent, UpstreamHttpProxyTunnelAgent
};
