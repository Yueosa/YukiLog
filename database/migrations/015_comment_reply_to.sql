-- 评论精确回复目标（支持二级楼层内记录三级及以上 @某人 回复目标）
ALTER TABLE comments
    ADD COLUMN IF NOT EXISTS reply_to_comment_id uuid REFERENCES comments(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_comments_reply_to
    ON comments (reply_to_comment_id) WHERE reply_to_comment_id IS NOT NULL;
