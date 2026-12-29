# 公开 Web（`hanakoi/public/` + SSR 书简版）

公开站点采用「纯原生零构建 SPA 给人类访客，Askama SSR 书简版给爬虫与无 JS 环境」双形态架构：同一组路由按请求分流，人类拿到 `<yukilog-app>` 纯原生壳（入口 `/static/public/app.js`，数据走 `/api/public/*`），爬虫与 `?ssr=1` 请求拿到服务端直出的完整 HTML。

## 渲染模式分流（`backend/src/site/gateway.rs`）

参与分流的公开路由：`/`、`/articles`、`/articles/{slug}`、`/dynamics`、`/dynamics/{id}`（8 位短 ID 或完整 UUID）、`/series`、`/series/{slug}`、`/friends`、`/search`、`/404`、`/arcade` 及全局未匹配兜底（缺失页面返回真实 HTTP `404 Not Found`）。判定优先级：

1. 单次查询参数：`?ssr=1` 强制书简版，`?ssr=0` 强制互动版（不写 Cookie）；
2. 显式偏好参数 `?render_preference=ssr|spa|auto` 或已存 Cookie `yukilog_view=ssr|spa`（自动清理遗留的 `yukilog_render` Cookie）；
3. User-Agent 匹配爬虫标记（Googlebot/Baiduspider/TelegramBot 等）→ SSR 书简版；
4. 其余人类访客 → 纯原生互动版 SPA 壳。

壳 HTML 由后端直接拼出 `<title>`、`<meta name="description">`、真实站点头像 favicon、同步 ES5 浏览器能力探针、`/static/shared/tokens/tokens.css`、`/static/public/styles.css`、首帧 0ms 纯 HTML/CSS 开屏加载幕 `#yk-boot-prelude`（消除云端冷启脚本下载期白屏，JS 就绪后由 `<yukilog-prelude>` 原位无缝接管）、`<script type="module" src="/static/public/app.js">` 与 `<yukilog-app></yukilog-app>`，并在 `<noscript>` 内隐藏开屏并提供当前路径的 `?render_preference=ssr` 持久化无脚本降级链接。

- **客户端能力门禁与双向引导**：沉浸版 `<head>` 首条同步 ES5 脚本会检测 Web Components / Shadow DOM / `adoptedStyleSheets` / CSS `color-mix()` / Web Animations API / `ResizeObserver` / `IntersectionObserver` / `fetch` / ES Modules（以及未显式选择沉浸版时的省流模式 `saveData`），不满足条件时即刻通过 `location.replace` 携带 `?render_preference=ssr&compat_fallback=1` 无闪屏降级并写入 `yukilog_view=ssr` Cookie（彻底消除后续跳转被踢回 SPA 的循环）；书简版顶栏与页脚「沉浸版 ↗」动态保留当前查询参数再切换 `render_preference=spa`，顶部 `#ssr-compat-notice` 横幅（以及页脚常驻入口）会引导访客阅读 `/articles/browsing-issues?ssr=1`（《站点浏览帮助手册》）；访客从书简版切回沉浸版后，开屏结束后会在底部平滑滑出可关闭的毛玻璃指引胶囊 `.mode-notice`，点击直达 `/articles/browsing-issues`。
- **动效策略**：沉浸版刻意忽略操作系统性能选项触发的 `prefers-reduced-motion: reduce`（避免 Windows 开启「最佳性能 / 关闭窗口动画」后 Chrome/Firefox 丢失全部转场与入场动画），且不在站内提供动效开关；不满足沉浸版能力的环境统一由书简版承载零动效纯阅读体验。

## 前端模块结构（`hanakoi/public/`）

