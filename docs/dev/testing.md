# 测试体系与自动化架构门禁（Testing & Gates）

YukiLog 建立**三层自动化测试 + 一键架构防漂移门禁**，在零外部网络依赖的离线环境下即可快速、可重复地验证正确性与架构健康度。

---

## 一、三层测试体系

### 1. 第一层：模块内单元测试（`#[cfg(test)]`）

分布在 `backend/src/`、`database/src/` 与 `lianmarkup/` 各模块内部，无须数据库或外部服务，毫秒级完成：

- **`domain/`**：状态机枚举双向编解码（`ContentStatus`、`CommentStatus`、`DeliveryStatus`、`DeliveryKind`、`Dispatch*` 等）、Front-Matter 解析、URL/Slug 与设置校验；
- **`repo/error.rs`**：PostgreSQL SQLSTATE（`23505`、`23503`、`23514`、`08*`、`57P0*` 等）向 `RepoError` 分类；
- **`ops/`**：`StagingWriter` / `StagingFileGuard` RAII 清理、SMTP TLS 模式自动判定（465 vs 587）与 RFC 8058 头构造、Worker 退避曲线、MP4 `moov/mdat` 检测与存储清理计划；
- **`service/`**：推送蓄水池滑动封顶算法、模板 HTML 转义与渲染、事件规则目录、权限校验；
- **`database/src/lib.rs`**：强制校验 `database/migrations/*.sql` 文件列表与 `MIGRATIONS` 严格按序一致、递增编号、无内嵌 `BEGIN`/`COMMIT` 及关键 DDL 约束存在；
- **`lianmarkup/`**：上游同步的 `.ly` 语法解析与 HTML 渲染回归用例。

### 2. 第二层：非 PostgreSQL 集成与契约测试（`backend/tests/` 默认运行）

执行 `CARGO_TARGET_DIR="$PWD/target" cargo test --workspace --offline` 时与第一层一并运行，无需 PostgreSQL 实例：

- **`backend/tests/http_router.rs`**：使用断连态 `AppState` 验证公开与管理全量路由注册、未登录访问管理端点返回 `401`、`/health/live` 与 `/health/ready`、`/media/*` Byte Range 响应、`/404` 显式路由与未知路径真实 404 状态码、`/arcade` SPA/SSR 与未知游戏处理；
- **`backend/tests/mail_smtp.rs`**：启动本机回环 `FakeSmtpServer` 验证 `LettreSmtpSender` 对 `250` 接受、`451` 临时重试、`550` 永久拒绝、发送正文后断连归入 `uncertain`、RFC 8058 头与超时策略；
- **`backend/tests/media_pipeline.rs`** / **`backend/tests/storage_cleanup.rs`** / **`backend/tests/friend_health.rs`（HTTP 探针用例）**：结合 RAII 临时目录 `common::TempDir` 与回环 `MockHttpServer` 验证媒体暂存、空间清理安全边界及 HTTP 重定向/HEAD 回退/WAF 处理。

### 3. 第三层：隔离 PostgreSQL 端到端集成测试（`#[ignore]`）

标记为 `#[ignore]`，通过 [`ops/test-integration.sh`](../../ops/test-integration.sh) 一键运行：

- **自动隔离运行器**：脚本在 `.build-tmp/test-pg/` 下自动寻找空闲端口并初始化独立用户态 PostgreSQL（关闭 `fsync` / `synchronous_commit` 加速测试），运行完毕或收到 `Ctrl-C` 时经 `EXIT` trap 自动停库并彻底删除 `.build-tmp/test-pg/`，绝不触碰系统 PostgreSQL 或本地开发库。
- **模板库克隆并发隔离（`backend/tests/common/db.rs`）**：
  - `TestDb::new()` 基于当前迁移校验和构建只读模板库 `yukilog_tpl_<schema_hash>`（由 session advisory lock 串行保护首次建模板），每个测试用例通过 `CREATE DATABASE ... TEMPLATE ...` 获得独立副本并在 `Drop` 时清理，实现多测试真并行零串扰；
  - 若运行环境受限无 `CREATEDB` 权限或设置 `YUKILOG_TEST_DB_MODE=single`，自动平滑降级为单库 advisory lock + `yukilog_migration::fresh` 模式；且强制校验数据库名包含 `test` 防止误连生产库。
