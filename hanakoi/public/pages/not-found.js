/**
 * 公开站标志性「4 [摸摸头头像] 4」治愈系多轨道星环页：<yukilog-page-not-found>
 * - `4 [头像] 4` 与三枚主按钮绝对居中锁死不动，零布局跳动；
 * - Q 弹对话框浮于头像正上方，入场与每次摸头播放果冻 Q 弹动画；
 * - 6 枚真实站标彩蛋各自拥有独立倾角、独立偏心率、顺逆时针交错速度的卫星轨道；
 *   每次摸头发射一颗新卫星入轨并浮现其专属斜轨，鼠标抓到任意卫星时该星丝滑刹停并点亮星环，
 *   其余卫星同步进入轻缓慢放，真正像伸手抓星星一样。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { textFromHtml, truncate } from '../../shared/core/format.js';
import {
  animateEntrance,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
} from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
import { shortDynamicId } from '../../shared/core/yukilog-share.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./not-found.css', import.meta.url));

const PARTICLE_GLYPHS = Object.freeze(['♡', '✦', '✧', '♪']);
const PARTICLE_TONES = Object.freeze(['tone-sakura', 'tone-sky', 'tone-accent', 'tone-gold']);
const LAUNCH_DURATION_MS = 680;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const SVG_NS = 'http://www.w3.org/2000/svg';
const WHIP_IMPULSE = 2.4;
const MAX_SPIN = 13.0;
const SPIN_INJECT_RATE = 6.5;
const SPIN_DRAG_RATE = 0.18;
const FAST_SPIN_THRESHOLD = 0.55;

const BUBBLE_JELLY_KEYFRAMES = Object.freeze([
  { opacity: 0, transform: 'translateY(16px) scale(0.58, 1.24)', offset: 0 },
  { opacity: 1, transform: 'translateY(-7px) scale(1.1, 0.88)', offset: 0.34 },
  { opacity: 1, transform: 'translateY(3px) scale(0.95, 1.06)', offset: 0.6 },
  { opacity: 1, transform: 'translateY(-1px) scale(1.02, 0.99)', offset: 0.8 },
  { opacity: 1, transform: 'translateY(0) scale(1, 1)', offset: 1 },
]);

const BUBBLE_BOUNCE_KEYFRAMES = Object.freeze([
  { transform: 'translateY(0) scale(1, 1)', offset: 0 },
  { transform: 'translateY(-5px) scale(1.08, 0.9)', offset: 0.32 },
  { transform: 'translateY(2px) scale(0.96, 1.05)', offset: 0.65 },
  { transform: 'translateY(0) scale(1, 1)', offset: 1 },
]);

const PAT_SQUISH_KEYFRAMES = Object.freeze([
  { transform: 'scale(1, 1)', offset: 0 },
  { transform: 'scale(1.12, 0.84) translateY(4px)', offset: 0.28 },
  { transform: 'scale(0.93, 1.07) translateY(-3px)', offset: 0.62 },
  { transform: 'scale(1, 1)', offset: 1 },
]);

const HEART_HOP_KEYFRAMES = Object.freeze([
  { transform: 'scale(1) rotate(0deg)', offset: 0 },
  { transform: 'scale(1.26) rotate(-14deg) translateY(-3px)', offset: 0.42 },
  { transform: 'scale(1) rotate(0deg)', offset: 1 },
]);

/**
 * 6 条真实多倾角卫星轨道预设：
 * - tiltDeg：轨道平面倾角（正负交错形成立体行星系星环）
 * - rxRatio / ryRatio：相对可用半轴的比例（内/中/外分层，不同偏心率）
 * - speed：公转角速度（rad/s，正顺时针、负逆时针）
 * - startAngle：入轨初始相位，确保 6 颗星发散于不同象限
 */
const ORBIT_PRESETS = Object.freeze([
  Object.freeze({ tiltDeg: -24, rxRatio: 0.78, ryRatio: 0.72, speed: 0.27, startAngle: -0.65, tone: 'sky' }),
  Object.freeze({ tiltDeg: 21, rxRatio: 0.92, ryRatio: 0.78, speed: -0.22, startAngle: 2.35, tone: 'sakura' }),
  Object.freeze({ tiltDeg: -12, rxRatio: 0.86, ryRatio: 0.9, speed: 0.19, startAngle: 0.85, tone: 'accent' }),
  Object.freeze({ tiltDeg: 30, rxRatio: 0.82, ryRatio: 0.76, speed: -0.25, startAngle: -2.25, tone: 'sky' }),
  Object.freeze({ tiltDeg: -32, rxRatio: 0.96, ryRatio: 0.84, speed: 0.17, startAngle: 1.75, tone: 'sakura' }),
  Object.freeze({ tiltDeg: 14, rxRatio: 0.98, ryRatio: 0.95, speed: -0.2, startAngle: -1.35, tone: 'accent' }),
]);