- `app.js`：`<yukilog-app>` 顶层外壳（仅加载精简共享组件入口 `shared/components/public.js`——绝不引入后台编辑器/CodeMirror 6/媒体选择器，包含 `/404` 在内的 8 大路由页面与 `<yukilog-prose>` 按需动态 `import()` 懒加载并在开屏结束后空闲静默预热；顶部首屏透明角落导航 ↔ 全站常驻「三胶囊浮动顶栏」：左身份胶囊**单击回首页、长按 650ms 带蓝粉 SVG 环形充能动画进入 `/admin`**（不向普通访客暴露后台入口），左侧圆形图标组依次提供「书简版 / 订阅更新 / 游戏厅（手柄图标，`/arcade` 激活深墨态）」，移动抽屉同步补齐「游戏厅」与「订阅更新」入口；外加回到顶部 SVG 进度环 + 全局 `<yukilog-transition-stage>`、`<yukilog-cursor>`、支持移动端双指缩放/左右滑切/图注与原图下载的 `<yukilog-image-viewer>` 与 Toast）；全站所有 `history.replaceState` 完整保留 `window.history.state`；路由调度按四层转场分层编排并在点击瞬间并行启动模块加载与 API 预取：正向共享封面 FLIP → 文章内系列连读书页翻篇 → `popstate` 离开文章回列表页的反向封面缩回 → 其余跨页与顶级后退的壁纸樱雪斜切与首屏水波纹；
- `api/client.js`：公开只读 API 客户端，内置短 TTL 内存缓存与同 URL 并发去重（`inFlight`），消除返回列表/重复切页的网络干等与 `300ms` 限流撞车；提供 `prefetchArticle` / `prefetchSeries` / `prefetchRoute` 供卡片与导航悬停/按下及转场期间提前预热，并在发表评论后精准失效关联缓存；
- `components/`：公开站独立轻量 `<yukilog-*>` 组件（均 `.js` + `.css` 彻底分离）：
  - `prelude.{js,css}`（`<yukilog-prelude mode="home|page">`）：自研「夜航启幕」全站冷入开屏加载控制器（原位接管服务端 0ms `#yk-boot-prelude` 零闪屏不重播；覆盖首页与全部内页直达 URL——首页等待首图解码就绪触发水波纹展开，任意内页直达进入 `stagePageReveal` 并在幕后并发拉取数据，数据就绪后立刻退幕无缝播放完整分幕入场，可点按跳过）；
  - `atmosphere.{js,css}`（`<yukilog-atmosphere>`）：独立可复用「樱雪流萤」Canvas 2D 氛围粒子组件（实时读取 `tokens.css` 冰蓝/樱粉/雪白色板并预烘焙 5 色离屏 Sprite 贴图、DPR 封顶 `1.5`，滚出视口/切后台/路由转场期间自动停绘零功耗）；
  - （`<yukilog-cursor>` 已升格至 `hanakoi/shared/components/cursor.{js,css}` 供公开站与管理后台共用：通过外置 `shared/tokens/cursor-hide.css` 将默认态与交互态直接绑定至操作系统硬件级静态 `32×32` SVG 光标 `blade.svg` / `blade-pointer.svg`，输入控件与编辑器保留 `text`、禁用态保留 `not-allowed`；左键点击时懒初始化 2× 离屏 Sprite Atlas（零逐帧 `shadowBlur`、零路径重绘、零字符串分配）+ 脏矩形局部擦除 + DPR 封顶 `1.5` + O(1) 原地回收，以 404 与特别同行者同源的夜航矢量星符 `✦ ✧ ♡ ♥ ★ ☆ ♪` 与微星尘轻绽，画布按需升入原生 Top Layer `popover="manual"` 并在结束或切后台时自动释放，首击前零画布显存、空闲零 rAF 消耗；）
  - `transition-stage.{js,css}`（`<yukilog-transition-stage>`）：全屏转场与共享变形舞台——包含「壁纸樱雪斜切」（GPU 同构缓存视口固定首屏壁纸 + 实时矩阵锁帧 + 纯 `clip-path` 统一左→右单向冰蓝樱粉斜刃裁切）、「首屏水波纹揭示」（开屏退场、返回首页或回到首屏顶时三圈发光水波纹从容荡开），以及「纯 GPU 合成层共享封面 FLIP 变形层」（`runCoverMorph` 与 `runCoverReturn` 外层卡片锚定终点矩形做 `translate3d + scale`、内层 `.morph-media-inner` 同步做 16 步反比等比补偿缩放，0 Layout / 0 Paint / 0 拉伸畸变，配合 `nextFrames(2)` 零闪烁像素级交接）；
  - `hero.{js,css}`（`<yukilog-hero>`）：沉浸式全屏首屏（跨路由模块级 GPU 解码缓存与持久壁纸索引、首图就绪后延后至空闲期串行低优先级预载其余壁纸绝不抢占首屏带宽、`1400ms` 交叉渐变轮播、电影级慢呼吸 Ken Burns、三层独立惯性光标 3D 视差、`<yukilog-atmosphere>`、悬停主标题往返跳波、通透深玻璃语录卡与 8 秒回删重打字机、微磁吸社交图标、三层无缝波浪、点击空白收起/恢复首屏 UI）；
  - `series-spot.{js,css}`（`<yukilog-series-spot>`）：全幅沉浸式海报/书封卡（文字与「去阅读 →」按钮直接叠加在封面柔暗幕上；首页 `variant="banner"` 高度克制在 252~296px，`/series` 书架页自动探测横/竖屏封面分别占 2 列宽幅海报与 1 列立式精装书封）；
  - （`<yukilog-pager>` 与 `<yukilog-back-pill>` 均已升格至 `hanakoi/shared/components/` 供公开站与管理后台共用）；
  - `article-card.{js,css}`（`<yukilog-article-card>`）：独立轻白卡片面、奇偶左右交替、竖图保留竖向并限高 `245px`、元信息底边贴齐、整卡联动 hover 与整卡任意区域可点击进文章（分类胶囊与标签保留独立筛选跳转、划选文本不误触；点击自动武装共享封面 FLIP 并支持起飞退场、归位滑回与落地轻脉动）；移动端（`<= 680px`）自动切为全出血 `16:9` 顶封海报卡（限高 `210px`、2 行摘要）；
  - `article-shelf.{js,css}`（`<yukilog-article-shelf>`）：由原 `article-showcase.css` 升级而来的高内聚共享文章展柜组件（`/articles` 与无章系列详情共用），统一托管 `3×2 / 2×3` 卡片网格、`<yukilog-skeleton variant="grid">`、`<yukilog-empty>`、贴底统计分页栏（`.showcase-foot` + `<yukilog-pager>`）、视图切换 `captureFlip()` 以及正向/反向共享封面 FLIP 变形接口（`findArticleCoverTarget` / `playCoverExit` / `playCoverReturnEnter` / `playCoverReturnLanded`）；`<= 1023px` 自动隐藏桌面视图切换，`<= 680px` 切为左 `108px` 缩略图 + 右文紧凑横排卡（每屏可览 3–4 篇，隐藏封面叠字，分类横滑栏补齐右侧渐隐遮罩）；
  - `comment-thread.{js,css}`（`<yukilog-comment-thread>`）与 `comment-composer.{js,css}`（`<yukilog-comment-composer>`）：文章详情与动态页共用的楼中楼评论树（支持 `variant="article|compact"`、待审乐观回显、`blob:` 预览生命周期、`<yukilog-avatar>` + `<yukilog-comment-images>`、`#comment-<id>` 零 URL hash 污染滚动定位高亮）与持久化防丢焦发评器（100% 复用 `<yukilog-input>` / `<yukilog-textarea>` / `<yukilog-button>` / `<yukilog-comment-preview>` / `<yukilog-comment-uploader>`，`localStorage` 访客记忆与站长自动预填、`Ctrl+Enter` 发送）；
  - `page-head.{js,css}`（`<yukilog-page-head>`）：统一内页刊头与 `mastheadUrl` 白色硬阴影背景，支持 `compact` 态、`top-right`/`bottom-right` 插槽以及 `staged` 幕后暂候与 `playEntrance()` 揭幕入场（横幅左→右 `clip-path` 展开 + 底图缩放定格 + 冰蓝樱粉微光斜掠 / 无底图底线左→右画线 + 文字三拍阶梯与右翼浮件滑入）；
