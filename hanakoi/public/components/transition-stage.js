/**
 * <yukilog-transition-stage>：公开沉浸版全屏转场覆盖层与首屏水波纹入场舞台。
 * - 樱雪斜切：GPU 预缓存的视口固定首屏壁纸 + 实时变换矩阵同步 + 冰蓝樱粉流光斜刃纯 clip-path 裁切；
 * - 共享封面 FLIP：横图封面无畸变放大平飞变白纸顶封 / 竖图立绘不裁切直飞右框 + 柔焦底幕绽放 / 返回缩回原卡片闭环；
 * - 首屏入场：中心三圈发光水波纹从容荡开，并派发 yukilog:hero-reveal 驱动全屏元素协同展开；
 * - 全部动画关键帧与色板均在 transition-stage.css 中消费 tokens.css 定义，JS 仅调度阶段类名与纯数据变量。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { registerTransitionStage, scaleEnterMs } from '../../shared/core/motion.js';
import { cssUrl } from '../../shared/core/format.js';

const SLASH_COVER_MS = 420;
const SLASH_REVEAL_MS = 520;
const RIPPLE_REVEAL_MS = 2250;
const EASE_FLUID = 'cubic-bezier(0.22, 1, 0.36, 1)';
const GPU_FLIP_STEPS = 16;

function sampleBezier(x1, y1, x2, y2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let t = x;
  for (let i = 0; i < 6; i += 1) {
    const u = 1 - t;
    const cx = 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t;
    const dx = 3 * u * u * x1 + 6 * u * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(dx) < 1e-6) break;
    t = Math.min(1, Math.max(0, t - (cx - x) / dx));
  }
  const u = 1 - t;
  return 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
}

/**
 * 构建 100% GPU 合成层 FLIP 关键帧（零 left/top/width/height/box-shadow 重排重绘！）：
 * 外层 card 锚定在终点矩形上做 translate3d + scale(sx, sy)，内层 media-inner 同步做反向等比补偿 scale(sMax/sx, sMax/sy)，
 * 全程保持图片 x/y 缩放严格相等（0% 拉伸畸变）且终点 t=1 精确回落 scale(1, 1) 像素级交接。
 */
