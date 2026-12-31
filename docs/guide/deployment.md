# 部署与运维指南

本指南面向在 Linux VPS 上部署、更新、备份与维护 YukiLog 的站长，以及在本地搭建隔离开发环境的开发者。YukiLog 全程**零 Node.js、零前端构建工具**，构建产物仅包含 Rust 二进制文件与纯原生前端目录 `hanakoi/`。

---

## 一、生产环境拓扑与目录约定

标准单机部署由 **Nginx + PostgreSQL + 两个 systemd 服务** 组成：

- **Nginx**：终止 HTTPS/TLS，高速直出 `/static/`（`hanakoi/`）与 `/media/`（持久化媒体资产），其余请求反代至本机 `127.0.0.1:3000`。
- **systemd 服务**：
  - `yukilog-server.service`：Web API、页面分流网关、SSR 书简版以及后台任务（PostgreSQL `LISTEN/NOTIFY` SSE 事件桥、友链健康巡检、视觉指纹回填、系统状态巡检）。
  - `yukilog-mailer.service`：独立异步 SMTP 投递 Worker，仅在 `YUKILOG_MAIL_ENABLED=true` 时运行。
- **关键目录**：
  - `/etc/yukilog/yukilog.env`：root 只读（`0600`）的运行期环境变量配置。
  - `/var/www/yukilog/releases/<version>`：不可变发布目录（含 `yukilog-server`、`yukilog-admin`、`yukilog-mailer`、`yukilog-migration`、`hanakoi/` 与 `MANIFEST.sha256`）。
  - `/var/www/yukilog/current`：原子软链，指向当前生效版本。
  - `/var/lib/yukilog/media`：持久化媒体根目录（`assets/` 公开资产与 `staging/` 私有暂存区，位于发布目录之外）。
  - `/var/backups/yukilog`：自动与手动生成的数据库/媒体/配置备份。

---

## 二、VPS 首次安装（`deploy-from-git.sh` / `bootstrap-host.sh`）

前置要求：Ubuntu/Debian 系 Linux 主机、已安装 Rust 工具链（`cargo` / `rustup`），域名 DNS A/AAAA 记录已指向服务器 IP。

在服务器克隆仓库后直接执行一键部署脚本：

```bash
git clone <your-repo-url> ~/YukiLog
cd ~/YukiLog
sudo ./ops/deploy-from-git.sh
```

脚本检测到 `/etc/yukilog/yukilog.env` 不存在时，自动进入**首次安装模式**：

1. **主机初始化（`ops/bootstrap-host.sh`）**：交互询问站点域名、Certbot 通知邮箱、是否安装本机 PostgreSQL（或填写外部 `DATABASE_URL`）；自动创建 `yukilog` 系统用户、目录权限、数据库与强随机密码、`/etc/yukilog/yukilog.env`、systemd 单元、Nginx 初始配置及全局运维脚本 `/usr/local/sbin/yukilog-*`。
   - 非交互自动化场景可通过环境变量预填：`YUKILOG_DOMAIN`、`YUKILOG_CERT_EMAIL`、`YUKILOG_INSTALL_POSTGRES`、`YUKILOG_DATABASE_URL`。
2. **零 Node 编译打包（`ops/build-release.sh`）**：编译工作区全部二进制并将 `hanakoi/` 原样打包为发布归档。
3. **首次迁移与上线（`yukilog-deploy`）**：顺序执行 PostgreSQL 迁移（`yukilog-migration up`）、原子切换 `current` 软链、启动 `yukilog-server.service` 并探活 `/health/ready`。

### 首次上线后必做两步

```bash
# 1. 创建首个管理员账号（交互输入密码，至少 12 位，不留 shell 历史）
sudo yukilog-admin create-admin <username> "<显示名>"

# 2. 签发 Let's Encrypt 证书并切换完整 HTTPS Nginx 模板
sudo yukilog-enable-https
```

> 如需启用邮件订阅与通知，请参考 [环境变量与服务器配置](configuration.md) 补齐 SMTP 参数并设 `YUKILOG_MAIL_ENABLED=true`，然后执行 `sudo systemctl enable --now yukilog-mailer.service` 并重启 `yukilog-server.service`。

### 可选依赖：FFmpeg 视频增强

视频上传不强依赖外部工具，但建议在服务器安装 `ffmpeg`（附带 `ffprobe`）：

```bash
sudo apt-get install -y ffmpeg
```

安装后，YukiLog 上传 MP4 时会自动检测 `moov`/`mdat` 顺序并无损执行 `-movflags +faststart`（支持秒级拖动），同时抽取首帧生成有损 WebP `card.webp` / `thumb.webp` 封面并记录视频分辨率。未安装 `ffmpeg` 时静默降级，不阻断视频入库。

---

## 三、平滑更新与离线发布

首次部署完成后，`/usr/local/sbin/yukilog-update` 会自动绑定到仓库路径（`/etc/yukilog/repo-path`）。后续在服务器任意目录执行：

```bash
# 默认以原仓库属主执行 git pull --ff-only，脚本自身更新后自动热重载并完成平滑部署
sudo yukilog-update

# 跳过 git pull，直接部署当前工作区提交
sudo yukilog-update --no-pull

# 常用可选参数
sudo yukilog-update --jobs 2          # 指定 Cargo 并发度（默认 1~2 防小内存 OOM）
sudo yukilog-update --no-nginx-sync   # 跳过自动同步 Nginx 模板
sudo yukilog-update --version <VER>   # 指定发布版本号
```

