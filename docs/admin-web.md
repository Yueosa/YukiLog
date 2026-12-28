# 管理后台（`hanakoi/admin/`）

管理后台是纯原生零构建 Web Components 单页应用（`<yukilog-admin>`），不依赖任何前端框架或打包工具。访问 `/admin` 时由 Rust 后端直出 HTML 壳（自动注入站点标题与真实站点头像 favicon），浏览器加载 `/static/admin/app.js` 与 `hanakoi/shared/` 组件库。

## 会话与安全

- 启动时调用 `GET /api/admin/auth/session` 恢复 HttpOnly Session；未登录时渲染独立的登录卡片。
- `hanakoi/shared/core/http.js` 自动从可读 Cookie `yukilog_csrf` / `__Host-yukilog_csrf` 读取令牌放入 `X-CSRF-Token` 请求头，并附带同源 Cookie 与 429 自动重试。
- 所有写请求同时校验 `Origin`，开发环境保持 `YUKILOG_PUBLIC_ORIGIN` 与浏览器访问地址一致即可（`ops/dev-local.sh` 已自动配置为 `http://127.0.0.1:3000`）。

## 目录结构（`hanakoi/admin/`）

- `app.js` / `app.css`：`<yukilog-admin>` 顶层外壳（全屏沉浸式登录页 + 登录后持久化三胶囊浮动顶栏：左「站长身份信息 → 新标签页访问公开站」、中「14 项等宽两字 Tab 导航面板含物理弹簧黑滑块与未读角标」、右「未保存修改指示胶囊 + 二次确认退出登录」；全模式挂载共享 `<yukilog-cursor>` 硬件 SVG 光标与离屏 Sprite Atlas 脏矩形夜航星符点击特效；内置全后台统一未保存修改守卫，联动各编辑/配置页 `hasUnsavedChanges()` 拦截 Hash 切页、`popstate` 与浏览器 `beforeunload`；`<= 1240px` 紧凑顶栏、`<= 960px` 降级为底部弹出抽屉；建立 `.admin-shell → .admin-main → .admin-stage → 子页 :host` 全链路纵向 Flex 撑高，确保全部列表页跨任意分辨率吃满 `100dvh` 且分页条稳贴底部）；
- `components/` & `shared/`：管理端共享组件库（`<yukilog-filter-bar>`、`<yukilog-dispatch-modal>` 统一推送更新弹窗与 `openDispatchModal()`、`<yukilog-punctuation-modal>` LianMarkup 感知全角/半角标点批量转换弹窗、`page-fit.js` 动态视口容量计算器；早期零引用的 `list-page` 已退役）与共享编辑器外壳样式 `shared/editor-shell.css`、`state/hash-query.js`（全后台列表页筛选/Tab/搜索/页码 Hash Query 持久化，保留 `nav-state.js` 返回来源与滚动记忆）；全部列表与展柜页基于真实视口可用高度自动适配每页条数并叠加底部 `position: sticky` 分页栏，删除确认统一调用命令式 `confirmModal()`，跨任意分辨率吃满 `100dvh` 且分页常驻底边；
- `api/client.js`：完整封装全部 `/api/admin/*`（含分类原子迁出、标签原子合并/清闲置、友链拒审发信）与登录态所需的 `/api/public/site`；
- `state/store.js`：独立会话（`restoreSession()` 先核验 `/auth/session`，再以 `Promise.allSettled` 局部容错拉取各业务域，避免单接口抖动踢出登录；提供 `refreshSeriesAndArticles` / `refreshTaxonomyAndArticles` 等局部增量刷新替代全量重拉）、站点信息、未读通知计数与 **全链路 SSE 实时事件流**（`EventSource('/api/admin/events')` + 非首次 `ready` 断线重连自动补同步 + `visibilitychange` 切回标签页兜底同步；通过 PostgreSQL `LISTEN / NOTIFY` 实时接收独立 `yukilog-mailer` 进程的邮件展开/发信与通知邮件回执，支持纯信号作用域 `deliveries`/`system`/`arcade` 透传、同步刷新 `notificationSettings` 与本端写操作自激抑制，管理端 17 页均严格按 `scopes` 过滤 `sse-sync` 杜绝无关事件冲掉评论回复输入或无谓重绘，绝不打断编辑页草稿）；
- `styles.css`：引入 `hanakoi/shared/tokens/base.css` 与 `tokens.css`（采用自然窗口滚动配合顶部悬浮三胶囊）；
- `pages/`（17 个模块）：
  - `dashboard.js`（`#/`）：工作室时段问候条与待办提醒（待审评论直链 `#/comments?status=pending`、待审友链直链 `#/friends?status=pending`、失败投递直链 `#/subscriptions?tab=deliveries&status=problem`、未读消息直链 `#/notifications?unread=1`）、写新文章/发新动态快捷入口、可交互 6 宫格 KPI 晶卡、2×2 内容画布（热门文章阅读/点赞分段排行 + 相对进度条直达编辑、最新消息、热门动态直链 `#/dynamics/:id` 编辑器、最新评论）；
  - `articles.js`（`#/articles`）：文章卡片展柜工作台（单栏紧凑控制条：搜索、状态分段、分类/系列筛选、7 档时间/阅读量/点赞/标题排序与重置，筛选与页码持久化至 Hash Query；已发布卡展示阅读与点赞数，右侧操作区按文字组「精选 / 撤回」与图标组「`<yukilog-action-menu variant="icon">` 文章分享 / 推送更新铃铛 / 删除」整齐归组；响应式 4/3/2/1 列自然高度卡片 + 吸底 `<yukilog-pager>` 与键盘 `←/→` 翻页；精选/发布/撤回走单卡原地 DOM 更新，零整页重绘与封面闪烁）；
  - `article-edit.js` + `article-edit/preview-stage.{js,css}`（`#/articles/new`、`#/articles/:id`）：7:3 一屏 `100dvh` 持久化写作工作台，接入全局未保存守卫、`localStorage` 自动草稿兜底恢复与新建首次保存即刻 `navigateHash('#/articles/' + saved.id, { replace: true })`；顶栏左上复用 `<yukilog-back-pill>`，草稿态显示「保存草稿 / 发布文章」、已发布态切换为「查看公开页 ↗ / 分享（`<yukilog-action-menu>` 复制链接与 2× 文章书签海报卡） / 推送更新 / 撤回草稿（二次确认） / 保存更新」；写作模式顶栏内置「插入媒体」（复用支持音视频预览、弹窗内直传与实时草稿上下文「本文引用 / 未使用」精准拆分的 `<yukilog-media-picker multiple allow-upload>`）与「标点转换」（弹出 `<yukilog-punctuation-modal>` 支持半角↔全角切换、半角转全角默认开启「吸收相邻半角空格」（如 `, ` → `，`，安全避开标题/列表/引用语法空格与表格 `|` 边界，预览与撤回提示以 `␣` 标出空格）、真实 LianMarkup 语法区保护——含 `//` 注释、Callout 全五种前缀、折叠/卡片/任务项/多级有序编号/样式属性块与反斜杠转义、不含虚假 HTML 特例——逐条勾选预览与跳转，应用后在 `<yukilog-editor>` 零重排高亮转换字符，光标贴合自动消隐且旁附单字 `↶` 撤回按钮）；编辑区支持 `paste` / `drop` 图片/视频/音频文件自动上传，剪贴板无名图（`image.png`/`blob` 等）自动命名为 `<slug>-YYYYMMDD-HHMMSS.ext`，先插 `// uploading:...` LianMarkup 注释占位符并节流刷新实时上传进度（`0%` → `pct%` → `处理中…`），完成后经 `<yukilog-editor>.replaceFirst()` 原地替换为 `.ly` 语法不丢撤销栈；实时预览在打开文章与停笔 750ms 后于后台静默预渲染 `/api/admin/markup-preview`（后端 `markup::render_preview` 在完整 `syntect` 高亮与消毒基础上保留块级 `data-lm-source-start` / `data-lm-source-end` 源码行映射，不影响公开站输出）并在浏览器空闲时挂载 `<yukilog-prose>` 与预热本地图片；桌面端编辑区与预览区以 `visibility: hidden` + `inert` 同格叠放（非 `display: none`），后台预渲染即拥有真实像素排版，且支持 **`Ctrl+E` / `⌘E`**（及顶栏分段按钮）零延迟瞬切写作/预览：切去预览时按编辑区**当前视口中心**（而非光标位置）采样源码行并对齐到预览视口正中，同时对顶部（含封面刊头平滑过渡）与底部做边缘特殊处理，切换「宽屏预览」同样保持正中段落不漂移；在预览内任意滚动后切回写作严格保持原位不跳动并无滚恢复编辑器焦点；右侧支持可选 `published_at` 发布/定时发布时间选择器、「文章检查」（存在 `error` 级问题时发布前二次确认提醒），底栏并排提供「精选文章」与「允许访客评论」双开关（统一随保存/发布生效，撤回草稿自动同步取消精选）；
  - `series.js`（`#/series`）：系列卡片展柜（筛选/排序/搜索/页码持久化至 Hash Query；响应式自适应卡片与吸底 `<yukilog-pager>`；切换精选原地更新零重绘）；
  - `series-edit.js` + `series-edit/{outline,article-picker}.js`（`#/series/new`、`#/series/:id`）：独立系列编辑与可视化分章大纲工作台（主页面控制在 800 行内，分章拖拽大纲与选文弹窗拆为独立子模块；选文弹窗保持文章单系列归属并按「尚未归属任何系列」置顶、「已归属其他系列（勾选将迁出原系列）」分组警示排布；接入全局未保存守卫，保存改为局部 `refreshSeriesAndArticles()` 不再全量拉 14 接口；含已发布文章的系列在顶栏提供「推送更新」入口；大纲支持拖拽手柄排序分章、章内拖拽排序、跨章及未分章拖放，保留按钮与下拉无障碍回退）；
  - `dynamics.js`（`#/dynamics`）：动态卡片展柜（筛选/心情/排序/搜索/页码持久化至 Hash Query；已发布卡片右上提供「前台查看 ↗」直达 `/dynamics/<short_id>`，底栏内置 `<yukilog-action-menu>` 分享菜单与「推送更新」铃铛入口，发布/撤回单卡原地更新零重绘）；
  - `dynamic-edit.js`（`#/dynamics/new`、`#/dynamics/:id`）：独立动态编辑与发布工作台（接入全局未保存守卫；已发布态顶栏切为「前台查看 ↗ / 分享 / 推送更新 / 撤回草稿 / 保存更新」；支持后台静默预渲染与 `Ctrl+E` / `⌘E` 瞬切写作/预览且原位保留写作滚动；写作顶栏内置「标点转换」弹窗与编辑器高亮/单字撤回；媒体选择器接入实时草稿上下文区分「本条引用」与「未使用」，多选超 9 张给出明确提醒；支持点击/拖拽/粘贴 3 路并发持久化队列上传与断网自动恢复，剪贴板无名图自动按 `dynamic-YYYYMMDD-HHMMSS.ext` 命名）；
  - `categories.js`（`#/categories`，旧 `#/taxonomy` 自动平滑落入）：分类双栏工作台（选中分类/搜索/页码持久化至 Hash Query；编辑弹窗 `<form>` 回车提交；批量迁出下沉为 `POST /api/admin/categories/{id}/migrate` 单事务原子迁移）；
  - `tags.js`（`#/tags`）：标签双栏工作台（筛选/排序/选中/搜索/页码持久化至 Hash Query；编辑弹窗 `<form>` 回车提交；合并与一键清理闲置下沉为 `POST /api/admin/tags/{id}/merge` 与 `/clean-unused` 原子事务 API）；
  - `comments.js`（`#/comments`）：评论双栏工作台（状态/来源/目标/排序/搜索/页码持久化至 Hash Query，完整响应 `#/comments?status=pending` 深链）；全面采用 `<yukilog-avatar>` / `<yukilog-comment-images>` / `<yukilog-badge>` / `<yukilog-button>` / `<yukilog-checkbox>` / `<yukilog-textarea>` / `confirmModal()`，支持站长就地展开回复框（`POST /api/admin/comments/{id}/reply`，`Ctrl+Enter` 发送并触发回复提醒邮件）、子评论展示被回复对象与父评论摘录、多选批量通过/隐藏/删除（`POST /api/admin/comments/batch`）、删除父评论时弹窗警示连带子回复数量与级联删图，以及直达公开页 `#comment-<id>` 精确锚点；
  - `media.js` + `media/{helpers,media-card,upload-dock,external-scan,pair-review}.js`（`#/media`、`#/media?tab=external`）：模块化媒体资产工作台（主页面控制在千行内，卡片/批量条、上传队列与 URL 预览舱、正文外链巡检、双图查重裁决拆为独立子模块；双 Tab、用途分类、格式分段、排序、搜索与页码完整同步 Hash Query），采用毛玻璃弹簧滑块 `<yukilog-tabs>` 明确分隔「媒体库」与「正文外链扫描」；支持图片、视频与常见网页音频、媒体卡行内改名弹窗（`PATCH /api/admin/media/{id}`，未写后缀自动保留原扩展名且不改变公开 URL）、持久化可追加队列上传与断网自动恢复/失败一键重试、动态视口适配分页、未使用批量删除与外链拉取替换闭环；
  - `friends.js`（`#/friends`）：友链展柜（状态/搜索/页码持久化至 Hash Query，编辑弹窗支持 `<form>` 回车提交与「设为特别同行者联动展台」开关；待审申请提供「拒审」弹窗支持填写可选原因并发送礼貌拒审邮件通知）；
  - `arcade.js`（`#/arcade`、`#/arcade?tab=scores`）：游戏厅双页签管理工作台（Tab/游戏/模式/排序/搜索/页码同步 Hash Query，接入 `arcade` SSE 作用域与全局未保存修改守卫）；Tab 1「游戏配置」左栏展示全部已注册游戏封面、上架状态、说明状态与榜首摘要，支持一键上架/下架 `<yukilog-toggle>`、上下调序与直达榜单；右栏持久化集成真实 CodeMirror 6 `<yukilog-editor>`、`<yukilog-punctuation-modal>` 标点转换、`Ctrl+E` `<yukilog-prose>` 实时预览与 `Ctrl+S` 保存 LianMarkup 玩法/制作说明，以及分模式榜单概况与二次确认清空游戏榜单；Tab 2「榜单记录」提供共享 `<yukilog-filter-bar>` 按游戏/模式/排序/昵称或来源哈希检索全站上榜成绩、展示结构化对局遥测（如 2048 最大方块/步数、2099 波次/武器、2067 最远距离/6-7 翻面数）、支持单条删除、勾选批量删除与吸底服务端分页 `<yukilog-pager>`；
  - `notifications.js`（`#/notifications`、`#/notifications?tab=settings`）：站内消息与邮件提醒顶部双 Tab 工作台（双 Tab、类别、仅看未读、搜索与页码同步 Hash Query；全部目标跳转携带精准筛选参数；邮件提醒设置接入全局未保存守卫与 `Ctrl+S` 保存）；
  - `subscriptions.js`（`#/subscriptions`）：订阅与统一推送管理器双 Tab 工作台（Tab/状态/频道/性质/搜索/页码同步 Hash Query，响应 `#/subscriptions?tab=deliveries&status=problem` 深链）；订阅者 Tab 消费服务端精确 `delivery_count` 并标注偏好变更待确认徽标；投递记录 Tab 对接服务端分页 `/api/admin/dispatches`，提供「内容频道（文章/系列/动态/确认信/回复提醒）× 推送性质（创建推送/更新补推）」双维统计与筛选、按 `dispatch_events` 与历史批次聚合卡片、实时 10 分钟蓄水倒计时、平滑展开收件人明细抽屉，以及批次级「立即发出 / 取消 / 重试失败（含 `uncertain` 重复投递警示确认）」；
  - `status.js` + `status/telemetry.js`（`#/status`）：系统运行状态与预警观测一屏 62:38 Bento 指挥台（遥测面板与 8 项阈值表单拆至 `status/telemetry.js`，预警阈值草稿接入全局未保存守卫，含「恢复默认」未保存拦截）；
  - `settings.js`（`#/settings`）：**全宽双栏站点设置中枢**（接入全局未保存守卫；改密弹窗采用 `<form>` 回车提交、必填「确认新密码」并支持每栏明文显隐切换；头像配置改为「媒体库 / 外链地址」显式单选分段切换并自动清空非活跃项消除优先级歧义）。过时的 `#/appearance` 书签会自动平滑回落至本页。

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
