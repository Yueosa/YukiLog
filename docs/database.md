# PostgreSQL 初始模型

这是全新 YukiLog 的初始数据库，不兼容历史 schema。模型只覆盖当前确认的功能：

- 管理员登录；
- 文章、分类、标签、系列、动态和评论；
- 文件媒体、友链和站点外观配置；
- 文章浏览量、文章/动态匿名点赞和热门排序；
- 文章/动态邮件订阅；
- RSS 直接查询已发布内容，不需要专用表。

不包含修订历史、Slug 重定向、审计日志、支付、赞赏、每日统计、通用
outbox 或邮件供应商 webhook。

## 字段

“写入”描述正常业务路径；数据库约束仍是最终边界。

### `admin_accounts`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 管理员 UUID；建号时由数据库生成，鉴权和会话读取。 |
| `username` | 不区分大小写的登录名；建号或改名时写，登录时查。 |
| `password_hash` | Argon2id 哈希；设密/改密时写，登录校验时读。 |
| `display_name` | 后台显示名称；资料编辑时写。 |
| `is_active` | 是否允许登录；停用账号时写，每次鉴权时读。 |
| `last_login_at` | 最近成功登录时间；登录成功后写。 |
| `created_at` | 建号时间；数据库生成，只读。 |
| `updated_at` | 最近资料变化；数据库触发器维护。 |

数据库保证用户名唯一、字段长度和 Argon2id 格式。改密或强制退出时直接删除该
账号的会话行。

### `admin_sessions`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 会话 UUID；创建登录态时生成。 |
| `account_id` | 所属管理员；鉴权时关联账号。 |
| `token_hash` | Cookie 随机令牌的 SHA-256；创建时写、鉴权时查，不保存明文。 |
| `csrf_token_hash` | CSRF 随机令牌的 SHA-256；写操作鉴权时读取。 |
| `expires_at` | 到期时间；创建时写，鉴权和清理时读。 |
| `last_seen_at` | 最近活动时间；限频刷新。 |
| `created_at` | 会话创建时间；数据库生成。 |

删除或停用账号时删除其会话；定时任务直接删除过期行。

### `categories`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 分类 UUID。 |
| `name` | 分类显示名；后台维护，筛选和文章页读取。 |
| `slug` | URL 中的分类标识；后台维护，分类筛选查询。 |
| `description` | 可选简介；分类展示时读取。 |
| `sort_order` | 后台及筛选器顺序；后台调整。 |
| `created_at` | 创建时间。 |
| `updated_at` | 修改时间；触发器维护。 |

名称和 Slug 均不区分大小写且唯一。仍被文章引用的分类不能删除。

### `tags`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 标签 UUID。 |
| `name` | 标签显示名；后台维护，文章卡片读取。 |
| `slug` | URL 筛选标识；后台维护，`/articles?tag=` 查询。 |
| `created_at` | 创建时间。 |

名称和 Slug 均不区分大小写且唯一。标签没有独立公开页面。

### `media_assets`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 媒体 UUID；其他表只引用该值。 |
| `storage_key` | 媒体目录内的相对路径；上传完成后写，响应文件时读。 |
| `original_name` | 用户上传时的文件名；后台显示。 |
| `media_type` | 经文件魔数确认的 MIME；上传时写，响应时读。 |
| `byte_size` | 文件字节数；上传限制和后台信息使用。 |
| `sha256` | 文件内容摘要；上传时计算，用于去重和完整性检查。 |
| `width` | 图片/视频宽度；可选，上传探测后写。 |
| `height` | 图片/视频高度；可选，上传探测后写。 |
| `card_key` | 卡片变体（最长边 1200 webp）的 storage key；可选，入库时生成或回填写。 |
| `thumb_key` | 缩略图变体（最长边 360 webp）的 storage key；可选，入库时生成或回填写。 |
| `origin` | 媒体来源：`upload`（本地上传，默认）或 `fetched`（管理端从 URL 拉取入库）。 |
| `source_url` | `origin = 'fetched'` 时的原始外链；上传媒体为 NULL，最长 2048 字符。 |
| `perceptual_hash` | 64 位水平梯度感知哈希（dHash，存为 `bigint`）。 |
| `visual_fingerprint` | 208 字节多维视觉指纹（`bytea`：8B 水平 dHash + 8B 垂直 dHash + 192B 8×8 RGB 色彩网格）；由后端统一比对双向梯度、全局/局部 90 分位色差与宽高比，防止同壁纸/暗色 UI 截图误报。 |
| `created_at` | 上传完成时间。 |