- 流体动效内核（`hanakoi/shared/core/motion.js` + `nav-state.js` + `tokens.css` `--yk-enter-scale`）：统一提供顶部导航/排序/分类/分页胶囊弹簧滑块（`syncPillThumb`）、跨页按导航方向平滑横移淡入（`animatePageEnter`）、卡片组微错落滑入（`animateStagger`）、`0.8x` 从容节奏的内页首进入场（`animateEntrance` / `scaleEnterMs`）、统一空间退场原语（`animateExit`）、斜切幕后暂候与统一揭示协调（`stagePageReveal`/`triggerPageReveal`/`onPageReveal`/`setSuppressPageEntrance`，含 1600ms 防卡死兜底）、`3×2 ↔ 2×3` FLIP 变形动画（`captureRects`/`playFlip`）、共享封面 FLIP 变形与反向缩回闭环（`measureCoverOrigin`/`armCoverTransition`/`runCoverTransition`/`runCoverReturnTransition`）、同系列文章翻篇信号（`armBookFlip`/`consumeBookFlip`）、URL 锚点定位高亮（`scrollToHashTarget`）、可控 S 曲线运镜滚动（`smoothScrollTo`），以及全屏壁纸樱雪斜切转场（`runSceneTransition`）与首屏水波纹入场（`playHeroReveal`）调度接口；`nav-state.js` 同步提供 `getSavedScrollYForCurrent()` 供 `popstate` 回首页精准区分首屏与内容流；
- `pages/home.{js,css}`：流式弹性双栏（兼顾 80%/100% 缩放），首屏向下滚轮与 `ENTER` 统一走 GPU 缓存壁纸樱雪斜切，内容区滚回顶边时启用**二段防误触回弹**（首次向上滚轮稳停顶边并浮出「再次向上滚动返回首屏 ↑」玻璃轻提示，短窗口内再次上滚才拉起樱雪斜切回首屏），斜切幕后暂候后以 `0.8x` 节奏四拍分幕亮相：左 `01` 刊头对流 → 左精选系列与文章卡片流 → 右粘性双面板对向滑入 → 面板内动态与脉搏条目错落落定，绝不破坏 `.rail` 的 `position: sticky`；左栏精选系列与奇偶文章流 + 右栏粘性全高「最近动态（含图片缩略图与心情）」、「站点脉搏（混排最近评论、新友链与电玩厅各游戏各模式当前全站第 #1 名榜首纪录，暖金奖杯徽标附模式短名直达 `/arcade?game=<id>&variant=<variant>`，每个模式至多 1 条不刷屏）」双面板及内联邮件订阅盒（补齐「文章 / 系列 / 动态」三项独立勾选）；文章卡片支持共享封面 FLIP 进文章，离开文章返回首页内容流时自动恢复精确滚动进度并触发周边卡片/侧栏空间归位波浪（目标卡静止 0px 承接封面缩回）；
- `pages/articles.{js,css}`：持久化外壳 + 共享 `<yukilog-article-shelf>` 局部更新架构，分类与标签筛选接入共享 `<yukilog-chip>`，桌面端锁定一屏 `100dvh` 杂志展柜（每页 6 篇，支持 **3×2 画报竖卡**与 **2×3 紧凑横卡**一键 FLIP 切换、底部 `<yukilog-pager>` 毛玻璃翻页与键盘 `←/→` 翻页），斜切后按「刊头揭幕 → 分类胶囊与右侧视图/排序控件对流落位 → 6 卡斜角波浪铺陈 → 分页浮现」分幕入场；3×2 与 2×3 卡片均武装共享封面 FLIP 进文章与反向缩回（含起飞前周边空间散开与返回时周边错落归位）；移动端与矮屏自动退化为自然流滚动；
- `pages/article-detail.{js,css}` + `pages/article/{toc,sidenotes,reading-dock,media-preloader}.{js,css}`：三栏沉浸阅读页（主模块控制在千行以内，目录/旁注/阅读浮坞/媒体预载拆分为操作宿主 Shadow DOM 的高内聚子控制器，评论区接入共享 `<yukilog-comment-thread>` 与 `<yukilog-comment-composer>`；**白纸一体式出血顶封刊头**随三档阅读布局同步缩放——横屏封面全幅清透渐层压底、竖屏/方图自动切换「清透柔焦氛围底幕 + 右侧完整无裁切立绘书封卡」并支持一键灯箱看原图、无封面或断链自动优雅降级为夜航柔彩顶封；刊头左上内嵌来源感知 `<yukilog-back-pill>`、右上展示系列与分类胶囊；左侧视口全程固定无横滚联动目录与进度轨，不随正文上下漂移；右侧宽屏 Tufte 正文同行挂边粉菱形多级旁注 + 文内点击弹出可无限叠层多级旁注卡片（采用统一 Token 层级 `--yk-z-modal + 40` 不抢占 Top Layer，挂边旁注与弹出旁注均独立加载共享 KaTeX 样式表并执行 `enhanceProse` 行内公式/剧透增强，渲染后自动重排与复校定位，且绝不污染地址栏 URL）；完整接入三种入场与退场编排：① 从卡片经共享封面 FLIP 落位后触发「刊头角标分翼展开 + 标题上浮 + 白纸正文 `clip-path` 自顶向下卷轴展开 + 目录条目级联与底角浮件浮入」，点击返回或浏览器后退时反向收卷退场并将刊头缩回原卡；② 文内系列上下篇与左下角选集浮窗采用轻盈左右「书页翻篇」切篇；③ 从搜索/站点脉搏/无图入口/有章系列节列表进入走壁纸樱雪斜切 + `0.8x` 分幕入场；文末 `CC BY-NC-SA 4.0` 版权小卡片、文末返回行与右下角 `.reading-dock` 均挂载共享 `<yukilog-action-menu>`（统一提供「复制文章链接 / 保存文章海报 / 复制文章海报」，由 `shared/core/yukilog-share.js` 与 `shared/components/share-poster.css` 离屏 2× 渲染文章书签海报卡，无封面自动回退夜航柔彩渐变书签底纹）、支持共享封面 FLIP 衔接的封面背景化上下篇卡片、失焦自动收起两级楼中楼评论区——展示经服务端鉴权的「站长」标、多级回退真实头像、站点域名与邮箱，不展示 UA，站长登录后发表即刻公开并原地刷新；右下角与回顶环齐平的一键跳评论/回正文按钮（平滑滚动期间自动禁用防连点并屏蔽 `#reading-dock` 穿透 `pointerdown`，基于原生 `scrollend` 瞬时解锁并在长文懒图撑高页面时自动补跑一次校准，兼顾 0 评论短评论区贴底可见性判定）、文章分享浮钮与阅读设置浮窗——三档布局/三档字号/代码显示/**4 档媒体预载滑块（`自动 / 25% / 50% / 全量`）**/复制链接，并内置正文 `<video>` 播放卡顿侦测（捕获非拖动/非冷启动 `waiting`/`stalled`，自动在阅读工具钮上方弹出可关闭/一键设为 50% 轻气泡提示），与阅读设置/选集浮窗互斥展开零重叠；左下角系列文章专属非侵入选集浮窗；移动端（`<= 680px`）自动隐藏外层壳 `.to-top` 与独立 `.episodes-fab`，将「选集 / 目录 / 评论 / 分享 / 工具 | 回顶」统一收口为底部居中单行毛玻璃悬浮胶囊条（适配 `env(safe-area-inset-bottom)`），全部浮窗居中向上展开零遮挡）；
- `pages/series.js`（聚合入口） + `pages/series-list.{js,css}` + `pages/series-detail.{js,css}`：列表与详情拆分为独立模块。列表页采用持久化外壳与桌面端 `100dvh` **横向卷轴画廊书架**（横屏海报与竖屏书封按自然宽高比舒展并肩，移动端 `<= 760px` 自动停用横滚克隆与进度轨、切为纵向堆叠的 `16:10` 全幅海报卡，顶部双徽标单行自适应防折行，桌面支持鼠标滚轮阻尼横翻、被动 `pointermove` 拖拽、键盘 `←/→` 与底部可点击毛玻璃蓝粉渐变进度轨；斜切后按「刊头揭幕 → 画廊视窗左→右 `clip-path` 展卷 + 视口内卡片独立 `translate` 横向错落滑入 → 底部进度轨浮起展开」分幕入场，与边缘缩放物理循环零冲突）；系列详情页统一桌面 `100dvh` 固定封面刊头（唯一 `<yukilog-back-pill tone="on-media">` 嵌于刊头右上，右下附「从头开始读」与「订阅本系列」），并根据系列结构自动切换双形态：无章纯篇（如 `Arch Linux: 折腾日记`）直接复用共享 `<yukilog-article-shelf>` 同源 `3×2 / 2×3` 展柜与 `<yukilog-pager>`（卡片已接入共享封面 FLIP 进文章与返回缩回归位）；有章—节（如 `ShellStory`）呈现顶部章节快捷横向跳转胶囊 + 横向卷轴式「章卷舞台」（鼠标滚轮智能横向翻章、每章内部独立纵滚时间轴节列表，节缩略图统一使用 `<yukilog-cover>` 兜底，节条目与「从头开始读」走樱雪斜切进文章）；
- `pages/dynamics.{js,css}`：桌面端锁定一屏 `100dvh` 双栏互动工作台（固定紧凑刊头含右上总条数；左栏持久化独立滚动动态卡片，正文高度超出 `260px`（含 `36px` 容差防轻度溢出误折）时自动平滑折叠并叠加柔白底渐变与共享 `<yukilog-button>`「展开全文 / 收起正文」胶囊按钮，通过 `ResizeObserver` 自适应异步公式/图表/插图高度变化，经直达链接 `/dynamics/:id` 或搜索命中 `?hl=` 进入的目标动态自动展开；支持九宫格灯箱、双向心跳点赞、选中态蓝粉竖条，切换与点赞零重绘零抖动；每条动态底栏右侧挂载共享 `<yukilog-action-menu>` 分享按钮，展开「复制动态链接 / 保存动态为图片 / 复制动态为图片」三项动作，直出 8 位短 ID 永久直达链接 `/dynamics/<short_id>` 与纯前端 2× 高清纸面长图海报 PNG；支持通过 `/dynamics/:id`（兼容旧 `#dynamic-<uuid>`）自动跨页解析目标动态所在页码、选中并加载右侧评论区、居中滚动与冰蓝高亮脉冲；右栏天然常驻楼中楼评论互动面板，完整支持两级嵌套回复、服务端鉴权「站长」标、多级回退头像、站点域名/邮箱展示（不展示 UA）、站长登录后发评免审即显与底部展开式回复输入；斜切后呈现「刊头揭幕 → 左动态流浮起 + 右评论台对向滑入」分幕落座）；移动端评论区自动变身为底部圆角抽屉；
- `pages/friends.{js,css}` + `components/friend-bond.{js,css}`：持久化外壳架构，桌面端 `100dvh` 固定刊头（右上同行者总数、右下「随机串门 ↗」按钮）+ 左栏「顶部持久化 `2×2` 特别同行者双卡联动展台 `<yukilog-friend-bond>`（由后台友链 `is_special_bond` 配置驱动，经 `/api/public/friends` 的 `isSpecialBond` 下发，左本站名片 + 右匹配友链卡错相轻柔飘动、中央 P-QRS-T 心电图流光波形连接、复用 `hero-title` `460ms` 脆弹节奏的跳动爱心与悬停/点击微爆发、卡片边缘缓缓飘出并渐隐的 `♡ ☆ ♥︎ ★ ✦ ✧ ♪` 字符）+ 下方 `2×4`（每页 8 张）分页同行名片墙与底部共享 `<yukilog-pager>`（支持键盘 `←/→` 翻页，翻页仅局部刷新下方网格，顶部联动展台动画全程零中断）」+ 右栏常驻「本站名片一键复制」与「实时名片预览交换申请表」（输入与切抽屉零丢焦；斜切后左栏与右双侧卡依次滑入）；移动端申请表转为底部抽屉；
- `components/subscribe-modal.{js,css}`（`<yukilog-subscribe-modal>`）：全站统一订阅中心弹窗（可由顶部左胶囊第 3 枚正圆铃铛图标，或文章/系列/动态页刊头右下角显眼订阅按钮打开），汇集 `/feed.xml`、`/feeds/articles.xml`、`/feeds/dynamics.xml`、`/feeds/series.xml` 及单系列专属 `/feeds/series/{slug}.xml` 一键复制，并集成带 10 分钟静默合并防风暴机制的邮件订阅；
- `pages/search.{js,css}` + `shared/core/highlight.js`：全站公开内容搜索工作台（仅检索「文章 / 系列 / 动态」，排除评论与友链保护隐私），支持全局 `/` 与 `Ctrl/Cmd+K` 快捷键、多词空格检索、范围与排序弹簧胶囊、折叠式分类/标签/系列筛选与轻量双端年月时间滑块、命中来源徽标（摘要优先 > 正文命中）与关键词高亮片段，点击结果携带 `?hl=<matchText>#<matchHeadingId>` 落地详情页后通过 `TreeWalker` 自动展开折叠块并精准滚动脉冲高亮命中句；斜切后以「刊头画线 → 搜索胶囊上浮扩张并绽放一次冰蓝樱粉聚焦光晕 + 桌面端静默自动聚焦 → 控制带与探索分组依次浮现」分幕就绪；
- `pages/not-found.{js,css}`（`/404` 及未匹配路径）：通透居中治愈系 **`4 [可摸头站点头像] 4`** 星轨舞台（`4 [头像] 4` 与「返回首页 / 随机跳转（文章+系列+动态统一随机池）/ 来玩游戏！（直达 `/arcade`）」三按钮绝对居中锁死零位移），头像正上方浮现 Q 弹果冻对话气泡；每次点击「摸摸头」触发纯合成器无重排弹跳腮红、星心粒子并依次发射 6 枚带**真实站点图标**的彩蛋卫星入驻**多倾角独立顺逆时针椭圆轨道**（原神官网 / Arch Wiki / Konachan / Bilibili / X / GitHub），6 枚全入轨后继续摸头采用**抽陀螺惯性物理**按轮询为单颗卫星叠加平滑加速冲量（越抽越快、零回弹顿挫，停手后极轻阻尼顺滑滑行回落，不再全轨闪蓝光）；鼠标移入或聚焦任意卫星时该星丝滑刹停、绽放樱粉星光并点亮其专属斜轨（其余轨道轻缓慢放）；
- `arcade/{registry,saves,save-modal,hub,art/*,games/*}`（`/arcade`「游戏厅」）：可插拔多游戏管理器 `<yukilog-arcade-hub>` + 声明式游戏注册表 `registry.js`（含 `mobileSupported` 与 `hasMobileThumbDock` 能力元数据）+ 统一本地存档与跨设备编解码引擎 `saves.js` + `<yukilog-arcade-save-modal>` 存档管理弹窗 + 5 张定制夜樱二次元主视觉封面（`art/{2048,2099,1999,2002,2067}.webp`）+ 5 款全屏暗夜星光琉璃机台游戏插件——① **《夜樱 2048》**（`<yukilog-game-2048>`，暗夜琉璃双模 `8×8 巨盘 / 4×4 经典` 切换、双层 Tile-ID 真物理滑行、边缘撞击星光弧与微震、合并樱瓣粒子与原地爆分、全 16 阶高对比度水晶色盘与内凹星蓝空槽、五声音阶多消错峰琶音与 `Z` 键单步撤回，双模式独立自动续玩；移动端/粗指针自动启用轻量性能管线：锁定 `DPR = 1`、静态单帧预绘星空零常驻 rAF、按需启动/自动停帧的合并特效循环、关闭高耗 `lighter`/径向辉光/`strokeText` 与方块叠层伪元素、缓存棋盘几何矩形消除合并热路径同步回流、`localStorage` 防抖落盘、紧凑 4 音琶音上限，并在棋盘正下方提供单手拇指操作栏 `#mobile-thumb-dock`——宽幅 `撤回一步` 主胶囊 + 静音 + 重开，同时隐藏顶栏冗余按钮与键盘说明）；② **《夜樱 2099》**（`<yukilog-game-2099>`，68:32 暗夜星轨塔防肉鸽，含 6 大均衡主武器模板、12 通用 + 24 专属双分支强化卡与硬排重换一批、3 套双卡/跨流派星轨共鸣、每 5 波二阶段星渊 Boss 与 8 件可叠阶金色副武装遗物、分段指数增长敌群血量/移速/跃迁下潜曲线、6 秒热能过载同心圆角柔晕与流星延长、高对比度伤害飘字、战败 DPS 复盘、波次/抽卡检查点自动存档与 Web Audio 合成音效）；③ **《夜樱 1999》**（`<yukilog-game-1999>`，70:30 星图魔物扫雷，含 5 阶手绘二次元 SVG 星灵立绘、标准 `16×16` / 深渊 `20×16` 双图、首击必开 0 安全区与保底 `1` 线索、动态剩余等级之和 4 阶色相解耦数字与翡翠星辉安全洞察连开、升级点亮已标星印、智能 `level+1` 右键标印/数字键 `1–5` 速标与图鉴已标计数、双图独立实时自动存档与竖琴星铃合成音效）；④ **《夜樱 2002》**（`<yukilog-game-2002>`，72:28 终端星流打字防线，含极客终端 / 星夜词库 800+ 词分级切换、翡翠极光夜幕与底部流金联动发光水晶机械键帽阵、5 种菱晶星舰含裂解母舰/流金流星/每 4 波三盾 Boss、中文输入法物理键位自动兜底与高对比度多轮防重叠词牌、满能 `Enter`/`Space` 极光 EMP 清屏、波次检查点自动存档与安全续战就绪层及实时 WPM/准确率/连击遥测）；⑤ **《夜樱 2067》**（`<yukilog-game-2067>`，单键空格驱动的无限纸带真·图灵机与星空时钟伴侣：全新定制特写比耶主视觉封面 `art/2067.webp`，基于 Lya / 小恋自设抠透对齐的 3 套 Q 版手绘精灵图集 `art/lya-2067.webp`（站立眨眼/害羞/打盹）+ `art/lya-dance-2067.webp`（4 帧「书记摇」+ 4 帧「萝莉摇」舞蹈循环）+ `art/lya-poses-2067.webp`（比耶/叉腰/耍帅/欢呼 4 组活力循环 Pose）与 3×1 白粉猫精灵图 `art/cat-2067.webp`（坐/跑/睡 + 点击撸猫与连撸 3 次转圈卖萌彩蛋）；移动以**多段动态残影拖尾 + 横向速度线瞬移 + 落点果冻弹跳切换新 Pose/舞蹈**呈现；夜空持续划过随机流星并按概率或在停机/里程碑时刻触发浪漫夜樱**流星雨**；天空居中大号本地实时时钟（`--yk-text-hero`）、固定悬于小恋头顶且零抖动的带尖角对话气泡，以及纸带正下方带向上 `▲` 箭头直指当前脚下砖块的读写头操作提示（如 `脚下 6 → 改成 7 · 右移 4 格`）；手打/长按空格严格锁死 `2.5 步/秒`（`400ms`）杜绝连发闪烁、`Autoplay` 严格 `0.5×`（`800ms`）；默认采用官方计榜《6/7 漫游》规则 `6→7 右 4 / 7→6 左 3`，并内置挂载于 `.stage-wrap` 外层防裁剪的暗夜 3-Tab 可视化「**图灵工坊**」（`<yukilog-turing-workshop>`，顶栏支持「+ 新建空白」自定义模板，支持 6 字符 `{_, 6, 7, *, #, X}` 图灵完备规则积木行一键编辑、画布「编辑地图」点击改砖、可点击改起点的实时迷你纸带预览、原生纸带/统计 `7` 解码、停机文案替换与沙盒 `4×` 快进、内置纯 6/7 语义的「6/7 翻面 / 回文检测 / 忙碌海狸 BB-3」经典预设及 `YKTM1Z.` 压缩签名程序码与 `.json` 跨人分享；仅官方规则计入全站步数榜，榜单与站点脉搏均按 `步` 计量）；大厅沿用全站 `<yukilog-page-head compact>` 刊头背景（右下新增「存档管理」入口），采用**全幅原画海报叠压卡**（6 段缓动夜靛柔雾遮罩 + 左上带「有存档」进度徽标 + 右上实底琉璃榜首胶囊 + 左下参考 `<yukilog-series-spot>` 大字阶标题与悬停流光下划线/自然简介 + 右下 `<yukilog-button size="md">` 玩法说明（后台配置了 LianMarkup 说明时展示，点击打开右侧 `<yukilog-drawer>` `<yukilog-prose>` 抽屉；全屏机台顶栏同步提供「说明」入口并自动暂停游戏）、排行榜与开始游玩胶囊，桌面 `100dvh` 宽松容纳 `2×2` 海报与 `<yukilog-pager>` 键盘 `←/→` 分页）并严格按 `/api/public/arcade/games` 响应过滤已下架游戏、遵循后台 `sortOrder` 排序并合并展示实时榜首与记录数（直达已下架游戏深链时平滑留在厅内并轻提示；移动端/触屏视口自动仅展示适配触控的《夜樱 2048》与《夜樱 2067》，大厅卡片顶栏单行精简并在底部轻量标注其余桌面端游戏，深链访问桌面端游戏时温和留厅提示；任意进行中的游戏点击重开均自动暂停并经 `confirmModal()` 二次确认防误删存档）；**大厅与全屏机台切换全面接入全站壁纸樱雪斜切转场 `runSceneTransition`**（进游戏并行预加载模块并于中点直接 `hidden` 移出大厅渲染树，退场先落盘存档并暂停当前机台、中点卸载并触发大厅卡片错落归位）；全模块执行零 `backdrop-filter` / 零 `ctx.shadowBlur` / 零常驻 `will-change` 与 `contain: layout paint style` 渲染隔离、Canvas DPR 封顶 `1.5`、静态夜空/航道/26 键底座离屏预烘焙、`visibilitychange` 与 `yukilog:transition-state` 真正取消 rAF 停帧及空闲态 ~24fps 降频，整体采用统一 4 级明度阶梯的暗夜星光琉璃机台风格（100% `--yk-*` Token 与 `<yukilog-*>` 组件）；**统一本地存档与跨设备导入/导出**（`localStorage` 键 `yukilog.arcade.save.v1` 自动记忆全部 5 款游戏进度、昵称、静音与模式偏好；大厅刊头与全屏顶栏均可打开 `<yukilog-arcade-save-modal>` 下载/上传 `.json` 文件或复制/粘贴 `YKS1Z.`/`YKS1.` 压缩短存档码，内置 64 位完整性校验与逐游戏结构/数学反篡改校验，支持「合并保留较新 / 完全覆盖」并实时热加载当前机台）；右侧通过共享 `<yukilog-drawer placement="right">` 统一承载实时数据库 Top 10 榜单与昵称提交（多模式游戏顶部配备共享 `<yukilog-segmented>` 自由切换 `8×8 巨盘 / 4×4 经典`、`标准 / 深渊`、`极客 / 星夜` 等分模式榜单，大厅卡片同步展示偏好/活跃模式榜首与全模式总记录数，并支持 `/arcade?game=<id>&variant=<variant>` 深链直达对应模式；开合抽屉绝不中断棋局/画布，榜单成绩仍 100% 走后端数据库、按同昵称择优覆盖防刷榜并区分提示「首次上榜 / 打破旧纪录 / 保留原最高记录」，提交成功后同步失效 `/api/public/pulse` 缓存即时刷新首页站点脉搏）；
- **公开评论与细节精修**：文章与动态评论区统一接入 `<yukilog-comment-preview>` 实时名片预览（输入昵称/邮箱/站点时防抖预览头像与公开展示形态）、访客身份 `localStorage` 记忆与 `/api/public/viewer` 站长自动预填、统一 `Ctrl+Enter` 发送、待审评论本地乐观回显、楼中楼 `reply_to_comment_id` `@对方` 徽标与 `#comment-<id>` 正文增强后二次校正锚点定位；文章页 `<= 1339px` 右下 `.reading-dock` 新增目录抽屉钮（`<yukilog-drawer placement="right">`）、小屏浮窗防溢出与统一 `#tag` 跳转 `/articles?tag=<slug>`；公开站隐藏 0 篇文章的空系列，系列文章缺 `series_order` 时自动降级按发布时间提供上下章导航，无章系列详情将 `page`/`order` 同步至 URL Query，横向卷轴克隆段标注 `aria-hidden="true"` 与 `inert`。

