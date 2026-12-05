# YukiLog

个人博客系统（blog.yeastar.xin）：Rust 后端 + 纯原生零构建前端（`hanakoi/` 公开站 & 管理端 SPA） + 渐进增强 SSR 书简版，PostgreSQL 存储，自研标记语言 LianMarkup 渲染正文。

## 按需文档导航（接手会话 / 压缩后恢复记忆必看）

- **新会话或上下文压缩后**：先读 `REBUILD_PLAN.md` 末尾（最新几轮进度、管理端待打磨清单、生产库上线数据同步清单），第一时间接住当前战线，避免失忆返工。
- **动手改对应模块前，只按需读相关权威文档**：
  - 前端共享组件 / 样式 Token / `core/` 工具：`hanakoi/README.md`
  - 公开站 SPA 与 `?ssr=1` 书简版：`docs/public-web.md`
  - 管理后台 12 页与会话安全：`docs/admin-web.md`
  - 公开与管理 REST API 契约：`docs/content-api.md`
  - 表结构与增量 SQL 迁移：`docs/database.md`、`database/README.md`
  - 全局架构 / 鉴权 / 媒体 / 订阅 / 邮件：`docs/architecture.md`、`docs/authentication.md`、`docs/media.md`、`docs/subscriptions.md`、`docs/mail-testing.md`
  - 构建、本地联调与云端部署：`ops/README.md`
  - `.ly` 语法、渲染器与共享编辑器：上游 `../LianMarkup/README.md`、`../LianMarkup/skills/lianmarkup/references/syntax.md`
- **历史文档提示**：`docs/layout-system.md`、`docs/frontend-handoff.md`、`docs/deployment-rehearsal-20261004.md` 含早期 Lit 时代记录，仅作背景参考，**现行规范一律以 `AGENTS.md` 与上述现行文档为准**。

## 双仓库规则（最重要）

- **上游 `../LianMarkup`**：语法、解析器与共享正文/编辑器层的**唯一修改点**（`src/` `tests/` `examples/` `docs/` `shared/` `vendor/`）
- **本仓库 `lianmarkup/`、`hanakoi/shared/lianmarkup/`、`hanakoi/vendor/`**：**只同步不直接修改**
- 同步方式：上游提交后运行 `./ops/sync-lianmarkup.sh` 单向同步至本仓库，单独提交 `chore(lianmarkup): sync upstream at <sha>`
- **Nginx 1.18 MIME 红线**：生产服务器为 Ubuntu Nginx 1.18（仅认 `.js` 不认 `.mjs`），`vendor/` 下所有 ESM 文件一律用 `.js` 后缀（已将 `dompurify` 改为 `purify.es.js`，CodeMirror 6 为单文件 `vendor/codemirror/lianmarkup-cm6.esm.js`）

## 结构

- `backend/`：Rust 后端，严格分层 `entities → domain → repo → service → handler`（**Handler 层 0 直接 SeaORM/SQL、0 `db.begin()`、0 直接 `repo::` 查询**）。`http/` 路由；`content/` 公开与管理 API 边界；`site/` SSR `?ssr=1` 书简版（外链 `tokens.css` + `prose.css` + `hanakoi/shared/ssr/paper.css`，0 内联大段 CSS）与分流网关；`markup/` `.ly`→HTML 渲染管线（`ammonia` 白名单必须保留 `ol[start]` / `li[value, data-list-label]` 等 LianMarkup 属性）；`ops/` media/mail/feed/seo
- `database/`：顺序版本化数据库迁移。`000_base.sql`～`004_friend_health_and_series_sub.sql` 已冻结不改，后续 schema 改动一律新增递增编号文件（`005_xxx.sql`……），并在 `database/src/lib.rs` 注册与补单测
- `hanakoi/`：纯原生零构建前端（彻底零 Node.js / 零打包；HTML + 独立 CSS + 原生 ESM JS + `<yukilog-*>` Web Components）。分为 `shared/`（`tokens/`、`copy/`、`core/`、`assets/`、`components/`、`lianmarkup/`、`ssr/`）、`vendor/`（`katex`/`mermaid`/`codemirror` 单文件 ESM）、`public/`（公开站）、`admin/`（管理端）
- `ops/`：`dev-local.sh`（本地隔离全栈，自动跑 `.build-tmp/local-seed/*.sh`）/ `deploy-from-git.sh`（云端一键首次安装或平滑更新）/ `build-release.sh` / `sync-lianmarkup.sh`
- `docs/`：项目文档，**改代码必须同步改文档**（硬要求）
- `REBUILD_PLAN.md`：长期三端重构计划、变更日志、**管理端待打磨清单与生产库上线数据同步清单**

## 前端纯原生硬规范（防回退红线！）

1. **样式单点与零野生 CSS**：
   - 全部样式一律独立 `.css` 文件并通过 `await loadStyleSheet(new URL('./xxx.css', import.meta.url))` 加载；**禁止 JS 内联 CSS 字符串，禁止静态内联 `style="..."` 布局属性**（仅允许纯运行时数据绑定如头像背景色、背景图 URL、焦点坐标）；
   - 颜色、字号、圆角、间距、阴影、层级、动效时长一律消费 `hanakoi/shared/tokens/tokens.css` 变量；
   - **禁止使用浏览器原生丑控件**（原生 `<select>`、原生 `title` 提示等）；悬浮提示统一用 `shadow-reset.css` 的 `data-tip="..."`（顶栏用 `data-tip-pos="bottom"`）。
