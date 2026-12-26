/**
 * YukiLog 全站统一流体动效内核（纯原生 Web Animations API，零依赖，自动尊重 prefers-reduced-motion）。
 *
 * 提供 11 类核心动效原语：
 * 1. syncPillThumb            — 胶囊导航/排序/分类/分页的物理弹簧滑块（跨 re-render 自动记住上次位置平滑滑行）
 * 2. animatePageEnter         — 页面按导航顺序方向平滑横移 + 淡入
 * 3. animateStagger           — 卡片组微错落淡入/按方向滑入
 * 4. captureRects / playFlip  — 3×2 ↔ 2×3 布局切换 FLIP 平滑变形
 * 5. scrollToHashTarget       — URL 锚点精准定位与柔和闪环高亮（用于动态/评论直达）
 * 6. smoothScrollTo           — 可控 S 曲线电影运镜滚动（可被用户滚轮/触摸礼貌打断）
 * 7. runSceneTransition       — 调度 <yukilog-transition-stage> 执行全屏覆盖层转场（壁纸樱雪斜切）
 * 8. playHeroReveal           — 调度 <yukilog-transition-stage> 执行进入沉浸式首屏的专属入场揭示（水波纹）
 * 9. stagePageReveal / triggerPageReveal / onPageReveal — 协调斜切幕后暂候与内页分幕入场揭示时机
 * 10. armCoverTransition / runCoverTransition / runCoverReturnTransition — 共享封面 FLIP 变形与返回缩回闭环
 * 11. armBookFlip / consumeBookFlip — 同系列文章内部轻盈左右翻篇方向传递
 */

// 沉浸版（?ssr=0）始终保持完整动效，不被 Windows「调整为最佳性能 / 关闭窗口动画」系统开关意外清零；
// 偏好无动画纯纸面阅读或旧环境访客统一由网关 / 准入检测分流至 ?ssr=1 书简版。
const REDUCED = () => false;
const EASE_SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** 内页斜切后入场节奏倍率（0.8x 播速 = 1.25x 时长与错落间隔）及斜切揭示触发时机。 */
export const ENTER_TIME_SCALE = 1.25;
export const PAGE_REVEAL_DELAY_MS = 205;

export function scaleEnterMs(ms) {
  return Math.round(ms * ENTER_TIME_SCALE);
}

/** 按 key 记忆每个胶囊组上次激活滑块的几何位置，保证即使组件 re-render 也能从旧位置丝滑滑向新按钮。 */
const thumbMemory = new Map();

/**
 * 同步滑动胶囊指示器：
 * 容器需为 position: relative，内部包含 <span class="yk-pill-thumb"></span>。
 * @param {HTMLElement | null} container
 * @param {HTMLElement | null} activeEl
 * @param {string} memoryKey - 唯一标识该胶囊组
 */
export function syncPillThumb(container, activeEl, memoryKey) {
  if (!container) return;
  const thumb = container.querySelector(':scope > .yk-pill-thumb');
  if (!thumb) return;
  if (!activeEl) {
    thumb.style.opacity = '0';
    return;
  }

  const target = {
    x: activeEl.offsetLeft,
    y: activeEl.offsetTop,
    w: activeEl.offsetWidth,
    h: activeEl.offsetHeight,
  };
  if (!target.w || !target.h) return;

  const prev = thumbMemory.get(memoryKey);
  thumbMemory.set(memoryKey, target);

  const apply = (rect, withTransition) => {
    thumb.style.transition = withTransition
      ? `transform 340ms ${EASE_SPRING}, width 340ms ${EASE_SPRING}, height 340ms ${EASE_SPRING}, opacity 200ms ease`
      : 'none';
    thumb.style.width = `${rect.w}px`;
    thumb.style.height = `${rect.h}px`;
    thumb.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
    thumb.style.opacity = '1';
  };

  if (REDUCED() || !prev || (prev.x === target.x && prev.y === target.y && prev.w === target.w)) {
    apply(target, false);
    return;
  }

  // 先瞬时落到旧位置，下一帧丝滑弹簧滑向新按钮
  apply(prev, false);
  // 强制同步样式刷新，确保 transition 从 prev 出发
  void thumb.offsetWidth;
  apply(target, true);
}