## 共享正文渲染与增强

- 服务端用 `lianmarkup` crate 解析 `.ly` 正文，`syntect` 高亮代码块，`ammonia` 严格消毒；
- 互动版 `<yukilog-prose>` 与 SSR 书简版共用从上游 `~/YeaSrine/LianMarkup` 单向同步的 `hanakoi/shared/lianmarkup/prose.css` 与 `prose-enhance.js`（列表编号、多栏网格、卡片组、同组图片平铺带、音视频混排组、从 0 开始的代码行号、自动换行、代码复制角标，并仅在页面存在公式或图表时从 `/static/vendor/{katex,mermaid}` 按需懒加载 KaTeX 与 Mermaid）；在文章详情页启用 `<yukilog-prose heading-anchors>` 后，自动为正文内所有带 `id` 锚点的标题挂载柔和链接图标按钮（悬停显显 `<yukilog-tooltip>`「复制本节链接」、点击复制规范地址 `https://<host>/articles/<slug>#<id>` 并切为绿色对勾与 Toast 提示，绝不污染当前地址栏 hash；访客打开带 `#<id>` 的分享链接时自动展开祖先折叠块、平滑定位并柔和脉冲高亮该标题，同页 `hashchange` 同步支持）；
- `?ssr=1` 书简版采用「渐进增强纯内容纸面架构」：彻底移除了 Rust 模板中 460+ 行陈旧内联 CSS，直接复用 `/static/shared/tokens/tokens.css`、`/static/shared/lianmarkup/prose.css` 与外置 `/static/shared/ssr/paper.css`；顶栏齐全（含「系列」与动态保留当前 Query 的「沉浸版 ↗」切换），交互全面使用原生 `<details>` 与锚点重定向 `<form>`（无 JS 与 AI 爬虫 100% 可读可操作、绝不跳顶）；补齐文章 `allow_comments = false` 关闭评论判定、文章/动态无 JS 二级评论回复表单、动态评论提交 `?comment=sent` 成功提示、动态列表点赞按 `return_to` 跳回 `#dynamic-<id>` 原位、搜索多词大小写无关安全高亮，以及隐藏空系列与暖心 SSR 404 纸面页，并仅在正文含多媒体/公式/卡片/代码时按需渐进注入共享 `prose-enhance.js` 与 `bindProseWheel`。

