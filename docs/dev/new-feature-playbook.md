# 新功能前后端开发规范与验收门禁（New Feature Playbook）

本文档是 YukiLog **开发任何新功能（后端或前端）的唯一操作手册**。按本文档的目录落位、分层数据流、错误处理与门禁自检开发，即可在扩展任意业务模块时保持**零架构漂移**。

---

## 一、后端新功能开发标准路径

YukiLog 后端遵循严格单向的**五层数据流闸门**：

```text
entities (ORM 表映射)
   ↓
domain   (纯业务枚举 / 状态机 / 校验值对象 — 零 SeaORM / 零 serde / 零 HTTP)
   ↓
repo     (原子 SQL / SeaORM 查询与写入，接收 &impl Executor 或 &Tx — 返回 RepoError)
   ↓       ↖ ops (纯外部适配器：SMTP / HTTP 探测 / 媒体磁盘流式暂存与 FFmpeg — 零 DB / 零 Service)
service  (细腰核心：业务规则、用例编排、事务边界 Db::begin() — 零 SeaORM / 零 serde / 零 HTTP)
   ↓
http / site (路由注册、guard 鉴权/CSRF、限流、http/dto 线格式编解码、AppError → HTTP 状态码)
```

开发一个完整后端新功能（例如新增一个资源或业务工作流），严格按以下 **8 步**顺序推进：

### 第 1 步：数据库 Schema 与增量迁移（如需持久化）

1. **绝不修改已冻结迁移**（`000_base.sql`～`019_mail_system_v2.sql`）。在 `database/migrations/` 下新增下一个三位递增脚本，如 `020_<feature_name>.sql`。
2. 脚本内**禁止写 `BEGIN;` / `COMMIT;`**（迁移引擎统一加事务、`SET LOCAL lock_timeout = '5s'` 与 advisory lock）。
3. 尽可能在数据库层落地 `CHECK` 约束、合理 `FOREIGN KEY`（审计/历史类表如邮件记录优先使用 `ON DELETE SET NULL` 保留审计轨迹）与部分唯一索引。
4. 在 `database/src/lib.rs` 的 `MIGRATIONS` 常量中按序注册，并添加针对新迁移关键约束的单元测试。
5. 在 `backend/src/entities/<table_name>.rs` 新增或更新对应 SeaORM 实体，并在 `backend/src/entities/mod.rs` 导出。

### 第 2 步：纯领域模型与状态机（`backend/src/domain/`）

- 若新功能引入状态枚举、值校验、slug/URL 规则或合法状态迁移，先在 `backend/src/domain/` 定义强类型枚举与纯函数：
  - 枚举统一实现 `as_str(&self) -> &'static str` 与 `TryFrom<&str, Error = InvalidEnumValue>`（可放在 `domain/status.rs` 或独立 `domain/<feature>.rs`）；
  - 状态迁移判断（例如「是否允许从 A 迁到 B」「是否触发通知」）写成无副作用纯函数，失败返回 `DomainError`；
  - **硬约束**：`domain/` 内**严禁引入 `sea_orm`、`serde`、`axum`、`reqwest` 或 `AppError`**。

### 第 3 步：原子数据访问层（`backend/src/repo/`）

1. 新建 `backend/src/repo/<feature>.rs` 并在 `backend/src/repo/mod.rs` 导出。
2. 所有函数遵循统一签名契约：
   - 通用读/写接收 `conn: &impl Executor`（同时兼容 `&Db` 与 `&Tx`，零装箱静态分派）；
   - 必须在活跃事务内执行的多步原子写或行锁（如 `FOR UPDATE SKIP LOCKED`）显式接收 `tx: &Tx`；
   - 返回 `Result<T, RepoError>`。
3. **禁止在 `repo/` 写业务编排、禁止反向依赖 `ops::` 或 `service::`、禁止返回 `AppError`**；SeaORM `DbErr` 通过 `?` 自动经 `From<DbErr> for RepoError` 按 PostgreSQL SQLSTATE 分类（`23505 → UniqueConflict`、`23503 → ForeignKeyViolation`、`23502/23514/22001/22P02 → ConstraintViolation`、`08*/57P01..03 → Unavailable`）。
4. 列表筛选、统计聚合与分页优先在 `repo/` 用 SQL 下推完成（只拉当前页 `O(page_size)` 行），禁止在内存全表拉取后过滤。