- **覆盖套件**：
  - `auth_admin_flows.rs`：管理员登录、Session/CSRF 双提交拦截、登出吊销及文章/评论 CRUD 冒烟；
  - `data_integrity.rs`：发布状态 `CHECK` 约束、公开 SSR/Feed 闭环与异常数据无 panic 防护；
  - `dispatch_manager.rs`：SQL 下推批次聚合黄金测试（多命名空间、双维统计、筛选、排序、分页、`ILIKE` 通配符转义）及蓄水池完整生命周期（预览、立即发出、取消、重试失败）；
  - `friend_health.rs`：连续 3 次失败自动隐藏、恢复自动上架、手动隐藏友链免疫自动改写；
  - `mail_worker.rs`：结合 `FakeSmtpServer` 验证双事务无锁状态机（含 `HoldData` 并发冲突注入）、多条到期合批摘要、退订/撤回自动取消、评论通过/回复提醒、友链邮件与站长周期汇总；
  - `public_read_ssr.rs`：公开只读 API、搜索隐私边界（不含评论与友链）与 `?ssr=1` 书简版端到端验证；
  - `state_machines.rs`：文章/动态/评论/订阅/投递各状态迁移边界与事务一致性验证。

---

## 二、测试基础设施（`backend/tests/common/`）

| 辅助模块 | 能力 |
| --- | --- |
| `common/db.rs` | `TestDb`（模板库克隆隔离、安全 URL 守卫与自动清理） |
| `common/app.rs` | `TestApp`（基于 `tower::ServiceExt` 的内存 HTTP 路由调用器，封装 Cookie/CSRF/JSON/状态码断言） |
| `common/fake_smtp.rs` | `FakeSmtpServer`（回环异步假 SMTP 服务端，支持注入 `Accept`、`Transient451`、`Permanent550`、`DisconnectAfterData` 与 `HoldData(Arc<Notify>)` 阻塞并发测试，并提供 MIME 解码断言 `decoded_body()`） |
| `common/mock_http.rs` | `MockHttpServer`（回环 Axum 假 HTTP 服务端，记录请求头/路径用于友链探测等外呼测试） |
| `common/fixtures.rs` | 各类数据库种子构建辅助（管理员、分类、标签、系列、文章、动态、评论、友链、订阅者） |
| `common/mod.rs` | `TempDir`（零依赖 RAII 临时目录，支持清理只读子目录）与随机 UUID 工具 |

---

## 三、自动化架构防漂移门禁（`ops/check-architecture.sh`）

[`ops/check-architecture.sh`](../../ops/check-architecture.sh) 将后端五层红线与前端四层/Token 规范固化为可执行门禁，任何提交合入前必须全绿通过：

1. **后端五层数据流与零 Panic 门禁**：
   - `AppError` 仅限于 `http/` 与 `site/`；`domain/`、`service/`、`http/`、`site/` 零 `sea_orm`；
   - `http/`、`site/` 零 `entities::`；`http/`、`site/`、`ops/` 零 `repo::`；
   - `ops/` 零 `service::`/`entities::`；`repo/` 零 `ops::`；`service/` 零 `reqwest`；`http/` 零 `tokio::fs`；
   - `domain/` 与 `service/` 零 `serde` 派生与属性；全仓零同步发信调用；`service/dispatch/` 零全表 `list_all`；`error.rs` 零 `DbErr`/`sqlx`；
   - 执行 `cargo clippy -p yukilog-server -p yukilog-migration --no-deps --offline --lib --bins`（强制校验生产代码零 `unwrap`/`expect`）。
2. **前端零构建、语法与控件红线**：
   - `hanakoi/` 零 `.mjs` 后缀文件（Nginx 1.18 MIME 红线）；
   - 全仓自有 `.js` 文件通过 `node --check` 语法检查；
   - 页面与电玩厅零原生 `<select>`；页面容器动画零 `fill: 'both'`；零已废弃旧样式或旧路径引用。
3. **前端静态依赖图、文件规模与 CSS Token 门禁**：
   - 全量校验相对路径静态 `import`、动态 `import()` 与 `new URL(..., import.meta.url)` 无断链；
   - 公开站入口静态闭包隔离检查 + 管理端入口懒加载防泄漏检查；
   - `L1 shared/ui/`、`shared/core/`、`admin/state/store.js` 分层反向依赖检查；
   - `public/arcade/` 全目录 DFS 环状依赖检测；
   - 页面与壳层单文件 `< 1,000` 行上限检测；
   - 全仓 CSS Token 完整定义校验 + 零裸十六进制色值 + 零野生数字 `z-index`。

---

## 四、常用命令速查

```bash
# 1. 架构门禁全检（设 YUKILOG_SKIP_CLIPPY=1 可仅跑快速正则与前端静态图检查）
./ops/check-architecture.sh

# 2. 单元 + 非 PG 集成/契约测试（离线快速）
CARGO_TARGET_DIR="$PWD/target" cargo test --workspace --offline

# 3. 隔离 PostgreSQL 全量集成测试（支持透传测试过滤名，如 mail_worker 或 dispatch_manager）
./ops/test-integration.sh
./ops/test-integration.sh --test mail_worker
```
