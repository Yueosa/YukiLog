# YukiLog 开发者与 Agent 总手册（AGENTS.md）

YukiLog（[blog.yeastar.xin](https://blog.yeastar.xin)）是一个全栈个人博客系统：Rust 五层架构后端（`backend/`）+ 顺序版本化 PostgreSQL（`database/`）+ 纯原生零构建 Web Components 前端（`hanakoi/`）+ 渐进增强 Askama SSR 书简版（`?ssr=1`），正文采用自研标记语言 **LianMarkup（`.ly`）** 渲染。

---

## 一、按需文档导航（先读 Playbook，再按模块查阅）

- **开发任意新功能 / 重构前必读**：[**新功能前后端开发规范（Playbook）**](docs/dev/new-feature-playbook.md)
- **后端与系统架构**：
  - 全局五层架构、错误链、认证/CSRF 与 ADR：[`docs/dev/architecture.md`](docs/dev/architecture.md)
  - 数据库 Schema 与版本化迁移：[`docs/dev/database.md`](docs/dev/database.md)、[`database/README.md`](database/README.md)
  - 公开与管理 REST API 权威契约：[`docs/dev/api.md`](docs/dev/api.md)
  - 邮件系统 V2、双事务 Worker 与订阅推送：[`docs/dev/mail-and-subscriptions.md`](docs/dev/mail-and-subscriptions.md)
  - 媒体管线、FFmpeg 变体与三级视觉查重：[`docs/dev/media.md`](docs/dev/media.md)
  - 三层测试体系与自动化架构门禁：[`docs/dev/testing.md`](docs/dev/testing.md)
- **前端与编辑器**：
  - 纯原生零构建四层架构、分域 Token 与 SSR：[`docs/dev/frontend.md`](docs/dev/frontend.md)、[`hanakoi/README.md`](hanakoi/README.md)
  - 独立解耦双栏写作引擎 `<yuki-editor>`：[`hanakoi/yuki-editor/README.md`](hanakoi/yuki-editor/README.md)
- **使用、配置与运维（Track 1）**：
  - 部署与运维：[`docs/guide/deployment.md`](docs/guide/deployment.md)、[`ops/README.md`](ops/README.md)
  - 环境变量与 Nginx 配置：[`docs/guide/configuration.md`](docs/guide/configuration.md)、[`.env.example`](.env.example)
  - 站点与后台使用说明：[`docs/guide/usage.md`](docs/guide/usage.md)
- **LianMarkup 上游规范**：`../LianMarkup/README.md`、`../LianMarkup/skills/lianmarkup/references/syntax.md`

---

## 二、双仓库规则（LianMarkup 铁律）

- **上游 `../LianMarkup`**：语法、解析器、正文增强、编辑器源码与 `vendor/` 的**唯一修改点**。
- **本仓库只读镜像目录**：`lianmarkup/`、`hanakoi/shared/lianmarkup/`、`hanakoi/vendor/` **只同步、严禁直接修改**。
- **同步流程**：上游提交后运行 `./ops/sync-lianmarkup.sh` 单向同步并生成 `hanakoi/vendor/VERSIONS.txt`，单独提交 `chore(lianmarkup): sync upstream at <sha>`。离线重建清单可用 `./ops/sync-lianmarkup.sh --regen-manifest`。
- **Nginx 1.18 MIME 红线**：生产机为 Ubuntu Nginx 1.18（仅认 `.js` 不认 `.mjs`），`hanakoi/` 与 `hanakoi/vendor/` 下所有 ESM 文件一律使用 `.js` 后缀（CodeMirror 6 为单文件 `hanakoi/vendor/codemirror/lianmarkup-cm6.esm.js`）。

---

## 三、后端五层数据流硬红线

后端严格遵守 `entities → domain → repo → ops → service → http / site` 单向闸门（详见 [`docs/dev/architecture.md`](docs/dev/architecture.md) 与 [`docs/dev/new-feature-playbook.md`](docs/dev/new-feature-playbook.md)）：

1. **零 Panic 生产代码**：crate 级启用 `#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]`，生产代码禁止任何 `.unwrap()` / `.expect()`。
2. **五级 `thiserror` 错误链**：`DomainError` → `RepoError` → `OpsError` → `ServiceError` → `AppError`。`AppError` 严格限于 `http/` 与 `site/` 边界；`error.rs` 严禁出现 `DbErr` / `sqlx`；通过 `?` 与 `#[from]` 自然传播，拒绝手工杂乱 `map_err`。
3. **薄数据库闸门 `repo::Db / Tx / Executor`**：`sea_orm` 仅限 `entities/`、`database.rs`、`repo/` 与独立运维 CLI；`domain/`、`service/`、`http/`、`site/` 零 `sea_orm` 引用；`http/`、`site/`、`ops/` 零 `repo::` 与 `entities::` 引用。
4. **纯领域与纯基础设施边界**：
   - `domain/` 与 `service/` **零 `serde` 派生与属性**，全部 HTTP 线格式 DTO 集中于 `http/dto/`（领域枚举通过 `http/dto/serde_str.rs` 编解码）；
   - `ops/` 零 `service::` 与 `entities::` 引用；`repo/` 零 `ops::` 反向依赖；
   - `service/` 零 `reqwest` 直连外呼（统一经 `ops::http_probe` / `ops::media::fetch`）；`http/` 零 `tokio::fs` 落盘（统一经 `ops::media::StagingWriter`）。
5. **邮件与分页性能铁律**：全仓禁止同步直连发信（所有邮件统一经 `email_deliveries` / `admin_notifications` 异步出箱，由 `yukilog-mailer` 双事务无锁消费）；`service/dispatch/` 严禁全表加载，所有聚合筛选分页一律下推 PostgreSQL SQL。
6. **冻结迁移规则**：`database/migrations/000_base.sql`～`019_mail_system_v2.sql` 已冻结永不篡改；后续任何 schema 变更一律新增递增编号脚本（`020_xxx.sql`……），不写 `BEGIN`/`COMMIT`，并在 `database/src/lib.rs` 注册与补充单测。

---

## 四、前端纯原生零构建硬红线

前端彻底零 Node.js、零打包器、零第三方框架（详见 [`docs/dev/frontend.md`](docs/dev/frontend.md) 与 [`docs/dev/new-feature-playbook.md`](docs/dev/new-feature-playbook.md)）：

1. **分域 Design Token 体系**：统一消费 `hanakoi/shared/tokens/` 分域样式表（`base.css`、`reset.css`、`public.css`、`article.css`、`game.css`、`admin.css`、`fonts.css`、`shadow-reset.css`、`cursor-hide.css`）。非 token CSS 禁止裸十六进制色值、未定义 `--yk-*` 变量与野生数字 `z-index`；Canvas 2D 像素画例外须在 JS 中标注 `/* @palette-exception: ... */`。
2. **四层单向组件架构**：`L1 hanakoi/shared/ui/`（原子组件，零业务依赖、禁反向依赖 `widgets/` 或站端文案）→ `L2 {shared,public,admin}/widgets/`（业务挂件）→ `L3 {public,admin}/pages/`（页面，**每文件严格 `< 1,000` 行**）→ `L4` 外壳（`public/app.js`、`admin/app.js`）与 `public/arcade/`（零环状依赖）。`shared/core/` 禁止越层依赖 `ui/`、`widgets/` 或 `shared/lianmarkup/`；`admin/state/store.js` 禁止反向依赖 UI 组件。
3. **入口闭包与按需懒加载**：公开站与管理端全部路由页通过 `import()` 懒加载，CodeMirror 6 仅在 `<yukilog-editor>` 挂载时按需加载；严禁把管理端、电玩文案或编辑器拖入公开站入口静态闭包。
4. **样式、文案与控件规范**：
   - 样式必须放独立 `.css` 并经 `await loadStyleSheet(new URL('./xxx.css', import.meta.url))` 挂载；禁止 JS 内联 CSS 字符串或静态内联 `style="..."` 布局属性；
   - UI 文案统一收敛至 `hanakoi/shared/copy/{common,public,admin,yuki-editor}.js` 与 `public/arcade/copy/`；禁止手拼裸 HTML 或绕过 `html\`...\``；
   - 禁止原生 `<select>` 与原生 `title` 提示（统一用 `<yukilog-select>` 与 `data-tip="..."`）；禁止在页面容器动画使用 `fill: 'both'`（必须用 `fill: 'backwards'` 防止破坏 `position: fixed`）；
   - Shadow DOM 表单组件内部对原生 `input`/`change` 必须 `event.stopPropagation()`；高频交互页采用持久化外壳 + 局部 `renderInto` 防丢焦与防重跑 KaTeX/Mermaid；文章内锚点/目录/旁注跳转不污染地址栏 hash；旁注悬停态严禁改 `padding`/`border`/`margin`。

---

## 五、站点不变式与协作约定

- **品牌与版权**：右胶囊标语统一为 **「重构 · 叙事 · 幻想」**；文章底部署名协议统一为 **CC BY-NC-SA 4.0**。
- **隐私红线**：全站搜索只搜已发布**文章 / 系列 / 动态**，**严禁搜索评论与友链**；公开文案不泄露后端技术参数或环境变量名。
- **文档同步**：改动路由、表结构、配置或交互行为时，必须同步更新 `docs/dev/` 或 `docs/guide/` 对应权威文档；文档中禁止写入易腐烂的组件数/表数/测试数等易变计数。
- **Git 与 Shell**：commit 由开发者或 Agent 按模块提交，**`git push` 一律由仓库主人本人执行**；本机 zsh 配有 `alias cd=z` / `alias du=dust`，脚本中统一使用 `builtin cd`，避免 `for path in ...`；临时文件放 `.build-tmp/`（不入 Git）。

---

## 六、合入前强制门禁命令

任意代码改动提交前必须全绿通过：

```bash
# 1. 架构防漂移一键门禁（后端五层边界 + Clippy 零 panic + 前端静态闭包/四层依赖/行预算/CSS Token）
./ops/check-architecture.sh

# 2. 全工作区单元与非 PG 契约测试（离线快速，务必 0 警告全绿）
CARGO_TARGET_DIR="$PWD/target" cargo test --workspace --offline

# 3. 隔离 PostgreSQL 集成测试（改动 DB/Repo/Service/Mail/Auth/SSR 时必跑）
./ops/test-integration.sh
```
