# 纯原生零构建前端架构（Hanakoi & SSR）

YukiLog 前端目录 `hanakoi/` 坚持**彻底零 Node.js、零打包器、零第三方前端框架**：仅依赖浏览器原生 HTML、独立 `.css`、原生 ES Modules（`.js` 后缀，严格兼容生产 Ubuntu Nginx 1.18 MIME 表）与 `<yukilog-*>` Web Components（Shadow DOM + `adoptedStyleSheets`）。

---

## 一、分域 Design Token 体系（`hanakoi/shared/tokens/`）

全站设计词元按域拆分为多张职责单一的样式表，由入口壳或按需组件分别挂载，避免跨端无关样式污染：

| 样式表 | 作用域与装载方 | 职责 |
| --- | --- | --- |
| `base.css` | 全站共享（公开 SPA / 管理端 / `?ssr=1` 书简版） | 单套「夜航」核心语义色、字号、间距、圆角、阴影、全局层级 `--yk-z-*`、动效时长、封面渐变对，并 `@import url('./fonts.css')` |
| `fonts.css` | 经 `base.css` 引入 | 自托管 WOFF2 字体声明（寒蝉全圆按频 `unicode-range` 分片 + FiraCode） |
| `reset.css` | 轻 DOM 页面基础重置 | 文档盒模型、默认排版与聚焦基础重置 |
| `shadow-reset.css` | 由 `YukilogElement` 基类自动注入每个 Shadow DOM | `.is-hidden`、`.yk-pill-thumb`（唯一合法滑块定位定义 `top: 0; left: 0`）、`.yk-search-hit`、`[data-tip]`、柔和 `::selection` 与防 `img` 蓝选拖拽 |
| `public.css` | 公开站 SPA 入口（`gateway.rs` 注入） | 公开站首屏 Hero、羁绊卡片、舞台动效与搜索工作台专属词元 |
| `article.css` | 公开站 SPA / 管理端 / `?ssr=1` 书简版 | 正文阅读节奏、Tufte 旁注与上游 LianMarkup `--lm-*` 词元桥接 |
| `game.css` | 由 `<yukilog-arcade-hub>` 与各游戏插件按需懒加载 | 电玩厅暗夜星光机台作用域、OLED 省电极暗底色、Canvas 2D 色板与局部层级/光效 |
| `admin.css` | 管理后台入口（`gateway.rs` 注入） | 后台工作台顶栏、登录护照卡、文章检查栏与表格词元 |
| `cursor-hide.css` | `<yukilog-cursor>` 动态启用 | 指向 `shared/assets/cursors/blade*.svg` 的硬件 SVG 光标切换（零 `cursor: none` 延迟） |

### CSS 与 JS Token 硬约束

- **零野生色值与零野生 `z-index`**：除 `shared/tokens/` 外，全仓所有 `.css` 禁止裸十六进制色值与数字 `z-index`，所有 `var(--yk-*)` 若无显式兜底值则必须在 `shared/tokens/` 或同文件声明（由 `ops/check-architecture.sh` 静态扫描验证）。
- **Canvas 2D 像素画例外约定**：普通游戏特效与背景色通过 `hanakoi/public/arcade/theme-tokens.js` 从 `game.css` 实时读取 CSS Token；仅纯角色像素精灵图（如 `hanakoi/public/arcade/games/sakura-2067/lya-sprites.js`）允许保留字面色表，并须在文件内显式标注 `/* @palette-exception: <reason> */`。
- **独立样式加载**：全部组件与页面 CSS 必须独立成 `.css` 文件并通过 `await loadStyleSheet(new URL('./xxx.css', import.meta.url))` 挂载；禁止 JS 内联 `<style>` 字符串或写静态内联 `style="..."` 布局属性（仅允许纯运行时数据绑定如焦点坐标或安全转义后的 `cssUrl(...)`）。

---

## 二、四层单向组件架构

前端严格执行由底层向上单向依赖的四层分层，越层或反向依赖会被 `ops/check-architecture.sh` 直接拦截：

```mermaid
flowchart LR
    Base["底座层\nshared/tokens · shared/copy · shared/core"] --> L1["L1 原子控件层\nshared/ui/"]
    L1 --> L2["L2 业务挂件层\nshared/widgets/ · public/widgets/ · admin/widgets/"]
    L2 --> L3["L3 路由页面层\npublic/pages/ · admin/pages/\n(每文件 < 1,000 行)"]
    L3 --> L4["L4 入口外壳与独立模块\npublic/app.js · admin/app.js\npublic/arcade/ · yuki-editor/"]
```