2. **文案与模板安全**：
   - **禁止在 JS 中硬编码散乱 UI 中文文案**，全部收敛到 `hanakoi/shared/copy/{common,public,admin}.js`；
   - **禁止直接手拼裸 HTML 或绕过 `html\`...\`` 模板标签**；公开文案绝不泄露后端技术参数（如邮件合并窗口秒数、环境变量名）。
3. **强制复用共享组件库（动手前先查 `hanakoi/shared/components/` 与 `public/components/`）**：
   - 按钮 `<yukilog-button>`（支持 `tone="primary|ink|secondary|danger|ghost"`、`size="sm|md|lg"`、`pill`、`full`）
   - 表单 `<yukilog-input>` / `<yukilog-textarea>` / `<yukilog-select>` / `<yukilog-toggle>` / `<yukilog-checkbox>` / `<yukilog-tag-input>` / `<yukilog-media-picker>` / `<yukilog-focal-picker>`
   - 导航/分段 `<yukilog-segmented>`（自带 `syncPillThumb` 弹簧滑块，公开站用 `tone="ink"`、管理端用默认亮色）、`<yukilog-tabs>`、`<yukilog-back-pill>`（自动消费 `nav-state.js` 恢复来源与滚动进度）
   - 展示 `<yukilog-badge>` / `<yukilog-card>` / `<yukilog-modal>` / `<yukilog-empty>` / `<yukilog-skeleton>` / `<yukilog-cover>` / `<yukilog-prose>` / `<yukilog-editor>`（真 CodeMirror 6，支持 Shadow DOM）
   - 共享样式表：`hanakoi/public/components/article-showcase.css`（文章页与无章系列详情页共用）、`shadow-reset.css`（全站共享 `.yk-pill-thumb`、`.yk-search-hit`、`[data-tip]`、柔和 `::selection` 与防 `img` 蓝选拖拽）。
4. **高频踩坑铁律（血泪经验，严禁重犯！）**：
   - **严禁给页面容器动画写 `fill: 'both'`**（`motion.js` 必须用 `fill: 'backwards'`），否则动画结束残留 `transform` 会把整页变成 Fixed Containing Block，直接炸掉页内所有 `position: fixed` 工具栏与弹窗；
   - **Shadow DOM 自定义表单组件（`input`/`textarea`/`editor`）内部必须对原生 `input`/`change` 调用 `event.stopPropagation()`**，否则原生 `composed: true` 事件会穿透撞名覆盖 `e.detail.value` 成 `undefined`；
   - **`.yk-pill-thumb` 定位规则只定义在 `shadow-reset.css`**（严格 `top: 0; left: 0`），绝不在子页面重复写 `top: 3px` 导致滑块偏移；
   - **涉及输入框/滚动流/正文的页面必须用「持久化外壳 + 局部 `renderInto`」**，点赞、筛选、回复、数据异步到达绝不整页重建导致丢焦或重跑 KaTeX/Mermaid；
   - **文章内跳转（目录/锚点/旁注/跳评论区）绝不污染地址栏 URL hash**，长距离 `smooth` 滚动状态锁必须基于 `scrollend` + 静止防抖而非硬编码毫秒数；
   - **悬停高亮态（如旁注）严禁改动 `padding`/`border`/`margin`**，防止宽度变化触发文字重换行与 `ResizeObserver` 连锁抖动。

## 命令

- 后端测试：`export CARGO_TARGET_DIR="$PWD/target" && cargo test --workspace`（防 `/tmp` tmpfs 满，务必 0 警告全绿）
- 前端语法全检：`find hanakoi -name '*.js' ! -path 'hanakoi/vendor/*' -print0 | xargs -0 -n1 node --check`
- 数据库迁移：`DATABASE_URL=... cargo run -p yukilog-migration -- up|status|verify`
- 本地隔离联调：`./ops/dev-local.sh start --no-build` / `./ops/dev-local.sh stop`；创建本地管理员：`./ops/dev-local.sh create-admin <user> <12+位密码>`
- 云端一键部署：`git pull && sudo ./ops/deploy-from-git.sh`

## 约定

- 双前端：沉浸版（`?ssr=0`）给人类访客，书简版（`?ssr=1`）采用渐进增强纯内容纸面架构服务爬虫与无 JS 浏览器
- 站点右胶囊标语统一为 **「重构 · 叙事 · 幻想」**；文章底部署名协议统一为 **CC BY-NC-SA 4.0**；全站搜索只搜「文章 / 系列 / 动态」，**严禁搜索评论与友链（防开盒隐私红线）**
- git：commit 由 agent 按模块做，**push 一律由用户本人执行**
- zsh 配有 `alias cd=z` / `alias du=dust`，脚本里用 `builtin cd`、不用 `for path in ...`；临时脚本放 `.build-tmp/`（不进 git）
- 文档同步：改行为就改 `docs/` 对应页与 `REBUILD_PLAN.md`