文件本体保存在发布目录之外的媒体目录，数据库不保存 Base64。删除媒体前必须没有外键引用。

### `media_visual_pairs`（迁移 `011_media_visual_pairs.sql`）

| 字段 | 含义与读写 |
| --- | --- |
| `media_a_id`, `media_b_id` | 联合主键（强制 `media_a_id < media_b_id`），外键引用 `media_assets(id) ON DELETE CASCADE`。 |
| `decision` | 人工裁决：`NULL`（仅自动缓存）、`'ignored'`（标为非重复永久忽略）、`'confirmed'`（确认同图归入多版本分组）。 |
| `refined_is_match` | Level 2/3 高精度复核缓存结论（可选布尔）。 |
| `refined_similarity` | 精查相似度百分比（`0–100`）。 |
| `refine_level` | 复核深度（`1` / `2` / `3`）。 |
| `updated_at` | 最近更新时间戳。 |

### `series`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 系列 UUID。 |
| `name` | 系列显示名（1–80 字符，全局唯一且区分大小写）；后台维护，系列页读取。 |
| `slug` | URL 中的系列标识；不区分大小写且唯一，格式约束与分类相同。 |
| `description` | 可选简介（最长 500 字符）。 |
| `cover_media_id` | 可选封面媒体；删除媒体时 SET NULL。公开展示时无封面回退该系列第一章封面，再没有则为空。 |
| `featured_at` | 精选标记时间；后台设置或取消精选时写。非空表示精选系列，公开系列列表排在前。 |
| `created_at` | 创建时间。 |
| `updated_at` | 修改时间；触发器维护。 |

删除系列时文章的 `series_id` 由外键 `ON DELETE SET NULL` 自动清空，章节关系随之解除。

### `articles`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 文章 UUID。 |
| `category_id` | 唯一主分类；编辑文章时写，列表筛选时读。 |
| `cover_media_id` | 可选封面媒体；上传或选择封面时写。 |
| `series_id` | 可选所属系列；编辑文章时写，可清空；删除系列时自动置 NULL。 |
| `title` | 标题；编辑时写，所有公开页面读取。 |
| `slug` | 当前文章 URL；创建/编辑时写，全站唯一；修改后旧地址直接失效。 |
| `summary` | 卡片和元信息摘要；可选。 |
| `body_markdown` | Markdown 原文；编辑时写，渲染时读。 |
| `status` | `draft` 或 `published`；保存/发布时写。 |
| `allow_comments` | 是否接受新评论；编辑时写，评论接口读取。 |
| `published_at` | 首次/当前发布时间；发布时写，撤回草稿时清空。 |
| `featured_at` | 精选标记时间；后台设置或取消精选时写，首页精选排序读取，撤回时清空。 |
| `series_order` | 系列内章节序号（≥0，允许"第零章"）；NULL 表示未排序成员，系列目录里排在最后。 |
| `series_title` | 系列上下文短标题（1–120 字符，去空白后为空存 NULL）；为 NULL 时系列场景展示回退 `title`。 |
| `created_at` | 创建时间。 |
| `updated_at` | 内容最近变化；触发器维护。 |

数据库保证已发布文章一定有 `published_at`，草稿一定没有。不存在修订表和
Slug 历史表。部分索引 `articles_featured_idx` 只覆盖已发布且带精选时间的行，
供首页精选排序使用；部分唯一索引 `articles_series_order_uidx` 只覆盖
`series_id` 非空的行，保证同系列内章节序号不重复（未排序成员可多行共存）。