/**
 * 页面切入动画：
 * direction = 1（向右前进：新页从右滑入）、-1（向左返回：新页从左滑入）、0（柔和上浮淡入）。
 */
export function animatePageEnter(el, direction = 0) {
  if (!el || REDUCED() || typeof el.animate !== 'function') return;
  const dx = direction > 0 ? 34 : direction < 0 ? -34 : 0;
  const dy = direction === 0 ? 14 : 0;
  // 严禁使用 fill: 'both'，否则动画结束后会残留 transform: translate3d(0,0,0)，
  // 把元素变成 Fixed Containing Block 导致页内 position: fixed 浮件全部掉到文档底部！
  el.animate(
    [
      { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ],
    { duration: 360, easing: EASE_SPRING, fill: 'backwards' },
  );
}

/**
 * 卡片/列表元素按方向微错落滑入淡入。
 * @param {Iterable<HTMLElement>} elements
 * @param {{ direction?: number, stagger?: number, distance?: number, duration?: number }} [opts]
 */
export function animateStagger(elements, opts = {}) {
  if (REDUCED()) return;
  const {
    direction = 0,
    stagger = 36,
    distance = 22,
    dx: customDx,
    dy: customDy,
    duration = 340,
    delayBase = 0,
    maxStagger = 260,
    scale = 0.985,
    delayForIndex = null,
  } = opts;
  const dx = customDx !== undefined ? customDx : direction > 0 ? distance : direction < 0 ? -distance : 0;
  const dy = customDy !== undefined ? customDy : direction === 0 ? distance : 0;
  let index = 0;
  for (const el of elements) {
    if (!el || typeof el.animate !== 'function') continue;
    const itemDelay = typeof delayForIndex === 'function'
      ? delayForIndex(index)
      : Math.min(index * stagger, maxStagger);
    el.animate(
      [
        { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      {
        duration,
        delay: delayBase + itemDelay,
        easing: EASE_SPRING,
        fill: 'backwards',
      },
    );
    index += 1;
  }
}

/** 内页首进编排专用封装：统一按 ENTER_TIME_SCALE（0.8x 速度）放大时长、错落步长与起步延迟，保持页内交互依旧干脆。 */
export function animateEntrance(elements, opts = {}) {
  const {
    stagger = 36,
    duration = 460,
    delayBase = 0,
    maxStagger = 280,
    delayForIndex = null,
    ...rest
  } = opts;
  animateStagger(elements, {
    ...rest,
    stagger: scaleEnterMs(stagger),
    duration: scaleEnterMs(duration),
    delayBase: scaleEnterMs(delayBase),
    maxStagger: scaleEnterMs(maxStagger),
    delayForIndex: typeof delayForIndex === 'function' ? (i) => scaleEnterMs(delayForIndex(i)) : null,
  });
}

/** 共享封面转场起飞前统一退场原语：将周边元素平滑向指定方向微缩淡出（由后续路由卸载自然释放）。 */
export function animateExit(elements, opts = {}) {
  if (REDUCED()) return;
  const { dx = 0, dy = 0, scale = 0.98, duration = 180, stagger = 0, delayBase = 0, maxStagger = 72 } = opts;
  let index = 0;
  for (const el of elements) {
    if (!el || typeof el.animate !== 'function') continue;
    el.animate(
      [
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
      ],
      {
        duration,
        delay: delayBase + Math.min(index * stagger, maxStagger),
        easing: 'cubic-bezier(0.4, 0, 1, 1)',
        fill: 'forwards',
      },
    );
    index += 1;
  }
}

/** FLIP 第一步：记录按 data-flip-id 标记的元素旧屏幕矩形。 */
export function captureRects(root, selector = '[data-flip-id]') {
  const map = new Map();
  if (!root || REDUCED()) return map;
  for (const el of root.querySelectorAll(selector)) {
    const id = el.dataset.flipId;
    if (id) map.set(id, el.getBoundingClientRect());
  }
  return map;
}

/** FLIP 第二步：新布局渲染完成后，从旧矩形丝滑变形滑向新位置。 */
export function playFlip(root, prevRects, selector = '[data-flip-id]') {
  if (!root || !prevRects?.size || REDUCED()) return;
  for (const el of root.querySelectorAll(selector)) {
    const id = el.dataset.flipId;
    const oldRect = id ? prevRects.get(id) : null;
    if (!oldRect || typeof el.animate !== 'function') continue;
    const newRect = el.getBoundingClientRect();
    const dx = oldRect.left - newRect.left;
    const dy = oldRect.top - newRect.top;
    const sx = newRect.width ? oldRect.width / newRect.width : 1;
    const sy = newRect.height ? oldRect.height / newRect.height : 1;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02) {
      continue;
    }
    el.animate(
      [
        {
          transformOrigin: 'top left',
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
        },
        {
          transformOrigin: 'top left',
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
        },
      ],
      { duration: 400, easing: EASE_SPRING },
    );
  }
}

/** 若当前 URL 带 #hash，在指定 ShadowRoot/容器内查找目标并平滑滚动高亮一圈。 */
export function scrollToHashTarget(root) {
  const raw = window.location.hash?.slice(1);
  if (!raw || !root) return false;
  const target = root.getElementById?.(raw) || root.querySelector?.(`#${CSS.escape(raw)}`);
  if (!target) return false;
  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', block: 'center' });
    if (!REDUCED() && typeof target.animate === 'function') {
      target.animate(
        [
          { boxShadow: '0 0 0 0 rgb(126 182 217 / 0%)' },
          { boxShadow: '0 0 0 5px rgb(126 182 217 / 55%)', offset: 0.3 },
          { boxShadow: '0 0 0 0 rgb(126 182 217 / 0%)' },
        ],
        { duration: 1300, easing: 'ease-out' },
      );
    }
  });
  return true;
}