### 第 4 步：外部 I/O 基础设施适配器（如需，放 `backend/src/ops/`）

- 若功能涉及磁盘文件、远端 HTTP 探测/下载、SMTP 传输、子进程（如 FFmpeg）或内存事件总线，在 `backend/src/ops/` 定义纯适配器：
  - 定义清晰 trait（如 `SmtpSender`、`HttpProber`）便于单测注入 fake/mock；
  - 临时文件落盘必须复用 `ops::media::{StagingWriter, StagingFileGuard}`（RAII 自动清理防孤儿）；
  - 返回 `OpsError`（或该适配器的专属 `thiserror` 错误类型）；
  - **硬约束**：`ops/` **零 `repo::`、`service::`、`entities::` 与 `AppError` 依赖**。

### 第 5 步：细腰业务服务层（`backend/src/service/`）

1. 新建 `backend/src/service/<feature>.rs`（或子目录 `backend/src/service/<feature>/mod.rs`），并在 `backend/src/service/mod.rs` 导出。
2. 服务层职责：
   - 接收纯 Rust 输入结构体（`CreateXxxInput` / `XxxListQuery`），返回纯 Rust 服务结构体（`XxxDto`）；
   - 开启与提交事务：`let tx = db.begin().await?; ... tx.commit().await?;`；
   - 协调 `domain::` 校验、`repo::` 读写与 `ops::` 外部调用（切忌在持有数据库长事务期间执行慢网络 I/O，参照邮件 Worker 采用双事务分离）；
   - 如需异步发信，仅在同一事务内写入 `email_deliveries` / `dispatch_events` / `admin_notifications`，**严禁同步直连 SMTP**；
   - 返回 `Result<T, ServiceError>`，下层 `DomainError` / `RepoError` / `OpsError` / `InvalidEnumValue` 均直接用 `?` 透传，零手工拼接字符串错误。
3. **硬约束**：`service/` **零 `sea_orm`、零 `serde`、零 `reqwest`、零 `axum`、零 `AppError`**。

### 第 6 步：HTTP 线格式 DTO（`backend/src/http/dto/`）

1. 新建 `backend/src/http/dto/<feature>.rs` 并在 `backend/src/http/dto/mod.rs` 导出。
2. 将所有 `#[derive(Deserialize)]` 请求体 / 查询参数、`#[derive(Serialize)]` 响应体以及 `From<ServiceDto> for ResponseDto` / `TryFrom<RequestDto> for ServiceInput` 转换逻辑集中于此。
3. 若字段为 `domain::status` 强类型枚举，复用 `http/dto/serde_str.rs`（`#[serde(with = "crate::http::dto::serde_str")]`），保持领域层零 `serde`。

### 第 7 步：极薄 HTTP Handler 与路由注册（`backend/src/http/`）

1. 在 `backend/src/http/public/<feature>.rs` 或 `backend/src/http/admin/<feature>.rs` 编写极薄 Handler（只做 4 件事）：
   - 鉴权 / 限流：管理读接口调用 `guard::authorize_read(&state, &jar).await?`；管理写接口调用 `guard::authorize_write(&state, &headers, &jar).await?`（自动校验 Session + `Origin` + 双提交 `X-CSRF-Token`）；公开互动写接口调用 `state.rate_limit.allow(...)` / `allow_in_window(...)`；
   - 将 `http/dto` 请求转换为 `service` 输入并调用 `service::<feature>::...(&state.db, ...).await?`；
   - 必要时发布 SSE 通知 `state.events.publish(AdminEvent::...)`；
   - 将服务返回值转换为 `Json<XxxResponse>`，返回 `Result<_, AppError>`。
2. 在 `backend/src/http/routes/public.rs` 或 `backend/src/http/routes/admin.rs`（若涉及页面分流或静态目录则在 `routes/site.rs`）注册路由。
   - **硬约束**：Handler 零 `sea_orm`、零 `entities::`、零 `repo::`、零 `tokio::fs`、零业务逻辑。
   - 若接口涉及大文件上传或特殊代理策略，同步检查 [`ops/nginx/yukilog.conf`](../../ops/nginx/yukilog.conf) 的 `client_max_body_size` 与限流区。