### `article_tags`

| 字段 | 含义与读写 |
| --- | --- |
| `article_id` | 文章 UUID。 |
| `tag_id` | 标签 UUID。 |

联合主键防止重复标签。保存文章时在同一事务中替换关联。

### `dynamics`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 动态 UUID。 |
| `content_markdown` | 动态 Markdown 内容；编辑时写，时间线读取。 |
| `mood` | 可选心情短句（1–40 字符，去空白后为空则存 NULL）；编辑时写，动态卡片读取。 |
| `status` | `draft` 或 `published`。 |
| `allow_comments` | 是否接受新评论。 |
| `published_at` | 发布时间；发布时写，撤回时清空。 |
| `created_at` | 创建时间。 |
| `updated_at` | 最近修改时间；触发器维护。 |

动态正文通过 Markdown 引用 `media_assets` 文件；除正文内嵌外，动态还可以关联
最多 9 张配图（见下表）。删除动态或媒体时关联行级联删除。

### `dynamic_media`

| 字段 | 含义与读写 |
| --- | --- |
| `dynamic_id` | 动态 UUID。 |
| `media_id` | 配图媒体 UUID，指向 `media_assets`。 |
| `position` | 展示顺序，0–8；创建/编辑动态配图时按请求数组顺序写入。 |

联合主键 `(dynamic_id, media_id)` 防止同一媒体重复挂载；保存动态配图时在同一
事务中整体替换关联。索引 `dynamic_media_dynamic_idx` 按 `(dynamic_id, position)`
有序读取一条动态的全部配图。`CHECK (position BETWEEN 0 AND 8)` 与后端「最多
9 张」校验对应。

### `comments`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 评论 UUID。 |
| `article_id` | 被评论文章；与 `dynamic_id` 必须且只能有一个。 |
| `dynamic_id` | 被评论动态；与 `article_id` 必须且只能有一个。 |
| `parent_id` | 可选父评论（归一化为根评论 UUID）；回复时写。 |
| `reply_to_comment_id` | 可选精确被回复评论 UUID（`ON DELETE SET NULL`，迁移 `015_comment_reply_to.sql` 新增），支持楼中楼三级回复精准展示 `@对象` 与定向发送回复提醒邮件。 |
| `display_name` | 访客公开昵称；提交时写，评论区读取。 |
| `email` | 可选邮箱；提交时写，填了随评论公开展示，并用于派生 QQ 头像 / Cravatar / WeAvatar 候选链。可空；非空时受 `comments_email_shape` 约束（3–254 字符且含非首尾 `@`）。 |
| `website` | 可选公开网站；提交时写，另作为头像候选链末尾 `https://{host}/favicon.ico` 兜底。 |
| `content` | 评论正文（0–5000 字符）；允许纯图评论存空串，后端校验正文与附图至少填一项。 |
| `user_agent` | 提交时的 User-Agent 请求头原文（截断 512 字符）；沉浸版 SPA 公开评论区刻意不展示 UA。 |
| `status` | `pending`、`visible` 或 `hidden`；普通访客默认 `pending`，服务端验证管理员会话后自动 `visible`。 |
| `is_owner` | 布尔标记，默认 `false`；仅后端校验管理员登录会话通过时写入 `true`，杜绝访客凭同名昵称伪造「站长」身份。 |
| `created_at` | 提交时间。 |

数据库触发器保证回复与父评论属于同一篇文章或同一条动态。后端仍负责 URL
协议白名单、内容转义、限流和反垃圾。