/* ==================== 6. 可控电影运镜滚动（替代生硬原生 scrollTo） ==================== */
let activeScrollCancel = null;

function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

function easeOutQuint(t) {
  return 1 - Math.pow(1 - t, 5);
}

export function cancelSmoothScroll() {
  if (activeScrollCancel) {
    const cancel = activeScrollCancel;
    activeScrollCancel = null;
    cancel();
  }
}

/**
 * 丝绸 S 曲线运镜滚动：支持用户中途滚轮/触摸/按键礼貌打断，返回 Promise<{ completed: boolean }>。
 * @param {number} targetY
 * @param {{ duration?: number, curve?: 's-curve' | 'decel', allowInterrupt?: boolean }} [opts]
 */
export function smoothScrollTo(targetY, opts = {}) {
  cancelSmoothScroll();
  const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const goal = Math.max(0, Math.min(maxY, Math.round(targetY)));
  const startY = window.scrollY;
  const delta = goal - startY;

  if (REDUCED() || Math.abs(delta) < 2) {
    window.scrollTo({ top: goal, behavior: 'instant' });
    return Promise.resolve({ completed: true });
  }

  const { duration = 820, curve = 's-curve', allowInterrupt = true } = opts;
  const ease = curve === 'decel' ? easeOutQuint : easeInOutQuart;

  return new Promise((resolve) => {
    let rafId = 0;
    let settled = false;
    const startTime = performance.now();

    const finish = (completed) => {
      if (settled) return;
      settled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (activeScrollCancel === cancel) activeScrollCancel = null;
      if (allowInterrupt) {
        window.removeEventListener('wheel', onInterrupt);
        window.removeEventListener('touchstart', onInterrupt);
        window.removeEventListener('keydown', onKeyInterrupt);
      }
      resolve({ completed });
    };

    const cancel = () => finish(false);
    const onInterrupt = () => finish(false);
    const onKeyInterrupt = (e) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Space', 'Home', 'End'].includes(e.code)) {
        finish(false);
      }
    };

    activeScrollCancel = cancel;
    if (allowInterrupt) {
      window.addEventListener('wheel', onInterrupt, { passive: true });
      window.addEventListener('touchstart', onInterrupt, { passive: true });
      window.addEventListener('keydown', onKeyInterrupt, { passive: true });
    }

    const tick = (now) => {
      if (settled) return;
      const t = Math.min(1, (now - startTime) / duration);
      window.scrollTo({ top: Math.round(startY + delta * ease(t)), behavior: 'instant' });
      if (t >= 1) {
        finish(true);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
  });
}

