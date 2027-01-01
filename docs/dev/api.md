# 公开与管理 REST API 契约

本文档依据 [`backend/src/http/routes/public.rs`](../../backend/src/http/routes/public.rs)、[`backend/src/http/routes/admin.rs`](../../backend/src/http/routes/admin.rs) 与 [`backend/src/http/routes/site.rs`](../../backend/src/http/routes/site.rs) 整理。所有请求/响应线格式字段均集中定义于 `backend/src/http/dto/`。

---

## 一、通用约定与鉴权安全规则

- **统一错误格式**：非 `2xx` JSON 响应统一返回 `{ "code": "<machine_code>", "message": "<中文说明>" }`（详见 `backend/src/error.rs`）。常见状态码：`400`（参数/枚举无效）、`401`（未登录）、`403`（Origin 或 CSRF 失败）、`404`（资源不存在）、`409`（唯一冲突或媒体仍被引用）、`413`（超体积上限）、`415`（媒体类型不支持）、`422`（业务或外键校验失败）、`429`（触发限流）、`503`（功能未开启或数据库不可用）。
- **管理端读接口**：需要有效 `HttpOnly` Session Cookie（HTTPS 生产为 `__Host-yukilog_session`，本机 HTTP 为 `yukilog_session`）。
- **管理端写接口（`POST` / `PUT` / `PATCH` / `DELETE`）**：除登录接口仅校验 `Origin` + 登录限流外，其余写接口一律由 `guard::authorize_write` 强制校验：
  1. 有效 Session Cookie；
  2. 请求头 `Origin` 精确等于 `YUKILOG_PUBLIC_ORIGIN`；
  3. 请求头 `X-CSRF-Token` 与 CSRF Cookie（`__Host-yukilog_csrf` / `yukilog_csrf`）恒定时间相等且哈希匹配服务端会话。
- **默认请求体限制**：全局默认 `256 KiB`；评论 multipart 上限 `8 MiB`；管理端媒体上传上限 `200 MiB + 1 MiB`。

---

## 二、站点页面、静态资产与健康检查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health/live` | 存活探针（不连库） |
| `GET` | `/health/ready` | 就绪探针（执行数据库 `ping`） |
| `GET` | `/`、`/articles`、`/articles/{slug}`、`/dynamics`、`/dynamics/{id}`、`/series`、`/series/{slug}`、`/friends`、`/search`、`/arcade`、`/404` | 页面分流网关：按 `?ssr=`、`yukilog_view` Cookie、`Save-Data: on` 与爬虫/无 JS 浏览器 UA 返回沉浸版 SPA 壳（含 `<noscript>` 自动跳转与脚本失败兜底）或 Askama 书简版；未知路径返回真实 HTTP `404` |
| `GET` | `/favicon.ico` | 临时重定向至站点头像（本地优先，外链回退） |
| `GET` | `/admin`、`/admin/` | 管理后台零构建 HTML 入口壳（动态注入站点标题与 favicon） |
| `GET` | `/static/*` | 纯原生前端静态目录（`YUKILOG_WEB_DIR`） |
| `GET` | `/media/*` | 持久化媒体公开目录（支持 `Range` / `HEAD`，1 年 `immutable`） |

---

## 三、公开只读 API、RSS / SEO 与电玩厅

