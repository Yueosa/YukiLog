# 架构边界

YukiLog 是一个模块化单体，不拆分微服务。

## 运行形态

```text
Browser
  ├─ Lit 访客 SPA（人类 UA，数据走 /api/public/*）
  ├─ Rust SSR HTML（爬虫 UA 与 ?ssr=1）
  ├─ Lit Web Components
  └─ Admin Lit SPA
          │
       Axum /api
          │
     PostgreSQL
          │
    Media metadata
          │
    Filesystem media
```

- Axum 是唯一处理 HTTP 的应用进程；SMTP worker 是独立的后台投递进程。
- 公开页面双形态：人类访客得到 `yuki-app` SPA 壳（`site/gateway.rs` 按 UA 与
  `?ssr=1` 分流），爬虫和无 JS 环境得到 Askama SSR 完整 HTML；SSR 保留为 SEO
  与降级通道。
- 管理后台使用 Lit SPA，但复用同一套 API 和 Web Components。
- PostgreSQL 是持久业务数据的唯一事实来源。
- 初始系统不依赖 Redis；确实出现跨进程短期状态需求时再引入。
- 媒体文件保存在发布目录之外，数据库只保存元数据与引用。

## 代码组织

仓库按三端分离组织为顶级目录：

- `backend/`：Rust 后端（Axum HTTP API、Askama `?ssr=1` 书简版、`yukilog-admin` / `yukilog-mailer` CLI）；
- `database/`：顺序版本化 PostgreSQL SQL 迁移（`migrations/000_base.sql`、`001_*.sql`……）与迁移执行器；
- `hanakoi/`：纯原生零构建前端（建设中，完成后取代过渡期的 `web/`）；
- `lianmarkup/`：上游 `../LianMarkup` 只读同步副本；
- `ops/`：本地隔离开发脚本、构建发布与部署运维脚本。

`backend/src/` 严格按 **`Handler / Site → Service → Repo → Entities (ORM)`** 单向分层（辅以 `domain/` 强类型枚举与值对象，彻底消除魔法字符串，Handler 层零直接 SeaORM/SQL 调用与事务操作）：

- 根部：`main.rs`/`lib.rs`/`config.rs`/`error.rs`/`database.rs`；
- `entities/`：SeaORM 实体映射（与 `database/migrations/` 严格一致）；
- `domain/`：领域强类型枚举（`ContentStatus`/`CommentStatus`/`SubscriberStatus`/`DeliveryKind`/`DeliveryStatus`/`NotificationFrequency`/`ArticleSort`）、站点配置模型与零依赖 Front Matter 解析器；
- `repo/`：纯数据访问层（`articles`/`auth`/`categories`/`comments`/`deliveries`/`dynamics`/`friend_links`/`media`/`notifications`/`overview`/`public_query`/`series`/`settings`/`subscriptions`/`tags`），所有函数接收 `&impl ConnectionTrait` 以自由参与事务；
- `service/`：细腰核心业务层（对应各域用例编排、规则校验、事务边界与 `feed`/`seo`/`markup`/`interactions`/`public_read`），零 HTTP 依赖；
- `http/`、`auth.rs`、`content/`、`ops/`：薄 HTTP Handler 边界（鉴权、Origin/CSRF、限流、参数提取、调用 Service 并组装响应）及后台 SMTP worker（`ops/mail.rs`）；
- `markup/`：LianMarkup(`.ly`) 正文渲染（含 syntect 代码高亮、ammonia 白名单）与 User-Agent 短标签解析；
- `site/`：公开 `?ssr=1` 书简版与分流网关——`gateway.rs` 按 `?ssr=1/0`、`yukilog_view` 显式偏好 Cookie 与爬虫 UA 分流，支持零构建 `hanakoi/` 静态入口直出（过渡期兼容旧 manifest），并动态注入站点标题与 favicon。

## 新代码规则

1. 仓库根目录只包含新系统，不引用历史源码、构建产物或运行配置。
2. HTTP DTO、领域模型和数据库模型相互分离。
3. 数据库修改只能由 SeaORM migration 完成。
4. 发布文章或动态时，同一事务直接生成订阅投递任务；不预建通用事件系统。
5. RSS 直接读取已发布内容；邮件发送失败不能回滚内容发布。
6. 配置值只能落在受校验的字段白名单内，不能存任意可执行代码。
7. 评论邮箱按表单声明公开；订阅邮箱和会话信息始终私密。

## 发布边界

生产环境使用 nginx、systemd 和版本目录。代码、配置、媒体、数据库备份分别存放；切换版本使用原子软链接，不在发布目录保存可变数据。
