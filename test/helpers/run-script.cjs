'use strict';
/*
 * node:test wrapper for the original standalone check scripts (test-*.cjs / test-plugin.mjs).
 *
 * Each script runs in its own Node process: the scripts set DSH_RSS_READER_DATA_DIR, stub DNS and
 * re-require server.cjs, so sharing one process between them would leak state. Every line the script
 * prints becomes a test diagnostic, and a non-zero exit fails the test with the script's output.
 */
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

function runScript(t, file, { timeout = 120000 } = {}) {
  const env = { ...process.env };
  delete env.RSS_TEST_BASE;
  delete env.DSH_RSS_READER_DATA_DIR;
  delete env.PANDORA_RSS_DATA_DIR;
  const result = spawnSync(process.execPath, [path.join(ROOT, file)], { cwd: ROOT, env, encoding: 'utf8', timeout });
  const output = (result.stdout || '') + (result.stderr || '');
  for (const line of String(result.stdout || '').split(/\r?\n/)) if (line.trim()) t.diagnostic(line);
  if (result.error) throw result.error;
  assert.strictEqual(result.status, 0, file + ' exited with ' + result.status + (result.signal ? ' (' + result.signal + ')' : '') + '\n' + output.slice(-4000));
}

module.exports = { runScript, ROOT };
