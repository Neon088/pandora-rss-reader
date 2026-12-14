'use strict';
/* Timing probe for the catalog load + search path (no network). */
const path = require('path');
const fs = require('fs');
const { createCatalog } = require('../lib/catalog.cjs');
const file = path.join(__dirname, '..', 'feed-catalog.json');

const t0 = process.hrtime.bigint();
const data = fs.readFileSync(file);
const t1 = process.hrtime.bigint();
const JSONparsed = JSON.parse(data.toString('utf8'));
const t2 = process.hrtime.bigint();
const c = createCatalog(file);
const t3 = process.hrtime.bigint();

const ms = (a, b) => Number(b - a) / 1e6;
console.log('file size:', (data.length / 1024 / 1024).toFixed(2), 'MB');
console.log('readFileSync:', ms(t0, t1).toFixed(1), 'ms');
console.log('JSON.parse:', ms(t1, t2).toFixed(1), 'ms');
console.log('createCatalog (parse + build index):', ms(t2, t3).toFixed(1), 'ms');
console.log('total cold load:', ms(t0, t3).toFixed(1), 'ms');

for (const q of ['阮一峰', '前端', 'github', 'a']) {
  const s = process.hrtime.bigint();
  const r = c.search(q, { limit: 20 });
  console.log(`search ${JSON.stringify(q)}: ${ms(s, process.hrtime.bigint()).toFixed(1)} ms (total hits ${r.total})`);
}
