# 内容识别与渲染规则（统一、确定、不可由用户修改）

本文件是 Pandora RSS Reader"一篇文章怎么显示正文"的唯一规则说明。规则由产品侧**提前固定**，
终端用户不提供任何可调参数；如需调整，改动代码常量并更新本文件与测试。

## 一、后端如何识别正文（非递归）

`lib/article.cjs` 的 `extractArticleHtml(html, baseUrl)` 采用**单次线性 token 扫描 + 标签栈**，不是递归下降：

1. 预处理：用正则整段删除 `script/style/noscript/svg/nav/header/footer/aside/form/iframe/button/video/audio`。
2. 作用域：若页面含 `<article>` 或 `<main>`，只处理其内部；否则处理整页。
3. 线性遍历每个 token（注释、开标签、闭标签、文本）：
   - 命中 `ARTICLE_DROP_TAGS` → 丢弃（连同其内容，不再展开）。
   - `IMG`：取 `src`（或 `data-src`），拒绝 `javascript:/data:`，相对地址按 `baseUrl` 补全，只允许 http/https。
   - `A`：取 `href`，拒绝 `javascript:/data:`，相对补全，加 `target=_blank rel=noopener`。
   - 白名单 `ARTICLE_ALLOWED_TAGS` 内的标签重建；不在白名单的普通标签直接跳过。
   - 文本一律先 `escapeHtml` 再拼接（原文标记无法逃逸成标签）。
4. 输出截断到 120000 字符。

相关常量（`lib/article.cjs`）：
- `ARTICLE_ALLOWED_TAGS`：P, BR, HR, H1–H6, UL, OL, LI, BLOCKQUOTE, PRE, CODE, STRONG, EM, B/I, A, IMG, FIGURE, FIGCAPTION, TABLE/THEAD/TBODY/TR/TH/TD, SUP, SUB。
- `ARTICLE_DROP_TAGS`：SCRIPT, STYLE, NOSCRIPT, SVG, NAV, HEADER, FOOTER, ASIDE, FORM, IFRAME, BUTTON, VIDEO, AUDIO, INPUT, SELECT, TEXTAREA, LINK, META, BASE。
- `ARTICLE_BLOCK_TAGS`：用于相邻块级元素自动闭合。

`fetchArticleText(url)`：请求原文页（超时 12s、上限 8 MiB），分别产出富 HTML 与纯文本。
判定"无可提取正文"的条件（常量）：**纯文本 < 80 字符 且 富 HTML < 400 字符** → 返回提示（前端显示"打开原文"），否则返回正文。

`lib/parse-feed.cjs` 与正则回退解析同时产出：
- `desc`：去标签后的纯文本（用于列表预览、搜索、翻译源）。
- `descHtml`：原始 HTML（上限 300000 字符，用于富文本渲染）。

## 二、前端统一决策：contentPlan（唯一入口）

`public/app.js` 的 `contentPlan(item, hasSections)` 按**固定优先级**返回唯一方案，`renderReader` 只按该方案渲染：

| 优先级 | 方案 | 触发条件 | 正文来源 |
|---|---|---|---|
| 1 | structured | 条目带 sections（HelloGitHub 月刊） | 结构化卡片 |
| 2 | readme | GitHub 仓库（host=github.com 且路径≥2段） | 抓 README |
| 3 | hn | Hacker News（有 discussionUrl/storyId 或源名含 hacker news） | 抓讨论里的原文 |
| 4 | feed-html | feed 自带 HTML 且正文文本 ≥ RICH_MIN_TEXT(300) | 白名单渲染 descHtml |
| 5 | fetch-article | 摘要型：含"查看全文/阅读全文/阅读原文/read more"且 <1500 字，或正文 < EXCERPT_MAX_TEXT(500) 且存在 http(s) URL | 抓原文全文 |
| 6 | text | 其它（只有摘要文本） | 纯文本分段 |

