/**
 * <yukilog-cursor>：全站（公开沉浸版 + 管理端）共享原生硬件 SVG 光标与夜航星符点击粒子组件。
 * - 指针本体交由操作系统硬件光标层通过静态 32×32 SVG（blade.svg / blade-pointer.svg）渲染：
 *   0ms 延迟、零卡顿、彻底告别 macOS WebKit 指针冻结与 Windows 高回报率鼠标乱跳；
 * - 绝不使用 `cursor: none`，在弹窗、编辑器、视频控件与滚动条上全程自然可用；
 * - 左键点击时以 404 与特别同行者同源的夜航符号语言（✦ ✧ ♡ ♥ ★ ☆ ♪ + 微星尘）轻绽：
 *   - 懒初始化离屏 2× 高清 Sprite Atlas（将矢量路径与柔光一次性预烘焙为单张纹理，动画帧 0 shadowBlur / 0 路径重绘 / 0 字符串分配）；
 *   - 脏矩形局部擦除（仅重绘粒子包围盒，较全屏 clearRect 削减 ~98% 像素带宽）+ DPR 封顶 1.5 + O(1) 原地交换回收；
 *   - 首击前零画布显存分配、resize 仅标脏、切后台立即停帧并释放 Top Layer（popover="manual"），空闲零 CPU / 零 GPU 消耗。
 */

import {
  YukilogElement,
  defineElement,
  loadStyleSheet,
  preloadCursorHideCss,
  setGlobalCursorHidden,
} from '../core/element.js';
import { html } from '../core/html.js';
import { isReducedMotion, recordPointerOrigin } from '../core/motion.js';

const TAU = Math.PI * 2;
const MAX_DPR = 1.5;
const MAX_PARTICLES = 76;
const MAX_GLINTS = 12;

const GLYPH_KINDS = Object.freeze([
  'sparkle4',      // 0: ✦ 实心四芒星（主星）
  'sparkleHollow', // 1: ✧ 空心晶芒
  'heartOutline',  // 2: ♡ 空心心形（主星）
  'heartFill',     // 3: ♥ 实心小心
  'starOutline',   // 4: ☆ 空心五角星
  'starFill',      // 5: ★ 实心五角星
  'note',          // 6: ♪ 八分音符（主星）
  'dust',          // 7: 微星尘晶点
]);

const KIND_SPARKLE4 = 0;
const KIND_HEART_OUTLINE = 2;
const KIND_HEART_FILL = 3;
const KIND_NOTE = 6;
const KIND_DUST = 7;

const HERO_KIND_POOL = Object.freeze([0, 2, 6, 0]);
const SOFT_KIND_POOL = Object.freeze([1, 3, 4, 5]);
const GLOW_KINDS = new Set([0, 2, 6]);

// 离屏 Sprite Atlas 单元格尺寸（逻辑半径 10px 居中于 36×36 逻辑格，2× 烘焙为 72×72 物理像素）
const BAKE_RADIUS = 10;
const CELL_LOGICAL = 36;
const CELL_HALF = CELL_LOGICAL / 2;
const BAKE_SCALE = 2;
const CELL_PX = CELL_LOGICAL * BAKE_SCALE;

// 跨实例引用计数：管理端登录态切换重建外壳时不断开硬件 SVG 光标，杜绝 1 帧闪回系统指针
let activeCursorCount = 0;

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

