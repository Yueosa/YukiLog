-- 媒体资产新增 64 位梯度感知哈希（dHash），用于识别不同格式、分辨率或轻度压缩版本的同一张图片。

ALTER TABLE media_assets
    ADD COLUMN IF NOT EXISTS perceptual_hash bigint;

CREATE INDEX IF NOT EXISTS media_assets_perceptual_hash_idx
    ON media_assets (perceptual_hash)
    WHERE perceptual_hash IS NOT NULL;
