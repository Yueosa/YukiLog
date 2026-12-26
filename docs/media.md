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

- 图片上限 20 MiB，音频上限 50 MiB，视频上限 200 MiB；
- 支持 JPEG、PNG、WebP、GIF、AVIF、MP4、WebM 以及常见网页音频（MP3、OGG/Opus、WAV、FLAC、M4A、AAC）；
- 依据文件魔数识别类型，不信任文件名或 multipart MIME；
- 图片边长不超过 16384，像素总量不超过一亿；
- SVG 不接受；
- 文件流式写入暂存区，同时计算 SHA-256；
- 最终路径为 `<hash-prefix>/<sha256>.<trusted-extension>`；
- 相同内容复用已有文件和 `media_assets` 记录。

## 图片与视频变体

JPEG、PNG、WebP、GIF 图片落盘原图后，在阻塞线程池采用级联缩图（`原图 → card 1200 → thumb 360`，并直接基于 `thumb` 计算 208 字节视觉指纹，避免对 4K/5K 原图重复全分辨率遍历）与 Google `libwebp`（`method=2`、`Quality 82`，自动保留透明通道）原子生成两档**真有损 WebP** 变体，与原图同目录、同哈希前缀：

| 变体 | 文件 | 最长边 | 用途 |
| --- | --- | --- | --- |
| `card` | `<hash>.card.webp` | 1200 | 封面、列表卡片、正文静图预览、视频首帧 poster |
| `thumb` | `<hash>.thumb.webp` | 360 | 缩略图、媒体库卡片、三级视觉复核输入 |

- 图片等比缩放、只缩不放；GIF 取首帧生成变体，但正文与灯箱仍直出原图以保留动效；AVIF 跳过变体与指纹回填；
- **视频增强（软依赖 `ffmpeg` / `ffprobe`）**：上传 MP4 时纯 Rust 检测 `moov`/`mdat` 顺序，若 `moov` 位于尾部且宿主机装有 `ffmpeg`，自动执行无损 `-c copy -movflags +faststart` 重封装以秒级拖动；同时抽取首帧（0.5s 回退 0.0s，已读到分辨率时直接由 `ffmpeg` 缩放至 ≤1200px 并以高速 MJPEG 管道输出）生成有损 WebP `card.webp` / `thumb.webp` 封面并写入视频分辨率 `width`/`height`；未装 `ffmpeg` 时静默降级不阻断上传；
- **大批量上传性能**：Nginx `/api/admin/media` 启用 `proxy_http_version 1.1`、`proxy_request_buffering off` 与 300s 超时；后端移除暂存落盘强制 `fsync` 屏障与每次上传重复触发的历史指纹全表扫描；管理端通过 3 路并发流水线（`state/upload-batch.js`）+ `XMLHttpRequest` 实时字节进度与 SSE 本地写锁上传，避免串行等待与 SSE 回声全量刷新风暴；
- **文章/动态正文媒体优化**：公开 API 与 SSR 渲染正文时批量查表注入 `loading="lazy" decoding="async"` 与原图 `width`/`height`（消除 CLS）；非 GIF 本站静图自动改写 `src` 为 `card.webp` 并将原图挂在 `data-zoom-src` 供 `<yukilog-prose>` 灯箱查看原画；命中封面的 `<video>` 自动注入 `poster`、`playsinline`、`width`/`height` 并将 `preload` 降为 `none`（开页 0 字节视频流量，点播放再走 Nginx 206 Range 分片）；`<audio>` 自动补充 `preload="metadata"` 避免开页预拉完整音频；
- 删除媒体时变体文件一并删除；
- 存量媒体用 `yukilog-admin media-backfill-variants` 回填缺失变体/视频封面，传入 `--force` 可强制将历史无损 WebP 变体原地重压为有损 WebP 并刷新视频封面。

公开文件由 `/media/` 提供，使用一年 immutable 缓存。`ServeDir` 负责流式响应、
Range、HEAD、路径规范化和正确的 Content-Length，因此视频可以拖动和断点读取。

## 三级渐进视觉查重与人工分组（`media_visual_pairs`）

- **Level 1（全库粗筛）**：图片入库时复用同一解码结果计算 208 字节多维视觉指纹（`visual_fingerprint`：8B 水平 dHash + 8B 垂直 dHash + 192B 8×8 RGB 色彩网格），全库 `O(N²)` 内存筛出满足单轴距离 `<= 6`、总距离 `<= 10/128`、MAE `<= 16`、P90 `<= 30`、宽高比差 `<= 8%` 的极少数候选对；
- **Level 2（32×32 中频色差 + 归一化互相关 NCC）**：仅对穿过 Level 1 的候选对读取 360px `thumb.webp`，评估 1,024 格均值色差、P98、Top-5% 差异均值与灰度 NCC，直接筛掉「同壁纸不同弹窗/UI 截图」类假阳性，明确放行高相似重压/改格式副本；
- **Level 3（64×64 分块局部 8×8 SSIM 终审）**：仅对 Level 2 灰区图对拆分为 64 个 8×8 子块逐块计算 SSIM，要求全局均值 `>= 0.88` 且第 5 百分位最差块 `>= 0.62`；
- **结果持久化缓存 + 人工裁决**：复核结果按无序对 `(media_a_id < media_b_id)` 缓存在 `media_visual_pairs`（外键 `ON DELETE CASCADE`），支持管理端通过 `PUT /api/admin/media/duplicate-review` 手动标记为 **`ignored`（非重复，永久忽略）**、**`confirmed`（确认同图，归入「同图分组」分类）** 或 **`clear`（移出分组）**，人工裁决永远优先于算法；
- 服务启动后在后台静默补算 `visual_fingerprint IS NULL` 的历史图片；`GET /api/admin/media` 返回 `similar_peers`（待复核疑似重复）与 `confirmed_peers`（人工确认的同图多版本组）。

媒体删除前先检查全部引用（文章封面、系列封面、动态配图、站点头像、刊头背景、首屏背景、友链头像以及文章/动态正文内的本地 `/media/...` 内联引用），
仍被引用时返回 `409` 与引用清单；未被引用才删除记录并清理磁盘上的原图与
变体文件。

## 评论区独立图片附件（`comment_media`）

- 与站长创作媒体库 `media_assets` 物理与逻辑隔离，落盘于 `YUKILOG_MEDIA_DIR/assets/comments/<yyyy-mm>/<random>.*`，不进入 `#/media` 媒体库、不参与视觉重复检测、不对外暴露独立匿名上传换 URL 接口；
- 图片随评论正文通过同一 `multipart/form-data` 请求打包提交（响应只返回评论 ID 与审核状态，绝不提前暴露路径）；每条评论最多 3 张、单张上限 2 MiB，支持 JPG / PNG / WebP / GIF；
- 前端超出 2 MiB 时先弹窗/横幅提醒，经用户确认后以原生 Canvas 阶梯压缩至 2 MiB 以内（超大 GIF 会明确告知压缩后转为静态图）；
- 后端再次校验魔数与解压炸弹上限：静图解码并重编码以自动清洗 EXIF（最长边 1440px 展示图 + 360px 缩略图）；≤ 2 MiB 的 GIF 验帧后原样保存，评论区缩略图直接播动图，点击统一呼出 `openImageViewer` 灯箱；
- 删评、删文或删动态时同步清理对应磁盘文件，不留孤儿。
