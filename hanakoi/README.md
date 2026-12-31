# hanakoi

YukiLog 纯原生零构建前端（标准 HTML + 独立 CSS + 原生 ES Modules JS + `<yukilog-*>` Web Components；彻底零 Node.js、零打包器、零前端第三方框架）。

## 目录结构

- `shared/`：全站共享基础设施（公开站、管理端与 SSR 书简版共用）
  - `tokens/`：按域拆分的设计 Token 体系（跨端核心 `base.css` 含色彩/字号/间距/圆角/阴影/层级/动效与 6 组封面渐变对、`public.css` 公开站首屏/羁绊/舞台/搜索 Token、`article.css` 正文/旁注与 `--lm-*` 映射、`game.css` 电玩厅暗夜作用域/OLED 底色/Canvas 色板/机台光效、`admin.css` 管理端侧栏与登录/检查栏 Token、独立按频分片 WOFF2 字体声明 `fonts.css`：寒蝉全圆 `unicode-range` 切片 + FiraCode 无损 WOFF2）、基础重置（`reset.css`）、Shadow DOM 共享底座（`shadow-reset.css`：`.is-hidden`、`.yk-pill-thumb` 弹簧滑块、`.yk-search-hit` 定位高亮、柔和 `::selection` 与防 `img` 蓝选拖拽）与硬件 SVG 光标外置样式（`cursor-hide.css`，指向 `assets/cursors/blade*.svg`，零 `cursor: none`）
  - `copy/`：UI 文案字典（`common.js` / `public.js` / `admin.js` / `yuki-editor.js`），严禁在页面逻辑内散落硬编码 UI 文案
  - `core/`：Web Components 基类（`element.js`、`loadStyleSheet` 零闪烁外置样式加载）、防 XSS 模板引擎（`html.js`）、路由（`router.js`）、全站导航历史与滚动进度恢复（`nav-state.js`）、响应式阅读偏好 Store（`reading-prefs.js`）、格式化与安全 `cssUrl` 转义（`format.js`）、HTTP 客户端（`http.js`，含支持 `XMLHttpRequest` 实时字节进度的 `apiUpload`）、流体动效内核（`motion.js`）、跨页正文精准定位高亮（`highlight.js`）、LianMarkup 感知全角/半角标点扫描引擎（`punctuation.js`）、评论头像多级回退链与域名解析工具（`avatar.js`、`comment-avatar.js` 含客户端实时候选链解析与访客身份记忆）、零依赖二维码 SVG 生成器（`qrcode.js`）与统一纯前端 2× 分享海报引擎（`yukilog-share.js`，配套外置 `widgets/share-poster.css`，同时驱动动态长图海报与文章书签海报卡）
  - `ui/`（L1 原子组件层，零业务 API 依赖、禁止反向依赖 `shared/widgets/`）：拆分为公开站精简入口 `public.js`（含 `icon`、`button`（支持 `icon`/`size="xs"`）、`badge`（支持 `size="xs"`/`variant="soft|solid|glass"`）、`chip`（支持 `active`/`removable`/`count`/`tone`/`size`）、`avatar`、`action-menu`、`card`/`panel`、`input`、`textarea`、`select`（原位更新键盘高亮零失焦）、`checkbox`、`segmented`、`pager`、`back-pill`、`toast`、`tooltip`、`cursor`（公开沉浸版与管理端共用硬件 SVG 光标 + 离屏 2× Sprite Atlas 脏矩形夜航星符点击粒子，空闲零显存/零 rAF）、`progress`、`empty`（含 `variant="surface"` 与 `<yukilog-skeleton variant="grid">`）、`image-viewer`（支持双指缩放、左右滑切、底部图注与原图打开/下载）、`cover`、`drawer`、`filter-bar`（跨端毛玻璃筛选工具栏）、`section-head`（跨端分区标题头））与管理端全量入口 `index.js`（补充 `toggle`、`modal`（默认 `layer="overlay"` 严守 `--yk-z-modal` 阶梯并内置多弹窗 LIFO 栈序与背景防滚锁，可选 `layer="dialog"`）、`confirm-modal`（命令式 `confirmModal()`）、`tabs`、`stat-card`（原子指标晶卡）、`form-field`（原子表单字段外壳）、`kv-row`（原子键值信息行））；`<yukilog-tooltip>` 单例自动接管全站 `[data-tip]`；`<yukilog-image-viewer>` 采用普通层级叠层（`--yk-z-lightbox: 400`）确保全站自定义光标与 Toast 不被 Top Layer 遮挡
  - `widgets/`（L2 跨端共享业务挂件层）：拆分为公开站入口 `public.js`（仅含 `prose`（幂等挂载防重复重跑 KaTeX/Mermaid）、`comment-images`、`comment-preview`、`comment-uploader`）与管理端全量入口 `index.js`（补充 `tag-input`、`editor`（按需动态加载 CodeMirror 6，支持 `view`/`scrollDOM`/`getCursorPosition()`/`cursor-change`/`editor-scroll`、`revealLine()`、`getViewportAnchor()`、`getScrollTop()`/`setScrollTop()`、`focus({ preventScroll })` 与零重排 `applyMarkedReplacements()`）、`punctuation-modal`、`media-picker`、`focal-picker`，另含共享样式 `comment-media.css`、`share-poster.css`）
  - `lianmarkup/`：由上游 `../LianMarkup` 单向同步的正文渲染样式/增强与 CodeMirror 6 源码编辑器（只同步不直接修改）
  - `ssr/`：书简版（`?ssr=1`）极简纯内容纸面样式表（`paper.css`，与 `tokens/{base,article}.css` / `prose.css` 配合使用）
  - `assets/`：本地自托管字体、静态 SVG 图标与原生硬件光标 SVG（`cursors/blade.svg`、`cursors/blade-pointer.svg`）
