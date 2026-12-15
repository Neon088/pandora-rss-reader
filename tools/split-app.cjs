// split-app.cjs — 把 public/app.js 按分节注释切到 src/，再拼回并校验字节一致
// 用法: node tools/split-app.cjs [--write]
//   不带 --write: 只模拟切分并报告各段行数
//   带 --write:   写出 src/*.js 并用拼接结果与原文件逐字节比对
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public', 'app.js');
const OUT_DIR = path.join(ROOT, 'src');

const text = fs.readFileSync(SRC, 'utf8');
// 统一按 LF 切行 (写回时按原文件是 CRLF 重组)
const lines = text.split('\n').map(l => l.replace(/\r$/, ''));

// 分节标题行: /* ===== xxx ===== */
const isSection = (s) => /^\/\* ===== /.test(s);

// 给每段起个稳定文件名（按出现顺序 + 语义）
const NAME_BY_HEADER = [
  ['入口', '00-entry'],
  ['状态持久化', '01-state'],
  ['API 网络层', '02-api'],
  ['阅读状态同步', '03-reading-state'],
  ['源查找与缓存', '04-sources'],
  ['条目工具', '05-item-utils'],
  ['端侧本地推荐', '06-reco'],
  ['列表渲染', '07-list'],
  ['结构化内容', '08-flow'],
  ['阅读器主渲染', '09-reader'],
  ['翻译', '10-translate'],
  ['README', '11-readme'],
  ['阅读器装配', '12-reader-assemble'],
  ['阅读动作', '13-read-actions'],
  ['AI 总结', '14-summary'],
  ['源切换', '15-source-switch'],
  ['设置面板', '16-settings'],
  ['UI', '17-ui'],
  ['事件绑定与初始化', '18-bind'],
];

const sections = [];
let cur = null;
function startSection(name, headerLine) {
  cur = { name, lines: headerLine ? [headerLine] : [] };
  sections.push(cur);
}
startSection('00-entry', null);
for (const line of lines) {
  if (isSection(line)) {
    const header = line.replace(/^\/\* ===== /, '').trim();
    let fname = null;
    for (const [key, file] of NAME_BY_HEADER) {
      const kw = key.split(/\s+/)[0].replace(/[:：].*$/, '');
      if (header.includes(kw) || header.includes(key)) { fname = file; break; }
    }
    if (!fname) fname = '99-' + header.replace(/[^\w\u4e00-\u9fa5].*$/, '').slice(0, 12);
    // 文件第一个分节就是 00-entry 本身, 不另开空段
    if (cur && cur.name === '00-entry' && cur.lines.length === 0) {
      cur.lines.push(line);
    } else {
      startSection(fname, line);
    }
  } else {
    cur.lines.push(line);
  }
}
// 丢掉空段
for (let i = sections.length - 1; i >= 0; i--) {
  if (!sections[i].lines.length) sections.splice(i, 1);
}

console.log('切分结果:');
for (const s of sections) {
  console.log(`  ${s.name.padEnd(22)} ${s.lines.length} 行`);
}
console.log(`共 ${sections.length} 段, ${lines.length} 行`);

if (!process.argv.includes('--write')) {
  console.log('(dry run, 加 --write 落盘并校验)');
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
// 清旧
for (const f of fs.readdirSync(OUT_DIR)) {
  if (f.endsWith('.js')) fs.unlinkSync(path.join(OUT_DIR, f));
}
for (const s of sections) {
  fs.writeFileSync(path.join(OUT_DIR, s.name + '.js'), s.lines.join('\r\n') + '\r\n', 'utf8');
}

// 拼回校验 (原文件 CRLF; 末尾是否多一个 \r\n 取决于原文件最后一行)
const lastHadNewline = text.endsWith('\n');
const joined = sections.map(s => s.lines.join('\r\n') + (lastHadNewline ? '\r\n' : '')).join('');
// 最后一段不再额外补换行, 由 lastHadNewline 决定; 但前面每段之间需要 \r\n
// 重新想: 每段行数组不含换行符; 段与段之间原本靠 \r\n 连接
const joined2 = sections
  .map((s, i) => s.lines.join('\r\n') + ((i < sections.length - 1 || lastHadNewline) ? '\r\n' : ''))
  .join('');
if (joined2 === text) {
  console.log('✓ 拼接与原文件逐字节一致');
} else {
  console.error('✗ 拼接与原文件不一致!');
  // 找第一个差异
  for (let i = 0; i < Math.max(joined.length, text.length); i++) {
    if (joined[i] !== text[i]) {
      console.error(`  首个差异 @${i}: 原=${JSON.stringify(text.slice(i, i + 40))} 拼=${JSON.stringify(joined.slice(i, i + 40))}`);
      break;
    }
  }
  process.exit(1);
}
console.log('已写入', OUT_DIR);
