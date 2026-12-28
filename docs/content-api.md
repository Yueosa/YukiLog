# 内容与互动 API

所有 `/api/admin/*` 写接口都要求管理员 Session、匹配
`YUKILOG_PUBLIC_ORIGIN` 的 `Origin`，以及与 CSRF Cookie 相同的
`X-CSRF-Token`。

## 管理端

- `/api/admin/categories`：分类列表与创建；
- `/api/admin/categories/{id}`：分类修改与删除；
- `POST /api/admin/categories/{id}/migrate`：单事务原子将该分类下全部文章迁往 `target_category_id`，返回 `{ moved_count }`；
- `/api/admin/tags`、`/api/admin/tags/{id}`：标签 CRUD；
- `POST /api/admin/tags/{id}/merge`：单事务原子将原标签合并至 `target_tag_id`（自动去重并删除原标签），返回 `{ moved_count }`；
- `POST /api/admin/tags/clean-unused`：原子删除全部未被引用的闲置标签，返回 `{ deleted_count }`；
- `/api/admin/series`（GET 列表 / POST 创建）、`/api/admin/series/{id}`
  （PATCH 修改 / DELETE 删除；注意系列用的是 PATCH，与分类标签的 PUT 不同）：
  系列 CRUD，写请求体 `{ name, slug, description | null, cover_media_id | null
  （兼容 camelCase 别名 coverMediaId）, featured }`，未知字段直接 422；`featured`
  布尔映射到 `featured_at`（置精选时保留原时间戳，取消则清空）；slug/name 冲突
  由数据库唯一约束返回 409；删除系列后其文章的 `series_id` 自动置 NULL；列表与
  单条响应带 `chapter_count`（该系列全部文章数，含草稿）；
- `PUT /api/admin/series/{id}/chapters`：整组替换系列章节（单事务）。请求体
  `{ chapters: [{ article_id, series_order, series_title | null }], remove: [uuid] }`：
  先把本系列全部序号清空（避开 `(series_id, series_order)` 部分唯一索引的中间态
  冲突），再按新序落盘；`remove` 中的文章系列三列置 NULL。序号必须非负且不重复，
  文章不存在或与 remove 相交均 422；响应同系列单条（带最新 `chapter_count`）；
- `/api/admin/articles`、`/api/admin/articles/{id}`：文章 CRUD；写请求体严格校验
  字段名（未知字段直接 422，不再静默丢弃），封面字段接受 `cover_media_id`，
  并兼容 camelCase 别名 `coverMediaId`；文章写请求体另接受可选
  `series_id`（可传 null 清空）、`series_order`（≥0，同系列内唯一）、
  `series_title`（去空白后为空存 null）——三者均兼容 camelCase 别名
  `seriesId`/`seriesOrder`/`seriesTitle`，以及可选 `published_at`（alias `publishedAt`，已发布文章支持微调发布时间），`series_id` 必须指向存在的系列，
  否则 422；文章响应带同名字段以及批量加载的 `view_count`、`like_count` 指标；
- `/api/admin/articles/{id}/publish|withdraw`：发布与撤回；
- `PUT /api/admin/articles/{id}/featured`：设置或取消精选，请求体
  `{ "featured": true|false }`，响应中的文章带 `featured_at`；撤回文章会同时清空精选；
- `/api/admin/dynamics`、`/api/admin/dynamics/{id}`：动态 CRUD；创建动态时在事务中生成 RFC 4122 v4 UUID 并校验前 8 位十六进制短 ID 不与现有动态碰撞，响应额外返回 `short_id`；
- `/api/admin/dynamics/{id}/publish|withdraw`：发布与撤回；
- `/api/admin/comments`、`/api/admin/comments/{id}`：审核与删除；状态只接受
  `pending` / `visible` / `hidden`，非法值返回 `400`；列表与状态更新响应含
  `parent_id`（楼中楼父评论）、`email`、`website`、`user_agent` 与可选 `images: [{ url, thumb_url, media_type, width, height }]`（评论表不存
  IP，无从返回）；删除评论同步清理关联评论附图磁盘文件；