### `comment_media`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 评论图片 UUID。 |
| `comment_id` | 所属评论 UUID，`ON DELETE CASCADE` 随评论级联删除。 |
| `storage_key` | 展示图相对路径（`comments/<yyyy-mm>/<random>.<jpg\|webp\|gif>`），与 `media_assets` 物理和逻辑隔离。 |
| `thumb_key` | 静图 360px 缩略图相对路径；GIF 动图为 `NULL`（评论区直接播动图）。 |
| `media_type` | 经魔数探测与重编码后的 MIME：`image/jpeg`、`image/webp` 或 `image/gif`。 |
| `byte_size` | 展示图与缩略图磁盘总字节数，供运行状态页精确统计。 |
| `width` / `height` | 展示图实际像素尺寸。 |
| `sort_order` | 顺序 0–2（单条评论最多 3 张）。 |
| `created_at` | 创建时间。 |

删除评论（或删除关联文章/动态）时，后端先通过迭代查询收集受影响评论及其全部级联子回复的 `comment_media` 行再执行数据库删除，并同步清理磁盘文件。

### `arcade_scores`

夜航电玩厅（`/arcade`）通用多游戏全站实时排行榜表（迁移 `014_arcade_scores.sql` 建表、`016_arcade_game_manager.sql` 升级为可插拔多游戏架构、`017_arcade_best_score_per_player.sql` 确立单人同模式仅保留最高分唯一约束，零 `localStorage` 榜单存储）。

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 成绩记录 UUID。 |
| `game` | 小游戏插件标识（如 `'2048'`，未来可扩展 `'vampire-survivors'` 等）。 |
| `variant` | 玩法/规格标识（如 `'8x8'`、`'4x4'`、`'normal'`、`'endless'`，默认 `'default'`）。 |
| `nickname` | 玩家提交昵称（1–24 Unicode 字符，剔除控制字符）。 |
| `score` | 主排序得分（由各游戏插件独立校验合法性与上界）。 |
| `duration_ms` | 可选单局时长（毫秒，0–86400000，供生存/竞速类游戏使用）。 |
| `meta` | `jsonb` 游戏专属结构化战绩字典（如 2048 存 `{"maxTile": 2048, "moves": 420}`）。 |
| `max_tile` / `moves` / `board_size` | 可空历史兼容列（2048 写入时同步填充，新游戏留 `NULL`）。 |
| `ip_hash` | 加盐 SHA-256 哈希，仅用于风控留痕不存明文 IP。 |
| `created_at` | 上榜时间。 |

复合索引 `idx_arcade_scores_game_variant (game, variant, score DESC, created_at ASC)` 支撑任意游戏与规格的 Top 10 毫秒级实时榜单与精确名次计算；唯一函数索引 `idx_arcade_scores_player_best (game, variant, lower(nickname))` 保障每位玩家在同游戏同模式下仅占 1 席历史最高纪录。

### `article_metrics`

| 字段 | 含义与读写 |
| --- | --- |
| `article_id` | 文章 UUID，同时是主键。 |
| `view_count` | 有效页面打开次数；浏览接口原子递增。 |
| `like_count` | 当前点赞数；由点赞表触发器维护。 |
| `updated_at` | 最近一次浏览或点赞变化时间。 |

文章创建后触发器自动建立指标行。首页热门排序在 SQL 层按
`like_count * 20 + view_count` 加权降序，并列时按发布时间倒序；暂不记录每日趋势。

### `article_likes`

| 字段 | 含义与读写 |
| --- | --- |
| `article_id` | 被点赞文章。 |
| `visitor_token_hash` | 浏览器匿名令牌的 SHA-256，不保存 IP 或浏览器指纹。 |
| `created_at` | 点赞时间。 |

联合主键保证同一匿名令牌对同一文章最多一个点赞。删除该行就是取消点赞。

### `dynamic_metrics`

| 字段 | 含义与读写 |
| --- | --- |
| `dynamic_id` | 动态 UUID，同时是主键。 |
| `like_count` | 当前点赞数；由点赞表触发器维护。 |
| `updated_at` | 最近一次点赞变化时间。 |

动态创建后触发器自动建立指标行。动态不统计浏览量。

### `dynamic_likes`

