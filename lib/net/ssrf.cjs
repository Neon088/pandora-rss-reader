'use strict';
/* SSRF guard: only public unicast addresses may be fetched for user-supplied targets. */
const dns = require('dns').promises;
const net = require('net');

function isPublicAddress(address) {
  const ip = String(address || '').toLowerCase().split('%')[0];
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 192 && b === 88 && c === 99) ||
      (a === 198 && b === 18) || (a === 198 && b === 19) ||
      (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.replace(/^\[|\]$/g, '');
    if (normalized === '::' || normalized === '::1') return false;
    if (/^::ffff:/i.test(normalized)) return isPublicAddress(normalized.slice(7));
    const [first, second] = normalized.split(':');
    const firstHextet = parseInt(first || '0', 16);
    const secondHextet = parseInt(second || '0', 16);
    if (firstHextet < 0x2000 || firstHextet > 0x3fff) return false;
    if ((firstHextet === 0x2001 && (secondHextet <= 0x1ff || secondHextet === 0x20 || secondHextet === 0xdb8)) || firstHextet === 0x2002) return false;
    return true;
  }
  return false;
}
async function assertPublicHttpTarget(url) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 HTTP/HTTPS 上游地址');
  if (url.username || url.password) throw new Error('上游地址不能包含用户名或密码');
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || isPrivateLiteral(hostname)) {
    throw new Error('RSS 上游地址不能指向本机、内网或非公网 IP');
  }
  if (url.protocol === 'https:' && url.port && url.port !== '443') throw new Error('RSS 上游 HTTPS 仅允许标准端口 443');
  if (url.protocol === 'http:' && url.port && url.port !== '80') throw new Error('RSS 上游 HTTP 仅允许标准端口 80');
  return resolvePublicAddresses(hostname);
}
function isPrivateLiteral(hostname) {
  const family = net.isIP(hostname);
  return family !== 0 && !isPublicAddress(hostname);
}
/* Node exposes three lookup callback shapes (`(err, address, family)` and the `all` variant
   `(err, [{address, family}])`), and a custom lookup that ignores one of them makes Node throw
   "Invalid IP address: undefined". Accept all of them and answer in the requested shape. */
function addressesForLookup(addresses, options) {
  const list = addresses.map(({ address, family }) => ({ address, family: Number(family) || (net.isIPv6(address) ? 6 : 4) }));
  if (options && options.all) return list;
  return list[0];
}
function pinPublicLookup(addresses) {
  return (hostname, options, callback) => {
    if (isPrivateLookupTarget(hostname)) return callback(new Error('RSS 上游地址不能指向本机或本地域名'));
    const list = addressesForLookup(addresses, options);
    if (options && options.all) callback(null, list);
    else callback(null, list.address, list.family);
  };
}
function isPrivateLookupTarget(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return !host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local');
}
async function resolvePublicAddresses(hostname) {
  const literalFamily = net.isIP(hostname);
  const addresses = literalFamily ? [{ address: hostname, family: literalFamily }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('RSS 上游地址解析到非公网 IP，已拒绝请求');
  }
  return addresses;
}

module.exports = { isPublicAddress, assertPublicHttpTarget, isPrivateLiteral, addressesForLookup, pinPublicLookup, isPrivateLookupTarget, resolvePublicAddresses };
