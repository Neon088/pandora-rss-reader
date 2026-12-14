# Changelog

## Unreleased — 2026-12-15

### P2：浏览器扩展（一键订阅当前页面）
- 新增 `browser-extension/`：Chrome Manifest V3 扩展，支持右键菜单、工具栏按钮、页面悬浮按钮三种触发方式。
- 智能探测：先调 `/api/discover` 找 RSS feed，失败则回退 `/api/cms/cards` 提取 JSON-LD 卡片。
- content.js 自动检测页面是否有可订阅内容（RSS link 标签或 JSON-LD ItemList），有则注入 📡 订阅按钮。
- background.js 处理消息并调用 Pandora RSS API，显示桌面通知告知结果。
- 含 README 安装说明和图标生成脚本。

### P1：PWA + 离线优先
- 新增 `public/manifest.json`：应用名称、图标、主题色配置。
- 新增 `public/sw.js` (Service Worker)：静态资源 cache-first、API network-first + cache fallback、旧缓存自动清理。
- app.js 注册 Service Worker；standalone-server 路由新增 manifest.json 和 sw.js。
- 用户可"安装"到桌面/手机主屏，断网后仍能阅读已加载文章。

### P0：Fever API 兼容

### 修复：国外源（纽约时报/BBC）正文抓取卡死
- 根因：本机 DNS 对国外域名返回被污染的公网假 IP（cn.nytimes.com→128.242.245.244），SSRF pinning 把这个假 IP 交给代理 CONNECT，代理连不上导致 TLS 握手挂死 8s+；curl 让代理自己解析域名则 858ms 成功。
- 修复：走代理时 CONNECT 目标改为**域名**（HTTP CONNECT / SOCKS5 ATYP DOMAINNAME / HTTP 隧道），让可信代理在自己的网络里解析真实地址；本机 `assertPublicHttpTarget` 的公网校验仍保留，内网/rebinding 域名依旧被拒（SSRF 核心保护不丢）。
- 实测：纽约时报正文 4.2s/580 字、BBC 1.8s/1899 字，均 Readability 提取正常。
- 更新 `test-proxy.cjs` / `test-fixes.cjs` 的 CONNECT 目标断言（IP→域名），新增 `test/proxy-hostname.test.cjs`（2 项）。

### 融合第六步：CMS 卡片抽取（JSON-LD 小块）

### 融合第六步：CMS 卡片抽取（JSON-LD 小块）
- 新增 `lib/cms-cards.cjs`：从网页 `<script type="application/ld+json">` 里找 schema.org ItemList，规范化成 info-flow 卡片（标题/链接/图片/日期/作者/摘要），相对 URL 绝对化、按 URL 去重；纯解析、不执行远端代码、自行实现不复制 AGPL 代码。
- 后端路由 `api/cms/cards?url=`（复用 requestPublic + SSRF 防护）；reader 新增 `extractSiteCards`。
- 「网址发现」旁新增「抓卡片」按钮：没有 RSS 的网站也能提取结构化信息流，卡片可点开原文。
- 新增 `test/cms-cards.test.cjs`（5 项）。端到端实测 BBC 中文频道页提取出 42 张卡片。

### 融合第五步：场景预设（8 套主题）

### 融合第五步：场景预设（8 套主题）
- 新增 `lib/presets.cjs`：8 个场景（中国资讯/全球视野/财经商业/科技数码/AI 前沿/科学知识/深度人文/文体生活）映射到目录分类；`feedsForPreset()` 从目录按分类取源，中文优先、去重、每分类限量，返回可订阅条目。
- 后端路由 `api/presets`、`api/presets/feeds`；reader 新增 `listPresets` / `getPresetFeeds`。
- 订阅源目录标签页顶部新增场景卡片，点选后列出该场景精选源，可一键订阅。
- 新增 `test/presets.test.cjs`（5 项）。端到端实测 8 场景均加载、AI 前沿返回中文 AI 源。

### 融合第四步：OPML 导入导出 + feed 发现

### 融合第四步：OPML 导入导出 + feed 发现
- 新增 `lib/opml.cjs`（自行实现，linkedom DOMParser 解析）：OPML 2.0 导入（嵌套 outline 还原为分类、按 URL 去重、按公网/凭据规则校验）与导出（按分类分组，跳过无通用 feed 地址的 GitHub/RSSHub 伪源）。
- 新增 `lib/feed-discovery.cjs`：输入网址，读 `<link rel=alternate>` + 探测常见 feed 路径（/feed、/rss、/atom.xml…），SSRF 防护复用 requestPublic；RSSHub 规则只当声明不执行。
- 后端路由 `api/opml/export`、`api/opml/import`、`api/discover`；reader 新增 `exportOpml` / `importOpmlFeeds` / `discoverFeeds`。
- 设置页「订阅源」标签新增「导出 OPML」「导入 OPML」「网址发现」三个入口，发现结果可一键订阅。
- 新增 `test/opml.test.cjs`（5 项）、`test/feed-discovery.test.cjs`（4 项）。端到端实测：导出有效 OPML、导入带分类的源、从阮一峰博客发现 feed 均成功。

