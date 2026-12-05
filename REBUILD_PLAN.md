# YukiLog 三端分离重构与去构建化长期计划

> **使用约定（每轮强制执行）**：
> 1. **每轮开工前必须先完整阅读本文件**，确认当前阶段、已锁定决议与阻塞项。
> 2. **每轮收尾前必须更新本文件**的「当前状态」「阶段进度」和「每轮变更日志」。
> 3. 本文件取代旧的 `plan.md`（旧 `plan.md` 与重构前全部未提交改动已封存于分支 `backup/pre-rebuild-wip-20261204`，commit `c9e75ef`）。

---

## 一、硬性工作纪律

- **双仓库规则**：`~/YeaSrine/LianMarkup` 是语法、解析器及共享正文渲染/编辑器的**唯一修改上游**；`YukiLog/lianmarkup/` 只通过同步脚本单向同步，不直接修改。
- **远程服务器纪律**：`ssh -p 2299 lya@vps` 只用于获取线上快照或经明确授权的操作；**任何远程操作（包括只读检查/导出）前必须说明具体意图与命令，获得用户明确授权后再执行**；绝不改动生产库与生产服务。
- **本地隔离纪律**：本地联调 PostgreSQL 使用 `.build-tmp/` 下的独立用户态数据目录，通过一键脚本启动与停止，停止时自动清理临时进程与运行态文件，不污染系统数据库。
- **Git 与文档纪律**：`commit` 由 agent 按阶段清晰拆分提交，`push` 一律由用户本人执行；代码与行为变更必须同步更新 `docs/`。

---

## 二、已锁定的架构决议（ADR）

### ADR-01：三端分离顶级目录结构
恢复并明确顶级职责边界：
```text
YukiLog/
  backend/        # Rust 后端（Axum API + SSR ?ssr=1 书简版 + 静态托管 + mailer/admin CLI）
  database/       # 顺序版本化 SQL（000_base.sql + 001_*.sql + 幂等迁移工具/脚本）
  hanakoi/        # 纯原生前端（HTML + CSS + ESM JS + <yukilog-*> Web Components，零构建）
  lianmarkup/     # 上游 ~/YeaSrine/LianMarkup 只读同步副本（Rust crate + 共享正文渲染/编辑器）
  ops/            # 构建、部署、备份、本地开发一键启停脚本、同步脚本
  docs/           # 项目架构与接口文档
  REBUILD_PLAN.md # 本长期计划文档
```

### ADR-02：顺序版本化数据库体系（`database/`）
- 放弃繁重的单一 baseline + 手动补丁拼凑，改为清晰的版本编号目录：
  - `database/migrations/000_base.sql`：完整初始基线（含版本元数据表 `yukilog_schema_migrations`）。
  - `database/migrations/001_add_series_chapters.sql`：系列章/节编排增量（兼容已运行旧库的幂等升级）。
  - `database/migrations/002_cleanup_legacy_appearance.sql`：移除过时 `theme` / `shell_layout` 列并提升 `hero_title` / `hero_title_accent` 为一等字段。
  - 后续每次数据库演化新增 `003_xxx.sql`... 按文件名序幂等执行，并在 `yukilog_schema_migrations` 自标注版本号、校验和与执行时间。
- 提供纯 SQL / Rust 轻量迁移入口，兼顾本地脚本与生产 `ops/yukilog-deploy` 自动执行。

### ADR-03：后端严格分层（对齐 GitHub Issue #2 & `sveltekit_yukilog`）
- 强制单向依赖：**`Handler / Site (HTTP & SSR) → Service (用例编排 & 事务边界) → Repo (原子 CRUD & 查询) → Entities (SeaORM ORM)`**，辅以 **`Domain`**（强类型状态枚举与值对象，消除 `"draft"` / `"published"` / `"pending"` 魔法字符串）。
- Handler 严禁直接操作 SeaORM `ActiveModel` 或开启数据库事务；Service 不依赖 Axum / HTTP 类型；Repo 接受 `&impl ConnectionTrait` 以便自由参与事务。
- 路由按 `auth` / `public` / `admin` / `site (ssr)` 清晰分组。

### ADR-04：彻底清理过时外观机制，精简 `site_settings`
- **彻底移除**：
  - `site_settings.theme`（8 色板、字体/字号缩放、圆角/描边、动效等级、刊头蒙版/对齐/适应、`theme.parts` 全部 8 组部件旋钮）。
  - `site_settings.shell_layout`（导航形式、品牌位置、搜索开关、半透明开关、页宽）。
  - `server/src/content/parts.rs`、`GET /api/admin/parts/registry`、`admin#/appearance` 外观工作区与 `postMessage` iframe 预览。
  - 一言接口 `GET /api/hitokoto`、`server/src/ops/hitokoto.rs` 及前台一言面板。
