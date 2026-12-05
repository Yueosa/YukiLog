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

- Axum（`yukilog-server`）是唯一处理 HTTP 的应用进程；SMTP worker（`yukilog-mailer`）是独立的后台投递进程。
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

`backend/src/` 的 API 链路严格按 **`Handler (content/http) → Service → Repo → Entities (ORM)`** 单向分层（辅以 `domain/` 强类型枚举与值对象，API Handler 层零直接 SeaORM/SQL 调用、零事务操作、零跨层 `repo::` 引用；`ops/` 基础设施仅依赖 `domain/`、`repo/` 与 `service/`，不反向依赖 `content/`）：

- 根部：`main.rs` / `lib.rs` / `config.rs` / `error.rs` / `database.rs`；
- `entities/`：SeaORM 实体映射（与 `database/migrations/` 严格一致）；
- `domain/`：领域强类型枚举（`ContentStatus` / `CommentStatus` / `SubscriberStatus` / `DeliveryKind` / `DeliveryStatus` / `NotificationFrequency` / `ArticleSort`）、站点配置模型与零依赖 Front Matter 解析器；
- `repo/`：纯数据访问层（14 个模块），所有函数接收 `&impl ConnectionTrait` 以自由参与事务；
- `service/`：细腰核心业务层（16 个模块，含 `feed`/`seo`/`markup`/`interactions`/`public_read`/`friend_health`/`search_snippet`），零 HTTP 依赖；
- `http/`、`auth.rs`、`content/`、`ops/`：薄 HTTP Handler 边界（鉴权、Origin/CSRF、限流、参数提取、调用 Service 并组装响应）及后台 SMTP worker / 媒体操作 / 管理台 SSE 事件总线（`ops/events.rs`，`GET /api/admin/events`）；
- `markup/`：LianMarkup（`.ly`）正文渲染（含 syntect 代码高亮、ammonia 白名单）与 User-Agent 短标签解析；
- `site/`：公开 `?ssr=1` 书简版（只读渲染，保留部分直接 `entities/` 只读查询待后续按需收口至 `repo::public_query`）与分流网关 `gateway.rs`（动态注入站点标题、描述与 favicon，零 manifest 直出纯原生壳）。

## 核心工程纪律

1. 仓库根目录彻底零 Node.js、零前端打包产物，前端修改直接刷新浏览器即可生效。
2. HTTP DTO、领域模型和数据库模型相互分离，写接口使用 `#[serde(deny_unknown_fields)]` 严格校验。
3. 数据库结构演化只能通过 `database/migrations/` 新增顺序编号 SQL 文件完成，冻结历史版本并用 SHA-256 校验。
4. 发布文章或动态时，同一事务直接生成订阅投递任务；RSS 直接读取已发布内容，邮件发送失败不能回滚内容发布。
5. 配置值严格受白名单校验，不存任意可执行脚本或动态 CSS。
6. 评论邮箱按表单声明公开；订阅邮箱和会话信息始终私密。

## 发布边界

生产环境使用 Nginx、systemd 和版本目录（`/var/www/yukilog/releases/<ver>` + `/var/www/yukilog/current` 原子软链接）。Nginx 直接高速分发 `/static/`（`current/hanakoi/`）与 `/media/`，其余路由统一代理至 `127.0.0.1:3000`。
