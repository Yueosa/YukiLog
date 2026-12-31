# 数据库 Schema 与版本化迁移（Database）

YukiLog 仅使用 **PostgreSQL**（零 Redis），表结构由独立 crate `database/`（`yukilog-migration`）按严格递增的三位版本号顺序迁移并校验完整性。

---

## 一、迁移引擎与冻结规则

- **元数据表**：`yukilog_schema_migrations (version PK, name UNIQUE, checksum char(64), applied_at timestamptz)`。
- **并发与事务安全**：
  - 每次迁移单独开启事务，执行 `SET LOCAL lock_timeout = '5s'` 并获取事务级 advisory lock（`pg_advisory_xact_lock(0x5955_4B49_4C4F_4731)`），拿到锁后二次确认版本未应用再执行 SQL 并登记 SHA-256 校验和；
  - 迁移 SQL 脚本内**严禁出现 `BEGIN;` / `COMMIT;`**。
- **不可变冻结原则**：已发布的 `000_base.sql`～`019_mail_system_v2.sql` 永久冻结不改；未来任何 schema 变更一律新增 `020_<name>.sql`……并在 `database/src/lib.rs` 的 `MIGRATIONS` 清单注册与补充单测（单测强制验证 `database/migrations/*.sql` 与 `MIGRATIONS` 严格一致）。
- **命令行工具**：详见 [`database/README.md`](../../database/README.md)（支持 `up` / `status` / `verify` / 隔离测试库专用 `fresh` 以及无 Rust 环境的 `database/scripts/migrate.sh`）。

---

## 二、顺序版本迁移清单（`000`–`019`）

| 版本 | 迁移文件 | 演进内容 |
| --- | --- | --- |
| `000` | `000_base.sql` | 核心基线表结构、触发器函数 `yukilog_set_updated_at()`、默认种子与核心约束 |
| `001` | `001_add_series_chapters.sql` | 新增 `series_chapters` 与文章章/节关联（`chapter_id`、`section_number`）及换系列自动清章触发器 |
| `002` | `002_cleanup_legacy_appearance.sql` | `site_settings` 提升 `hero_title` / `hero_title_accent` 并清理历史废弃外观列 |
| `003` | `003_drop_owner_bio.sql` | 幂等移除 `site_settings.owner_bio` |
| `004` | `004_friend_health_and_series_sub.sql` | `friend_links` 新增 24h 健康巡检状态列（`next_check_at`、`consecutive_failures`、`auto_hidden`）；`subscribers` 新增 `subscribe_series` 并更新订阅频道非空约束 |
| `005` | `005_comment_owner_flag.sql` | `comments` 新增站长鉴权标记 `is_owner` 并回填历史公开评论 |
| `006` | `006_media_perceptual_hash.sql` | `media_assets` 新增 64 位梯度感知哈希 `perceptual_hash` 及索引 |
| `007` | `007_media_visual_fingerprint.sql` | `media_assets` 新增 208 字节多维视觉指纹 `visual_fingerprint bytea` |
| `008` | `008_comment_media.sql` | 新增 `comment_media` 评论独立附件表（`sort_order BETWEEN 0 AND 2`），放宽纯图评论正文非空限制 |
| `009` | `009_system_alert_notifications.sql` | `admin_accounts` 新增 `notify_on_system_alerts`，扩展 `admin_notifications.kind` 支持 `system_alert` |
| `010` | `010_system_alert_thresholds.sql` | 新增单行系统预警阈值配置表 `system_alert_thresholds` |
| `011` | `011_media_visual_pairs.sql` | 新增三级视觉复核缓存与人工裁决表 `media_visual_pairs` |
| `012` | `012_friend_bond_config.sql` | `friend_links` 新增 `is_special_bond` 与单选部分唯一索引 |
| `013` | `013_dispatch_manager.sql` | 新增 `dispatch_events` 蓄水池表、`subscribers.pending_subscribe_*` 二次确认偏好列；`email_deliveries` 增加 `dispatch_id` / `series_id` 与新事件 `kind` |
| `014` | `014_arcade_scores.sql` | 新增电玩厅排行榜基础表 `arcade_scores` |
| `015` | `015_comment_reply_to.sql` | `comments` 新增 `reply_to_comment_id`（`ON DELETE SET NULL`）支持楼中楼精准回复定位与发信 |
| `016` | `016_arcade_game_manager.sql` | `arcade_scores` 升级通用多游戏字段（`variant`、`duration_ms`、`meta jsonb`）并回填历史 2048 成绩 |
| `017` | `017_arcade_best_score_per_player.sql` | 去重历史成绩并建立 `(game, variant, lower(nickname))` 单玩家最高分唯一索引 |
| `018` | `018_arcade_game_configs.sql` | 新增电玩厅游戏配置表 `arcade_game_configs`（上下架、排序与 LianMarkup 玩法说明） |
| `019` | `019_mail_system_v2.sql` | 新增 `mail_templates`、`mail_event_rules`；`email_deliveries` 与 `admin_notifications` 补充双事务认领令牌（`claim_token` / `email_claim_token`）与冻结正文快照；扩展访客事务邮件 `kind`；将文章/动态/评论外键升级为 `ON DELETE SET NULL` 留存审计记录 |

---

## 三、核心数据表按域总览

所有业务实体映射到 `backend/src/entities/`，表结构按功能域划分：

### 1. 认证与站点配置

