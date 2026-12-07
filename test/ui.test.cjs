'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-ui.cjs — front-end contract (ids, CSS build sync, helpers)', (t) => runScript(t, 'test-ui.cjs'));
