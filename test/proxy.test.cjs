'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-proxy.cjs — HTTP / SOCKS5 proxies and SSRF pinning through proxies', (t) => runScript(t, 'test-proxy.cjs'));
