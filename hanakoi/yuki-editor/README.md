# YukiEditor（`<yuki-editor>`）

YukiLog 独立解耦的纯原生双栏实时 LianMarkup 写作引擎（`hanakoi/yuki-editor/`），不引用任何管理端（`hanakoi/admin/*`）业务模块，仅依赖 `hanakoi/shared/*` 设计系统原语。

## 核心能力

- **三态无损视图（`write` / `split` / `preview`，默认 `split` 分栏）**：
  - **横屏左右分栏（`data-split-axis="horizontal"`）**：左 CodeMirror 6 源码编辑器（`<yukilog-editor>`）+ 可拖拽分隔条（`18%–74%`，默认 **`4:6` 即 `40%:60%`**，双击恢复默认）+ 右侧实时预览舞台；
  - **竖屏上下分栏（`data-split-axis="vertical"`）**：当容器高度大于宽度（竖屏平板、手机、旋转竖屏显示器）或窄宽（`< 760px`）时，自动切换为「上方源码 + 横向拖拽分隔条（`20%–78%`，默认 `44%:56%`）+ 下方实时预览」，绝不退化砍掉分栏；
  - 非活跃面板以 `visibility: hidden` + `inert` 原位叠放（非 `display: none`），切换模式永不丢失 CodeMirror 光标、撤销历史与滚动位置。
- **与公开正文 100% 同构的比例三栏实时预览**：
  - `preview-stage.{js,css}` 采用比例流式三栏网格（预览可用宽度 `>= 680px` 激活完整 **左粘性目录轨 + 中间 740px 正文 + 右 Tufte 挂边旁注**，单侧轨宽阈值 `>= 540px`，在桌面/笔记本左右分栏以及竖屏平板/竖屏显示器上下分栏中均自适应呈现）；
  - 目录点击平滑滚动与多级 Top-Layer 旁注浮卡全程在预览容器内完成，零 URL hash 污染；旁注双向悬停高亮零盒模型边距抖动。
- **单向指数阻尼滚动跟随（`scroll-sync.js`）**：
  - 基于解析器产出的 `[data-lm-source-start][data-lm-source-end]` 源码行映射（精确处理闭合 `<details>` 摘要、`.imgstrip` 与带行号代码块 `.lm-code-line`，并在顶部半屏平滑融合封面刊头高度差）；
  - 仅由源码视口单向驱动预览平滑居中对齐，手动滚动预览或点击目录立即暂停跟随，绝不反向篡改源码滚动条。
- **26px 底部精密状态栏**：
  - 左侧：文章检查摘要胶囊（零错误零警告时常亮翡翠绿「检查通过 · 无警告」，点击派发 `diagnostics-click` 供宿主打开检查面板）+ `slot="status-extra"`；
  - 右侧：实时光标 `行 L, 列 C`、字数与预计阅读时长、`同步滚动` 开关、预览同步指示灯与 `快捷键` 按钮。
- **快捷键与长按 `Ctrl` / `⌘` 正中偏上速查窗**：
  - `Ctrl/⌘ + \`：分栏 ↔ 纯写作切换
  - `Ctrl/⌘ + E`：写作 → 分栏 → 预览循环切换
  - `Ctrl/⌘ + Shift + F`：沉浸模式 ↔ 普通模式切换（派发 `immersive-change`）
  - `Ctrl/⌘ + S`：派发 `save` 事件
  - **长按 `Ctrl` 或 `⌘` 约 0.38 秒**（期间无其他按键/点击/滚轮）或点击状态栏 `快捷键`，在屏幕正中偏上浮出毛玻璃快捷键速查窗（松开修饰键自动收起，支持通过 `extraShortcuts` 注入宿主快捷键如 `Ctrl/⌘ + ,`）。

## 宿主接入契约

- **属性 / Property**：`value`、`placeholder`、`mode`（`'write' | 'split' | 'preview'`）、`immersive`（布尔属性）、`chromeless`（普通模式内嵌单栏画布：隐藏内置顶栏/状态栏并禁用分栏）、`syncScroll`、`renderer`（`async (source, { signal }) => ({ html, headings, notes, frontMatter })`）、`uploadFiles`（`async (files, { fromPaste, editor }) => void`）、`diagnostics`（`{ state, errors, warnings }`）、`extraShortcuts`
- **插槽（Slots）**：`toolbar-left`、`toolbar-tools`、`toolbar-actions`、`banner`、`preview-masthead`、`status-extra`
- **事件（CustomEvents）**：`input` / `change`（`{ value }`）、`mode-change`（`{ mode, previousMode }`）、`immersive-change`（`{ immersive }`）、`preview-rendered`（`{ source, result }`）、`diagnostics-click`、`save`

更多前端整体分层与样式约束见 [前端架构文档](../../docs/dev/frontend.md)。
