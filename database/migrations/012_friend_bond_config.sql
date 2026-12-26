-- 012_friend_bond_config: 友链特别同行者标识（全站至多一条，由站长在后台手动指定）

ALTER TABLE friend_links
    ADD COLUMN IF NOT EXISTS is_special_bond boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS friend_links_single_special_bond_idx
    ON friend_links (is_special_bond)
    WHERE is_special_bond = true;
