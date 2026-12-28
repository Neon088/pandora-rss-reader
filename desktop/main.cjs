'use strict';
/* Windows 桌面版入口：在本进程里启动阅读器服务，再开一个独立窗口显示它。 */
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const root = path.join(__dirname, '..');
let win = null;

/* 桌面壳的 Chromium 用户数据（单实例锁、GPU/网络缓存）放到阅读器自己的可写数据目录下，
   避免默认的 %APPDATA%\\Electron 在某些受限环境下不可写导致启动失败。 */
try {
  const dataDir = process.env.DSH_RSS_READER_DATA_DIR || process.env.PANDORA_RSS_DATA_DIR || path.join(os.homedir(), '.pandora-rss-reader');
  const profileDir = path.join(dataDir, 'electron-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  app.setPath('userData', profileDir);
  app.setPath('sessionData', profileDir);
} catch (e) {
  /* 设置失败时退回 Electron 默认目录。 */
}

const openOutside = (url) => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };

function createWindow(home) {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 720, minHeight: 500, show: false,
    autoHideMenuBar: true, icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  /* 网页链接交给系统浏览器，窗口里只显示阅读器本身。 */
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(home)) return;
    event.preventDefault();
    openOutside(url);
  });
  win.loadURL(home);
}

function start() {
  const reader = require(path.join(root, 'server.cjs'));
  const { createStandaloneServer } = require(path.join(root, 'lib', 'standalone-server.cjs'));
  const port = reader.serverPort();
  const server = createStandaloneServer(reader, path.join(root, 'public'));
  server.on('error', (error) => {
    dialog.showErrorBox('Pandora RSS Reader 启动失败', error.code === 'EADDRINUSE'
      ? '端口 ' + port + ' 已被占用。请先关闭正在运行的网页版服务，再打开桌面版。'
      : error.message);
    app.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    reader.startAutoRefresh();
    createWindow('http://127.0.0.1:' + port + '/');
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.getApplicationMenu() : null);
    try { start(); }
    catch (error) { dialog.showErrorBox('Pandora RSS Reader 启动失败', String(error && error.stack || error)); app.exit(1); }
  });
}
