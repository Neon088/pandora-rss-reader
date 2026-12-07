'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-plugin.mjs — DSH plugin glue: isLoopback, token gate, shared routes', (t) => runScript(t, 'test-plugin.mjs'));
