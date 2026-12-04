# YukiLog

个人博客系统（blog.yeastar.xin）：Rust 后端 + Lit 公开站 SPA + Lit 管理端 SPA + SSR 书简版，
PostgreSQL 存储，自研标记语言 LianMarkup 渲染正文。

## 双仓库规则（最重要）

- **上游 `../LianMarkup`**：语法与解析器的**唯一修改点**（src/ tests/ examples/ docs/）
- **本仓库 `lianmarkup/`**：内嵌 crate，**只同步不修改**
- 同步方式：上游提交后，把上游 `src/*.rs`、`tests/*.rs`、`examples/first-post.ly`、`docs/*.md`
  复制进 `lianmarkup/` 对应目录，上游已移除的镜像文档也随版本移除，保持同步内容一致，然后在本仓库单独提交"同步上游"的 commit

## 结构

- `backend/`：Rust 后端。`http/` 路由；`content/` 业务（公开 API/管理 API，正按 Issue #2 重构为 `entities → domain → repo → service → handler`）；`site/` SSR 书简版；
  `markup/` .ly→HTML 渲染管线（lianmarkup + syntect + ammonia）；`ops/` media/mail/feed/seo；
  `entities/mod.rs` 全部 SeaORM 实体
- `database/`：顺序版本化数据库迁移。`database/migrations/000_base.sql` 冻结不改，后续 schema 改动一律新增递增编号文件（`001_xxx.sql`、`002_xxx.sql`……），并在 `yukilog_schema_migrations` 中自标注版本与 SHA-256 校验和，按序幂等执行
- `hanakoi/`：纯原生零构建前端（HTML + CSS + ESM JS + `<yukilog-*>` Web Components，建设中；旧 `web/` 仅作迁移期参考，完成后移除）
- `ops/`：dev-local.sh（隔离本地全栈与自动清理）/ build-release.sh / yukilog-deploy / rehearsal/（nspawn 隔离演练）
- `docs/`：项目文档，**改代码必须同步改文档**（硬要求）
- `REBUILD_PLAN.md`：长期三端重构计划文档（每轮开工前先读、结束前更新）

## 命令

- 测试：`cargo test --workspace`（backend+database+lianmarkup）
- 数据库迁移：`DATABASE_URL=... cargo run -p yukilog-migration -- up|status|verify` 或 `./database/scripts/migrate.sh up|status`
- 本地隔离联调：`./ops/dev-local.sh start` / `./ops/dev-local.sh stop`（自动清理临时 PG 与进程）
- 部署：`./ops/build-release.sh <版本戳>-<gitsha>` → 产物 scp 到服务器
  `/var/www/yukilog/incoming/` → `sudo yukilog-deploy /var/www/yukilog/incoming/<包>.tar.gz`
  （原子切换 + 自动备份 + 失败回滚；部署自动执行 `yukilog-migration up` 按序升级数据库）

## 约定

- 双前端：Lit 沉浸版给人类访客，SSR 书简版给爬虫/无 JS（`?ssr=1` 调试）。装饰性视觉
  （刊头背景、动画特效）只属 Lit，SSR 保持纸面静态
- 文章正文是 LianMarkup（`.ly`），不是 Markdown；写作/重构前加载 `lianmarkup` skill
  （可用的 LianMarkup 写作技能）或对照内嵌的 `lianmarkup/examples/first-post.ly`
- git：commit 由 agent 做，**push 一律由用户本人执行**
- 数据库是生产库，改数据前想清楚；临时文件放 `.build-tmp/`（不进 git）
- 文档同步：改行为就改 `docs/` 对应页（database/content-api/public-web/admin-web 等）