| 字段 | 含义与读写 |
| --- | --- |
| `dynamic_id` | 被点赞动态。 |
| `visitor_token_hash` | 浏览器匿名令牌的 SHA-256，与文章点赞共用同一访客 Cookie。 |
| `created_at` | 点赞时间。 |

联合主键保证同一匿名令牌对同一动态最多一个点赞。删除该行就是取消点赞。

### `friend_links`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 友链 UUID。 |
| `avatar_media_id` | 可选站点头像（本地媒体）。 |
| `avatar_url` | 可选外部头像链接（申请者自填的 favicon）；优先级高于 `avatar_media_id`，都为空时公开页回退到对方站点 `/favicon.ico`。 |
| `name` | 站点名称。 |
| `url` | 站点地址，全局唯一。 |
| `description` | 可选简介。 |
| `application_email` | 友链申请者留下的联系邮箱；管理端添加时为 NULL。 |
| `is_visible` | 是否在公开友链页显示。 |
| `is_special_bond` | 是否为公开友链页顶部 `2×2`「特别同行者」联动展台目标（迁移 `012_friend_bond_config.sql` 新增，部分唯一索引 `friend_links_single_special_bond_idx` 保证全表最多 1 行生效）。 |
| `sort_order` | 展示顺序。 |
| `next_check_at` | 下次自动健康巡检时间（每次探测后顺延 24 小时）。 |
| `last_checked_at` | 最近一次健康巡检时间。 |
| `last_check_status` | 最近一次探测到的 HTTP 状态码（连接失败或超时为 NULL）。 |
| `last_check_error` | 最近一次失败原因摘要（最多 200 字）。 |
| `consecutive_failures` | 连续探测失败次数；达到 3 次时自动隐藏，探测恢复时清零。 |
| `auto_hidden` | 是否因连续探测失败由系统自动隐藏（恢复后自动重新上架，不干扰站长手动隐藏）。 |
| `created_at` | 创建时间。 |
| `updated_at` | 修改时间；触发器维护。 |

后端负责只允许 `http`/`https`，并在服务端抓取功能中防止 SSRF。

### `site_settings`

全库只能有一行，以 `singleton = true` 为主键。

| 字段 | 含义与读写 |
| --- | --- |
| `singleton` | 单例键；固定为 `true`。 |
| `site_title` | 站点标题。 |
| `site_description` | 可选站点描述和 SEO 摘要。 |
| `owner_name` | 站点作者名称。 |
| `avatar_media_id` | 个人头像媒体。 |
| `avatar_external_url` | 可选外部头像链接；仅允许 `http(s)`、最长 512 字符。本地上传头像存在时优先，否则公开页与 favicon 使用此外部链接。 |
| `masthead_media_id` | 可选刊头背景图片媒体；设置后纯原生沉浸版各列表页刊头以暗色遮罩背景图渲染，SSR 书简版不渲染刊头背景（保持纸面干净）。 |
| `hero_background_media_ids` | 首屏背景轮换图列表（jsonb 数组，最多 12 张，CHECK 约束限定数组类型与长度）。元素为媒体 UUID 字符串（非焦点图恒定 contain 完整显示 + 模糊填充），或焦点对象 `{mediaId, position, size?}`：`position` 为 `"x% y%"` 框选焦点（该图按 cover 渲染并脱离视差超幅，精确还原框选窗口），可选 `size` 为 `"w% h%"` background-size 百分比（框选器滚轮局部放大）。访客每次冷进入随机抽一张；顺序轮换与定时间隔属前端行为，不存后端。 |
| `hero_title` | 首屏欢迎大标题（1–40 字，默认「欢迎来看恋的博客」）。 |
| `hero_title_accent` | 首屏大标题高亮字符（0–8 字，默认「恋」）。 |
| `hero_quote` | 可选首屏语录卡文本，最长 120 字；为空时前端回退到站点说明。 |
| `social_links` | 社交链接 JSON 数组。 |
| `updated_at` | 最近配置时间；触发器维护。 |

