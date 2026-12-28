/**
 * <yukilog-cursor>：公开沉浸版原生硬件 SVG 光标与夜航星符点击粒子组件。
 * - 指针本体交由操作系统硬件光标层通过静态 32×32 SVG（blade.svg / blade-pointer.svg）渲染：
 *   彻底摆脱 JS/DOM 追踪在 Windows 高回报率鼠标下的卡顿乱跳、跨屏跳变，以及 macOS WebKit 合成层冻结问题；
 * - 绝不使用 `cursor: none`，即使在弹窗、视频控件、滚动条或任意慢设备上系统指针也始终可用；
 * - 左键点击时唤醒 Canvas，以 404 与特别同行者同源的夜航符号视觉语言（✦ ✧ ♡ ♥ ★ ☆ ♪ 与微星尘）
 *   绘制高锐度矢量星符轻绽与中心四芒闪光；画布按需升入原生 Top Layer（popover="manual"）并在静止后释放，
 *   无论旁注框、灯箱、Toast 或任意 Top Layer 弹窗打开，点击特效始终清晰浮于最顶层且空闲零功耗。
 */

import {
  YukilogElement,
  defineElement,
  loadStyleSheet,
  preloadCursorHideCss,
  setGlobalCursorHidden,
} from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { isReducedMotion, recordPointerOrigin } from '../../shared/core/motion.js';

const TAU = Math.PI * 2;
const MAX_PARTICLES = 76;
const MAX_GLINTS = 12;

/** 单次点击的平衡符号配方：与 404 / 特别同行者保持统一夜航符号族。 */
const HERO_GLYPHS = Object.freeze(['sparkle4', 'heartOutline', 'note', 'sparkle4']);
const SOFT_GLYPHS = Object.freeze(['sparkleHollow', 'heartFill', 'starOutline', 'starFill']);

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

