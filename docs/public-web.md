# 公开 Web（`hanakoi/public/` + SSR 书简版）

公开站点采用「纯原生零构建 SPA 给人类访客，Askama SSR 书简版给爬虫与无 JS 环境」双形态架构：同一组路由按请求分流，人类拿到 `<yukilog-app>` 纯原生壳（入口 `/static/public/app.js`，数据走 `/api/public/*`），爬虫与 `?ssr=1` 请求拿到服务端直出的完整 HTML。

## 渲染模式分流（`backend/src/site/gateway.rs`）

参与分流的公开路由：`/`、`/articles`、`/articles/{slug}`、`/dynamics`、`/series`、`/series/{slug}`、`/friends`、`/search`。判定优先级：

1. 单次查询参数：`?ssr=1` 强制书简版，`?ssr=0` 强制互动版（不写 Cookie）；
2. 显式偏好参数 `?render_preference=ssr|spa|auto` 或已存 Cookie `yukilog_view=ssr|spa`（自动清理遗留的 `yukilog_render` Cookie）；
3. User-Agent 匹配爬虫标记（Googlebot/Baiduspider/TelegramBot 等）→ SSR 书简版；
4. 其余人类访客 → 纯原生互动版 SPA 壳。

壳 HTML 由后端直接拼出 `<title>`、`<meta name="description">`、真实站点头像 favicon、`/static/shared/tokens/tokens.css`、`/static/public/styles.css`、`<script type="module" src="/static/public/app.js">` 与 `<yukilog-app></yukilog-app>`，并在 `<noscript>` 内提供当前路径的 `?ssr=1` 无脚本降级链接。

## 前端模块结构（`hanakoi/public/`）

- `app.js`：`<yukilog-app>` 顶层外壳（玻璃感双态顶栏导航、History API SPA 路由、页脚 `?render_preference=ssr` 切换与 RSS 链接、全局 `<yukilog-image-viewer>` 与 `<yukilog-toast-host>`）；
- `api/client.js`：公开站只读 `/api/public/*` 与访客互动（浏览、点赞、评论、友链申请、订阅）API 客户端；
- `styles.css`：引入 `hanakoi/shared/tokens/base.css` 与 `tokens.css`（全站单套「夜航」配色语言，无暗黑切换与过时外观旋钮）；
- `pages/home.js`：沉浸式全屏首屏（轮换背景 + 焦点/局部缩放、逐字高亮 `heroTitle` / `heroTitleAccent`、`heroQuote` 回退站点说明、静态 SVG 社交图标、ENTER 平滑滚动）→ 个人信息带 → 左栏精选/最热/最近文章流 + 右栏统计、精选系列、动态脉搏与邮件订阅；
- `pages/articles.js`：文章归档页（可选 `mastheadUrl` 刊头背景图、排序切换、分类/标签筛选与分页）；
- `pages/article-detail.js`：三栏阅读页（顶部阅读进度条 + 左侧联动目录 + 中间共享 `<yukilog-prose>` 正文渲染 + 右侧旁注栏高亮定位 + 点赞 + 系列上下章与全站上下篇导航 + 两级评论树与回复表单）；
- `pages/series.js`：系列列表与系列详情页（支持 `chapterLabel` / `sectionNumber` 章/节分组展示）；
- `pages/dynamics.js`：动态时间线（`<yukilog-prose>` 正文、多图网格点击唤起灯箱、点赞、折叠评论与发表、分页）；
- `pages/friends.js`：友链卡片墙 + 申请友链表单；
- `pages/search.js`：站内文章与动态聚合搜索。

## 共享正文渲染与增强

- 服务端用 `lianmarkup` crate 解析 `.ly` 正文，`syntect` 高亮代码块，`ammonia` 严格消毒；
- 互动版 `<yukilog-prose>` 与 SSR 书简版共用从上游 `~/YeaSrine/LianMarkup` 单向同步的 `hanakoi/shared/lianmarkup/prose.css` 与 `prose-enhance.js`（列表编号、多栏网格、卡片组、同组图片平铺带、音视频混排组、代码复制角标，并仅在页面存在公式或图表时从 `/static/vendor/{katex,mermaid}` 按需懒加载 KaTeX 与 Mermaid）；
- `?ssr=1` 文章页与含多媒体/公式的动态页由后端按需注入 `<script type="module">import("/static/shared/lianmarkup/prose-enhance.js").then((m)=>m.enhanceProse(document))</script>`，无脚本时 HTML 本身仍完整可读。

## SEO 与 Feed

- `/feed.xml`、`/feeds/articles.xml`、`/feeds/dynamics.xml`：最近 50 项已发布内容的 RSS 2.0；
- `/sitemap.xml` 与 `/robots.txt`：覆盖首页、列表页、全部已发布系列与文章详情，禁止收录 `/admin` 与 `/api`；
- SSR 页面统一输出 canonical、Open Graph、Twitter Card，文章详情页输出转义后的 `Article` JSON-LD。