### 第 8 步：补齐三层测试

- **模块内单测**：在 `domain/`、`service/`、`ops/` 文件底部 `#[cfg(test)]` 测试纯状态机、边界值、错误分类；
- **非 PG 路由/契约测试**：在 `backend/tests/http_router.rs` 验证新路由已注册且管理端点未登录返回 `401`；
- **PostgreSQL 集成测试**：在 `backend/tests/` 新增 `#[ignore]` 集成测试，使用 `common::db::TestDb::new()`（模板库自动克隆，零串扰）与 `common::app::TestApp` 覆盖端到端 HTTP + DB 事务与约束验证。

---

## 二、前端新功能开发标准路径

YukiLog 前端（`hanakoi/`）彻底零构建、零打包器、零框架，采用**分域 Token + 四层单向组件依赖 + 按需懒加载**：

```text
shared/tokens/  (base / reset / public / article / game / admin / fonts / shadow-reset / cursor-hide)
shared/copy/    (common / public / admin / yuki-editor 文案字典)
shared/core/    (element / html / http / router / motion / nav-state — 零 UI 与业务依赖)
   ↓
L1 shared/ui/                 (原子通用组件，零业务 API，零反向依赖 widgets/ 或站端文案)
   ↓
L2 {shared,public,admin}/widgets/ (跨页复用的业务挂件，如 prose / comment-thread / dispatch-modal)
   ↓
L3 {public,admin}/pages/      (具体路由页面，严格 < 1,000 行，超限按职责拆子目录)
   ↓
L4 public/app.js · admin/app.js · public/arcade/ (外壳壳层路由编排与独立电玩模块)
```

开发一个新前端组件、挂件或页面，严格按以下 **7 步**执行：

### 第 1 步：先查现有层级，精准决定文件落位

| 新增能力类型 | 正确落位 | 依赖边界 |
| --- | --- | --- |
| 通用无业务原子控件（按钮、输入、徽标、弹窗等） | `hanakoi/shared/ui/<name>.{js,css}`，并按需导出至 `ui/public.js` 或 `ui/index.js` | 只能依赖 `shared/core/`、`shared/copy/common.js` 与同层 `shared/ui/` |
| 跨端业务挂件（媒体选择器、评论组件等） | `hanakoi/shared/widgets/<name>.{js,css}` | 可依赖 `shared/core/`、`shared/ui/` |
| 仅公开站或仅管理端跨页复用的业务挂件 | `hanakoi/public/widgets/` 或 `hanakoi/admin/widgets/` | 不得被另一端反向引用 |
| 新增公开页或管理页 | `hanakoi/public/pages/<name>.{js,css}` 或 `hanakoi/admin/pages/<name>.{js,css}` | 必须控制在 `< 1,000` 行；复杂页拆为 `pages/<name>/{sub-module}.js` |
| 仅面向公开站或管理端的 API 封装 | `hanakoi/public/api/client.js` 或 `hanakoi/admin/api/client.js` | 统一复用 `shared/core/http.js`（自动附带 `X-CSRF-Token` 与错误处理） |

### 第 2 步：分域 CSS Token 与外置样式表

1. 组件/页面样式一律写成独立同目录 `.css`，通过 `const sheet = await loadStyleSheet(new URL('./xxx.css', import.meta.url));` 并在类上声明 `static styles = [sheet];`（`YukilogElement` 自动附加 `shadow-reset.css`）。
2. 所有颜色、间距、字号、圆角、阴影、动效时长、层级一律消费 `hanakoi/shared/tokens/` 中定义的 `--yk-*` 变量：
   - 跨端通用词元放 `base.css`；
   - 公开站专用词元放 `public.css`，文章/旁注放 `article.css`，电玩厅放 `game.css`，管理端放 `admin.css`。
3. 严禁在非 `shared/tokens/` 的 CSS 文件中写裸十六进制色值（如 `#3278d4`）或野生数字 `z-index`（必须用 `--yk-z-*`）。
4. 若在 Canvas 2D 游戏渲染 JS 中确需像素画字面色表，必须在该文件顶部加注释 `/* @palette-exception: <reason> */`，普通 UI 逻辑一律经 `arcade/theme-tokens.js` 或 `getComputedStyle` 读取 CSS Token。

