-- YukiLog 增量迁移 004：
-- 1. 友链健康巡检字段（24 小时有效期续期、连续失败计数、自动下架与恢复标记）
-- 2. 订阅者新增独立「系列更新」订阅开关 subscribe_series

ALTER TABLE friend_links
    ADD COLUMN IF NOT EXISTS next_check_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    ADD COLUMN IF NOT EXISTS last_checked_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_check_status integer,
    ADD COLUMN IF NOT EXISTS last_check_error varchar(200),
    ADD COLUMN IF NOT EXISTS consecutive_failures integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS auto_hidden boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS friend_links_health_due_idx
    ON friend_links (next_check_at)
    WHERE is_visible OR auto_hidden;

ALTER TABLE subscribers
    ADD COLUMN IF NOT EXISTS subscribe_series boolean NOT NULL DEFAULT false;

ALTER TABLE subscribers
    DROP CONSTRAINT IF EXISTS subscribers_some_content_selected;

ALTER TABLE subscribers
    ADD CONSTRAINT subscribers_some_content_selected
        CHECK (subscribe_articles OR subscribe_dynamics OR subscribe_series);
