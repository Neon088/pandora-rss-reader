# Pandora RSS Reader

> **一个自带 3.9 万条订阅源目录、能连手机（Fever API）、并且把中文新闻站正确显示出来的自托管 RSS 阅读器。**

一条命令启动，不用数据库、不用注册账号、不上传任何数据。既能作为独立的 Node Web 服务运行，也能作为 [DeepSeek Harness](https://github.com/Neon088) 的侧栏面板（附带 agent 工具）。

[English README](README.md)

---

## 截图

| 阅读视图 | 订阅源目录（3.9 万条，可搜索） |
|---|---|
| ![阅读视图](docs/screenshots/reading-view.png) | ![订阅源目录](docs/screenshots/feed-catalog.png) |

| 场景预设（一键订阅主题包） | 深色主题 |
|---|---|
| ![场景预设](docs/screenshots/scene-presets.png) | ![深色主题](docs/screenshots/dark-theme.png) |

*以上均为本程序的真实截图，不是效果图。*

---

## 为什么选它

大多数自托管阅读器要你自己找 feed 地址。这个把活儿干完了，还顺手修好了常见毛病：

- **内置 3.9 万条订阅源**：38,885 条公开 feed、62 个分类（其中中文源 2,497 条），本地离线搜索、支持单字错字容忍 —— 开箱即用，不必先装 RSSHub。
- **8 套场景预设**：中国资讯 / 全球视野 / 财经商业 / 科技数码 / AI 前沿 / 科学知识 / 深度人文 / 文体生活，一键展开成一批精选源。
- **手机能连**：兼容 Fever API，Reeder、NetNewsWire、FeedMe 等直接连你自己的服务器，不用第三方账号。
- **中文新闻站不再乱码**：按响应真实编码解码（GBK/GB2312 也在内），正文用 Mozilla Readability 精确提取，不会满屏 `□`，也不会把导航栏混进文章里。
- **代理坏了也能读**：国内源直连绕过代理；代理连接失败时自动改用直连重试一次。
- **数据不出本机**：推荐算法全在浏览器里跑，阅读记录永不上传。

---

## 快速开始

```
git clone https://github.com/Neon088/pandora-rss-reader.git
cd pandora-rss-reader
npm install
node server.cjs
```

然后打开 **http://127.0.0.1:8790/**。Windows 上也可直接双击 `start.cmd`。

需要 **Node.js 20+**。运行时数据放在 `~/.pandora-rss-reader/`（从目录里运行则放 `data/`），全是 JSON 文件，不用装数据库，也不用迁移。

---

## 功能概览

**通用能力**

- **任意 RSS 2.0 / Atom**：标准 feed 直接加进来；**RSSHub 路由**也可（填本机 RSSHub 的路径）
- **3.9 万条订阅源目录 + 8 套场景预设**：内置公开 feed 目录（本地搜索、中文优先、错字容忍），另有 8 套主题场景可一键批量订阅；支持 OPML 导入导出、按网址发现 feed，以及从网页 JSON-LD 抓卡片（没有 RSS 的网站也能看信息流）
- **浏览器扩展**：Chrome/Firefox 扩展一键订阅当前网站（右键菜单/工具栏按钮/页面悬浮按钮），自动探测 RSS 或 JSON-LD

![源设置、OPML 按钮与网址发现](docs/screenshots/settings-sources.png)

- **PWA 离线支持**：可安装到桌面/手机主屏，断网后仍能阅读已加载的文章
- **Fever API 兼容**：Reeder、NetNewsWire、FeedMe 等移动端 App 可直接连接
- **全文抓取**：摘要型 RSS 自动回源抓全文；正文用 Mozilla Readability 精确提取（去掉导航/页脚/分享栏），失败回退正则提取；Hacker News 条目经 HN API 补全后提取原文正文
- **AI 正文翻译**：OpenAI 兼容 / 百度 / DeepL / Google Cloud Translation，多引擎多语言译本本地缓存
- **术语表中文描述**：随榜单下发，前端不写死字典
- **三层缓存 + 离线兜底**：浏览器本地 → 磁盘 → 内存；抓取失败回退旧数据并后台重试，首抓失败有内置快照
- **阅读体验**：三栏可调布局、专注全屏、目录面板、逐项浏览、字号 / 行距 / 版心调节、浅深主题、键盘操作
- **收藏 / 已读 / 未读**：状态落盘到后端，可与 agent 共用
- **为你推荐（端侧本地）**：侧栏「推荐」视图按你的阅读习惯在本地重排文章——中文 bigram + 英文词频画像、IDF 相似度 + 信源亲和度 + 新鲜度打分、同源打散防刷屏。纯前端计算，不联网、不上传任何阅读记录；冷启动（阅读少于 5 篇）时按最新排序

**本项目自带的特色源**（作者自己做的抓取，不依赖第三方服务）

- **GitHub Trending**：直接解析 GitHub 趋势页（今日/本周/按语言），无需 token；抓不到时回退内置快照
- **HelloGitHub 月刊 / 开源精选**：直连 HelloGitHub 官网与官方 API，带项目截图、中英双语描述与作者头像；官网抓不到时回退内置第 128 期快照
- **GitHub 条目直读项目 README**：marked（GFM）渲染 + DOMPurify 清洗，内嵌 HTML、图片、表格、代码块都支持；README 里的中文 / 其它语言版本链接可点击后在阅读器内直接打开
- **源分组与拖拽排序**：把订阅归进自建文件夹，拖动即可排序或移入/移出文件夹

## 独立运行模式（主用法）

这是本项目的**主要运行方式**：一个独立的 Node Web 服务，不需要 DSH 或任何宿主。

双击 `start.cmd`，或在目录里执行：

```
node server.cjs
```

然后打开 **http://127.0.0.1:8790/**。

启动时终端会打印：源数量、RSSHub 地址、token 状态、数据目录。独立模式下运行时数据默认落在本目录的 `data/`（`config.json`、`sources.json`、`glossary.json`、`reading-state.json`、`cache/`、`translations/`），可用环境变量 `PANDORA_RSS_DATA_DIR` 改到别处；这些文件已被 `.gitignore` 忽略，不会进版本库。服务只绑定 `127.0.0.1`，不对外暴露。

> 从旧版本升级：旧版把这些文件直接写在项目根目录。首次启动且 `data/` 尚不存在时，后端会把根目录下遗留的运行时文件**复制**到 `data/`（原文件保留，确认无误后可手动删除）。

端口可在 `config.json` 的 `port` 修改（默认 8790），改完重启服务生效。

## DSH 插件模式（可选）

如果你在使用 DeepSeek Harness，可以把阅读器接进 DSH 侧栏，让面板和 agent 工具共用一份数据。这是**可选**的附加用法，独立运行不需要它。

Host 半边复用 DSH 自己的 `webServer` 挂载路由，不另开 RSS 端口；客户端在侧栏注册「Pandora RSS Reader」面板；Host 同时注册 `rss_reader` agent 工具。页面和 agent 工具共用一份订阅、收藏与已读数据。

插件数据默认保存在 `~/.pandora-rss-reader/`（Windows 为用户目录下 `.pandora-rss-reader`），包括订阅、配置、缓存和 `reading-state.json`。插件不会在 DSH 关闭时刷新；打开面板或 agent 查询时按需读取缓存或抓取上游。`server.cjs` 与 `start.cmd` 同时承担独立运行模式的入口与后端核心，两种模式共用同一套前端与后端逻辑。

接入方式：在 DSH profile 的 `package.json` 里以 `link:` 指向本目录
（`"pandora-rss-reader": "link:<本目录绝对路径>"`），并在插件列表中启用 `pandora-rss-reader`。
改动源码后需重启 DSH 宿主生效。

### Agent 工具 `rss_reader`

支持 `list_sources`、`list_items`、`get_item`、`get_current_item`、`refresh_source`、`set_item_state`、`mark_all_read`。`list_items` 可按关键词过滤并筛选未读/收藏；标记已读和收藏会写入阅读器共用状态。`refresh_source` 会真正回源抓取一次（不是只清缓存），失败时直接报错；`mark_all_read` 可选传 `sourceId`，只标记该源。`get_current_item` 返回用户当前在面板里选中的文章，供 agent 做摘要、解释或翻译。

- 每条返回的条目都带稳定的 `itemKey`（由订阅源与条目标识生成，格式 `v2:["源id","条目id"]`），同一条目出现在两个源时状态互不影响。
- `set_item_state` 必须传 `itemKey`（不要再传裸 `itemId`）；`refresh_source` 必须传 `sourceId`，刷新失败会直接报错而不是返回空列表；`get_item` 需要 `sourceId`，避免同 ID 条目歧义。
- 无订阅源时 `list_items` 返回空列表而非报错。

### 包文件

- `package.json`、`cordis.patch.yml`：DSH 插件包和 profile 注入配置。
- `index.js`：Host 侧 API、共享数据、agent 工具注册。
- `client.js`：DSH 侧栏入口。
- `lib/parse-feed.cjs`：基于 `xml2js` 的 RSS/Atom 解析器。

## 设置页面

点击顶栏 **⚙ 设置** 打开设置面板。面板目前有两个标签页：

| 标签 | 内容 |
|---|---|
| **订阅源** | 查看、切换和删除已有源；添加 RSSHub、GitHub Trending、HelloGitHub 或普通 RSS/Atom 源。添加后会自动切换到新源；普通 RSS 地址必须指向公网 HTTP/HTTPS（本机、内网、localhost 会被拒绝），RSSHub 类型仍可连本机 RSSHub |
| **后端** | RSSHub 地址、上游代理（HTTP / SOCKS5）、缓存时长、GitHub token、正文翻译服务与语言配置，以及服务状态 |

阅读区上方的 **Aa** 控件用于调整内容字号（正文与 README）、左栏字号（订阅源与条目列表两列）、行距和版心；左侧两列还有最小宽度限制，拖到下限后不再继续收窄。主题按钮独立控制浅色/深色主题。阅读显示模式保存在当前浏览器。后端设置保存后即时生效并清理相关缓存；修改独立服务端口需要重启服务。

> 代理测试优先查询出口 IP；若 IP 回显服务被网络策略拒绝，会改用 Hacker News RSS 验证代理连通性，并提示「出口 IP 查询受限」。支持两类代理：
>
> - **HTTP 代理**：`http://127.0.0.1:7890`、`http://proxy.example.com:8080`、带认证的 `http://用户名:密码@proxy.example.com:8080`（Basic 认证）。HTTP 目标以绝对 URI 形式转发，HTTPS 目标使用 HTTP CONNECT 隧道。不支持 `https://` 形式的代理地址（即与代理之间本身走 TLS）。
> - **SOCKS5 代理**：`socks5://127.0.0.1:7890`、带认证的 `socks5://用户名:密码@host:port`（RFC 1929 用户名/密码认证）。HTTP 和 HTTPS 目标都走 SOCKS5 隧道，HTTPS 的 TLS 由阅读器在隧道内自行完成。不支持 `socks5h://` 写法，也不支持 SOCKS4 / SOCKS4a。
>
> 本机地址（`localhost`、`127.0.0.1`、`::1`）自动直连，不走代理。代理凭据会保存在后端配置中，界面只显示不含用户名和密码的地址提示；清空代理请点「清除代理」。设置中的「测试代理」会通过当前输入或已保存的代理查询出口 IP；若回显服务返回 403，会用 Hacker News RSS 做连通性兜底。此设置不代理 AI 正文翻译服务请求。
>
> **国内源直连**：默认开启。中国大陆的订阅源（按解析出的 IP 归属或已知国内域名判断）会绕过代理直连，避免国内流量绕道海外代理造成的延迟；国外源仍走代理。此开关只影响 RSS 抓取，不影响翻译/AI 接口，也不削弱 SSRF 防护（直连同样固定到校验过的 IP）。在 ⚙ → 后端 → 上游代理 里可关闭（关掉后所有公网源都走代理）。IP 归属表来自 APNIC 公开数据，见 `cn-ip-ranges.json`。
>
> **失败降级直连**：默认开启。当代理在建连/TLS 阶段失败（如连接被断、超时、重置）时，自动改用直连重试一次——有些站点（如 `www.bbc.com`）经代理无法建立 TLS，但直连完全正常。仅对连接类错误降级，HTTP 状态码错误与 SSRF 拒绝不会重试；可在 ⚙ → 后端 里关闭。

### 代理与 SSRF 防护

用户可控的抓取目标（普通 RSS 源、RSSHub 以外的公网地址、文章原文链接、Hacker News API 及其重定向）都按「公网目标」处理：后端先在**本机**解析域名，要求所有解析结果都是公网地址，然后把连接**固定到校验过的 IP**，每一跳重定向都重新校验。走代理时同样如此：

- **SOCKS5**：以 ATYP IPv4/IPv6 把校验过的 IP 交给代理，不再发送域名（即 `socks5` 而非 `socks5h` 语义）；HTTPS 的 SNI 与证书校验仍使用原域名。
- **HTTP 代理**：HTTPS 目标发送 `CONNECT <IP>:443`；HTTP 目标也改用 `CONNECT <IP>:80` 隧道，在隧道内发送带原 `Host` 头的请求（绝对 URI 形式会让代理按 RFC 用 IP 改写 `Host`，破坏虚拟主机）。

剩余限制与风险：

- 用户目标的域名必须能被**本机 DNS** 正确解析。若本机 DNS 被污染、只能由代理解析，或使用了 Clash 等工具的 fake-IP 模式（返回 `198.18.0.0/15` 这类非公网地址），这些源会被拒绝或连到错误的 IP；此时请修正本机 DNS（例如让系统 DNS 走 DoH/代理的真实解析）。
- 部分 HTTP 代理（例如 Squid 默认配置）只允许 `CONNECT` 到 443 端口，经这类代理抓取 `http://` 源会失败（报「代理 CONNECT 失败」）；可改用 HTTPS 源地址或 SOCKS5 代理。
- 只使用第一个通过校验的解析结果，不在多个地址之间重试。
- 内置的固定公网端点（GitHub Trending / API / raw、HelloGitHub、百度鉴权、出口 IP 查询）不是用户输入，仍把域名交给代理解析。
- 用户自己配置的 RSSHub 地址可以是本机或内网地址（这是该选项的用途），不受上述限制；代理服务器本身也被视为可信。

## 添加源

### 方式一：页面里加（推荐）

点击左侧「添加订阅源」或 **⚙ → 订阅源**，选择源类型并填写所需信息，再点「添加并切换」。普通 RSS/Atom 源填写完整 HTTP/HTTPS feed 地址；RSSHub 源填写路由路径。

**OPML 导入导出 / 网址发现**：⚙ → 订阅源 标签页顶部有「导出 OPML」「导入 OPML」和「网址发现」。导入支持标准 OPML 2.0（保留分类、按 URL 去重、自动校验公网地址）；导出把 RSS 源按分类写成 OPML。网址发现输入一个网站地址，会读取页面的 `<link rel=alternate>` 并探测常见 feed 路径，找到的源可一键订阅。

**订阅源目录（约 3.9 万条，本地搜索）**：打开 **⚙ → 订阅源目录** 标签页，即可搜索内置的公开 feed 目录（详见 [CATALOG-ATTRIBUTION.md](CATALOG-ATTRIBUTION.md)）。可按名称/关键词搜索（支持中文与单字错字容忍）、按语言或分类筛选，结果分页显示、一键订阅/取消订阅。搜索完全在后端本地内存完成，不联网、不依赖任何第三方服务。目录数据随包发布在 [feed-catalog.json](feed-catalog.json)，可用 `node tools/build-feed-catalog.cjs <seed.json>` 重新生成。

源列表保存在后端数据目录，重启后仍在。设置页中的源列表可以切换或删除订阅源；左侧栏源项旁的删除按钮也可使用。删除所有源后，阅读器会保留空列表并显示添加引导，不会在重启时自动恢复默认源。

### 方式二：直接编辑数据目录里的 `sources.json`

（独立模式为 `data/sources.json`，插件模式为 `~/.pandora-rss-reader/sources.json`；文件不存在时后端使用包内的 `sources.default.json`，复制一份过去再改即可。）

```json
{
  "id": "my-feed",
  "name": "我的订阅",
  "type": "rss",
  "url": "https://example.com/feed.xml",
  "icon": "M",
  "color": "#5566e8"
}
```

改完重启后端生效。

### 源类型

设置页添加源时可选的类型，分两类：

**本项目自带的特色源**（作者自己写的抓取，不依赖第三方服务）

| type | 说明 | 填什么 |
|---|---|---|
| `github` | 后端直接抓 `github.com/trending` 并解析（**不需要 token**） | `/trending?since=daily`、`/trending?since=weekly`、`/trending/python?since=daily` |
| `hellogithub` | **直连 HelloGitHub 官网**，从页面 `__NEXT_DATA__` 取月刊数据（**不依赖 RSSHub**），带项目截图和中英描述 | 留空自动抓最近 3 期，或填期号如 `128,127` |
| `hellogithub-home` | **直连官方 API** `api.hellogithub.com/v1/` 取开源精选（**不依赖 RSSHub**），带作者头像、点击/评论数、语言和中英简介 | 留空取 2 页（40 个），或配置 `pages` |

**通用源**

| type | 说明 | 填什么 |
|---|---|---|
| `rsshub` | 可选地代理本机 RSSHub 路由 | 已安装 RSSHub 时填 `/hckrnews/10` 等；不需要 RSSHub 时选 `rss` 类型直连公开 feed |
| `rss` | 任意 RSS 2.0 / Atom 地址 | 完整 URL，如 `https://hellogithub.com/rss` |

> 「HelloGitHub 月刊」用 `hellogithub` 类型、「HelloGitHub 开源精选」用 `hellogithub-home` 类型，
> 两者都**不再经过 RSSHub**，所以本机 RSSHub 服务挂了也能打开。
> 官网也抓不到时会回落显示 [fallback-hellogithub.json](fallback-hellogithub.json) 内置的第 128 期快照。
>
> 项目截图来自 `img.hellogithub.com`（注意不是 `hellogithub.com`），第 128 期 41 个项目里 35 个有截图，
> 其余 6 个官网本身就没上传图，页面会自动隐藏图片位而不是显示破图。

后端对每个源缓存 5 分钟（可在 **⚙ → 后端** 里改），顶栏 `⟳` 会强制刷新。

## GitHub 条目直读项目 README

GitHub 趋势榜这类条目，阅读区不再显示「内容速览」那套自动拼装的摘要，而是**直接抓项目自己的 README**：

- 后端 `GET /api/readme?owner=&repo=&file=` 先去 GitHub API 问默认分支，再依次尝试
  `README.md / readme.md / README.markdown / README.rst / README.txt / README`；
  传 `file` 时按该路径取（支持子目录，如 `docs/USAGE.md`，遍历路径会被拒绝）
- 拿到 Markdown 后由前端用 **marked 18.4.0（GFM，与 GitHub 同语法）** 渲染，
  再经 **DOMPurify 3.5.1** 清洗：标题、段落、粗斜体、行内代码、围栏代码块、引用、
  有序/无序列表、表格、任务列表、分割线、链接和图片都支持
- **README 里内嵌的 HTML 也能渲染**：`<div align="center">`、`<table>`、`<img>`、`<picture>`、
  `<details>` 等标签由 marked 保留、DOMPurify 按白名单清洗；危险属性与协议被剥离
- **相对路径图片会自动改写**成 `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/<path>`，
  否则 README 里的 `./images/logo.png` 全是破图
- **相对文档链接在阅读器内打开**：指向 `.md/.markdown/.rst/.txt` 的相对链接（含裸文件名如
  `README.zh.md`、子目录路径如 `docs/USAGE.md`）会被改造成内部链接，点击后在阅读器里加载该文件，
  不跳转外部浏览器——这样 README 自带的中文版/其它语言版可以直接读和翻译。其余相对链接
  补全为仓库 `blob` 地址后新标签打开
- 安全：渲染结果一律过 DOMPurify，`<script>`、`onerror`/`onload`/`onclick` 等事件属性、
  `javascript:` 协议、`<iframe>`/`<svg onload>` 等都会被剥离（已在真实浏览器中逐项实测）；
  服务端 CSP 另限制外部脚本与对象加载
- README 在服务端内存里缓存 30 分钟，前端还会在本次会话里再缓存一份，来回切条目不会重复请求
- 抓不到 README 时显示提示和一个「去 GitHub 查看 ↗」链接，不会白屏
- `.rst` / 无扩展名这类非 Markdown 的 README 会按等宽预格式文本显示，不做 Markdown 解析

## 译文（术语表）

GitHub 趋势榜的仓库描述由后端的**术语表**（包内默认值 [glossary.default.json](glossary.default.json)，加上数据目录里用户补充的 `glossary.json`）提供中文，并随返回数据一起下发
（字段 `descZh`）。这样翻译能跟着榜单走 —— 前端写死字典永远追不上每天都在变的热门榜。

- 后端在 `fetchSource()` 里用 `applyGlossary()` 给每条项目补上 `descZh`，`/api/feed` 一并返回
- `GET /api/glossary` 查看全部词条，`POST /api/glossary` 传入 `{"仓库名": "中文描述"}` 批量补充
  （会落盘、并清掉内存缓存让下次请求立即生效）
- 顶栏有个译文状态徽标：全都有译文显示绿色的「译文完整 N 条」，有缺失显示橙色的「N 条待翻译」
- `中文` 模式下若某条确实没有译文，会显示原文并标一行「暂无中文译文」，不会假装已翻译

## 结构化内容（HelloGitHub 月刊等）

有些源的一篇条目本身就是一整期内容（比如 HelloGitHub 月刊，一期 40 多个项目）。
后端把它解析成结构化数据（`sections` → `projects`），阅读区用 **JS masonry 瀑布流**呈现：
按容器宽度分成 1–3 列，每个项目依次落到当前最短的列，高度随内容自然变化，
带**项目截图**、序号、项目名、Stars / Forks / Watch、中文简介和英文原文，**不再按语言分组**。
窗口缩放 / 拖动分割线 / 展开目录时会重排列数。`hellogithub` 类型源直接提供官网的项目截图和中英描述。

**单个项目的跳转**：项目名本身就是可点链接（带 `↗`），点条目空白处也会打开对应仓库，指向该期数据里真实的 GitHub 地址。
不再放重复的「在 GitHub 打开」按钮；阅读区顶部工具条保留一个「打开本期原文 ↗」指向整期页面。

**顶部固定工具条**：阅读区最上方有一条 `position:sticky` 的工具条，滚动长文时一直可见。
左侧是三个操作按钮（打开本期原文 / 收藏 / 复制标题），**右上角是「目录」文字按钮**。
切到逐项浏览时，按钮会自动变成「在 GitHub 打开 ↗」「复制项目名」，链接指向当前项目。

工具条会按阅读区宽度自适应（用 `ResizeObserver` 监听，缩放窗口或展开目录面板都会重算）：
≥520px 显示完整文案，<520px 缩成「打开 ↗ / 收藏 / 复制」，<330px 只留图标 `↗ ☆ ⧉`，
目录按钮始终固定在最右、不会被挤出。窗口 ≤760px 时顶栏也会自动精简（隐藏搜索框、状态徽标、
语言版本快切与重复的 `Aa`；语言版本在阅读工具栏切换，`Aa` 仍可打开阅读设置），避免缩放后按钮互相挤压。

**本期目录**：点阅读区右上角的「目录」打开右侧目录。目录是**并排面板**（正文自动让出空间，不遮挡），
左缘有可拖的宽度条（双击复位、宽度会记住）。
里面直接列出本期全部项目名称（带序号），**不写语言分组**；点任一项目名会滚动到对应卡片并高亮，
在逐项浏览模式下则直接切到该项目。

**逐项浏览**：卡片视图右上角有 `本期卡片 / 逐项浏览 41 个` 切换。切到「逐项浏览」后，左侧列表会展开成 41 个独立项目条目
（可搜索、按 Stars 排序、按语言筛选），点任一条阅读区显示该项目的详情，项目标题本身即可跳转；
`j` / `k` 可在项目间切换，左上角「← 返回分组视图」可退回整期视图。

其它普通 RSS 条目仍按原来的正文段落渲染，目录也保留通用的大纲条目。

## GitHub token 怎么配

**推荐在 ⚙ → 后端 里直接填**，保存后立即生效（会写进数据目录的 `config.json` 并清缓存），不用手改文件。

分两个地方，用途不同，**都可以不配**：

### 1. 本阅读器：数据目录 `config.json` 的 `githubToken`

在 **⚙ → 后端 → GitHub token** 粘贴即可（也可以手动改数据目录里的 `config.json` 后重启；字段说明见 [config.example.json](config.example.json)，不要把 token 写进这个示例文件）。
设置页里已配置时只显示末四位掩码，输入框留空表示不修改，另有「清除 token」按钮。

填上后，后端抓 GitHub Trending 页面时会带 `Authorization: Bearer <token>`，避免匿名请求被限流；
也为以后接 GitHub API（补全 topics / license / 贡献者）留好入口。**留空也能正常看趋势榜**，因为
`github` 类型的源直接解析网页，不走 API。

- 生成：GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained token**
- 权限：Public Repositories 只读即可，**不要勾任何写权限**
- 保存后 `/api/health` 的 `hasToken` 会变成 `true`

### 2. RSSHub 的 `GITHUB_ACCESS_TOKEN`（可选）

只有你想用 RSSHub 的 `/github/trending/daily/any` 这条**路由**时才需要。本阅读器已经内置了
`github` 类型源，所以通常不必配。若确实要配：

1. 找到这台机器上 RSSHub 的运行目录（本机实例在 `http://127.0.0.1:1200`）
2. 在其 `.env`（或 docker-compose / 系统环境变量）里加一行：
   ```
   GITHUB_ACCESS_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx
   ```
3. 重启 RSSHub
4. 验证：浏览器打开 `http://127.0.0.1:1200/github/trending/daily/any`，返回正常 RSS 即成功
   （未配置时会返回 503：`GitHub trending RSS is disabled due to the lack of relevant config`）
5. 回到阅读器，添加一个 `rsshub` 类型源，路径填 `/github/trending/daily/any`

> token 只保存在本机，**不要**贴到聊天、截图或任何公开地方。

## 界面与阅读路径

宽屏使用源列表、条目列表和阅读区三栏布局，并可拖动调整分栏；窄屏在列表与阅读区之间切换。左侧栏提供「全部」「收藏」「未读」视图，收藏和未读视图汇总各订阅源。顶栏提供刷新、搜索和「全部标为已读」（只作用于**当前列表**：当前源或收藏/未读视图，叠加当前搜索词与逐项浏览筛选；按钮悬停提示会显示具体范围和未读数，没有未读时置灰）；阅读工具栏包含打开原文、收藏、翻译正文及 DSH 模式下的 AI 总结等操作。显示语言模式、主题和阅读排版偏好保存在当前浏览器。点击左侧「添加订阅源」或设置中的订阅源标签可以添加源。DSH 模式下，阅读器可把当前文章同步给 `rss_reader` 工具，并从面板打开当前 AI 对话；独立运行模式不提供 DSH 对话功能。GitHub 条目显示仓库 README；普通 RSS/Atom 条目显示来源摘要。Hacker News RSS 的 `description` 只有 Comments 链接，因此阅读器会通过 HN API 取故事网址、作者、分数和讨论数，再尝试提取原文网页正文；若来源不可抓取，会提供原文和 HN 讨论链接。

收藏与已读状态两种模式都通过 `/api/reading-state/*` 写到后端数据目录（独立模式为 `data/reading-state.json`，DSH 插件版为 `~/.pandora-rss-reader/`），因此重启进程后仍在、且能与 agent 共用。只有以 `file://` 直接打开页面（后端未启动）时才退回浏览器本地存储。

**专注阅读（顶栏 `▣`）**：不只是隐藏阅读器自己的侧栏，而是调用浏览器 Fullscreen API
让页面**真正全屏、覆盖整个工作台**，同时把 `#app` 用 `position:fixed; inset:0` 铺满整个视口、
隐藏顶栏与状态栏，只留阅读区和顶部固定工具条。工具条右侧会出现「退出专注 ✕」（窄屏缩成 `✕`），
按 `Esc` 或用浏览器自带的退出全屏也会自动同步状态。若页面嵌在 iframe 里、Fullscreen API 被环境
禁止，仍会以 CSS 覆盖当前视口，并给出提示。

> 说明：`双语 / 中文` 的中文译文来自内置字典（目前覆盖 GitHub Trending 常见仓库）。
> 其它源的条目没有译文时会回退显示原文，并在阅读区标注「该源暂无中文译文」。
> 完整正文可通过设置中的「AI 正文翻译」选择 OpenAI 兼容 Chat Completions、百度机器翻译、DeepL 或 Google Cloud Translation，再点阅读工具栏的「翻译正文」。OpenAI 方式填写 API 地址、模型和 API Key；百度方式填写 API Key 与 Secret Key，后端获取并缓存 Access Token，按百度接口 6000 字节限制切段；DeepL 方式填写 API Key 并选择 Free 或 Pro 套餐；Google Cloud Translation 方式填写启用 Cloud Translation API 的项目 API Key。源语言和目标语言可在设置中选择，默认自动检测并翻译为简体中文；阅读工具栏可选择翻译引擎，选择会保存为默认引擎。点「翻译正文」会先查本地缓存，命中时直接打开，不重复请求服务商；换引擎会保存为另一译本。切换到已保存译本只影响当前文章的显示，不会更改全局默认引擎。右侧面板按「引擎 · 目标语言」列出译本，选中后可查看模型与生成时间；目标语言在设置中切换。点「打开已有译本」只读本地译本，未找到时会提示选择引擎并翻译。每次操作最多翻译 30000 字符。
>
> 文件保存在数据目录的 `translations/` 下，按「文章标题与文章标识哈希 / 原文版本哈希 / 目标语言 / 引擎与模型」分组；文件内容保留来源语言、目标语言、模型、生成时间和缓存键。目录内文件名便于浏览，缓存键仍负责精确区分服务配置与译文，旧的哈希文件会在读取时继续兼容。

## 缓存（新打开不用重新加载）

一共三层，**越靠前越先命中**：

| 层 | 位置 | 作用 |
|---|---|---|
| 浏览器本地缓存 | `localStorage` 的 `rr_feed_<源id>` | 打开页面**立刻**渲染上次看到的内容（顶栏显示「本地缓存 · X 分钟前 · 后台更新中」），然后再静默请求最新数据覆盖；后端临时挂了也能正常看 |
| Host 磁盘缓存 | 独立版为 `data/cache/<源id>.json`；DSH 版为 `~/.pandora-rss-reader/cache/` | 每个源抓取成功后落盘，带时间戳；进程重启后仍可在 TTL 内命中 |
| 服务端内存缓存 | 进程内 `Map` | 同一进程内最快命中 |

- 缓存时长默认 5 分钟，可在 **⚙ → 后端** 改（1–1440 分钟）。
- 网络抓取失败时：优先返回磁盘/内存里的旧数据并标注 `stale`，同时**30 秒后后台自动重试**，用户不用干等重试超时。独立版和 DSH 插件版都会重试；插件卸载时通过 `cancelBackgroundRefreshes()` 清理计时器，后台重试补上的数据会在下次请求时命中缓存。
- GitHub 趋势榜还额外有 [fallback-github.json](fallback-github.json) 内置快照：首次抓取就失败时也会立刻有内容，不会 502 白屏。
- 顶栏 `⟳` 强制刷新（跳过缓存）；**⚙ → 后端** 保存配置或删除源时会清掉对应磁盘缓存。
- `/api/health` 里的 `cacheFiles` 可以看到当前落盘了几份缓存。

## 离线兜底

独立运行版若后端没启动（或直接用 `file://` 打开页面），页面会先从浏览器本地缓存渲染；连缓存都没有时显示内置的
14 条 GitHub Trending 快照。DSH 插件版通过宿主提供路由，不需要另启动 RSS 后台。

## 许可

本项目采用**个人使用许可**：允许个人 / 家庭设备范围内免费使用与运行，
**允许公开分发**（复制、发布、分享未修改的完整副本，含代码托管平台、容器镜像、
应用商店）；**禁止任何商业使用**（含收费产品、SaaS、付费内部工具、转售、
商业广告变现等）。分发副本或修改版时须附带 [LICENSE](LICENSE) 全文。

本软件依赖的第三方组件（marked、DOMPurify、xml2js）仍适用其各自的开源许可证，
您就这些组件本身享有的权利不受本许可限制。需要商业授权请联系版权人。

## 文件

| 文件 | 作用 |
|---|---|
| `server.cjs` | 独立模式入口与后端装配：按数据目录创建一个阅读器实例并导出其 API（`module.exports` 供 `index.js` 与 agent 工具使用）；直接运行时启动独立 HTTP 服务 |
| `lib/data-files.cjs` | 数据目录布局、JSON 读写、旧版根目录数据迁移到 `data/` |
| `lib/config.cjs` | 配置存储（默认值 ← `config.example.json` ← 数据目录 `config.json`）与设置接口 |
| `lib/net/ssrf.cjs` / `lib/net/proxy.cjs` / `lib/net/request.cjs` / `lib/net/proxy-test.cjs` | 公网地址校验与 DNS 固定、HTTP CONNECT / SOCKS5 隧道、出站 HTTP 客户端（大小 / 超时 / 重定向 / 重试 / 代理）、代理测试 |
| `lib/feed-parse.cjs` / `lib/fetchers.cjs` / `lib/article.cjs` | RSS/Atom 解析入口、GitHub Trending / HelloGitHub / Hacker News 抓取、正文抽取 |
| `lib/sources.cjs` / `lib/cache.cjs` / `lib/glossary.cjs` / `lib/readme.cjs` | 订阅源管理与加载（去重、TTL、过期兜底、后台重试）、磁盘缓存、术语表、README 获取 |
| `lib/reading-state.cjs` / `lib/translate.cjs` | 已读 / 收藏状态与当前文章、翻译引擎与译文缓存 |
| `lib/opml.cjs` / `lib/feed-discovery.cjs` | OPML 2.0 导入导出（分类还原/去重/公网校验）、按网址探测 RSS（link 标签 + 常见路径） |
| `lib/presets.cjs` | 8 套场景预设（主题→目录分类映射、中文优先批量订阅） |
| `lib/cms-cards.cjs` | 从网页 JSON-LD ItemList 提取信息流卡片（无 RSS 网站的信息流补充） |
| `lib/catalog.cjs` / `lib/net/cn-ip.cjs` / `lib/net/decode.cjs` | 大目录本地搜索、国内 IP 归属（代理分流）、按真实 charset 解码响应（GBK 等） |
| `lib/standalone-server.cjs` | 独立模式 HTTP 服务：本机同源准入、静态文件、共享路由表 |
| `config.example.json` | 配置字段示例与包内默认值（端口、RSSHub 地址、代理、token、翻译服务、缓存时长）；**不含密钥，运行时不会写入** |
| `sources.default.json` | 包内默认订阅源（发布版为空数组，不带预置源）；用户的源列表保存在数据目录的 `sources.json` |
| `glossary.default.json` | 包内仓库中文译名词表；`POST /api/glossary` 补充的条目保存在数据目录的 `glossary.json`，与默认词表合并 |
| `data/` | 独立模式的数据目录（`config.json`、`sources.json`、`glossary.json`、`reading-state.json`、`cache/`、`translations/`），已被 `.gitignore` 忽略，可用 `PANDORA_RSS_DATA_DIR` 改位置 |
| `fallback-github.json` | GitHub 趋势榜内置快照，首次抓取失败时的兜底 |
| `fallback-hellogithub.json` | HelloGitHub 第 128 期内置快照（11 组 41 项目，含截图/中英描述），官网抓不到时的兜底 |
| `public/index.html` | 前端页面（CSS 由 `build-frontend.cjs` 从 `frontend.css` 注入） |
| `public/app.js` | 前端逻辑（由 `src/*.js` 按编号拼接生成，改代码请改 `src/` 后跑 `npm run build`） |
| `src/*.js` | 前端逻辑源：按职责分成 19 个编号片段（入口 / API / 列表 / 阅读器 / 翻译 / 设置 …），共享同一个 IIFE 作用域 |
| `public/vendor/marked.umd.js` | Markdown 渲染引擎（marked 18.4.0，UMD，浏览器全局 `window.marked`）；与 `node_modules/marked` 字节一致，由 audit 校验 |
| `public/vendor/purify.min.js` | HTML 清洗（DOMPurify 3.5.1，浏览器全局 `window.DOMPurify`）；与 `node_modules/dompurify` 字节一致，由 audit 校验 |
| `start.cmd` | Windows 一键启动 |
| `build-frontend.cjs` / `frontend-template.html` | 前端构建源，改 CSS 后重新 `node build-frontend.cjs` |
| `frontend.css` | 前端样式源（构建时内联进 `public/index.html`） |
| `lib/parse-feed.cjs` | 基于 `xml2js` 的 RSS/Atom 解析器 |
| `lib/routes.cjs` | 共享 API 路由表：独立模式（`server.cjs`）与插件模式（`index.js`）在各自的鉴权之后挂载同一张表 |
| `lib/http-util.cjs` | 共享响应 / 请求体工具（统一的 CSP 头；请求体不是合法 JSON 对象时统一返回 400，超过 1 MiB 返回 413） |
| `docs/content-rendering-rules.md` | 内容识别与渲染规则（正文抽取、contentPlan 优先级、README 链接处理、渲染引擎、安全规则） |
| `test-fixes.cjs` | 回归检查：状态键按源隔离、标记状态、删除源、RSS 本机地址拒绝。运行 `node test-fixes.cjs` |
| `test-http.cjs` | 独立服务接口集成测试（需先启动 `node server.cjs`） |
| `test-plugin.mjs` | 插件宿主胶水单测（`isLoopback` 等） |
| `test-ui.cjs` | 前端契约冒烟测试 |
| `pnpm-lock.yaml` / `package-lock.json` | 依赖锁文件；干净环境用 `pnpm install --frozen-lockfile` 或 `npm ci` 复现（CI 使用 `npm ci`） |
| `test/*.test.cjs` | `node:test` 入口：每个旧检查脚本在独立进程里运行。`npm test`（单元）、`npm run test:http` / `test:plugin` / `test:ui`、`npm run test:all`、`npm run lint` |
| `.github/workflows/ci.yml` | CI：Node 20 / 22 上执行 `npm ci`、lint 与全部测试 |
| `audit.cjs` | 全量自检：静态检查前端 id/函数引用、vendor 完整性、构建号一致性、lockfile 覆盖，并逐个请求正在运行的 Host 接口。运行 `node audit.cjs`（可用 `RSS_AUDIT_BASE` 指定面板地址） |
| `LICENSE` | 许可协议：个人使用与公开分发允许，商业使用禁止 |
| `CHANGELOG.md` | 版本变更记录 |