- `/api/admin/friend-links`、`/api/admin/friend-links/{id}`：友链 CRUD（支持 `is_special_bond` 布尔标记并在开启时事务内互斥清空旧人选；响应包含 `is_special_bond` 与健康巡检状态字段 `next_check_at`、`last_checked_at`、`last_check_status`、`last_check_error`、`consecutive_failures`、`auto_hidden`）；
- `POST /api/admin/friend-links/{id}/reject`：拒审并移除友链申请，接受可选 JSON `{ reason?: string, send_email?: bool }`；若开启发信、存在 `application_email` 且发信通道启用，则向申请者发送礼貌拒审邮件（SMTP 异常不阻断删除），返回 `{ deleted, email_sent, email_error }`；
- `POST /api/admin/friend-links/{id}/check`：立即执行一次单条友链可达性探测（复用公网 IP 防 SSRF 校验，并按连续失败 3 次自动隐藏 / 恢复自动上架规则更新状态与站内通知）；
- `GET /api/admin/media`：媒体选择列表（含 `origin`（`upload`/`fetched`）、
  `source_url`、`perceptual_hash`、`similar_peers`（后端多维视觉指纹算出的高度相似媒体引
  用列表，无相似项时省略）与 `card_url`/`thumb_url` 变体地址，无变体为 `null`）；
- `POST /api/admin/media` 与 `POST /api/admin/media/fetch-url`：上传或拉取外链图片入库，
  响应在 `MediaDto` 基础上额外附带 `duplicated`（是否命中 SHA-256 精确去重复用旧图）与
  `similar_media`（视觉高度相似的已有媒体列表，含 `distance` 与 `similarity` 百分比）。
  外链拉取带完整 SSRF 防护（仅 `http(s)`、禁止 URL 凭据、逐跳解析并拒绝内网/保留 IP、最多 3 跳、15MB 上限、魔数探测）；
- `GET /api/admin/media/external-refs`：实时扫描文章/动态正文的
  `![alt](http...)` 外链图片，按 URL 归组返回 `usages`（kind/id/label）；
- `PUT /api/admin/media/duplicate-review`：对一对媒体设置或清除人工重复裁决（`{ media_a_id, media_b_id, decision: "confirmed" | "ignored" | "clear" }`），用于标记「非重复」永久忽略或「确认同图」归入同图多版本分组；
- `PATCH /api/admin/media/{id}`：重命名媒体显示名（请求体 `{ "original_name": "..." }`，自动清理首尾空白与路径/控制字符并校验 1–255 字符；只更新 `original_name`，不改动磁盘存储键与公开访问 URL，不影响任何正文或封面引用）；
- `DELETE /api/admin/media/{id}`：删除媒体记录并尝试删除磁盘文件。仍被引用时
  返回 `409` 与 `references` 引用清单（文章封面 `article_cover`、系列封面
  `series_cover`、动态配图 `dynamic_media`、站点头像 `site_avatar`、刊头背景
  `site_masthead`、首屏背景 `site_hero`、友链头像 `friend_link_avatar`、文章正文
  `article_body` 与动态正文 `dynamic_body`）；
- `GET|PUT /api/admin/settings`：站点资料、主题 Token 与页面外壳；站点资料另含
  `avatarExternalUrl`（可选外部头像 URL，仅 `http(s)` 且不超过 512 字符，本地头像
  为空时作为公开头像与 favicon 回退）、`mastheadMediaId`（可选刊头背景图片，
  校验媒体存在且为 `image/*`）、`heroBackgroundMediaIds`（首屏背景轮换图
  UUID 数组，最多 12 张，每个 id 必须是存在的 `image/*` 媒体）与
  `heroQuote`（可选首屏语录，不超过 120 字）；
