-- 018_arcade_game_configs: 电玩厅游戏上架开关、排序权重与 LianMarkup 玩法/制作说明配置表。

CREATE TABLE IF NOT EXISTS arcade_game_configs (
    game         varchar(32) PRIMARY KEY,
    enabled      boolean NOT NULL DEFAULT true,
    sort_order   integer NOT NULL DEFAULT 0,
    guide_source text NOT NULL DEFAULT '',
    guide_html   text NOT NULL DEFAULT '',
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT arcade_game_configs_game_non_empty CHECK (char_length(btrim(game)) BETWEEN 1 AND 32),
    CONSTRAINT arcade_game_configs_sort_order_range CHECK (sort_order BETWEEN -999 AND 999),
    CONSTRAINT arcade_game_configs_guide_len CHECK (char_length(guide_source) <= 20000)
);

DROP TRIGGER IF EXISTS arcade_game_configs_set_updated_at ON arcade_game_configs;
CREATE TRIGGER arcade_game_configs_set_updated_at
    BEFORE UPDATE ON arcade_game_configs
    FOR EACH ROW EXECUTE FUNCTION yukilog_set_updated_at();
