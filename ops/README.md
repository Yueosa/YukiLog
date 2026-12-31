# Operations（构建、部署、同步与门禁脚本）

YukiLog 全程**零 Node.js、零前端构建工具**：构建只编译 Rust 二进制（`yukilog-server`、`yukilog-admin`、`yukilog-mailer`、`yukilog-migration`）并将纯原生前端 `hanakoi/` 原样打包。

完整生产部署步骤与配置说明见 [部署与运维指南](../docs/guide/deployment.md) 与 [环境变量与服务器配置](../docs/guide/configuration.md)；测试与门禁架构见 [测试体系与架构门禁](../docs/dev/testing.md)。

---

## 一、生产部署与更新脚本

- **`deploy-from-git.sh` / 全局命令 `yukilog-update`**：
  - 首次部署自动引导 `bootstrap-host.sh` 初始化依赖、用户、PostgreSQL、`/etc/yukilog/yukilog.env`、systemd（`yukilog-server.service` / `yukilog-mailer.service`）与 Nginx，并注册 `/usr/local/sbin/yukilog-update` 与 `/usr/local/sbin/yukilog-admin`；
  - 平滑更新默认以原仓库属主 `git pull --ff-only`（脚本自身更新后自动热重载），随后同步运维脚本、systemd 与 Nginx 配置（变更前 `nginx -t` 校验并自动回滚保护）、增量编译发布包，并调用 `yukilog-deploy` 完成「自动备份 → 顺序 SQL 迁移 → 原子切换 `current` → `/health/ready` 探活（失败自动回滚）→ reload Nginx」。

```bash
# 任意目录一键拉取并平滑更新
sudo yukilog-update

# 跳过自动拉取，直接部署当前工作区提交
sudo yukilog-update --no-pull

# 如手工定制过 Nginx 配置可跳过同步
sudo yukilog-update --no-nginx-sync
```

- **离线构建与手动发布**：

```bash
VERSION="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short=12 HEAD)"
./ops/build-release.sh "$VERSION"
# 上传至 /var/www/yukilog/incoming/ 后执行：
sudo yukilog-deploy /var/www/yukilog/incoming/yukilog-"$VERSION".tar.gz
```

- **备份、恢复与宿主机空间清理**：

```bash
sudo yukilog-backup
sudo yukilog-restore <timestamp> --confirm-restore

# 默认只读预览（dry-run），加 --apply 执行实际清理（始终保护 current 指向版本）
sudo yukilog-admin cleanup-storage
sudo yukilog-admin cleanup-storage --apply --keep-backups 2 --keep-releases 2
```

---

## 二、开发、测试与架构防漂移门禁脚本

- **`check-architecture.sh`（架构防漂移一键门禁）**：
  - 一次性校验后端五层数据流边界、`cargo clippy` 生产代码零 `unwrap`/`expect`、`hanakoi/` 零 `.mjs`、全量 `node --check` 语法、ESM 断链与静态入口闭包、四层组件依赖、电玩厅无环依赖、页面 `< 1,000` 行上限与 CSS Token 合规性；
  - 任意新功能提交合入前必须返回 `exit 0`（设 `YUKILOG_SKIP_CLIPPY=1` 可跳过 Clippy 做秒级前端与边界快检）。

```bash
./ops/check-architecture.sh
```

- **`test-integration.sh`（隔离 PostgreSQL 集成测试运行器）**：
  - 在 `.build-tmp/test-pg/` 自动寻址空闲端口启动临时用户态 PostgreSQL（`fsync=off`），运行 `cargo test --workspace --offline -- --ignored`（透传任意过滤参数），退出或 `Ctrl-C` 时自动停库并彻底清理临时目录，绝不碰系统数据库或本地开发库。

```bash
./ops/test-integration.sh
./ops/test-integration.sh --test mail_worker
```

- **`dev-local.sh`（本地全栈隔离联调）**：

```bash
./ops/dev-local.sh pull-snapshot        # 只读 SSH 拉取线上库与媒体快照到 .build-tmp/snapshots/
./ops/dev-local.sh start [--no-build]   # 独立临时 PG (:54329) + 单后端 (:3000) 直出 hanakoi/
./ops/dev-local.sh create-admin <user> "<显示名>"
./ops/dev-local.sh stop                 # 优雅停服并删除临时运行目录
```

---

## 三、上游 LianMarkup 单向同步脚本（`sync-lianmarkup.sh`）

遵循双仓库规则，上游 `../LianMarkup` 是语法、解析器、正文增强与 `vendor/` 的唯一修改点：

```bash
# 从 ../LianMarkup 单向同步至 lianmarkup/、hanakoi/shared/lianmarkup/ 与 hanakoi/vendor/，并校验解析器单测与刷新 VERSIONS.txt
./ops/sync-lianmarkup.sh

# 无需本地存在 ../LianMarkup，基于当前 lianmarkup/UPSTREAM_REV 离线重建 hanakoi/vendor/VERSIONS.txt 校验清单
./ops/sync-lianmarkup.sh --regen-manifest
```
