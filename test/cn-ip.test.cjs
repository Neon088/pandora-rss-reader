'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createCnIpChecker } = require('../lib/net/cn-ip.cjs');

const checker = createCnIpChecker(path.join(__dirname, '..', 'cn-ip-ranges.json'));

test('CN range table loaded', () => {
  assert.ok(checker.count > 1000, 'should have thousands of merged ranges, got ' + checker.count);
});

test('known mainland IPs classified as domestic', () => {
  // Well-known mainland allocations.
  for (const ip of ['1.0.1.0', '114.114.114.114', '223.5.5.5', '119.29.29.29', '39.156.66.10']) {
    assert.equal(checker.isCnIp(ip), true, ip + ' should be CN');
  }
});

test('known overseas IPs classified as foreign', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '13.107.42.14', '140.82.112.3', '151.101.1.69']) {
    assert.equal(checker.isCnIp(ip), false, ip + ' should NOT be CN');
  }
});

test('private and non-IPv4 inputs are not domestic', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '::1', '2001:4860:4860::8888', 'not-an-ip', '']) {
    assert.equal(checker.isCnIp(ip), false, ip + ' should not be domestic');
  }
});

test('missing table defaults to foreign (safe: keeps proxy behaviour)', () => {
  const empty = createCnIpChecker(path.join(__dirname, 'no-such-table.json'));
  assert.equal(empty.isCnIp('1.0.1.0'), false);
});
