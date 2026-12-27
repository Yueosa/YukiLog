-- 017_arcade_best_score_per_player.sql
-- 每位玩家在同一游戏及模式下仅保留历史最高分纪录（忽略昵称大小写），
-- 后续更高分提交自动覆盖旧成绩，彻底防止单人刷占排行榜。

DELETE FROM arcade_scores a
USING (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY game, variant, lower(nickname)
            ORDER BY score DESC, created_at ASC, id ASC
        ) AS rn
    FROM arcade_scores
) ranked
WHERE a.id = ranked.id
  AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_arcade_scores_player_best
    ON arcade_scores (game, variant, lower(nickname));