### 第 3 步：文案集中化与防 XSS 模板

1. 所有 UI 中文文案集中写入：
   - 全站通用：`hanakoi/shared/copy/common.js`
   - 公开站：`hanakoi/shared/copy/public.js`
   - 管理端：`hanakoi/shared/copy/admin.js`
   - 写作引擎：`hanakoi/shared/copy/yuki-editor.js`
   - 电玩厅游戏：`hanakoi/public/arcade/copy/arcade-<id>.js`（禁止导入到公开站入口闭包！）
2. 模板渲染统一使用 `html\`...\`` + `renderInto(container, tpl)`（来自 `shared/core/html.js`），严禁字符串拼接 `innerHTML`；仅已由后端 `ammonia` 消毒的 HTML 片段才允许用 `rawHtml(...)`。

### 第 4 步：持久化外壳 + 局部更新 + Shadow DOM 表单规范

1. 涉及输入框、滚动列表、正文预览或异步刷新的页面，采用「首次挂骨架 + 后续局部 `renderInto`」策略，避免整页重建导致输入框失焦或重复执行 KaTeX/Mermaid 渲染。
2. 自定义表单组件内部必须对原生 `input`/`change` 调用 `event.stopPropagation()`，再派发 `{ detail: { value }, bubbles: true, composed: true }`，避免原生事件穿透撞名覆盖 `e.detail.value`。
3. 下拉框用 `<yukilog-select>`，悬浮提示用 `data-tip="..."`（顶栏用 `data-tip-pos="bottom"`），删除确认用 `confirmModal()`，禁止原生 `<select>` 与原生 `title`。
4. 容器入场动效必须使用 `fill: 'backwards'`（或复用 `motion.js`），严禁 `fill: 'both'`。
5. 管理端编辑/配置页如存在表单编辑，须实现 `hasUnsavedChanges()` 以接入 `admin/app.js` 的统一离开守卫与顶部脏态提示；列表页筛选/搜索/页码同步到 hash query，支持编辑返回无损恢复。

### 第 5 步：懒加载路由接入（保持入口零泄漏）

- **公开站新路由**：
  1. 在 `hanakoi/public/shell/routes.js` 的 `ROUTE_LOADERS` 以 `() => import('../pages/<name>.js')` 注册懒加载器，并补齐 `matchRoute`、`pageTagForRoute`、`registerPublicRouteOrigins`；
  2. 在 `backend/src/http/routes/site.rs` 与 `backend/src/site/gateway.rs` 同步注册对应路径与 `?ssr=1` 书简版处理（确保刷新 URL 与爬虫访问均返回正确状态码与语义内容）。
- **管理端新路由**：
  1. 在 `hanakoi/admin/app.js` 的 `ROUTE_LOADERS` 以 `() => import('./pages/<name>.js')` 注册懒加载器，补齐 `NAV_ITEMS`（如需导航入口）、`parseHash`、`registerHashOriginResolver` 与页面挂载分支；
  2. 若需要跨标签或后台异步实时同步，在 `admin/state/store.js` 订阅对应 SSE topic，保持 `store.js` 零 UI 组件依赖。

### 第 6 步：电玩厅新增游戏插件（如适用）

- 在 `hanakoi/public/arcade/copy/arcade-<id>.js` 建独立文案；
- 在 `hanakoi/public/arcade/catalog.js`（纯叶子模块，严禁反向依赖 `games/*` 或 `registry.js`）注册元数据；
- 在 `hanakoi/public/arcade/games/<slug>/` 实现机台组件并在 `registry.js` 注册动态加载器；
- 在后端 `backend/src/service/arcade.rs` 注册对应的 `ArcadeGamePlugin` 规则与分数校验。

### 第 7 步：全链路文档与验收

- 同步更新对应 `docs/dev/*.md`（如新增 API 更新 [`api.md`](api.md)、新增表更新 [`database.md`](database.md)、新增环境变量更新 [`.env.example`](../../.env.example) 与 [`configuration.md`](../guide/configuration.md)）。

---

## 三、高频反模式对照表（禁止这样做 → 正确做法）

