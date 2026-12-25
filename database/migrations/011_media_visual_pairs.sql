-- 011_media_visual_pairs: 媒体视觉重复三级复核缓存与人工裁决（非重复 / 确认同图分组）

CREATE TABLE IF NOT EXISTS media_visual_pairs (
    media_a_id         uuid        NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    media_b_id         uuid        NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    decision           varchar(16) NULL     CHECK (decision IS NULL OR decision IN ('ignored', 'confirmed')),
    refined_is_match   boolean     NULL,
    refined_similarity smallint    NULL     CHECK (refined_similarity IS NULL OR refined_similarity BETWEEN 0 AND 100),
    refine_level       smallint    NOT NULL DEFAULT 1 CHECK (refine_level BETWEEN 1 AND 3),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (media_a_id, media_b_id),
    CHECK (media_a_id < media_b_id)
);

CREATE INDEX IF NOT EXISTS media_visual_pairs_decision_idx
    ON media_visual_pairs (decision)
    WHERE decision IS NOT NULL;
