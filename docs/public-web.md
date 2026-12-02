# 公开 Web

公开站点是「Lit SPA 给人类访客，SSR 给爬虫与无 JS 环境」的双形态架构：同一组
路由按请求分流，人类拿到 SPA 壳（加载 `yuki-app`，数据走 `/api/public/*`），
爬虫与 `?ssr=1` 调试请求拿到 Askama 服务端渲染的完整 HTML。浏览器不执行
JavaScript 也能通过 SSR 版本阅读首页、文章、动态、评论、友链、系列和搜索结果。

## UA 分流

`/`、`/articles`、`/articles/{slug}`、`/dynamics`、`/series`、`/series/{slug}`、
`/friends`、`/search` 由
`server/src/site/gateway.rs` 分流，判定顺序：

1. query 含 `ssr=1` → SSR（调试与降级通道）；
2. User-Agent 大小写不敏感匹配爬虫标记（`bot|spider|crawler|slurp|
   facebookexternalhit|twitterbot|telegrambot|whatsapp|discordbot|
   google-inspectiontool|baiduspider|sogou|yisouspider|bytespider`）→ SSR；
3. 其余 → SPA 壳。

壳 HTML 带正确的 `<title>`、`<meta name="description">`、favicon、
`<meta name="robots" content="index,follow">` 与 `<yuki-app>` 挂载点；模块脚本
与 CSS 由服务端解析 `$YUKILOG_WEB_DIR/.vite/manifest.json`（默认 `admin/`，即
发布目录下的 web 构建产物）里 `name: "yuki-app"` 的 chunk 得到，URL 形如
`/admin/assets/yuki-app-<hash>.js`。`<noscript>` 提示并链接当前 URL 加
`?ssr=1` 的无脚本版本；manifest 缺失时所有访客回退 SSR。`/feed.xml`、`/api/*`、
`/media/*`、`/admin` 不参与分流。

## 路由

以下路由的 SSR 版本（爬虫与 `?ssr=1` 所见）行为如下；人类访客看到的 Lit SPA
通过 `/api/public/*` 获取同一口径的数据（见 docs/content-api.md）。
书简版刻意省略装饰性图片：站点设置的刊头背景（`masthead_media_id`）只对 Lit
沉浸版生效，SSR 各列表页刊头始终渲染为纯文字纸面样式。

- `/`：首页布局为代码固定结构（原布局工作室「夜航」已硬编码，见
  docs/layout-system.md 的部件清单）；支持 `?sort=featured|popular|recent`
  切换首页文章排序，默认 `featured`，非法值返回 `422`。首屏 hero：背景取站点设置
  的 `hero_background_media_ids` 轮换列表第一张，多于一张时内联脚本每 8 秒淡切
  （`prefers-reduced-motion` 时不启动轮换）；布局节点里的 `backgroundMediaId`
  已弃用，仅在轮换列表为空时作回退。语录卡文本取 `hero_quote`，为空回退站点说明。
  访客每次冷进入随机抽一张、顺序轮换与定时间隔属 SPA 前端行为，后端只存列表。
  首屏背景适应方式（`heroBackgroundFit`）缺省为 `contain`——完整显示整图并以
  模糊放大图填充视口空余；可选 `cover`（裁剪填满）与 `stretch`（拉伸铺满）。
  管理端框选过焦点的图例外：脱离 132% 视差超幅、贴视口几何按 cover（或框选器
  滚轮缩放产生的 background-size 百分比）渲染，所见即所得还原框选窗口。
  SPA 的开屏动画兼作加载屏：站点数据与当前抽中的首屏图未加载完成时冻结退场
  动画继续等待（提示文案变为"正在加载首屏资源"），点击/按键可跳过，8 秒硬兜底
  必进场；冷启动只渲染当前轮换层，其余图在首图就绪后驻留预载，轮到淡切时即时
  切换。抽中图加载完成后，其余轮换图与刊头图会以会话级驻留方式预载（Image
  对象常驻内存），SPA 换页回来不再重新加载；
- `/articles`：已发布文章列表；支持 `tag`、`category`、`year` 与 `page` 查询参数；
- `/articles/{slug}`：文章正文和公开评论；系列文章正文后输出系列导航（系列
  目录链接 + 按 `series_order` 相邻的上一章/下一章静态链接，未排序成员没有
  前后章）；