- **明确保留**：
  - 基础信息：`site_title`、`site_description`、`owner_name`、`owner_bio`。
  - 头像与社交：`avatar_media_id`、`avatar_external_url`、`social_links`。
  - 沉浸式首屏：`hero_background_media_ids`（轮换图 + 焦点/局部缩放）、`hero_title`（默认「欢迎来看恋的博客」）、`hero_title_accent`（默认「恋」）、`hero_quote`（默认「这里分享她所热爱的技术、思考，以及情绪、挣扎」/ 站点说明）。
  - 内页刊头：`masthead_media_id`（仅选图，不保留蒙版/对齐/适应调节）。

### ADR-05：纯原生零构建前端（`hanakoi/`）
- **零 Node.js、零 npm/pnpm、零 Vite/Webpack/Tailwind/SCSS/Lit**：全前端由标准 HTML + CSS + 原生 ES Modules JS + 原生 Web Components (`<yukilog-*>`) 构成，部署直接拷贝静态文件。
- **单套配色与完整 Token 体系**：不做亮/暗双主题切换；全站所有颜色、字号、字体、间距、圆角、边框、阴影、z-index、动效时间曲线全部抽象进 `hanakoi/shared/tokens/`；全部 UI 文案收敛到 `hanakoi/shared/copy/`，杜绝页面与模板中硬编码色值、魔数像素与散落中文文案。
- **彻底组件化与样式收敛**：
  - 统一命名 `<yukilog-*>`（彻底消灭 `adm-*`、`yuki-*` 混杂与原生标签套野生 class）。
  - 公共组件内聚自身样式与交互逻辑，页面层仅负责数据装配与布局组合。
  - 拆解巨型状态类（杜绝几十个 `xxxBusy/xxxError/xxxOpen` 堆积在同一组件），拆出清晰的状态/控制器模块与模板边界；SVG 图标全部以静态资源文件存放在 `assets/`，杜绝手写 `if (...) return html\`<svg...>\``。
- **清晰的目录隔离**：
  - `hanakoi/shared/`：设计 Token、文案字典、微型 Web Component 基类、HTTP 客户端、通用 `<yukilog-*>` 组件库、静态 SVG 资源、与后端对齐的 JSDoc 契约定义。
  - `hanakoi/vendor/`：锁死版本的静态单文件按需懒加载引擎（仅 `katex` 与 `mermaid`，仅在正文包含公式/图表时加载）。
  - `hanakoi/public/`：公开站互动版（`?ssr=0`）的独立 API 层、页面模块、状态与博客级阅读增强（进度条、联动目录、侧栏旁注、阅读布局、系列导航、灯箱、评论、订阅）。
  - `hanakoi/admin/`：管理端独立 API 层、页面模块（含精简后的站点设置页）、状态与自研轻量 `<yukilog-editor>` 写作工作台。
- **`?ssr=1` 书简版**：继续由 Rust `backend/src/site/` 渲染纯粹纸面 HTML（供爬虫与无 JS 访客），并移除 `.vite/manifest.json` 解析依赖，直接引用 `hanakoi/` 静态入口。
- **类型安全保障**：Rust 后端用强类型 DTO + `#[serde(deny_unknown_fields)]` 作为唯一契约源，前端用标准 JSDoc 类型与清晰 API 适配层对接；Front Matter 解析收归 Rust 后端（移除前端 `yaml` 依赖）。

### ADR-06：跨仓库统一 `LianMarkup`（`~/YeaSrine/LianMarkup` ↔ `YukiLog`）
- 纳入本次长期计划，打破两仓库重复实现与渲染漂移：
  - 上游 `LianMarkup` 抽出**零构建共享层**：Rust 解析器（Native + WASM）+ 共享正文排版 `prose.css`（走 `--lm-*` 语义变量）+ 共享正文 DOM 增强 `prose-enhance.js` + 共享零依赖自研原生 `.ly` 源码编辑器（支持 `.ly` 语法高亮、Tab 缩进、缩进参考线、常用快捷键）。
  - `LianMarkup/web/`（`ly.yeastar.xin`）同步去掉 Node.js / Vite，改为纯原生静态站 + `lianmarkup.wasm`，部署仅需 `cargo build --target wasm32-unknown-unknown` + `rsync`。
  - 提供一键同步脚本（`ops/sync-lianmarkup.sh`），将上游 Rust 源码、测试、示例及共享正文/编辑器静态层单向同步到 `YukiLog/lianmarkup/` 并记录上游 commit SHA。
  - YukiLog 在共享正文层之上叠加博客专属阅读增强，不污染上游。

---

## 三、备份分支 `backup/pre-rebuild-wip-20261204` (`c9e75ef`) 待吸收增量