- `public/`：公开站沉浸版（`?ssr=0`）外壳、API 客户端、L2 公开业务挂件 `widgets/`（`prelude`、`atmosphere`、`transition-stage`、`hero`、`page-head`、`subscribe-loader`、`subscribe-modal`、`article-card`、`article-shelf`、`series-spot`、`friend-bond`、`comment-thread`、`comment-composer`）、可插拔电玩厅模块 `arcade/`（`catalog.js`、`registry.js`、`theme-tokens.js`、`saves.js`、`save-modal.{js,css}`、`copy/arcade-*.js`、`hub.{js,css}`、`art/*.webp` 与 5 款游戏 `games/{sakura-2048,sakura-2099,sakura-1999,sakura-2002,sakura-2067}`，共享 `shared/tokens/game.css`）与 L3 模块化页面（首页、文章展柜、文章详情 + `pages/article/{toc,sidenotes,reading-dock,media-preloader}`、`series.js` 聚合入口 + `series-list` / `series-detail`、动态、友链、搜索工作台、极简治愈 `4 [摸摸头头像] 4` 页）
- `yuki-editor/`：独立解耦的纯原生双栏实时 LianMarkup 写作引擎 `<yuki-editor>`（零 `admin/*` 依赖，含 `yuki-editor.{js,css}`、`preview-stage.{js,css}`、`scroll-sync.js`、`copy.js`、`index.js`；默认左右/竖屏上下自适应实时分栏 + 比例流式左目录/中正文/右旁注三栏预览 + 单向指数阻尼滚动跟随 + 26px 翡翠绿检查状态栏 + 长按 `Ctrl`/`⌘` 正中偏上快捷键速查窗）
- `admin/`：管理后台 SPA 外壳（夜航工作室毛玻璃登录页 + 顶部三胶囊浮动顶栏 + 文章编辑沉浸模式 `.is-immersive` 一键收起顶栏 + 全链路 100dvh 纵向 Flex 撑高）、L2 管理端业务挂件 `widgets/`（`<yukilog-dispatch-modal>`、动态视口容量计算器 `page-fit.js`、`index.js`）、共享编辑器样式 `shared/editor-shell.css` 与全部 L3 站务/写作页面（文章写作台搭载 `<yuki-editor>` 与右侧元信息抽屉；巨型工作台与子控制器拆分为 `pages/media/{helpers,media-card,upload-dock,external-scan,pair-review}`、`pages/series-edit/{outline,article-picker}`、`pages/status/telemetry`）
- `vendor/`：锁死版本的单文件静态引擎（`katex`、`mermaid`、`codemirror/lianmarkup-cm6.esm.js`），全部使用 `.js` 后缀兼容 Nginx 1.18，由上游单向同步

## 开发约定

1. **JS 与独立 `.css` 严格分离**：组件样式一律放同目录 `.css`，通过 `await loadStyleSheet(new URL('./xxx.css', import.meta.url))` 加载，禁止 JS 内联 CSS 或写静态内联 `style="..."`。
2. **优先复用共享组件**：返回胶囊用 `<yukilog-back-pill>`、分段胶囊用 `<yukilog-segmented>`、下拉选择用 `<yukilog-select>`、动作浮层菜单用 `<yukilog-action-menu>`、正文渲染用 `<yukilog-prose>`、源码编辑用 `<yukilog-editor>`、按钮用 `<yukilog-button>`，禁止在单页重复造轮子。
3. **局部更新防抖动**：涉及输入框、滚动列表或高频交互的页面采用持久化外壳 + 局部 `renderInto` 更新，避免整棵 DOM 重建导致丢焦或闪烁；自定义表单组件内部一律对原生 `input`/`change` 调用 `event.stopPropagation()`。

文章写作检查位于 `admin/state/article-checks.js`，元数据诊断复用现有导入格式，正文结构以后端检查模式的真实渲染产物为准，不另建 LianMarkup 解析器。共享 `<yukilog-editor>` 提供 `revealLine(number)`（1 起始、越界截取），只更新 CodeMirror 选区并滚动，不替换文档或清空撤销栈。UI 沿用 `article-edit.css` 外置样式、设计 Token、共享按钮与徽标，问题文案集中在 `shared/copy/admin.js`。