- `GET /api/admin/layouts`、`GET|PUT /api/admin/layouts/{page_key}`：页面布局；
- `GET /api/admin/subscribers`：全量订阅者列表（已解除旧 500 条截断；每项附带 SQL 统计的 `delivery_count` 与是否存在待确认偏好变更的 `has_pending_change`）；
- `DELETE /api/admin/subscribers/{id}`：硬删除订阅者，其投递记录随外键级联删除；
- `GET /api/admin/overview`：仪表盘聚合——`counts`（文章总数/已发布、动态、待审
  评论、媒体、活跃订阅、失败投递、当前管理员未读通知）、`totals`（总浏览、文章
  与动态合计点赞）、`top_viewed` / `top_liked_articles`（各 TOP5，含
  id/title/slug/value）、`top_liked_dynamics`（TOP5，含 id/正文前 40 字
  excerpt/like_count）、`recent_comments`（最近 5 条，正文前 80 字 excerpt，
  `target_title` 为文章标题或动态前 40 字）、`recent_notifications`（最近 5 条）；
- `GET /api/admin/dispatches`：聚合推送批次分页列表与全局双维统计（支持 `page`、`page_size`、`channel=article|series|dynamic|confirm|reply|all`、`action=created|updated|all`、`status=pending|sent|problem|cancelled|all` 与关键词 `q`，聚合 `dispatch_events` 批次、历史 `article_published`/`dynamic_published` 批次（历史文章按实时 `series_id` 动态归入 `series`）以及 `confirm_subscription`/`comment_reply` 事务邮件，返回 `{ server_now, items, total, page, page_size, total_pages, stats }`，每项携带 `scheduled_at` / `next_attempt_at` / `remaining_seconds` 供前端零轮询本地精准倒计时）；
- `GET /api/admin/dispatches/preview?target_type=article|series|dynamic&target_id=<uuid>`：预览目标内容的动态归属频道、预计活跃受众数、合并窗口时长、`server_now` 及既有 `pending_dispatch`（含当前 `update_note`、`scheduled_at` 与 `remaining_seconds`）；
- `POST /api/admin/dispatches`：创建或覆盖更新补推批次（`{ target_type, target_id, update_note }`，附言 ≤ 500 字；同目标若已在合并窗口内则直接覆盖原附言并复用同一 `pending` 批次）；
- `GET /api/admin/dispatches/deliveries?batch_key=<key>`：按 `batch_key`（`dispatch:<uuid>` / `legacy:article:<uuid>` / `legacy:dynamic:<uuid>` / `delivery:<uuid>`）按需加载该批次全部收件人投递明细（无 500 条截断）；
- `POST /api/admin/dispatches/{id}/send-now`：逃生舱接口——跳过剩余合并窗口，立即展开该 `pending` 批次至 `email_deliveries`；
- `POST /api/admin/dispatches/{id}/cancel`：取消蓄水中的 `pending` 批次，或取消已展开批次中尚未发出的排队/失败投递；
- `POST /api/admin/dispatches/{id}/retry-failed`：单事务批量重试该批次下全部 `failed` / `uncertain` 投递，返回 `{ retried_count, batch }`；
- `GET /api/admin/deliveries`：全量单条邮件投递列表（已解除旧 500 条截断，响应新增 `dispatch_id` 与 `series_id`）；
- `POST /api/admin/deliveries/{id}/retry|cancel`：重试或取消单条投递。
- `GET /api/admin/notifications`：当前管理员最近 100 条站内消息；
- `POST /api/admin/notifications/{id}/read`、`/api/admin/notifications/read-all`：标记已读；
- `GET|PUT /api/admin/notification-settings`：通知邮箱、类别（含 `notify_on_system_alerts`）与频率；
- `POST /api/admin/notifications/{id}/email-retry|email-cancel`：人工处理通知邮件；
- `GET /api/admin/system/status`：系统运行状态实时快照（宿主机 CPU/负载/内存/Swap/磁盘、应用主进程 RSS/峰值/线程/句柄/运行时长、近 15 分钟流量/429 分类/登录失败/5xx 哨兵统计、核心进程状态、`media_assets`/`comment_media`/数据库/暂存区存储明细、邮件队列健康度、当前预警列表与生效阈值）；
- `POST /api/admin/system/check-alerts`：手动触发一次系统预警巡检并将命中项写入站内通知与邮件队列（同项 24h 冷却去重）；
- `PUT /api/admin/system/thresholds`：保存并持久化 8 项预警阈值配置（`mem_warn_percent`、`app_rss_warn_mb`、`disk_warn_percent`、`pending_cm_images_warn`、`pending_cm_mb_warn`、`rate_limit_15m_warn`、`login_fail_15m_warn`、`server_5xx_15m_warn`，填 `0` 关闭对应告警）；
- `GET /api/admin/arcade/games`：返回全部已注册电玩游戏（含已下架项）的配置、排序权重、LianMarkup 玩法说明源码/渲染 HTML、分模式榜首统计以及全站总记录数与独立玩家数；
- `PUT /api/admin/arcade/games/{game}`：更新指定游戏的上下架状态 `enabled`、排序权重 `sortOrder`（`-999..=999`）与 LianMarkup 玩法说明 `guideSource`（≤ 20000 字，服务端自动安全渲染消毒写入 `guide_html`），并广播 `arcade` SSE 作用域；
- `POST /api/admin/arcade/games/{game}/clear-scores`：清空指定游戏（或可选 `{ variant }` 模式）的全部榜单记录；
- `GET /api/admin/arcade/scores?game=...&variant=...&q=...&sort=newest|score_desc|oldest&page=1&pageSize=15`：分页查询全站游玩/上榜记录（支持按游戏、模式、昵称或 IP 哈希前缀检索，返回真实排名、结构化 `meta` 遥测与脱敏 8 位来源哈希）；
- `DELETE /api/admin/arcade/scores/{id}` 与 `POST /api/admin/arcade/scores/batch-delete`：删除单条或批量删除最多 200 条上榜记录。

