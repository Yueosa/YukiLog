# 环境变量与服务器配置

本文档是 YukiLog 运行时环境变量与反向代理配置的权威参考。完整可复制模板见仓库根目录 [`.env.example`](../../.env.example)。

---

## 一、运行时环境变量一览

### 1. 核心服务与数据库

| 变量名 | 必填 | 默认值 | 说明与校验规则 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | 无 | PostgreSQL 连接串，供 `yukilog-server`、`yukilog-mailer`、`yukilog-admin`、`yukilog-migration` 共用 |
| `YUKILOG_LISTEN_ADDR` | 否 | `127.0.0.1:3000` | `yukilog-server` 监听的 `IP:Port`（合法 `SocketAddr`）；生产环境仅监听回环地址并交由 Nginx 反代 |
| `YUKILOG_PUBLIC_ORIGIN` | 是 | 无 | 站点公开源站（必须是无路径、无查询串的 `http://` 或 `https://` origin，如 `https://blog.yeastar.xin`）。以 `https://` 开头时自动启用 `__Host-` 前缀与 `Secure` Cookie；同时用于写请求 `Origin` 校验、RSS/Sitemap 绝对链接与邮件内正文/确认/退订链接 |
| `YUKILOG_MEDIA_DIR` | 是 | 无 | 持久化媒体根目录（须位于发布目录之外，如 `/var/lib/yukilog/media`）；运行期使用 `<dir>/assets/`（公开 `/media/`）与 `<dir>/staging/`（私有上传暂存） |
| `YUKILOG_WEB_DIR` | 否 | `hanakoi` | 纯原生前端目录路径（生产环境为 `/var/www/yukilog/current/hanakoi`）。若目录中不存在 `public/app.js`，所有访客自动回退至 `?ssr=1` 书简版 |
| `YUKILOG_SUBSCRIPTION_SECRET` | 是 | 无 | 订阅确认与退订令牌的 HMAC-SHA-256 签名密钥，**至少 32 字节**（建议 `openssl rand -hex 32`） |

### 2. 邮件系统与 SMTP 发信

所有 SMTP 凭据仅从进程环境读取，绝不写入数据库、日志或公开/管理接口响应。

| 变量名 | 必填 | 默认值 | 说明与边界取值 |
| --- | --- | --- | --- |
| `YUKILOG_MAIL_ENABLED` | 否 | `false` | 全局邮件总开关。**只有精确设为 `true`** 才开启公开订阅表单、推送蓄水池与 `yukilog-mailer`；关闭时公开订阅接口返回 `503`、历史管理提醒标记为 `suppressed` 不积压补发 |
| `YUKILOG_SMTP_HOST` | 发信时必填 | 无 | SMTP 服务器主机名 |
| `YUKILOG_SMTP_PORT` | 否 | `587` | SMTP 端口号（`u16`）。配合 `YUKILOG_SMTP_TLS_MODE` 留空时：`465` 自动启用隐式 TLS（SMTPS），其他端口默认 STARTTLS |
| `YUKILOG_SMTP_TLS_MODE` | 否 | 按端口自动判定 | 显式覆盖 TLS 传输模式，大小写不敏感：`starttls`（显式升级 TLS）或 `smtps` / `tls` / `implicit`（隐式 TLS）。留空时 `465 → smtps`，其余端口 → `starttls`；不接受明文模式 |
| `YUKILOG_SMTP_TIMEOUT_SECS` | 否 | `20` | 单次 SMTP 连接/投递超时秒数，代码自动裁剪在 `5..=120` 范围内 |
| `YUKILOG_SMTP_USERNAME` | 发信时必填 | 无 | SMTP 登录用户名 |
| `YUKILOG_SMTP_PASSWORD` | 发信时必填 | 无 | SMTP 登录密码或授权码 |
| `YUKILOG_SMTP_FROM` | 发信时必填 | 无 | RFC 5322 发件人格式，如 `"YukiLog <blog@example.com>"` |
| `YUKILOG_MAIL_DIGEST_DELAY_SECS` | 否 | `600` | 内容发布/更新蓄水池（Dispatch Reservoir）默认合并窗口秒数，自动裁剪在 `0..=86400`。连续发布时窗口向后滑动，但受 `min(3 * delay, 1800)`（且不小于 `delay`）封顶，防止无限推迟；设为 `0` 可关闭合并延迟立即到期 |
| `YUKILOG_MAILER_POLL_SECS` | 否 | `5` | `yukilog-mailer` 队列空闲时的轮询间隔秒数，自动裁剪在 `1..=300`；处理到任务后自动切为 1 秒快轮询，遇到临时故障按 `2s → 4s → … → 60s` 指数退避 |