过时的 `theme` 与 `shell_layout` 列已在迁移 `002_cleanup_legacy_appearance.sql` 中移除，`owner_bio` 列已在 `003_drop_owner_bio.sql` 中移除；视觉配色与布局由前端统一 Token 与组件库管理。

### `subscribers`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 订阅者 UUID。 |
| `email` | 不区分大小写的唯一邮箱；仅订阅系统和管理员可见。 |
| `subscribe_articles` | 是否接收新文章。 |
| `subscribe_dynamics` | 是否接收新动态。 |
| `subscribe_series` | 是否接收连载系列更新（新系列文章、已有系列新篇与纯系列更新公告）。 |
| `pending_subscribe_articles` | 已确认订阅者申请变更偏好时的待确认文章开关（迁移 `013_dispatch_manager.sql` 新增，三列同为空或同非空且至少一项为 true，点击确认信后生效）。 |
| `pending_subscribe_dynamics` | 待确认动态订阅开关。 |
| `pending_subscribe_series` | 待确认系列订阅开关。 |
| `status` | `pending`、`active` 或 `unsubscribed`。 |
| `token_nonce` | 16 字节随机 nonce；重新订阅时轮换，使旧签名链接失效。 |
| `confirmation_sent_at` | 最近确认邮件发送时间。 |
| `confirmed_at` | 完成 double opt-in 的时间。 |
| `unsubscribed_at` | 退订时间。 |
| `created_at` | 首次提交时间。 |
| `updated_at` | 偏好或状态变化时间；触发器维护。 |

至少订阅文章、系列或动态中的一种。确认与退订令牌由订阅者 UUID、用途和 nonce 经
HMAC-SHA-256 签名生成；数据库不保存令牌明文或可直接使用的链接。

### `dispatch_events`（迁移 `013_dispatch_manager.sql` 新增）

统一推送管理器蓄水与批次主表：所有文章/动态自动首推与手动更新补推先落此表，到期或站长手动「立即发出」时再展开为 `email_deliveries`。

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 推送批次 UUID。 |
| `channel` | 推送频道：`article`、`series` 或 `dynamic`（窗口内文章归属系列变更时动态切换）。 |
| `action` | 推送性质：`created`（首次发布）或 `updated`（手动更新补推）。 |
| `article_id` | 关联文章（`ON DELETE CASCADE`）。 |
| `series_id` | 关联系列（`ON DELETE SET NULL`）。 |
| `dynamic_id` | 关联动态（`ON DELETE CASCADE`）。 |
| `target_title` | 目标标题快照（≤ 240 字，便于历史回溯）。 |
| `update_note` | 站长可选更新附言（≤ 500 字，同目标窗口内重推直接覆盖）。 |
| `status` | `pending`（合并蓄水中）、`dispatched`（已展开至投递队列）或 `cancelled`（已取消）。 |
| `scheduled_at` | 预定展开时间（随新入池事件向后滑动）。 |
| `max_scheduled_at` | 滑动上限时间（默认不超过 30 分钟，防止无限延后）。 |
| `dispatched_at` | 实际展开时间（`status = 'dispatched'` 时非空）。 |
| `created_at` / `updated_at` | 创建与更新时间（触发器维护）。 |

部分唯一索引 `dispatch_events_pending_{article,dynamic,series}_uidx` 保证同一目标在蓄水池中至多一条 `pending` 批次。

### `email_deliveries`

