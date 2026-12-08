/**
 * <yukilog-atmosphere>：独立可复用「樱雪流萤」氛围粒子 Web Component。
 * - 严格从全局 tokens.css（--yk-color-primary / --yk-color-secondary / --yk-color-ink-inverse）读取实时色板，零硬编码色值；
 * - 零第三方依赖 Canvas 2D：透光樱粉/冰蓝花瓣轻旋飘落 + 柔光流萤微升 + 光标微风拨动与极淡星尘尾迹；
 * - 内置 ResizeObserver、IntersectionObserver 与 visibilitychange 自动启停，滚出视口或切后台零功耗；自动尊重 prefers-reduced-motion。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function parseColorRgb(raw, fallback) {
  const s = String(raw ?? '').trim();
  const hex = s.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb = s.match(/rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return fallback;
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

const sheet = await loadStyleSheet(new URL('./atmosphere.css', import.meta.url));

export class YukilogAtmosphere extends YukilogElement {
  static styles = [sheet];

  #canvas = null;
  #ctx = null;
  #palette = [];
  #petalSprites = [];
  #fireflySprites = [];
  #width = 0;
  #height = 0;
  #dpr = 1;
  #rafId = 0;
  #lastTime = 0;
  #visible = true;
  #transitionPaused = false;
  #particles = [];
  #sparks = [];
  #pointer = { active: false, x: 0, y: 0, vx: 0, vy: 0, distCarry: 0 };
  #resizeObserver = null;
  #intersectionObserver = null;

  onConnect() {
    document.addEventListener('visibilitychange', () => this.#syncLoop(), { signal: this.signal });
    window.addEventListener(
      'yukilog:transition-state',
      (e) => {
        this.#transitionPaused = Boolean(e.detail?.active);
        this.#syncLoop();
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#stop();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#intersectionObserver?.disconnect();
    this.#intersectionObserver = null;
    this.#particles = [];
    this.#sparks = [];
  }

  /** 由宿主容器按需馈入相对本组件的光标坐标，产生轻柔微风与极淡星尘尾迹。 */
  onPointerMove(x, y) {
    if (!this.isConnected || this.#reducedMotion()) return;
    const p = this.#pointer;
    if (p.active) {
      const dx = x - p.x;
      const dy = y - p.y;
      p.vx = p.vx * 0.55 + dx * 0.45;
      p.vy = p.vy * 0.55 + dy * 0.45;
      p.distCarry += Math.hypot(dx, dy);
      if (p.distCarry > 42 && this.#sparks.length < 24) {
        p.distCarry = 0;
        this.#spawnSpark(x, y, p.vx * 0.08, p.vy * 0.08);
      }
    }
    p.active = true;
    p.x = x;
    p.y = y;
  }

  onPointerLeave() {
    this.#pointer.active = false;
    this.#pointer.vx = 0;
    this.#pointer.vy = 0;
  }

  template() {
    return html`<canvas class="stage" aria-hidden="true"></canvas>`;
  }

  onRendered() {
    this.#stop();
    this.#resizeObserver?.disconnect();
    this.#intersectionObserver?.disconnect();

    this.#canvas = this.$('.stage');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: true }) ?? null;
    this.#resolvePaletteFromTokens();
    this.#resize();

    if (this.#canvas && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#resize());
      this.#resizeObserver.observe(this.#canvas);
    }

    if (typeof IntersectionObserver === 'function') {
      this.#intersectionObserver = new IntersectionObserver(
        (entries) => {
          this.#visible = entries.some((entry) => entry.isIntersecting);
          this.#syncLoop();
        },
        { threshold: 0.02 },
      );
      this.#intersectionObserver.observe(this);
    }

    this.#seed();
    this.#syncLoop();
  }

  #resolvePaletteFromTokens() {
    const cs = getComputedStyle(this);
    const primary = parseColorRgb(cs.getPropertyValue('--yk-color-primary'), [126, 182, 217]);
    const secondary = parseColorRgb(cs.getPropertyValue('--yk-color-secondary'), [232, 164, 180]);
    const white = parseColorRgb(cs.getPropertyValue('--yk-color-ink-inverse'), [244, 247, 250]);

    this.#palette = [
      secondary,
      mixRgb(secondary, white, 0.28),
      mixRgb(secondary, white, 0.68),
      mixRgb(primary, white, 0.2),
      mixRgb(primary, white, 0.62),
    ];
    this.#buildSprites();
  }

  /** 预烘焙 5 色樱瓣与流萤离屏 Sprite 贴图，彻底消除每帧 50 次 RadialGradient 分配与路径重绘。 */
  #buildSprites() {
    const petalSize = 36;
    const fireflySize = 36;
    this.#petalSprites = this.#palette.map(([cr, cg, cb]) => {
      const c = document.createElement('canvas');
      c.width = petalSize;
      c.height = petalSize;
      const g = c.getContext('2d');
      if (!g) return c;
      const half = petalSize / 2;
      const r = half - 2;
      g.translate(half, half);
      const grad = g.createRadialGradient(-r * 0.2, -r * 0.2, 0.6, 0, 0, r * 1.12);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      grad.addColorStop(0.5, `rgba(${cr}, ${cg}, ${cb}, 0.82)`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, -r);
      g.bezierCurveTo(r * 0.95, -r * 0.55, r * 0.85, r * 0.72, 0, r);
      g.bezierCurveTo(-r * 0.85, r * 0.72, -r * 0.95, -r * 0.55, 0, -r);
      g.closePath();
      g.fill();
      return c;
    });
    this.#fireflySprites = this.#palette.map(([cr, cg, cb]) => {
      const c = document.createElement('canvas');
      c.width = fireflySize;
      c.height = fireflySize;
      const g = c.getContext('2d');
      if (!g) return c;
      const half = fireflySize / 2;
      const grad = g.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.42, `rgba(${cr}, ${cg}, ${cb}, 0.65)`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(half, half, half, 0, Math.PI * 2);
      g.fill();
      return c;
    });
  }

  #reducedMotion() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  #resize() {
    if (!this.#canvas || !this.#ctx) return;
    const rect = this.#canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || window.innerWidth));
    const h = Math.max(1, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (w === this.#width && h === this.#height && dpr === this.#dpr) return;
    this.#width = w;
    this.#height = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.#particles.length) this.#seed();
  }

  #createParticle(scatterY = true) {
    const w = this.#width || window.innerWidth;
    const h = this.#height || window.innerHeight;
    const depth = rand(0.35, 1.0);
    const colorIdx = Math.floor(Math.random() * Math.max(1, this.#palette.length));
    const color = this.#palette[colorIdx] || [232, 164, 180];

    if (Math.random() < 0.44) {
      return {
        kind: 'firefly',
        x: rand(0, w),
        y: scatterY ? rand(0, h) : h + rand(8, 36),
        vx: rand(-8, 8),
        vy: -rand(10, 24) * depth,
        bx: 0,
        by: 0,
        r: rand(1.6, 3.6) * depth,
        alpha: rand(0.35, 0.78),
        phase: rand(0, Math.PI * 2),
        phaseSpeed: rand(1.2, 2.4),
        color,
        colorIdx,
      };
    }

    return {
      kind: 'petal',
      x: rand(-20, w + 20),
      y: scatterY ? rand(0, h) : -rand(10, 40),
      vx: rand(-16, -5) * depth,
      vy: rand(18, 38) * depth,
      bx: 0,
      by: 0,
      r: rand(4.2, 7.8) * depth,
      alpha: rand(0.34, 0.68),
      rot: rand(0, Math.PI * 2),
      rotSpeed: rand(-1.3, 1.3),
      tilt: rand(0, Math.PI * 2),
      tiltSpeed: rand(1.0, 2.2),
      phase: rand(0, Math.PI * 2),
      phaseSpeed: rand(0.7, 1.5),
      color,
      colorIdx,
    };
  }

  #spawnSpark(x, y, vx, vy) {
    this.#sparks.push({
      x,
      y,
      vx: vx + rand(-10, 10),
      vy: vy + rand(-10, 10),
      r: rand(1.4, 3.0),
      life: 0,
      maxLife: rand(0.45, 0.82),
      color: pick(this.#palette),
      star: Math.random() < 0.55,
    });
  }

  #seed() {
    const count = Math.max(18, Math.min(52, Math.round((this.#width * this.#height) / 38000)));
    this.#particles = Array.from({ length: count }, () => this.#createParticle(true));
  }

  #syncLoop() {
    if (!this.isConnected) return;
    const shouldRun = this.#visible && !document.hidden && !this.#transitionPaused && !this.#reducedMotion();
    if (shouldRun && !this.#rafId) {
      this.#lastTime = performance.now();
      this.#rafId = requestAnimationFrame(this.#tick);
    } else if (!shouldRun && this.#rafId) {
      this.#stop();
      if (this.#reducedMotion() && this.#ctx) {
        this.#ctx.clearRect(0, 0, this.#width, this.#height);
      }
    }
  }

  #stop() {
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
  }

  #tick = (now) => {
    this.#rafId = 0;
    if (!this.isConnected || !this.#visible || document.hidden || this.#transitionPaused) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.#lastTime) / 1000));
    this.#lastTime = now;

    this.#step(dt);
    this.#draw();

    this.#rafId = requestAnimationFrame(this.#tick);
  };

  #step(dt) {
    const w = this.#width;
    const h = this.#height;
    const ptr = this.#pointer;
    const radius = 140;

    for (let i = 0; i < this.#particles.length; i += 1) {
      const p = this.#particles[i];
      p.phase += p.phaseSpeed * dt;

      if (ptr.active) {
        const dx = p.x - ptr.x;
        const dy = p.y - ptr.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 1 && distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / radius) * 54;
          p.bx += ((dx / dist) * force + ptr.vx * 0.25) * dt;
          p.by += ((dy / dist) * force + ptr.vy * 0.25) * dt;
        }
      }

      p.bx *= Math.pow(0.14, dt);
      p.by *= Math.pow(0.14, dt);

      const sway = Math.sin(p.phase) * (p.kind === 'petal' ? 18 : 9);
      p.x += (p.vx + sway + p.bx) * dt;
      p.y += (p.vy + p.by) * dt;

      if (p.kind === 'petal') {
        p.rot += p.rotSpeed * dt;
        p.tilt += p.tiltSpeed * dt;
      }

      const margin = 28;
      if (p.kind === 'firefly') {
        if (p.y < -margin || p.x < -margin || p.x > w + margin) {
          this.#particles[i] = this.#createParticle(false);
        }
      } else if (p.y > h + margin) {
        this.#particles[i] = this.#createParticle(false);
      } else if (p.x < -margin) {
        p.x = w + margin * 0.5;
      } else if (p.x > w + margin) {
        p.x = -margin * 0.5;
      }
    }

    ptr.vx *= Math.pow(0.08, dt);
    ptr.vy *= Math.pow(0.08, dt);

    for (let i = this.#sparks.length - 1; i >= 0; i -= 1) {
      const s = this.#sparks[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.#sparks.splice(i, 1);
        continue;
      }
      s.vx *= Math.pow(0.18, dt);
      s.vy = s.vy * Math.pow(0.18, dt) + 22 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
  }

  #drawStar(ctx, x, y, r, color, alpha) {
    const [cr, cg, cb] = color;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  #drawPetal(ctx, p, alpha) {
    const sprite = this.#petalSprites[p.colorIdx];
    if (!sprite) return;
    const scaleY = 0.42 + Math.abs(Math.cos(p.tilt)) * 0.58;
    const size = p.r * 2.25;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(1, scaleY);
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  #draw() {
    const ctx = this.#ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.#width, this.#height);

    for (const p of this.#particles) {
      const pulse = 0.62 + 0.38 * Math.sin(p.phase);
      const alpha = p.alpha * pulse;

      if (p.kind === 'petal') {
        this.#drawPetal(ctx, p, alpha);
      } else {
        const sprite = this.#fireflySprites[p.colorIdx];
        if (sprite) {
          const radius = p.r * 2.4;
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, p.x - radius, p.y - radius, radius * 2, radius * 2);
        }
      }
    }
    ctx.globalAlpha = 1;

    for (const s of this.#sparks) {
      const progress = s.life / s.maxLife;
      const alpha = (1 - progress) * (1 - progress) * 0.85;
      const size = s.r * (1 - progress * 0.4);
      if (s.star) {
        this.#drawStar(ctx, s.x, s.y, size * 1.35, s.color, alpha);
      } else {
        const [cr, cg, cb] = s.color;
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

defineElement('yukilog-atmosphere', YukilogAtmosphere);