### 融合第三步：Readability 全文抽取升级

### 融合第三步：Readability 全文抽取升级
- `lib/article.cjs` 新增 `extractWithReadability()`：用 `@mozilla/readability` 0.6.0 + `linkedom` 0.18.13 在 Node 里精确提取正文，替换正则提取器混入的导航/页脚/分享栏垃圾；输出经现有标签白名单清洗、图片相对地址绝对化。失败自动回退旧正则提取器。
- `fetchArticleText` 优先用 Readability，返回值带 `extractor` 字段（readability/regex）。同时修复旧阈值 bug：Readability 抽出的干净短正文（图注/快讯）不再被"字数<80 且标记<400"的门槛误杀。
- 依赖：新增 `@mozilla/readability@0.6.0`、`linkedom@0.18.13`（npm 重排了 node_modules，顺带消除了 pnpm 符号链接丢失隐患）。
- 实测：新华社「近镜头」文章正文从混入"字体/分享到/新华网>"，变为纯净正文。
- 新增 `test/readability.test.cjs`（6 项）。

### 修复：GBK 网页正文乱码（满屏 □）

### 修复：GBK 网页正文乱码（满屏 □）
- 根因：`lib/net/request.cjs` 无条件 `res.setEncoding('utf8')`，把 GBK/GB2312 网页（如新华社 news.cn）按 UTF-8 解码，中文全变成替换字符 U+FFFD。
- 新增 `lib/net/decode.cjs`：先按 Content-Encoding 解压（gzip/deflate/br），再按 HTTP Content-Type 或 HTML `<meta charset>` 识别真实编码，用 Node 内置 TextDecoder 解码（gbk/gb2312/gb18030/big5/shift_jis 等，零新依赖）。request.cjs 改为收集原始 Buffer 后交给 decodeBody。
- 实测：新华社「近镜头」文章从满屏 `□` 变为正确中文正文（218ms、312 字、无 FFFD）。
- 新增 `test/decode.test.cjs`（6 项，含本地 HTTP 服务器返回 GBK 的端到端验证）。

### 配置：代理失败自动降级直连

### 配置：代理失败自动降级直连
- 新增 `fallbackDirect` 配置（默认开）：RSS 抓取在代理发生连接级失败（TLS 断连/超时/重置）时，自动用直连重试一次。解决 `www.bbc.com` 这类"代理节点无法建 TLS、但直连正常"的站点。仅对连接类错误降级，HTTP 状态错误与 SSRF 拒绝不重试；可在 ⚙ → 后端 关闭。
- 新增 `test/fallback-direct.test.cjs`（4 项）。
- 实测：开启时 BBC 全文抓取成功（4402 字节正文），关闭时报 TLS 断连错误。

### 国内源直连（代理分流）

### 修复：全文抓取卡在「正在从原文抓取全文…」
- `api()` 新增可选 `timeout`（AbortController），全文抓取传 20s 硬超时——宿主/后端不响应时不再无限转圈。
- `loadFullArticle()` 的失败回退：后端返回 message（如原文站 TLS 失败）时明确显示原因 + 「打开原文」链接，即使条目本身没有描述也不会留着 loading 占位。
- 新增 `test/full-article.test.cjs`（2 项，DOM-free 验证占位清除与超时中断）。

### 融合第二步：端侧本地推荐

### 融合第二步：端侧本地推荐
- 侧栏新增「推荐」视图：按已读/收藏文章的标题与描述建画像（中文 bigram + 英文词频），对汇总文章按 IDF 内容相似度 + 信源亲和度 + 新鲜度打分，再同源贪心打散防刷屏。
- 纯前端计算（内嵌 `public/app.js`），不联网、不上传阅读记录；阅读少于 5 篇的冷启动按最新排序。算法参考 NewsNook 的设计思路，代码自行实现（不复制其 AGPL 代码）。
- 新增 `test/recommend.test.cjs`（从 app.js 抽取函数块在 DOM-free 环境验证）。

### 国内源直连（代理分流）

