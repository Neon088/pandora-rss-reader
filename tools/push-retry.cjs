'use strict';
/* Retry `git push` until the network cooperates. GitHub is unreachable from some
   networks for minutes at a time, so a push that worked an hour ago can fail now.
   Usage: node tools/push-retry.cjs [attempts] [intervalSeconds] */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const attempts = Number(process.argv[2] || 40);
const interval = Number(process.argv[3] || 45);

function push () {
  try {
    const out = execFileSync('git.exe', ['push', 'origin', 'main'], { cwd: ROOT, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, text: out };
  } catch (e) {
    return { ok: false, text: String((e.stdout || '') + (e.stderr || '') + (e.message || '')) };
  }
}

for (let i = 1; i <= attempts; i++) {
  const stamp = new Date().toISOString().slice(11, 19);
  process.stdout.write(`--- attempt ${i}/${attempts} (${stamp}) ---\n`);
  const r = push();
  if (r.ok && /main -> main|Everything up-to-date/.test(r.text)) {
    process.stdout.write('PUSH OK\n' + r.text.trim() + '\n');
    process.exit(0);
  }
  const reason = (r.text.split('\n').filter((l) => /error|fatal|timeout|denied|unable|Could not/i.test(l))[0] || '').trim();
  process.stdout.write('  failed: ' + reason + '\n');
  if (i < attempts) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, interval * 1000);
}
process.stdout.write('GAVE UP after ' + attempts + ' attempts\n');
process.exit(1);