- `/dynamics`：已发布动态；朋友圈形态卡片（头像 + 昵称 + 相对时间与可选心情、
  Markdown 正文、配图——单图限宽展示、多图九宫格（2/4 张两列）、点赞与评论计数、
  灰底内联评论区含楼中楼缩进、作者徽章与常驻一行输入框，输入框聚焦/提交时展开
  昵称等字段，评论身份存 `localStorage`）；
- `/series`：系列列表（精选在前，其余按最近章节发布倒序；封面缺失时回退第一章
  封面）；
- `/series/{slug}`：系列目录，已发布章节按 `series_order` 正序（未排序成员排
  最后），展示 `series_title` 短标题（空则回退文章标题）；

Lit SPA 端（人类访客）系列体验在此之上叠加：

- 顶栏导航含「系列」tab（首页/文章/系列/动态/友链/搜索）；
- 首页精选流顶部渲染精选系列卡：封面在上（与文章卡同圆角/同悬停语言），
  正文排版对齐 feed（系列 kicker + serif 标题 + 摘要 + 进度条/CTA 同行）：
  按本机阅读进度显示「从第一章开始读 →」（无记录）或「继续阅读 · 第 N 章 →」
  （跳第一个未读章），附进度条与「你已读 X / Y 章」；属于精选系列的章节不再
  重复出现在精选文章流里；
- `/series` 列表卡为书立式：左侧竖封面 + 元信息（已发布 N 章 · 你已读 X 章 ·
  更新于）+ 前 3 章预览（已读章带 ✓ 并淡化）；`/series/{slug}` 目录页带
  「← 返回系列」链接；
- 系列文章正文底部显示系列卡（系列名 + 第 X 章/总数）与上一章/下一章（短标题
  优先；无上一章显示「这是系列的起点」占位）；
- 文章页右下角为「阅读工具」圆形按钮：浮层内含「选集目录 X/Y」（仅系列文章，
  点开双列章节网格弹窗——当前章高亮、已读 ✓）与阅读布局切换（三枚等宽药丸，
  仅 ≥1340px 显示/生效）。窄屏且非系列文章时浮层为空，整个按钮隐藏；
  回到顶部进度环保持不变；
- 阅读进度是纯客户端的 `localStorage.yukilog.seriesRead`
  （`{[seriesSlug]: 已读文章 slug[]}`），打开系列文章即记录，不上报；
- 首页文章流拉取条数按排序区分：featured 50 条、popular/recent 12 条
  （服务端 `pageSize` 上限 100）。
- `/friends`：公开友链；
- `/search?q=`：在已发布文章标题、摘要和正文中搜索。
- `/feed.xml`：文章与动态聚合 RSS；
- `/feeds/articles.xml`：文章 RSS；
- `/feeds/dynamics.xml`：动态 RSS。
- `/sitemap.xml`：首页、文章、动态、系列、友链五个列表页，加每个系列目录页
  （`/series/{slug}`）与每篇已发布文章详情页（不含 `/search`），`lastmod` 取
  `published_at` 与 `updated_at` 的较晚者；
- `/robots.txt`：放行公开页，`Disallow: /admin` 与 `/api`，并以
  `YUKILOG_PUBLIC_ORIGIN` 的绝对 URL 指向 sitemap。

## SEO 元信息

SSR 页面（`server/src/site/mod.rs` 的 base 模板）统一输出：canonical（origin +
当前路径，不含 query）、Open Graph（`og:title/description/type/url/site_name`，
有图时 `og:image`）、Twitter card（有图 `summary_large_image`，否则
`summary`）。默认 og 图是站点头像的绝对 URL；文章详情页改为
`og:type=article`、描述取摘要、og 图取封面，并输出 `@type: Article` 的
JSON-LD（`headline/datePublished/dateModified/author/mainEntityOfPage`，
序列化后转义 `</` 防止穿出 `<script>`）。

公开查询只选择 `status = published` 且发布时间不晚于当前时间的内容。站点设置或
首页布局不存在时返回 `503 site_not_configured`，不会使用隐藏默认值或测试数据。