### 国内源直连（代理分流）
- 新增 `directDomestic` 配置（默认开）：中国大陆的订阅源绕过上游代理直连，避免国内流量绕道海外代理的延迟；国外源仍走代理。仅影响 RSS 抓取（publicTarget），不影响翻译/AI 接口，不削弱 SSRF 防护（直连同样固定到校验过的 IP）。
- 判断依据：解析出的 IP 归属（内置 APNIC 中国 IPv4 区间表 `cn-ip-ranges.json`，二分查找，离线零依赖）+ 已知国内域名/`.cn` 后缀。
- 新增 `lib/net/cn-ip.cjs`、`tools/build-cn-ip-ranges.cjs`（构建期从 APNIC 生成区间表）、`test/cn-ip.test.cjs`、`test/domestic-route.test.cjs`。
- 设置页 ⚙ → 后端 → 上游代理 增加「国内源直连」开关。

### 精简设置页：移除旧的固定推荐源

### 精简设置页：移除旧的固定推荐源
- 删除 `recommended-sources.json`（12 条手工精选）及其 `api/recommended` 路由、`getRecommended` 方法与前端 `loadRecommended`/`renderRecommended`/`subscribeRecommended` 逻辑。
- 「推荐源」标签页更名为「订阅源目录」，只保留 3.9 万条可搜索目录；目录区新增自用的 `unsubscribeCatalogFeed`。

### 融合第一步：订阅源目录（约 3.9 万条 feed）+ 本地搜索
- 新增包内 `feed-catalog.json`（38,885 条公开 feed，含 62 个分类、中文专题、错字容忍别名），数据整理自 NewsNook 公开目录，各来源 CC0 / MIT / CC-BY 授权，详见 `CATALOG-ATTRIBUTION.md`（只复用数据，不复制其 AGPL 代码）。
- 新增 `lib/catalog.cjs`：独立实现的本地目录搜索（NFKC 归一化、前缀/包含打分、单字错字容忍、语言/分类过滤、分页），纯内存零网络。
- 新增后端路由 `api/catalog/search`、`api/catalog/stats`、`api/catalog/categories`；独立服务与 DSH 插件两种模式共享（server.cjs 导出的 reader 增加 `searchCatalog` / `getCatalogStats` / `getCatalogCategories`）。
- 设置页「推荐源」标签新增「订阅源目录」搜索区：关键词/语言/分类筛选、分页加载更多、一键订阅（统一按 `rss` 类型直连完整 feed URL，不依赖本机 RSSHub）。
- 新增 `tools/build-feed-catalog.cjs`（构建期从 seed.json 精简生成目录，不随包运行）与 `test/catalog.test.cjs`（8 项）。
- 顺带修复：迁移后 `node_modules` 顶层 `sax` / `xmlbuilder` 符号链接缺失导致 xml2js 加载失败；`test-data.cjs` 中两处过时断言（reader 方法列表缺 `summarizeArticle`、独立模式默认数据目录应为 `~/.pandora-rss-reader`）。

## 1.2.0 — 2026-12-08