function mixRgb(a, b, ratio) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * ratio),
    Math.round(a[1] + (b[1] - a[1]) * ratio),
    Math.round(a[2] + (b[2] - a[2]) * ratio),
  ];
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function shuffleCopy(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function traceFourPointStar(ctx, s, waist = 0.14) {
  const c = s * waist;
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.quadraticCurveTo(c, -c, s, 0);
  ctx.quadraticCurveTo(c, c, 0, s);
  ctx.quadraticCurveTo(-c, c, -s, 0);
  ctx.quadraticCurveTo(-c, -c, 0, -s);
  ctx.closePath();
}

function traceHeart(ctx, s) {
  ctx.beginPath();
  ctx.moveTo(0, s * 0.82);
  ctx.bezierCurveTo(-s * 0.96, s * 0.22, -s * 0.94, -s * 0.66, -s * 0.42, -s * 0.72);
  ctx.bezierCurveTo(-s * 0.16, -s * 0.75, -s * 0.03, -s * 0.52, 0, -s * 0.34);
  ctx.bezierCurveTo(s * 0.03, -s * 0.52, s * 0.16, -s * 0.75, s * 0.42, -s * 0.72);
  ctx.bezierCurveTo(s * 0.94, -s * 0.66, s * 0.96, s * 0.22, 0, s * 0.82);
  ctx.closePath();
}

function traceFivePointStar(ctx, s) {
  const inner = s * 0.41;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? s : inner;
    const a = -Math.PI / 2 + (Math.PI * i) / 5;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawGlyph(ctx, kind, size, rgb, alpha, whiteRgb) {
  const [r, g, b] = rgb;
  const [wr, wg, wb] = whiteRgb;
  const color = `rgba(${r}, ${g}, ${b}, ${alpha})`;

  switch (kind) {
    case 'sparkle4': {
      traceFourPointStar(ctx, size, 0.14);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(0.8, size * 0.16), 0, TAU);
      ctx.fillStyle = `rgba(${wr}, ${wg}, ${wb}, ${alpha * 0.58})`;
      ctx.fill();
      break;
    }
    case 'sparkleHollow': {
      traceFourPointStar(ctx, size, 0.2);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.05, size * 0.17);
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(0.7, size * 0.13), 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case 'heartOutline': {
      traceHeart(ctx, size);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.15, size * 0.2);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
      break;
    }
    case 'heartFill': {
      traceHeart(ctx, size * 0.88);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.88})`;
      ctx.fill();
      break;
    }
    case 'starOutline': {
      traceFivePointStar(ctx, size * 0.94);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.05, size * 0.17);
      ctx.lineJoin = 'round';
      ctx.stroke();
      break;
    }
    case 'starFill': {
      traceFivePointStar(ctx, size * 0.9);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha * 0.9})`;
      ctx.fill();
      break;
    }
    case 'note': {
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.save();
      ctx.translate(-size * 0.22, size * 0.46);
      ctx.rotate(-0.36);
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.34, size * 0.23, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.lineWidth = Math.max(1.15, size * 0.18);
      ctx.moveTo(size * 0.08, size * 0.4);
      ctx.lineTo(size * 0.08, -size * 0.72);
      ctx.bezierCurveTo(size * 0.58, -size * 0.56, size * 0.68, -size * 0.12, size * 0.34, size * 0.08);
      ctx.stroke();
      break;
    }
    case 'dust':
    default: {
      traceFourPointStar(ctx, size, 0.22);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
  }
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
  #whiteRgb = [255, 255, 255];
  #particles = [];
  #glints = [];
  #clickSeq = 0;
  #fxRaf = 0;
  #fxLastTime = 0;

  onConnect() {
    this.#finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!this.#finePointer) return;

    setGlobalCursorHidden(true);
    window.addEventListener('pointermove', this.#onPointerMove, { passive: true, signal: this.signal });
    window.addEventListener('pointerdown', this.#onPointerDown, { passive: true, signal: this.signal });
    window.addEventListener('click', this.#onWindowClick, { passive: true, signal: this.signal });
    window.addEventListener('resize', () => this.#resizeCanvas(), { passive: true, signal: this.signal });
  }

  onDisconnect() {
    setGlobalCursorHidden(false);
    if (this.#fxRaf) cancelAnimationFrame(this.#fxRaf);
    this.#fxRaf = 0;
    this.#particles = [];
    this.#glints = [];
    this.#releaseTopLayer();
  }

  #hasActiveFx() {
    return this.#particles.length > 0 || this.#glints.length > 0;
  }

  #promoteTopLayer() {
    const canvas = this.#canvas;
    if (!canvas || typeof canvas.showPopover !== 'function') return;
    try {
      if (canvas.matches(':popover-open')) canvas.hidePopover();
      canvas.showPopover();
    } catch {
      // 降级依赖 :host 的 --yk-z-cursor
    }
  }

  #releaseTopLayer() {
    const canvas = this.#canvas;
    if (!canvas || typeof canvas.hidePopover !== 'function') return;
    try {
      if (canvas.matches(':popover-open')) canvas.hidePopover();
    } catch {
      // 静默兼容
    }
  }

  #resolvePalette() {
    const cs = getComputedStyle(this);
    const primary = parseColorRgb(cs.getPropertyValue('--yk-color-primary'), [126, 182, 217]);
    const primaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-primary-strong'), [74, 147, 194]);
    const secondary = parseColorRgb(cs.getPropertyValue('--yk-color-secondary'), [232, 164, 180]);
    const secondaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-secondary-strong'), [213, 127, 149]);
    const accent = parseColorRgb(cs.getPropertyValue('--yk-color-accent'), [92, 124, 250]);
    const twilight = mixRgb(mixRgb(primaryStrong, secondaryStrong, 0.52), accent, 0.24);
    this.#whiteRgb = parseColorRgb(cs.getPropertyValue('--yk-color-white'), [255, 255, 255]);
    this.#palette = [primaryStrong, secondaryStrong, twilight, primary, secondary];
  }

  #resizeCanvas() {
    if (!this.#canvas || !this.#ctx) return;
    const w = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
    const h = Math.max(1, document.documentElement.clientHeight || window.innerHeight);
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
    if (isReducedMotion()) return;
    this.#spawnClickBurst(e.clientX, e.clientY);
  };

  /** 若本次点击同步打开了新的原生 Top Layer 浮层（如模态对话框），将特效画布重新置顶。 */
  #onWindowClick = () => {
    if (!this.#hasActiveFx()) return;
    queueMicrotask(() => {
      if (this.isConnected && this.#hasActiveFx()) {
        this.#promoteTopLayer();
      }
    });
  };

  /* ==================== 左键点击夜航星符轻绽（✦ ✧ ♡ ♥ ★ ☆ ♪ + 微星尘） ==================== */
  #spawnClickBurst(x, y) {
    if (!this.#palette.length) this.#resolvePalette();
    this.#resizeCanvas();
    this.#promoteTopLayer();

    const seq = this.#clickSeq;
    this.#clickSeq += 1;

    // 1. 触点中心四芒微闪 + 纤细光环（冰蓝 / 樱粉交替呼吸）
    const glintColor = this.#palette[seq % 2];
    const ringColor = this.#palette[(seq + 1) % 2];
    this.#glints.push({
      x,
      y,
      life: 0,
      maxLife: 0.42,
      ringMaxR: 38,
      starSize: 9.2,
      rotStart: rand(-0.22, 0.22),
      rotDir: seq % 2 === 0 ? 1 : -1,
      glintColor,
      ringColor,
    });
    if (this.#glints.length > MAX_GLINTS) {
      this.#glints.splice(0, this.#glints.length - MAX_GLINTS);
    }

    // 2. 7 枚均衡扇区夜航主/次星符：舒展错落不扎堆、心形/音符保持优雅正向倾角
    const heroPick = shuffleCopy(HERO_GLYPHS).slice(0, 3);
    const softPick = shuffleCopy(SOFT_GLYPHS).slice(0, 4);
    const symbols = shuffleCopy([
      ...heroPick.map((kind) => ({ kind, hero: true })),
      ...softPick.map((kind) => ({ kind, hero: false })),
    ]);

    const baseAngle = rand(0, TAU);
    const sectorCount = symbols.length;
    for (let i = 0; i < sectorCount; i += 1) {
      const { kind, hero } = symbols[i];
      const angle = baseAngle + (TAU * i) / sectorCount + rand(-0.2, 0.2);
      const speed = hero ? rand(195, 275) : rand(220, 315);
      const spawnDist = hero ? rand(7, 11) : rand(9, 14);
      const upright = kind === 'heartOutline' || kind === 'heartFill' || kind === 'note';
      const colorIdx = (seq + i) % this.#palette.length;

      this.#particles.push({
        kind,
        hero,
        x: x + Math.cos(angle) * spawnDist,
        y: y + Math.sin(angle) * spawnDist,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - rand(16, 32),
        size: hero ? rand(6.6, 8.4) : rand(5.0, 6.6),
        rot: upright ? rand(-0.2, 0.2) : rand(-0.48, 0.48),
        vrot: upright ? rand(-0.5, 0.5) : rand(-1.75, 1.75),
        lift: rand(32, 52),
        twinklePhase: rand(0, TAU),
        life: 0,
        maxLife: hero ? rand(0.72, 0.9) : rand(0.64, 0.82),
        color: this.#palette[colorIdx],
      });
    }

    // 3. 4 枚外圈微星尘晶点，拉出层次纵深
    const dustBase = baseAngle + Math.PI / sectorCount;
    for (let i = 0; i < 4; i += 1) {
      const angle = dustBase + (TAU * i) / 4 + rand(-0.3, 0.3);
      const speed = rand(250, 355);
      this.#particles.push({
        kind: 'dust',
        hero: false,
        x: x + Math.cos(angle) * 10,
        y: y + Math.sin(angle) * 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - rand(12, 26),
        size: rand(2.3, 3.4),
        rot: rand(0, TAU),
        vrot: rand(-2.2, 2.2),
        lift: rand(24, 40),
        twinklePhase: rand(0, TAU),
        life: 0,
        maxLife: rand(0.56, 0.76),
        color: this.#palette[(seq + i + 1) % this.#palette.length],
      });
    }

    if (this.#particles.length > MAX_PARTICLES) {
      this.#particles.splice(0, this.#particles.length - MAX_PARTICLES);
    }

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

    // 1. 触点中心纤细光环 + 瞬绽四芒星
    for (let i = this.#glints.length - 1; i >= 0; i -= 1) {
      const g = this.#glints[i];
      g.life += dt;
      if (g.life >= g.maxLife) {
        this.#glints.splice(i, 1);
        continue;
      }
      const p = g.life / g.maxLife;
      const ringEase = 1 - Math.pow(1 - p, 3.2);
      const radius = 4 + (g.ringMaxR - 4) * ringEase;
      const ringAlpha = Math.pow(1 - p, 2.1) * 0.46;
      const [rr, rg, rb] = g.ringColor;

      ctx.beginPath();
      ctx.arc(g.x, g.y, radius, 0, TAU);
      ctx.strokeStyle = `rgba(${rr}, ${rg}, ${rb}, ${ringAlpha})`;
      ctx.lineWidth = Math.max(0.45, 1.35 * (1 - p));
      ctx.stroke();

      // 中心四芒闪光在 0..0.72 周期内轻绽旋散
      if (p < 0.72) {
        const sp = p / 0.72;
        const scale = sp < 0.3
          ? 0.25 + (sp / 0.3) * 0.85
          : 1.1 * (1 - Math.pow((sp - 0.3) / 0.7, 1.5));
        const starAlpha = sp < 0.24 ? (sp / 0.24) * 0.88 : (1 - (sp - 0.24) / 0.76) * 0.88;
        if (scale > 0.05 && starAlpha > 0.01) {
          ctx.save();
          ctx.translate(g.x, g.y);
          ctx.rotate(g.rotStart + g.rotDir * sp * 0.42);
          drawGlyph(ctx, 'sparkle4', g.starSize * scale, g.glintColor, starAlpha, this.#whiteRgb);
          ctx.restore();
        }
      }
    }

    // 2. 夜航星符与微星尘（丝滑空气阻尼 + 轻柔上浮 + 呼吸渐隐）
    const drag = Math.pow(0.032, dt);
    const spinDrag = Math.pow(0.07, dt);

    for (let i = this.#particles.length - 1; i >= 0; i -= 1) {
      const p = this.#particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.#particles.splice(i, 1);
        continue;
      }

      p.vx *= drag;
      p.vy *= drag;
      p.vy -= p.lift * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vrot *= spinDrag;
      p.rot += p.vrot * dt;

      const t = p.life / p.maxLife;
      let scale;
      if (t < 0.16) {
        const u = t / 0.16;
        scale = 0.34 + 0.78 * (1 - Math.pow(1 - u, 2.4));
      } else if (t < 0.56) {
        const u = (t - 0.16) / 0.4;
        scale = 1.12 - 0.12 * u;
      } else {
        const u = (t - 0.56) / 0.44;
        scale = 1.0 - 0.36 * Math.pow(u, 1.35);
      }

      let alpha;
      if (t < 0.12) {
        alpha = t / 0.12;
      } else if (t < 0.58) {
        alpha = 1;
      } else {
        alpha = Math.max(0, 1 - Math.pow((t - 0.58) / 0.42, 1.45));
      }

      if (p.kind === 'dust' || p.kind === 'sparkle4' || p.kind === 'sparkleHollow') {
        const shimmer = 0.84 + 0.16 * Math.sin(t * 12 + p.twinklePhase);
        alpha *= shimmer;
      }
      alpha *= p.hero ? 0.94 : p.kind === 'dust' ? 0.78 : 0.86;
      if (alpha <= 0.01) continue;

      const [cr, cg, cb] = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.hero) {
        ctx.shadowColor = `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.42})`;
        ctx.shadowBlur = 7;
      }
      drawGlyph(ctx, p.kind, p.size * scale, p.color, alpha, this.#whiteRgb);
      ctx.restore();
    }

    if (this.#hasActiveFx()) {
      this.#fxRaf = requestAnimationFrame(this.#tickFx);
    } else {
      this.#releaseTopLayer();
    }
  };

  template() {
    return html`<canvas class="cursor-canvas" popover="manual" aria-hidden="true"></canvas>`;
  }

  onRendered() {
    this.#canvas = this.$('.cursor-canvas');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: true }) ?? null;
    this.#resolvePalette();
    this.#resizeCanvas();
  }
}

defineElement('yukilog-cursor', YukilogCursor);
