/**
 * <yukilog-transition-stage>：公开沉浸版全屏转场覆盖层与首屏水波纹入场舞台。
 * - 樱雪斜切：GPU 预缓存的视口固定首屏壁纸 + 实时变换矩阵同步 + 冰蓝樱粉流光斜刃纯 clip-path 裁切；
 * - 首屏入场：中心三圈发光水波纹从容荡开，并派发 yukilog:hero-reveal 驱动全屏元素协同展开；
 * - 全部动画关键帧与色板均在 transition-stage.css 中消费 tokens.css 定义，JS 仅调度阶段类名与纯数据变量。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { registerTransitionStage } from '../../shared/core/motion.js';

const SLASH_COVER_MS = 420;
const SLASH_REVEAL_MS = 520;
const RIPPLE_REVEAL_MS = 2250;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    const bgImg = `url("${backdrop.url}")`;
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
    layer.classList.remove('is-covering', 'is-revealing');
    this.#applyBackdrop(opts.backdrop, Boolean(opts.toHero));
    layer.dataset.dir = String((opts.direction ?? 1) < 0 ? -1 : 1);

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
        <div class="trans-slash" data-dir="1">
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