重构推进到对应阶段时，需从备份分支精确吸收以下已验证成果（**不吸收**旧 `web/` 半成品）：
- [x] `lianmarkup/` 上游同步内容（与 `~/YeaSrine/LianMarkup` `b803c6a` 一致）→ 已单独提交 `53be97b`。
- [x] `series_chapters` 数据库模型、约束、`repo/series.rs` 与 `service/series.rs` → 迁移 `001_add_series_chapters.sql` + `entities` + `repo::series` + `service::series` + 公开 API/SSR 章/节标签已全部落地。
- [x] `site/gateway.rs` 的 SSR/SPA 偏好 Cookie (`yukilog_view`) 与旧 `yukilog_render` 过期清理修复 → 已吸收并提前支持零构建 `hanakoi/` 静态入口直出。
- [x] `POST /api/admin/markup-preview` 接口（并扩展返回纯 Rust 解析的 `frontMatter`）→ 已落地在 `domain::front_matter` + `service::markup` + `admin::markup_preview`。

---

## 四、分阶段实施路线图与验收标准

### 阶段 0：现场备份与本地全栈隔离联调环境（已完成）
- [x] 将重构前未提交工作区完整归档至独立分支 `backup/pre-rebuild-wip-20261204` (`c9e75ef`)，主分支 `main` 恢复干净。
- [x] 建立全新长期计划文档 `REBUILD_PLAN.md`。
- [x] 编写并端到端验证本地一键开发与自动清理脚本 `ops/dev-local.sh`（独立用户态 PostgreSQL `:54329` + 后端 `:3000` + 自动停服清空 `.build-tmp/local-dev/`）。
- [x] 线上数据库快照已成功拉取并本地导入验证通过（`.build-tmp/snapshots/database.dump`，155 KB；实测 19 篇文章 / 1 系列 / 8 动态 / 5 分类 / 38 标签 / 41 媒体 113 MB / 8 友链 / 3 订阅者；确认线上尚未建 `series_chapters` 表）。
- [x] 线上媒体快照（150 MB）已拉取并校验通过，本地实测 `/media/...` 真实文件返回 `200 OK` 且 `stop` 自动清理彻底。

### 阶段 1：恢复三端分离顶级目录 + 顺序版本化数据库体系（已完成）
- [x] 同步上游 `lianmarkup/`（独立 commit `53be97b`）。
- [x] 仓库目录重组为 `backend/`、`database/`、`hanakoi/`（commit `fc316e2`，同步更新 `Cargo.toml`、`ops/dev-local.sh`、`AGENTS.md` 与 `docs/`）。
- [x] 建立 `database/migrations/` 顺序 SQL 体系：`000_base.sql`（冻结基线）、`001_add_series_chapters.sql`，移除 `sea-orm-migration`，实现自标注版本表 `yukilog_schema_migrations`（版本号 + SHA-256 校验和 + advisory lock + 已有线上库自动标定 `000_base`）与 Rust CLI + 纯 `psql` 脚本双入口。（注：`002_cleanup_legacy_appearance.sql` 与阶段 2 清理后端 `site_settings` 实体原子同步落地，确保每个 commit 均可编译运行。）
- [x] 双场景实测通过：① 全新空库从 `000` 顺序跑至 `001`、重复执行幂等、SHA-256 `verify` 通过；② 真实线上快照库自动识别并标定 `000_base`、平滑执行 `001_add_series_chapters`、19 篇文章与全部表数据零丢失；`cargo test --workspace` 全绿。

### 阶段 2：后端彻底重构（Issue #2 分层 + 清理过时外观 + 精简 SSR）（已完成）
- [x] 新增 `database/migrations/002_cleanup_legacy_appearance.sql`（提升 `hero_title` / `hero_title_accent` 一等字段并删除过时 `theme` / `shell_layout` 列），与 `site_settings` 实体、过时外观代码清理原子同步落地，并在真实线上快照库、定制 hero-title 回归库与全新空库三场景验证升级通过。
- [x] 彻底移除过时外观系统（`parts.rs`、`/api/admin/parts/registry`、`theme`/`shell_layout` 校验、一言 `hitokoto.rs` 及 SSR 一言卡片与全部动态外观 CSS 发射），重构 `site_settings` 为精简清晰的一等字段模型，消除全部编译警告。
- [x] 建立 `backend/src/domain/`（`status.rs` 强类型枚举、`settings.rs` 站点设置领域模型、`front_matter.rs` 零依赖 Front Matter 解析器）。
- [x] 全部业务域完成 `entities → domain → repo → service → handler` 分层拆分（全部 HTTP Handler 审计确认 **0 行直接 SeaORM / SQL、0 处 `db.begin()`**）：
  - [x] `categories` & `tags`（分类与标签）
  - [x] `series` & `series_chapters`（系列与章节编排，含大纲接口 `GET/PUT /api/admin/series/{id}/chapters` 与公开节标签）
  - [x] `articles` & `public_read`（管理端 CRUD/发布/撤回/精选 + 批量标签；公开列表/筛选/排序/详情/搜索）
  - [x] `dynamics`（管理端 CRUD/配图/发布/撤回 + 公开分页与搜索）
  - [x] `comments` & `interactions`（管理端审核；访客评论/浏览/点赞/友链申请，JSON 与无 JS 表单共享 Service）
  - [x] `friend_links`（管理端 CRUD + 公开可见列表）
  - [x] `media`（媒体引用检查、去重入库、外链扫描全部下沉 `repo::media`）
  - [x] `settings` & `overview`（精简站点设置与仪表盘聚合）
  - [x] `auth`（管理员登录、会话与改密）
  - [x] `notifications` & `subscriptions`（通知、订阅与投递管理 API）
  - [x] `markup`、`feed`、`seo`（正文渲染 + `POST /api/admin/markup-preview` 含纯 Rust Front Matter 解析、RSS 聚合、Sitemap/Robots）
