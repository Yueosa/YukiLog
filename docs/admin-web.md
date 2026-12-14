# 管理后台（`hanakoi/admin/`）

管理后台是纯原生零构建 Web Components 单页应用（`<yukilog-admin>`），不依赖任何前端框架或打包工具。访问 `/admin` 时由 Rust 后端直出 HTML 壳（自动注入站点标题与真实站点头像 favicon），浏览器加载 `/static/admin/app.js` 与 `hanakoi/shared/` 组件库。

## 会话与安全

- 启动时调用 `GET /api/admin/auth/session` 恢复 HttpOnly Session；未登录时渲染独立的登录卡片。
- `hanakoi/shared/core/http.js` 自动从可读 Cookie `yukilog_csrf` / `__Host-yukilog_csrf` 读取令牌放入 `X-CSRF-Token` 请求头，并附带同源 Cookie 与 429 自动重试。
- 所有写请求同时校验 `Origin`，开发环境保持 `YUKILOG_PUBLIC_ORIGIN` 与浏览器访问地址一致即可（`ops/dev-local.sh` 已自动配置为 `http://127.0.0.1:3000`）。

## 目录结构（`hanakoi/admin/`）

- `app.js`：`<yukilog-admin>` 顶层外壳（全屏沉浸式登录页 + 登录后持久化三胶囊浮动顶栏：左「站长身份信息 → 前往公开站」、中「12 项等宽两字 Tab 导航面板含物理弹簧黑滑块与未读角标」、右「退出登录」；窄屏自动降级为紧凑胶囊 + 底部弹出抽屉；路由切换走局部舞台替换与方向淡入，彻底移除冗余顶栏与刷新按钮）；
- `api/client.js`：完整封装全部 `/api/admin/*` 与登录态所需的 `/api/public/site`；
- `state/store.js`：独立会话、站点信息、未读通知计数与 **SSE 实时事件流**（`EventSource('/api/admin/events')` + `visibilitychange` 切回标签页兜底同步，支持按作用域增量静默拉取与本端写操作自激抑制，新评论与友链申请毫秒级高亮红点并轻提示，绝不打断编辑页草稿）；
- `styles.css`：引入 `hanakoi/shared/tokens/base.css` 与 `tokens.css`（采用自然窗口滚动配合顶部悬浮三胶囊）；
- `pages/`（15 个模块）：
  - `dashboard.js`（`#/`）：工作室时段问候条与待办提醒、写新文章/发新动态快捷入口、可交互 6 宫格 KPI 晶卡、2×2 内容画布（热门文章阅读/点赞分段排行 + 相对进度条直达编辑、最新消息、热门动态、最新评论）；
  - `articles.js`（`#/articles`）：文章卡片展柜工作台（单栏紧凑控制条：搜索、状态分段、分类/系列筛选、5 档时间/标题排序与重置；桌面端 `100dvh` 零滚动 `4×2` 封面小卡片展柜支持键盘 `←/→` 与共享 `<yukilog-pager>` 翻页；精选/发布/撤回走单卡原地 DOM 更新，零整页重绘与封面闪烁，删除使用 `<yukilog-modal>`）；
  - `article-edit.js`（`#/articles/new`、`#/articles/:id`）：7:3 一屏 `100dvh` 持久化写作工作台，顶栏左上复用全站共享 `<yukilog-back-pill>` 自动显示真实来源（如「返回正文外链扫描」「返回概览」「返回文章列表」）并无损回退；左侧 `<yukilog-editor>` 与 `<yukilog-prose>` 实时预览并存切换（不丢光标与撤销栈，支持 `Ctrl+S` 保存）；通过 `state/front-matter.js` 在打开文章与编辑输入时实时解析 `title`/`slug`/`summary`/`category`/`series`/`tags` 并与右侧表单比对，**仅在存在真实差异或未匹配项时**显示可忽略提示条，点击弹出 `<yukilog-modal>` 二次确认差异弹窗（逐项勾选覆盖、仅自动创建缺失标签、缺失分类/系列明确标出跳过、导入后原样保留正文顶部 `---` 块）；右侧以「紧凑封面状态横条 + 一屏双列元数据面板（分类/系列并排 + 聚焦浮出下拉的 `<yukilog-tag-input>` + 摘要与评论开关）」完整收纳全部字段，无需滚动；
  - `series.js`（`#/series`）：系列卡片展柜（单栏控制条支持搜索、精选分段、3 档排序与重置；桌面 `100dvh` 零滚动 `4×2` 封面卡片 + 共享 `<yukilog-pager>` 与键盘 `←/→` 翻页；切换精选原地更新零重绘，删除使用 `<yukilog-modal>`）；
  - `series-edit.js`（`#/series/new`、`#/series/:id`）：独立系列编辑与可视化分章大纲工作台（顶栏复用 `<yukilog-back-pill>` 来源感知返回与 `Ctrl+S` 一键保存；左栏紧凑封面横条 + 系列基础信息；右栏支持新建/改名/上下排序/解散分章、批量多选收录文章弹窗、跨章/未分章转移、原位编辑 `series_title` 短标题与直达文章编辑，完整对接 `GET/PUT /api/admin/series/{id}/chapters` 双形态结构）；
  - `dynamics.js`（`#/dynamics`）：动态卡片展柜（单栏控制条支持搜索、状态分段、心情筛选与 4 档时间排序；桌面 `100dvh` 零滚动 `4×3` 严格等高齐平卡片 + 共享 `<yukilog-pager>` 与键盘 `←/→` 翻页；缩略图支持直开全屏灯箱画廊，已发布动态底栏内置共享 `<yukilog-action-menu>` 支持「复制动态链接 / 保存动态为图片 / 复制动态为图片」，发布/撤回单卡原地更新零重绘）；
  - `dynamic-edit.js`（`#/dynamics/new`、`#/dynamics/:id`）：独立动态编辑与发布工作台（顶栏复用 `<yukilog-back-pill>`、已发布动态显示共享 `<yukilog-action-menu>` 分享按钮与 `Ctrl+S` 保存；左栏全高 `<yukilog-editor>` 与原位实时预览并存切换；右栏支持 12 组预设心情+历史心情快捷胶囊与完全自定义输入、支持点击/拖拽/粘贴直接上传图片+分类媒体库选图，已选配图支持全屏灯箱放大、左右调序与移除）；
  - `categories.js`（`#/categories`，旧 `#/taxonomy` 自动平滑落入）：分类双栏工作台（左栏分类搜索、直观 `↑/↓` 排序、篇数占比条与编辑/删除；右栏展示该分类归属文章、单篇/整批迁移分类、直达公开页 `/articles?category=<slug>` 与共享 `<yukilog-pager>` 分页）；
  - `tags.js`（`#/tags`）：标签双栏工作台（左栏搜索、`全部 / 使用中 / 闲置` 分段、热度排序、一键批量清理闲置标签与 3 列分页标签矩阵；右栏展示关联文章、单篇摘除标签、无损合并标签至目标标签并删除旧标签、直达公开页 `/articles?tag=<slug>`）；
  - `comments.js`（`#/comments`）：评论双栏工作台（左栏自动汇总全站「有评论的文章与动态」索引，含总数、待审提醒与一键直达公开评论区 `↗`；右栏单栏控制条支持搜索、状态分段、来源筛选与时间排序，分页评论流接入共享 `<yukilog-pager>` 与键盘 `←/→`，每条评论支持直达公开文章 `#comments` / 动态 `/dynamics/<short_id>` 评论区，审核走单卡原地无重绘更新）；
  - `media.js`（`#/media`、`#/media?tab=external`）：媒体资产工作台，采用全新毛玻璃弹簧滑块 `<yukilog-tabs>` 明确分隔「媒体库」与「正文外链扫描」并同步 Hash Tab 以便返回原位，双 Tab 共用实时搜索框；媒体库内置等高双联入库舱（左点击/拖拽/粘贴多文件上传、右 URL 悬浮毛玻璃完整无裁切实时预览框+服务端拉取入库）、共享 `state/media-usage.js` 用途分类、GIF 动图角标与 `6×3` 桌面 `100dvh` 零滚动分页网格；正文外链扫描自动识别图片/动图 GIF/视频/音频做预览退避（零破图）、跳过围栏代码块并按 `(kind, id)` 去重引用出处（支持点击直达编辑并无损返回外链 Tab）、支持类型/来源筛选与 `2×4` 桌面 `100dvh` 零滚动分页；全站共享 `<yukilog-media-picker>` 同步接入用途分类筛选与 GIF 角标；
  - `friends.js`（`#/friends`）：友链双列展柜（单栏控制条支持搜索、`全部 / 已上架 / 待审核 / 异常下架` 弹簧分段与「一键探测」批量并发巡检；桌面 `100dvh` 零滚动 `2×4` 卡片展柜展示真实圆形头像、24h 健康徽标、待审申请邮箱置顶提醒、一键通过上架/隐藏、直观 `‹ / ›` 前后调顺序免填权重与单卡原地无闪烁探测；编辑弹窗支持本地媒体库选头像与外链 URL 实时预览，底部复用 `<yukilog-pager>` 与键盘 `←/→` 翻页）；
  - `notifications.js`（`#/notifications`）：站内消息与邮件提醒双栏工作台（左栏 70% 按消息类型 `全部 / 评论 / 友链 / 点赞` 弹簧分段 + 仅看未读 + 全部已读 + 分页消息流，接入共享 `<yukilog-pager>` 与智能「前往查看」自动消未读及单卡原地刷新；右栏 30% 常驻邮件提醒配置侧栏，一屏管理总开关、收件邮箱、汇总频率与触发事件）；
  - `subscriptions.js`（`#/subscriptions`）：订阅与投递双 Tab 工作台（毛玻璃弹簧 `<yukilog-tabs>` + 通用实时搜索；订阅者 Tab 采用 `2×4` 双列展柜，QQ 数字邮箱自动拉取真实 QQ 头像并支持灯箱预览，其他邮箱自动生成首字渐变圆标，支持状态与文章/系列/动态三频道筛选、一键跳转该邮箱投递记录与 `<yukilog-pager>` 分页；投递记录 Tab 完整解析收件人、邮件类型、关联文章/动态链接与错误信息，支持状态/类型筛选、单行原地重试/取消与 `<yukilog-pager>` 分页）；
  - `settings.js`（`#/settings`）：**全宽双栏站点设置中枢**（顶栏集齐改密、访问公开站与 `Ctrl+S` 保存；左栏 44% 管理带蓝粉渐变环的实时预览头像、站点名片信息与支持自动图标识别及调序的社交链接；右栏 56% 提供沉浸式首屏实时微缩预览、3 列首屏背景画廊含清晰 `‹ / › / 焦点 / 移除` 按钮与 60fps 滑块版 `<yukilog-focal-picker>`，以及支持动图 GIF 预览的内页刊头背景）。过时的 `#/appearance` 书签会自动平滑回落至本页。

## 已移除的历史功能

- 彻底移除了旧 `admin#/appearance` 外观工作区、主题色板/字体/圆角/导航布局/部件旋钮、`/api/admin/parts/registry` 与 iframe `postMessage` 预览；全站采用统一的 `hanakoi/shared/tokens/` 设计 Token。