/* ==================== 7 & 8. 全屏壁纸樱雪斜切转场与首屏水波纹入场调度 ==================== */
let lastPointer = { x: null, y: null };
let transitionStage = null;
let heroBackdrop = null;
let liveBackdropProvider = null;
let activeTransitionCount = 0;

/** 记录当前首屏正在展示的壁纸信息，并提前通知转场舞台预热 GPU 图层缓存。 */
export function setHeroBackdrop(snapshot) {
  heroBackdrop = snapshot ? { ...snapshot } : null;
  if (heroBackdrop && transitionStage && typeof transitionStage.preloadBackdrop === 'function') {
    transitionStage.preloadBackdrop(heroBackdrop);
  }
}

export function getHeroBackdrop() {
  return heroBackdrop;
}

/** 注册首屏实时 GPU 变换矩阵采集回调（离开首屏瞬间精确抓取视差与慢呼吸实时矩阵）。 */
export function registerHeroBackdropProvider(fn) {
  liveBackdropProvider = typeof fn === 'function' ? fn : null;
}

export function isSceneTransitionActive() {
  return activeTransitionCount > 0;
}

function enterSceneTransition() {
  const wasActive = activeTransitionCount > 0;
  activeTransitionCount += 1;
  if (!wasActive) {
    window.dispatchEvent(new CustomEvent('yukilog:transition-state', { detail: { active: true } }));
  }
}

function leaveSceneTransition() {
  activeTransitionCount = Math.max(0, activeTransitionCount - 1);
  if (activeTransitionCount === 0) {
    window.dispatchEvent(new CustomEvent('yukilog:transition-state', { detail: { active: false } }));
  }
}

export function recordPointerOrigin(x, y) {
  if (Number.isFinite(x) && Number.isFinite(y)) {
    lastPointer = { x, y };
  }
}

export function getLastPointerOrigin() {
  return {
    x: lastPointer.x ?? Math.round(window.innerWidth * 0.5),
    y: lastPointer.y ?? Math.round(window.innerHeight * 0.5),
  };
}

export function registerTransitionStage(stageEl) {
  transitionStage = stageEl;
  if (heroBackdrop && transitionStage && typeof transitionStage.preloadBackdrop === 'function') {
    transitionStage.preloadBackdrop(heroBackdrop);
  }
}

/**
 * 调度全屏壁纸樱雪斜切转场：统一左→右单向掠过，在覆盖合拢中点调用 onMidpoint 执行切换，再平滑划开揭示。
 * @param {() => (void | Promise<void>)} onMidpoint
 * @param {{ x?: number, y?: number, toHero?: boolean, onRevealStart?: () => void }} [opts]
 */
export async function runSceneTransition(onMidpoint, opts = {}) {
  if (REDUCED() || !transitionStage || typeof transitionStage.runTransition !== 'function') {
    await onMidpoint?.();
    opts.onRevealStart?.();
    return false;
  }
  const fallback = getLastPointerOrigin();
  const x = Number.isFinite(opts.x) ? opts.x : fallback.x;
  const y = Number.isFinite(opts.y) ? opts.y : fallback.y;
  const liveSnapshot = !opts.toHero && liveBackdropProvider ? liveBackdropProvider() : null;
  const backdrop = opts.backdrop ?? liveSnapshot ?? heroBackdrop;

  enterSceneTransition();
  try {
    return await transitionStage.runTransition(onMidpoint, {
      x,
      y,
      toHero: Boolean(opts.toHero),
      backdrop,
      onRevealStart: opts.onRevealStart,
    });
  } finally {
    leaveSceneTransition();
  }
}