- 文章沉浸版右下角阅读设置复用 `<yukilog-toggle>` 与 4 档刻度滑块，可独立切换代码行号（默认显示，从 0 开始）、自动换行（默认关闭）以及**媒体预载档位**（`自动 / 25% / 50% / 全量`，默认 `自动`）；`reading-prefs.js` 将全部偏好持久化。非自动档位下，`media-preloader.js` 将正文图片切为 `loading="eager"` 并按同源 `HEAD` 探测媒体大小后，单并发顺序拉取 `Range: bytes=0-25%` / `0-50%` 完整 `206` 分片（上调档位仅增量续拉未覆盖区间，绝不重复下载）或在 `全量` 档下完整缓存并在未开播时静默绑定本地 `blob:` URL（配合 Nginx `media-src 'self' blob:` CSP，切回自动或离页即时中止并回收 `ObjectURL`）。书简版 JS 渐进增强沿用相同代码显示默认值。

## SEO 与 Feed

- `/feed.xml`、`/feeds/articles.xml`、`/feeds/dynamics.xml`、`/feeds/series.xml`、`/feeds/series/{slug}.xml`：全站/文章/动态/全系列/单系列 RSS 2.0；
- `/favicon.ico`：自动 `302` 重定向至站点头像（本地优先 + 外链回退）；
- `/sitemap.xml` 与 `/robots.txt`：覆盖首页、列表页、全部已发布系列与文章详情，禁止收录 `/admin` 与 `/api`；
- SSR 页面统一输出 canonical、Open Graph、Twitter Card，文章详情页输出转义后的 `Article` JSON-LD。

