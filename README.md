<div align="center">

## YukiLog ❄️

</div>

**YukiLog** 是一个追求完全自控力的全栈个人博客系统（[blog.yeastar.xin](https://blog.yeastar.xin)）。
Rust 后端 + 纯原生零构建 Web Components 前端（`hanakoi/`） + Askama SSR 书简版 + 顺序版本化 PostgreSQL，正文采用自研标记语言 **LianMarkup (`.ly`)** 渲染。

> 仓库只提供 CMS 源代码：不附带任何默认背景、封面或图片素材，站点用到的全部媒体请在部署后通过管理后台自行上传。

---

## 仓库三端结构

```text
YukiLog/
├── backend/       # Rust 后端（Axum API + ?ssr=1 书简版 + mailer/admin CLI）
├── database/      # 顺序版本化 SQL 迁移（000_base.sql、001_*.sql…）与迁移工具
├── hanakoi/       # 纯原生零构建前端（HTML + CSS + 原生 ESM JS + <yukilog-*> 组件）
├── lianmarkup/    # 上游 ../LianMarkup 只读同步副本
├── ops/           # 本地隔离开发脚本、零 Node 打包与云端一键安装/平滑更新脚本
└── docs/          # 架构、接口与运维文档
```

---

## 技术栈

**Backend (`backend/`)**
* Framework / Runtime: `Axum` + `Tokio`
* ORM / DB: `SeaORM` + `PostgreSQL`（顺序版本化 SQL 迁移，零 Redis）
* SSR: `Askama`（给爬虫与无 JS 访客提供 `?ssr=1` 书简版）
* Auth: `Argon2` + HttpOnly 会话 Cookie + 双提交 CSRF
* Markup: 自研 `LianMarkup`（`.ly`）+ `syntect` 高亮 + `ammonia` 消毒

**Frontend (`hanakoi/`)**
* **彻底零 Node.js、零 npm/pnpm、零 Vite/Webpack/框架**：纯标准 HTML + CSS + 原生 ES Modules JS + 原生 `<yukilog-*>` Web Components
* 统一设计 Token（`shared/tokens/`）、集中文案（`shared/copy/`）、静态 SVG 图标（`shared/assets/icons/`）与 21 个高内聚组件
* 共享上游 `LianMarkup` 正文排版增强与自研原生 `.ly` 源码编辑器；KaTeX / Mermaid 仅按需懒加载

**Infrastructure (`ops/`)**
* PostgreSQL + Nginx + systemd
* 一键云端 Git Pull 自动安装 / 平滑更新（`ops/deploy-from-git.sh`）
* 本地独立用户态 PG 隔离联调（`ops/dev-local.sh`）
* systemd-nspawn 隔离部署演练（`ops/rehearsal/`）

---

## 本地开发

```bash
# 一键启动本地隔离全栈（独立临时 PostgreSQL :54329 + Rust 后端 :3000 直出 hanakoi/）
./ops/dev-local.sh start
# 访问：
#   公开站互动版：http://127.0.0.1:3000/
#   公开站书简版：http://127.0.0.1:3000/?ssr=1
#   管理后台：    http://127.0.0.1:3000/admin
# 修改 hanakoi/ 下任意前端文件刷新浏览器即刻生效！

# 结束联调（自动停服并删除临时数据库目录）
./ops/dev-local.sh stop

# 全工作区测试（backend + database + lianmarkup）
cargo test --workspace
```

---

## 云端部署（自动判断首次安装 / 平滑更新）

本地 `git push` 后，在云端仓库目录直接拉取并运行一键脚本：

```bash
git pull && sudo ./ops/deploy-from-git.sh
# 或一行完成拉取并部署：
sudo ./ops/deploy-from-git.sh --pull
```

脚本根据 `/etc/yukilog/yukilog.env` 自动识别环境：
* **首次安装模式**：引导 `bootstrap-host.sh` 初始化主机、PostgreSQL 与 Nginx → 零 Node 编译打包 → 首次迁移并上线；
* **平滑更新模式**：自动同步运维脚本与 Nginx 配置 → 增量编译发布包 → 备份 + 顺序执行 SQL 迁移 + 原子切换 + 健康检查（失败自动回滚）。

详见 [运维指南](./ops/README.md) 与 [文档目录](./docs/architecture.md)。

---

## License

本项目采用组合授权协议：

* Source Code is licensed under GNU AGPL-3.0
* Blog Content and Creative Materials are licensed under CC BY-NC-SA 4.0
