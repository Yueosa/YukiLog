-- 404 彩蛋《夜樱 2048》排行榜成绩表
CREATE TABLE IF NOT EXISTS arcade_scores (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    game       varchar(32) NOT NULL DEFAULT '2048',
    nickname   varchar(40) NOT NULL,
    score      integer NOT NULL CHECK (score >= 0 AND score <= 10000000),
    max_tile   integer NOT NULL CHECK (max_tile >= 2 AND max_tile <= 1048576),
    moves      integer NOT NULL CHECK (moves >= 1 AND moves <= 200000),
    board_size smallint NOT NULL DEFAULT 8 CHECK (board_size IN (4, 8)),
    ip_hash    varchar(64) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_arcade_scores_leaderboard
    ON arcade_scores (game, board_size, score DESC, max_tile DESC, created_at ASC);