## 运行性能（2026-12-19）

- 首屏壳提前发现共享组件基类、Shadow DOM 重置 CSS 与应用 CSS；保留原生 ESM、外置样式与构造样式表缓存。
- 订阅弹窗在点击时动态导入，导入完成后补齐站点数据。
- 自动模块预热仅覆盖文章列表与系列；省流或 2G 网络跳过，每个模块分别等待空闲，后台页面或待处理输入时延后。悬停与按下预取继续保留。
- 文章滚动通过 rAF 合并，缓存当前正文标题节点，目录位置仍实时读取以兼容图片加载及正文增强引起的高度变化；进度读数只在变化时更新，卸载时取消排队帧。
- 系列卡片的尺寸读取集中在样式写入前；Hero 视差在后台和视口外停止推进。
- HTTP/2、gzip、图片懒加载及字体切片沿用现有实现。未版本化的 JS/CSS 不启用 immutable 长缓存，避免部署后使用旧依赖。

验收需覆盖冷启动、长文章、系列横滚、跨页及订阅首次打开；在真实浏览器录制网络与 Performance，比较开屏遮挡、长任务、掉帧和连续导航内存。源码改进不能代替线上性能数据。

### 本地浏览器验证（2026-12-20）

Chrome 无头浏览器在隔离快照环境验证首页、文章列表、系列与动态四条路由：无未捕获脚本错误；点击处理器触发前订阅组件均未注册，触发后均成功注册并显示 dialog。所有页面入口统一使用 `components/subscribe-loader.js`，避免路由静态引用重新把弹窗带回加载链。首页浮动导航在首屏不可见，因此这项测试通过程序触发按钮，仅验证加载与弹窗逻辑，不代表真实点击可达性已全面验收。

