# 系统架构与关键决策记录（Architecture & ADRs）

YukiLog 采用**单仓库、双进程、零 Redis、零前端构建工具**的极简高内聚架构：

- **Web 进程（`yukilog-server`）**：Axum HTTP API + 页面分流网关（沉浸版 SPA 壳 / Askama `?ssr=1` 书简版）+ 静态与媒体分发 + 后台协程（PostgreSQL `LISTEN/NOTIFY` SSE 桥、友链 24h 巡检、视觉指纹回填、系统状态监控）。
- **邮件进程（`yukilog-mailer`）**：独立异步 SMTP 投递 Worker，与 Web 进程通过 PostgreSQL 表（`dispatch_events`、`email_deliveries`、`admin_notifications`）解耦通信。
- **独立工具二进制**：`yukilog-migration`（顺序版本化 SQL 迁移）与 `yukilog-admin`（管理员创建、变体回填、宿主机空间清理）。

---

## 一、后端五层数据流闸门架构

```mermaid
flowchart LR
    Client["浏览器 / 爬虫 / API 客户端"] --> Edge["http/ & site/ 边界层\n路由 · guard 鉴权/CSRF · 限流\nhttp/dto serde 编解码 · AppError"]
    Edge --> Service["service/ 细腰业务层\n业务规则 · 用例编排 · 事务边界 Db::begin()\n零 SeaORM · 零 serde · 零 HTTP"]
    Service --> Domain["domain/ 纯领域层\n状态机 · 强类型枚举 · 校验值对象\nDomainError"]
    Service --> Repo["repo/ 薄数据闸门层\nDb / Tx / Executor 静态分派\nSQL / SeaORM 原子查询 · RepoError"]
    Service --> Ops["ops/ 纯基础设施适配器层\nSMTP · HTTP 探测 · 媒体流式暂存/FFmpeg\n事件总线 · 系统指标 · OpsError"]
    Repo --> Entities["entities/ ORM 实体层\nSeaORM 表结构定义"]
    Entities --> PG[("PostgreSQL")]
    Ops --> FS[("本地媒体存储\nYUKILOG_MEDIA_DIR")]
    Ops --> Net(("外部 SMTP / HTTP"))
```

### 各层硬边界（由 `ops/check-architecture.sh` 自动巡检）

| 层级 | 目录 | 允许依赖 | 严禁出现 |
| --- | --- | --- | --- |
| **边界层** | `http/`、`site/` | `service/`、`domain/`、`http/dto/`、`error::AppError`、`ops::events/media/traffic` | `sea_orm`、`entities::`、`repo::`、`tokio::fs` 直接落盘 |
| **细腰业务层** | `service/` | `domain/`、`repo/`（仅经 `Db`/`Tx`/`Executor`）、`ops/`、`markup/`、`entities/`（仅作纯数据结构体） | `sea_orm`、`serde`、`reqwest`、`axum`、`AppError` |
| **纯领域层** | `domain/` | Rust 标准库与轻量纯算法 | `sea_orm`、`serde`、`axum`、`repo::`、`ops::`、`AppError` |
| **数据访问层** | `repo/` | `entities/`、`domain/`、`sea_orm` | `ops::`、`service::`、`http/`、`AppError` |
| **基础设施层** | `ops/` | 磁盘、网络、SMTP、图像/FFmpeg、`domain/` | `repo::`、`service::`、`entities::`、`AppError` |

---

## 二、五级 `thiserror` 错误传播链

YukiLog 启用 crate 级 `#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]`，所有运行期错误严格沿五层向上收敛，保留完整错误来源且不向内层泄露 HTTP 语义或向外层泄露 SQL 细节：

```text
DomainError   (domain/error.rs)  ─┐
RepoError     (repo/error.rs)    ─┼─▶ ServiceError (service/error.rs) ─▶ AppError (error.rs) ─▶ HTTP Status + JSON { code, message }
OpsError      (ops/error.rs)     ─┘
```

- **`DomainError`**：纯输入校验、非法枚举值、非法状态迁移、领域数据损坏。
- **`RepoError`**：唯一负责解析 SeaORM `DbErr` 与 PostgreSQL SQLSTATE：
  - `23505` → `UniqueConflict`（HTTP `409`）
  - `23503` → `ForeignKeyViolation`（HTTP `422`）
  - `23502` / `23514` / `22001` / `22P02` → `ConstraintViolation`（HTTP `422`）
  - `08*` / `57P01` / `57P02` / `57P03` / 连接获取失败 → `Unavailable`（HTTP `503`）
  - 其余 → `QueryFailed`（HTTP `500`）