- [x] 梳理 `backend/src/site/gateway.rs` 与 `http/mod.rs`：吸收 `yukilog_view` Cookie 修复与旧 `yukilog_render` 过期清理，支持零构建 `hanakoi/` 静态入口与 `/admin` 动态 favicon 壳（过渡期兼容旧 manifest）。
- **验收标准**：全部 HTTP Handler 0 直接 SeaORM/SQL、0 `db.begin()`、0 编译警告；全工作区单测全绿；独立临时 PG + 真实线上快照（`000→001→002`）全端点 HTTP 冒烟通过；文档同步完成。

### 阶段 3：统一 `LianMarkup` 零构建共享层 & 去 Node.js（已完成）
- [x] 在上游 `~/YeaSrine/LianMarkup`（commit `4896f2b`）抽出零构建共享层：`shared/prose.css`（`--lm-*` Token 驱动）、`shared/prose-enhance.js`（列表编号、分栏网格、卡片组、图片带、混排播放器、代码卡/diff、按需懒加载 KaTeX 与 Mermaid + 零依赖 Front Matter 提取）、`shared/editor.js` + `shared/editor.css`（零依赖原生 `.ly` 源码编辑器）以及锁死版本的静态 `vendor/{katex,mermaid,dompurify}`。
- [x] 将 `~/YeaSrine/LianMarkup/web/`（`ly.yeastar.xin`）彻底迁移为纯原生静态站 + `lianmarkup.wasm`，删除 `package.json`、`package-lock.json`、`vite.config.js`、`node_modules/` 与旧重复渲染代码，更新 `LianMarkup/deploy.sh` 与 `web/build-wasm.sh`（零 Node.js，`wasm32` 编译 + 纯静态组装验收通过）。
- [x] 编写 `YukiLog/ops/sync-lianmarkup.sh` 并完成上游 `4896f2b` 单向同步（同步 Rust crate、共享正文/编辑器层至 `lianmarkup/` & `hanakoi/shared/lianmarkup/`，同步静态 `vendor/{katex,mermaid}` 至 `hanakoi/vendor/`，记录 `UPSTREAM_REV` 并验证测试全绿）。

### 阶段 4：`hanakoi/` 纯原生前端设计系统与 `<yukilog-*>` 组件库基建（已完成）
- [x] 建立 `hanakoi/shared/`：
  - [x] `tokens/`：全站单套配色、字体字号、间距、圆角、阴影、层级、动效 CSS 变量（`tokens.css` + `base.css`）。
  - [x] `copy/`：全站共享/公开端/管理端统一 UI 文案字典（`common.js` / `public.js` / `admin.js`）。
  - [x] `core/`：轻量 `YukilogElement` 基类（Shadow DOM + `adoptedStyleSheets` 缓存）、安全 `html` 标签模板、`http.js`（自动 CSRF + 429 重试）、`router.js`、`format.js`。
  - [x] `assets/icons/`：32 个静态 SVG 图标文件 + 声明式社交图标映射表 `resolveSocialIcon()`（彻底消灭 JS 手写 `<svg>` 字符串）。
  - [x] `components/`：21 个统一 `<yukilog-*>` 基础与复合组件（`icon`, `button`, `input`, `textarea`, `select`, `toggle`, `checkbox`, `segmented`, `badge`, `card`, `panel`, `modal`, `toast`, `empty`, `skeleton`, `tag-input`, `tabs`, `image-viewer`, `prose`, `editor`, `media-picker`, `focal-picker`）。
- [x] 整目录移除旧 `web/`、`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` 与全部 Node.js 构建依赖。

