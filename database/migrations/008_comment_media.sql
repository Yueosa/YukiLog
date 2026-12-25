-- 评论区图片附件支持：
-- 1) 放宽 comments.content 最小长度约束至 0，允许纯图评论（由后端保证正文与图片至少填一项）；
-- 2) 新建独立 comment_media 表，与创作媒体库 media_assets 物理及逻辑隔离，随评论级联删除。

ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_content_length;
ALTER TABLE comments
    ADD CONSTRAINT comments_content_length
    CHECK (char_length(btrim(content)) <= 5000);

CREATE TABLE IF NOT EXISTS comment_media (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    comment_id uuid NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
    storage_key text NOT NULL UNIQUE,
    thumb_key text UNIQUE,
    media_type text NOT NULL,
    byte_size bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    sort_order smallint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT comment_media_type_valid
        CHECK (media_type IN ('image/jpeg', 'image/webp', 'image/gif')),
    CONSTRAINT comment_media_size_positive
        CHECK (byte_size > 0),
    CONSTRAINT comment_media_dims_positive
        CHECK (width > 0 AND height > 0),
    CONSTRAINT comment_media_order_range
        CHECK (sort_order BETWEEN 0 AND 2)
);

CREATE INDEX IF NOT EXISTS comment_media_comment_idx
    ON comment_media (comment_id, sort_order);