平滑更新模式会自动完成以下闭环：

1. 同步最新 `/usr/local/sbin/yukilog-*`、systemd 单元与 Nginx 配置（变更前 `nginx -t` 校验，失败自动回滚配置）；
2. 复用 `/var/www/yukilog/build-cache` 增量编译发布包；
3. 调用 `yukilog-deploy`：**自动备份 → 顺序执行增量 SQL 迁移 → 原子切换 `current` → 重启服务并探活 `/health/ready`（失败自动回滚上一版本）→ reload Nginx**。

### 离线构建机打包（可选）

如果目标 VPS 不装 Rust 工具链，可在本地或构建机打包后上传部署：

```bash
VERSION="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
./ops/build-release.sh "$VERSION"
# 上传至服务器 /var/www/yukilog/incoming/ 后执行：
sudo yukilog-deploy /var/www/yukilog/incoming/yukilog-"$VERSION".tar.gz
```

---

## 四、`yukilog-admin` 运维命令

部署后可直接使用全局包装脚本 `sudo yukilog-admin`（自动加载 `/etc/yukilog/yukilog.env` 并调用当前生效版本二进制）：

| 命令 | 说明 |
| --- | --- |
| `sudo yukilog-admin create-admin <username> <display-name>` | 交互式创建管理员账号（密码至少 12 位，Argon2id 哈希落库） |
| `sudo yukilog-admin media-backfill-variants [--force]` | 为存量图片/视频补生成有损 WebP 变体与视频封面；加 `--force` 强制重压存量变体 |
| `sudo yukilog-admin cleanup-storage [--apply] [...]` | 宿主机空间清理。**默认只读预览（dry-run）**，加 `--apply` 后实际删除 |

`cleanup-storage` 默认保留最近 3 份备份与最近 2 个发布（始终保护 `current` 软链指向版本）、清空 `incoming/` 与超过 24 小时的孤立 `staging/` 暂存文件、将 systemd journal 压至 `200M`，并默认保留 `build-cache`。可按需组合：

```bash
sudo yukilog-admin cleanup-storage --apply --keep-backups 2 --keep-releases 2 --include-build-cache
```

> 管理员修改密码请在后台 **设置页（`/admin/#/settings`）** 操作（同一事务更新密码哈希并吊销该账号所有旧会话）；若遗忘所有账号密码，可通过 `sudo yukilog-admin create-admin` 新建管理员登录后接管处理。

---

## 五、备份与灾难恢复

```bash
# 手动触发一次全量备份（生成在 /var/backups/yukilog/<timestamp>/）
sudo yukilog-backup

# 按时间戳目录恢复（须显式传入 --confirm-restore）
sudo yukilog-restore <timestamp> --confirm-restore
```

每份备份目录包含 PostgreSQL custom dump、媒体归档、环境文件副本、版本路径与校验清单。`yukilog-restore` 会先将 dump 导入临时库校验完整性，确认无误后再原子切换，原有数据库与媒体目录均保留备份以防误操作。

### 常用服务排查命令

```bash
# 查看服务状态与实时日志
systemctl status yukilog-server.service yukilog-mailer.service
journalctl -u yukilog-server.service -n 100 --no-pager
journalctl -u yukilog-mailer.service -n 100 --no-pager

# 检查数据库迁移版本与校验和
sudo bash -c 'set -a && source /etc/yukilog/yukilog.env && set +a && /var/www/yukilog/current/bin/yukilog-migration status'
sudo bash -c 'set -a && source /etc/yukilog/yukilog.env && set +a && /var/www/yukilog/current/bin/yukilog-migration verify'

# 健康检查端点
curl -fsS http://127.0.0.1:3000/health/live
curl -fsS http://127.0.0.1:3000/health/ready
```

---

## 六、本地全栈隔离开发（`ops/dev-local.sh`）

`ops/dev-local.sh` 在 `.build-tmp/local-dev/` 下启动独立用户态 PostgreSQL（默认端口 `54329`，不碰系统 PG）与 `yukilog-server`（默认端口 `3000`，直接托管工作区 `hanakoi/`）：

```bash
./ops/dev-local.sh pull-snapshot [--db-only|--media-only]  # 只读 SSH 拉取线上脱敏/只读快照到 .build-tmp/snapshots/
./ops/dev-local.sh start [--fg] [--no-build]               # 启动隔离环境（--no-build 复用已有二进制秒启）
./ops/dev-local.sh status                                  # 查看进程与快照状态
./ops/dev-local.sh create-admin <用户名> <显示名>           # 在本地临时库创建管理员
./ops/dev-local.sh psql                                    # 连接本地临时 PostgreSQL
./ops/dev-local.sh stop                                    # 优雅停服并删除临时运行目录（保留 snapshots/）
./ops/dev-local.sh purge                                   # 停止并彻底清空临时目录与 snapshots/
```

更多脚本实现细节与测试工具见 [运维脚本说明](../../ops/README.md) 与 [环境变量与服务器配置](configuration.md)。