文章列表每页 12 篇，最多接受第 10000 页。分类、标签和日期直接从文章卡片链接到
筛选结果，不额外建立分类、标签或归档导航页；不存在的合法 slug 返回空列表，格式
非法的筛选值返回 `422`。

## 渲染边界

布局 JSON 只能选择注册组件、枚举属性和预先定义的 CSS class。颜色是已经校验过的
十六进制 Token；Hero 背景只能引用已验证的图片媒体 ID，由服务端解析为同源
`/media/` 地址。数据库内容不会成为任意脚本或自由 CSS。

正文使用自研标记语言 LianMarkup（.ly）解析为 HTML——解析器通过内嵌 Rust crate `lianmarkup/` 引用，示例来自上游 LianMarkup，代码块经 syntect 服务端高亮后由 `ammonia` 清理。Askama 默认转义标题、
摘要、评论、站点资料和搜索词；只有清理后的正文及由服务端组件模板生成的
HTML 会进入安全输出位置。

LianMarkup 是 Markdown 子集加博客向扩展（`@toc` 目录、`[^旁注]`、callout、
折叠块、剧透、注音、LaTeX 透传），禁止内嵌 HTML；产物契约为
`{ html, toc, notes }`（工作区的解析器负责输出契约）。旁注当前渲染为
文末 `.lm-notes` 列表，三栏文章页重构时挪入右侧栏；mermaid 与数学块透传
`lm-mermaid` / `lm-math` 类，等客户端增强（KaTeX/mermaid.js 尚未接入）。

RSS 使用配置中的公开 Origin 生成绝对链接和稳定 GUID，最多返回最近 50 项，响应为
`application/rss+xml` 并缓存 5 分钟。文章摘要缺失时只截取正文前 500 个字符；
动态条目链接到公开动态页面中的稳定锚点。

首页以旧版花恋的沉浸首屏、三栏内容区和双态导航作为首发视觉基准。无脚本时页面仍
完整可读；少量脚本只增强顶部感应导航和滚动状态。后续视觉调整不改变内容查询、
布局 schema 或安全边界。

## 首页排序与渐进增强

首页文章排序由 `?sort=` 决定：`featured` 按 `featured_at` 降序（未精选文章排在
最后，并列按发布时间）、`popular` 在 SQL 层按 `like_count * 20 + view_count` 加权
降序、`recent` 按发布时间倒序。minimal 刊头的排序 tab 与标题同处一行，是普通
链接，无脚本也可切换；刊头标题随当前排序在「精选文章 / 最热文章 / 最近文章」间
联动。

脚本增强还包括：动态时间线每条下的爱心按钮（点击调用动态点赞接口，成功才更新
计数与按下态，失败保持原样，无脚本时按钮不产生行为）；右下角回到顶部按钮，圆环
显示阅读进度；归档列表行悬停时展开封面与摘要；滚动浮现使用
`IntersectionObserver`（`threshold: 0.1`、`rootMargin: '0px 0px 10% 0px'`），
让下方内容提前进入过渡。

全站外观细节：favicon 取站点设置中的外部头像 URL，缺省回退到本地头像媒体；页面
`<title>` 带 `data-away` 文案，标签页隐藏时切换为卖萌文本、回来恢复；跨页导航
启用 `@view-transition { navigation: auto }`（240ms 淡入加轻微位移，尊重
`prefers-reduced-motion`）。站点设置配置刊头背景媒体后，文章/动态/友链/搜索等
列表页刊头（`.page-head` / `.masthead` 的 `has-bg` 变体）以背景图渲染，可叠加
强度可调的深色蒙版（默认 0，即不压暗）与底部深色渐变；刊头文字固定为白色并带
硬阴影，保证任意背景图下可读。

`/friends` 页底部有友链申请表单（名称、站点 URL、邮箱、可选图标 URL 与简介），
内联脚本 POST `/api/friend-link-applications`，成功提示审核后展示，失败显示
后端返回的 message。

## 文章页