function easeOutBack(t) {
  const c1 = 1.48;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** 计算旋转椭圆的实际半宽/半高，用于精确防越界缩放。 */
function rotatedEllipseBounds(rx, ry, tiltRad) {
  const c = Math.cos(tiltRad);
  const s = Math.sin(tiltRad);
  return {
    halfW: Math.hypot(rx * c, ry * s),
    halfH: Math.hypot(rx * s, ry * c),
  };
}

export class YukilogPageNotFound extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['missing-path'];

  #shellMounted = false;
  #site = null;
  #revealed = isReducedMotion();
  #patCount = 0;
  #randomLoading = false;
  #patTimer = 0;
  #patAnim = null;
  #heartAnim = null;
  #bubbleAnim = null;
  #particleTimers = new Set();

  /* 多倾角卫星星座引擎状态（仅发射 ≥ 1 颗卫星且前台可见时运行 rAF） */
  #satellites = [];
  #caughtCount = 0;
  #boostCursor = 0;
  #rafId = 0;
  #lastFrameTs = 0;
  #stageBounds = { cx: 640, cy: 460, maxHalfW: 480, maxHalfH: 310, compact: false };
  #resizeObserver = null;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val || null;
    this.#syncSite();
  }
  get site() {
    return this.#site;
  }

  onConnect() {
    this.#syncDocumentTitle();
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    document.addEventListener('visibilitychange', this.#onVisibilityChange, { signal: this.signal });
    notifyBootPageReady();
  }

  onDisconnect() {
    this.#stopOrbitLoop();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    clearTimeout(this.#patTimer);
    this.#patAnim?.cancel();
    this.#heartAnim?.cancel();
    this.#bubbleAnim?.cancel();
    for (const timer of this.#particleTimers) clearTimeout(timer);
    this.#particleTimers.clear();
  }

  attributeChangedCallback(name, oldVal, nextVal) {
    if (name === 'missing-path') {
      if (oldVal !== nextVal && this.#shellMounted) {
        this.#syncMissingPath();
      }
      return;
    }
    super.attributeChangedCallback(name, oldVal, nextVal);
  }

  #syncDocumentTitle() {
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    document.title = `${PUBLIC_COPY.notFound.pageTitle} · ${siteTitle}`;
  }

  #syncSite() {
    this.#syncDocumentTitle();
    const ownerName = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatarUrl = this.#site?.avatarUrl || '';

    const avatar = this.$('#pat-avatar');
    if (avatar) {
      avatar.name = ownerName;
      avatar.alt = ownerName;
      avatar.src = avatarUrl;
    }

    const trigger = this.$('#pat-trigger');
    if (trigger) {
      trigger.setAttribute('aria-label', PUBLIC_COPY.notFound.patAria(ownerName));
    }
  }

  #syncMissingPath() {
    const host = this.$('#missing-path-host');
    if (!host) return;
    const missing = (this.getAttribute('missing-path') || '').trim();
    if (!missing) {
      host.replaceChildren();
      return;
    }
    renderInto(
      host,
      html`
        <div class="missing-path-pill">
          <yukilog-icon name="activity" size="13"></yukilog-icon>
          <span>${PUBLIC_COPY.notFound.missingPathPrefix}</span>
          <code>${missing}</code>
        </div>
      `,
    );
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    const stage = this.$('.not-found-stage');
    stage?.classList.remove('is-staging');

    const blocks = this.$$('.stage-center > .reveal-block');
    if (blocks.length) {
      animateEntrance(blocks, {
        dx: 0,
        dy: 18,
        stagger: 80,
        duration: 460,
        delayBase: 30,
        scale: 0.985,
      });
    }
    this.#popBubble(PUBLIC_COPY.notFound.patLines[0]);
  }

  /** 在头像正上方以 Q 弹果冻动画弹出/更新对话气泡（纯合成器 WAAPI，零布局重排、零中心位移）。 */
  #popBubble(text) {
    const bubble = this.$('#pat-bubble');
    const textEl = this.$('#pat-bubble-text');
    const countBadge = this.$('#pat-count-badge');
    if (!bubble || !textEl) return;

    textEl.textContent = text;
    if (countBadge) {
      if (this.#patCount > 0) {
        countBadge.hidden = false;
        countBadge.textContent = PUBLIC_COPY.notFound.patCountShort(this.#patCount);
      } else {
        countBadge.hidden = true;
      }
    }

    const wasHidden = bubble.hidden;
    bubble.hidden = false;
    if (!isReducedMotion() && typeof bubble.animate === 'function') {
      this.#bubbleAnim?.cancel();
      this.#bubbleAnim = bubble.animate(
        wasHidden ? BUBBLE_JELLY_KEYFRAMES : BUBBLE_BOUNCE_KEYFRAMES,
        {
          duration: wasHidden ? 560 : 380,
          easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
          fill: 'none',
        },
      );
    }
  }

  #handlePat() {
    this.#patCount += 1;
    const c = PUBLIC_COPY.notFound;

    const trigger = this.$('#pat-trigger');
    if (trigger) {
      clearTimeout(this.#patTimer);
      trigger.classList.add('is-patted');
      this.#patTimer = setTimeout(() => {
        trigger.classList.remove('is-patted');
      }, 450);

      if (!isReducedMotion() && typeof trigger.animate === 'function') {
        this.#patAnim?.cancel();
        this.#patAnim = trigger.animate(PAT_SQUISH_KEYFRAMES, {
          duration: 380,
          easing: 'cubic-bezier(0.2, 0.75, 0.3, 1)',
          fill: 'none',
        });
        const heart = trigger.querySelector('.pat-heart-pill');
        if (heart && typeof heart.animate === 'function') {
          this.#heartAnim?.cancel();
          this.#heartAnim = heart.animate(HEART_HOP_KEYFRAMES, {
            duration: 380,
            easing: 'cubic-bezier(0.2, 0.75, 0.3, 1)',
            fill: 'none',
          });
        }
      }
    }

    const lineIdx = this.#patCount % c.patLines.length;
    this.#popBubble(c.patLines[lineIdx]);
    this.#spawnPatParticles();
    this.#launchNextSatellite();
  }

  /** 测量舞台尺寸并重算所有已发射卫星的独立倾斜椭圆半轴，保证 100% 落在安全区内。 */
  #measureStage() {
    const stage = this.$('.not-found-stage');
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const compact = w <= 680;

    const topClear = 96;
    const bottomClear = 44;
    const sidePad = compact ? 74 : 118;
    const cx = w / 2;
    const cy = topClear + (h - topClear - bottomClear) / 2;
    const maxHalfW = Math.max(96, w / 2 - sidePad);
    const maxHalfH = Math.max(125, (h - topClear - bottomClear) / 2 - 22);

    this.#stageBounds = { cx, cy, maxHalfW, maxHalfH, compact };

    for (const sat of this.#satellites) {
      this.#updateSatelliteGeometry(sat);
    }
  }

  #updateSatelliteGeometry(sat) {
    const { cx, cy, maxHalfW, maxHalfH, compact } = this.#stageBounds;
    const { tiltDeg, rxRatio, ryRatio } = sat.preset;
    const tiltRad = tiltDeg * DEG;

    const baseRx = compact ? maxHalfW * (0.72 + rxRatio * 0.28) : maxHalfW * rxRatio;
    const baseRy = compact ? maxHalfH * (0.78 + ryRatio * 0.22) : maxHalfH * ryRatio;

    const bounds = rotatedEllipseBounds(baseRx, baseRy, tiltRad);
    const fitScale = Math.min(
      1,
      bounds.halfW > 0 ? maxHalfW / bounds.halfW : 1,
      bounds.halfH > 0 ? maxHalfH / bounds.halfH : 1,
    );

    sat.rx = baseRx * fitScale;
    sat.ry = baseRy * fitScale;
    sat.tiltRad = tiltRad;

    if (sat.trackEl) {
      sat.trackEl.setAttribute('cx', cx.toFixed(1));
      sat.trackEl.setAttribute('cy', cy.toFixed(1));
      sat.trackEl.setAttribute('rx', sat.rx.toFixed(1));
      sat.trackEl.setAttribute('ry', sat.ry.toFixed(1));
      sat.trackEl.setAttribute(
        'transform',
        `rotate(${tiltDeg} ${cx.toFixed(1)} ${cy.toFixed(1)})`,
      );
    }
  }

  #launchNextSatellite() {
    const sites = PUBLIC_COPY.notFound.patSites;
    const orbitLayer = this.$('#orbit-layer');
    const trackSvg = this.$('#orbit-track-svg');
    if (!orbitLayer || !sites.length) return;

    if (this.#satellites.length < sites.length) {
      if (!this.#satellites.length) this.#measureStage();
      const idx = this.#satellites.length;
      const site = sites[idx];
      const preset = ORBIT_PRESETS[idx % ORBIT_PRESETS.length];
      const satEl = this.#createSatelliteElement(site, idx);
      orbitLayer.append(satEl);

      // 为该卫星创建专属倾斜虚线轨道环
      let trackEl = null;
      if (trackSvg) {
        trackEl = document.createElementNS(SVG_NS, 'ellipse');
        trackEl.setAttribute('class', `orbit-track-ring tone-${preset.tone}`);
        trackSvg.append(trackEl);
        requestAnimationFrame(() => trackEl?.classList.add('is-visible'));
      }

      const sat = {
        site,
        preset,
        el: satEl,
        trackEl,
        rx: 320,
        ry: 220,
        tiltRad: preset.tiltDeg * DEG,
        angle: preset.startAngle,
        omega: preset.speed,
        spin: 0,
        whipQueue: 0,
        catchBlend: 1,
        isFast: false,
        launchStartedAt: performance.now(),
        caught: false,
      };
      this.#updateSatelliteGeometry(sat);
      this.#satellites.push(sat);
      this.#bindSatelliteCatch(sat);

      this.#startOrbitLoop();
    } else {
      // 全部 6 颗卫星已在轨：像抽陀螺一样轮流为单颗未被抓住的卫星叠加平滑加速冲量，越抽越快、零回弹顿挫
      const total = this.#satellites.length;
      let target = null;
      for (let i = 0; i < total; i += 1) {
        const candidate = this.#satellites[(this.#boostCursor + i) % total];
        if (!candidate.caught) {
          target = candidate;
          this.#boostCursor = (this.#boostCursor + i + 1) % total;
          break;
        }
      }
      if (target) {
        const headroom = Math.max(0, MAX_SPIN - target.spin);
        target.whipQueue = Math.min(headroom, target.whipQueue + WHIP_IMPULSE);
      }
      this.#startOrbitLoop();
    }
  }

  #createSatelliteElement(site, idx) {
    const c = PUBLIC_COPY.notFound;
    const anchor = document.createElement('a');
    anchor.className = 'orbit-satellite';
    anchor.href = site.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.dataset.satIdx = String(idx);
    anchor.setAttribute('aria-label', c.offSiteOpenTip(site.name));

    const firstFavicon = site.favicons?.[0] || '';
    renderInto(
      anchor,
      html`
        <span class="sat-star-spark" aria-hidden="true">✦</span>
        <span class="sat-icon-box" aria-hidden="true">
          ${firstFavicon
            ? html`<img class="sat-favicon" src="${firstFavicon}" alt="" referrerpolicy="no-referrer" loading="eager">`
            : ''}
          <yukilog-icon class="sat-fallback-icon" name="${site.fallbackIcon}" size="17"></yukilog-icon>
        </span>
        <span class="sat-text">
          <span class="sat-name">${site.name}</span>
          <span class="sat-desc">${site.desc}</span>
        </span>
        <yukilog-icon class="sat-arrow" name="arrow-up-right" size="13"></yukilog-icon>
      `,
    );

    this.#attachFaviconLoader(anchor, site.favicons);
    return anchor;
  }

  #bindSatelliteCatch(sat) {
    const setCaught = (next) => {
      if (sat.caught === next) return;
      sat.caught = next;
      this.#caughtCount = Math.max(0, this.#caughtCount + (next ? 1 : -1));
      sat.el.classList.toggle('is-caught', next);
      sat.trackEl?.classList.toggle('is-caught', next);
    };

    sat.el.addEventListener('pointerenter', () => setCaught(true), { signal: this.signal });
    sat.el.addEventListener('pointerleave', () => setCaught(false), { signal: this.signal });
    sat.el.addEventListener('focusin', () => setCaught(true), { signal: this.signal });
    sat.el.addEventListener('focusout', () => setCaught(false), { signal: this.signal });
    sat.el.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') setCaught(true);
      },
      { passive: true, signal: this.signal },
    );
  }

  #onVisibilityChange = () => {
    if (document.hidden) {
      this.#stopOrbitLoop();
    } else if (this.#satellites.length > 0 && this.isConnected) {
      this.#startOrbitLoop();
    }
  };

  #startOrbitLoop() {
    if (this.#rafId || document.hidden || !this.#satellites.length) return;
    this.#lastFrameTs = performance.now();
    this.#rafId = requestAnimationFrame(this.#tickOrbit);
  }

  #stopOrbitLoop() {
    if (!this.#rafId) return;
    cancelAnimationFrame(this.#rafId);
    this.#rafId = 0;
    this.#lastFrameTs = 0;
  }

  #tickOrbit = (now) => {
    if (!this.isConnected || !this.#satellites.length || document.hidden) {
      this.#stopOrbitLoop();
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.#lastFrameTs) / 1000));
    this.#lastFrameTs = now;

    const { cx, cy } = this.#stageBounds;
    const anyCaught = this.#caughtCount > 0;

    for (const sat of this.#satellites) {
      // 真实抽陀螺惯性物理：柔和释放鞭打冲量（单调提速零顿挫），停手后极轻阻尼顺滑滑行回落
      if (sat.caught) {
        sat.whipQueue = 0;
        sat.spin *= Math.exp(-14 * dt);
        if (sat.spin < 0.01) sat.spin = 0;
      } else {
        if (sat.whipQueue > 0) {
          const inject = sat.whipQueue * (1 - Math.exp(-SPIN_INJECT_RATE * dt));
          sat.spin = Math.min(MAX_SPIN, sat.spin + inject);
          sat.whipQueue -= inject;
          if (sat.whipQueue < 0.005) sat.whipQueue = 0;
        }
        if (sat.spin > 0) {
          sat.spin *= Math.exp(-SPIN_DRAG_RATE * dt);
          if (sat.spin < 0.008) sat.spin = 0;
        }
      }

      // 仅在抓星/放星时平滑混合制动系数，正常高速旋转期零额外弹簧滞后
      const targetBlend = sat.caught ? 0 : anyCaught ? 0.28 : 1;
      sat.catchBlend += (targetBlend - sat.catchBlend) * (1 - Math.exp(-(sat.caught ? 16 : 6) * dt));
      if (sat.caught && sat.catchBlend < 0.002) sat.catchBlend = 0;

      // 仅在高速/常态边界翻转一次类，避免逐帧写 DOM
      const nextFast = !sat.caught && sat.spin >= FAST_SPIN_THRESHOLD;
      if (nextFast !== sat.isFast) {
        sat.isFast = nextFast;
        sat.el.classList.toggle('is-boosted', nextFast);
        sat.trackEl?.classList.toggle('is-boosted', nextFast);
      }

      sat.omega = sat.preset.speed * (1 + sat.spin) * sat.catchBlend;
      sat.angle = (sat.angle + sat.omega * dt) % TAU;

      const launchRaw = Math.min(1, (now - sat.launchStartedAt) / LAUNCH_DURATION_MS);
      const launchEase = launchRaw >= 1 ? 1 : easeOutBack(launchRaw);
      const swirl = (1 - Math.min(1, launchRaw)) * 0.9 * Math.sign(sat.preset.speed || 1);
      const theta = sat.angle - swirl;

      // 在该卫星专属的倾斜椭圆平面上计算位置：(lx, ly) 旋转 tiltRad 后叠加中心 (cx, cy)
      const lx = Math.cos(theta) * sat.rx * launchEase;
      const ly = Math.sin(theta) * sat.ry * launchEase;
      const cosT = Math.cos(sat.tiltRad);
      const sinT = Math.sin(sat.tiltRad);
      const x = cx + (lx * cosT - ly * sinT);
      const y = cy + (lx * sinT + ly * cosT);

      // 近地点微大微亮、远地点微远柔和，增强真实 3D 卫星轨道透视感
      const nearFactor = (Math.sin(theta) + 1) * 0.5;
      const depthScale = 0.92 + 0.11 * nearFactor;
      const scale = sat.caught
        ? 1.09
        : launchRaw < 1
          ? 0.36 + (depthScale - 0.36) * Math.min(1, launchEase)
          : depthScale;
      const depthOpacity = sat.caught ? 1 : 0.86 + 0.14 * nearFactor;
      const opacity = launchRaw < 1 ? Math.min(depthOpacity, launchRaw * 2.4) : depthOpacity;

      sat.el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      sat.el.style.opacity = opacity.toFixed(3);
    }

    this.#rafId = requestAnimationFrame(this.#tickOrbit);
  };

  #attachFaviconLoader(pill, favicons) {
    const img = pill.querySelector('.sat-favicon');
    const fallback = pill.querySelector('.sat-fallback-icon');
    if (!img || !Array.isArray(favicons) || !favicons.length) {
      img?.remove();
      return;
    }

    let idx = 0;
    const advance = () => {
      idx += 1;
      if (idx < favicons.length) {
        img.src = favicons[idx];
      } else {
        img.remove();
        fallback?.classList.remove('is-hidden');
      }
    };

    const markLoaded = () => {
      if (!img.naturalWidth) {
        advance();
        return;
      }
      img.classList.add('is-loaded');
      fallback?.classList.add('is-hidden');
    };

    img.addEventListener('load', markLoaded, { signal: this.signal });
    img.addEventListener('error', advance, { signal: this.signal });
    if (img.complete) {
      if (img.naturalWidth > 0) markLoaded();
      else advance();
    }
  }

  #spawnPatParticles() {
    const host = this.$('#pat-particles');
    if (!host) return;
    const room = 24 - host.childElementCount;
    if (room <= 0) return;
    const count = Math.min(room, 3 + Math.floor(Math.random() * 3));
    for (let i = 0; i < count; i += 1) {
      const span = document.createElement('span');
      const tone = PARTICLE_TONES[(this.#patCount + i) % PARTICLE_TONES.length];
      const glyph = PARTICLE_GLYPHS[Math.floor(Math.random() * PARTICLE_GLYPHS.length)];
      const dx = Math.round((Math.random() - 0.5) * 140);
      const dy = Math.round(-52 - Math.random() * 48);
      const rot = Math.round((Math.random() - 0.5) * 52);
      const delay = i * 42;

      span.className = `pat-particle ${tone}`;
      span.textContent = glyph;
      span.style.setProperty('--dx', `${dx}px`);
      span.style.setProperty('--dy', `${dy}px`);
      span.style.setProperty('--rot', `${rot}deg`);
      span.style.setProperty('--delay', `${delay}ms`);
      host.append(span);

      const cleanup = () => {
        span.remove();
        clearTimeout(timer);
        this.#particleTimers.delete(timer);
      };
      const timer = setTimeout(cleanup, 1200 + delay);
      this.#particleTimers.add(timer);
      span.addEventListener('animationend', cleanup, { once: true });
    }
  }

  async #openRandomDestination() {
    if (this.#randomLoading) return;
    this.#randomLoading = true;
    const btn = this.$('#btn-random-jump');
    if (btn) btn.loading = true;
    const c = PUBLIC_COPY.notFound;

    try {
      const [artRes, serRes, dynRes] = await Promise.allSettled([
        publicApi.articles({ sort: 'recent', pageSize: 50 }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 20 }),
      ]);

      const pool = [];
      if (artRes.status === 'fulfilled') {
        for (const item of artRes.value?.items || []) {
          if (!item?.slug) continue;
          pool.push({
            kindLabel: c.randomKindArticle,
            title: item.title || item.slug,
            path: `/articles/${encodeURIComponent(item.slug)}`,
          });
        }
      }
      if (serRes.status === 'fulfilled') {
        for (const item of serRes.value?.items || []) {
          if (!item?.slug) continue;
          pool.push({
            kindLabel: c.randomKindSeries,
            title: item.name || item.title || item.slug,
            path: `/series/${encodeURIComponent(item.slug)}`,
          });
        }
      }
      if (dynRes.status === 'fulfilled') {
        for (const item of dynRes.value?.items || []) {
          const shortId = shortDynamicId(item);
          if (!shortId) continue;
          const preview = truncate(textFromHtml(item.contentHtml || ''), 24);
          pool.push({
            kindLabel: c.randomKindDynamic,
            title: preview || item.mood || c.randomDynamicFallback(shortId),
            path: `/dynamics/${encodeURIComponent(shortId)}`,
          });
        }
      }

      if (!pool.length) {
        const firstRejected = [artRes, serRes, dynRes].find((r) => r.status === 'rejected');
        if (firstRejected) {
          toast.error(firstRejected.reason?.message || COMMON_COPY.status.networkError);
        } else {
          toast.info(c.randomEmpty);
        }
        return;
      }

      const pick = pool[Math.floor(Math.random() * pool.length)];
      toast.info(c.randomToast(pick.kindLabel, pick.title));
      if (pick.path.startsWith('/dynamics/')) {
        await new Promise((resolve) => setTimeout(resolve, 340));
        if (!this.isConnected) return;
      }
      navigatePath(pick.path);
    } finally {
      this.#randomLoading = false;
      if (btn) btn.loading = false;
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.notFound;
    const ownerName = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatarUrl = this.#site?.avatarUrl || '';

    return html`
      <main class="not-found-stage ${this.#revealed ? '' : 'is-staging'}">
        <div class="stage-ambient" aria-hidden="true"></div>

        <svg class="orbit-track-svg" id="orbit-track-svg" aria-hidden="true"></svg>

        <div class="orbit-layer" id="orbit-layer" aria-label="${c.patDropsAria}"></div>

        <div class="stage-center">
          <section class="emblem-404 reveal-block" aria-label="${c.emblemAria}">
            <span class="digit-4 is-left" aria-hidden="true">4</span>

            <div class="pat-orb-wrap">
              <div class="pat-bubble-anchor">
                <div class="pat-bubble" id="pat-bubble" aria-live="polite" hidden>
                  <span class="pat-bubble-text" id="pat-bubble-text">${c.patLines[0]}</span>
                  <yukilog-badge id="pat-count-badge" size="xs" tone="secondary" hidden></yukilog-badge>
                </div>
              </div>

              <button
                type="button"
                class="pat-orb"
                id="pat-trigger"
                data-tip="${c.patTip}"
                aria-label="${c.patAria(ownerName)}"
              >
                <span class="pat-halo-ring" aria-hidden="true"></span>
                <span class="pat-avatar-frame">
                  <yukilog-avatar
                    id="pat-avatar"
                    size="120"
                    name="${ownerName}"
                    src="${avatarUrl}"
                    alt="${ownerName}"
                  ></yukilog-avatar>
                </span>
                <span class="pat-blush" aria-hidden="true"></span>
                <span class="pat-heart-pill" aria-hidden="true">
                  <yukilog-icon name="heart" size="13"></yukilog-icon>
                </span>
              </button>
              <div class="pat-particles" id="pat-particles" aria-hidden="true"></div>
            </div>

            <span class="digit-4 is-right" aria-hidden="true">4</span>
          </section>

          <nav class="action-row reveal-block" aria-label="${c.emblemAria}">
            <yukilog-button tone="ink" size="lg" pill href="/" data-spa>
              <yukilog-icon name="home" size="16"></yukilog-icon>
              <span>${c.actionHome}</span>
            </yukilog-button>
            <yukilog-button id="btn-random-jump" tone="primary" size="lg" pill>
              <yukilog-icon name="shuffle" size="16"></yukilog-icon>
              <span>${c.actionRandom}</span>
            </yukilog-button>
            <yukilog-button tone="secondary" size="lg" pill href="/arcade" data-spa>
              <yukilog-icon name="gamepad" size="16"></yukilog-icon>
              <span>${c.actionArcade}</span>
            </yukilog-button>
          </nav>

          <div class="missing-path-host" id="missing-path-host"></div>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.#syncSite();
    this.#syncMissingPath();
    this.#measureStage();

    const stage = this.$('.not-found-stage');
    if (stage && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#measureStage());
      this.#resizeObserver.observe(stage);
    }

    if (this.#revealed) {
      this.#popBubble(PUBLIC_COPY.notFound.patLines[0]);
    }

    this.$('#pat-trigger')?.addEventListener('click', () => this.#handlePat(), { signal: this.signal });
    this.$('#btn-random-jump')?.addEventListener('click', () => void this.#openRandomDestination(), {
      signal: this.signal,
    });
  }
}

defineElement('yukilog-page-not-found', YukilogPageNotFound);
