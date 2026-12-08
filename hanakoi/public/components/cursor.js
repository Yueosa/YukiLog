/**
 * <yukilog-cursor>：公开沉浸版工业级矢量 SVG 光标与左键点击减速实心粒子组件。
 * - 仅在精细指针设备（hover: hover & pointer: fine）启用，触摸屏零干扰；
 * - 通过 element.js 外置 cursor-hide.css 共享样式表穿透全站 Shadow DOM 隐去原生光标；
 * - 夜航星刃折面 SVG 指针（针尖 (2,2) 零偏移热点、悬停染樱粉旋转尾星、输入框切换精密 I-Beam）；
 * - 左键点击爆发 12 颗大中小错落实心圆粒与双层触点环，带强阻力减速加速度优雅煞停并收缩消散；
 * - 全部色板实时解析自 tokens.css，无粒子时自动停转 rAF 零后台消耗。
 */

import {
  YukilogElement,
  defineElement,
  loadStyleSheet,
  preloadCursorHideCss,
  setGlobalCursorHidden,
} from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { recordPointerOrigin } from '../../shared/core/motion.js';

const INTERACTIVE_SELECTOR =
  'a[href], button, [role="button"], label, summary, [data-act], [data-spa], .social-icon, .article, .moment-card, .dyn-card, .pulse-row, .card, .friend-card, .hit-card, .series-hit, .section-row, .post-toc-item, .masthead-portrait-plate, .reel-track, .series-reel, yukilog-button, yukilog-article-card, yukilog-series-spot, yukilog-back-pill, yukilog-segmented, yukilog-select';
const TEXT_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], .cm-content';

