'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolvePaths } = require('../lib/data-files.cjs');
const { createConfigStore } = require('../lib/config.cjs');
const { cleanOcrText } = require('../lib/winrt-ocr.cjs');

function makeConfigDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-cfg-'));
  return resolvePaths(dir, { PANDORA_RSS_DATA_DIR: dir });
}

test('OCR 默认识别引擎为系统自带离线识别（auto 优先本地，不强制走 AI）', () => {
  const paths = makeConfigDir();
  const store = createConfigStore({ CONFIG_FILE: paths.CONFIG_FILE, DEFAULT_CONFIG_FILE: paths.DEFAULT_CONFIG_FILE });
  assert.equal(store.config.ocrEngine, 'auto');
  assert.equal(store.publicConfig().ocrEngine, 'auto');
  store.updateReaderConfig({ ocrEngine: 'winrt', ocrLang: 'en-US' });
  assert.equal(store.config.ocrEngine, 'winrt');
  assert.equal(store.config.ocrLang, 'en-US');
  store.updateReaderConfig({ ocrEngine: 'ai' });
  assert.equal(store.config.ocrEngine, 'ai');
  store.updateReaderConfig({ ocrEngine: 'not-a-engine' });
  assert.equal(store.config.ocrEngine, 'ai', '非法引擎值应忽略');
  const reopened = createConfigStore({ CONFIG_FILE: paths.CONFIG_FILE, DEFAULT_CONFIG_FILE: paths.DEFAULT_CONFIG_FILE });
  assert.equal(reopened.config.ocrEngine, 'ai', '引擎选择应持久化到配置文件');
  fs.rmSync(paths.DATA_ROOT, { recursive: true, force: true });
});

test('Windows 离线 OCR 清理汉字间多余空格、重复标点并保留换行与英文词间空格', () => {
  const raw = '当 中 国 经 济\n研 究 日 本\nHello World 。 。\n“ 失去的 10 年 "';
  const cleaned = cleanOcrText(raw);
  assert.equal(cleaned, '当中国经济\n研究日本\nHello World。\n“失去的10年”');
});
