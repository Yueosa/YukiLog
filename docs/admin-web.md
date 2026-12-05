# 管理后台（`hanakoi/admin/`）

管理后台是纯原生零构建 Web Components 单页应用（`<yukilog-admin>`），不依赖任何前端框架或打包工具。访问 `/admin` 时由 Rust 后端直出 HTML 壳（自动注入站点标题与真实站点头像 favicon），浏览器加载 `/static/admin/app.js` 与 `hanakoi/shared/` 组件库。

## 会话与安全

- 启动时调用 `GET /api/admin/auth/session` 恢复 HttpOnly Session；未登录时渲染独立的登录卡片。
- `hanakoi/shared/core/http.js` 自动从可读 Cookie `yukilog_csrf` / `__Host-yukilog_csrf` 读取令牌放入 `X-CSRF-Token` 请求头，并附带同源 Cookie 与 429 自动重试。
- 所有写请求同时校验 `Origin`，开发环境保持 `YUKILOG_PUBLIC_ORIGIN` 与浏览器访问地址一致即可（`ops/dev-local.sh` 已自动配置为 `http://127.0.0.1:3000`）。

## 目录结构（`hanakoi/admin/`）

- `app.js`：`<yukilog-admin>` 顶层外壳（全屏沉浸式登录页 + 登录后持久化三胶囊浮动顶栏：左「站长身份信息 → 前往公开站」、中「11 项 Tab 导航面板含物理弹簧黑滑块与未读角标」、右「退出登录」；窄屏自动降级为紧凑胶囊 + 底部弹出抽屉；路由切换走局部舞台替换与方向淡入，彻底移除冗余顶栏与刷新按钮）；
- `api/client.js`：完整封装全部 `/api/admin/*` 与登录态所需的 `/api/public/site`；
- `state/store.js`：独立会话、站点信息与未读通知计数状态仓库；
- `styles.css`：引入 `hanakoi/shared/tokens/base.css` 与 `tokens.css`（采用自然窗口滚动配合顶部悬浮三胶囊）；
- `pages/`（12 个模块）：
  - `dashboard.js`（`#/`）：工作室时段问候条与待办提醒、写新文章/发新动态快捷入口、可交互 6 宫格 KPI 晶卡、2×2 内容画布（热门文章阅读/点赞分段排行 + 相对进度条直达编辑、最新消息、热门动态、最新评论）；
  - `articles.js`（`#/articles`）：文章卡片展柜工作台（持久化双层控制舱：搜索、状态分段、分类/系列/标签三维度筛选、5 档时间/标题排序、一键重置；3×3 封面文章卡片支持 `<yukilog-cover>` 自适应封面、公开页直达、点击分类/系列/标签快捷反选、发布/撤回/精选快捷操作与 `<yukilog-modal>` 删除确认；底部复用全站共享 `<yukilog-pager>` 翻页）；
  - `article-edit.js`（`#/articles/new`、`#/articles/:id`）：7:3 写作工作台，左侧挂载共享原生 `.ly` 源码编辑器 `<yukilog-editor>` 与原位后端实时预览（`POST /api/admin/markup-preview`），支持解析正文 Front Matter 一键回填元数据，右侧集中管理 Slug、摘要、封面（支持媒体选择器与外链拉取）、分类、标签、所属系列与发布设置；
  - `series.js`（`#/series`）：系列列表与章节大纲编排（支持 `GET/PUT /api/admin/series/{id}/chapters` 管理章/节结构与顺序）；
  - `dynamics.js`（`#/dynamics`）：动态列表与多图/心情编发工作台；
  - `taxonomy.js`（`#/taxonomy`）：分类与标签 CRUD；
  - `comments.js`（`#/comments`）：评论状态筛选、通过/隐藏/垃圾标记与删除；
  - `media.js`（`#/media`）：拖拽上传、外链 URL 抓取入库、站外引用扫描、一键复制链接与删除；
  - `friends.js`（`#/friends`）：友链列表、审核、CRUD、24 小时自动巡检健康状态徽标（正常 / 异常重试 / 失联自动隐藏）与单条「立即检测」；
  - `notifications.js`（`#/notifications`）：站内通知中心、全部已读、邮件通知重发/取消与频率设置；
  - `subscriptions.js`（`#/subscriptions`）：订阅者列表（含文章/系列/动态三类订阅徽标）与邮件投递日志（支持重试/取消）；
  - `settings.js`（`#/settings`）：**精简站点设置页**，管理站点基础信息、站点头像（本地优先 + 外链回退）、社交链接、沉浸式首屏（标题/高亮字/语录 + 多张轮换背景图及 `<yukilog-focal-picker>` 焦点缩放框选）、内页刊头背景图（仅选图）以及管理员改密。过时的 `#/appearance` 书签会自动平滑回落至本页。

## 已移除的历史功能

- 彻底移除了旧 `admin#/appearance` 外观工作区、主题色板/字体/圆角/导航布局/部件旋钮、`/api/admin/parts/registry` 与 iframe `postMessage` 预览；全站采用统一的 `hanakoi/shared/tokens/` 设计 Token。