### 阶段 5：`hanakoi/` 业务页面重构（管理端 + 公开站）、零 Node 运维管线与全链路验收（已完成）
- [x] **管理端（`hanakoi/admin/`）**：独立 `api/`、`state/`、`pages/`（12 个模块），完成登录、概览、文章列表、文章写作工作台（7:3 布局 + 共享原生 `<yukilog-editor>` + 后端实时预览 + Front Matter 一键回填）、系列与章节大纲编排、动态、分类与标签、评论审核、媒体库、友链、消息通知、订阅与投递以及**精简站点设置页**（完全无外观工作区）。
- [x] **公开站（`hanakoi/public/`）**：独立 `api/`、`pages/`、`app.js`，完成首页（沉浸式首屏轮换背景 + 焦点缩放 + `hero_title`/`hero_title_accent` + `hero_quote` + 个人卡 + 精选/最热/最近文章流 + 精选系列 + 脉搏 + 订阅）、文章归档与筛选、文章阅读页（阅读进度条 + 联动目录 + 共享 `<yukilog-prose>` + 侧栏旁注 + 系列导航 + 两级评论树 + 点赞）、系列列表与章/节详情、动态时间线与灯箱、友链与申请、站内搜索。
- [x] **零 Node 运维与一键云端部署**：
  - [x] 升级 `ops/build-release.sh`、`ops/yukilog-deploy`、`ops/bootstrap-host.sh`、`ops/nginx/yukilog.conf`、`ops/dev-local.sh` 全面适配零构建 `hanakoi/`。
  - [x] 新增 `ops/deploy-from-git.sh`：云端 `git pull` 后运行，自动判定【首次安装模式】与【平滑更新模式】（含运维脚本与 Nginx 模板安全同步、缓存增量编译、自动备份、顺序迁移、原子切换与失败回滚）。
- [x] **全链路验收**：
  - [x] 全部 55 个自研 JS 模块通过 `node --check`，0 旧 `adm-`/`yuki-` 前缀、0 残留外观机制。
  - [x] `cargo test --workspace` 全绿（233 项测试，0 警告）。
  - [x] 独立隔离临时 PG 导入线上真实快照（自动演练 `000→001→002` + SHA-256 `verify`）+ 真实媒体，23 个公开/管理/静态/API 端点全部 `200 OK`，SSR 正文增强脚本注入与纯原生壳校验通过。
  - [x] 同步更新 `docs/public-web.md`、`docs/admin-web.md`、`docs/architecture.md`、`ops/README.md`、`README.md`、`AGENTS.md` 与 `REBUILD_PLAN.md`。

---

## 五、当前状态与每轮变更日志

- **当前所处阶段**：**全部阶段（阶段 0 ~ 阶段 5）已竣工！** 现正式交付用户进行本地实机验收、UI 交互细节打磨与后续好玩新功能扩展。
- **当前阻塞/待授权事项**：无（代码已按模块分批 commit 在本地 `main` 分支，待用户验收满意后由用户本人 `git push`）。

### 变更日志
- **2026-12-04（第 1 轮：调研、对齐与立项）**：
  - 终止本地 5174 端口残留 Vite 进程（PID `3086` / `3095`）。
  - 完成仓库现状、`sveltekit_yukilog` 分支、GitHub Issue #2、`site_settings` 落库外观字段、前端依赖与 `~/YeaSrine/LianMarkup` 跨仓库现状的完整核查。
  - 与用户对齐全部 6 项架构决议（ADR-01 ~ ADR-06）。
  - 将重构前未提交的 147 个文件无损备份至分支 `backup/pre-rebuild-wip-20261204` (`c9e75ef`)，并切回干净 `main` (`f0a8499`)。
  - 创建全新的长期计划文档 `REBUILD_PLAN.md`。
- **2026-12-04（第 2 轮：本地隔离全栈脚本与只读探测）**：
  - 经授权只读探测 `lya@vps:2299`：确认 SSH 免密连通正常，线上 `/etc/yukilog`、`/var/backups/yukilog`、`/var/lib/yukilog` 权限严格隔离且 `sudo` 需密码（安全起见不经对话传密码）。
  - 编写 `ops/dev-local.sh`（支持 `pull-snapshot`、`start [--fg] [--backend-only]`、`stop`、`status`、`psql`、`create-admin`、`purge`），使用独立用户态 PostgreSQL (`127.0.0.1:54329`)，退出时自动停进程、停 PG 并清空 `.build-tmp/local-dev/`。
  - 端到端实测 `start --backend-only` → `/health/ready` + `/api/public/site` + `/?ssr=1` → `stop` 全链路通过，零进程残留、零临时目录残留。
- **2026-12-04（第 3 轮：线上 DB 快照本地实测 & 优化媒体拉取体验）**：
  - 排查媒体拉取“看似卡住”的原因：实际已拉到 68MB（原图 41 个约 113MB），因未输出进度且对图片做冗余 gzip 压缩导致慢且无反馈；同时修复 `Ctrl-C` 退出时 `local` 变量在 `EXIT` trap 中未绑定的 bug。
  - 升级 `ops/dev-local.sh pull-snapshot`：支持 `--db-only` / `--media-only`，拉媒体前统计总大小，改为无二次压缩 `tar` 流并每秒刷新百分比与速率。
  - 用真实线上 `database.dump` 启动本地临时 PG 18.7 + Rust 后端验通并摸底全表数据与 `site_settings` 实态，随后干净停服清理。