文章保存会在事务中锁定文章行并整体替换标签。首次发布内容时，同一事务为符合
偏好的活跃订阅者建立 `email_deliveries`；编辑已发布内容不会再次通知。撤回会
取消尚未发送的任务。

`publish` 接受可选 JSON `{ "published_at": "<RFC 3339>" }`。未来时间表示定时
发布：公开 SSR 与 RSS 在到点前不可见，订阅投递的 `next_attempt_at` 与发布时间
一致，不依赖额外常驻调度器。未提供请求体或时间时立即发布；已公开内容不能直接改回
未来时间，必须先撤回再重新安排。

动态创建/更新请求体另接受可选 `mood`（心情短句，去空白后为空存 `null`，最长
40 字，超长返回 `422`）与可选 `media_ids`（UUID 数组）：缺省或 `null` 表示不改动
现有配图；提供数组则在事务中校验后整体替换配图——最多 9 张、不允许重复、每个
UUID 必须存在于媒体库，数组顺序即 `position` 展示顺序，传 `[]` 即清空配图。动态
响应带 `media` 数组，每项含 `id`、`url`、`original_name`、`media_type`、
`width`、`height`，按 `position` 升序。RSS 动态条目在正文 HTML 后追加第一张
`image/*` 配图的 `<img>`（绝对 URL）。

## 公开内容 API

访客端纯原生沉浸版（`hanakoi/public/`）的只读数据源。全部 GET、无需鉴权、JSON 一律 camelCase。列表与
搜索按 IP 做基础限流（列表 1 次/0.3 秒、搜索 1 次/0.25 秒，叠加 Nginx `yukilog_search` 4r/s，超限返回 429）。错误响应
沿用 `{ code, message }` 形态，时间字段一律 RFC 3339 字符串。

- `GET /api/public/site` → `{ siteTitle, siteDescription, ownerName,
  avatarUrl, mastheadUrl, socialLinks: [{ label, url }], mailEnabled,
  articleCount, dynamicCount, friendCount, totalViews,
  heroBackgrounds: [{ url, position, size }], heroTitle, heroTitleAccent,
  heroQuote | null }`。`avatarUrl` 本地头像媒体优先、为空回退外部头像 URL；
  `articleCount`/`dynamicCount` 只计已发布且到点内容、`friendCount` 只计
  可见友链、`totalViews` 是 `article_metrics.view_count` 合计，四格口径与
  SSR 首页统计卡一致；`heroBackgrounds` 按配置顺序、只含存在的 `image/*`，
  `url` 保持 `/media/...` 相对路径；`position` 为框选焦点（`"x% y%"`，无则
  null），`size` 为可选 background-size 百分比（`"w% h%"` 局部放大，无则
  null）；`heroTitle` / `heroTitleAccent` 为首屏大标题及高亮字符；`heroQuote`
  为首屏语录，为空时前端回退站点说明；