function parseColorRgb(raw, fallback) {
  const s = String(raw ?? '').trim();
  const hex = s.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = s.match(/rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return fallback;
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

const [sheet] = await Promise.all([
  loadStyleSheet(new URL('./cursor.css', import.meta.url)),
  preloadCursorHideCss(),
]);

export class YukilogCursor extends YukilogElement {
  static styles = [sheet];

  #finePointer = false;
  #visible = false;
  #mode = 'default';
  #layer = null;
  #moveRaf = 0;
  #pendingX = -100;
  #pendingY = -100;
  #pendingPath = null;
  #lastTopNode = null;

  #canvas = null;
  #ctx = null;
  #width = 0;
  #height = 0;
  #dpr = 1;
  #palette = [];
  #inkRgb = [28, 39, 51];
  #particles = [];
  #rings = [];
  #fxRaf = 0;
  #fxLastTime = 0;

  onConnect() {
    this.#finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!this.#finePointer) return;

    setGlobalCursorHidden(true);
    window.addEventListener('pointermove', this.#onPointerMove, { passive: true, signal: this.signal });
    window.addEventListener('pointerdown', this.#onPointerDown, { passive: true, signal: this.signal });
    window.addEventListener('blur', this.#onLeave, { signal: this.signal });
    document.documentElement.addEventListener('pointerleave', this.#onLeave, { signal: this.signal });
    window.addEventListener('resize', () => this.#resizeCanvas(), { passive: true, signal: this.signal });
  }

  onDisconnect() {
    setGlobalCursorHidden(false);
    if (this.#moveRaf) cancelAnimationFrame(this.#moveRaf);
    this.#moveRaf = 0;
    if (this.#fxRaf) cancelAnimationFrame(this.#fxRaf);
    this.#fxRaf = 0;
    this.#particles = [];
    this.#rings = [];
  }

  #reducedMotion() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  #resolvePalette() {
    const cs = getComputedStyle(this);
    const primary = parseColorRgb(cs.getPropertyValue('--yk-color-primary'), [126, 182, 217]);
    const primaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-primary-strong'), [74, 147, 194]);
    const secondary = parseColorRgb(cs.getPropertyValue('--yk-color-secondary'), [232, 164, 180]);
    const secondaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-secondary-strong'), [213, 127, 149]);
    const white = parseColorRgb(cs.getPropertyValue('--yk-color-ink-inverse'), [244, 247, 250]);
    this.#inkRgb = parseColorRgb(cs.getPropertyValue('--yk-color-ink'), [28, 39, 51]);
    this.#palette = [primary, secondary, primaryStrong, secondaryStrong, white];
  }

  #resizeCanvas() {
    if (!this.#canvas || !this.#ctx) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.#width && h === this.#height && dpr === this.#dpr) return;
    this.#width = w;
    this.#height = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  #detectMode(path) {
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      if (node.matches?.(TEXT_SELECTOR)) return 'text';
      if (node.matches?.(INTERACTIVE_SELECTOR)) return 'pointer';
    }
    return 'default';
  }

  #flushMove = () => {
    this.#moveRaf = 0;
    const layer = this.#layer || this.$('.cursor-layer');
    if (!layer) return;

    if (!this.#visible) {
      this.#visible = true;
      layer.classList.add('is-visible');
    }
    layer.style.setProperty('--cx', `${this.#pendingX.toFixed(1)}px`);
    layer.style.setProperty('--cy', `${this.#pendingY.toFixed(1)}px`);

    const path = this.#pendingPath;
    this.#pendingPath = null;
    if (path) {
      const topNode = path[0] ?? null;
      if (topNode !== this.#lastTopNode) {
        this.#lastTopNode = topNode;
        const nextMode = this.#detectMode(path);
        if (nextMode !== this.#mode) {
          this.#mode = nextMode;
          layer.classList.toggle('is-pointer', nextMode === 'pointer');
          layer.classList.toggle('is-text', nextMode === 'text');
        }
      }
    }
  };

  #onPointerMove = (e) => {
    if (e.pointerType === 'touch') return;
    recordPointerOrigin(e.clientX, e.clientY);
    this.#pendingX = e.clientX;
    this.#pendingY = e.clientY;
    // composedPath() 必须在事件同步派发期捕获；仅当顶层命中节点可能变化时交给 rAF 批量检测
    const path = e.composedPath();
    this.#pendingPath = path[0] !== this.#lastTopNode ? path : null;
    if (!this.#moveRaf) {
      this.#moveRaf = requestAnimationFrame(this.#flushMove);
    }
  };

  #onPointerDown = (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    recordPointerOrigin(e.clientX, e.clientY);

    const layer = this.#layer || this.$('.cursor-layer');
    if (layer) {
      layer.style.setProperty('--cx', `${e.clientX.toFixed(1)}px`);
      layer.style.setProperty('--cy', `${e.clientY.toFixed(1)}px`);
    }

    if (!this.#reducedMotion()) {
      this.#spawnClickBurst(e.clientX, e.clientY);
    }
  };

  #onLeave = () => {
    this.#visible = false;
    this.#lastTopNode = null;
    (this.#layer || this.$('.cursor-layer'))?.classList.remove('is-visible');
  };

  /* ==================== 左键点击丰盈实心圆粒辐射（强阻力减速加速度） ==================== */
  #spawnClickBurst(x, y) {
    const count = 12;
    const baseAngle = rand(0, Math.PI * 2);
    for (let i = 0; i < count; i += 1) {
      const angle = baseAngle + (Math.PI * 2 * i) / count + rand(-0.2, 0.2);
      const isHeroOrb = i % 3 === 0;
      const speed = isHeroOrb ? rand(320, 480) : rand(240, 390);
      this.#particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: isHeroOrb ? rand(7.6, 10.2) : rand(5.0, 7.2),
        life: 0,
        maxLife: rand(0.56, 0.8),
        color: this.#palette[i % this.#palette.length],
      });
    }

    this.#rings.push(
      { x, y, r: 6, maxR: 52, life: 0, maxLife: 0.44, color: this.#palette[0] },
      { x, y, r: 3, maxR: 34, life: 0, maxLife: 0.34, color: this.#palette[1] },
    );

    if (!this.#fxRaf) {
      this.#fxLastTime = performance.now();
      this.#fxRaf = requestAnimationFrame(this.#tickFx);
    }
  }

  #tickFx = (now) => {
    this.#fxRaf = 0;
    const ctx = this.#ctx;
    if (!ctx) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.#fxLastTime) / 1000));
    this.#fxLastTime = now;

    ctx.clearRect(0, 0, this.#width, this.#height);

    for (let i = this.#rings.length - 1; i >= 0; i -= 1) {
      const ring = this.#rings[i];
      ring.life += dt;
      if (ring.life >= ring.maxLife) {
        this.#rings.splice(i, 1);
        continue;
      }
      const p = ring.life / ring.maxLife;
      const eased = 1 - Math.pow(1 - p, 3.2);
      const radius = ring.r + (ring.maxR - ring.r) * eased;
      const alpha = (1 - p) * (1 - p) * 0.62;
      const [cr, cg, cb] = ring.color;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
      ctx.lineWidth = Math.max(0.8, 2.4 * (1 - p));
      ctx.stroke();
    }

    const drag = Math.pow(0.011, dt);
    const [ir, ig, ib] = this.#inkRgb;

    for (let i = this.#particles.length - 1; i >= 0; i -= 1) {
      const p = this.#particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.#particles.splice(i, 1);
        continue;
      }
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const progress = p.life / p.maxLife;
      const shrink = progress < 0.28 ? 1 : Math.max(0.04, 1 - Math.pow((progress - 0.28) / 0.72, 1.35));
      const alpha = progress < 0.72 ? 0.96 : Math.max(0, (1 - progress) / 0.28) * 0.96;
      const radius = p.r * shrink;
      const [cr, cg, cb] = p.color;

      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${alpha * 0.2})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (this.#particles.length > 0 || this.#rings.length > 0) {
      this.#fxRaf = requestAnimationFrame(this.#tickFx);
    }
  };

  template() {
    return html`
      <canvas class="cursor-canvas" aria-hidden="true"></canvas>
      <div class="cursor-layer" aria-hidden="true">
        <div class="cursor-anchor">
          <svg class="svg-blade" viewBox="0 0 32 32">
            <defs>
              <linearGradient id="yk-blade-light" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop class="stop-white" offset="0%"></stop>
                <stop class="stop-primary-soft" offset="100%"></stop>
              </linearGradient>
              <linearGradient id="yk-blade-ice" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop class="stop-primary-mid" offset="0%"></stop>
                <stop class="stop-primary" offset="100%"></stop>
              </linearGradient>
              <linearGradient id="yk-blade-sakura" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop class="stop-secondary-soft" offset="0%"></stop>
                <stop class="stop-secondary" offset="100%"></stop>
              </linearGradient>
            </defs>
            <polygon class="blade-left" points="2,2 9.8,25.6 13.6,17.4"></polygon>
            <polygon class="blade-right" points="2,2 13.6,17.4 23.8,13.6"></polygon>
            <line class="blade-ridge" x1="3.4" y1="3.4" x2="13.2" y2="16.8"></line>
            <polygon class="blade-outline" points="2,2 9.8,25.6 13.6,17.4 23.8,13.6"></polygon>
            <path class="blade-spark" d="M 21 17.4 Q 21 22 25.6 22 Q 21 22 21 26.6 Q 21 22 16.4 22 Q 21 22 21 17.4 Z"></path>
          </svg>

          <svg class="svg-ibeam" viewBox="0 0 20 24">
            <path class="ibeam-halo" d="M 6.5 3.5 L 13.5 3.5 M 10 3.5 L 10 20.5 M 6.5 20.5 L 13.5 20.5"></path>
            <path class="ibeam-stroke" d="M 6.5 3.5 L 13.5 3.5 M 10 3.5 L 10 20.5 M 6.5 20.5 L 13.5 20.5"></path>
          </svg>
        </div>
      </div>
    `;
  }

  onRendered() {
    this.#layer = this.$('.cursor-layer');
    this.#canvas = this.$('.cursor-canvas');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: true }) ?? null;
    this.#resolvePalette();
    this.#resizeCanvas();
  }
}

defineElement('yukilog-cursor', YukilogCursor);