- **2026-12-05（第 4 轮：完成阶段 0 全栈验收 & 完整落地阶段 1）**：
  - 验收阶段 0：真实 155KB DB 快照 + 150MB 媒体快照导入本地隔离栈，实测真实 `/media/...` 图片返回 `200 OK` 且 `stop` 自动清理彻底。
  - 单独提交上游 `LianMarkup` 解析器同步（`53be97b`）。
  - 完成三端分离顶级目录重组：`server/` → `backend/`、`migration/` → `database/`、新建 `hanakoi/`（`fc316e2`）。
  - 建立顺序版本化数据库体系：`database/migrations/000_base.sql`、`001_add_series_chapters.sql`，移除 `sea-orm-migration` 依赖，实现 `yukilog_schema_migrations` 自标注版本引擎（Rust CLI + 纯 `psql` 脚本 `database/scripts/migrate.sh`）。
  - 在全新空库与真实线上快照库上双场景演练升级、幂等与校验和均通过；同步更新 `docs/database.md`、`docs/architecture.md`、`AGENTS.md` 与 `REBUILD_PLAN.md`。
- **2026-12-05（第 5 轮：完整落地并验收阶段 2 后端四层重构）**：
  - 落地 `002_cleanup_legacy_appearance.sql` 并原子清理 `parts.rs`、`hitokoto.rs`、`theme`/`shell_layout`（净删 936 行，三场景 PG 迁移验通，消除全部编译警告，`28e26e7`）。
  - 建立 `backend/src/domain/`、`backend/src/repo/`（14 个模块）、`backend/src/service/`（15 个模块），将全部 HTTP Handler（管理端、站点设置、概览、认证、通知、订阅、媒体、公开只读 API、访客互动 JSON & 无 JS 表单、RSS/Sitemap）瘦身为纯 HTTP 边界，审计确认 **0 直接 SeaORM/SQL、0 `db.begin()`**。
  - 吸收备份分支的 `series_chapters` 大纲与公开节标签、`POST /api/admin/markup-preview`（并新增零依赖 Rust Front Matter 解析）、`site/gateway.rs` 的 `yukilog_view` 偏好 Cookie 修复，并提前接好零构建 `hanakoi/` 的 `/static` 静态托管与 `/admin` 动态 favicon 壳。
  - 同步更新 `docs/architecture.md`、`docs/content-api.md`、`docs/database.md` 与 `REBUILD_PLAN.md`，在隔离端口跑通真实线上快照全端点 HTTP 冒烟验收。
- **2026-12-05（第 6 轮：排查并根治 `dev-local.sh` 启动桌面卡顿 & 修复 Vite 代理 Origin）**：
  - 诊断定位 15GB 内存主机上反复瞬时卡死的根因：230MB + 68MB 全量 debug 二进制在两次 12 核无限制 `cargo` 构建/链接时触发 Swap 抖动 + `initdb` 全盘 `fsync` + 每次重复解压 150MB `media.tar`。
  - 在根 `Cargo.toml` 启用 `[profile.dev] debug = "line-tables-only"`（二进制体积 230MB→95MB / 68MB→29MB）；优化 `ops/dev-local.sh` 为单次低优先级受控构建（`ionice -c 3 nice -n 15 --jobs 3`）、支持 `--no-build` 秒启、`initdb --no-sync` + `shared_buffers=32MB`、媒体快照首次解压缓存后 `cp -al` 零拷贝硬链接，并自动对齐 Vite 开发服 `YUKILOG_PUBLIC_ORIGIN=http://127.0.0.1:5173` 以保证本地管理端登录后写操作不触发 CSRF Origin 403。
- **2026-12-05（第 7 轮：完成阶段 3 跨仓库统一 LianMarkup 零构建共享层 & 去 Node.js）**：
  - 在上游 `~/YeaSrine/LianMarkup`（commit `4896f2b`）建立零构建共享层 `shared/{prose.css,prose-enhance.js,editor.css,editor.js}` 与锁版本静态 `vendor/{katex,mermaid,dompurify}`，彻底去除 `LianMarkup/web/` 的 Node.js/Vite/CodeMirror/yaml 依赖，重构 `web/build-wasm.sh` 与 `deploy.sh` 并实测 `cargo test` (110 项) + `wasm32` 编译通过。
  - 在 `YukiLog` 编写一键单向同步脚本 `ops/sync-lianmarkup.sh` 并完成上游 `4896f2b` 同步提交，从此双仓库彻底共享同一份正文渲染与原生 `.ly` 编辑器内核。
- **2026-12-05（第 7 轮续：完成阶段 4 `hanakoi/shared/` 设计系统与 `<yukilog-*>` 全套组件库基建）**：
  - 建立 `hanakoi/shared/tokens/{tokens.css,base.css}`（全站单套配色、字号、间距、圆角、阴影、层级、动效变量）、`hanakoi/shared/copy/{common,public,admin}.js` 文案字典、`hanakoi/shared/assets/icons/` 32 个静态 SVG 资源。
  - 编写零依赖核心框架层 `hanakoi/shared/core/{element,html,http,router,format}.js` 与 21 个 `<yukilog-*>` 组件（含自定义下拉 `<yukilog-select>`、标签搜索创建 `<yukilog-tag-input>`、灯箱 `<yukilog-image-viewer>`、媒体/焦点选择器以及对接上游的 `<yukilog-prose>` / `<yukilog-editor>`），全部 29 个 JS 模块语法校验通过。
