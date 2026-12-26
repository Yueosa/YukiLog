# 管理后台（`hanakoi/admin/`）

管理后台是纯原生零构建 Web Components 单页应用（`<yukilog-admin>`），不依赖任何前端框架或打包工具。访问 `/admin` 时由 Rust 后端直出 HTML 壳（自动注入站点标题与真实站点头像 favicon），浏览器加载 `/static/admin/app.js` 与 `hanakoi/shared/` 组件库。

## 会话与安全

- 启动时调用 `GET /api/admin/auth/session` 恢复 HttpOnly Session；未登录时渲染独立的登录卡片。
- `hanakoi/shared/core/http.js` 自动从可读 Cookie `yukilog_csrf` / `__Host-yukilog_csrf` 读取令牌放入 `X-CSRF-Token` 请求头，并附带同源 Cookie 与 429 自动重试。
- 所有写请求同时校验 `Origin`，开发环境保持 `YUKILOG_PUBLIC_ORIGIN` 与浏览器访问地址一致即可（`ops/dev-local.sh` 已自动配置为 `http://127.0.0.1:3000`）。

## 目录结构（`hanakoi/admin/`）

- `app.js` / `app.css`：`<yukilog-admin>` 顶层外壳（全屏沉浸式登录页 + 登录后持久化三胶囊浮动顶栏：左「站长身份信息 → 前往公开站」、中「13 项等宽两字 Tab 导航面板含物理弹簧黑滑块与未读角标」、右「退出登录」；`<= 1180px` 紧凑顶栏、`<= 960px` 降级为底部弹出抽屉；建立 `.admin-shell → .admin-main → .admin-stage → 子页 :host` 全链路纵向 Flex 撑高，确保全部列表页跨任意分辨率吃满 `100dvh` 且分页条稳贴底部）；
- `components/` & `shared/`：管理端共享组件库（`<yukilog-admin-list-page>`、`<yukilog-filter-bar>`、`page-fit.js` 动态视口容量计算器）与共享编辑器外壳样式 `shared/editor-shell.css`；全部列表与展柜页基于真实视口可用高度自动适配每页条数并叠加底部 `position: sticky` 分页栏，跨任意分辨率吃满 `100dvh` 且分页常驻底边；
- `api/client.js`：完整封装全部 `/api/admin/*` 与登录态所需的 `/api/public/site`；
- `state/store.js`：独立会话、站点信息、未读通知计数与 **SSE 实时事件流**（`EventSource('/api/admin/events')` + `visibilitychange` 切回标签页兜底同步，支持按作用域增量静默拉取与本端写操作自激抑制，新评论与友链申请毫秒级高亮红点并轻提示，绝不打断编辑页草稿）；
- `styles.css`：引入 `hanakoi/shared/tokens/base.css` 与 `tokens.css`（采用自然窗口滚动配合顶部悬浮三胶囊）；
- `pages/`（16 个模块）：
  - `dashboard.js`（`#/`）：工作室时段问候条与待办提醒、写新文章/发新动态快捷入口、可交互 6 宫格 KPI 晶卡、2×2 内容画布（热门文章阅读/点赞分段排行 + 相对进度条直达编辑、最新消息、热门动态、最新评论）；
  - `articles.js`（`#/articles`）：文章卡片展柜工作台（单栏紧凑控制条：搜索、状态分段、分类/系列筛选、5 档时间/标题排序与重置；响应式 4/3/2/1 列自然高度卡片每页 12 篇 + 吸底 `<yukilog-pager>` 与键盘 `←/→` 翻页；精选/发布/撤回走单卡原地 DOM 更新，零整页重绘与封面闪烁）；
  - `article-edit.js`（`#/articles/new`、`#/articles/:id`）：7:3 一屏 `100dvh` 持久化写作工作台，顶栏左上复用全站共享 `<yukilog-back-pill>` 自动显示真实来源（如「返回正文外链扫描」「返回概览」「返回文章列表」）并无损回退；左侧 `<yukilog-editor>` 与 `<yukilog-prose>` 实时预览并存切换（不丢光标与撤销栈，支持 `Ctrl+S` 保存）；通过 `state/front-matter.js` 在打开文章与编辑输入时实时解析 `title`/`slug`/`summary`/`category`/`series`/`tags` 并与右侧表单比对，**仅在存在真实差异或未匹配项时**显示可忽略提示条，点击弹出 `<yukilog-modal>` 二次确认差异弹窗（逐项勾选覆盖、仅自动创建缺失标签、缺失分类/系列明确标出跳过、导入后原样保留正文顶部 `---` 块）；右侧以「紧凑封面状态横条 + 一屏双列元数据面板（分类/系列并排 + 聚焦浮出下拉的 `<yukilog-tag-input>` + 摘要与评论开关）」及文章检查区收纳字段与诊断，空间不足时由面板统一滚动；
  - `series.js`（`#/series`）：系列卡片展柜（单栏控制条支持搜索、精选分段、3 档排序与重置；响应式 4/3/2/1 列自然高度卡片每页 12 个 + 吸底 `<yukilog-pager>` 与键盘 `←/→` 翻页；切换精选原地更新零重绘）；
  - `series-edit.js`（`#/series/new`、`#/series/:id`）：独立系列编辑与可视化分章大纲工作台（顶栏复用 `<yukilog-back-pill>` 来源感知返回与 `Ctrl+S` 一键保存；左栏紧凑封面横条 + 系列基础信息；右栏支持新建/改名/上下排序/解散分章、批量多选收录文章弹窗、跨章/未分章转移、原位编辑 `series_title` 短标题与直达文章编辑，完整对接 `GET/PUT /api/admin/series/{id}/chapters` 双形态结构）；
  - `dynamics.js`（`#/dynamics`）：动态卡片展柜（单栏控制条支持搜索、状态分段、心情筛选与 4 档时间排序；响应式 3/2/1 列自然高度卡片每页 12 条 + 吸底 `<yukilog-pager>` 与键盘 `←/→` 翻页；已发布卡片右上提供「前台查看 ↗」直达 `/dynamics/<short_id>`，底栏内置共享 `<yukilog-action-menu>` 支持「复制动态链接 / 保存动态为图片 / 复制动态为图片」，缩略图直开全屏灯箱画廊，发布/撤回单卡原地更新零重绘）；
  - `dynamic-edit.js`（`#/dynamics/new`、`#/dynamics/:id`）：独立动态编辑与发布工作台（顶栏复用 `<yukilog-back-pill>`、已发布动态显示共享 `<yukilog-action-menu>` 分享按钮与 `Ctrl+S` 保存；左栏全高 `<yukilog-editor>` 与原位实时预览并存切换；右栏支持 12 组预设心情+历史心情快捷胶囊与完全自定义输入、支持点击/拖拽/粘贴 3 路并发直接上传图片（内置 `<yukilog-progress>` 实时字节进度条、速率显示与取消按钮）+ 分类媒体库选图，已选配图支持全屏灯箱放大、左右调序与移除）；
  - `categories.js`（`#/categories`，旧 `#/taxonomy` 自动平滑落入）：分类双栏工作台（左栏分类搜索、直观 `↑/↓` 排序、篇数占比条与编辑/删除；右栏展示该分类归属文章、单篇/整批迁移分类、直达公开页 `/articles?category=<slug>` 与共享 `<yukilog-pager>` 分页）；
  - `tags.js`（`#/tags`）：标签双栏工作台（左栏搜索、`全部 / 使用中 / 闲置` 分段、热度排序、一键批量清理闲置标签与 3 列分页标签矩阵；右栏展示关联文章、单篇摘除标签、无损合并标签至目标标签并删除旧标签、直达公开页 `/articles?tag=<slug>`）；
  - `comments.js`（`#/comments`）：评论双栏工作台（左栏自动汇总全站「有评论的文章与动态」索引，含总数、待审提醒与一键直达公开评论区 `↗`；右栏单栏控制条支持按正文/昵称/邮箱/网站/来源搜索、状态分段、来源筛选与时间排序，分页评论流接入共享 `<yukilog-pager>` 与键盘 `←/→`，每条评论渲染多级回退真实头像、仅由服务端鉴权写入的「站长」标、站点域名链接、邮箱与评论附图缩略图（GIF 缩略图直接动、点击灯箱看大图），支持直达公开文章 `#comments` / 动态 `/dynamics/<short_id>` 评论区，审核走单卡原地无重绘更新）；
  - `media.js`（`#/media`、`#/media?tab=external`）：媒体资产工作台，采用毛玻璃弹簧滑块 `<yukilog-tabs>` 明确分隔「媒体库」与「正文外链扫描」并同步 Hash Tab；媒体库支持图片、视频与常见网页音频（MP3/OGG/WAV/FLAC/M4A/AAC，点击试听、`.ly` 导出 `{type=audio}`），内置等高双联入库舱（3 路并发流水线上传 + `<yukilog-progress>` 实时字节进度 + URL 实时预览拉取）、用途分类（含「未使用 / 已使用 / 疑似重复 / 同图分组」）、最新/体积正倒序排序、「完整适配（默认 `4:3` 棋盘格 `contain` 彻底消除横竖图冲突）/ 铺满裁切（`cover`）」一键切换与方向角标、动态视口适配分页网格 + 吸底 `<yukilog-pager>`；「未使用」视图支持多选批量删除；被引用媒体删除弹窗改为可点击跳转解除引用并禁用删除按钮；多图批量上传汇总提醒全部相似图；正文外链扫描（含图片/视频/音频外链）支持等宽操作栏、动态深链（`#/dynamics/:id`）、「重新扫描」与一键「拉取并替换正文」闭环；
  - `friends.js`（`#/friends`）：友链展柜（单栏控制条支持搜索、`全部 / 已上架 / 待审核 / 异常下架` 弹簧分段、「公开友链页 ↗」直达入口与「一键探测」批量并发巡检；自然高度双列/单列响应式卡片与吸底 `<yukilog-pager>` 翻页）；
  - `notifications.js`（`#/notifications`、`#/notifications?tab=settings`）：站内消息与邮件提醒顶部双 Tab 工作台（顶部 `<yukilog-tabs>` 清晰分离「收件箱」与「邮件提醒设置」并附实时开关徽标与实时搜索框，彻底解决窄/竖屏设置被挤到列表底部的痛点；收件箱全宽展示、支持 2 行截断 + 点击展开全文、`article_like` 通知直达前台文章页，底部 `<yukilog-pager>` 稳贴底边；状态页 `#btn-mail-settings` 直跳 `#/notifications?tab=settings`）；
  - `subscriptions.js`（`#/subscriptions`）：订阅与投递双 Tab 工作台（吸底 `<yukilog-pager>`；投递记录准确区分 `confirm_subscription` 确认信、`comment_reply` 评论回复通知与文章/系列/动态更新，单行原地重试/取消）；
  - `status.js`（`#/status`）：系统运行状态与预警观测一屏 62:38 Bento 指挥台（严格复用 `<yukilog-card>` / `<yukilog-panel>` / `<yukilog-badge>` / `<yukilog-toggle>` / `<yukilog-button>` / `<yukilog-input>` / `<yukilog-icon>` 与纯 `tokens.css` 变量，自然高度一屏收口零强制拉伸空洞；顶部轻盈标题条与 4 列等节奏 KPI 晶卡展示 Web 主进程 RSS/线程/句柄、宿主机 CPU/负载/内存/Swap、媒体分区磁盘与 PostgreSQL 延迟/容量；左栏 62% 收纳近 15 分钟流量与安全哨兵以及清朗虚线分割的「存储占用细分 / 核心服务进程」双联面板；右栏 38% 集成「预警哨兵与阈值」面板，展示实时预警、邮件队列与持久化 8 项预警阈值配置，填 `0` 单独关闭，不受 30 秒自动刷新打断；后台每 15 分钟自动巡检并接入管理员邮件提醒，同项 24 小时冷却防骚扰）；
  - `settings.js`（`#/settings`）：**全宽双栏站点设置中枢**（顶栏集齐改密、访问公开站与 `Ctrl+S` 保存；左栏 44% 管理带蓝粉渐变环的实时预览头像、站点名片信息与支持自动图标识别及调序的社交链接；右栏 56% 提供沉浸式首屏实时微缩预览、3 列首屏背景画廊含清晰 `‹ / › / 焦点 / 移除` 按钮与 60fps 滑块版 `<yukilog-focal-picker>`，以及支持动图 GIF 预览的内页刊头背景）。过时的 `#/appearance` 书签会自动平滑回落至本页。