| 字段 | 含义与读写 |
| --- | --- |
| `id` | 投递 UUID。 |
| `dispatch_id` | 关联的 `dispatch_events` 批次外键（迁移 `013` 新增；历史数据与确认信/评论回复为 NULL）。 |
| `subscriber_id` | 接收订阅者；`comment_reply` 类型为 NULL（收件人走 `recipient_email`）。 |
| `kind` | `confirm_subscription`、`comment_reply`、新批次类型（`article_created` / `article_updated` / `series_created` / `series_updated` / `dynamic_created` / `dynamic_updated`）及兼容历史 `article_published` / `dynamic_published`。 |
| `article_id` | 关联文章（`comment_reply` 按被回复内容归属二选一）。 |
| `series_id` | 关联系列（迁移 `013` 新增；系列文章或纯系列更新填写）。 |
| `dynamic_id` | 关联动态。 |
| `comment_id` | 触发通知的回复评论；仅 `comment_reply` 填写，投递时加载内容与上下文。 |
| `recipient_email` | 非订阅者收件人邮箱；仅 `comment_reply` 填写（citext）。 |
| `status` | `pending`、`sending`、`sent`、`failed`、`cancelled` 或 `uncertain`。 |
| `attempt_count` | 已尝试次数。 |
| `next_attempt_at` | 首次发送或下次重试时间。 |
| `locked_at` | worker 领取时间；用于回收崩溃后遗留的 `sending` 任务。 |
| `last_error` | 最近错误摘要，不保存供应商完整响应。 |
| `created_at` | 任务创建时间。 |
| `sent_at` | 成功发送时间。 |

批次投递通过 `email_deliveries_dispatch_subscriber_uidx`（`dispatch_id, subscriber_id`）实现单批次内严格去重，同时允许同一篇内容在后续多次「更新补推」中生成独立批次；历史无 `dispatch_id` 记录继续保留 `email_deliveries_legacy_subscriber_{article,dynamic}_uidx`。

## 基线种子

基线迁移在建表之后写入首装即可用的最小数据：单行 `site_settings`（夜航主题
Token 与顶栏外壳）、默认分类「夜航手记」，
以及一篇已发布且带 `featured_at` 的欢迎文章，保证首次启动时精选排序和首页文章流
不为空。种子内容均可在后台直接修改或删除。

## 并发与锁

- 普通公开查询使用 PostgreSQL 默认的 `READ COMMITTED` 和 MVCC，不显式加锁。
- 保存文章时先锁定文章行 `FOR UPDATE`，然后替换按 `tag_id` 排序的标签关联。
- 发布内容时锁定内容行；状态、发布时间和 `email_deliveries` 在同一事务提交。
- 浏览量使用单条 `UPDATE article_metrics SET view_count = view_count + 1`，只锁指标行。
- 点赞依赖 `(article_id, visitor_token_hash)` 主键处理竞争；触发器在同一事务更新计数。
- 评论回复触发器以 `FOR KEY SHARE` 读取父评论，避免验证期间父评论被删除。
- 邮件 worker 使用 `FOR UPDATE SKIP LOCKED` 小批量领取任务，提交领取状态后再发送。
- 清理过期会话按主键分批删除，不锁账号或内容表。
- 迁移进程获取 PostgreSQL advisory lock，并设置有限的 `lock_timeout`；运行时不使用
  `LOCK TABLE`。

## 校验边界

PostgreSQL 负责非空、唯一、外键、字段长度、计数范围、状态/时间组合和跨表引用。

后端仍负责权限、请求体大小、Argon2id 计算、上传文件魔数、Markdown 安全渲染、
URL 协议与 SSRF、JSON 组件 schema、限流及把约束错误转换为可读 API 响应。

## 顺序版本化迁移（`database/`）

所有 schema 变更统一放在 `database/migrations/`，按三位递增编号命名并顺序执行：

