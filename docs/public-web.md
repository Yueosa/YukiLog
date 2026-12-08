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

- `app.js`：`<yukilog-app>` 顶层外壳（首屏透明角落导航 ↔ 全站常驻顶部「三胶囊浮动顶栏」：左胶囊头像+名字直达 `/admin` + 书简版切换 + 订阅铃铛、中胶囊主导航、右胶囊「重构 · 叙事 · 幻想」+ 回到顶部 SVG 进度环 + 全局 `<yukilog-transition-stage>` 转场舞台、`<yukilog-cursor>` 矢量光标、灯箱与 Toast）；路由调度按四层转场分层编排：正向共享封面 FLIP → 文章内系列连读书页翻篇 → `popstate` 离开文章回列表页的反向封面缩回 → 其余跨页与顶级后退的壁纸樱雪斜切与首屏水波纹；
- `components/`：公开站独立轻量 `<yukilog-*>` 组件（均 `.js` + `.css` 彻底分离）：
  - `prelude.{js,css}`（`<yukilog-prelude>`）：自研「夜航启幕」开屏动画兼首图加载屏（双极柔光 + 星轨雪晶几何描边 + 流光进度条，冷进入同步等待首图就绪，可点按跳过）；
  - `atmosphere.{js,css}`（`<yukilog-atmosphere>`）：独立可复用「樱雪流萤」Canvas 2D 氛围粒子组件（实时读取 `tokens.css` 冰蓝/樱粉/雪白色板，含透光花瓣飘落、柔光流萤微升与光标微风星尘尾迹，滚出视口/切后台自动停绘省电）；
  - `cursor.{js,css}`（`<yukilog-cursor>`）：精细指针设备专属工业级矢量 SVG 光标（「夜航星刃」双折面金属光感指针 + 精密 I-Beam 输入标；模块顶层预加载外置 `shared/tokens/cursor-hide.css` 并在启用时同步穿透全站 Shadow DOM / Light DOM 与原生滚动条控件，彻底杜绝原生光标泄露，管理端零网络开销与零影响；左键点击爆发 12 颗强阻力减速实心圆粒与双层触点环，色板实时消费 `tokens.css`）；
  - `transition-stage.{js,css}`（`<yukilog-transition-stage>`）：全屏转场与共享变形舞台——包含「壁纸樱雪斜切」（GPU 同构缓存视口固定首屏壁纸 + 实时矩阵锁帧 + 纯 `clip-path` 统一左→右单向冰蓝樱粉斜刃裁切，统一接管 `ENTER`、首页滚轮上下翻页、跨页导航与顶级 `popstate` 后退）、「首屏水波纹揭示」（开屏退场、返回首页或回到首屏顶时三圈发光水波纹从容荡开，协同驱动首屏全元素登场），以及「共享封面 FLIP 变形层」（`runCoverMorph` 正向无畸变平飞展开为横图出血刊头或竖图立绘卡+清透柔焦氛围幕，`nextFrames(2)` GPU 栅格提交后零闪烁交接；`runCoverReturn` 反向从文章刊头精准缩回原卡片坐标并协同列表页空间归位波浪）；
  - `hero.{js,css}`（`<yukilog-hero>`）：沉浸式全屏首屏（跨路由模块级 GPU 解码缓存与持久壁纸索引、`1400ms` 交叉渐变轮播、电影级慢呼吸 Ken Burns、纵向滚动视差与背景/主标题/语录卡三层独立惯性光标 3D 视差、电影暗角遮罩 + `<yukilog-atmosphere>`、悬停主标题字间距对称舒展与左右往返脆弹跳波、通透无糊化深玻璃语录卡配光标追光边框与 8 秒循环回删重打字机、微磁吸细线社交图标 + 统一夜航气泡 Tooltip、三层无缝波浪、点击空白壁纸平滑收起/恢复全部首屏 UI 与悬停放大 `ENTER`）；
  - `series-spot.{js,css}`（`<yukilog-series-spot>`）：全幅沉浸式海报/书封卡（文字与「去阅读 →」按钮直接叠加在封面柔暗幕上；首页 `variant="banner"` 高度克制在 252~296px，`/series` 书架页自动探测横/竖屏封面分别占 2 列宽幅海报与 1 列立式精装书封）；
  - （`<yukilog-pager>` 与 `<yukilog-back-pill>` 均已升格至 `hanakoi/shared/components/` 供公开站与管理后台共用）；
  - `article-card.{js,css}`（`<yukilog-article-card>`）：独立轻白卡片面、奇偶左右交替、竖图保留竖向并限高 `245px`、元信息底边贴齐、整卡联动 hover 与整卡任意区域可点击进文章（分类胶囊与标签保留独立筛选跳转、划选文本不误触；点击自动武装共享封面 FLIP 并支持起飞退场、归位滑回与落地轻脉动）；
  - `page-head.{js,css}`（`<yukilog-page-head>`）：统一内页刊头与 `mastheadUrl` 白色硬阴影背景，支持 `compact` 态、`top-right`/`bottom-right` 插槽以及 `staged` 幕后暂候与 `playEntrance()` 揭幕入场（横幅左→右 `clip-path` 展开 + 底图缩放定格 + 冰蓝樱粉微光斜掠 / 无底图底线左→右画线 + 文字三拍阶梯与右翼浮件滑入）；