- **2026-12-05（第 8 轮：阶段 5 全量竣工，交付验收）**：
  - 完成 `hanakoi/admin/`（12 个管理页 + 独立 API/Store/外壳）与 `hanakoi/public/`（首页沉浸首屏/文章归档/三栏阅读页/系列/动态/友链/搜索 + 顶层外壳），修正 `gateway.rs` 的 SSR 正文增强脚本路径、`<yukilog-prose>` Shadow DOM 内 KaTeX 样式挂载与 `<yukilog-button data-spa>` 自动无刷新导航。
  - 整目录移除旧 `web/`、`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`（净删约 2.6 万行旧代码），升级 `ops/build-release.sh`、`ops/yukilog-deploy`、`ops/bootstrap-host.sh`、`ops/nginx/yukilog.conf`、`ops/dev-local.sh` 全面实现零 Node.js 开发与部署。
  - 新增 `ops/deploy-from-git.sh`：云端 `git pull` 后运行，自动判定【首次安装模式】与【平滑更新模式】，包含脚本/systemd/Nginx 模板安全同步、增量编译缓存、全量备份、顺序 SQL 迁移、原子切换与健康检查自动回滚。
  - 验收通过：55 个自研 JS 模块语法 0 错误、`cargo test --workspace` 233 项全绿 0 警告、独立临时 PG 导入真实线上快照（`000→001→002` + `verify`）23 个 HTTP 端点全 `200 OK`；同步更新全部项目文档。
- **2026-12-05（第 9 轮：公开站全页面精雕收官 + 上游 CodeMirror 6 零 Node 回归）**：
  - 公开站全部页面精雕验收完成：寒蝉全圆 & FiraCode 字体体系、夜航开屏与三层波浪、顶部三胶囊（「重构 · 叙事 · 幻想」+ 订阅铃铛）、首页双栏（移除 `owner_bio`，`003_drop_owner_bio.sql`）、100dvh 文章展柜（3×2/2×3 FLIP）、100dvh 无限循环横向卷轴系列页、100dvh 双栏动态工作台、友链名片墙 + 24 小时自动健康巡检与自动下架/复活（`004_friend_health_and_series_sub.sql`）、全站统一订阅中心（文章/系列/动态独立订阅 + 防重与防风暴）、高级搜索工作台（隐私排除评论/友链 + 双端年月滑块 + 跨页 `TreeWalker` 精准定位高亮）、文章详情页（Tufte 挂边多级旁注 + Top-Layer 叠层旁注栈 + `CC BY-NC-SA 4.0` 小卡片 + 封面上下篇 + `nav-state.js` 无损进度恢复 + `reading-prefs.js` 三档布局/字号 + 左下角双形态章节浮窗）、双形态系列详情页与共享 `<yukilog-back-pill>`。
  - 上游 `../LianMarkup` 将原版满血 CodeMirror 6 打包为锁死版本单文件 ESM vendor（`vendor/codemirror/lianmarkup-cm6.esm.js`），恢复 `View Transitions` 与全部正文漂移修复，并已成功部署至生产 `https://ly.yeastar.xin/`。

