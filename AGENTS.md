# YukiLog

个人博客系统（blog.yeastar.xin）：Rust 后端 + 纯原生零构建前端（`hanakoi/` 公开站 & 管理端 SPA） + SSR 书简版，PostgreSQL 存储，自研标记语言 LianMarkup 渲染正文。

## 双仓库规则（最重要）

- **上游 `../LianMarkup`**：语法、解析器与共享正文/编辑器层的**唯一修改点**（`src/` `tests/` `examples/` `docs/` `shared/` `vendor/`）
- **本仓库 `lianmarkup/`**：内嵌 crate，**只同步不修改**
- 同步方式：上游提交后运行 `./ops/sync-lianmarkup.sh` 单向同步至 `lianmarkup/`、`hanakoi/shared/lianmarkup/` 与 `hanakoi/vendor/`，在本仓库单独提交“同步上游”的 commit

## 结构

- `backend/`：Rust 后端，严格分层 `entities → domain → repo → service → handler`（Handler 层 0 直接 SeaORM/SQL 与事务）。`http/` 路由；`content/` 公开与管理 API 边界；`site/` SSR `?ssr=1` 书简版与分流网关；`markup/` `.ly`→HTML 渲染管线；`ops/` media/mail/feed/seo
- `database/`：顺序版本化数据库迁移。`database/migrations/000_base.sql` 冻结不改，后续 schema 改动一律新增递增编号文件（`001_xxx.sql`、`002_xxx.sql`……），并在 `yukilog_schema_migrations` 中自标注版本与 SHA-256 校验和，按序幂等执行
- `hanakoi/`：纯原生零构建前端（零 Node.js / 零打包；HTML + CSS + ESM JS + `<yukilog-*>` Web Components）。分为 `shared/`（tokens/copy/core/assets/components/lianmarkup）、`vendor/`（katex/mermaid 懒加载）、`public/`（公开站）、`admin/`（管理端）
- `ops/`：`dev-local.sh`（本地隔离全栈与自动清理）/ `deploy-from-git.sh`（云端 git pull 自动判断首次安装或平滑更新）/ `build-release.sh`（零 Node 打包）/ `yukilog-deploy` / `sync-lianmarkup.sh` / `rehearsal/`（nspawn 演练）
- `docs/`：项目文档，**改代码必须同步改文档**（硬要求）
- `REBUILD_PLAN.md`：长期三端重构计划与变更日志

## 命令

- 测试：`cargo test --workspace`（`backend` + `database` + `lianmarkup`）
- 数据库迁移：`DATABASE_URL=... cargo run -p yukilog-migration -- up|status|verify` 或 `./database/scripts/migrate.sh up|status`
- 本地隔离联调：`./ops/dev-local.sh start`（`--no-build` 秒启）/ `./ops/dev-local.sh stop`（自动清理临时 PG 与进程）；修改 `hanakoi/` 刷新即生效
- 云端一键部署：`git pull && sudo ./ops/deploy-from-git.sh`（自动识别首次安装模式 vs 平滑更新模式，含备份、顺序迁移、原子切换与失败回滚）

## 约定

- 双前端：纯原生沉浸版给人类访客（`?ssr=0`），SSR 书简版给爬虫/无 JS（`?ssr=1` 调试）。装饰性视觉（首屏背景轮换、刊头背景、动效）只属沉浸版，SSR 保持纸面静态
- 文章正文是 LianMarkup（`.ly`），不是 Markdown；写作/重构前加载 `lianmarkup` skill 或对照 `lianmarkup/examples/first-post.ly`
- git：commit 由 agent 做，**push 一律由用户本人执行**
- 数据库是生产库，改数据前想清楚；临时文件放 `.build-tmp/`（不进 git）
- 文档同步：改行为就改 `docs/` 对应页（database/content-api/public-web/admin-web/architecture 等）