- 流体动效内核（`hanakoi/shared/core/motion.js` + `nav-state.js` + `tokens.css` `--yk-enter-scale`）：统一提供顶部导航/排序/分类/分页胶囊弹簧滑块（`syncPillThumb`）、跨页按导航方向平滑横移淡入（`animatePageEnter`）、卡片组微错落滑入（`animateStagger`）、`0.8x` 从容节奏的内页首进入场（`animateEntrance` / `scaleEnterMs`）、统一空间退场原语（`animateExit`）、斜切幕后暂候与统一揭示协调（`stagePageReveal`/`triggerPageReveal`/`onPageReveal`/`setSuppressPageEntrance`，含 1600ms 防卡死兜底）、`3×2 ↔ 2×3` FLIP 变形动画（`captureRects`/`playFlip`）、共享封面 FLIP 变形与反向缩回闭环（`measureCoverOrigin`/`armCoverTransition`/`runCoverTransition`/`runCoverReturnTransition`）、同系列文章翻篇信号（`armBookFlip`/`consumeBookFlip`）、URL 锚点定位高亮（`scrollToHashTarget`）、可控 S 曲线运镜滚动（`smoothScrollTo`），以及全屏壁纸樱雪斜切转场（`runSceneTransition`）与首屏水波纹入场（`playHeroReveal`）调度接口；`nav-state.js` 同步提供 `getSavedScrollYForCurrent()` 供 `popstate` 回首页精准区分首屏与内容流；
- `pages/home.{js,css}`：流式弹性双栏（兼顾 80%/100% 缩放），首屏与内容区通过 GPU 同构缓存壁纸樱雪斜切无缝切换（`ENTER` 按钮与鼠标滚轮统一驱动，斜切幕后暂候后以 `0.8x` 节奏四拍分幕亮相：左 `01` 刊头对流 → 左精选系列与文章卡片流 → 右粘性双面板对向滑入 → 面板内动态与脉搏条目错落落定，绝不破坏 `.rail` 的 `position: sticky`），左栏精选系列与奇偶文章流 + 右栏粘性全高「最近动态（含图片缩略图与心情）」与「站点脉搏（含评论人头像与友链站点头像）」双面板；文章卡片支持共享封面 FLIP 进文章，离开文章返回首页内容流时自动恢复精确滚动进度并触发周边卡片/侧栏空间归位波浪（目标卡静止 0px 承接封面缩回）；
- `pages/articles.{js,css}`：持久化外壳 + 局部更新架构，桌面端锁定一屏 `100dvh` 杂志展柜（每页 6 篇，支持 **3×2 画报竖卡**与 **2×3 紧凑横卡**一键 FLIP 切换、底部 `<yukilog-pager>` 毛玻璃翻页与键盘 `←/→` 翻页），斜切后按「刊头揭幕 → 分类胶囊与右侧视图/排序控件对流落位 → 6 卡斜角波浪铺陈 → 分页浮现」分幕入场；3×2 与 2×3 卡片均武装共享封面 FLIP 进文章与反向缩回（含起飞前周边空间散开与返回时周边错落归位）；移动端与矮屏自动退化为自然流滚动；
- `pages/article-detail.{js,css}`：三栏沉浸阅读页（持久化正文壳零抖动架构；**白纸一体式出血顶封刊头**随三档阅读布局同步缩放——横屏封面全幅清透渐层压底、竖屏/方图自动切换「清透柔焦氛围底幕 + 右侧完整无裁切立绘书封卡」并支持一键灯箱看原图、无封面或断链自动优雅降级为夜航柔彩顶封；刊头左上内嵌来源感知 `<yukilog-back-pill>`、右上展示系列与分类胶囊；左侧视口全程固定无横滚联动目录与进度轨，不随正文上下漂移；右侧宽屏 Tufte 正文同行挂边粉菱形多级旁注 + 文内点击弹出可无限叠层多级旁注卡片且绝不污染地址栏 URL；完整接入三种入场与退场编排：① 从卡片经共享封面 FLIP 落位后触发「刊头角标分翼展开 + 标题上浮 + 白纸正文 `clip-path` 自顶向下卷轴展开 + 目录条目级联与底角浮件浮入」，点击返回或浏览器后退时反向收卷退场并将刊头缩回原卡；② 文内系列上下篇与左下角选集浮窗采用轻盈左右「书页翻篇」切篇；③ 从搜索/站点脉搏/无图入口/有章系列节列表进入走壁纸樱雪斜切 + `0.8x` 分幕入场；文末 `CC BY-NC-SA 4.0` 版权小卡片、支持共享封面 FLIP 衔接的封面背景化上下篇卡片、失焦自动收起两级楼中楼评论区；右下角与回顶环齐平的一键跳评论/回正文按钮与阅读设置浮窗——三档布局/三档字号/复制链接；左下角系列文章专属非侵入选集浮窗）；
- `pages/series.{js,css}`：持久化外壳架构，桌面端采用 `100dvh` **横向卷轴画廊书架**（横屏海报与竖屏书封按自然宽高比舒展并肩，支持鼠标滚轮阻尼横翻、拖拽、键盘 `←/→` 与底部可点击毛玻璃蓝粉渐变进度轨；斜切后按「刊头揭幕 → 画廊视窗左→右 `clip-path` 展卷 + 视口内卡片独立 `translate` 横向错落滑入 → 底部进度轨浮起展开」分幕入场，与边缘缩放物理循环零冲突）；系列详情页统一桌面 `100dvh` 固定封面刊头（唯一 `<yukilog-back-pill tone="on-media">` 嵌于刊头右上，右下附「从头开始读」与「订阅本系列」），并根据系列结构自动切换双形态：无章纯篇（如 `Arch Linux: 折腾日记`）直接复用共享 `components/article-showcase.css` 同源 `3×2 / 2×3` 展柜与 `<yukilog-pager>`（卡片已接入共享封面 FLIP 进文章与返回缩回归位）；有章—节（如 `ShellStory`）呈现顶部章节快捷横向跳转胶囊 + 横向卷轴式「章卷舞台」（鼠标滚轮智能横向翻章、每章内部独立纵滚时间轴节列表，节条目与「从头开始读」走樱雪斜切进文章）；
- `pages/dynamics.{js,css}`：桌面端锁定一屏 `100dvh` 双栏互动工作台（固定紧凑刊头含右上总条数；左栏持久化独立滚动动态卡片，支持九宫格灯箱、双向心跳点赞、选中态蓝粉竖条，切换与点赞零重绘零抖动；右栏天然常驻楼中楼评论互动面板，完整支持两级嵌套回复、站长徽标、头像兜底与底部展开式回复输入；斜切后呈现「刊头揭幕 → 左动态流浮起 + 右评论台对向滑入」分幕落座）；移动端评论区自动变身为底部圆角抽屉；
- `pages/friends.{js,css}`：持久化外壳架构，桌面端 `100dvh` 固定刊头（右上同行者总数、右下「随机串门 ↗」按钮）+ 左栏 2 列同行名片墙 + 右栏常驻「本站名片一键复制」与「实时名片预览交换申请表」（输入与切抽屉零丢焦；斜切后左 2 列名片斜角波浪落桌 + 右双侧卡依次滑入）；移动端申请表转为底部抽屉；
- `components/subscribe-modal.{js,css}`（`<yukilog-subscribe-modal>`）：全站统一订阅中心弹窗（可由顶部左胶囊第 3 枚正圆铃铛图标，或文章/系列/动态页刊头右下角显眼订阅按钮打开），汇集 `/feed.xml`、`/feeds/articles.xml`、`/feeds/dynamics.xml`、`/feeds/series.xml` 及单系列专属 `/feeds/series/{slug}.xml` 一键复制，并集成带 10 分钟静默合并防风暴机制的邮件订阅；
- `pages/search.{js,css}` + `shared/core/highlight.js`：全站公开内容搜索工作台（仅检索「文章 / 系列 / 动态」，排除评论与友链保护隐私），支持全局 `/` 与 `Ctrl/Cmd+K` 快捷键、多词空格检索、范围与排序弹簧胶囊、折叠式分类/标签/系列筛选与轻量双端年月时间滑块、命中来源徽标（摘要优先 > 正文命中）与关键词高亮片段，点击结果携带 `?hl=<matchText>#<matchHeadingId>` 落地详情页后通过 `TreeWalker` 自动展开折叠块并精准滚动脉冲高亮命中句；斜切后以「刊头画线 → 搜索胶囊上浮扩张并绽放一次冰蓝樱粉聚焦光晕 + 桌面端静默自动聚焦 → 控制带与探索分组依次浮现」分幕就绪。