- **底座层**：
  - `shared/core/`：`element.js`（`YukilogElement` / `defineElement` / `loadStyleSheet`）、`html.js`（防 XSS 模板标签 `html` / `rawHtml` / `renderInto`）、`http.js`（自动注入 `X-CSRF-Token` 与 `apiUpload` XHR 进度）、`router.js`、`nav-state.js`、`motion.js`、`format.js`、`highlight.js`、`punctuation.js`、`reading-prefs.js`、`qrcode.js`、`yukilog-share.js`。**严禁依赖 `shared/ui/`、`shared/widgets/`、`shared/lianmarkup/` 或站端文案**。
  - `shared/copy/`：集中维护 `common.js`、`public.js`、`admin.js`、`yuki-editor.js`，严禁在页面逻辑中散落硬编码 UI 文案。
- **L1 原子组件层（`shared/ui/`）**：
  - 零业务 API 依赖、禁止引用 `widgets/`、禁止引用 `public.js` / `admin.js` 文案；
  - 拆分为公开站精简入口 `ui/public.js`（按钮、徽标、胶囊、头像、动作菜单、输入、多行输入、选择器、复选框、分段滑块、翻页、返回胶囊、Toast、Tooltip、硬件光标、进度条、空态/骨架、图片灯箱、封面、抽屉、筛选栏、分区头）与管理端全量入口 `ui/index.js`（补充开关、弹窗、命令式确认弹窗 `confirmModal()`、标签页、指标晶卡、表单字段壳、键值行）。
- **L2 业务挂件层（`{shared,public,admin}/widgets/`）**：
  - `shared/widgets/`：`public.js` 仅导出公开正文与评论附件挂件（`prose`、`comment-images`、`comment-preview`、`comment-uploader`）；`index.js` 补充管理端挂件（`editor`、`tag-input`、`media-picker`、`focal-picker`、`punctuation-modal`）。
  - `public/widgets/`：公开站跨页复用挂件（`prelude`、`atmosphere`、`transition-stage`、`hero`、`page-head`、`subscribe-loader`/`subscribe-modal`、`article-card`、`article-shelf`、`series-spot`、`friend-bond`、`comment-thread`、`comment-composer`）。
  - `admin/widgets/`：管理端跨页复用挂件（`<yukilog-dispatch-modal>` 与视口容量计算器 `page-fit.js`）。
- **L3 路由页面层（`{public,admin}/pages/`）**：
  - **单文件行预算 `< 1,000` 行**，超出前必须按子职责拆分至同级子目录（如 `public/pages/article/{toc,sidenotes,reading-dock,media-preloader}.js`、`admin/pages/media/{helpers,media-card,upload-dock,external-scan,pair-review}.js`、`admin/pages/series-edit/{outline,article-picker}.js`、`admin/pages/status/telemetry.js`）。
- **L4 外壳与独立领域模块**：
  - 公开站外壳 `public/app.js`（路由/顶栏/抽屉拆分在 `public/shell/{routes,nav-bar,mobile-drawer}.js`）；
  - 管理端外壳 `admin/app.js` + `admin/state/store.js`（SSE 驱动状态同步，**禁止 `store.js` 反向依赖任何 UI/Widget 组件**）；
  - 可插拔电玩厅 `public/arcade/`（`catalog.js` 纯叶子元数据模块 + `copy/arcade-*.js` 域内文案 + `registry.js` + `hub.js` + `saves.js` + `games/*`，**门禁强制检测无环依赖**）。

---

## 三、按需懒加载与静态入口闭包门禁

为保持首屏轻量化与两站彻底隔离，`ops/check-architecture.sh` 静态解析全部 ESM `import` / `export` / `new URL(...)` 并强制校验证明：

1. **公开站入口静态闭包（`hanakoi/public/app.js`）**：
   - 严禁包含任何 `hanakoi/admin/*`、`shared/copy/admin.js`、`arcade/copy/*` 或 `shared/lianmarkup/editor.js`；
   - 所有公开路由页面均经 `public/shell/routes.js` 中的 `ROUTE_LOADERS` 动态 `import()` 懒加载，仅在空闲非省流网络下轻量预热热门目的地。
2. **管理端入口静态闭包（`hanakoi/admin/app.js`）**：
   - 严禁静态导入任何 `hanakoi/admin/pages/*`、`hanakoi/yuki-editor/*` 或 `shared/lianmarkup/editor.js`；
   - 所有后台路由经 `ROUTE_LOADERS` 动态加载；切向未缓存路由或首次拉数期间立即渲染对应页面结构（`cards` / `split` / `media` / `bento` / `form`）的 `<yukilog-skeleton>` 占位骨架，并配套顶栏 Tab 悬停/按下预加载与非省流空闲预热；加载失败允许原地重试。
3. **重型第三方引擎懒加载**：
   - CodeMirror 6（`vendor/codemirror/lianmarkup-cm6.esm.js`）仅在 `<yukilog-editor>` 实际挂载时经 `import('../lianmarkup/editor.js')` 动态加载；
   - KaTeX 与 Mermaid 仅当正文存在 `.lm-math` / `.lm-mermaid` 节点时由 `shared/lianmarkup/prose-enhance.js` 按需加载。