- `GET /api/public/articles?sort=featured|popular|recent&category=<slug>&tag=<slug>&page=N&pageSize=M`：
  默认 `sort=featured`、`page=1`、`pageSize=10`；`pageSize` 上限 20、`page` 上限
  10000；非法 `sort` 返回 422；只返回已发布文章。排序口径与 SSR 一致：featured
  按 `featured_at` 降序（未精选排后）、popular 按 `like_count * 20 + view_count`
  加权、recent 按发布时间倒序 → `{ items: [ArticleItem], page, totalPages, total,
  totalAll, categories: [{ name, slug, count }] }`，
  其中 `totalAll` 为全站已发布公开文章总数，`categories` 为存在公开文章的分类及各自篇数；
  `ArticleItem = { id, slug, title, summary, coverUrl（无则 ""，优先 card
  变体、无变体回退原图）, category:
  { name, slug } | null, tags: [{ name, slug }], publishedAt, views, likes,
  featured }`；`id` 是文章 UUID，写端点（view/metrics/like/comments）按它寻址；
- `GET /api/public/articles/{slug}` → `ArticleItem` 展平后另加 `{ html, headings:
  [{ level, text, id }], notes: [{ anchor, html }], updatedAt, allowComments,
  prev: { slug, title, coverUrl } | null, next: { slug, title, coverUrl } | null,
  series }`；`prev` 是发布时间更晚（较新）的一篇、`next` 是
  更早的一篇（前端按时间轴展示为左侧 `← 上一篇` = `next`、右侧 `下一篇 →` = `prev`，与系列顺序同向）；`series` 为 `null`（不属于系列）或 `{ slug, name, coverUrl | null, order | null, total,
  prev: { slug, title, seriesTitle | null } | null, next: 同左 | null }`——系列上下文
  只计已发布章节，`order` 是当前章的 `series_order`（未排序成员为 null 且没有前后章），
  `total` 是系列已发布章节总数，`prev`/`next` 按 `series_order` 相邻；不存在或未发布
  返回 404；
- `GET /api/public/series` → `{ items: [{ slug, name, description | null,
  coverUrl | null, chapterCount, articleCount, chapterGroupCount, latestAt | null,
  featured }] }`：`coverUrl` 用 card 变体（系列无封面时回退第一篇封面，再没有为 null）；
  `articleCount`（`chapterCount` 为兼容别名）计已发布且到点文章总篇数，
  `chapterGroupCount` 计实际划分的 `series_chapters` 章数（0 表示未分章）；
  排序为精选系列在前，其余按 `latestAt` 倒序（无文章排最后）；
- `GET /api/public/series/{slug}` → `{ slug, name, description | null,
  coverUrl | null, chapters: [{ chapterLabel | null, sectionNumber | null, slug,
  title, seriesTitle | null, summary | null, coverUrl | null, seriesOrder | null,
  publishedAt, views, likes }] }`；`chapters` 只含已发布章节，按 `seriesOrder` 升序（未排序成员
  排最后，平局按发布时间次序）；已编排章/节时 `chapterLabel` 直接返回站长原始章标题并附带
  `sectionNumber`；不存在返回 404；
- `GET /api/public/articles/{slug}/comments` → `{ items: [CommentItem], total }`，
  只含 visible、按时间升序；`CommentItem = { id, parentId | null, replyToCommentId | null, replyToName | null, displayName,
  email | null, avatarUrl, avatarFallbacks?, website | null, isOwner, contentHtml,
  images?: [{ url, thumbUrl, mediaType, width, height }], createdAt }`，`contentHtml` 是转义后的纯文本（纯图评论可为空串）；`isOwner` 仅由服务端校验管理员会话写入，
  前端不通过昵称字符串判断站长身份，且沉浸版响应不返回 UA；列表保持平铺，前端按 `parentId` 自行组树（两层树形，同时通过 `replyToCommentId` / `replyToName` 精确标识楼中楼被回复对象）；
