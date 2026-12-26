/**
 * <yukilog-cursor>：公开沉浸版原生硬件 SVG 光标与左键点击减速实心粒子组件。
 * - 指针本体交由操作系统硬件光标层通过静态 32×32 SVG（blade.svg / blade-pointer.svg）渲染：
 *   彻底摆脱 JS/DOM 追踪在 Windows 高回报率鼠标下的卡顿乱跳、跨屏跳变，以及 macOS WebKit 合成层冻结问题；
 * - 绝不使用 `cursor: none`，即使在弹窗、视频控件、滚动条或任意慢设备上系统指针也始终可用；
 * - 仅在左键点击时唤醒 Canvas 绘制 12 颗强阻力减速实心圆粒与双层触点环，无粒子时自动停转 rAF 零后台消耗。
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
    window.addEventListener('resize', () => this.#resizeCanvas(), { passive: true, signal: this.signal });
  }

  onDisconnect() {
    setGlobalCursorHidden(false);
    if (this.#fxRaf) cancelAnimationFrame(this.#fxRaf);
    this.#fxRaf = 0;
    this.#particles = [];
    this.#rings = [];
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

  #onPointerMove = (e) => {
    if (e.pointerType === 'touch') return;
    recordPointerOrigin(e.clientX, e.clientY);
  };

  #onPointerDown = (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    recordPointerOrigin(e.clientX, e.clientY);
    this.#spawnClickBurst(e.clientX, e.clientY);
  };

  /* ==================== 左键点击丰盈实心圆粒辐射（强阻力减速加速度） ==================== */
  #spawnClickBurst(x, y) {
    if (!this.#palette.length) this.#resolvePalette();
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
    return html`<canvas class="cursor-canvas" aria-hidden="true"></canvas>`;
  }

  onRendered() {
    this.#canvas = this.$('.cursor-canvas');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: true }) ?? null;
    this.#resolvePalette();
    this.#resizeCanvas();
  }
}

defineElement('yukilog-cursor', YukilogCursor);