- **`admin_accounts`**：管理员账号（Argon2id `password_hash`、`is_active`、通知邮箱、四类通知开关及 `notification_frequency ∈ {immediate, hourly, daily}`）。
- **`admin_sessions`**：服务端不透明会话（32 字节 SHA-256 `token_hash` 与 `csrf_token_hash`、`expires_at > created_at`、`last_seen_at`）。
- **`site_settings`**：单行全局配置（`singleton boolean PRIMARY KEY CHECK (singleton)`，含站点标题、描述、站长名、头像/刊头/首屏背景引用、`hero_title` / `hero_title_accent`、社交链接等）。
- **`system_alert_thresholds`**：单行系统体检预警阈值配置（`singleton boolean PRIMARY KEY CHECK (singleton)`，如内存/磁盘/15 分钟限流与登录失败阈值）。

### 2. 内容与分类编排

- **`categories`** / **`tags`** / **`article_tags`**：单分类 + 多标签体系；`slug` 统一校验 `^[a-z0-9]+(?:-[a-z0-9]+)*$`。
- **`series`** / **`series_chapters`**：专栏与可选章节大纲；`articles` 通过 `series_id`、`chapter_id`、`section_number` / `series_order` 绑定，并由触发器 `articles_clear_chapter` 保证换系列时不会残留跨系列章节引用。
- **`articles`**：文章正文（`body_markdown` 存 `.ly` 源码、`body_html` 存消毒后 HTML、`status ∈ {draft, published}`、状态约束保证已发布必有 `published_at`）。
- **`dynamics`** / **`dynamic_media`**：短动态与有序配图（`position BETWEEN 0 AND 8`，每条动态最多 9 张）。

### 3. 互动、评论、友链与电玩厅

- **`comments`** / **`comment_media`**：支持文章与动态（`num_nonnulls(article_id, dynamic_id) = 1`）、二级主线程 `parent_id` + 楼中楼精准回复 `reply_to_comment_id`、`is_owner` 站长标识、`status ∈ {pending, visible, hidden}`；`comment_media` 独立保存最多 3 张评论图片（`sort_order BETWEEN 0 AND 2`）。
- **`article_metrics`** / **`article_likes`** / **`dynamic_metrics`** / **`dynamic_likes`**：非负阅读与点赞计数及 32 字节 `visitor_token_hash` 幂等去重表。
- **`friend_links`**：友链目录、审核状态、单选特别同行者（`friend_links_single_special_bond_idx`）、24 小时巡检时间戳、连续失败计数与 `auto_hidden` 标志。
- **`arcade_scores`** / **`arcade_game_configs`**：可插拔游戏排行榜（`variant`、`score`、`duration_ms`、`meta jsonb`，按 `(game, variant, lower(nickname))` 保留玩家最高分）与游戏启停/排序/LianMarkup 玩法指南配置。

### 4. 媒体与视觉查重

- **`media_assets`**：基于 SHA-256（32 字节）的内容寻址元数据（`storage_key`、`card_key`、`thumb_key`、`origin ∈ {upload, fetched}`、`perceptual_hash` 与 208 字节 `visual_fingerprint`）。
- **`media_visual_pairs`**：无序媒体对（`CHECK (media_a_id < media_b_id)`，外键 `ON DELETE CASCADE`），缓存三级视觉复核分数及人工裁决（`ignored` / `confirmed`）。

### 5. 邮件系统 V2、推送蓄水池与站内通知

- **`subscribers`**：订阅者状态（`pending` / `active` / `unsubscribed`）、16 字节随机 `nonce`、三频道偏好（`subscribe_articles` / `subscribe_series` / `subscribe_dynamics`，至少勾选一项）与偏好变更二次确认暂存列（`pending_subscribe_*`）。
- **`dispatch_events`**：统一推送批次表（`channel ∈ {article, series, dynamic}`、`action ∈ {created, updated}`、`status ∈ {pending, dispatched, cancelled}`、`update_note <= 500` 字、`scheduled_at`、`max_scheduled_at`）；针对每个目标的 `pending` 态存在部分唯一索引防止同目标双批。
- **`email_deliveries`**：统一异步发件箱（订阅确认、内容更新与访客/友链事务性邮件），含 `claim_token`、`frozen_subject` / `frozen_html` / `frozen_text` 冻结快照、`dispatch_id`、`friend_link_id` 与 `context_json jsonb`。
- **`admin_notifications`**：站长站内通知与汇总发信队列，同样包含 `email_claim_token` 与冻结快照字段。
- **`mail_templates`** / **`mail_event_rules`**：邮件中心 V2 动态模板覆写与事件触发规则开关。

---

## 四、关键完整性约束与审计保留设计

1. **发布状态不变量**：`articles_publish_state_valid` 与 `dynamics_publish_state_valid` 在数据库层硬性确保 `status = 'published'` 时 `published_at IS NOT NULL`，避免异常数据导致公开读或 RSS 崩溃（对应集成测试位于 `backend/tests/data_integrity.rs`）。
2. **邮件审计留存（`ON DELETE SET NULL`）**：自 `019_mail_system_v2.sql` 起，`email_deliveries` 与 `dispatch_events` 对 `articles`、`dynamics`、`comments`、`friend_links` 的外键全部采用 `ON DELETE SET NULL`（配合 `target_title` / `context_json` / `frozen_*` 快照），确保删除文章、动态、评论或友链时**绝不级联抹除历史投递审计记录**，同时 `CHECK` 约束仅在 `status = 'pending'` 时要求外键非空（已终态记录允许目标置空）。
3. **发件箱收件人互斥约束（`email_deliveries_recipient_valid`）**：
   - 访客/友链事务邮件及测试邮件（`comment_reply`、`comment_approved`、`friend_*`、`test_email`）：必须 `subscriber_id IS NULL AND recipient_email IS NOT NULL`；
   - 订阅确认与内容推送类邮件：必须 `subscriber_id IS NOT NULL AND recipient_email IS NULL`。
4. **单评论防重复通过提醒**：部分唯一索引 `email_deliveries_comment_approved_uidx` 保证同一 `comment_id` 最多入队一封 `comment_approved` 邮件。