- **2026-12-05（第 10 轮：管理后台全 15 个页面模块与共享组件库精雕竣工）**：
  - **顶层外壳 & 共享组件升级**：彻底移除传统深色侧栏与冗余刷新栏，升级为与公开站同源的**顶部三胶囊浮动顶栏**（左站长信息直达公开站 · 中 12 项等宽两字 Tab 含物理弹簧黑滑块与未读角标 · 右退出登录）与持久化局部更新外壳；将 `<yukilog-pager>` 与 `<yukilog-back-pill>` 升格为全站共享组件（完整覆盖管理端 Hash 路由来源追踪与 Tab 原位回退）；重做 `<yukilog-tabs>` 为毛玻璃弹簧胶囊滑块；升级 `<yukilog-tag-input>` 为聚焦浮出下拉、`<yukilog-select>` 支持 `align="right"` 防折行、`<yukilog-cover>` 支持 `fill` 弹性高度、`<yukilog-focal-picker>` 改为 60fps 丝滑无重绘拖拽+缩放滑块、`<yukilog-media-picker>` 接入共享用途分类筛选与 GIF 角标。
  - **全部 15 个管理页面全面重做**：
    - 概览（`dashboard`）：时段问候条 + 待办提醒胶囊 + 创作快捷入口 + 可交互 6 宫格 KPI + 2×2 均衡内容画布；
    - 文章（`articles`、`article-edit`）：单栏控制条 + 桌面 `100dvh` 零滚动 `4×2` 封面展柜（精选/发布/撤回单卡原地无闪烁更新）+ 独立 7:3 一屏写作工作台（持久化 CodeMirror 6 ↔ 预览无损切换 + 紧凑封面横条 + 双列一屏元数据）；
    - 系列（`series`、`series-edit`）：`4×2` 封面展柜 + **全新独立可视化分章大纲工作台**（完整对接 `GET/PUT /api/admin/series/{id}/chapters`，支持新建/改名/排序/解散分章、批量多选收录文章、跨章转移、原位编辑 `series_title`）；
    - 动态（`dynamics`、`dynamic-edit`）：`4×3` 严丝合缝对齐展柜 + 独立动态写作工作台（CodeMirror 6 + 实时预览 + 12 组预设心情与历史心情胶囊 + 拖拽/点击/粘贴上传图片 + 灯箱放大调序）；
    - 分类与标签拆分为独立顶级双页（`categories`、`tags`）：分类支持直观 `↑/↓` 排序、归属文章面板与单篇/整批迁移；标签支持搜索、闲置筛选与一键清理、3×9 分页矩阵、无损合并标签与单篇摘除；
    - 评论（`comments`）：左「有评论的内容」索引 + 右筛选分页评论流 + 一键直达公开站文章/动态评论区；
    - 媒体（`media` + `state/media-usage.js` + 后端 `ops::media` 跳过代码块与去重）：双联等高入库舱（拖拽/粘贴上传 + 悬浮完整无裁切 URL 实时预览）、自动用途分类与 GIF 动图角标、`6×3` 桌面 `100dvh` 分页展柜，以及支持图片/GIF/视频/音频预览退避与 `2×4` 分页的正文外链扫描；
    - 友链（`friends`）：真实圆形头像 + `2×4` 双列展柜 + 待审申请置顶与一键上架 + 「一键探测」批量并发巡检 + 直观 `‹ / ›` 调序免填权重；
    - 消息（`notifications`）：70:30 双栏（左按类型分段的站内收件箱 + 智能前往处理；右常驻邮件提醒配置侧栏）；
    - 订阅（`subscriptions`）：双 Tab 分页，订阅者自动拉取 QQ 邮箱真实头像并支持直达该邮箱投递记录，投递记录完整解析收件人/关联文章动态与错误；
    - 站点设置（`settings`）：全宽 44:56 双栏中枢（实时微缩首屏预览、清晰 `‹ / › / 焦点 / 删除` 首屏画廊、支持 GIF 动图的内页刊头预览、社交链接自动图标识别与调序、顶部改密与 `Ctrl+S` 保存）。

## 生产库上线变更清单（部署前必核对，防止漏迁数据！）

### 1. 自动执行部分（`sudo ./ops/deploy-from-git.sh` 自动备份并幂等执行）
- 顺序数据库迁移 `000_base`（旧库自动登记基线）→ `001_add_series_chapters` → `002_cleanup_legacy_appearance` → `003_drop_owner_bio` → `004_friend_health_and_series_sub`（含校验和 `verify`）；
- Nginx 静态资源强缓存（`/static/vendor/`、`/static/shared/assets/fonts/`）与三层限流（`yukilog_api` / `yukilog_search` / `yukilog_writes`）。

### 2. 需站长在生产环境同步的 3 项真实业务数据（此前仅放在本地 `.build-tmp/local-seed/` 演练）
1. **新建系列 `Arch Linux: 折腾日记`（`slug: arch-linux-notes`）**：上传竖屏封面图 `arch-linux-cover.jpg`，并将 4 篇 Arch 相关文章（`archlinux-guide`、`arch-linux-mihomo-webui-clash`、`hyprland-linuxqq-fcitx`、`hyprland-layout-bug-1`）按序归入该系列（不设章，保持纯篇形态）；
2. **补齐 2 位友链的真实头像 URL**：为 `Fuhao574` 与 `Levy的博客` 补填真实头像外链；
3. **为 `ShellStory: 贝壳的故事` 编排 3 个章与 11 节**：建立 `第零章 · 贝壳的故事`（1 节）、`第一章 · 价值和交换`（4 节）、`第二章 · 创造货币`（6 节），并填入各篇 `series_title` 精简短标题（现已可直接在管理端 `#/series` 可视化编排界面操作完成）。

## 上线前终检清单

- **当前状态**：公开站沉浸版 + 书简版（`?ssr=1`）+ 上游 `LianMarkup`（含零 Node CodeMirror 6 并已部署至 `ly.yeastar.xin`）+ **管理后台全 15 个页面模块均已精雕完成**。
- **下一步**：
  1. 站长实机验收 `settings` 及全站收尾微调；
  2. 执行全量 `cargo test --workspace`（0 警告）+ 前端 JS 语法全检；
  3. 站长本人 `git push`，云端执行 `git pull && sudo ./ops/deploy-from-git.sh` 平滑上线并按上方清单同步 3 项真实业务数据。