`/articles/{slug}` 依次输出刊头（分类、标题、发布时间与摘要）、目录、封面、
`prose` 正文和评论区。LianMarkup 渲染时收集**顶层**标题并注入 `h-{序号}` 锚点 id
（支持 `{#custom-id}`，仅保留 `[a-zA-Z0-9._:-]`；容器块——分栏/折叠/callout/引用
——内的标题不分配锚点也不进目录，D18）。目录多于一项时：宽屏（≥1340px）显示正文
左侧 sticky 的 `nav.post-toc`（h2 带 01/02… 编号，轨道即阅读进度条，底部显示已读
百分比，滚动监听为当前小节加 `is-active`），窄屏显示正文前可折叠的
`details.post-toc-mobile`；正文中的一级标题按作者写法显示。页头标题继续来自文章资料。

LianMarkup 构造的三端呈现：callout 按语义名 `data-kind`（info/question/tip/
important/error）渲染官方五色与图标；折叠块 chevron 旋转，`>>>+` 经 ammonia 放行
`open` 属性默认展开；`|||`+`===` 分栏块输出 `.lm-cols/.lm-col`（移动端竖排）；
`___` 幕间转换线为整宽渐变直线；`---` 在 Lit 为三点装饰；原样块 `~~~` 为虚边
「写法卡」（Lit 端附 hover 复制角标）；`diff` 围栏在服务端直接渲染增删行
（`+` 绿 / `-` 红 / `@@` 蓝，非 syntect）；其余代码围栏由 syntect 以
base16-ocean.dark 深色主题高亮并注入 `data-lang`（Lit 端包窗口卡：语言标签 +
一键复制）；`[文字]{.class}` 行内容器由 CSS 提供特效（已实现 `.lm-shake` 抖动与
`.lm-gradient` 渐变文字）。Lit 端增强（`article-fx.ts`）：同 `data-group` 多图
（≥2，清洗层保留图片的 `data-group` 与 `data-width`）收编为 niri 式平铺带（中间放大、两侧半掩、宽高比自适应、`<`/`>` 滑动），
灯箱支持滚轮缩放/拖拽平移/双击复位/组切换，旁注 ≥1340px 按上标位置 Tufte 对齐、
窄屏落文末、移动端点按浮层。SSR 书简版使用自己的正文样式，并按需加载浏览器增强。
目录保留解析器返回的所有标题级别，`@toc depth` 从最浅的顶层标题算起。
正文内部链接平滑跳转，跨文章和网页链接使用普通浏览器导航。围栏 Mermaid 透传浏览器渲染，未知代码语言保留为文本。

`presentation.ts` 在夜航和书简增强多行及嵌套行列块、媒体和旁注。多行块空格可以向上合并，内容较宽的区块接收横向滚轮，滚到边缘后继续滚动页面。嵌套旁注按点分路径编号，窄屏按父子顺序列出，夜航宽屏整组对齐正文。子注打开为父卡下方的独立卡片，Esc 逐层关闭。视频、音频原生播放，媒体的宽度、分组和描述由浏览器增强；同组切换时保留舞台高度。

行内容器可组合多个类名，`.color` 通过 `color` 参数设置文字颜色。卡片组由
`enhanceProse` 在夜航和书简两端接入逐卡切换、计数和可暂停的自动播放。浏览器
启用减少动态效果时默认暂停，悬停或焦点位于组内时暂停推进。服务端保持所有卡片
的原始顺序，无脚本页面和 RSS 可完整阅读。

评论区对齐 Lit 端设计：输入区在列表之前，收起态是一行 `.comment-compose` 引导条
（头像 SVG + 提示 + chevron），增强脚本点击展开完整表单（含「先不写了」收回按钮；
提交走 fetch POST `/api/articles/{id}/comments`，成功后显示审核提示并复原引导条，
无脚本时表单保持收起）。每条评论头为两行结构：`.comment-line`（昵称——留网站时
昵称本身即链接——加时间）与 `.comment-meta`（mono 11px 浅灰的 website 域名链接 ·
邮箱 · `agent_label` 访客环境标签）。头像用响应的 `avatar_url`，加载失败经 onerror
回退到内联 SVG 插画（蓝粉渐变星/墨底月夜/粉底海浪三款，按昵称哈希 `% 3` 选款，
与 Lit 端 `avatarFallback()` 同一算法）；`avatar_url` 为空时直接渲染 SVG。
