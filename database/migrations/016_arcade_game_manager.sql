-- 可插拔电玩厅多游戏通用排行榜扩展（保留历史 2048 列向下兼容）

ALTER TABLE arcade_scores
    ADD COLUMN IF NOT EXISTS variant varchar(32) NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS duration_ms integer CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 86400000)),
    ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 幂等回填既有 2048 记录的 variant 与 meta
UPDATE arcade_scores
SET
    variant = CASE
        WHEN game = '2048' AND board_size = 4 THEN '4x4'
        WHEN game = '2048' THEN '8x8'
        ELSE 'default'
    END,
    meta = CASE
        WHEN meta = '{}'::jsonb AND max_tile IS NOT NULL AND moves IS NOT NULL
        THEN jsonb_build_object('maxTile', max_tile, 'moves', moves)
        ELSE meta
    END
WHERE variant = 'default';

-- 放宽 2048 专属旧列非空约束，允许后续任意类型游戏将自定义指标存入 meta jsonb
ALTER TABLE arcade_scores
    ALTER COLUMN max_tile DROP NOT NULL,
    ALTER COLUMN moves DROP NOT NULL,
    ALTER COLUMN board_size DROP NOT NULL,
    ALTER COLUMN board_size DROP DEFAULT;

CREATE INDEX IF NOT EXISTS idx_arcade_scores_game_variant
    ON arcade_scores (game, variant, score DESC, created_at ASC);