- **`OpsError`**：文件系统 I/O、上传超限（`413`）、不支持媒体（`415`）、远端拉取失败（`422`）等。
- **`ServiceError`**：用 `#[from]` 自动吸收 `DomainError` / `InvalidEnumValue` / `RepoError` / `OpsError` / `std::io::Error`，并表达业务语义（`NotFound`、`Unauthorized`、`Forbidden`、`RateLimited`、`NotConfigured`、`DataIntegrity` 等）。
- **`AppError`**：仅存在于 `http/` 与 `site/` 边界，通过 `IntoResponse` 映射为统一中文 `{ "code": "...", "message": "..." }` JSON 响应；`5xx` 自动记录 `tracing::error!` 结构化日志。

---

## 三、Tier-A 薄数据库闸门（`repo::Db / Tx / Executor`）

`backend/src/repo/db.rs` 提供零运行期开销的薄封装：

- **`repo::Db`**：包装 `DatabaseConnection`，向 `service/` 仅暴露 `begin() -> Result<Tx, RepoError>`、`ping()`、`is_connected()` 与 `close()`，彻底切断 `service/` 对 `sea_orm` 的 import 依赖。
- **`repo::Tx`**：包装 `DatabaseTransaction`，仅能由 `Db::begin()` 创建，提供 `commit()` / `rollback()` 并将错误收敛为 `RepoError`。
- **`repo::Executor`**：静态分派 trait，为 `Db` 与 `Tx` 分别实现，使 `repo::*` 原子查询函数可以零装箱同时接受 `&Db` 与 `&Tx`；需要强制事务保护或行锁的写操作则直接要求 `&Tx`。

---

## 四、认证、会话、CSRF 与限流安全架构

1. **服务端不透明会话（非 JWT）**：
   - 管理员密码经 Argon2id 哈希存储（`service::auth`）；登录对不存在账号、停用账号与错误密码执行虚拟哈希校验并返回相同错误，抵御用户名枚举与时序探测。
   - 登录成功后签发两个 256-bit 随机令牌：
     - Session Cookie：`HttpOnly`、`SameSite=Strict`、`Path=/`（`YUKILOG_PUBLIC_ORIGIN` 为 `https://` 时自动升级为 `__Host-yukilog_session` + `Secure`）；
     - CSRF Cookie：前端可读（HTTPS 下为 `__Host-yukilog_csrf` + `Secure`），写请求需复制到 `X-CSRF-Token` 请求头。
   - 数据库 `admin_sessions` 仅存 Session 与 CSRF 令牌的 SHA-256 哈希，会话有效期 7 天；修改密码在同一事务中更新哈希并清空该账号全部会话。
2. **双提交 CSRF + Origin 校验（`http/guard.rs`）**：
   - 所有管理写接口通过 `guard::authorize_write` 依次校验：有效 Session Cookie → `Origin` 头精确等于 `YUKILOG_PUBLIC_ORIGIN` → `X-CSRF-Token` 与 CSRF Cookie 恒定时间比对相等 → 哈希与服务端 Session 记录匹配。
3. **多层限流与可信 IP（`http/rate_limit.rs`）**：
   - 登录接口进程内按 IP 限制 15 分钟最多 10 次失败尝试；访客互动（评论、点赞、阅读量、订阅、友链申请、电玩分数提交）使用 `RateLimitState` 冷却/滑动窗口限流并带内存条目上限防随机 IP 洪峰 OOM；
   - `client_ip` **仅当 TCP 对端是回环地址时**才采信 `X-Real-IP`，避免直连绕过伪造源 IP；Nginx 外层同步叠加 `limit_req_zone` 分层限流。
4. **正文消毒与实时事件**：
   - `.ly` 正文在入库及渲染管线中由 `lianmarkup` 解析、`syntect` 高亮并经 `ammonia` 白名单消毒（明确保留 `ol[start]`、`li[value, data-list-label]`、`data-lm-*` 等 LianMarkup 结构属性）。
   - 管理端实时同步依托进程内 `AdminEventBus` + PostgreSQL `LISTEN/NOTIFY` 桥（`ops/events.rs`），通过 `GET /api/admin/events` SSE 推送给多标签页与 `yukilog-mailer` 异步变更。