本轮单次采样：首页 2 个长任务（50/56ms），文章列表与系列无长任务，动态 1 个（55ms）。无改动前同条件基线，不能计算提速百分比，也不代表生产环境移动设备表现。审计脚本和采样 JSON 保存在不入库的 `.build-tmp/`。现有媒体系统已提供 card/thumb 变体，文章封面 API 已消费 card；无需重复建立图片派生管线。版本化静态长缓存仍需单独完成发布链设计与验证。

### 导航与滚动验证（2026-12-20）

桌面 1440×900 与移动 390×844 下，文章展柜进入文章 `/articles/shellstory-02-06`、挂载正文并返回列表，无未捕获脚本异常和文档横向溢出，返回列表均有 6 张卡片。单轮 90 帧采样未见超过 34ms 的间隔；这是本机无头浏览器结果，不能外推移动真机或线上收益。

目录进度条改为固定轨道高度配合 `scaleY`，使用现有动效 Token，避免每次百分比变化修改高度；评论区位置在本轮样式写入前读取。应用卸载时取消预热 timer 和 idle callback，防止残留调度。标题位置仍实时读取，以兼容入场动画、图片和正文增强。

补充滚轮输入后，两种视口均滚至约 1956px；桌面最大帧间隔 17.4ms、移动视口 16.9ms，各 90 帧中超过 34ms 的帧均为 0。报告位于 `.build-tmp/perf-navigation.json`。该采样没有做 CPU 降速、触屏手势或改动前基线对照。