function buildGpuFlipFrames(srcRect, destRect) {
  const destW = Math.max(1, destRect.width);
  const destH = Math.max(1, destRect.height);
  const dx = srcRect.left - destRect.left;
  const dy = srcRect.top - destRect.top;
  const sx = Math.max(0.05, srcRect.width / destW);
  const sy = Math.max(0.05, srcRect.height / destH);

  const outerFrames = [];
  const innerFrames = [];
  for (let i = 0; i <= GPU_FLIP_STEPS; i += 1) {
    const t = i / GPU_FLIP_STEPS;
    const e = sampleBezier(0.22, 1, 0.36, 1, t);
    const tx = (1 - e) * dx;
    const ty = (1 - e) * dy;
    const curSx = sx + (1 - sx) * e;
    const curSy = sy + (1 - sy) * e;
    const curMax = Math.max(curSx, curSy);
    const ix = curMax / curSx;
    const iy = curMax / curSy;
    outerFrames.push({
      offset: t,
      transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${curSx.toFixed(5)}, ${curSy.toFixed(5)})`,
    });
    innerFrames.push({
      offset: t,
      transform: `scale(${ix.toFixed(5)}, ${iy.toFixed(5)})`,
    });
  }
  return { outerFrames, innerFrames };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrames(count = 2) {
  return new Promise((resolve) => {
    const step = (left) => {
      if (left <= 0) resolve();
      else requestAnimationFrame(() => step(left - 1));
    };
    step(count);
  });
}

const sheet = await loadStyleSheet(new URL('./transition-stage.css', import.meta.url));

export class YukilogTransitionStage extends YukilogElement {
  static styles = [sheet];

  #transRunId = 0;
  #revealRunId = 0;
  #revealTimer = 0;

  onConnect() {
    registerTransitionStage(this);
  }

  onDisconnect() {
    registerTransitionStage(null);
    clearTimeout(this.#revealTimer);
    this.#resetMorphLayer();
  }

  /** 预先将首屏当前壁纸挂载至转场舞台的 GPU 图层缓存，消除首次斜切时的纹理上传抖动。 */
  preloadBackdrop(backdrop) {
    this.#applyBackdrop(backdrop, true);
  }

  #applyBackdrop(backdrop, useRestMatrix = false) {
    const wrap = this.$('.slash-bg-wrap');
    if (!wrap) return;
    if (!backdrop?.url) {
      wrap.dataset.bgMode = 'none';
      return;
    }
    const bgImg = cssUrl(backdrop.url);
    for (const el of wrap.querySelectorAll('.slash-bg-layer')) {
      if (el.style.backgroundImage !== bgImg) {
        el.style.backgroundImage = bgImg;
      }
    }
    if (backdrop.position) {
      wrap.dataset.bgMode = 'focal';
      wrap.style.setProperty('--slash-bg-pos', backdrop.position);
      wrap.style.setProperty('--slash-bg-size', backdrop.size || 'cover');
    } else {
      wrap.dataset.bgMode = 'dual';
    }

    const parallaxTf =
      !useRestMatrix && backdrop.parallaxTransform && backdrop.parallaxTransform !== 'none'
        ? backdrop.parallaxTransform
        : 'scale(1.048)';
    const layerTf =
      !useRestMatrix && backdrop.layerTransform && backdrop.layerTransform !== 'none'
        ? backdrop.layerTransform
        : 'none';
    wrap.style.setProperty('--slash-parallax-tf', parallaxTf);
    wrap.style.setProperty('--slash-layer-tf', layerTf);
  }

  /** 执行两段式全屏壁纸樱雪斜切转场：覆盖合拢 → 执行 onMidpoint → 平滑划开揭示。 */
  async runTransition(onMidpoint, opts = {}) {
    const layer = this.$('.trans-slash');
    if (!layer) {
      await onMidpoint?.();
      opts.onRevealStart?.();
      return false;
    }

    const runId = ++this.#transRunId;
    // A scene transition supersedes any interrupted cover flight.
    this.#resetMorphLayer();
    layer.classList.remove('is-covering', 'is-revealing');
    this.#applyBackdrop(opts.backdrop, Boolean(opts.toHero));

    void layer.offsetWidth;
    layer.classList.add('is-covering');

    await wait(SLASH_COVER_MS);
    if (runId !== this.#transRunId) return false;

    try {
      await onMidpoint?.();
    } catch {
      /* 即使中点回调异常也确保覆盖层顺利揭示不阻挡界面 */
    }

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (runId !== this.#transRunId) return false;

    layer.classList.remove('is-covering');
    void layer.offsetWidth;
    layer.classList.add('is-revealing');
    opts.onRevealStart?.();

    await wait(SLASH_REVEAL_MS);
    if (runId === this.#transRunId) {
      layer.classList.remove('is-revealing');
    }
    return true;
  }

  #resetMorphLayer() {
    const morph = this.$('.trans-morph');
    if (!morph) return;
    morph.classList.remove('is-active', 'is-portrait-flight');
    for (const el of morph.querySelectorAll('.morph-ambient, .morph-card, .morph-media-inner, .morph-card-scrim')) {
      for (const anim of el.getAnimations?.() || []) anim.cancel();
      el.removeAttribute('style');
    }
    const img = morph.querySelector('.morph-img');
    if (img) {
      img.removeAttribute('src');
      img.classList.remove('is-visible');
    }
    const fb = morph.querySelector('.morph-fallback');
    if (fb) {
      fb.removeAttribute('style');
      fb.classList.remove('is-visible');
    }
    const ambBg = morph.querySelector('.morph-ambient-bg');
    if (ambBg) ambBg.removeAttribute('style');
  }

  #populateMorphMedia(origin) {
    const morph = this.$('.trans-morph');
    if (!morph) return;
    const img = morph.querySelector('.morph-img');
    const fb = morph.querySelector('.morph-fallback');
    const ambBg = morph.querySelector('.morph-ambient-bg');
    if (origin.src) {
      if (img) {
        img.src = origin.src;
        img.classList.add('is-visible');
      }
      if (fb) fb.classList.remove('is-visible');
      if (ambBg) ambBg.style.backgroundImage = cssUrl(origin.src);
    } else {
      if (img) img.classList.remove('is-visible');
      if (fb) {
        fb.style.background = origin.bgStyle || 'linear-gradient(135deg, var(--yk-color-primary-soft), var(--yk-color-secondary-soft))';
        fb.classList.add('is-visible');
      }
      if (ambBg) ambBg.removeAttribute('style');
    }
  }

  /**
   * 正向共享封面 FLIP（零闪烁像素级交接）：
   * 1. 浮层封面在原位精确落帧 → 真实 .content 柔隐露出「雪霁微光」真底纸（顶栏全程清晰不闪）
   * 2. 挂载目标文章并精准量测 .masthead-media（与立绘框）内边缘矩形
   * 3. 封面无畸变平飞落位，飞行末段阴影回归真实静态值、暗幕同步到位
   * 4. 100% 落位先在浮层背后亮出真实底层封面并等 2 帧 GPU 栅格化完成 → 0 帧无痕撤销浮层 → 标题/白纸/固定目录优雅淡入
   */
  async runCoverMorph(
    onMountTarget,
    { origin, contentEl, onSourceExit, getTarget, onPreHandoff, onLandReveal } = {},
  ) {
    const morph = this.$('.trans-morph');
    if (!morph || !origin?.rect) {
      await onMountTarget?.();
      onPreHandoff?.();
      onLandReveal?.({ morphMatched: false });
      return false;
    }

    const runId = ++this.#transRunId;
    this.$('.trans-slash')?.classList.remove('is-covering', 'is-revealing');
    this.#resetMorphLayer();

    const ambient = morph.querySelector('.morph-ambient');
    const card = morph.querySelector('.morph-card');
    const mediaInner = morph.querySelector('.morph-media-inner');
    const scrim = morph.querySelector('.morph-card-scrim');
    if (!ambient || !card || !mediaInner || !scrim) {
      await onMountTarget?.();
      onPreHandoff?.();
      onLandReveal?.({ morphMatched: false });
      return false;
    }

    this.#populateMorphMedia(origin);
    const { left, top, width, height } = origin.rect;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.width = `${width}px`;
    card.style.height = `${height}px`;
    card.style.borderRadius = origin.radius || '12px';
    card.style.transform = 'none';
    card.style.opacity = '1';
    mediaInner.style.transform = 'none';
    scrim.style.opacity = '0';
    ambient.style.opacity = '0';

    morph.classList.add('is-active');
    await nextFrames(1);
    if (runId !== this.#transRunId) return false;

    // 第 1 拍：源页面各区块向四周优雅退场（顶栏上退、侧栏右滑、其余卡片轻沉），绝非整页干淡！
    const exitHandled = Boolean(onSourceExit?.());
    let contentFadeOut = null;
    if (!exitHandled && contentEl) {
      contentFadeOut = contentEl.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: 185, easing: 'ease-out', fill: 'forwards' },
      );
    }

    await wait(195);
    if (runId !== this.#transRunId) {
      contentFadeOut?.cancel();
      return false;
    }

    try {
      await onMountTarget?.();
    } catch {
      /* 兜底防异常锁死 */
    }
    if (contentEl) {
      contentFadeOut?.cancel();
      contentEl.style.opacity = '';
    }
    await nextFrames(2);
    if (runId !== this.#transRunId) return false;

    const target = getTarget?.();
    if (!target?.mastheadRect) {
      onPreHandoff?.();
      onLandReveal?.({ morphMatched: false });
      const fadeCard = card.animate(
        [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.95)' }],
        { duration: 220, easing: 'ease-out', fill: 'forwards' },
      );
      await fadeCard.finished.catch(() => {});
      if (runId === this.#transRunId) this.#resetMorphLayer();
      return true;
    }

    const usePortraitFlight = Boolean(target.isPortrait && target.plateRect && origin.src);
    const destRect = usePortraitFlight ? target.plateRect : target.mastheadRect;
    const destRadius = usePortraitFlight ? (target.plateRadius || '14px') : (target.mastheadRadius || '21px 21px 0 0');
    const flightMs = scaleEnterMs(500);

    if (usePortraitFlight) {
      morph.classList.add('is-portrait-flight');
      const mr = target.mastheadRect;
      ambient.style.left = `${mr.left}px`;
      ambient.style.top = `${mr.top}px`;
      ambient.style.width = `${mr.width}px`;
      ambient.style.height = `${mr.height}px`;
      ambient.style.borderRadius = target.mastheadRadius || '21px 21px 0 0';
      ambient.animate(
        [
          { opacity: 0, transform: 'scale(0.97)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: Math.round(flightMs * 0.88), delay: 30, easing: EASE_FLUID, fill: 'forwards' },
      );
    } else if (origin.src) {
      scrim.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: Math.round(flightMs * 0.78), delay: Math.round(flightMs * 0.18), easing: 'ease-out', fill: 'forwards' },
      );
    }

    // 第 2 拍：将卡片一次性锚定到终点矩形，全程仅在 GPU 合成层驱动 transform（0 Layout / 0 Paint / 0 畸变）
    const { outerFrames, innerFrames } = buildGpuFlipFrames(origin.rect, destRect);
    card.style.left = `${destRect.left}px`;
    card.style.top = `${destRect.top}px`;
    card.style.width = `${destRect.width}px`;
    card.style.height = `${destRect.height}px`;
    card.style.borderRadius = destRadius;
    card.style.boxShadow = usePortraitFlight
      ? '0 18px 40px -14px rgb(6 10 18 / 58%), 0 0 0 1px rgb(255 255 255 / 10%)'
      : 'none';

    const flightOpts = { duration: flightMs, easing: 'linear', fill: 'forwards' };
    const flight = card.animate(outerFrames, flightOpts);
    const innerFlight = mediaInner.animate(innerFrames, flightOpts);

    await Promise.all([flight.finished.catch(() => {}), innerFlight.finished.catch(() => {})]);
    if (runId !== this.#transRunId) return false;

    // 第 3 拍：100% 像素精确重合！先在浮层正后方点亮真实刊头封面，等 2 帧 GPU 栅格化就绪再无痕撤去浮层，零闪烁交接！
    onPreHandoff?.();
    await nextFrames(2);
    if (runId !== this.#transRunId) return false;

    this.#resetMorphLayer();
    // 就在撤去浮层的同一帧，标题/返回胶囊在暗幕下淡入、白纸从刊头下沿展开、固定目录滑入
    onLandReveal?.({ morphMatched: true, isPortrait: usePortraitFlight });
    return true;
  }

  /**
   * 反向共享封面 FLIP（零闪烁缩回原卡片）：
   * 1. 浮层精确覆盖真实刊头后淡出白纸与文字 → 2. 挂载目标列表页并还原滚动位置 → 3. 缩回原卡片精确矩形后等 2 帧无痕交接
   */
  async runCoverReturn(
    onMountDest,
    { origin, contentEl, onArticleExit, findDestCover, onDestEnter, onDestLanded } = {},
  ) {
    const morph = this.$('.trans-morph');
    if (!morph || !origin?.rect) {
      await onMountDest?.();
      return false;
    }

    const runId = ++this.#transRunId;
    this.$('.trans-slash')?.classList.remove('is-covering', 'is-revealing');
    this.#resetMorphLayer();

    const ambient = morph.querySelector('.morph-ambient');
    const card = morph.querySelector('.morph-card');
    const mediaInner = morph.querySelector('.morph-media-inner');
    const scrim = morph.querySelector('.morph-card-scrim');
    if (!ambient || !card || !mediaInner || !scrim) {
      await onMountDest?.();
      return false;
    }

    this.#populateMorphMedia(origin);
    const { left, top, width, height } = origin.rect;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.width = `${width}px`;
    card.style.height = `${height}px`;
    card.style.borderRadius = origin.radius || '21px 21px 0 0';
    card.style.transform = 'none';
    card.style.opacity = '1';
    mediaInner.style.transform = 'none';
    scrim.style.opacity = origin.isPortrait ? '0' : '1';

    if (origin.isPortrait && origin.ambientRect) {
      morph.classList.add('is-portrait-flight');
      const ar = origin.ambientRect;
      ambient.style.left = `${ar.left}px`;
      ambient.style.top = `${ar.top}px`;
      ambient.style.width = `${ar.width}px`;
      ambient.style.height = `${ar.height}px`;
      ambient.style.borderRadius = origin.ambientRadius || '21px 21px 0 0';
      ambient.style.opacity = '1';
    } else {
      ambient.style.opacity = '0';
    }

    morph.classList.add('is-active');
    await nextFrames(1);
    if (runId !== this.#transRunId) return false;

    // 第 1 拍：文章页白纸下沉收卷、固定目录左滑收起、刊头文字隐去，封面停驻前景准备缩回
    const articleExited = Boolean(onArticleExit?.());
    let contentFadeOut = null;
    if (!articleExited && contentEl) {
      contentFadeOut = contentEl.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: 170, easing: 'ease-out', fill: 'forwards' },
      );
    }

    await wait(185);
    if (runId !== this.#transRunId) {
      contentFadeOut?.cancel();
      return false;
    }

    // 挂载目标列表页期间用 visibility: hidden 保持 100% 真实几何量测且绝不在动画前闪出 2 帧！
    if (contentEl) {
      contentEl.style.visibility = 'hidden';
      contentFadeOut?.cancel();
      contentEl.style.opacity = '';
    }
    try {
      await onMountDest?.();
    } catch {
      /* 静默兜底 */
    }
    await nextFrames(2);
    if (runId !== this.#transRunId) {
      if (contentEl) contentEl.style.visibility = '';
      return false;
    }

    const dest = findDestCover?.();
    const returnMs = scaleEnterMs(460);

    if (dest?.rect && dest.el) {
      dest.el.style.visibility = 'hidden';
      try {
        // 第 2 拍：同帧启动周边元素空间归位（fill: backwards 帧 0 即透明）再恢复可见，彻底零预闪！
        onDestEnter?.(origin.slug);
        if (contentEl) contentEl.style.visibility = '';

        if (origin.isPortrait && origin.ambientRect) {
          ambient.animate(
            [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.95)' }],
            { duration: 240, easing: 'ease-out', fill: 'forwards' },
          );
        } else {
          scrim.animate(
            [{ opacity: 1 }, { opacity: 0 }],
            { duration: Math.round(returnMs * 0.6), easing: 'ease-out', fill: 'forwards' },
          );
        }

        const { outerFrames, innerFrames } = buildGpuFlipFrames(origin.rect, dest.rect);
        card.style.left = `${dest.rect.left}px`;
        card.style.top = `${dest.rect.top}px`;
        card.style.width = `${dest.rect.width}px`;
        card.style.height = `${dest.rect.height}px`;
        card.style.borderRadius = dest.radius || '12px';
        card.style.boxShadow = 'none';

        const flightOpts = { duration: returnMs, easing: 'linear', fill: 'forwards' };
        const flight = card.animate(outerFrames, flightOpts);
        const innerFlight = mediaInner.animate(innerFrames, flightOpts);

        await Promise.all([flight.finished.catch(() => {}), innerFlight.finished.catch(() => {})]);
        if (runId !== this.#transRunId) return false;

        dest.el.style.visibility = '';
        await nextFrames(2);
      } finally {
        dest.el.style.visibility = '';
        if (contentEl) contentEl.style.visibility = '';
      }
      if (runId === this.#transRunId) {
        this.#resetMorphLayer();
        onDestLanded?.(origin.slug);
      }
      return true;
    }

    // 目标卡片不在视口内：同样先启动空间归位再恢复可见，杜绝 2 帧预闪
    onDestEnter?.(null);
    if (contentEl) contentEl.style.visibility = '';
    if (origin.isPortrait && origin.ambientRect) {
      ambient.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    }
    const softExit = card.animate(
      [
        { opacity: 1, transform: 'scale(1) translate3d(0, 0, 0)' },
        { opacity: 0, transform: 'scale(0.93) translate3d(0, 14px, 0)' },
      ],
      { duration: 260, easing: EASE_FLUID, fill: 'forwards' },
    );
    await softExit.finished.catch(() => {});
    if (runId === this.#transRunId) this.#resetMorphLayer();
    return true;
  }

  /** 播放进入沉浸式首屏的专属中心水波纹揭示，并通知全屏元素同步展开。 */
  playReveal(opts = {}) {
    const stage = this.$('.stage');
    const layer = this.$('.reveal-ripple');
    if (!stage || !layer) return;

    const runId = ++this.#revealRunId;
    clearTimeout(this.#revealTimer);
    layer.classList.remove('is-playing');

    stage.style.setProperty('--rx', `${Math.round(opts.x ?? window.innerWidth * 0.5)}px`);
    stage.style.setProperty('--ry', `${Math.round(opts.y ?? window.innerHeight * 0.5)}px`);

    void layer.offsetWidth;
    layer.classList.add('is-playing');
    window.dispatchEvent(new CustomEvent('yukilog:hero-reveal'));

    this.#revealTimer = setTimeout(() => {
      if (runId === this.#revealRunId) {
        layer.classList.remove('is-playing');
      }
    }, RIPPLE_REVEAL_MS);
  }

  template() {
    return html`
      <div class="stage" aria-hidden="true">
        <div class="trans-slash">
          <div class="slash-band slash-accent"></div>
          <div class="slash-band slash-main">
            <div class="slash-bg-wrap" data-bg-mode="none">
              <div class="slash-bg-parallax">
                <div class="slash-bg-layer slash-bg-focal"></div>
                <div class="slash-bg-layer slash-bg-blur"></div>
                <div class="slash-bg-layer slash-bg-contain"></div>
              </div>
              <div class="slash-bg-glaze"></div>
            </div>
          </div>
        </div>

        <div class="trans-morph">
          <div class="morph-ambient">
            <div class="morph-ambient-bg"></div>
            <div class="morph-ambient-scrim"></div>
          </div>
          <div class="morph-card">
            <div class="morph-media-inner">
              <img class="morph-img" alt="">
              <div class="morph-fallback"></div>
            </div>
            <div class="morph-card-scrim"></div>
          </div>
        </div>

        <div class="reveal-ripple">
          <div class="reveal-glow"></div>
          <div class="reveal-ring reveal-ring-1"></div>
          <div class="reveal-ring reveal-ring-2"></div>
          <div class="reveal-ring reveal-ring-3"></div>
        </div>
      </div>
    `;
  }
}

defineElement('yukilog-transition-stage', YukilogTransitionStage);
