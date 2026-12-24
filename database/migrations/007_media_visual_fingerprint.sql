-- 升级媒体视觉指纹：新增 208 字节多维视觉指纹（128 位双向 H+V dHash + 8×8 RGB 色彩网格），
-- 兼顾格式/分辨率/压缩查重与同壁纸/暗色 UI 截图防误报。

ALTER TABLE media_assets
    ADD COLUMN IF NOT EXISTS visual_fingerprint bytea;
