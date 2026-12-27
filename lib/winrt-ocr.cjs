'use strict';
/*
 * Windows 自带离线 OCR（WinRT Windows.Media.Ocr.OcrEngine）封装。
 *
 * 为什么用常驻 PowerShell 子进程而不是每次调一次命令：
 * PowerShell + 加载 WinRT 组件的启动开销约 0.6s；常驻后每次请求纯识别毫秒级完成。
 * 数据不落盘：图片以 base64 通过 stdin/stdout 按行传递 JSON。
 *
 * 不引入任何 npm 依赖、不需要 API Key、不走外网。只在 Windows 上可用。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const SCRIPT = path.join(__dirname, 'winrt-ocr.ps1');

/* 去掉中文字符之间被 Windows OCR 自动插入的空格（英文单词之间的空格保留）。 */
function cleanOcrText(text) {
  let s = String(text || '').replace(/\r/g, '');
  const cjk = '\u3000-\u303f\u3400-\u9fff\uff00-\uffef';
  /* 去掉汉字与中文标点之间被 OCR 自动插入的空格（保留英文单词间空格）。 */
  let prev;
  do {
    prev = s;
    s = s.replace(new RegExp('([' + cjk + '])[ \t]+(?=[' + cjk + '])', 'g'), '$1');
    s = s.replace(new RegExp('([' + cjk + '])[ \t]+(?=[0-9])', 'g'), '$1');
    s = s.replace(new RegExp('([0-9])[ \t]+(?=[' + cjk + '])', 'g'), '$1');
  } while (s !== prev);
  /* 中文引号/括号两侧多余空格 */
  s = s.replace(/([“‘《〈（【「『])[ \t]+/g, '$1');
  s = s.replace(/[ \t]+([”’》〉）】」』，。！？：；、])/g, '$1');
  /* 成对的英文直引号在中文语境里还原成中文引号，并统一“…”的闭引号 */
  s = s.replace(/“([^“”"\n]{1,160})"/g, '“$1”');
  s = s.replace(/"([^"“”\n]{1,160})”/g, '“$1”');
  s = s.replace(/"([^"\n]{1,160})"/g, '“$1”');
  /* 连续重复的句号/逗号收敛 */
  s = s.replace(/。{2,}/g, '。').replace(/，{2,}/g, '，');
  /* 引号转换后再清一次引号内侧空格 */
  s = s.replace(/([“‘《〈（【「『])[ \t]+/g, '$1');
  s = s.replace(/[ \t]+([”’》〉）】」』，。！？：；、])/g, '$1');
  return s
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function createWinRtOcr() {
  let proc = null;
  let rl = null;
  let seq = 0;
  let readyPromise = null;
  let supportedLanguages = [];
  process.once('exit', () => { try { if (proc) proc.kill(); } catch {} });
  let restarting = null;
  const pending = new Map(); // reqId -> { resolve, reject, timer }

  function rejectAll(err) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  }

  function startWorker() {
    if (restarting) return restarting;
    restarting = (async () => {
      if (proc) { try { proc.kill(); } catch {} }
      proc = null; rl = null; readyPromise = null;
      const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      /* 不让常驻子进程及其管道句柄阻止主进程自然退出；主进程退出时统一清理子进程。 */
      try { p.unref(); if (p.stdout && p.stdout.unref) p.stdout.unref(); if (p.stdin && p.stdin.unref) p.stdin.unref(); if (p.stderr && p.stderr.unref) p.stderr.unref(); } catch {}
      process.once('exit', () => { try { p.kill(); } catch {} });
      p.stderr.on('data', () => {}); // 忽略 PowerShell 启动时的模块日志，避免管道堵死
      const lines = readline.createInterface({ input: p.stdout });
      p.stdout.setEncoding('utf8');
      const firstMsg = await new Promise((resolve, reject) => {
        let timer = setTimeout(() => reject(new Error('Windows 自带 OCR 启动超时')), 20000);
        lines.once('line', (line) => {
          clearTimeout(timer);
          try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
        });
        p.once('exit', (code) => { clearTimeout(timer); reject(new Error('OCR 子进程提前退出 code=' + code)); });
        p.once('error', (e) => { clearTimeout(timer); reject(e); });
      });
      if (!firstMsg || !firstMsg.ready) throw new Error('Windows 自带 OCR 初始化失败');

      proc = p;
      rl = lines;
      supportedLanguages = Array.isArray(firstMsg.languages) ? firstMsg.languages : [];
      p.on('exit', () => {
        if (proc === p) { proc = null; rl = null; readyPromise = null; }
        rejectAll(new Error('OCR 子进程退出，下次调用将自动重启'));
      });
      lines.on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        const id = msg.id;
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg);
        else entry.reject(new Error(msg.error || 'Windows OCR 识别失败'));
      });
      return firstMsg;
    })();
    restarting.finally(() => { restarting = null; });
    return restarting;
  }

  function ensureWorker() {
    if (!readyPromise) readyPromise = startWorker().catch((e) => { readyPromise = null; throw e; });
    return readyPromise;
  }

  async function isAvailable() {
    if (process.platform !== 'win32') return false;
    try { await ensureWorker(); return true; }
    catch { return false; }
  }

  async function recognizeBatch(items, lang, timeoutMs, detailed) {
    await ensureWorker();
    return new Promise((resolve, reject) => {
      if (!proc) { reject(new Error('OCR 子进程未运行')); return; }
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Windows OCR 识别超时'));
      }, timeoutMs || 60000);
      pending.set(id, { resolve, reject, timer });
      try {
        proc.stdin.write(JSON.stringify({ id, lang, images: items, detailed: !!detailed }) + '\n');
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(e);
      }
    });
  }

  /* images: base64 字符串数组；返回与输入等长的文本数组（顺序一一对应）。 */
  async function recognize(images, lang = 'auto') {
    const out = new Array(images.length).fill('');
    const batchSize = 10;
    for (let i = 0; i < images.length; i += batchSize) {
      const slice = images.slice(i, i + batchSize);
      const items = slice.map((b64, k) => ({ id: String(i + k), b64 }));
      const res = await recognizeBatch(items, lang, 90000);
      for (const it of items) out[Number(it.id)] = cleanOcrText((res.results && res.results[it.id]) || '');
    }
    return out;
  }

  /* 返回每一页的逐行结果（含行首坐标，用于按缩进还原段落）：[[{text,x,y,h},...], ...] */
  async function recognizeLines(images, lang = 'auto') {
    const out = new Array(images.length).fill(null).map(() => []);
    const batchSize = 6;
    for (let i = 0; i < images.length; i += batchSize) {
      const slice = images.slice(i, i + batchSize);
      const items = slice.map((b64, k) => ({ id: String(i + k), b64 }));
      const res = await recognizeBatch(items, lang, 90000, true);
      for (const it of items) {
        const arr = (res.details && res.details[it.id]) || [];
        out[Number(it.id)] = arr.map((ln) => ({ text: cleanOcrText(ln.t || ''), x: Number(ln.x) || 0, y: Number(ln.y) || 0, h: Number(ln.h) || 0 }));
      }
    }
    return out;
  }

  async function supported() {
    try { await ensureWorker(); return supportedLanguages.slice(); } catch { return []; }
  }

  return { isAvailable, recognize, recognizeLines, supported };
}

module.exports = { createWinRtOcr, cleanOcrText };