---

## 五、架构决策记录（ADRs）

### ADR-1：采用 Tier-A 薄 `repo::Db / Tx` 闸门而非 Trait Repository 抽象层

- **背景**：若为每个仓储手写 `#[async_trait] trait XxxRepository` + `PgXxxRepository` + mock 实现，会引入大量样板代码、动态分发与复杂生命周期，且在单数据库（PostgreSQL）个人博客项目中几乎不会替换底层数据库引擎。
- **决策**：采用 Tier-A 薄闸门模式——`repo::Db` / `Tx` / `Executor` 静态包装 SeaORM，`repo::<module>` 提供自由异步函数，所有业务编排与事务边界收束在 `service/`。真实数据库行为统一通过模板库克隆的 PostgreSQL 集成测试验证（`ops/test-integration.sh`），纯逻辑则在 `domain/` / `service/` 单元测试覆盖。
- **收益**：在零样板成本的前提下，完整实现 `service/` 与 `http/` 对 `sea_orm` 的零依赖隔离。

### ADR-2：`list_dispatches` 采用 PostgreSQL SQL 下推替代全局内存聚合

- **背景**：推送批次列表需要融合 `dispatch_events`、历史遗留文章/动态批次与独立事务性投递行，并支持按频道、动作、状态与关键词筛选及双维聚合统计。早期在内存拉全表再分组会导致随投递记录增长出现 `O(N)` 内存与延迟膨胀；引入全局进程内缓存又会带来跨进程（`yukilog-mailer`）失效复杂性。
- **决策**：将多源联合视图、筛选条件、`ILIKE` 转义搜索、分页与全量维度统计全部下推至 PostgreSQL SQL（`repo/dispatches.rs` + `service/dispatch/query.rs`），单次请求仅拉取当前页 `O(page_size)` 行并保持强一致实时视图。
- **收益**：零跨进程缓存一致性隐患、恒定内存占用，并在 `backend/tests/dispatch_manager.rs` 用黄金集成测试锁死行为。

### ADR-3（`FE-12`）：由 Rust 网关动态直出零构建 SPA 与管理端 HTML 入口壳

- **背景**：纯原生零构建前端无需 Vite/Webpack 注入构建哈希，但入口 HTML 仍需要动态注入站点标题、描述、真实站点头像 favicon、分域 CSS 样式表清单、浏览器能力探测降级脚本（`compat_gate`）以及防白屏启动幕。
- **决策**：移除静态手工同步的入口 HTML，统一由 `backend/src/site/gateway.rs` 根据 `YUKILOG_WEB_DIR` 探测实际文件并动态输出公开站 SPA 入口（`<yukilog-app>`）、管理端入口（`<yukilog-admin>`）与 Askama 书简版（`?ssr=1`）。
- **收益**：单点真相、零构建清单同步漂移；当 `hanakoi/public/app.js` 缺失、请求携带 `Save-Data: on` 或纯文本无 JS 浏览器 UA、浏览器禁用 JS（经 `<noscript><meta http-equiv="refresh">` 自动跳入）、缺少 Shadow DOM / `adoptedStyleSheets` / `color-mix` 或入口模块加载失败时，均可自动无缝降级至书简版。

### ADR-4：对象存储（Cloudflare R2 / S3）与独立 CDN 远期暂缓与兼容不变量

- **背景**：当前生产站点部署于单机 VPS，本地媒体体量可控且磁盘余量充裕，当前阶段优先保持单机零外部云依赖与极简备份恢复体验，因此**明确暂缓接入外部对象存储**。
- **远期演进蓝图**：未来媒体体量增长时，优先采用 **Cloudflare R2**（S3 兼容协议 + 零出口流量费）配合独立媒体子域名（如 `media.<domain>` 走 CDN，主站保持直连源站避免额外验证盾与延迟）。
- **当前必须坚守的架构不变量**：
  1. 正文 `.ly` 与数据库仅保存逻辑相对路径 `/media/<storage_key>`，**绝不把站点域名或第三方图床域名写死在逻辑键中**；
  2. 媒体磁盘读写集中收敛在 `ops::media::storage`，未来接入 S3 兼容存储层时保留本地回退实现；
  3. 未来上线对象存储时须配套提供 `media-sync-s3` 与 `media-pull-local` 双向迁移命令，确保随时可无损切回本地托管。
