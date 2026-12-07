'use strict';
const { test } = require('node:test');
const { runScript } = require('./helpers/run-script.cjs');

test('test-data.cjs — runtime data files stay out of Git; defaults fallback; export surface', (t) => runScript(t, 'test-data.cjs'));