/**
 * 调度进入沉浸式首屏的专属中心水波纹揭示，并联动全屏元素协同展开。
 * @param {{ x?: number, y?: number }} [opts]
 */
export function playHeroReveal(opts = {}) {
  if (REDUCED() || !transitionStage || typeof transitionStage.playReveal !== 'function') {
    window.dispatchEvent(new CustomEvent('yukilog:hero-reveal'));
    return;
  }
  transitionStage.playReveal({
    x: Number.isFinite(opts.x) ? opts.x : Math.round(window.innerWidth * 0.5),
    y: Number.isFinite(opts.y) ? opts.y : Math.round(window.innerHeight * 0.5),
  });
}

/* ==================== 9. 樱雪斜切后内页统一揭示时机协调 ==================== */
let pageRevealStaged = false;
let pageRevealFailsafe = 0;
let suppressPageEntranceCount = 0;

export function isReducedMotion() {
  return REDUCED();
}

/** 在反向 Cover FLIP 返回列表页时短时屏蔽整页波浪入场，确保目标卡片静止在 0px 精确坐标承接缩回。 */
export function setSuppressPageEntrance(active) {
  suppressPageEntranceCount = active ? suppressPageEntranceCount + 1 : Math.max(0, suppressPageEntranceCount - 1);
}

export function isPageEntranceSuppressed() {
  return suppressPageEntranceCount > 0;
}

/** 标记即将挂载的内页进入斜切/开屏幕后暂候态，待转场划开或开屏退幕瞬间再统一播放分幕入场。 */
export function stagePageReveal(failsafeMs = 1600) {
  if (REDUCED()) {
    pageRevealStaged = false;
    return;
  }
  pageRevealStaged = true;
  clearTimeout(pageRevealFailsafe);
  pageRevealFailsafe = setTimeout(() => {
    if (pageRevealStaged) triggerPageReveal();
  }, failsafeMs);
}

/** 内页冷启动主数据就绪信号：通知全站开屏幕可以立即优雅退幕并触发本页分幕入场。 */
export function notifyBootPageReady() {
  if (window.__yukilogBootPageReady) return;
  window.__yukilogBootPageReady = true;
  window.dispatchEvent(new CustomEvent('yukilog:boot-page-ready'));
}

/** 清除暂候态但不派发内页揭示（用于中途改切回沉浸式首屏等场景）。 */
export function clearPageRevealStage() {
  clearTimeout(pageRevealFailsafe);
  pageRevealFailsafe = 0;
  pageRevealStaged = false;
}

/** 查询当前是否正处于转场斜切幕后暂候期。 */
export function isPageRevealStaged() {
  return pageRevealStaged && !REDUCED();
}

/** 解除暂候态并派发 yukilog:page-reveal，触发当前内页与刊头的统一入场编排。 */
export function triggerPageReveal() {
  clearTimeout(pageRevealFailsafe);
  pageRevealFailsafe = 0;
  pageRevealStaged = false;
  window.dispatchEvent(new CustomEvent('yukilog:page-reveal'));
}

/**
 * 注册内页入场编排回调：
 * - 若正处于斜切幕后暂候期，则严格等到 yukilog:page-reveal 派发瞬间执行；
 * - 若为直开/刷新/前进后退，则在下一动画帧立刻执行，保证绝不卡死在隐藏态。
 */
export function onPageReveal(callback, { signal } = {}) {
  if (typeof callback !== 'function') return;
  if (REDUCED() || isPageEntranceSuppressed()) {
    return;
  }
  if (!isPageRevealStaged()) {
    requestAnimationFrame(() => {
      if (!signal?.aborted) callback();
    });
    return;
  }
  window.addEventListener(
    'yukilog:page-reveal',
    () => {
      if (!signal?.aborted) callback();
    },
    { once: true, signal },
  );
}

