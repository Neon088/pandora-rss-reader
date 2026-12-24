'use strict';
/* 跑 test/ 下的全部单元测试（不依赖 shell 通配符，Windows 也能用）。
   http / plugin / ui 三个较慢的套件默认跳过，CI 里单独跑；--all 时一起跑。 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'test');
const slow = new Set(['http.test.cjs', 'plugin.test.cjs', 'ui.test.cjs']);
const files = fs.readdirSync(dir)
  .filter((name) => name.endsWith('.test.cjs') && (process.argv.includes('--all') || !slow.has(name)))
  .map((name) => path.join(dir, name));
process.exit(spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' }).status ?? 1);
