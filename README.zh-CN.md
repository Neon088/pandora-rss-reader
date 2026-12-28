# Pandora RSS Reader

一款自托管、开箱即用的 RSS 阅读器与本地文献库：内置约 3.9 万条公开订阅源目录，支持中文新闻站真实编码解码和 Readability 正文提取；在同一个界面里还能阅读 PDF / EPUB、做记号笔高亮、写备注、OCR 识别扫描页并翻译。单命令启动，不需要数据库、账号或第三方服务。

[English README](README.md)

![Pandora RSS Reader 阅读界面](docs/screenshots/reading-view.png)

## 开始使用

需要 Node.js 20.19 或更高版本。

```bash
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

然后打开 <http://127.0.0.1:8790/>。Windows 上也可以直接双击 `start.cmd`。

数据默认保存在 `~/.pandora-rss-reader/`（JSON 文件，无数据库、无需迁移）；可用环境变量 `PANDORA_RSS_DATA_DIR` 指定其他数据目录。服务只监听 `127.0.0.1`，不对外暴露。

## 核心亮点

- **RSS 阅读**：RSS 2.0 / Atom、RSSHub 路由，摘要型订阅源自动抓取全文；内置约 3.9 万条公开订阅源目录。
- **本地文献库**：PDF、EPUB、arXiv 论文和网页文章统一管理。
- **标注与笔记**：订阅文章和文献都能划线、写笔记、向 AI 提问。
- **不怕文章消失**：收藏会保存内容，出现过的条目可在“历史”里按日期查找。
- **本地优先**：数据是本机的 JSON 文件，不需要数据库和账号。

## 界面预览

| 浅色 | 深色 |
|---|---|
| ![RSS 阅读浅色](docs/screenshots/reading-view.png) | ![RSS 阅读深色](docs/screenshots/dark-theme.png) |

| 订阅源目录与搜索 | PDF 记号笔高亮与备注 |
|---|---|
| ![订阅源目录](docs/screenshots/feed-catalog.png) | ![PDF 高亮与备注](docs/screenshots/library-pdf-notes.png) |

## RSS 订阅与阅读

- 订阅源目录约 3.9 万条、62 个分类（约 2500 个中文源），支持场景预设、分类和关键词搜索
- OPML 导入 / 导出、网址自动探测 RSS、网页卡片抓取
- 订阅源和文件夹可拖动排序
- 默认每 30 分钟在后台刷新一次（`config.json` 里的 `refreshMinutes`，设为 0 关闭）
- 全部、推荐、收藏、未读、历史五个视图；“推荐”在浏览器本地计算
- 收藏时保存内容，文章从订阅源里滚掉后仍在
- “历史”记录出现过的条目（标题、摘要、链接），可按日期、来源、关键词查找和清理
- 文章右侧栏：划线、笔记、AI 总结和提问
- “稍后阅读”把文章存进文献库

## 文献库与 PDF 阅读

- PDF 默认按原页显示，可切换到文字模式阅读和翻译；EPUB 带目录和当前章节高亮
- 记住阅读位置，支持页码跳转和页面缩略图
- 四色记号笔（横排、竖排）、备注、橡皮擦、撤销 / 重做
- 扫描版 PDF 在 Windows 上默认用系统离线 OCR，也可改用 AI 视觉模型
- 分组管理、导出笔记、跨文献查看全部笔记
- 就单篇或整个文献库向 AI 提问，回答带出处

记号笔和 OCR 的详细用法见 [docs/library.zh-CN.md](docs/library.zh-CN.md)。

## 翻译、AI 与隐私

翻译支持 OpenAI 兼容接口、Anthropic、百度、DeepL 和 Google Cloud Translation，译文缓存在本地。AI 功能使用设置里配置的模型。打开短文献时自动翻译默认关闭，可在“设置 → 后端”开启。

**隐私说明**：使用翻译、AI 总结、提问或 AI 视觉 OCR 时，相关的正文或页面图片会发送给你配置的服务商。

## 浏览器扩展和 PWA

扩展支持在当前网页一键订阅（Chrome、Edge）：打开 `chrome://extensions`，开启“开发者模式”，点“加载已解压的扩展程序”，选择仓库里的 `browser-extension` 文件夹。扩展只能调用订阅相关的接口。

阅读器也能作为 PWA 安装，断网后仍可读已加载的文章。

## 连接 DeepSeek Harness（可选）

阅读器也能作为 DSH 侧栏面板运行，并提供 `rss_reader` 工具给 agent 使用，面板和工具共用同一份订阅和阅读状态。

在 DSH profile 的 `package.json` 里加入：

```json
"pandora-rss-reader": "link:/你的路径/pandora-rss-reader"
```

然后在插件列表里启用 `pandora-rss-reader`。修改插件源码后重载插件或重启 DSH。

## 数据、备份与代理

数据默认在 `~/.pandora-rss-reader/`，可用环境变量 `PANDORA_RSS_DATA_DIR` 指定。服务只监听 `127.0.0.1`。

在“设置 → 备份与恢复”导出 `.pandora-backup` 文件（上限 4 GB）。备份**不含** API Key、密码和订阅缓存；恢复到本机时沿用现有密钥，换新电脑需要重新填写。

代理支持 HTTP 和 SOCKS5：

- HTTP：`http://127.0.0.1:7890`，带认证的 `http://用户名:密码@host:port`
- SOCKS5：`socks5://127.0.0.1:7890`，带认证的 `socks5://用户名:密码@host:port`

本机地址自动直连。默认开启「国内源直连」和「失败降级直连」：国内来源绕过代理，代理连接失败时改用直连重试。这两项在设置页可以关掉。

## Windows 桌面版

`npm run desktop` 直接打开独立窗口；`npm run dist` 在 `dist/` 生成安装版和免安装版 exe。也可以在 GitHub 的 Actions 页面手动运行 “Windows desktop”，完成后下载产物。

桌面版与网页版共用同一个数据目录和端口，不要同时运行。安装包没有代码签名，首次运行时 Windows 会提示“未知发布者”。关闭窗口即退出。

## 许可

个人使用许可：允许个人和家庭设备使用，允许公开分发未修改的完整副本；禁止商业使用。细节见 [LICENSE](LICENSE)。

内置的订阅源目录来自第三方，许可和署名见 [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md)。