## 共享正文渲染与增强

- 服务端用 `lianmarkup` crate 解析 `.ly` 正文，`syntect` 高亮代码块，`ammonia` 严格消毒；
- 互动版 `<yukilog-prose>` 与 SSR 书简版共用从上游 `~/YeaSrine/LianMarkup` 单向同步的 `hanakoi/shared/lianmarkup/prose.css` 与 `prose-enhance.js`（列表编号、多栏网格、卡片组、同组图片平铺带、音视频混排组、代码复制角标，并仅在页面存在公式或图表时从 `/static/vendor/{katex,mermaid}` 按需懒加载 KaTeX 与 Mermaid）；
- `?ssr=1` 书简版采用「渐进增强纯内容纸面架构」：彻底移除了 Rust 模板中 460+ 行陈旧内联 CSS，直接复用 `/static/shared/tokens/tokens.css`、`/static/shared/lianmarkup/prose.css` 与外置 `/static/shared/ssr/paper.css`；顶栏齐全（含「系列」与显眼的「沉浸版 ↗」切换），交互全面使用原生 `<details>` 与锚点重定向 `<form>`（无 JS 与 AI 爬虫 100% 可读可操作、绝不跳顶），并仅在正文含多媒体/公式/卡片/代码时按需渐进注入共享 `prose-enhance.js` 与 `bindProseWheel`。

## SEO 与 Feed

- `/feed.xml`、`/feeds/articles.xml`、`/feeds/dynamics.xml`、`/feeds/series.xml`、`/feeds/series/{slug}.xml`：全站/文章/动态/全系列/单系列 RSS 2.0；
- `/favicon.ico`：自动 `302` 重定向至站点头像（本地优先 + 外链回退）；
- `/sitemap.xml` 与 `/robots.txt`：覆盖首页、列表页、全部已发布系列与文章详情，禁止收录 `/admin` 与 `/api`；
- SSR 页面统一输出 canonical、Open Graph、Twitter Card，文章详情页输出转义后的 `Article` JSON-LD。