常量：`CONTENT_RULES = { RICH_MIN_TEXT:300, RICH_MIN_HTML_TEXT:60, EXCERPT_MAX_TEXT:500, EXCERPT_MARK_MAX_TEXT:1500 }`。
- `RICH_MIN_HTML_TEXT`：富 HTML 渲染后可见文字需 ≥60，否则回退纯文本。

## 三、安全规则（对所有正文统一生效）

- 只重建白名单标签；`script/style/iframe/svg/form/input/button/video` 等**整段删除**（不是把子节点拆出来）。
- 文本先转义；相对 `href/src` 按原文 URL 补全；拒绝 `javascript:/vbscript:/data:`（图片）。
- 链接 `target=_blank rel=noopener`；图片 `loading=lazy`。
- 图片加载失败自动隐藏（含绑定前已失败），空 `figure` 收起。
- 抓不到正文时回退"摘要 + 打开原文"，绝不白屏、绝不臆造正文。
- **HTML 注释与未闭合 HTML 块**：这两类问题曾由自写解析器 `mdToHTML` 承载并各自修复
  （注释泄露为可见 `&lt;!-- ... --&gt;` 文本；未闭合的 `<p align="center">` 把整篇正文
  当源码吞掉）。`mdToHTML` 已随 marked 迁移整体移除，这类缺陷改由 marked 的
  CommonMark/GFM 实现天然规避——**不要**再为已删除的解析器补规则。若将来重新引入
  任何行解析回退，必须重新满足：跳过 HTML 注释；未闭合 HTML 块遇到明显的 Markdown 行
  （`# 标题` / `- 列表` / `1. 列表` / ` ``` ` / `~~~`）时停止收集。

## 四、README 内相对链接处理

GitHub 仓库的 README 渲染时，对相对路径链接执行以下规则：

1. **Markdown README**（`.md`/`.markdown`）：marked 转换后，`renderReadme` 扫描所有 `<a>` 标签，将相对路径（如 `./README.zh-CN.md`、`docs/README.md`）识别为可点击链接，点击后在阅读器内部加载该文件，不跳转外部浏览器。
2. **纯文本 README**（`.txt`/`.rst`）：内容包裹在 `<pre class="readme-pre">` 中，`renderReadme` 额外执行文本扫描，用正则匹配相对路径文件名（`.md`/`.markdown`/`.rst`/`.txt`），替换为可点击的 `<a>` 标签，同样在阅读器内部加载。
3. **已存在的 `<a>` 标签**：绝对路径（`http://`、`https://`、`mailto:`、`#`）保持原样，`target=_blank` 在新标签打开；相对路径若指向文档文件则内部加载，否则补全为 GitHub blob 链接后新标签打开。
4. **缓存键**：`readmeClientCache` 以 `owner/repo/file` 为键，切换文件时复用已加载内容。
5. **file 参数校验**：`/api/readme` 的 `file` 用 `isGithubRepoPath` 逐段校验——允许子目录
   路径（`docs/USAGE.md`，README 链接自身文档的常见写法），但拒绝遍历（`..` 段）、绝对
   路径、反斜杠、控制字符、query 与 fragment。该值只被拼进 raw.githubusercontent.com 的
   URL，绝不进本地文件路径；逐段规则同时保证 URL 无歧义。**不要**退回 `isGithubSegment`
   （它禁止 `/`，会把子目录文档链接判成 bad file）。
6. **HTML 块内的链接属性**：README 常把导航行写成原生 HTML（`<a href="README.zh.md">中文</a>`）。
   marked 会保留这类 href，随后由 DOMPurify 清洗。**裸文件名**（`README.zh.md`，无 scheme、
   无前导 `/`、无 `./`）必须保留——它是 README 链接自身翻译版本的通用写法；若被清成
   `href=""`，锚点变成死链、内部加载绑定永远匹配不上。迁移前的自写白名单
   `sanitizeHTMLish`/`safeAttrs` 曾在此处出错并已随迁移删除，**不得**在新链路上重建同类
   校验来"更安全"。

