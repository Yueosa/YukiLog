# hanakoi

YukiLog 纯原生零构建前端（标准 HTML + 独立 CSS + 原生 ES Modules `.js` + `<yukilog-*>` Web Components；彻底零 Node.js、零打包器、零第三方前端框架）。

完整架构原理、静态闭包与门禁规则见 [前端架构文档](../docs/dev/frontend.md) 与 [新功能前后端开发规范](../docs/dev/new-feature-playbook.md)。

## 目录结构（四层单向依赖）

- `shared/`：全站共享底座、L1 原子控件与 L2 跨端挂件
  - `tokens/`：按域拆分的设计 Token 样式表
    - `base.css`：跨端核心语义色、字号、间距、圆角、阴影、全局层级 `--yk-z-*`、动效与封面渐变对（引入 `fonts.css` 自托管 WOFF2 分片字体）
    - `reset.css`：基础文档重置
    - `shadow-reset.css`：Shadow DOM 共享底座（`.is-hidden`、`.yk-pill-thumb` 滑块唯一定义、`.yk-search-hit`、`[data-tip]`、柔和 `::selection` 与防 `img` 蓝选拖拽）
    - `public.css`：公开站首屏 Hero、羁绊卡片、舞台动效与搜索词元
    - `article.css`：正文阅读、旁注与上游 LianMarkup `--lm-*` 映射
    - `game.css`：电玩厅暗夜星光机台语义作用域、OLED 省电极暗底色与 Canvas 2D 色板（按需懒加载）
    - `admin.css`：管理后台顶栏、登录护照卡与检查栏词元
    - `cursor-hide.css`：硬件 SVG 光标切换样式（指向 `assets/cursors/blade*.svg`）
  - `copy/`：UI 文案字典（`common.js` / `public.js` / `admin.js` / `yuki-editor.js`），严禁在组件或页面逻辑内散落硬编码 UI 文案
  - `core/`：底层工具（`element.js`、`html.js`、`http.js`、`router.js`、`nav-state.js`、`reading-prefs.js`、`format.js`、`motion.js`、`highlight.js`、`punctuation.js`、`avatar.js`、`comment-avatar.js`、`qrcode.js`、`yukilog-share.js`）；严禁依赖 `shared/ui/`、`shared/widgets/`、`shared/lianmarkup/` 或站端文案
  - `ui/`（**L1 原子控件层**，零业务 API、严禁反向依赖 `widgets/` 或站端文案）：公开站精简入口 `public.js` 与管理端全量入口 `index.js`（含 `button`、`badge`、`chip`、`avatar`、`action-menu`、`card`、`input`、`textarea`、`select`、`checkbox`、`toggle`、`segmented`、`tabs`、`pager`、`back-pill`、`toast`、`tooltip`、`cursor`、`progress`、`empty`/`skeleton`、`image-viewer`、`cover`、`drawer`、`modal`、`confirm-modal`、`filter-bar`、`section-head`、`stat-card`、`form-field`、`kv-row`）
  - `widgets/`（**L2 跨端业务挂件层**）：公开站入口 `public.js`（`prose`、`comment-images`、`comment-preview`、`comment-uploader`）与管理端全量入口 `index.js`（补充按需懒加载 CodeMirror 6 的 `editor`、`tag-input`、`punctuation-modal`、`media-picker`、`focal-picker` 与共享样式 `comment-media.css`、`share-poster.css`）
  - `lianmarkup/`：由上游 `../LianMarkup` 单向同步的正文增强与编辑器模块（只同步不直接修改）
  - `ssr/`：书简版（`?ssr=1`）纯内容纸面样式表 `paper.css`
  - `assets/`：自托管字体、静态 SVG 图标与硬件光标 SVG
- `public/`：公开站沉浸版（`?ssr=0`）
  - `app.js` 与 `shell/{routes,nav-bar,mobile-drawer}.js`（L4 入口外壳，全部路由通过动态 `import()` 懒加载）
  - `api/`：公开 API 客户端
  - `widgets/`（L2 公开挂件：`prelude`、`atmosphere`、`transition-stage`、`hero`、`page-head`、`subscribe-loader`/`subscribe-modal`、`article-card`、`article-shelf`、`series-spot`、`friend-bond`、`comment-thread`、`comment-composer`）
  - `pages/`（L3 公开页面，严格 `< 1,000` 行；复杂页按职责拆分至子目录如 `pages/article/`）
  - `arcade/`（L4 可插拔电玩厅：纯叶子元数据 `catalog.js`、域内独立文案 `copy/arcade-*.js`、`theme-tokens.js`、`registry.js`、`saves.js`、`save-modal.{js,css}`、`hub.{js,css}`、`art/*.webp` 与 `games/*`，保持严格无环依赖）
- `yuki-editor/`：独立解耦的双栏实时 LianMarkup 写作引擎 `<yuki-editor>`（零 `admin/*` 依赖，详见 [YukiEditor 说明](yuki-editor/README.md)）
- `admin/`：管理后台 SPA
  - `app.js`（L4 外壳，全部页面动态 `import()` 懒加载）与 `state/`（`store.js` 零 UI 组件依赖、`article-checks.js`、`upload-batch.js`）
  - `widgets/`（L2 管理挂件：`<yukilog-dispatch-modal>` 与视口容量计算器 `page-fit.js`）与 `shared/editor-shell.css`
  - `pages/`（L3 后台路由页面，严格 `< 1,000` 行；巨型工作台按子模块拆入 `pages/media/`、`pages/series-edit/`、`pages/status/`、`pages/subscriptions/`、`pages/settings/` 等目录）
- `vendor/`：锁版本单文件引擎（`katex`、`mermaid`、`codemirror/lianmarkup-cm6.esm.js`），全部使用 `.js` 后缀兼容 Nginx 1.18，由上游单向同步并由 `VERSIONS.txt` 校验

## 核心开发红线

1. **样式与 Token**：独立 `.css` + `await loadStyleSheet(new URL('./xxx.css', import.meta.url))`；非 `shared/tokens/` CSS 严禁裸十六进制色值与野生数字 `z-index`；禁止静态内联 `style="..."` 布局属性。
2. **单向分层与按需懒加载**：严禁打破 `core → L1 ui → L2 widgets → L3 pages → L4 shells` 方向；严禁把页面、编辑器或管理端代码静态导入入口闭包；修改后运行 `../ops/check-architecture.sh` 验证全绿。
3. **表单、动效与局部更新**：禁用原生 `<select>` 与原生 `title`；页面容器动画严禁 `fill: 'both'`；Shadow DOM 自定义表单组件内部对原生 `input`/`change` 调用 `event.stopPropagation()`；涉及输入、滚动流与正文的页面采用持久化外壳 + 局部 `renderInto`。
