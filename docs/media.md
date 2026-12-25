# 媒体文件

媒体本体不进入 PostgreSQL，也不保存为 Base64。`YUKILOG_MEDIA_DIR` 指向发布目录
之外的持久目录：

```text
YUKILOG_MEDIA_DIR/
├── assets/   # 公开、内容寻址的文件
└── staging/  # 不公开的上传暂存文件
```

管理员通过 `POST /api/admin/media` 上传 multipart `file` 字段。接口要求有效管理
会话、匹配的 `Origin` 和 `X-CSRF-Token`。

## 规则

- 图片上限 20 MiB，视频上限 200 MiB；
- 支持 JPEG、PNG、WebP、GIF、AVIF、MP4 和 WebM；
- 依据文件魔数识别类型，不信任文件名或 multipart MIME；
- 图片边长不超过 16384，像素总量不超过一亿；
- SVG 不接受；
- 文件流式写入暂存区，同时计算 SHA-256；
- 最终路径为 `<hash-prefix>/<sha256>.<trusted-extension>`；
- 相同内容复用已有文件和 `media_assets` 记录。

## 图片变体

JPEG、PNG、WebP、GIF 图片落盘原图后，在阻塞线程池生成两档 webp 变体，
与原图同目录、同哈希前缀：

| 变体 | 文件 | 最长边 | 用途 |
| --- | --- | --- | --- |
| `card` | `<hash>.card.webp` | 1200 | 封面、列表卡片 |
| `thumb` | `<hash>.thumb.webp` | 360 | 缩略图、九宫格 |

- 等比缩放、只缩不放；GIF 取首帧；AVIF 与视频不生成变体；
- 变体使用 webp 无损编码（image-webp 目前只提供 VP8L 无损，没有纯 Rust
  有损实现）；尺寸先砍到 1200/360 后体积仍远小于原图；
- 生成失败不致命：记 warning，变体列留 `NULL`，原图照常入库；
- 变体的 storage key 记录在 `media_assets.card_key` / `thumb_key`，
  响应字段为 `card_url` / `thumb_url`（`/media/{key}`，无变体时为 `null`）；
- 消费口径：文章封面（公开 API、SSR、邮件）与 SSR 动态九宫格、邮件动态附图
  一律用 card 变体（无变体回退原图）；公开动态 API 同时给 `mediaUrls`（原图，
  灯箱用）与 `mediaCardUrls`（card）；hero 首屏背景保持原图；
- 删除媒体时变体文件一并删除；
- 存量图片用 `yukilog-admin media-backfill-variants` 回填（需要
  `DATABASE_URL` 与 `YUKILOG_MEDIA_DIR`），扫描变体列为 `NULL` 的图片资产，
  生成变体并回写，打印进度与汇总。

公开文件由 `/media/` 提供，使用一年 immutable 缓存。`ServeDir` 负责流式响应、
Range、HEAD、路径规范化和正确的 Content-Length，因此视频可以拖动和断点读取。

## 多维视觉指纹与重复图检测

- 图片入库时复用同一解码结果计算 208 字节多维视觉指纹（`visual_fingerprint`：8B 水平 dHash + 8B 垂直 dHash + 192B 8×8 RGB 色彩网格，同时写入 `perceptual_hash`），由后端统一完成两两比对；
- 判定视觉重复须同时满足四项条件：单轴汉明距离 `<= 6`、双向总距离 `<= 10/128`、8×8 RGB 全局平均色差 `<= 16` 且 90 分位局部色差 `<= 30`、宽高比差异 `<= 8%`——对改格式/缩分辨率/重压缩的同图稳定命中，同时有效排除共享壁纸或同暗色主题的不同 UI 截图误报；
- 服务启动后在后台静默补算所有 `visual_fingerprint IS NULL` 的历史图片（优先读取 360px 缩略图），新上传前若仍有缺失亦会自动补全；
- `GET /api/admin/media` 直接返回每张图命中的 `similar_peers`；字节完全相同（SHA-256 命中）时复用原记录并返回 `duplicated: true`；新图命中视觉重复时随 `similar_media` 返回，供管理端弹出左右对比窗选择「删除新图，复用旧图」或「保留新图」，同时媒体库支持「疑似重复」成簇筛选。

媒体删除前先检查全部引用（文章封面、系列封面、动态配图、站点头像、刊头背景、首屏背景、友链头像以及文章/动态正文内的本地 `/media/...` 内联引用），
仍被引用时返回 `409` 与引用清单；未被引用才删除记录并清理磁盘上的原图与
变体文件。

## 评论区独立图片附件（`comment_media`）

- 与站长创作媒体库 `media_assets` 物理与逻辑隔离，落盘于 `YUKILOG_MEDIA_DIR/assets/comments/<yyyy-mm>/<random>.*`，不进入 `#/media` 媒体库、不参与视觉重复检测、不对外暴露独立匿名上传换 URL 接口；
- 图片随评论正文通过同一 `multipart/form-data` 请求打包提交（响应只返回评论 ID 与审核状态，绝不提前暴露路径）；每条评论最多 3 张、单张上限 2 MiB，支持 JPG / PNG / WebP / GIF；
- 前端超出 2 MiB 时先弹窗/横幅提醒，经用户确认后以原生 Canvas 阶梯压缩至 2 MiB 以内（超大 GIF 会明确告知压缩后转为静态图）；
- 后端再次校验魔数与解压炸弹上限：静图解码并重编码以自动清洗 EXIF（最长边 1440px 展示图 + 360px 缩略图）；≤ 2 MiB 的 GIF 验帧后原样保存，评论区缩略图直接播动图，点击统一呼出 `openImageViewer` 灯箱；
- 删评、删文或删动态时同步清理对应磁盘文件，不留孤儿。
