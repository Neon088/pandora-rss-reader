'use strict';
/* Capture real UI screenshots with headless Chrome over the DevTools protocol.
   Usage: node test/shots.cjs [baseUrl] [outDir] */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8790';
const OUT = process.argv[3] || path.join(__dirname, '..', 'docs', 'screenshots');
const PORT = 9333;

class WS {
  constructor (url) {
    const u = new URL(url);
    this.host = u.hostname; this.port = u.port || 80; this.path = u.pathname + u.search;
    this.buf = Buffer.alloc(0); this.handlers = [];
  }
  connect () {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock = require('net').connect(this.port, this.host, () => {
        this.sock.write(`GET ${this.path} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let handshake = false;
      this.sock.on('data', (chunk) => {
        if (!handshake) {
          const text = chunk.toString('latin1');
          const i = text.indexOf('\r\n\r\n');
          if (i < 0) return;
          handshake = true;
          this.buf = Buffer.concat([this.buf, chunk.slice(i + 4)]);
          this.drain(); resolve(); return;
        }
        this.buf = Buffer.concat([this.buf, chunk]);
        this.drain();
      });
      this.sock.on('error', reject);
    });
  }
  drain () {
    for (;;) {
      if (this.buf.length < 2) return;
      const b1 = this.buf[1];
      let len = b1 & 0x7f; let off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const payload = this.buf.slice(off, off + len).toString('utf8');
      this.buf = this.buf.slice(off + len);
      for (const h of this.handlers) { try { h(JSON.parse(payload)); } catch (e) {} }
    }
  }
  send (obj) {
    const data = Buffer.from(JSON.stringify(obj));
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    let header;
    if (data.length < 126) header = Buffer.from([0x81, 0x80 | data.length]);
    else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0xfe; header.writeUInt16BE(data.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0xff; header.writeBigUInt64BE(BigInt(data.length), 2); }
    this.sock.write(Buffer.concat([header, mask, masked]));
  }
  on (fn) { this.handlers.push(fn); }
  close () { try { this.sock.destroy(); } catch (e) {} }
}

function getJSON (url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ''; res.setEncoding('utf8'); res.on('data', (c) => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on('error', reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = path.join(os.tmpdir(), 'rss-shot-profile');
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1600,1000', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try { target = (await getJSON(`http://127.0.0.1:${PORT}/json/list`)).find((t) => t.type === 'page'); } catch (e) {}
  }
  if (!target) { chrome.kill(); throw new Error('Chrome DevTools 未就绪'); }

  const ws = new WS(target.webSocketDebuggerUrl);
  await ws.connect();
  let id = 0; const pending = new Map();
  ws.on((msg) => { if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
  const send = (method, params = {}) => new Promise((resolve) => { const mid = ++id; pending.set(mid, resolve); ws.send({ id: mid, method, params }); });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result && r.result.result && r.result.result.value;
  };
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (!r.result || !r.result.data) { console.log('  失败 ' + file); return; }
    fs.writeFileSync(path.join(OUT, file), Buffer.from(r.result.data, 'base64'));
    console.log('  已保存 ' + file);
  };
  /* wait until the article list has rows */
  const waitRows = async (max = 25) => {
    for (let i = 0; i < max; i++) {
      const n = await evaluate("(document.querySelectorAll('#list .row')||[]).length");
      if (n > 0) return n;
      await sleep(1000);
    }
    return 0;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: BASE + '/' });
  await sleep(4000);

  /* The headless browser follows the OS theme; force dark for one capture, light for the rest. */
  await evaluate("(function(){try{localStorage.setItem('rr_theme','dark');}catch(e){}})()");
  await send('Page.reload', { ignoreCache: true });
  await sleep(4000);

  console.log('截图中...');

  /* 0. Dark theme reading view */
  await evaluate("(function(){var it=document.querySelector('#sourceNav .src-item');if(it)it.click();})()");
  await waitRows(25);
  await evaluate("(function(){var r=document.querySelector('#list .row');if(r)r.click();})()");
  await sleep(3000);
  await shot('dark-theme.png');

  /* Switch to the light theme via localStorage + reload (the panel reopens on the last source). */
  await evaluate("(function(){try{localStorage.setItem('rr_theme','light');}catch(e){}})()");
  await send('Page.reload', { ignoreCache: true });
  await sleep(4000);

  /* 1. Reading view with a real article list.
        The app restores the last active source on its own, so wait for it; only click a source
        if nothing arrives (an interrupted auto-load). */
  let rows = await waitRows(40);
  if (!rows) {
    await evaluate("(function(){var it=document.querySelector('#sourceNav .src-item');if(it)it.click();})()");
    rows = await waitRows(40);
  }
  console.log('  条目数: ' + rows);
  await evaluate("(function(){var r=document.querySelector('#list .row');if(r)r.click();})()");
  await sleep(3000);
  await shot('reading-view.png');

  /* 2. Feed catalog (settings dialog -> 订阅源目录 tab) */
  await evaluate("(function(){var b=document.getElementById('settingsBtn');if(b)b.click();})()");
  await sleep(1200);
  await evaluate("(function(){var t=[...document.querySelectorAll('.settings-tabs button')].find(b=>b.dataset.tab==='recommended');if(t)t.click();})()");
  await sleep(1500);
  await evaluate("(function(){var i=document.getElementById('catQuery');if(i){i.value='新闻';i.dispatchEvent(new Event('input'));}})()");
  await sleep(300);
  await evaluate("(function(){var b=document.getElementById('catSearchBtn');if(b)b.click();})()");
  await sleep(2000);
  await shot('feed-catalog.png');

  /* 3. Scene presets */
  await evaluate("(function(){var c=document.getElementById('presetGrid');if(c&&c.children.length)c.children[3].click();})()");
  await sleep(2000);
  await shot('scene-presets.png');

  /* 4. Settings dialog with the source list */
  await evaluate("(function(){var t=[...document.querySelectorAll('.settings-tabs button')].find(b=>b.dataset.tab==='sources');if(t)t.click();})()");
  await sleep(1200);
  await shot('settings-sources.png');

  ws.close();
  chrome.kill();
  console.log('完成');
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