---

## 四、独立解耦的写作引擎 YukiEditor（`hanakoi/yuki-editor/`）

`<yuki-editor>` 完全不依赖 `hanakoi/admin/*`，仅消费 `hanakoi/shared/*` 原语与自有文案 `yuki-editor/copy.js`，通过属性、插槽与自定义事件与宿主（文章编辑页）通信：

- 支持 `write` / `split` / `preview` 三态切换（原位 `visibility: hidden` + `inert` 保留 CodeMirror 状态），自动在宽屏左右分栏与窄/竖屏上下分栏之间切换；
- 预览舞台（`preview-stage.{js,css}`）在可用宽度 `>= 680px` 时激活与公开文章页 100% 同构的「左粘性目录轨 + 中正文 + 右 Tufte 挂边旁注」三栏网格；
- 配套 `scroll-sync.js` 实现基于源码行号映射的单向指数阻尼滚动跟随。详见 [`hanakoi/yuki-editor/README.md`](../../hanakoi/yuki-editor/README.md)。

---

## 五、交互与防回退核心铁律

1. **持久化外壳 + 局部 `renderInto`**：涉及输入框、滚动列表或正文渲染的页面只初始化挂载一次外壳，数据变更与交互只局部刷新对应容器，严禁整页重建造成失焦或重跑 KaTeX/Mermaid。
2. **Shadow DOM 表单事件隔离**：自定义表单控件内部必须对原生 `input`/`change` 调用 `event.stopPropagation()`，避免原生 `composed: true` 事件穿透覆盖 `e.detail.value`。
3. **零 `fill: 'both'`**：页面容器动画必须使用 `fill: 'backwards'`，避免结束态残留 `transform` 把页面变成 Fixed Containing Block 导致页内 `position: fixed` 工具栏与弹窗错位。
4. **URL 与视觉稳定性**：文章内目录/标题锚点/旁注/跳评论区绝不污染地址栏 hash；旁注悬停态严禁修改 `padding`/`border`/`margin` 防止折行抖动与 `ResizeObserver` 连锁重排；全站禁用原生 `<select>` 与原生 `title` 提示。

---

## 六、渐进增强书简版（`?ssr=1`）

书简版由 `backend/src/site/`（Askama 模板）在服务端直出完整语义 HTML：

- **样式共享**：直接外链 `/static/shared/tokens/base.css`、`/static/shared/tokens/article.css`、`/static/shared/lianmarkup/prose.css` 与 `/static/shared/ssr/paper.css`，零大段内联样式；
- **分流优先级**：URL query（`?ssr=1` / `?ssr=0` / `?render_preference=ssr|spa|auto`）> `yukilog_view` Cookie > `Save-Data: on` 省流请求头 > 爬虫 / 订阅阅读器 / 纯文本无 JS 浏览器（Lynx/w3m/ELinks/Links/Dillo/NetSurf/Emacs EWW）User-Agent，并输出 `Vary: Cookie, User-Agent, Save-Data`；
- **智能客户端自动兜底**：
  - 禁用 JS 浏览器：公开 SPA 入口 `<head>` 嵌入 `<noscript><meta http-equiv="refresh" content="0;url=...?render_preference=ssr&noscript_fallback=1"></noscript>`，零点击自动跳转书简版并持久化 `yukilog_view=ssr` Cookie（后续全站访问直出 SSR 零重定向）；若浏览器同时拦截 Meta 刷新则展示纸面 `<noscript>` 引导卡；管理端 `/admin` 亦提供无脚本提示卡与回公开站书简版入口；
  - 能力与省流降级：`<head>` 内嵌轻量 `compat_gate` 脚本，在服务端显式透传 `HttpOnly` 的 `yukilog_view=spa` 偏好前提下，对不支持关键 Web API 或开启浏览器省流（`navigator.connection.saveData`）的环境自动以 `render_preference=ssr&compat_fallback=1` 持久化降级；
  - 入口脚本加载失败与慢网逃生：入口 `<script type="module">` 加载失败时以单次 `?ssr=1&boot_fallback=1` 临时兜底（不覆写长期偏好 Cookie），加载超过 5 秒未就绪时在启幕页露出「加载较慢？进入书简版」入口；所有降级提示横幅均由 Rust 服务端按 query 直接渲染（不依赖 JS）；
- **渐进增强**：仅当页面包含公式、图表、图带或媒体标签时，在文末注入一行按需调用 `prose-enhance.js` 的轻量模块脚本；完全禁用 JS 时所有浏览、搜索与评论/点赞/订阅/友链申请表单仍可完整工作。
