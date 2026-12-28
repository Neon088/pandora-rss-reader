'use strict';
/* 用扩展图标的同一套图形按各尺寸重新绘制，打包成 icon.ico。node desktop/make-icon.cjs */
const fs = require('fs');
const path = require('path');
const { makePng } = require('../browser-extension/generate-icons.cjs');

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((size) => makePng(size));
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, i) => {
  const at = 6 + i * 16;
  header[at] = size % 256;
  header[at + 1] = size % 256;
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([header, ...images]));
console.log('wrote desktop/icon.ico');
