# Operations（构建、部署与运维）

YukiLog 全程**零 Node.js、零前端构建工具**：构建只编译 4 个 Rust 二进制并将纯原生前端 `hanakoi/` 原样打包。

## 生产目录

- Nginx 终止 TLS、高速分发 `/static/`（`current/hanakoi/`）与 `/media/`，其余路由反代至 `127.0.0.1:3000`；
- systemd 分别管理 Web 服务（`yukilog-server.service`）和 SMTP worker（`yukilog-mailer.service`）；
- `/var/www/yukilog/releases/<release>` 保存不可变发布产物；
- `/var/www/yukilog/current` 原子软链指向当前生效版本；
- `/var/lib/yukilog/media` 保存上传媒体；
- `/var/backups/yukilog` 保存数据库、媒体与环境文件备份；
- `/etc/yukilog/yukilog.env` 保存 root 只读的运行配置。

每个发布包包含 4 个 Rust 二进制（`yukilog-server`、`yukilog-admin`、`yukilog-mailer`、`yukilog-migration`）、纯原生前端 `hanakoi/` 和 `MANIFEST.sha256` 清单，不包含密钥、媒体或数据库。

---

## 推荐方式：云端 Git Pull 一键安装 / 平滑更新（`deploy-from-git.sh`）

在云端服务器克隆本仓库后，无论是全新机器还是已运行生产站，都只需跑同一个脚本：

```bash
# 本地开发完 git push 后，在云端任意目录一行完成拉取 + 平滑更新：
# （首次安装或更新完成后会自动注册全局命令 /usr/local/sbin/yukilog-update）
sudo yukilog-update

# 或直接运行仓库内脚本（默认自动以原仓库属主执行 git pull --ff-only，脚本更新后自动热重载自身）：
sudo ~/YukiLog/ops/deploy-from-git.sh

# 如需跳过自动拉取、直接部署当前工作区提交：
sudo yukilog-update --no-pull
```

脚本自动通过 `/etc/yukilog/yukilog.env` 是否存在判断运行模式：

1. **首次安装模式**（`/etc/yukilog/yukilog.env` 不存在）：
   - 引导执行 `./ops/bootstrap-host.sh`（询问域名、证书邮箱、是否安装本机 PostgreSQL，生成密钥、systemd 与 Nginx 配置）；
   - 调用 `./ops/build-release.sh` 编译 Rust 并打包 `hanakoi/`（零 Node.js）；
   - 调用 `/usr/local/sbin/yukilog-deploy` 首次建库迁移并上线，随后提示创建首个管理员和执行 `sudo yukilog-enable-https`。
2. **平滑更新模式**（`/etc/yukilog/yukilog.env` 已存在）：
   - 自动同步升级 `/usr/local/sbin/yukilog-*`、systemd unit 与 Nginx 模板（变更前做 `nginx -t` 校验，失败自动还原旧配置；如手工改过 Nginx 可传 `--no-nginx-sync`）；
   - 自动确保 `/etc/yukilog/yukilog.env` 配置了 `YUKILOG_WEB_DIR=/var/www/yukilog/current/hanakoi`；
   - 复用 `/var/www/yukilog/build-cache` 增量编译发布包（按核数限制默认并发 1~2 防小内存 OOM，可用 `--jobs N` 调整）；
   - 调用 `/usr/local/sbin/yukilog-deploy`：**自动备份 → 顺序执行未应用的 SQL 迁移 → 原子切换 `current` → 重启服务 + `/health/ready` 探针（失败自动回滚上一版本）→ reload Nginx**。

---

## 离线构建与手动发布（可选）

如果云端不装 Rust 工具链，也可以在本地/构建机打出 tar.gz 后 `scp` 到服务器发布：

```bash
# 本地打包
VERSION="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
./ops/build-release.sh "$VERSION"

# 上传到服务器 /var/www/yukilog/incoming/ 后执行
sudo yukilog-deploy /var/www/yukilog/incoming/yukilog-"$VERSION".tar.gz
```

## 本地全栈隔离开发（`dev-local.sh`）

```bash
./ops/dev-local.sh pull-snapshot   # 只读 SSH 拉取线上库与媒体快照到 .build-tmp/snapshots/
./ops/dev-local.sh start           # 独立临时 PG (:54329) + 单后端 (:3000) 托管 hanakoi/
./ops/dev-local.sh start --no-build # 复用已有二进制秒启
./ops/dev-local.sh stop            # 自动停止所有进程、关闭临时 PG 并清空临时运行目录
```

## 备份、恢复与空间清理

```bash
sudo yukilog-backup
sudo yukilog-restore 20261004T150000Z --confirm-restore

# 宿主机空间清理（默认只读预览 dry-run，绝不触碰线上媒体与 current 指向版本）
sudo yukilog-admin cleanup-storage
# 确认预览清单后执行实际清理（默认保留最新 3 份备份与 2 个发布，清空 incoming 与 24h 前孤立 staging，journalctl 压至 200M，保留 build-cache）
sudo yukilog-admin cleanup-storage --apply
# 按需自定义保留份数或顺带清理编译缓存：
sudo yukilog-admin cleanup-storage --apply --keep-backups 2 --keep-releases 2 --include-build-cache
```

`deploy-from-git.sh` / `bootstrap-host.sh` 会同步注册全局入口 `/usr/local/sbin/yukilog-admin`（自动加载 `/etc/yukilog/yukilog.env` 并转交 `current/bin/yukilog-admin`），无需手工 `source` 或拼写完整二进制路径。

备份目录包含 PostgreSQL custom dump、媒体压缩包、环境文件副本、release 路径与校验清单；恢复会先导入临时数据库校验成功后才原子交换，旧库与旧媒体均保留不删。
