-- 012_friend_bond_config: 友链特别羁绊标识（全站至多一条）与历史数据回填

ALTER TABLE friend_links
    ADD COLUMN IF NOT EXISTS is_special_bond boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS friend_links_single_special_bond_idx
    ON friend_links (is_special_bond)
    WHERE is_special_bond = true;

UPDATE friend_links
SET is_special_bond = true
WHERE id = (
    SELECT id FROM friend_links
    WHERE is_visible = true
      AND (lower(url) LIKE '%cheese-zzz.cloud%' OR lower(name) = 'kal')
    ORDER BY sort_order ASC, created_at ASC
    LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM friend_links WHERE is_special_bond = true);
