# 媒体处理、变体生成与视觉查重管线

YukiLog 媒体文件本体保存在发布目录之外的持久化目录 `YUKILOG_MEDIA_DIR`，不存入 PostgreSQL 也不以 Base64 内联：

```text
YUKILOG_MEDIA_DIR/
├── assets/               # 公开资产（通过 /media/* 直出，1 年 immutable + Range 支持）
│   ├── <2hex>/<sha256>.<ext>          # 创作媒体库原文件（内容寻址）
│   ├── <2hex>/<sha256>.card.webp      # 1200px 有损 WebP 展示/视频封面变体
│   ├── <2hex>/<sha256>.thumb.webp     # 360px 有损 WebP 缩略/复核变体
│   └── comments/<yyyy-mm>/<rand>.*    # 评论区独立图片附件（与创作库隔离）
└── staging/              # 私有上传暂存区（对外不可访问，RAII 自动清理）
```

> 远期接入对象存储（Cloudflare R2 / S3）的架构预留与 `/media/<storage_key>` 逻辑路径不变量见 [`docs/dev/architecture.md`（ADR-4）](architecture.md#adr-4对象存储cloudflare-r2--s3与独立-cdn-远期暂缓与兼容不变量)。

---

## 一、流式上传、RAII 暂存与魔数校验

核心实现分层位于 `backend/src/ops/media/`（零 DB/HTTP 依赖）与 `backend/src/service/media.rs`（业务编排）：

1. **流式边写边算（`ops/media/staging.rs`）**：
   - HTTP multipart 上传流通过 `StagingWriter` 直接落入 `staging/` 临时文件，边写边执行字节上限校验、增量计算 SHA-256，并截取前 `16 KiB`（`SNIFF_BYTES`）用于魔数嗅探，**严禁将大文件整块读入内存**；
   - 整个生命周期由 `StagingFileGuard` 守护：任意校验失败、客户端断连或下游数据库事务回滚时，`Drop` 自动删除暂存文件，绝不留孤儿；仅在正式原子移入 `assets/` 后才调用 `into_path()` 解除武装。
2. **严格魔数探测与安全限制（`ops/media/variants.rs`）**：
   - 仅依据文件头魔数（`infer`）识别类型与可信扩展名，完全忽略客户端文件名与 multipart `Content-Type`；**明确拒绝 SVG**；
   - 支持格式与体积上限：
     - **图片**（上限 `20 MiB`，单边 `<= 16,384 px`，总像素 `<= 100,000,000` 防解压炸弹）：JPEG、PNG、WebP、GIF、AVIF；
     - **音频**（上限 `50 MiB`）：MP3、OGG/Opus、WAV、FLAC、M4A、AAC；
     - **视频**（上限 `200 MiB`）：MP4、WebM。
   - **内容寻址秒传去重**：按 SHA-256 生成 `<sha256[0..2]>/<sha256>.<ext>` 路径；若数据库中已存在相同 SHA-256 资产，直接复用原记录并返回 `duplicated: true`。
3. **防 SSRF 远端拉取（`ops/media/fetch.rs`）**：
   - `POST /api/admin/media/fetch-url` 仅接受无凭据的 `http(s)` URL（≤ 2048 字符）、单次下载上限 `15 MiB`、最多手动跟随 3 次重定向；
   - 每次连接及重定向跳转前均解析目标域名并对**全部返回 IP 逐一拦截私网/回环/保留地址**，抵御 DNS 分拆应答与 SSRF。

---

## 二、图片与视频变体生成（FFmpeg 软依赖）

1. **有损 WebP 双档变体**：
   - JPEG、PNG、WebP、GIF 入库后在阻塞线程池执行级联缩图（`原图 → card 1200px → thumb 360px`），采用 `libwebp` 有损编码（Quality `82.0`，保留透明通道），只缩不放；
   - GIF 提取首帧生成静态缩略变体，但正文与灯箱仍直出原图保留动效；AVIF 跳过变体与视觉指纹计算。
2. **MP4 `faststart` 与首帧封面（`ops/media/video.rs`）**：
   - 纯 Rust 扫描 ISO BMFF 顶层 box 检测 `moov` 与 `mdat` 顺序；若 `moov` 位于尾部且宿主机存在 `ffmpeg`，自动执行无损 `ffmpeg -c copy -movflags +faststart` 重封装，使浏览器支持秒级拖动播放；
   - 配合 `ffprobe` / `ffmpeg` 读取视频宽高并抽取首帧生成 `card.webp` 与 `thumb.webp` 封面；宿主机未装 `ffmpeg` 时静默降级，不阻断正常上传。
3. **正文媒体渲染优化**：
   - 公开阅读 API 与 SSR 渲染正文时批量查表为本站静态图片注入 `loading="lazy" decoding="async"`、`width`/`height`（防 CLS），并将 `src` 改写为 `card.webp`、原图挂在 `data-zoom-src` 供 `<yukilog-prose>` 灯箱查看原画；
   - 本站视频自动注入 `poster`、`playsinline`、`width`/`height` 并设 `preload="none"`（开页零视频预拉流量，播放走 `206 Partial Content` Range 分片）；音频补充 `preload="metadata"`。
4. **存量回填命令**：
   - `sudo yukilog-admin media-backfill-variants` 补齐缺失的变体与视频封面；传入 `--force` 强制原地重压存量变体。

---

## 三、三级渐进视觉查重与人工裁决（`media_visual_pairs`）

为在海量图片中低成本精准发现压缩/改格式重复图并避免误报，采用三级过滤流水线：

1. **Level 1（208 字节多维视觉指纹全库粗筛）**：
   - 直接基于 `thumb` 图像计算 208 字节 `visual_fingerprint`（8B 水平 dHash + 8B 垂直 dHash + 192B `8×8×3` RGB 网格）；
   - 内存快速筛出满足单轴汉明距 `<= 6`、总距离 `<= 10`、RGB MAE `<= 16.0`、P90 `<= 30.0` 且宽高比差 `<= 8%` 的候选对。服务启动后后台协程（`service::media::spawn_hash_backfill`）自动补算历史空指纹图片。
2. **Level 2（`32×32` 中频色差 + 灰度归一化互相关 NCC）**：
   - 仅对通过 Level 1 的候选对加载 `360px` `thumb.webp`，评估 NCC、MAE、P98 与 Top-5% 差异均值，直接剔除同背景不同弹窗/UI 截图类假阳性，明确放行高相似重压副本。
3. **Level 3（`64×64` 分块局部 `8×8` SSIM 终审）**：
   - 仅对落入 Level 2 灰区的候选对拆分 64 个子块计算局部 SSIM（要求均值 `>= 0.88` 且第 5 百分位最差块 `>= 0.62`）。
4. **持久化缓存与人工裁决**：
   - 复核结果按有序主键对 `(media_a_id < media_b_id)` 缓存于 `media_visual_pairs`；
   - 管理员可通过 `PUT /api/admin/media/duplicate-review` 标记为 `ignored`（永久忽略）、`confirmed`（归入同图多版本分组）或 `clear`（清除人工标记），人工裁决优先级高于算法。

---

## 四、评论区独立图片附件（`comment_media`）

- 与创作媒体库物理与逻辑完全隔离，存放于 `assets/comments/<yyyy-mm>/<random>.*`，不进入 `#/media`、不参与视觉查重、不提供独立匿名换链接口；
- 随评论正文在同一 `multipart/form-data` 请求提交（整请求上限 `8 MiB`，每条评论最多 3 张，单张上限 `2 MiB`）；
- 后端魔数校验 + 像素炸弹防护（静图单边 `<= 8,192 px` / `<= 30M` 像素，GIF `<= 4,096 px` / `<= 16M` 像素）：静图解码重编码为 JPEG（自动剥离 EXIF，生成 1440px 展示图 + 360px 缩略图）；合规 GIF 验帧后直存保留动效；
- 任一张失败自动回滚清理本批已落盘文件；删除评论（含级联删除子回复）、删除文章或删除动态时同步清理磁盘附件。

---

## 五、引用保护删除与宿主机空间治理

- **引用保护删除**：`DELETE /api/admin/media/{id}` 先全库扫描引用（文章封面、系列封面、动态配图、站点头像、刊头背景、首屏背景、友链头像，以及文章/动态正文中的 `/media/...` 路径）。仍被引用时拒绝删除并返回 `409` 与引用位置清单；确认零引用后删库并同步清理原文件及 `card.webp` / `thumb.webp`。
- **空间清理工具（`ops/storage_cleanup.rs`）**：通过 `sudo yukilog-admin cleanup-storage` 预览（`--apply` 执行）清理历史备份、旧发布目录（始终保护 `current` 指向版本）、`incoming/`、超 24 小时孤立 `staging/` 与 systemd journal 日志。