- `000_base.sql`：完整初始基线与默认种子（冻结不改）；
- `001_add_series_chapters.sql`：系列章/节表 `series_chapters` 与 `articles.chapter_id` / `articles.section_number` 复合外键、延迟唯一约束及触发器；
- `002_cleanup_legacy_appearance.sql`：将 `hero_title` / `hero_title_accent` 提升为一等字段（兼容从旧 `theme.parts` 无损迁移），移除废弃的 `theme` 与 `shell_layout` 列；
- `003_drop_owner_bio.sql`：移除不再使用的 `site_settings.owner_bio` 列；
- `004_friend_health_and_series_sub.sql`：为 `friend_links` 新增 24 小时健康巡检与自动下架/复活字段，为 `subscribers` 新增独立系列订阅开关 `subscribe_series` 并扩展选择约束；
- `005_comment_owner_flag.sql`：为 `comments` 新增 `is_owner` 服务端鉴权标记，并一次性回填既有已公开且昵称等于站长名的历史评论；
- `006_media_perceptual_hash.sql`：为 `media_assets` 新增 `perceptual_hash`（64 位 dHash）列与部分索引；
- `007_media_visual_fingerprint.sql`：为 `media_assets` 新增 `visual_fingerprint`（208 字节双向 H+V dHash + 8×8 RGB 多维视觉指纹），消除同壁纸/同暗色界面截图的误报；
- `008_comment_media.sql`：放宽 `comments.comments_content_length` 约束以允许纯图评论，并新建独立 `comment_media` 评论附图表；
- `009_system_alert_notifications.sql`：为 `admin_accounts` 新增 `notify_on_system_alerts` 开关，并在 `admin_notifications` 中放行 `kind = 'system_alert'`（指向 `/admin#/status`）；
- `010_system_alert_thresholds.sql`：新建单行表 `system_alert_thresholds` 持久化 8 项预警阈值（内存、主进程 RSS、磁盘、待审评论图张数/体积、15 分钟 429 限流/登录失败/5xx 报错，填 `0` 关闭对应告警）；
- `011_media_visual_pairs.sql`：新建 `media_visual_pairs` 缓存三级视觉复核结果与人工「非重复 / 确认同图」裁决；
- `012_friend_bond_config.sql`：为 `friend_links` 新增 `is_special_bond` 与全站单选部分唯一索引（默认 `false`，由站长后台手动配置）；
- `013_dispatch_manager.sql`：为 `subscribers` 新增偏好变更二次确认列 `pending_subscribe_*`，新建统一推送批次表 `dispatch_events`，并为 `email_deliveries` 新增 `dispatch_id`/`series_id`、扩展 10 种投递类型与按批次去重索引；
- `014_arcade_scores.sql`：新建治愈系 `/404`《夜樱 2048（8×8）》全站排行榜表 `arcade_scores` 及排名复合索引；
- `015_comment_reply_to.sql`：为 `comments` 新增 `reply_to_comment_id`（`ON DELETE SET NULL`）与部分索引，支持楼中楼三级回复精准定位与定向通知；
- `016_arcade_game_manager.sql`：为 `arcade_scores` 新增 `variant`、`duration_ms`、`meta jsonb` 与 `(game, variant, score DESC, created_at ASC)` 通用复合索引，放宽 2048 专属旧列非空约束，支撑可插拔多游戏后端管理器；
- `017_arcade_best_score_per_player.sql`：清理同 `(game, variant, lower(nickname))` 历史低分重复行并建立唯一索引 `idx_arcade_scores_player_best`，落实「同玩家高分覆盖低分、防单人刷榜」机制；
- `018_arcade_game_configs.sql`：新建 `arcade_game_configs` 表持久化各小游戏的上下架开关（`enabled`）、展示排序权重（`sort_order`）与 LianMarkup 玩法/制作说明（`guide_source` / `guide_html`），并挂载 `yukilog_set_updated_at()` 更新时间触发器；
- 后续所有改动一律追加 `019_xxx.sql`……禁止修改已发布版本 SQL。

版本元数据自标注于 `yukilog_schema_migrations (version, name, checksum, applied_at)`。
迁移执行器（`yukilog-migration up|status|verify` 与纯 `psql` 入口 `database/scripts/migrate.sh`）
为每个版本获取 PostgreSQL 事务级 advisory lock 并设置 `lock_timeout = '5s'`，
首次接管已有生产旧库时自动将已落库的基线登记为 `000_base`，随后幂等执行后续增量脚本。
