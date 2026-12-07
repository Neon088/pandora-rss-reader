'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-fixes.cjs — state keys, SSRF guard, RSSHub exemption, HN parsing, article extraction', (t) => runScript(t, 'test-fixes.cjs'));