### 代码审查修复集（6 个 patch 合并）
- **运行时数据不进 Git**：config/sources/glossary 从版本控制移除，改用 data/ 目录 + 包内默认值（config.example.json / sources.default.json / glossary.default.json）。防止 GitHub token、翻译 API Key、带凭据的代理地址被提交。旧版根目录数据首次启动自动复制到 data/。
- **SOCKS5 代理真实可用**：补全 RFC 1928/1929 隧道实现（ATYP IPv4/IPv6、用户名密码认证），固定已校验 IP，文档准确描述 HTTP vs SOCKS5 行为与限制。
- **SSRF 防护**：用户可控目标走代理时，本机解析并校验所有答案为公网 IP 后，把固定 IP 交给代理（SOCKS5 ATYP / HTTP CONNECT to IP:port），代理不再看到域名；每次重定向重新校验。
- **共享路由表**：server.cjs 与 index.js 各实现 ~30 条路由且已漂移；抽成 lib/routes.cjs + lib/http-util.cjs，两个入口在各自鉴权后挂载同一张表。
- **拆分 server.cjs**：~1900 行拆成 lib/ 下 17 个模块（data-files/config/net/feed-parse/fetchers/article/cache/sources/glossary/readme/reading-state/translate/routes/standalone-server），module.exports 不变。有状态模块改为绑定数据目录的工厂而非模块级单例。
- **测试基建**：node:test runner（test/*.test.cjs 包装既有检查脚本）、ESLint flat config、package-lock.json、GitHub Actions CI（Node 20/22）。
- **发布版无预置订阅源**：sources.default.json 为空数组；test-data 断言相应放宽为'必须是数组'。

## 1.1.1 — 2026-12-08

### 发布打磨
- 主目标调整为独立 Node Web 服务（README 章节顺序、package.json 描述、GitHub repo description 同步）；DSH 插件降为可选附加。
- 发布版 sources.json 置空（[]），不带预置订阅源；用户自行添加或从推荐源一键订阅。
- README 顶部新增六张实拍截图（docs/screenshots/）：空状态、阅读视图、添加订阅源、推荐源、浅色主题、目录面板。
- LICENSE 改为允许公开分发（未修改副本与修改版须附带协议全文），仍禁止商业使用。

## 1.1.0 — 2026-12-08

### 改名：RSSReader → Pandora RSS Reader

项目更名为 **Pandora RSS Reader**，技术标识符同步更换：

| 项 | 旧 | 新 |
|---|---|---|
| 产品名 / 页面标题 / 面板标题 | RSSReader · RSS 阅读器 | Pandora RSS Reader |
| npm 包名 / DSH 插件 id | `dsh-rss-reader` | `pandora-rss-reader` |
| 宿主 API 前缀 | `/api/dsh-rss-reader` | `/api/pandora-rss-reader` |
| 数据目录 | `~/.dsh-rss-reader` | `~/.pandora-rss-reader` |
| token 请求头 | `x-dsh-rss-reader-token` | `x-pandora-rss-reader-token` |
| postMessage 类型前缀 | `dsh-rss-reader:` | `pandora-rss-reader:` |

**迁移说明**：旧数据目录 `~/.dsh-rss-reader` 已完整复制到 `~/.pandora-rss-reader`
（订阅源、配置、阅读状态、译文缓存、磁盘缓存），旧目录保留未删以便回退。
DSH profile 的 `package.json` 依赖名与 `node_modules` junction 已同步更新。
**改插件 id 需要重启 DSH 宿主并新开会话才生效**（DSH 在启动时锁定插件集）。

其余变更见 1.0.0 条目下的工程小节（marked 迁移、vendor 路由修复、构建号统一、
lockfile 补齐、README/LICENSE 完善、历史文件清理）。

## 1.0.0 — 2026-12-07

首个公开发布版本（个人使用许可，禁止商业使用；详见 LICENSE）。相对 0.1.0 的主要变化：

### 功能与体验
- 阅读区「Aa」新增「左栏字号」滑块，可分别调整订阅源栏与条目列表两列字号。
- 阅读区正文与 GitHub README 现在会随「字号」滑块缩放（此前为固定像素，滑块无效）。
- 左侧两列新增最小宽度限制（订阅源 ≥224px、条目列表 ≥308px），拖到下限后不再收窄。
- 新增「推荐源」入口（设置页「推荐源」标签页）：列出常用 RSS 源并标注订阅地址，支持一键订阅与取消订阅；数据来自包内 recommended-sources.json，含 12 个已实测可达的中英文源。
- 左侧「添加订阅源」按钮上移到订阅源列表顶部，更易触达。
- 修复条目列表「热度 / 最新」切换无效：热度改为按星标（或点击）总数排序，最新按发布时间排序、无日期源按榜单顺序；GitHub 周榜/月榜的「近期新增」改为按周/月解析（此前周榜恒为 0）。
- 修复全文 RSS（如阮一峰周刊）正文被压成一整段的问题：按原文段落拆分为多个段落并清理行内链接留下的多余空格，长文在窄屏下不再是一大坨。
- 摘要型 RSS（如少数派，正文只给“查看全文”摘要）现在会自动从原文抓取全文，用安全白名单渲染段落/标题/图片/链接；抓取失败时回退显示摘要并提供「打开原文」链接。
- 全文型 RSS（如阮一峰周刊）改为保留 feed 自带 HTML 并做安全白名单渲染（链接可点、图片、标题、列表、代码块保留，相对地址自动补全），不再退化为纯文本分段；同时保留对脚本/样式/表单等危险标签的剔除。
- 修复失效图片显示“破图/alt 文字”的问题：README、HN 正文与富文本 RSS 中的图片加载失败会自动隐藏（含加载前已失败的判断），空 figure 一并收起。
- 统一正文识别与渲染规则：前端收敛为唯一 `contentPlan()`（fixed 优先级 + `CONTENT_RULES` 常量），后端正文抽取为线性 token 扫描（非递归）并保留 `descHtml`；规则写入 docs/content-rendering-rules.md，由测试守护，终端用户不可配置。
- 窄屏不再自动折叠左侧源列表：原先 ≤900px 会 `display:none`、以及翻译面板打开且 ≤1200px 会隐藏侧栏，均已调整；现在 ≤900px 保留约 170px 的源列表（仅隐藏拖拽条），仅手机级 ≤600px 单栏阅读时隐藏。

### 安全与合规
- 所有 HTTP 响应增加 Content-Security-Policy，限制外部脚本与对象加载。
- 数据文件（配置、阅读状态、缓存、译文）落盘权限收紧为属主可读写（POSIX 下 0600），避免密钥被其它用户读取。
- 页面标题本地化为「RSS 阅读器」，并加空 favicon 以避免 404。

### 可访问性
- toast 提示改为 aria-live 礼貌播报区。
- 交互元素补充 :focus-visible 键盘焦点样式。

### 工程
- 前端 CSS 固化进包内 frontend.css，构建不再依赖包外文件。
- 新增测试：test-http.cjs（独立服务接口集成）、test-plugin.mjs（plugin 主机胶水单测）、test-ui.cjs（前端契约冒烟）。
- Markdown 渲染引擎从自写行解析器换为 marked 18.4.0（GFM，与 GitHub 同语法）+ DOMPurify 3.5.1。
  两个库以 UMD 形式固化在 public/vendor/，由 /static/vendor/* 路由提供，不经运行时 require。
  此改动修复了自写解析器在混合 HTML/Markdown 文档上的多处渲染缺陷（未闭合 HTML 块吞掉后续
  正文、HTML 块内裸文件名链接被清成死链、HTML 注释泄露为可见文本）。旧解析器已整体移除。
- 修复 DSH 宿主 /ui 路由未重写 vendor 脚本前缀，导致 marked/DOMPurify 在宿主上 404、
  README 渲染静默退化为转义原文的问题。
- 统一构建号：index.js/client.js 的 PANEL_BUILD、public/app.js 的 RR_BUILD 与构建产物查询串
  此前不一致（20261206-23 vs 20261207-19），会让宿主提供过期缓存脚本；现由 audit 守护一致性。
- 独立服务 server.cjs 补齐 /api/current-item 路由，与 DSH 插件接口表面对齐。
- pnpm-lock.yaml 补齐 marked/dompurify/@types/trusted-types 条目（含 integrity），
  干净环境 `pnpm install --frozen-lockfile` 已用 pnpm 9.15.9 实测通过；
  audit 新增「pnpm-lock 覆盖全部依赖」断言守护。
- /api/readme 的 file 参数改用逐段校验（isGithubRepoPath）：README 常链接子目录文档
  （如 docs/USAGE.md），旧的 isGithubSegment 禁止 '/' 会把这类链接判为 bad file；
  新校验放行子目录路径，同时拒绝遍历（../）、绝对路径、反斜杠、控制字符与 query/fragment。
  audit 新增三条遍历拒绝断言。
- 清理仓库历史遗留文件：删除 server.cjs.bak、trending-sample.html、rss-reader.log；
  新增 .gitignore 忽略运行时产物（reading-state.json、cache/、translations/、日志）
  与 node_modules。reading-state.json 与 cache/ 保留在目录中但不再入库。
- README 全面修订以匹配当前实现：新增功能概览；更正「插件尚未安装/未验证」（实际已 link: 接入并在宿主运行）；
  更正渲染描述（自写解析器 → marked 18.4.0 + DOMPurify 3.5.1，含相对文档链接内部打开）；
  更正收藏/已读存储位置（两种模式都落盘到后端，非浏览器本地）；补齐 agent 工具 get_current_item；
  合并重复的启动说明；文件表补齐 frontend.css、lib、docs、test-http、test-plugin、pnpm-lock、CHANGELOG。
- 新增 LICENSE：个人使用许可（个人/家庭设备免费使用；**允许公开分发**未修改副本与修改版，
  分发须附带协议全文；**禁止商业使用**），
  并列明第三方组件（marked MIT、DOMPurify Apache-2.0/MPL-2.0、xml2js MIT）各自适用原许可证。
  README 增加「许可」章节。
- package.json 补齐发布元数据：license、author、keywords、engines(node>=20，与 marked 要求一致)；
  files 白名单补入 LICENSE、README.md、CHANGELOG.md（npm pack 实测已包含）。

## 0.1.0
- 初始版本：共享 RSS 阅读器，支持 GitHub Trending、HelloGitHub、RSS/Atom、RSSHub，含翻译、收藏/已读、README 渲染与缓存。
