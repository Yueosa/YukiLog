<div align="center">

# YukiLog ❄️

**重构 · 叙事 · 幻想**

</div>

**YukiLog** 是一个追求完全自控力的全栈个人博客系统（线上实例：[blog.yeastar.xin](https://blog.yeastar.xin)）。
项目采用 **Rust 后端** + **纯原生零构建前端（`hanakoi/`）** + **渐进增强 Askama SSR 书简版（`?ssr=1`）** + **顺序版本化 PostgreSQL**，正文由自研标记语言 **LianMarkup（`.ly`）** 驱动，内置独立解耦的双栏写作引擎 **YukiEditor**、双事务无锁 **邮件系统 V2** 与可插拔 **夜航电玩厅（`/arcade`）**。

> 本仓库仅提供博客系统源码，不附带默认壁纸、封面或头像素材；部署后请通过管理后台自行上传媒体资产。

---

## 核心特性

- **Rust 严格分层后端（`backend/`）**：基于 `Axum` + `Tokio` + `SeaORM`（PostgreSQL，零 Redis），严格隔离 `entities → domain → repo → service → http/site` 五层数据流，生产代码零 `unwrap`/`expect`。
- **纯原生零构建前端（`hanakoi/`）**：彻底零 Node.js、零打包器、零第三方前端框架；采用标准 HTML、分域 CSS Design Token、原生 ES Modules 与 `<yukilog-*>` Web Components，按路由与按功能懒加载。
- **双前端协同**：现代浏览器访问沉浸版 SPA（`?ssr=0`），爬虫、无 JS 或低兼容环境自动落入 Askama 书简版（`?ssr=1`），完整保留语义 HTML、OG/JSON-LD、搜索与无 JS 评论/点赞/订阅表单。
- **LianMarkup 与 YukiEditor**：支持旁注、折叠块、画廊图带、数学公式（KaTeX）、图表（Mermaid）与代码高亮（`syntect`），管理后台搭载独立解耦的双栏实时预览写作引擎 `<yuki-editor>`。
- **邮件系统 V2 与统一推送管理器**：支持 STARTTLS（587）与 SMTPS（465）、RFC 8058 一键退订头、10 分钟滑动蓄水池合批防风暴、自定义安全模板与管理端邮件中心（`#/mail`）。
- **媒体管线与夜航电玩厅**：支持图片/视频/音频上传、流式 RAII 暂存、有损 WebP 变体、FFmpeg 视频 `faststart` 与首帧封面、三级视觉查重，以及内置多款可插拔小游戏与跨设备短存档码的 `/arcade`。

---

## 快速开始

### 本地隔离开发

`ops/dev-local.sh` 会在 `.build-tmp/local-dev/` 下启动独立用户态 PostgreSQL 与单进程后端（直出 `hanakoi/`，修改前端文件刷新浏览器即时生效），停止时自动清理临时运行目录：

```bash
# 1. 一键构建并启动本地隔离环境（PostgreSQL :54329 + Web :3000）
./ops/dev-local.sh start

# 2. 创建本地管理员账号
./ops/dev-local.sh create-admin admin "站长"

# 3. 浏览器访问
#    公开站沉浸版：http://127.0.0.1:3000/
#    公开站书简版：http://127.0.0.1:3000/?ssr=1
#    管理后台：    http://127.0.0.1:3000/admin

# 4. 结束联调（优雅停服并清理临时目录）
./ops/dev-local.sh stop
```

### 云端首次安装与平滑更新

在 Linux VPS 上克隆仓库后，首次安装与后续更新共用同一入口：

```bash
# 首次安装或手动触发部署（自动识别首次安装 / 平滑更新模式）
sudo ./ops/deploy-from-git.sh

# 首次部署后会自动注册全局命令，后续更新只需一行：
sudo yukilog-update
```

---

## 文档导航

YukiLog 文档分为两条清晰主线：

### 1. 使用与运维指南（站长 / 部署者）

- [部署与运维指南](docs/guide/deployment.md)：VPS 首次安装、一键更新、备份恢复、`yukilog-admin` 运维命令、FFmpeg 媒体增强、systemd 服务与本地隔离开发。
- [环境变量与服务器配置](docs/guide/configuration.md)：全部 `YUKILOG_*` / `DATABASE_URL` / `RUST_LOG` 参数的权威参考（含 [`.env.example`](.env.example)）及 Nginx 1.18 反代/SSE/MIME 配置要点。
- [站点与后台使用指南](docs/guide/usage.md)：LianMarkup 写作、YukiEditor 分栏与快捷键、系列与章节、动态、评论与友链、邮件中心与订阅推送、电玩厅存档码及 `?ssr=1` 书简版。

### 2. 开发者与架构文档（贡献者 / Agent）

- [开发者与 Agent 总手册（`AGENTS.md`）](AGENTS.md)：核心红线、双仓库规范、架构门禁与按需文档索引。
- [新功能前后端开发规范（Playbook）](docs/dev/new-feature-playbook.md)：开发任意后端或前端新功能的标准步骤、反模式清单与合入前门禁。
- [系统架构与 ADR](docs/dev/architecture.md)：五层数据流闸门、五级错误链、`repo::Db/Tx`、认证/CSRF/限流与关键架构决策记录。
- [数据库与版本化迁移](docs/dev/database.md) · [公开与管理 REST API](docs/dev/api.md) · [邮件系统 V2 与订阅推送](docs/dev/mail-and-subscriptions.md) · [零构建前端架构](docs/dev/frontend.md) · [媒体与视觉查重管线](docs/dev/media.md) · [测试体系与架构门禁](docs/dev/testing.md)。

模块级速查：[数据库工具](database/README.md) · [前端目录](hanakoi/README.md) · [YukiEditor](hanakoi/yuki-editor/README.md) · [运维脚本](ops/README.md)。

---

## License

本项目采用组合授权协议：

- Source Code: [GNU AGPL-3.0](LICENSE)
- Blog Content & Creative Materials: [CC BY-NC-SA 4.0](LICENSE-CONTENT)
