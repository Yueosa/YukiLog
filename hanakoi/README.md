# hanakoi

YukiLog 纯原生零构建前端目录（HTML + CSS + ES Modules JS + `<yukilog-*>` Web Components）。

- `shared/`：全站单套设计 Token、UI 文案字典、`<yukilog-*>` 组件库、静态 SVG 资源与核心基类
- `public/`：公开站互动版（`?ssr=0`）独立 API、状态、页面与博客级阅读增强
- `admin/`：管理后台独立 API、状态、页面与轻量 `.ly` 写作工作台
- `vendor/`：锁死版本的静态单文件按需懒加载引擎（`katex`、`mermaid`）

> 建设中：待阶段 4–5 完成全部页面迁移与验收后，将彻底移除旧 `web/` 目录及 Node.js 依赖。