- `GET /api/public/viewer`：静默检测当前访客是否携带有效管理员会话（恒返回 HTTP 200 与 `Cache-Control: private, no-store`，绝不返回 401 污染控制台），返回 `{ isOwner, displayName, email, website, avatarUrl }` 供公开评论表单自动预填站长身份；
- `GET /api/public/arcade/games`（每 IP 300ms 冷却）→ `{ games: [{ id, name, subtitle, tag, defaultVariant, variants, scoreLabel, scoreUnit, sortOrder, guideHtml, totalEntries, topScore, topNickname, topVariant, variantStats: [{ variant, label, totalEntries, topScore, topNickname, topCreatedAt }] }] }`：返回后端插件注册表中全部**已上架**小游戏的元数据（自动过滤已下架游戏并按后台 `sortOrder` 排序，附带服务端安全渲染的 `guideHtml` 玩法说明）、全模式汇总记录数与分模式实时榜首统计（兼容旧版顶层 `topScore` / `topNickname`，默认模式无纪录时自动回退至最新有成绩的模式）；
- `GET /api/public/arcade/{game}/scores?variant=...`（每 IP 300ms 冷却）→ `{ game, variant, scoreLabel, scoreUnit, items: [{ id, game, variant, nickname, score, durationMs, meta, maxTile?, moves?, boardSize?, createdAt, rank }], totalEntries }`：按游戏插件与规格实时查询全站 Top 10 排行榜（未知或已下架游戏返回 `404`，自动兼容 2048 旧参数 `boardSize`）；
- `POST /api/public/arcade/{game}/scores`（同源 `Origin` 校验 + 先走插件反作弊校验不消耗冷却 + 每 IP 10s 冷却）→ `201 Created` `{ entry, leaderboard, totalEntries, recordStatus: "created" | "improved" | "kept_best", previousBestScore }`：按 `{game}` 自动派发 `ArcadeGamePlugin` 校验器（`2048` 校验 2 的幂方块/步数/得分数学合法性，`2099` 校验无尽波次/击杀/主武器枚举/遗物与强化卡上限及战绩分合理性，`1999` 校验星图规格 `classic`/`expert`、星阶 1–5、收服数与通关星盾逻辑，`2002` 校验词库 `geek`/`starlight`、波次/词条数/WPM/准确率/最高连击及战绩合理性，`2067` 校验无限纸带模式 `infinite`、6/7 翻面总数守恒、最远探索距离上界、自动步数与时长合理性，统一落库 `meta` JSONB）；并按 `(game, variant, lower(nickname))` 执行事务级择优去重（首次直接入榜 `created`、高分原地覆盖旧纪录 `improved`、未破个人历史最高分保留原纪录 `kept_best`），彻底防止单人刷占榜单；
- `GET /api/public/avatar`：公开站点头像同源二进制流（本地媒体直读磁盘，外链头像走 SSRF 防护下载器并带 5 分钟进程内缓存，无头像返回 204），专供公开站与管理端纯前端海报导出绘制头像零 Canvas 跨域污染；
- `GET /api/public/dynamics?page=N&pageSize=M&focus=<key>`（分页规则同上；`focus` 支持 8 位短 ID 或完整 UUID）→ `{ items: [{ id,
  shortId, contentHtml, mood | null, mediaUrls: [], mediaCardUrls: [], likes, commentCount,
  createdAt }], page,
  totalPages, total, focusId? }`；传入 `focus` 时服务端自动计算该动态所在真实页码并返回该页与 `focusId`（用于 `/dynamics/{short_id}` 跨任意分页直达聚焦）；`mediaUrls` 为原图（灯箱点开用），`mediaCardUrls` 为同序的
  card 变体地址（无变体回退原图，九宫格缩图用）；`createdAt` 取发布时间；
  `commentCount` 只计 visible 评论；
- `GET /api/public/dynamics/{id}/comments` → 同文章评论结构，按时间升序平铺
  （不做楼中楼嵌套）；
- `GET /api/public/friends` → `{ items: [{ name, url, description, avatarUrl,
  host }] }`，只含 `is_visible` 友链；头像口径与 SSR 相同（外链头像 > 本地媒体 >
  对方站点 `/favicon.ico`）；
