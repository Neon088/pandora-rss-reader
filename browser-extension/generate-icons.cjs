'use strict';
/* 生成扩展图标（不依赖图像库）：圆角渐变底 + 白色订阅信号。node generate-icons.cjs */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const table = Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
const crc = (buf) => (buf.reduce((c, b) => (c >>> 8) ^ table[(c ^ b) & 0xff], 0xffffffff) ^ 0xffffffff) >>> 0;

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const TOP = [224, 142, 110];
const BOTTOM = [176, 86, 62];

/* 坐标都按 0..1 的画布给出 */
function sample(x, y) {
  const radius = 0.23;
  const dx = Math.max(radius - x, 0, x - (1 - radius));
  const dy = Math.max(radius - y, 0, y - (1 - radius));
  if (Math.hypot(dx, dy) > radius) return null;
  const ox = 0.27, oy = 0.73;
  const u = x - ox, v = oy - y;
  const d = Math.hypot(u, v);
  const dot = d <= 0.095;
  const inQuarter = u >= -0.005 && v >= -0.005;
  const arc = inQuarter && ((d >= 0.215 && d <= 0.325) || (d >= 0.43 && d <= 0.54));
  if (dot || arc) return [255, 255, 255];
  return TOP.map((c, i) => c + (BOTTOM[i] - c) * ((x + y) / 2));
}

function makePng(size) {
  const n = 6;
  const raw = Buffer.alloc((1 + size * 4) * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const color = sample((px + (i + 0.5) / n) / size, (py + (j + 0.5) / n) / size);
          if (color) { hits++; color.forEach((c, k) => { sum[k] += c; }); }
        }
      }
      const at = py * (1 + size * 4) + 1 + px * 4;
      if (hits) sum.forEach((c, k) => { raw[at + k] = Math.round(c / hits); });
      raw[at + 3] = Math.round((hits / (n * n)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { makePng };

if (require.main === module) {
  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(__dirname, `icon${size}.png`), makePng(size));
    console.log('wrote icon' + size + '.png');
  }
}