### 3. 后台任务与日志

| 变量名 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `YUKILOG_FRIEND_CHECK_ENABLED` | 否 | `true` | 友链 24 小时后台健康巡检开关（仅在设为 `false` 或 `0` 时关闭）；关闭后不影响后台手动点击「立即检测」 |
| `RUST_LOG` | 否 | `yukilog_server=info,tower_http=info`（server）<br>`yukilog_server=info`（mailer） | Rust `tracing_subscriber` 日志过滤表达式 |

---

## 二、Nginx 反向代理配置要点

官方生产模板位于 [`ops/nginx/yukilog.conf`](../../ops/nginx/yukilog.conf)，由 `deploy-from-git.sh` 自动同步并在变更前执行 `nginx -t` 校验。如果你手工维护 Nginx，务必保留以下关键配置：

### 1. Nginx 1.18 MIME 与 gzip 兼容

- **严禁 `.mjs` 静态脚本**：Ubuntu 20.04 默认 Nginx 1.18 的 `mime.types` 仅识别 `.js` 而不识别 `.mjs`，YukiLog 所有前端 ESM 模块与 `hanakoi/vendor/` 单文件引擎一律使用 `.js` 后缀。
- **显式开启 `gzip_types`**：Ubuntu 默认 Nginx 仅压缩 `text/html`，模板已显式压缩 `text/css`、`application/javascript`、`text/javascript`、`application/json`、`application/xml`、`application/rss+xml`、`image/svg+xml` 与字体。

### 2. 静态目录与缓存策略

- `/static/vendor/` 与 `/static/shared/assets/fonts/`：`expires 1y` + `Cache-Control: public, immutable`（锁版本静态引擎与自托管 WOFF2 字体切片）。
- `/static/`：指向 `/var/www/yukilog/current/hanakoi/`，`Cache-Control: public, max-age=300, must-revalidate`（依赖 ETag 按需重验）。
- `/media/`：指向 `/var/lib/yukilog/media/assets/`，`expires 1y`，支持 `Range` 断点拖动视频/音频。

### 3. SSE、媒体大文件上传与真实 IP

- **管理台 SSE（`location = /api/admin/events`）**：必须配置 `proxy_http_version 1.1`、`proxy_set_header Connection ""`、`proxy_buffering off`、`proxy_cache off`、`gzip off` 与长读超时（模板为 `1h`），否则事件会被代理缓冲或提前断开。
- **媒体上传（`location = /api/admin/media`）**：`client_max_body_size 201m`（匹配后端 200 MiB 视频上限 + multipart 边界开销）、`proxy_request_buffering off`（直通流式写入暂存区）、`proxy_read_timeout 300s` / `proxy_send_timeout 300s`。
- **评论附件上传**：`/api/(articles|dynamics)/[^/]+/comments` 配置 `client_max_body_size 8m`（匹配后端 `MAX_COMMENT_MULTIPART_BYTES`）。
- **回环反代真实 IP**：后端 `http::rate_limit::client_ip` **仅当 TCP 对端是回环地址时**才信任 `X-Real-IP` 请求头，因此所有 `proxy_pass http://127.0.0.1:3000` 均须传递 `proxy_set_header X-Real-IP $remote_addr;`。
- **分层限流与安全头**：Nginx 模板设置了 `yukilog_api`（`10r/s`）、`yukilog_search`（`4r/s`）与写操作专属 `yukilog_writes`（`12r/m`，仅统计 `POST/PUT/DELETE`），并为 `/admin` 启用更严格的 `Content-Security-Policy`（禁止内联脚本）。

---

## 三、systemd 服务安全加固

生产单元模板 [`ops/systemd/yukilog-server.service`](../../ops/systemd/yukilog-server.service) 与 [`ops/systemd/yukilog-mailer.service`](../../ops/systemd/yukilog-mailer.service) 均开启了最小权限隔离：

- `ProtectSystem=strict` + `ReadOnlyPaths=/var/www/yukilog`，仅 `yukilog-server.service` 授予 `ReadWritePaths=/var/lib/yukilog`；
- `NoNewPrivileges=true`、`PrivateTmp=true`、`ProtectHome=true`、`MemoryDenyWriteExecute=true`；
- 通过 `EnvironmentFile=/etc/yukilog/yukilog.env` 注入敏感配置。
