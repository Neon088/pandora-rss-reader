'use strict';
/* 文献库前端按职责拆在 src/19-*.js 里；测试按打包顺序拼回一整段再取函数。 */
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'src');

module.exports = fs.readdirSync(dir)
  .filter((name) => /^19-\d-.*\.js$/.test(name))
  .sort()
  .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))
  .join('');
