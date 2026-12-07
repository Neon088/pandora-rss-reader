import assert from 'node:assert';
/*
 * Unit check for the DSH plugin host glue that cannot be exercised without a live Host:
 * index.js isLoopback() must accept IPv4 and IPv6 loopback Host headers (including "[::1]:port")
 * and reject non-loopback hosts / non-loopback socket addresses.
 *
 * Run: node test-plugin.mjs
 */
const { isLoopback } = await import('./index.js');

function fakeReq(host, address = '127.0.0.1') {
  return { socket: { remoteAddress: address }, connection: {}, headers: { host } };
}

assert.strictEqual(isLoopback(fakeReq('[::1]:55956')), true, 'IPv6 loopback with port must pass');
assert.strictEqual(isLoopback(fakeReq('[::1]')), true, 'bare IPv6 loopback must pass');
assert.strictEqual(isLoopback(fakeReq('127.0.0.1:55956')), true, 'IPv4 loopback must pass');
assert.strictEqual(isLoopback(fakeReq('localhost:55956')), true, 'localhost must pass');
assert.strictEqual(isLoopback(fakeReq('evil.example:80')), false, 'non-loopback host must fail');
assert.strictEqual(isLoopback(fakeReq('127.0.0.1:1', '10.0.0.9')), false, 'non-loopback socket must fail');

console.log('index.js isLoopback checks passed');