### 1. RSS 与 SEO

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/feed.xml` | 全站综合 RSS 2.0 |
| `GET` | `/feeds/articles.xml` | 文章频道 RSS |
| `GET` | `/feeds/dynamics.xml` | 动态频道 RSS |
| `GET` | `/feeds/series.xml` | 全部系列更新 RSS |
| `GET` | `/feeds/series/{slug}` | 指定系列 RSS |
| `GET` | `/sitemap.xml` | 站点地图 XML |
| `GET` | `/robots.txt` | 爬虫协议 |

### 2. 公开只读 JSON API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/public/site` | 站点公开元信息、主题设置、导航与社交链接 |
| `GET` | `/api/public/viewer` | 当前访客态（未登录返回 `200` 访客对象，已登录管理员附带站长标识用于预填评论身份） |
| `GET` | `/api/public/avatar` | 评论者域名 Favicon / 头像代理查询 |
| `GET` | `/api/public/articles` | 已发布文章分页列表（支持分类、标签、排序 `featured`/`popular`/`recent`） |
| `GET` | `/api/public/articles/{slug}` | 文章详情、目录、旁注、系列上下章与关联文章 |
| `GET` | `/api/public/articles/{slug}/comments` | 文章公开评论树 |
| `GET` | `/api/public/dynamics` | 已发布动态分页列表 |
| `GET` | `/api/public/dynamics/{id}/comments` | 动态公开评论树 |
| `GET` | `/api/public/friends` | 公开友链列表与特别同行者配置 |
| `GET` | `/api/public/series` | 含已发布文章的非空系列列表 |
| `GET` | `/api/public/series/{slug}` | 系列详情、章节大纲与篇目列表 |
| `GET` | `/api/public/pulse` | 站点近期活跃脉搏/统计摘要 |
| `GET` | `/api/public/search` | 全站搜索（**仅搜已发布文章/系列/动态，严禁搜评论与友链**） |
| `GET` | `/api/public/search/facets` | 搜索筛选分面（分类、标签、系列、年份） |
| `GET` | `/api/public/arcade/games` | 电玩厅已上架游戏目录、模式定义与玩法说明 HTML |
| `GET` / `POST` | `/api/public/arcade/{game}/scores` | 查询指定游戏/变体排行榜；提交成绩（同玩家择优保留最高分，带服务端插件校验与限流） |

---

## 四、访客互动、无 JS 表单与邮件订阅

### 1. 访客互动 JSON API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/friend-link-applications` | 提交友链申请（限流保护） |
| `GET` / `POST` | `/api/articles/{id}/comments` | 读取或发表文章评论（支持 JSON 或 `multipart/form-data` 最多 3 张附件，上限 `8 MiB`） |
| `GET` / `POST` | `/api/dynamics/{id}/comments` | 读取或发表动态评论（同上） |
| `POST` | `/api/articles/{id}/view` | 记录文章阅读（防刷冷却） |
| `GET` | `/api/articles/{id}/metrics` | 获取文章阅读与点赞数及当前访客点赞态 |
| `PUT` / `DELETE` | `/api/articles/{id}/like` | 文章点赞 / 取消点赞（幂等） |
| `GET` | `/api/dynamics/{id}/metrics` | 获取动态点赞数及当前访客点赞态 |
| `POST` / `DELETE` | `/api/dynamics/{id}/like` | 动态点赞 / 取消点赞（幂等） |

### 2. 无 JS 书简版表单回退（`303 See Other` 回跳）

- `POST /articles/{slug}/comments`、`POST /articles/{slug}/like`
- `POST /dynamics/{id}/comments`、`POST /dynamics/{id}/like`
- `POST /friends/apply`