## 已移除的历史功能

- 彻底移除了旧 `admin#/appearance` 外观工作区、主题色板/字体/圆角/导航布局/部件旋钮、`/api/admin/parts/registry` 与 iframe `postMessage` 预览；全站采用统一的 `hanakoi/shared/tokens/` 设计 Token。

## 文章写作检查

文章编辑页的 `meta-panel` 底部提供「文章检查」，不阻止保存或发布。输入时立即更新本地元数据诊断，正文检查在停止输入 600ms 后发起；新输入、切换文章与卸载会取消过期请求，失败时显示重试入口，未完成检查不会显示“未发现问题”。仅局部更新检查区，不重建编辑器、表单或预览。

- 警告：缺少顶部 Front Matter、元数据块没有可导入的非空字段、导入器不支持的字段、顶层二级标题缺少显式 `{#id}`、页内链接目标不存在、代码围栏未闭合。
- 错误：Front Matter 分隔符未闭合、字段缺少冒号、起始引号不配对、`tags: [...]` 缺少结束括号、元数据字段重复、渲染后 ID 重复（含自动编号与显式锚点碰撞、与旁注/评论目标冲突）。
- 元数据检查遵循现有导入器支持的字段和列表形式，不提供完整 YAML 校验；不强制所有字段都存在。现有元数据差异导入提示保留，检查不会自动覆盖字段或改写正文。
- 正文通过现有鉴权预览接口的 `inspect: true` 模式，复用后端 LianMarkup 真实解析器与消毒流程，取得块级源码行号，跳过代码高亮。检查读取全部实际渲染的 ID，不受 `@toc depth` 截断影响；代码、原样块和容器内未分配 ID 的标题不会被当成分享章节。页内目标包含自动标题 ID、旁注、引用点及 `comments`，只检查当前文档 `#fragment`，不请求外站链接。
- 点击问题或其行号会切换到写作模式，通过共享 `<yukilog-editor>.revealLine(number)` 选中源码行并滚入视口，不替换文本或撤销栈。链接行号指向所在块的起始行；旁注问题指向正文引用段落。问题较多时由元数据面板统一滚动，窄屏保持上方元数据、下方编辑器的自然布局。

本轮验证：全工作区 Rust 测试通过（256 个通过，1 个既有忽略，零警告），全站自有 JS 语法检查通过；隔离 Chrome 页面结合真实后端检查产物验证元数据、章节/链接/围栏、编辑器身份与撤销、过期请求、失败重试与卸载。桌面 1440×900、移动 390×844 组件布局无横向溢出。浏览器测试使用独立本地测试服务和组件外壳，未登录生产后台、未保存文章；完整管理端导航与生产部署未验证。临时证据位于 `.build-tmp/article-check/`。