### 共享封面转场交接修复（2026-12-20）

文章目标页在连接 DOM 前接收 `setMorphHold(true)`，复用页面时也在更新 slug 前设置，避免缓存命中时先启动普通入场动画再补隐藏状态。暂候刊头增加 `visibility: hidden`，防止 WAAPI opacity 动画覆盖 CSS 隐藏规则；保留布局测量，不改 DOM 或共享封面 FLIP 架构。飞行结束后仍通过 `prepareMorphHandoff` 显示真实封面，等待两帧再撤去浮层。

Chrome 桌面与 390px 移动视口逐帧检查：各采样 138 帧，其中 40 帧处于暂候状态，目标刊头提前可见帧均为 0，交接均为 2 帧，最终刊头恢复 visible / opacity 1，未捕获脚本错误为 0。报告保存在 `.build-tmp/cover-handoff.json`；不代表所有设备、图片方向与快速连续导航场景均已覆盖。

系列横滚补测：1440px 桌面普通与减少动效模式下，滚轮输入均使轨道由 0 滚至 97px（当前数据的最大可滚范围），无脚本异常。缓存策略沿用现有 HTTP/2、gzip、内容寻址媒体一年缓存与未版本化静态模块短缓存；没有为原路径模块启用 immutable，避免破坏发布更新。性能优化不新增框架、构建工具或图片派生体系。

### 封面回归矩阵与取消修复（2026-12-20）

本地 Chrome 使用请求拦截构造横图（1200×600）、竖图（600×1200），不修改数据库或生产媒体。覆盖桌面 1440×900 与移动视口 390×844：横图进入/返回、竖图进入/返回、详情响应延迟 1200ms 且目标图片延迟 1400ms、间隔 40ms 连点不同文章、点击后 90ms 提前后退、点击后 500ms 飞行中后退。连续点击产生两条历史记录，检查第一次后退恢复前篇、第二次恢复列表。

回归发现并修复两处取消问题：

- 后退发生于文章挂载前时，挂载路由仍是来源列表，原判定会当作未切页，保留已退场/隐藏的源卡片。现在识别待挂载导航被后退取消的情况，重新挂载来源页并走正常路由恢复。
- 场景转场取代封面飞行时，旧任务虽被序列号取消，旧 morph 浮层仍可能 active。现在在场景转场开始时清除旧 morph 图层及动画，避免残影。

检查目标刊头暂候期提前可见帧、结束后 holding/浮层残留、实际路由、后退列表卡片数量与提前后退时卡片可见性，以及未捕获脚本异常。测试脚本位于 `.build-tmp/shots/cover-matrix.mjs`，结果位于 `.build-tmp/cover-matrix*.json`；均不随生产部署。合成图片用于时序与比例分支验证，不替代真实设备画质和触摸手势测试。

最终按用例汇总 12/12 通过：横图/竖图/慢加载六组，以及取消修复后重跑的提前后退/飞行中后退/连续点击六组。全部目标提前可见帧为 0、无结束后浮层或 holding 残留、无脚本异常。汇总为 `.build-tmp/cover-regression-summary.json`。前端全量语法检查及 `git diff --check` 通过。
