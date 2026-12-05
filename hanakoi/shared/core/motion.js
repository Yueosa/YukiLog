/**
 * YukiLog 全站统一流体动效内核（纯原生 Web Animations API，零依赖，自动尊重 prefers-reduced-motion）。
 *
 * 提供 5 类核心动效：
 * 1. syncPillThumb      — 胶囊导航/排序/分类/分页的物理弹簧滑块（跨 re-render 自动记住上次位置平滑滑行）
 * 2. animatePageEnter   — 页面按导航顺序方向平滑横移 + 淡入
 * 3. animateStagger     — 卡片组微错落淡入/按方向滑入
 * 4. captureRects / playFlip — 3×2 ↔ 2×3 布局切换 FLIP 平滑变形
 * 5. scrollToHashTarget — URL 锚点精准定位与柔和闪环高亮（用于动态/评论直达）
 */

const REDUCED = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE_SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';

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
  const { direction = 0, stagger = 36, distance = 22, duration = 340 } = opts;
  const dx = direction > 0 ? distance : direction < 0 ? -distance : 0;
  const dy = direction === 0 ? 14 : 0;
  let index = 0;
  for (const el of elements) {
    if (!el || typeof el.animate !== 'function') continue;
    el.animate(
      [
        { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.985)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      {
        duration,
        delay: Math.min(index * stagger, 220),
        easing: EASE_SPRING,
        fill: 'backwards',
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