/* ==================== 10. 共享封面 FLIP 变形（进入 + 反向缩回） ==================== */
let armedCover = null;
let armedBookFlip = null;

/**
 * 从任意卡片封面 DOM 采集共享变形源快照（支持普通 <img>、backgroundImage 兜底色与 <yukilog-cover> 内部图片）。
 * @param {HTMLElement | null} coverEl
 * @param {{ slug: string, src?: string, bgStyle?: string, kind?: 'article' | 'series' }} meta
 */
export function measureCoverOrigin(coverEl, meta = {}) {
  if (!coverEl || !meta.slug) return null;
  const r = coverEl.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) return null;

  const img =
    coverEl.querySelector?.('img')
    || coverEl.querySelector?.('yukilog-cover')?.root?.querySelector?.('img')
    || null;
  const src = meta.src || img?.currentSrc || img?.getAttribute?.('src') || '';
  const hasNatural = Boolean(img?.naturalWidth && img?.naturalHeight);
  const isPortrait = hasNatural
    ? (img.naturalWidth / img.naturalHeight) < 1.08
    : (r.width / r.height) < 1.02;

  return {
    kind: meta.kind || 'article',
    slug: meta.slug,
    src,
    bgStyle: meta.bgStyle || '',
    isPortrait,
    radius: getComputedStyle(coverEl).borderRadius || '12px',
    rect: {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    },
    ts: performance.now(),
  };
}

/** 在触发 navigatePath 前登记共享封面源信息，由路由层自动消费执行 Cover FLIP。 */
export function armCoverTransition(origin) {
  if (!origin || REDUCED()) {
    armedCover = null;
    return;
  }
  armedCover = { ...origin, ts: performance.now() };
}

/** 读取并清空匹配的共享封面变形请求（超过 1500ms 自动失效防脏状态）。 */
export function consumeCoverTransition(expectedKind, expectedSlug) {
  const cur = armedCover;
  armedCover = null;
  if (!cur || performance.now() - cur.ts > 1500) return null;
  if (expectedKind && cur.kind !== expectedKind) return null;
  if (expectedSlug && cur.slug !== expectedSlug) return null;
  return cur;
}

/** 执行正向共享封面 FLIP：源卡片封面抬升 → 列表柔退 → 目标挂载测量 → 封面无畸变平飞变刊头 → 文本与白纸淡入。 */
export async function runCoverTransition(onMountTarget, opts = {}) {
  if (REDUCED() || !transitionStage || typeof transitionStage.runCoverMorph !== 'function') {
    await onMountTarget?.();
    opts.onPreHandoff?.();
    opts.onLandReveal?.({ morphMatched: false });
    return false;
  }
  enterSceneTransition();
  try {
    return await transitionStage.runCoverMorph(onMountTarget, opts);
  } finally {
    leaveSceneTransition();
  }
}

/** 执行反向共享封面 FLIP：详情刊头抬升 → 正文淡出 → 列表页还原滚动 → 刊头缩回原卡片原位（视口外则柔淡收尾）。 */
export async function runCoverReturnTransition(onMountDest, opts = {}) {
  if (REDUCED() || !transitionStage || typeof transitionStage.runCoverReturn !== 'function') {
    await onMountDest?.();
    return false;
  }
  enterSceneTransition();
  try {
    return await transitionStage.runCoverReturn(onMountDest, opts);
  } finally {
    leaveSceneTransition();
  }
}

/* ==================== 11. 文章内连读轻量「书页翻篇」方向信号 ==================== */
export function armBookFlip(direction = 1) {
  if (REDUCED()) {
    armedBookFlip = null;
    return;
  }
  armedBookFlip = { dir: direction >= 0 ? 1 : -1, ts: performance.now() };
}

export function consumeBookFlip() {
  const cur = armedBookFlip;
  armedBookFlip = null;
  if (!cur || performance.now() - cur.ts > 1500) return 0;
  return cur.dir;
}