- `GET /api/public/pulse` → `{ items: [{ kind: "comment" | "friend" | "arcade", author,
  avatarUrl, avatarFallbacks?, isOwner, targetTitle, targetUrl, score?, scoreUnit?, createdAt }] }`：站点脉搏，最近 8 条可见评论 +
  最近 6 条可见友链 + 各已注册电玩游戏各模式的全站第 #1 名榜首纪录（每个游戏/模式至多 1 条，多模式游戏自动附带模式短名如 `夜樱 2048 · 4×4` 且 `targetUrl` 直达 `/arcade?game=<id>&variant=<variant>`，单模式游戏直达 `/arcade?game=<id>`，绝不刷屏）按时间混排取前 12；`avatarUrl` / `avatarFallbacks` 为评论人头像候选链或友链站点头像/favicon；
- `GET /api/public/search/facets` → `{ categories, tags, series, months }`：公开搜索元数据（仅统计已发布公开内容的分类、标签、系列及东八区有序 `YYYY-MM` 月份刻度）；
- `GET /api/public/search?q=&scope=all|articles|series|dynamics&sort=relevance|recent|popular&category=&tag=&series=&from=YYYY-MM&to=YYYY-MM&page=N&pageSize=M` → `{ query, terms, scope, sort, page, pageSize, articles, series, dynamics }`：
  - 仅检索博主本人的公开文章（标题/摘要/正文/分类/标签/系列）、公开系列（名称/简介）与公开动态（正文/心情），**绝不检索评论与友链以防第三方隐私聚合**；
  - 支持空格多词 `AND`（最多 5 词 / 100 字符）与大小写无关 `ILIKE`，Nginx（`4r/s burst=12`）+ 后端双层限流；
  - 文章与动态命中项返回 `matchSource`（`summary > body > title > meta`）、干净无标记 `snippet`、原文精准定位短语 `matchText` 及最近标题锚点 `matchHeadingId`，供跳转目标页直接滚动并高亮命中句子。

页面壳契约：`/`、`/articles`、`/articles/{slug}`、`/dynamics`、`/dynamics/{id}`、`/series`、
`/series/{slug}`、`/friends`、`/search`、`/404`、`/arcade` 对人类 UA 返回纯原生 SPA 壳 HTML（`<yukilog-app>` 挂载点 +
`/static/public/app.js` 入口与 `/static/shared/tokens/tokens.css` 样式，无需构建与 manifest）。
未匹配路径由路由层 `.fallback` 统一承接：`/api/*`、`/media/*`、`/static/*` 与非 GET/HEAD 请求严格返回 JSON 404；其余缺失页面在 SPA 与 SSR 侧均返回真实 HTTP `404 Not Found` 状态码并渲染治愈系 404 页面（显式 `/404` 路由返回 `200 OK`）。
爬虫 UA 与带 `?ssr=1` / `?render_preference=ssr` 的请求继续返回完整 SSR HTML（`/dynamics/{id}` 返回单条动态 SSR 详情页及专属 Open Graph 元信息）。
管理端评论接口补充 `POST /api/admin/comments/{id}/reply`（以站长身份直接发布回复并定向入队回复提醒邮件）与 `POST /api/admin/comments/batch`（批量 `approve` / `hide` / `delete`，删除自动递归清理子评论磁盘附图）；`GET /api/admin/comments` 同步返回 `reply_to_comment_id`、`reply_to_name`、`parent_excerpt`、`parent_author` 与 `child_count`。

## 公开互动

- `POST /api/friend-link-applications`
- `GET|POST /api/articles/{id}/comments`
- `GET|POST /api/dynamics/{id}/comments`