## 五、Markdown 渲染引擎：marked + DOMPurify（GitHub 同款语法）

自写行解析器（`mdToHTML`）追 GitHub 的渲染效果是追不完的——HTML 块边界、表格、
嵌套列表、转义每个都是坑。**Markdown 正文渲染已切换到 marked（GFM，与 GitHub 同语法）
+ DOMPurify（sanitize）**：

- 入口 `markdownToSafeHTML(src)`：`window.marked.parse(src,{gfm:true})` →
  `window.DOMPurify.sanitize(raw,{ADD_ATTR:['align','colspan','rowspan'],
  FORBID_TAGS:['style','form','input','button']})`。
- 两个库以 UMD 形式 vendor 在 `public/vendor/`（marked.umd.js、purify.min.js），
  由 `frontend-template.html` 在 `app.js` 之前引入。**两个入口都必须提供路由**：
  独立模式（`lib/standalone-server.cjs`）的 `/static/vendor/*` 与 `index.js`（DSH 宿主）的
  `static/vendor/*`；且宿主的 `/ui` 路由必须把 vendor 的 `<script src>` 一并重写到
  `API_PREFIX` 下——漏掉会让 marked/DOMPurify 在宿主上 404，README 渲染静默退化为
  转义原文。此坑已发生并修复，由 `audit.cjs` 守护。
- **不走 npm 运行时 require**（前端是浏览器脚本，npm 依赖仅作为 vendor 文件的完整性来源，
  由 audit 校验 vendor 与 node_modules 字节一致）。
- `renderReadme` 与 `renderTranslationMarkdown` 都走 `markdownToSafeHTML`。
- **回退**：若 `window.marked` 缺失（vendor 没加载），`markdownToSafeHTML` 把原文转义后
  放进 `<pre class="readme-pre">` 显示，保证不白屏、不抛错。
- **安全**：DOMPurify 在浏览器里有真实 DOM 时会剥掉 `onerror`/`javascript:`/`<script>`/
  `<iframe>` 等；node 里没有 DOM 时 sanitize 是 no-op，**不要**用 node 环境判断 XSS
  是否生效，必须浏览器实测。

### 已删除的旧机制（不要重建）

以下内容曾存在、现已被 marked 迁移整体移除，本文件保留其教训以防重蹈覆辙：

- 自写行解析器 `mdToHTML` 及其 `safeAttrs`/`sanitizeHTMLish`/`htmlBlockMD`/
  `isHtmlBlockStart`/`htmlTagsBalanced`/`inlineHTML` 与 `BLOCK_TAGS`/`SOLO_HTML`/
  `INLINE_TAGS`/`ALLOWED_ATTR` 常量。
- 「自动探测 + 逃生口」：`guessRenderMode`/`readmeRenderMode`/`renderLooksBroken`/
  `renderReadmeWith`/`renderReadmeEscapeHatch`/`renderKeyFor`/`RENDER_RULES`/
  `RENDER_MODE_OVERRIDE`，以及配套的 `.render-toggle` 样式。

它们解决的问题（混合 HTML/Markdown 文档渲染错乱、未闭合 HTML 吞正文、裸文件名链接
被清成死链、HTML 注释泄露）现由 marked 的 CommonMark/GFM 实现与 DOMPurify 天然覆盖。
**若将来重新引入任何行解析回退**，必须重新满足第三节列出的注释与未闭合块规则，
并重新用真实仓库（Strata、Archify、ant-design、react、nodejs、vuejs/core、vuejs/vue）
回归验证。

## 六、变更流程

调整阈值或标签集合时：修改上述常量 → 更新本文件 → 运行 `node test-ui.cjs`、`node test-fixes.cjs`、
`node audit.cjs --static`（有网时再跑实时自检）。规则不接受运行时按用户/源自定义。