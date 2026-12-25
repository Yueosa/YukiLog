-- 系统运行状态预警通知与管理员邮件开关：
-- 1) admin_accounts 新增 notify_on_system_alerts（默认开启）；
-- 2) admin_notifications 放行 kind = 'system_alert'（无文章/评论/友链外键绑定，指向 /admin#/status）。

ALTER TABLE admin_accounts
    ADD COLUMN IF NOT EXISTS notify_on_system_alerts boolean NOT NULL DEFAULT true;

ALTER TABLE admin_notifications
    DROP CONSTRAINT IF EXISTS admin_notifications_kind_valid;
ALTER TABLE admin_notifications
    ADD CONSTRAINT admin_notifications_kind_valid
    CHECK (kind IN ('comment', 'friend_link_application', 'article_like', 'system_alert'));

ALTER TABLE admin_notifications
    DROP CONSTRAINT IF EXISTS admin_notifications_target_valid;
ALTER TABLE admin_notifications
    ADD CONSTRAINT admin_notifications_target_valid
    CHECK (
        (kind = 'comment' AND comment_id IS NOT NULL
            AND friend_link_id IS NULL)
        OR (kind = 'friend_link_application' AND friend_link_id IS NOT NULL
            AND article_id IS NULL AND comment_id IS NULL)
        OR (kind = 'article_like' AND article_id IS NOT NULL
            AND comment_id IS NULL AND friend_link_id IS NULL)
        OR (kind = 'system_alert'
            AND article_id IS NULL AND comment_id IS NULL AND friend_link_id IS NULL)
    );
