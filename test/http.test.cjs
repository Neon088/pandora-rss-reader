'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-http.cjs — standalone server HTTP integration', (t) => runScript(t, 'test-http.cjs'));