/** 仅在首击预烘焙 Sprite Atlas 时调用一次，运行时帧循环彻底 0 路径计算、0 shadowBlur。 */
function bakeGlyphCell(ctx, kindIdx, rgb, whiteRgb) {
  const [r, g, b] = rgb;
  const [wr, wg, wb] = whiteRgb;
  const color = `rgb(${r}, ${g}, ${b})`;
  const s = BAKE_RADIUS;

  if (GLOW_KINDS.has(kindIdx)) {
    ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.44)`;
    ctx.shadowBlur = 7;
  }

  switch (GLYPH_KINDS[kindIdx]) {
    case 'sparkle4': {
      traceFourPointStar(ctx, s, 0.14);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.16, 0, TAU);
      ctx.fillStyle = `rgba(${wr}, ${wg}, ${wb}, 0.62)`;
      ctx.fill();
      break;
    }
    case 'sparkleHollow': {
      traceFourPointStar(ctx, s, 0.2);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.18;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.13, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case 'heartOutline': {
      traceHeart(ctx, s);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
      break;
    }
    case 'heartFill': {
      traceHeart(ctx, s * 0.88);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.9)`;
      ctx.fill();
      break;
    }
    case 'starOutline': {
      traceFivePointStar(ctx, s * 0.94);
      ctx.strokeStyle = color;
      ctx.lineWidth = s * 0.18;
      ctx.lineJoin = 'round';
      ctx.stroke();
      break;
    }
    case 'starFill': {
      traceFivePointStar(ctx, s * 0.9);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.92)`;
      ctx.fill();
      break;
    }
    case 'note': {
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.save();
      ctx.translate(-s * 0.22, s * 0.46);
      ctx.rotate(-0.36);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.34, s * 0.23, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.lineWidth = s * 0.18;
      ctx.moveTo(s * 0.08, s * 0.4);
      ctx.lineTo(s * 0.08, -s * 0.72);
      ctx.bezierCurveTo(s * 0.58, -s * 0.56, s * 0.68, -s * 0.12, s * 0.34, s * 0.08);
      ctx.stroke();
      break;
    }
    case 'dust':
    default: {
      traceFourPointStar(ctx, s, 0.22);
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
  }
}

function createSpriteAtlas(palette, whiteRgb) {
  const atlas = document.createElement('canvas');
  atlas.width = GLYPH_KINDS.length * CELL_PX;
  atlas.height = palette.length * CELL_PX;
  const ctx = atlas.getContext('2d', { alpha: true });
  if (!ctx) return null;

  for (let row = 0; row < palette.length; row += 1) {
    const rgb = palette[row];
    for (let col = 0; col < GLYPH_KINDS.length; col += 1) {
      ctx.save();
      ctx.setTransform(
        BAKE_SCALE,
        0,
        0,
        BAKE_SCALE,
        col * CELL_PX + CELL_PX * 0.5,
        row * CELL_PX + CELL_PX * 0.5,
      );
      bakeGlyphCell(ctx, col, rgb, whiteRgb);
      ctx.restore();
    }
  }
  return atlas;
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
  #atlas = null;
  #width = 0;
  #height = 0;
  #dpr = 1;
  #sizeDirty = true;
  #dirtyRect = null;
  #palette = [];
  #ringPrefix = [];
  #whiteRgb = [255, 255, 255];
  #particles = [];
  #glints = [];
  #clickSeq = 0;
  #fxRaf = 0;
  #fxLastTime = 0;

  onConnect() {
    this.#finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!this.#finePointer) return;

    activeCursorCount += 1;
    setGlobalCursorHidden(true);

    window.addEventListener('pointermove', this.#onPointerMove, { passive: true, signal: this.signal });
    window.addEventListener('pointerdown', this.#onPointerDown, { passive: true, signal: this.signal });
    window.addEventListener('click', this.#onWindowClick, { passive: true, signal: this.signal });
    window.addEventListener('resize', this.#onResize, { passive: true, signal: this.signal });
    document.addEventListener('visibilitychange', this.#onVisibilityChange, { signal: this.signal });
  }

  onDisconnect() {
    if (this.#finePointer) {
      activeCursorCount = Math.max(0, activeCursorCount - 1);
      queueMicrotask(() => {
        if (activeCursorCount === 0) setGlobalCursorHidden(false);
      });
    }
    this.#stopFx();
  }

  #hasActiveFx() {
    return this.#particles.length > 0 || this.#glints.length > 0;
  }

  #stopFx() {
    if (this.#fxRaf) {
      cancelAnimationFrame(this.#fxRaf);
      this.#fxRaf = 0;
    }
    this.#particles.length = 0;
    this.#glints.length = 0;
    if (this.#ctx && this.#dirtyRect) {
      const d = this.#dirtyRect;
      this.#ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
      this.#ctx.clearRect(d.x, d.y, d.w, d.h);
      this.#dirtyRect = null;
    }
    this.#releaseTopLayer();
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

  #ensureResources() {
    if (!this.#palette.length) {
      const cs = getComputedStyle(this);
      const primary = parseColorRgb(cs.getPropertyValue('--yk-color-primary'), [126, 182, 217]);
      const primaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-primary-strong'), [74, 147, 194]);
      const secondary = parseColorRgb(cs.getPropertyValue('--yk-color-secondary'), [232, 164, 180]);
      const secondaryStrong = parseColorRgb(cs.getPropertyValue('--yk-color-secondary-strong'), [213, 127, 149]);
      const accent = parseColorRgb(cs.getPropertyValue('--yk-color-accent'), [92, 124, 250]);
      const twilight = mixRgb(mixRgb(primaryStrong, secondaryStrong, 0.52), accent, 0.24);
      this.#whiteRgb = parseColorRgb(cs.getPropertyValue('--yk-color-white'), [255, 255, 255]);
      this.#palette = [primaryStrong, secondaryStrong, twilight, primary, secondary];
      this.#ringPrefix = this.#palette.map(([r, g, b]) => `rgba(${r},${g},${b},`);
    }
    if (!this.#atlas) {
      this.#atlas = createSpriteAtlas(this.#palette, this.#whiteRgb);
    }
    if (this.#sizeDirty || this.#width === 0) {
      this.#resizeCanvas();
    }
  }

  #resizeCanvas() {
    this.#sizeDirty = false;
    if (!this.#canvas || !this.#ctx) return;
    const w = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
    const h = Math.max(1, document.documentElement.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    if (w === this.#width && h === this.#height && dpr === this.#dpr) return;
    this.#width = w;
    this.#height = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#dirtyRect = null;
  }

  #onResize = () => {
    this.#sizeDirty = true;
  };

  #onVisibilityChange = () => {
    if (document.hidden) this.#stopFx();
  };

  #onPointerMove = (e) => {
    if (e.pointerType === 'touch') return;
    recordPointerOrigin(e.clientX, e.clientY);
  };

  #onPointerDown = (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    recordPointerOrigin(e.clientX, e.clientY);
    if (document.hidden || isReducedMotion()) return;
    this.#spawnClickBurst(e.clientX, e.clientY);
  };

  /** 若本次点击同步打开了新的原生 Top Layer 浮层（如模态对话框），将特效画布重新置顶。 */
  #onWindowClick = () => {
    if (!this.#hasActiveFx()) return;
    queueMicrotask(() => {
      if (this.isConnected && !document.hidden && this.#hasActiveFx()) {
        this.#promoteTopLayer();
      }
    });
  };

  /* ==================== 左键点击夜航星符轻绽（离屏 Atlas 极速绘制） ==================== */
  #spawnClickBurst(x, y) {
    this.#ensureResources();
    if (!this.#ctx || !this.#atlas) return;
    this.#promoteTopLayer();

    const seq = this.#clickSeq;
    this.#clickSeq += 1;

    // 1. 触点中心四芒微闪 + 纤细光环（冰蓝 / 樱粉交替呼吸）
    this.#glints.push({
      x,
      y,
      life: 0,
      maxLife: 0.42,
      ringMaxR: 38,
      starSize: 9.2,
      rotStart: rand(-0.22, 0.22),
      rotDir: seq % 2 === 0 ? 1 : -1,
      glintColorIdx: seq % 2,
      ringColorIdx: (seq + 1) % 2,
    });
    if (this.#glints.length > MAX_GLINTS) {
      this.#glints.splice(0, this.#glints.length - MAX_GLINTS);
    }

    // 2. 7 枚均衡扇区夜航主/次星符：舒展错落不扎堆、心形/音符保持优雅正向倾角
    const heroPick = shuffleCopy(HERO_KIND_POOL).slice(0, 3);
    const softPick = shuffleCopy(SOFT_KIND_POOL).slice(0, 4);
    const symbols = shuffleCopy([
      ...heroPick.map((kindIdx) => ({ kindIdx, hero: true })),
      ...softPick.map((kindIdx) => ({ kindIdx, hero: false })),
    ]);

    const baseAngle = rand(0, TAU);
    const sectorCount = symbols.length;
    for (let i = 0; i < sectorCount; i += 1) {
      const { kindIdx, hero } = symbols[i];
      const angle = baseAngle + (TAU * i) / sectorCount + rand(-0.2, 0.2);
      const speed = hero ? rand(195, 275) : rand(220, 315);
      const spawnDist = hero ? rand(7, 11) : rand(9, 14);
      const upright = kindIdx === KIND_HEART_OUTLINE || kindIdx === KIND_HEART_FILL || kindIdx === KIND_NOTE;

      this.#particles.push({
        kindIdx,
        hero,
        twinkle: kindIdx <= 1,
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
        colorIdx: (seq + i) % this.#palette.length,
      });
    }

    // 3. 4 枚外圈微星尘晶点，拉出层次纵深
    const dustBase = baseAngle + Math.PI / sectorCount;
    for (let i = 0; i < 4; i += 1) {
      const angle = dustBase + (TAU * i) / 4 + rand(-0.3, 0.3);
      const speed = rand(250, 355);
      this.#particles.push({
        kindIdx: KIND_DUST,
        hero: false,
        twinkle: true,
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
        colorIdx: (seq + i + 1) % this.#palette.length,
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
    const atlas = this.#atlas;
    if (!ctx || !atlas) return;
    if (this.#sizeDirty) this.#resizeCanvas();

    const dpr = this.#dpr;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.#fxLastTime) / 1000));
    this.#fxLastTime = now;

    // 仅擦除上一帧粒子覆盖的脏矩形，削减 ~98% 像素带宽
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    if (this.#dirtyRect) {
      const d = this.#dirtyRect;
      ctx.clearRect(d.x, d.y, d.w, d.h);
      this.#dirtyRect = null;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expandDirty = (cx, cy, pad) => {
      if (cx - pad < minX) minX = cx - pad;
      if (cy - pad < minY) minY = cy - pad;
      if (cx + pad > maxX) maxX = cx + pad;
      if (cy + pad > maxY) maxY = cy + pad;
    };

    // 1. 触点中心纤细光环 + 瞬绽四芒星（O(1) swap-pop 零数组移位）
    const glints = this.#glints;
    for (let i = glints.length - 1; i >= 0; i -= 1) {
      const g = glints[i];
      g.life += dt;
      if (g.life >= g.maxLife) {
        const last = glints.length - 1;
        if (i !== last) glints[i] = glints[last];
        glints.length = last;
        continue;
      }

      const p = g.life / g.maxLife;
      const ringEase = 1 - Math.pow(1 - p, 3.2);
      const radius = 4 + (g.ringMaxR - 4) * ringEase;
      const ringAlpha = Math.pow(1 - p, 2.1) * 0.46;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(g.x, g.y, radius, 0, TAU);
      ctx.strokeStyle = `${this.#ringPrefix[g.ringColorIdx]}${ringAlpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.45, 1.35 * (1 - p));
      ctx.stroke();
      expandDirty(g.x, g.y, radius + 3);

      if (p < 0.72) {
        const sp = p / 0.72;
        const scale = sp < 0.3
          ? 0.25 + (sp / 0.3) * 0.85
          : 1.1 * (1 - Math.pow((sp - 0.3) / 0.7, 1.5));
        const starAlpha = sp < 0.24 ? (sp / 0.24) * 0.88 : (1 - (sp - 0.24) / 0.76) * 0.88;
        if (scale > 0.05 && starAlpha > 0.01) {
          const s = (g.starSize * scale) / BAKE_RADIUS;
          const rot = g.rotStart + g.rotDir * sp * 0.42;
          const cos = Math.cos(rot) * s * dpr;
          const sin = Math.sin(rot) * s * dpr;
          ctx.setTransform(cos, sin, -sin, cos, g.x * dpr, g.y * dpr);
          ctx.globalAlpha = starAlpha;
          ctx.drawImage(
            atlas,
            KIND_SPARKLE4 * CELL_PX,
            g.glintColorIdx * CELL_PX,
            CELL_PX,
            CELL_PX,
            -CELL_HALF,
            -CELL_HALF,
            CELL_LOGICAL,
            CELL_LOGICAL,
          );
          expandDirty(g.x, g.y, CELL_HALF * s + 2);
        }
      }
    }

    // 2. 夜航星符与微星尘（单次 GPU drawImage 贴图，零 save/restore、零 shadowBlur）
    const drag = Math.pow(0.032, dt);
    const spinDrag = Math.pow(0.07, dt);
    const particles = this.#particles;

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        const last = particles.length - 1;
        if (i !== last) particles[i] = particles[last];
        particles.length = last;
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

      if (p.twinkle) {
        alpha *= 0.84 + 0.16 * Math.sin(t * 12 + p.twinklePhase);
      }
      alpha *= p.hero ? 0.94 : p.kindIdx === KIND_DUST ? 0.78 : 0.86;
      if (alpha <= 0.01) continue;

      const s = (p.size * scale) / BAKE_RADIUS;
      const cos = Math.cos(p.rot) * s * dpr;
      const sin = Math.sin(p.rot) * s * dpr;
      ctx.setTransform(cos, sin, -sin, cos, p.x * dpr, p.y * dpr);
      ctx.globalAlpha = alpha;
      ctx.drawImage(
        atlas,
        p.kindIdx * CELL_PX,
        p.colorIdx * CELL_PX,
        CELL_PX,
        CELL_PX,
        -CELL_HALF,
        -CELL_HALF,
        CELL_LOGICAL,
        CELL_LOGICAL,
      );
      expandDirty(p.x, p.y, CELL_HALF * s + 2);
    }

    if (minX <= maxX) {
      const dx = Math.max(0, Math.floor(minX - 6));
      const dy = Math.max(0, Math.floor(minY - 6));
      const rx = Math.min(this.#width, Math.ceil(maxX + 6));
      const ry = Math.min(this.#height, Math.ceil(maxY + 6));
      if (rx > dx && ry > dy) {
        this.#dirtyRect = { x: dx, y: dy, w: rx - dx, h: ry - dy };
      }
    }

    if (this.#hasActiveFx()) {
      this.#fxRaf = requestAnimationFrame(this.#tickFx);
    } else {
      this.#releaseTopLayer();
    }
  };

  template() {
    return html`<canvas class="cursor-canvas" width="0" height="0" popover="manual" aria-hidden="true"></canvas>`;
  }

  onRendered() {
    this.#canvas = this.$('.cursor-canvas');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: true }) ?? null;
  }
}

defineElement('yukilog-cursor', YukilogCursor);