### 3. 邮件订阅公开路由

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/subscriptions` | JSON 提交订阅或偏好变更申请（邮件未开启返回 `503`；不泄露邮箱是否已订阅） |
| `POST` | `/subscriptions` | 书简版 HTML 表单提交订阅 |
| `GET` | `/subscriptions/confirm/{token}` | 验证 HMAC 确认令牌，激活订阅或使暂存的频道偏好变更原子生效 |
| `POST` | `/api/subscriptions/unsubscribe` | JSON 一键退订 |
| `GET` / `POST` | `/subscriptions/unsubscribe/{token}` | `GET` 展示退订确认页，`POST` 执行退订（同时兼容 RFC 8058 One-Click） |

---

## 五、管理后台 API（`/api/admin/*`）

### 1. 认证、概览、设置与 SSE 事件流

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/admin/auth/login` | 管理员登录（校验 `Origin` + 15 分钟 10 次防爆破，签发 Session + CSRF Cookie） |
| `GET` | `/api/admin/auth/session` | 查询当前登录态与账号信息 |
| `POST` | `/api/admin/auth/logout` | 吊销当前会话并清理 Cookie |
| `PUT` | `/api/admin/auth/password` | 修改密码（验证旧密码并同事务吊销该账号全部会话） |
| `GET` | `/api/admin/overview` | 后台仪表盘概览、待办与统计 |
| `GET` / `PUT` | `/api/admin/settings` | 读取与更新全站站点设置（含头像、刊头、首屏背景与社交链接） |
| `GET` | `/api/admin/events` | 管理台 SSE 实时事件流（`event: ready` / `event: admin_event` / `event: auth_expired`，20s 心跳、60s 会话复检与登出/改密即时吊销，禁用代理缓冲） |

### 2. 内容创作（分类、标签、系列、文章、动态）

| 模块 | 方法与路径 | 说明 |
| --- | --- | --- |
| 分类 | `GET / POST /api/admin/categories`<br>`PUT / DELETE /api/admin/categories/{id}`<br>`POST /api/admin/categories/{id}/migrate` | 分类 CRUD 与原子事务批量迁移文章至目标分类 |
| 标签 | `GET / POST /api/admin/tags`<br>`PUT / DELETE /api/admin/tags/{id}`<br>`POST /api/admin/tags/{id}/merge`<br>`POST /api/admin/tags/clean-unused` | 标签 CRUD、合并标签与清理未引用孤立标签 |
| 系列 | `GET / POST /api/admin/series`<br>`PATCH / DELETE /api/admin/series/{id}`<br>`GET / PUT /api/admin/series/{id}/chapters` | 系列 CRUD 与章节/篇目大纲拖拽编排原子更新 |
| 文章 | `POST /api/admin/markup-preview`<br>`GET / POST /api/admin/articles`<br>`GET / PUT / DELETE /api/admin/articles/{id}`<br>`POST /api/admin/articles/{id}/publish`<br>`POST /api/admin/articles/{id}/withdraw`<br>`PUT /api/admin/articles/{id}/featured` | `.ly` 实时渲染与检查预览、文章 CRUD、发布/撤回草稿（联动推送蓄水池）与精选切换 |
| 动态 | `GET / POST /api/admin/dynamics`<br>`GET / PUT / DELETE /api/admin/dynamics/{id}`<br>`POST /api/admin/dynamics/{id}/publish`<br>`POST /api/admin/dynamics/{id}/withdraw` | 动态 CRUD、发布与撤回草稿（联动推送蓄水池） |

### 3. 互动治理（评论、友链、电玩厅）

| 模块 | 方法与路径 | 说明 |
| --- | --- | --- |
| 评论 | `GET /api/admin/comments`<br>`POST /api/admin/comments/batch`<br>`PUT / DELETE /api/admin/comments/{id}`<br>`POST /api/admin/comments/{id}/reply` | 评论筛选列表、批量审核/删除、单条状态更新/删除（级联清理附件文件）、站长本人就地回复（`is_owner = true` 并触发回复邮件） |
| 友链 | `GET / POST /api/admin/friend-links`<br>`PUT / DELETE /api/admin/friend-links/{id}`<br>`POST /api/admin/friend-links/{id}/check`<br>`POST /api/admin/friend-links/{id}/reject` | 友链 CRUD、手动立即健康探测、带可选原因退回申请并按规则异步发信 |
| 电玩厅 | `GET /api/admin/arcade/games`<br>`PUT /api/admin/arcade/games/{game}`<br>`POST /api/admin/arcade/games/{game}/clear-scores`<br>`GET /api/admin/arcade/scores`<br>`POST /api/admin/arcade/scores/batch-delete`<br>`DELETE /api/admin/arcade/scores/{id}` | 游戏上下架/排序/LianMarkup 玩法指南更新、按游戏清榜、分页检索成绩、单条与批量删除成绩 |

### 4. 媒体资产

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/media` | 媒体库列表（附带 `similar_peers` 待复核疑似重复与 `confirmed_peers` 同图分组） |
| `POST` | `/api/admin/media` | multipart 流式上传（`file` 字段，上限 `200 MiB + 1 MiB`，支持 SHA-256 秒传去重与相似图提示） |
| `POST` | `/api/admin/media/fetch-url` | 防 SSRF 远端拉取图片/媒体并入库 |
| `PUT` | `/api/admin/media/duplicate-review` | 人工裁决相似图对（`ignored` / `confirmed` / `clear`） |
| `GET` | `/api/admin/media/external-refs` | 扫描文章与动态正文中引用的外部图片链接位置 |
| `PATCH` / `DELETE` | `/api/admin/media/{id}` | 重命名原始文件名；引用保护删除（被引用返回 `409` 及引用清单，未引用则删库并清理磁盘原图与变体） |

### 5. 订阅、推送蓄水池与邮件中心 V2

| 模块 | 方法与路径 | 说明 |
| --- | --- | --- |
| 订阅与单行投递 | `GET /api/admin/subscribers`<br>`DELETE /api/admin/subscribers/{id}`<br>`GET /api/admin/deliveries`<br>`POST /api/admin/deliveries/{id}/retry`<br>`POST /api/admin/deliveries/{id}/cancel` | 订阅者列表与移除、历史投递明细查询与单行重试/取消 |
| 推送蓄水池 | `GET / POST /api/admin/dispatches`<br>`GET /api/admin/dispatches/preview`<br>`GET /api/admin/dispatches/deliveries`<br>`POST /api/admin/dispatches/{id}/send-now`<br>`POST /api/admin/dispatches/{id}/cancel`<br>`POST /api/admin/dispatches/{id}/retry-failed` | SQL 下推聚合批次分页与双维统计、创建/覆盖更新推送、发前受众与倒计时预览、展开批次收件人明细、立即发出/取消/批量重试失败 |
| 邮件中心 V2 | `GET /api/admin/mail/overview`<br>`PUT /api/admin/mail/rules/{event_key}`<br>`GET /api/admin/mail/templates`<br>`PUT /api/admin/mail/templates/{key}`<br>`POST /api/admin/mail/templates/{key}/reset`<br>`POST /api/admin/mail/templates/{key}/preview`<br>`POST /api/admin/mail/templates/{key}/test`<br>`GET /api/admin/mail/outbox`<br>`POST /api/admin/mail/outbox/{id}/retry`<br>`POST /api/admin/mail/outbox/{id}/cancel` | 邮件总览（SMTP 状态 + 队列计数 + 规则概览）、开关访客/友链规则、动态模板列表/保存/恢复默认/样例渲染预览、入队测试邮件、统一发件箱筛选分页与重试/取消（重试 `uncertain` 须显式确认） |

### 6. 站内通知与系统监控

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/notifications` | 站内通知分页与搜索列表 |
| `POST` | `/api/admin/notifications/read-all` | 全部标为已读 |
| `POST` | `/api/admin/notifications/{id}/read` | 单条标为已读 |
| `POST` | `/api/admin/notifications/{id}/email-retry` | 重试该站内通知关联的站长提醒邮件 |
| `POST` | `/api/admin/notifications/{id}/email-cancel` | 取消待发的站长提醒邮件 |
| `GET` / `PUT` | `/api/admin/notification-settings` | 读取与保存站长通知邮箱、分类开关及汇总频率（`immediate` / `hourly` / `daily`） |
| `GET` | `/api/admin/system/status` | 实时系统遥测（CPU/内存/磁盘/数据库/流量/后台服务状态） |
| `POST` | `/api/admin/system/check-alerts` | 立即执行一次系统健康预警巡检 |
| `PUT` | `/api/admin/system/thresholds` | 更新系统预警阈值 |