评论 POST 同时兼容 `application/json`（纯文字）与 `multipart/form-data`（带 1–3 张 `image` 图片，单张 ≤ 2 MiB，整包 ≤ 8 MiB，支持 JPG/PNG/WebP/GIF，允许纯图评论，并叠加单 IP 30 秒冷却与 24 小时 20 次带图限流），并接受可选 `parent_id` 与 `reply_to_comment_id` 实现楼中楼回复：服务端校验目标评论存在、已 `visible` 且同属当前文章/动态，自动将 `parent_id` 归一化为根评论以维持两层结构，同时保留 `reply_to_comment_id` 让三级回复精准 `@对方` 并向实际被回复人发送回复提醒邮件。
- `GET /api/articles/{id}/metrics`
- `POST /api/articles/{id}/view`
- `PUT|DELETE /api/articles/{id}/like`
- `GET /api/dynamics/{id}/metrics`
- `POST|DELETE /api/dynamics/{id}/like`

评论默认进入 `pending`，仅 `visible` 评论公开。若同源请求携带有效管理员会话 Cookie
与 CSRF 令牌（或书简版表单携带有效管理员会话 Cookie 且通过 `Origin` 校验），服务端自动
标记 `is_owner = true`、跳过公开评论频控与站内自提醒、直接以 `visible` 发布，并在回复他人
评论时立即入队 `comment_reply` 邮件；返回体为 `{ id, status, is_owner }`。未登录访客
即使填写站长昵称也恒为 `is_owner = false`，杜绝冒充。

评论表单中的昵称、邮箱、网站与正文按页面声明公开——邮箱选填，但填了就会随评论公开
展示，表单底部有文字提醒；订阅邮箱仍然私密。服务端按国内可达性与命中率生成有序头像
候选链（`avatar_url` + `avatar_fallbacks`）：纯数字 `@qq.com` 优先 QQ 头像，其次邮箱
trim+小写后的 SHA-256 拼 Cravatar (`?d=404&s=128`) 与 WeAvatar (`?d=404&s=128`)，最后
拼接评论者站点 `https://{host}/favicon.ico`；经服务端鉴权的站长评论（`is_owner = true`）
在前端与 SSR 中优先使用站点配置的站点头像。公开沉浸版评论接口刻意省略 User-Agent
信息；管理端评论接口（`GET /api/admin/comments`）同步返回 `avatar_url`、`avatar_fallbacks`
与 `is_owner`。

友链申请只接收名称、HTTP(S) URL、简介、联系邮箱与可选图标 URL，不抓取访客 URL
或远程头像。申请以不可见友链保存，管理员通过后才公开，并同时建立站内通知。
`/friends` 页底部的申请表单直接提交到该接口。

浏览量按 IP、文章和 30 秒窗口进行进程内限频。仅当请求来自本机反向代理时才信任
`X-Real-IP`。评论在输入校验通过后按目标和 IP 采用分钟级滑动窗口限流（每 60 秒最多 6 条，校验失败不消耗额度）。nginx 前置另有第二层限流
（`ops/nginx/yukilog.conf`）：`/api/` 整体每 IP 10 r/s，评论、订阅、友链申请与
管理员登录等写操作仅按 POST/PUT/DELETE 计每 IP 12 次/分（burst 12），超限返回 429。

点赞使用一年有效的 HttpOnly 匿名访客 Cookie。Cookie 保存随机令牌，数据库只
保存 SHA-256；联合主键和触发器负责去重及维护点赞数。文章与动态点赞共用同一
访客 Cookie 和限频窗口；动态不统计浏览量，动态点赞也不产生站内通知。

Markdown 原文由公开 Askama 页面统一安全渲染。管理后台不接收或保存生成后的
HTML。

## 管理端正文预览与检查

`POST /api/admin/markup-preview` 仍要求管理员 Session、Origin 与 CSRF。请求为 `{ source: string, inspect?: boolean }`，省略 `inspect` 时保持原有预览行为；未知字段仍拒绝。

响应为 `{ html, headings, notes, frontMatter }`。`inspect: true` 供文章写作检查使用：通过 LianMarkup `parse_with_source_map` 生成 HTML，消毒后保留 `data-lm-source-start` / `data-lm-source-end`（1 起始、闭区间），跳过代码高亮，旁注 HTML 同样经过消毒。检查模式不落库、不更改发布行为；普通预览与公开正文不附加源码行号。`headings` 仍是现有 TOC 展平结果，客户端重复锚点检查读取检查 HTML 中的实际 ID，以覆盖 TOC 深度以外的标题。
