# Pandora RSS Reader

一个自托管的 RSS 阅读器。自带约 3.9 万条订阅源目录，可以用 Fever API 连手机，中文新闻站按真实编码解码、用 Readability 提取正文。一条命令启动，不需要数据库、账号或第三方服务。

[English README](README.md)

## 截图

| 阅读视图 | 订阅源目录 |
|---|---|
| ![阅读视图](docs/screenshots/reading-view.png) | ![订阅源目录](docs/screenshots/feed-catalog.png) |

| 场景预设 | 深色主题 |
|---|---|
| ![场景预设](docs/screenshots/scene-presets.png) | ![深色主题](docs/screenshots/dark-theme.png) |

设置页：![源设置](docs/screenshots/settings-sources.png)

## 开始使用

需要 Node.js 20 以上。

```
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

然后打开 http://127.0.0.1:8790/ 。Windows 上也可以直接双击 `start.cmd`。

数据以 JSON 文件存在用户目录的 `.pandora-rss-reader/`；从项目目录直接运行时存在 `data/`。没有数据库，不需要迁移。服务只监听 `127.0.0.1`，不对外暴露。

## 订阅源

- 普通 RSS 2.0 / Atom 地址；本机装了 RSSHub 也可以加 RSSHub 路由
- 项目自带的三类源：GitHub Trending（直接解析趋势页，不用 token）、HelloGitHub 月刊、HelloGitHub 开源精选。这几类由项目自己抓取，不依赖 RSSHub
- 内置约 3.9 万条公开订阅源目录，62 个分类，其中中文源约 2500 条；本地搜索，支持错字
- 8 套场景预设，按主题一键批量订阅
- OPML 导入导出；输入网址自动探测 RSS

添加源在设置页里操作，也可以直接改数据目录的 `sources.json`。

## 阅读

- 摘要型 feed 自动回源抓全文，去掉导航和页脚
- 三栏布局，可拖动调整；窄屏在列表和阅读区之间切换
- 深浅主题、字号、行距、版心可调，专注模式全屏阅读
- 收藏、已读、未读状态写到后端，重启后仍在，也能和 agent 共用
- 「为你推荐」在浏览器本地按阅读习惯排序，不上传阅读记录
- GitHub 条目直接显示项目 README，含图片、表格和代码块

## 翻译

支持 OpenAI 兼容接口、Anthropic、百度、DeepL、Google Cloud Translation。译本按文章和引擎缓存在本地，切换引擎会保留不同译本。中文译文优先用内置术语表，没有译文时显示原文。

## 手机

在设置页设一个 Fever 密码，然后在 Reeder、NetNewsWire、FeedMe 等 App 里添加 Fever 账户：

| 字段 | 填什么 |
|---|---|
| 服务器 | `http://<你的主机>:8790/fever` |
| 邮箱 | 随便填，比如 `local` |
| 密码 | 你设置的 Fever 密码 |

## 浏览器扩展和 PWA

Chrome / Firefox 扩展可以在当前网页一键订阅；阅读器也能作为 PWA 安装到桌面或手机主屏，断网后仍可读已加载的文章。

## 连接 DeepSeek Harness（可选）

阅读器也能作为 DSH 侧栏面板运行，并提供 `rss_reader` 工具给 agent 使用，面板和工具共用同一份订阅和阅读状态。

在 DSH profile 的 `package.json` 里加入：

```json
"pandora-rss-reader": "link:/你的路径/pandora-rss-reader"
```

然后在插件列表里启用 `pandora-rss-reader`。改源码后需要重启 DSH。

## 设置

设置页有「订阅源」和「后端」两个标签。后端可以设置 RSSHub 地址、上游代理、缓存时长、GitHub token 和翻译服务。

GitHub token 是可选的：不填也能看 GitHub Trending，因为那类源直接解析网页。要填的话在设置页粘贴一个 Fine-grained token，给 Public Repositories 只读权限即可。token 只保存在本机，不要贴到公开地方。

代理支持 HTTP 和 SOCKS5 两种格式：

- HTTP：`http://127.0.0.1:7890`，带认证的 `http://用户名:密码@host:port`
- SOCKS5：`socks5://127.0.0.1:7890`，带认证的 `socks5://用户名:密码@host:port`

本机地址自动直连。默认开启「国内源直连」和「失败降级直连」：国内来源绕过代理，代理连接失败时改用直连重试。这两项在设置页可以关掉。

## 缓存

订阅内容会缓存在浏览器、磁盘和内存三层。默认 5 分钟过期，可以在设置页改。抓取失败时会用旧内容先显示并标注为过期，然后在后台重试。后端没启动时，页面会从浏览器缓存渲染；连缓存也没有时会显示内置的 GitHub Trending 快照。

## 许可

个人使用许可：允许个人和家庭设备使用，允许公开分发未修改的完整副本；禁止商业使用。细节见 [LICENSE](LICENSE)。

内置的订阅源目录来自第三方，许可和署名见 [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md)。
