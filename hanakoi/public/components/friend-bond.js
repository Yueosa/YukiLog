/**
 * <yukilog-friend-bond>：友链页 2×2 专属双卡联动展台。
 * - 左卡为站长本站名片，右卡为指定特别友链卡片，各自带错相轻柔飘动；
 * - 中央由真实 P-QRS-T 心电图流光波形连接两卡，流光抵达中点时触发爱心以 hero-title 悬停同款 460ms 脆弹节奏跳动；
 * - 从两张卡片与中央爱心周围缓缓飘出 ♡ ☆ ♥︎ ★ ✦ ✧ ♪ 字符并渐隐消散，切后台或滚出视口自动暂停零功耗。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { isReducedMotion } from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./friend-bond.css', import.meta.url));

// 字符集中 ♥︎ 显式附带 U+FE0E 文本变体选择符，确保统一消费冰蓝/樱粉色板而非系统红 Emoji
const FLOAT_GLYPHS = Object.freeze(['♡', '☆', '♥\uFE0E', '★', '✦', '✧', '♪']);
const MAX_LIVE_GLYPHS = 16;

// 与 hero-title 悬停跳波同源参数（hero.js: TITLE_HOP_MS=460, TITLE_WAVE_STEP_MS=120, TITLE_TURN_PAUSE_MS=520）
const HERO_HOP_MS = 460;
const ECG_CYCLE_MS = 2100;
const ECG_CENTER_OFFSET_MS = 820;
const HOVER_DOUBLE_STEP_MS = 220;

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export class YukilogFriendBond extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #friend = null;
  #mounted = false;
  #visible = true;
  #io = null;
  #glyphTimer = 0;
  #beatStartTimer = 0;
  #beatInterval = 0;
  #hopClearTimer = 0;
  #doubleHopTimer = 0;
  #lastSide = 0;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    if (this.#mounted) this.#renderCards();
  }

  set friend(val) {
    if (val === this.#friend) return;
    this.#friend = val;
    if (this.#mounted) this.#renderCards();
  }

  onConnect() {
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.#pauseLoops();
        else if (this.#visible) this.#startLoops();
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#pauseLoops();
    this.#io?.disconnect();
    this.#io = null;
  }

  #pauseLoops() {
    clearTimeout(this.#glyphTimer);
    clearTimeout(this.#beatStartTimer);
    clearInterval(this.#beatInterval);
    clearTimeout(this.#hopClearTimer);
    clearTimeout(this.#doubleHopTimer);
    this.#glyphTimer = 0;
    this.#beatStartTimer = 0;
    this.#beatInterval = 0;
    this.#hopClearTimer = 0;
    this.#doubleHopTimer = 0;
  }

  #startLoops() {
    if (!this.isConnected || document.hidden || !this.#visible || isReducedMotion()) return;
    if (!this.#beatStartTimer && !this.#beatInterval) {
      // 同步心电图流光抵达中央的时刻，每周期精准触发一次 hero-title 脆弹跳动
      this.#beatStartTimer = setTimeout(() => {
        this.#beatStartTimer = 0;
        this.#triggerHeartHop();
        this.#beatInterval = setInterval(() => this.#triggerHeartHop(), ECG_CYCLE_MS);
      }, ECG_CENTER_OFFSET_MS);
    }
    if (!this.#glyphTimer) {
      this.#scheduleNextGlyph(280);
    }
  }

  #triggerHeartHop(withDouble = false) {
    const btn = this.$('#bond-heart-btn');
    if (!btn || isReducedMotion()) return;
    clearTimeout(this.#hopClearTimer);
    btn.classList.remove('is-hopping');
    void btn.offsetWidth;
    btn.classList.add('is-hopping');
    this.#hopClearTimer = setTimeout(() => {
      btn.classList.remove('is-hopping');
      this.#hopClearTimer = 0;
    }, HERO_HOP_MS + 90);

    if (withDouble) {
      clearTimeout(this.#doubleHopTimer);
      this.#doubleHopTimer = setTimeout(() => {
        this.#doubleHopTimer = 0;
        this.#triggerHeartHop(false);
      }, HERO_HOP_MS + HOVER_DOUBLE_STEP_MS);
    }
  }

  #scheduleNextGlyph(delay = rand(380, 680)) {
    clearTimeout(this.#glyphTimer);
    this.#glyphTimer = setTimeout(() => {
      this.#glyphTimer = 0;
      if (!this.isConnected || document.hidden || !this.#visible || isReducedMotion()) return;
      this.#spawnGlyph();
      this.#scheduleNextGlyph();
    }, delay);
  }

  #spawnGlyph(forcedZone = null) {
    const layer = this.$('#bond-glyph-layer');
    if (!layer) return;
    if (layer.childElementCount >= MAX_LIVE_GLYPHS) {
      layer.firstElementChild?.remove();
    }

    // 轮流从左卡、右卡边缘飘出（偶发从中央爱心飘出），视觉均衡不扎堆
    let zone = forcedZone;
    if (!zone) {
      const roll = Math.random();
      if (roll < 0.16) {
        zone = 'center';
      } else {
        this.#lastSide = this.#lastSide === 0 ? 1 : 0;
        zone = this.#lastSide === 0 ? 'left' : 'right';
      }
    }

    let gx;
    let gy;
    let gdy;
    let tone;
    if (zone === 'left') {
      gx = rand(7, 38);
      const fromTop = Math.random() < 0.78;
      gy = fromTop ? rand(24, 34) : rand(68, 76);
      gdy = fromTop ? rand(-72, -44) : rand(28, 52);
      tone = Math.random() < 0.72 ? 'tone-blue' : 'tone-blend';
    } else if (zone === 'right') {
      gx = rand(62, 93);
      const fromTop = Math.random() < 0.78;
      gy = fromTop ? rand(24, 34) : rand(68, 76);
      gdy = fromTop ? rand(-72, -44) : rand(28, 52);
      tone = Math.random() < 0.72 ? 'tone-pink' : 'tone-blend';
    } else {
      gx = rand(44, 56);
      gy = rand(36, 52);
      gdy = rand(-74, -46);
      tone = Math.random() < 0.65 ? 'tone-pink' : 'tone-blend';
    }

    const span = document.createElement('span');
    span.className = `bond-glyph ${tone}`;
    span.setAttribute('aria-hidden', 'true');
    span.textContent = pickRandom(FLOAT_GLYPHS);

    const dur = Math.round(rand(3100, 4600));
    span.style.setProperty('--gx', `${gx.toFixed(1)}%`);
    span.style.setProperty('--gy', `${gy.toFixed(1)}%`);
    span.style.setProperty('--gdx', `${rand(-24, 24).toFixed(1)}px`);
    span.style.setProperty('--gdy', `${gdy.toFixed(1)}px`);
    span.style.setProperty('--grot', `${rand(-20, 20).toFixed(1)}deg`);
    span.style.setProperty('--gsize', `${rand(12, 19).toFixed(1)}px`);
    span.style.setProperty('--galpha', rand(0.68, 0.95).toFixed(2));
    span.style.setProperty('--gdur', `${dur}ms`);

    const removeSelf = () => span.remove();
    span.addEventListener('animationend', removeSelf, { once: true });
    setTimeout(removeSelf, dur + 200);
    layer.append(span);
  }

  #burstCenterGlyphs() {
    if (isReducedMotion()) return;
    const zones = ['center', 'left', 'right', 'center', 'center'];
    zones.forEach((zone, idx) => {
      setTimeout(() => {
        if (this.isConnected) this.#spawnGlyph(zone);
      }, idx * 75);
    });
  }

  #renderCards() {
    const leftHost = this.$('#bond-left-slot');
    const rightHost = this.$('#bond-right-slot');
    if (!leftHost || !rightHost) return;

    const myTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const myHost = window.location.host;
    const myAvatar = this.#site?.avatarUrl || '';
    const myDesc = this.#site?.heroQuote || this.#site?.siteDescription || PUBLIC_COPY.hero.defaultQuote;

    renderInto(
      leftHost,
      html`
        <a class="bond-card is-mine" href="/" data-mine-home>
          <span class="bond-avatar" style="background:${paletteFor(myTitle)}">
            ${myTitle.slice(0, 1)}
            ${myAvatar ? html`<img src="${myAvatar}" alt="${myTitle}" data-fallback-img>` : ''}
          </span>
          <div class="bond-copy">
            <div class="bond-head">
              <h3 class="bond-name"><span>${myTitle}</span></h3>
              <span class="bond-arrow" aria-hidden="true">↗</span>
            </div>
            <span class="bond-url">${myHost}</span>
            <p class="bond-desc">${myDesc}</p>
          </div>
        </a>
      `,
    );

    const mineLink = leftHost.querySelector('[data-mine-home]');
    mineLink?.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      navigatePath('/');
    });

    const f = this.#friend;
    if (f) {
      renderInto(
        rightHost,
        html`
          <a class="bond-card is-partner" href="${f.url}" target="_blank" rel="noopener noreferrer">
            <span class="bond-avatar" style="background:${paletteFor(f.name)}">
              ${f.name.slice(0, 1)}
              ${f.avatarUrl ? html`<img src="${f.avatarUrl}" alt="${f.name}" loading="lazy" data-fallback-img>` : ''}
            </span>
            <div class="bond-copy">
              <div class="bond-head">
                <h3 class="bond-name"><span>${f.name}</span></h3>
                <span class="bond-arrow" aria-hidden="true">↗</span>
              </div>
              <span class="bond-url">${f.host}</span>
              ${f.description ? html`<p class="bond-desc">${f.description}</p>` : ''}
            </div>
          </a>
        `,
      );
    }

    for (const img of this.$$('img[data-fallback-img]')) {
      img.addEventListener('error', () => img.remove(), { once: true });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = PUBLIC_COPY.friends;

    // 真实 P-QRS-T 心电图路径（左右双峰穿过中央爱心，两端平滑接入两张卡片边缘）
    const ecgPath =
      'M 2 62 L 26 62 C 30 62 32 56 36 56 C 40 56 42 62 46 62 L 54 62 L 60 72 L 68 20 L 76 86 L 83 54 L 89 62 C 94 62 96 54 102 54 C 108 54 111 62 118 62 L 144 62 L 150 70 L 158 26 L 165 82 L 172 56 L 178 62 C 184 62 186 55 192 55 C 198 55 201 62 208 62 L 238 62';

    return html`
      <section class="bond-stage" aria-label="${c.bondAria}">
        <div class="bond-aura" aria-hidden="true"></div>
        <div class="bond-glyph-layer" id="bond-glyph-layer" aria-hidden="true"></div>

        <div class="bond-slot is-left" id="bond-left-slot"></div>

        <div class="bond-bridge">
          <svg class="bond-ecg-svg" viewBox="0 0 240 124" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="bond-ecg-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="var(--yk-color-primary-strong)" />
                <stop offset="50%" stop-color="var(--yk-color-secondary-strong)" />
                <stop offset="100%" stop-color="var(--yk-color-secondary)" />
              </linearGradient>
            </defs>
            <path class="ecg-base" pathLength="100" d="${ecgPath}" />
            <path class="ecg-glow" pathLength="100" d="${ecgPath}" />
            <path class="ecg-pulse" pathLength="100" d="${ecgPath}" />
            <circle class="ecg-anchor" cx="3" cy="62" r="3" fill="var(--yk-color-primary-strong)" />
            <circle class="ecg-anchor" cx="237" cy="62" r="3" fill="var(--yk-color-secondary-strong)" />
          </svg>

          <button
            type="button"
            class="bond-heart-btn"
            id="bond-heart-btn"
            data-tip="${c.bondHeartTip}"
            aria-label="${c.bondHeartTip}"
          >
            <span class="bond-heart-ripple" aria-hidden="true"></span>
            <svg class="bond-heart-svg" viewBox="0 0 24 24" aria-hidden="true">
              <defs>
                <linearGradient id="bond-heart-fill" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="var(--yk-color-secondary)" />
                  <stop offset="100%" stop-color="var(--yk-color-secondary-strong)" />
                </linearGradient>
              </defs>
              <path
                fill="url(#bond-heart-fill)"
                d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
              />
            </svg>
          </button>
        </div>

        <div class="bond-slot is-right" id="bond-right-slot"></div>
      </section>
    `;
  }

  onRendered() {
    this.#renderCards();

    const heartBtn = this.$('#bond-heart-btn');
    heartBtn?.addEventListener(
      'pointerenter',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        this.#triggerHeartHop(true);
        this.#burstCenterGlyphs();
      },
      { signal: this.signal },
    );
    heartBtn?.addEventListener(
      'click',
      () => {
        this.#triggerHeartHop(true);
        this.#burstCenterGlyphs();
      },
      { signal: this.signal },
    );

    if (typeof IntersectionObserver === 'function') {
      this.#io = new IntersectionObserver(
        (entries) => {
          this.#visible = Boolean(entries[0]?.isIntersecting);
          if (this.#visible) this.#startLoops();
          else this.#pauseLoops();
        },
        { threshold: 0.08 },
      );
      this.#io.observe(this);
    }
    this.#startLoops();
  }
}

defineElement('yukilog-friend-bond', YukilogFriendBond);