| 场景 | 禁止这样做 | 正确做法 |
| --- | --- | --- |
| 后端错误传播 | 在 `service/` 返回 `AppError`，或在 `http/` 写大段 `.map_err(\|_\| AppError::Internal(...))` | 分层返回 `DomainError` / `RepoError` / `OpsError` / `ServiceError`，通过 `?` 与 `#[from]` 自然收敛至 `AppError` |
| 后端数据库访问 | 在 `http/` 或 `service/` 中 `use sea_orm::*`、直接写 `Entity::find()` 或调用 `repo::` | `http/` 只调 `service/`；`service/` 通过 `repo::Db` / `Tx` 调用 `repo::*` 原子函数 |
| 后端序列化 | 给 `domain/` 枚举或 `service/` 结构体加 `#[derive(Serialize, Deserialize)]` | 所有 `serde` 派生集中放在 `http/dto/`，枚举借由 `http/dto/serde_str.rs` 编解码 |
| 后端外呼与发信 | 在 `service/` 里直接用 `reqwest::get()`，或在请求处理里直接连 SMTP 发信 | HTTP 外呼走 `ops::http_probe` / `ops::media::fetch`；所有邮件写库由 `yukilog-mailer` 双事务异步消费 |
| 后端文件上传 | 在 `http/` 中调用 `tokio::fs::write` 落盘，或把大文件全读进 `Vec<u8>` | 通过 `ops::media::StagingWriter` 流式边写边限额边算 SHA-256，靠 `StagingFileGuard` 自动防孤儿 |
| 后端空值与错误 | 在生产代码写 `.unwrap()` / `.expect("should exist")` | 使用 `?`、`ok_or(ServiceError::...)` 或模式匹配；Clippy 门禁会直接拦截 |
| 前端样式与 Token | JS 里拼 `<style>` 字符串、CSS 里写 `#3278d4` 或 `z-index: 999` | 独立 `.css` + `loadStyleSheet`，只用 `shared/tokens/` 的 `--yk-*` 与 `--yk-z-*` |
| 前端组件分层 | 在 `shared/ui/` 里 import `shared/widgets/` 或 `admin.js` 文案 | 严格遵守 `core → L1 ui → L2 widgets → L3 pages → L4 shells` 单向依赖 |
| 前端入口打包闭包 | 在 `public/app.js` 或 `admin/app.js` 顶层静态 `import './pages/...'` | 所有页面与 CodeMirror 6 必须用动态 `import(...)` 懒加载 |
| 前端容器动画 | 给页面根容器动画写 `fill: 'both'` | 一律用 `fill: 'backwards'`，防止残留 `transform` 破坏页内 `position: fixed` |
| 前端静态脚本后缀 | 在 `hanakoi/` 新增 `.mjs` 文件 | 一律用 `.js` 后缀（兼容生产机 Ubuntu Nginx 1.18 MIME 表） |
| 巨型单页文件 | 把所有逻辑堆进一个 1,500 行页面 JS | 超过 1,000 行前按子视图/控制器拆入 `pages/<name>/*.js` |

---

## 四、合入前强制验收清单（Exit Gates）

任何新功能合入前，必须依次执行并确认全部通过（exit 0）：

```bash
# 1. 一键架构防漂移门禁（后端五层边界 + Clippy 零 panic + 前端语法/闭包/分层/行预算/CSS Token）
./ops/check-architecture.sh

# 2. 全工作区快速测试（单元 + 路由契约 + FakeSmtp + 迁移清单校验，要求 0 warning）
CARGO_TARGET_DIR="$PWD/target" cargo test --workspace --offline

# 3. 隔离 PostgreSQL 全量集成测试（自启临时 PG、模板克隆库并行验证、退出自动清理）
./ops/test-integration.sh
```

验收检查项：
- [ ] `./ops/check-architecture.sh` 全部 `[PASS]`；
- [ ] `cargo test --workspace --offline` 零失败、零编译警告；
- [ ] `./ops/test-integration.sh` 全绿通过（涉及数据库、认证、邮件、媒体、SSR 改动必跑）；
- [ ] 若改动前端 UI，已用本地 `./ops/dev-local.sh start` 在桌面与移动端视口实测无控制台报错与布局错位；
- [ ] 对应 `docs/dev/*` 或 `docs/guide/*` 文档与 `.env.example`（如有新配置）已同步更新，无断链与易变硬编码计数。
