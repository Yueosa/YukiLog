# 架构边界

YukiLog 是一个模块化单体，不拆分微服务，**全程零 Node.js、零前端构建工具**。

## 运行形态

```text
Browser
  ├─ 纯原生公开站 SPA（<yukilog-app>，人类 UA，静态托管 /static，数据走 /api/public/*）
  ├─ Rust SSR 书简版 HTML（爬虫 UA 与 ?ssr=1）
  └─ 纯原生管理后台 SPA（<yukilog-admin>，/admin，静态托管 /static，数据走 /api/admin/*）
          │
       Axum HTTP
          │
     PostgreSQL（顺序版本化 SQL 迁移）
          │
    Media metadata ──→ Filesystem media
```

- Axum（`yukilog-server`）是唯一处理 HTTP 的应用进程；SMTP worker（`yukilog-mailer`）是独立的后台投递进程，通过 PostgreSQL 原生 `LISTEN / NOTIFY`（`yukilog_admin_events` 频道）将邮件蓄水展开、投递完成/失败与通知邮件状态变更实时桥接至 `yukilog-server` 的管理端 SSE 总线。
- 公开页面双形态：人类访客拿到由 Rust 后端直出的 `<yukilog-app>` 纯原生 SPA 壳（`backend/src/site/gateway.rs` 按 `?ssr=1/0`、`yukilog_view` 显式偏好 Cookie 与爬虫 UA 分流），爬虫和无 JS 环境拿到 Askama SSR 书简版完整 HTML；SSR 保留为 SEO 与降级通道。
- 管理后台 `/admin` 由 Rust 后端直出 `<yukilog-admin>` 纯原生壳并动态注入真实站点头像 favicon；公开站与管理端共享同一套 `hanakoi/shared/` 设计 Token、静态 SVG 图标与 `<yukilog-*>` Web Components 组件库。
- PostgreSQL 是持久业务数据的唯一事实来源；无 Redis，限流采用进程内 + Nginx 双层。
- 媒体文件保存在发布目录之外，数据库只保存元数据与引用。

## 代码组织

仓库按三端分离组织为顶级目录：

- `backend/`：Rust 后端（Axum HTTP API、Askama `?ssr=1` 书简版、`yukilog-admin` / `yukilog-mailer` CLI）；
- `database/`：顺序版本化 PostgreSQL SQL 迁移（`migrations/000_base.sql`、`001_*.sql`、`002_*.sql`……）与迁移执行器 `yukilog-migration` 及纯 `psql` 脚本 `database/scripts/migrate.sh`；
- `hanakoi/`：纯原生零构建前端（HTML + CSS + 原生 ES Modules JS + `<yukilog-*>` Web Components；内部分为 `shared/`、`vendor/`、`public/`、`admin/`）；
- `lianmarkup/`：上游 `../LianMarkup` 只读同步副本（Rust 解析器 crate + 通过 `ops/sync-lianmarkup.sh` 同步至 `hanakoi/shared/lianmarkup/` 与 `hanakoi/vendor/`）；
- `ops/`：本地隔离开发脚本（`dev-local.sh`）、零 Node 发布打包（`build-release.sh`）、云端一键安装/平滑更新（`deploy-from-git.sh`）、原子发布与回滚（`yukilog-deploy`）、备份恢复与 nspawn 隔离演练。

`backend/src/` 的 API 链路严格按 **`Handler (http) → Service → Repo → Entities (ORM)`** 单向分层（辅以 `domain/` 强类型枚举与值对象，全部 HTTP Handler 收拢在 `http/` 下，严格零直接 SeaORM/SQL 调用、零事务操作、零跨层 `repo::` 引用；`ops/` 仅承载零 HTTP 的后台基础设施并仅依赖 `domain/`、`repo/` 与 `service/`）：

- 根部：`main.rs` / `lib.rs` / `config.rs` / `error.rs` / `database.rs`；
- `entities/`：标准 SeaORM 一表一文件实体映射（21 个表文件 + `prelude.rs` + 薄 `mod.rs`，与 `database/migrations/` 严格一致）；
- `domain/`：领域强类型枚举（`ContentStatus` / `CommentStatus` / `SubscriberStatus` / `DeliveryKind` / `DeliveryStatus` / `NotificationFrequency` / `ArticleSort`）、站点配置模型与零依赖 Front Matter 解析器；
- `repo/`：纯数据访问层（14 个模块，含邮件队列/通知认领与状态流转 SQL），所有函数接收 `&impl ConnectionTrait` 以自由参与事务；
- `service/`：细腰核心业务层（17 个模块，含 `media`、`feed`、`seo`、`markup`、`interactions`、`friend_health`、`search_snippet`，以及按域拆分的 `public_read/{mod,dto,site,articles,series,dynamics,search}.rs`），零 HTTP 依赖；
- `http/`：全站统一 HTTP 边界层——`routes/{mod,site,public,admin}.rs`（三域路由装配）、`guard.rs`（Session/CSRF/Origin/登录限流）、`rate_limit.rs`（访客限流与真实 IP）、`health.rs`、`admin/{auth,overview,settings,taxonomy,series,articles,dynamics,comments,friend_links,media,notifications,subscriptions,events}.rs`、`public/{read,interactions,forms,subscriptions,feed,seo}.rs`；
- `ops/`：纯后台基础设施（零 HTTP Handler）——`events.rs`（进程内 `AdminEventBus` + 跨进程 PostgreSQL `LISTEN / NOTIFY` 断线自愈桥接）、`media/{mod,storage,variants,fetch,scan}.rs`（磁盘存储、变体生成、SSRF 校验与外链扫描）、`mail/{mod,smtp,templates,worker}.rs`（SMTP 传输、模板与投递 Worker，零裸 SQL，状态提交后发 `pg_notify`）；
- `markup/`：LianMarkup（`.ly`）正文渲染（含 syntect 代码高亮、ammonia 白名单）与 User-Agent 短标签解析；
- `site/`：公开 `?ssr=1` 书简版（薄 `mod.rs` + `view.rs` / `format.rs` / `page.rs` / `loader.rs` / `components.rs` / `home.rs` / `lists.rs` / `article.rs` / `series.rs`）与分流网关 `gateway.rs`（动态注入站点标题、描述与 favicon，零 manifest 直出纯原生壳）。

## 核心工程纪律

1. 仓库根目录彻底零 Node.js、零前端打包产物，前端修改直接刷新浏览器即可生效。
2. HTTP DTO、领域模型和数据库模型相互分离，写接口使用 `#[serde(deny_unknown_fields)]` 严格校验。
3. 数据库结构演化只能通过 `database/migrations/` 新增顺序编号 SQL 文件完成，冻结历史版本并用 SHA-256 校验。
4. 发布文章或动态时，同一事务直接生成订阅投递任务；RSS 直接读取已发布内容，邮件发送失败不能回滚内容发布。
5. 配置值严格受白名单校验，不存任意可执行脚本或动态 CSS。
6. 评论邮箱按表单声明公开；订阅邮箱和会话信息始终私密。

## 发布边界

生产环境使用 Nginx、systemd 和版本目录（`/var/www/yukilog/releases/<ver>` + `/var/www/yukilog/current` 原子软链接）。Nginx 直接高速分发 `/static/`（`current/hanakoi/`）与 `/media/`，其余路由统一代理至 `127.0.0.1:3000`。
