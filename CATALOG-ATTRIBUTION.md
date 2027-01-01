# Feed Catalog 数据来源与署名

`feed-catalog.json.gz` 中的订阅源目录数据整理自 [NewsNook](https://github.com/t59688/newsnook) 项目公开的 `src/features/rssCatalog/seed.json`（数据快照生成于 2026-11-05）。

**重要说明**：本插件只复用了该项目的**目录事实数据**（URL、标题、分类等公开事实），**没有复制 NewsNook 的任何代码**。NewsNook 代码采用 AGPL-3.0-or-later 许可；其目录数据则按各上游来源的许可分别授权如下。本插件的搜索/转换代码均为自行实现。

## 各上游来源许可

| 来源 | 许可 | 要求 |
|---|---|---|
| Wikidata | CC0-1.0 | 无（公有领域贡献） |
| awesome-bilibili | CC0-1.0 | 无 |
| Kagi Small Web | MIT | 保留版权与许可声明 |
| 中文独立博客列表 | MIT | 保留版权与许可声明 |
| YouTubeList | MIT | 保留版权与许可声明 |
| awesome-telegram | CC-BY-4.0 | **须署名**，链接许可 |
| Wechat2RSS | NOASSERTION | 上游未声明；仅收录公开 feed URL 事实 |
| RSSHub Radar | 规则声明 | 仅使用路由规则声明，不执行其源码 |

完整许可文本见 NewsNook 仓库 `public/licenses/rss-catalog.txt` 与各上游项目。文章正文、媒体内容的权利不属于本目录，归各原始发布者所有。

## 数据规模

- 38,885 条可订阅 feed（已过滤 nsfw、无标题/非法 URL、重复 URL）
- 含中文专题分类、英文源、RSSHub 路由
- 构建方式：`node tools/build-feed-catalog.cjs <seed.json>`（构建期工具，不随包分发）
