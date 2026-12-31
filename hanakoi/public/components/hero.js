/**
 * <yukilog-hero>：公开站沉浸式全屏首屏独立组件。
 * - 背景层：后台零闪烁预载解码、8s 交叉淡入淡出轮播、电影级慢呼吸（Ken Burns）与纵向滚动视差；
 * - 氛围层：电影暗角柔光遮罩 + 独立 Token 驱动组件 <yukilog-atmosphere>（樱雪流萤粒子与光标微风）；
 * - 景深层：背景、主标题、语录玻璃卡三层独立惯性光标 3D 视差；点击空白壁纸平滑收起/恢复整套首屏 UI；
 * - 交互层：悬停标题字间距对称舒展 + 左右往返脆弹跳波（全 CSS 关键帧）、光标追光玻璃边框、8s 循环回删重打语录与磁吸社交图标；
 * - 严格遵守零内联 CSS/HTML 规范：JS 仅负责纯数值 CSS 变量绑定与类名状态切换。
 */

import './atmosphere.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import {
  isSceneTransitionActive,
  registerHeroBackdropProvider,
  setHeroBackdrop,
} from '../../shared/core/motion.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';
import { cssUrl } from '../../shared/core/format.js';

const HERO_ACCENT_VARS = Object.freeze([
  '--yk-hero-accent-1',
  '--yk-hero-accent-2',
  '--yk-hero-accent-3',
  '--yk-hero-accent-4',
  '--yk-hero-accent-5',
  '--yk-hero-accent-6',
]);

let resolvedHeroAccents = null;

function readHeroAccents() {
  if (resolvedHeroAccents) return resolvedHeroAccents;
  const fallback = HERO_ACCENT_VARS.map((name) => `var(${name})`);
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return fallback;
  }
  const cs = getComputedStyle(document.documentElement);
  const first = cs.getPropertyValue(HERO_ACCENT_VARS[0]).trim();
  if (!first) return fallback;
  resolvedHeroAccents = Object.freeze(
    HERO_ACCENT_VARS.map((name) => cs.getPropertyValue(name).trim() || `var(${name})`),
  );
  return resolvedHeroAccents;
}

const SLIDE_INTERVAL_MS = 8000;
const QUOTE_HOLD_MS = 8000;
const QUOTE_EMPTY_PAUSE_MS = 440;
const TITLE_WAVE_STEP_MS = 120;
const TITLE_HOP_MS = 460;
const TITLE_TURN_PAUSE_MS = 520;

/* 跨路由常驻内存的壁纸 GPU 解码缓存与活跃索引：切页返回首页零随机跳图、零重新解码 */
let persistedBgIndex = -1;
const decodedUrlCache = new Set();
const retainedImageCache = new Map();

const sheet = await loadStyleSheet(new URL('./hero.css', import.meta.url));

export class YukilogHero extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #bgIndex = 0;
  #bgTimer = 0;
  #seeded = false;
  #kenCleanupTimers = new Map();

  #cleanMode = false;
  #heroVisible = true;
  #choreoTimer = 0;
  #intersectionObserver = null;

  /* 三层独立惯性光标视差状态（远景背景 / 中景主标题 / 近景语录卡） */
  #parallaxRaf = 0;
  #pxTarget = 0;
  #pyTarget = 0;
  #pxBg = 0;
  #pyBg = 0;
  #pxTitle = 0;
  #pyTitle = 0;
  #pxCard = 0;
  #pyCard = 0;

  /* 标题悬停左右往返跳波状态 */
  #waveTimer = 0;
  #waveRunId = 0;
  #titleHovered = false;

  /* 8 秒循环打字机状态（打出 → 停留 8s → 逐字回删 → 重打） */
  #typeTimer = 0;
  #typeRunId = 0;
  #typeIndex = 0;
  #typeStarted = false;

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    if (!this.#seeded && value) {
      const bgs = value.heroBackgrounds || [];
      if (bgs.length) {
        if (persistedBgIndex < 0 || persistedBgIndex >= bgs.length) {
          persistedBgIndex = Math.floor(Math.random() * bgs.length);
        }
        this.#bgIndex = persistedBgIndex;
      } else {
        this.#bgIndex = 0;
      }
    }
    this.#typeStarted = false;
    this.#typeIndex = 0;
    this.requestRender();
    if (value && !this.#seeded) {
      this.#seedBackgrounds(value.heroBackgrounds || []);
    }
  }

  onConnect() {
    registerHeroBackdropProvider(() => this.#captureLiveBackdrop());
    window.addEventListener(
      'yukilog:prelude-done',
      () => {
        // 如果首屏入场特效被关闭，保底在开屏退场后解除等待态并启动语录打字机
        if (this.$('.hero')?.classList.contains('is-waiting')) {
          setTimeout(() => {
            if (this.$('.hero')?.classList.contains('is-waiting')) {
              this.#playChoreo();
            }
          }, 380);
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:hero-stage',
      (e) => {
        const hero = this.$('.hero');
        if (!hero) return;
        if (e.detail?.staging) {
          clearTimeout(this.#choreoTimer);
          this.#resetParallaxToRest(hero);
          hero.classList.remove('is-choreo');
          hero.classList.add('is-waiting');
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:hero-reveal',
      () => {
        this.#playChoreo();
      },
      { signal: this.signal },
    );
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#cleanMode) {
          this.#setCleanMode(false);
        }
      },
      { signal: this.signal },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden && this.#heroVisible) {
          this.#resumeQuoteLoopIfNeeded();
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    registerHeroBackdropProvider(null);
    this.#teardownRuntime();
    clearTimeout(this.#bgTimer);
    for (const timer of this.#kenCleanupTimers.values()) clearTimeout(timer);
    this.#kenCleanupTimers.clear();
    if (this.#cleanMode) {
      this.#cleanMode = false;
      window.dispatchEvent(new CustomEvent('yukilog:hero-clean', { detail: { clean: false } }));
    }
  }

  #teardownRuntime() {
    if (this.#parallaxRaf) {
      cancelAnimationFrame(this.#parallaxRaf);
      this.#parallaxRaf = 0;
    }
    this.#stopTitleWave();
    this.#stopQuoteLoop();
    clearTimeout(this.#choreoTimer);
    this.#intersectionObserver?.disconnect();
    this.#intersectionObserver = null;
  }

  #reducedMotion() {
    return false;
  }

  #resetParallaxToRest(hero) {
    if (this.#parallaxRaf) {
      cancelAnimationFrame(this.#parallaxRaf);
      this.#parallaxRaf = 0;
    }
    this.#pxTarget = 0;
    this.#pyTarget = 0;
    this.#pxBg = 0;
    this.#pyBg = 0;
    this.#pxTitle = 0;
    this.#pyTitle = 0;
    this.#pxCard = 0;
    this.#pyCard = 0;
    hero.style.setProperty('--scroll-y', '0px');
    hero.style.setProperty('--hero-exit', '0');
    hero.style.setProperty('--px-bg', '0');
    hero.style.setProperty('--py-bg', '0');
    hero.style.setProperty('--px-title', '0');
    hero.style.setProperty('--py-title', '0');
    hero.style.setProperty('--px-card', '0');
    hero.style.setProperty('--py-card', '0');
  }

  #captureLiveBackdrop() {
    const list = this.#site?.heroBackgrounds || [];
    const active = list[this.#bgIndex];
    if (!active?.url) return null;
    const parallaxEl = this.$('.hero-bg-parallax');
    const activeLayer = this.$('.hero-slide.active .hero-layer:not(.is-blur)');
    const onHeroViewport = window.scrollY < 40;
    return {
      url: active.url,
      position: active.position || '',
      size: active.size || 'cover',
      parallaxTransform: onHeroViewport && parallaxEl ? getComputedStyle(parallaxEl).transform : 'scale(1.048)',
      layerTransform: onHeroViewport && activeLayer ? getComputedStyle(activeLayer).transform : 'none',
    };
  }

  #playChoreo() {
    const hero = this.$('.hero');
    if (!hero) return;
    clearTimeout(this.#choreoTimer);
    hero.classList.remove('is-waiting', 'is-choreo');
    if (this.#reducedMotion()) {
      this.#startQuoteLoop('type', false);
      return;
    }
    // 强制在揭示完成的静止帧从 scale(1) 丝滑重新启动慢呼吸，零跳帧
    const activeSlide = this.$('.hero-slide.active');
    if (activeSlide) {
      activeSlide.classList.remove('is-ken');
      void activeSlide.offsetWidth;
      activeSlide.classList.add('is-ken');
    }
    void hero.offsetWidth;
    hero.classList.add('is-choreo');
    this.#startQuoteLoop('type', true);
    this.#scheduleNextSlide();
    this.#choreoTimer = setTimeout(() => {
      hero.classList.remove('is-choreo');
    }, 1160);
  }

  #publishActiveBackdrop() {
    const list = this.#site?.heroBackgrounds || [];
    const active = list[this.#bgIndex];
    if (active?.url) {
      setHeroBackdrop({
        url: active.url,
        position: active.position || '',
        size: active.size || 'cover',
      });
    }
  }

  #onScroll = () => {
    const hero = this.$('.hero');
    if (!hero || this.#reducedMotion()) return;
    const h = hero.offsetHeight || window.innerHeight || 1;
    const y = window.scrollY;
    if (y > h * 1.2) {
      hero.style.setProperty('--hero-exit', '1');
      return;
    }
    const exit = Math.max(0, Math.min(1, y / (h * 0.85)));
    hero.style.setProperty('--scroll-y', `${Math.round(y * 0.22)}px`);
    hero.style.setProperty('--hero-exit', exit.toFixed(4));
  };

  #applyImageToSlide(idx, url) {
    const slide = this.$(`.hero-slide[data-bg-index="${idx}"]`);
    if (!slide) return;
    const bgImage = cssUrl(url);
    if (!bgImage) return;
    for (const layer of slide.querySelectorAll('.hero-layer')) {
      if (!layer.style.backgroundImage) {
        layer.dataset.bgSrc = url;
        layer.style.backgroundImage = bgImage;
      }
    }
  }

  #preloadAndDecode(url, idx) {
    if (decodedUrlCache.has(url)) {
      if (idx != null) this.#applyImageToSlide(idx, url);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const img = retainedImageCache.get(url) || new Image();
      retainedImageCache.set(url, img);
      const done = (ok) => {
        if (ok) {
          decodedUrlCache.add(url);
          if (idx != null) this.#applyImageToSlide(idx, url);
        }
        resolve(ok);
      };
      if (img.complete && img.naturalWidth > 0) {
        done(true);
        return;
      }
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => done(true), () => done(true));
        } else {
          done(true);
        }
      };
      img.onerror = () => done(false);
      if (!img.src) img.src = url;
    });
  }

  #seedBackgrounds(bgs) {
    this.#seeded = true;
    clearTimeout(this.#bgTimer);

    if (!bgs.length) {
      window.__yukilogHeroReady = true;
      window.dispatchEvent(new CustomEvent('yukilog:hero-ready'));
      return;
    }

    const active = bgs[this.#bgIndex];
    this.#publishActiveBackdrop();
    void this.#preloadAndDecode(active.url, this.#bgIndex).then(() => {
      this.#applyImageToSlide(this.#bgIndex, active.url);
      window.__yukilogHeroReady = true;
      window.dispatchEvent(new CustomEvent('yukilog:hero-ready'));
      this.#scheduleNextSlide();

      // 首图就绪后延后至空闲期串行低优先级预载其余壁纸，绝不并发抢占首屏 API 与文章封面带宽
      const rest = [];
      bgs.forEach((item, idx) => {
        if (idx !== this.#bgIndex) rest.push({ url: item.url, idx });
      });
      if (this.#site?.mastheadUrl) rest.push({ url: this.#site.mastheadUrl, idx: null });
      if (rest.length) {
        const startQueue = () => {
          void (async () => {
            for (const entry of rest) {
              if (!this.isConnected) return;
              await this.#preloadAndDecode(entry.url, entry.idx);
              await new Promise((r) => setTimeout(r, 320));
            }
          })();
        };
        setTimeout(() => {
          if (!this.isConnected) return;
          if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(startQueue, { timeout: 2500 });
          } else {
            startQueue();
          }
        }, 1800);
      }
    });
  }

  #scheduleNextSlide() {
    clearTimeout(this.#bgTimer);
    const list = this.#site?.heroBackgrounds || [];
    if (list.length <= 1 || this.#reducedMotion()) return;
    this.#bgTimer = setTimeout(() => {
      // 转场进行中、首屏不在视口内或标签页切后台时绝不偷偷换壁纸
      if (isSceneTransitionActive() || !this.#heroVisible || document.hidden) {
        this.#scheduleNextSlide();
        return;
      }
      for (let step = 1; step <= list.length; step += 1) {
        const candidateIdx = (this.#bgIndex + step) % list.length;
        if (decodedUrlCache.has(list[candidateIdx].url)) {
          this.#switchToSlide(candidateIdx);
          return;
        }
      }
      this.#scheduleNextSlide();
    }, SLIDE_INTERVAL_MS);
  }

  #switchToSlide(targetIdx) {
    const list = this.#site?.heroBackgrounds || [];
    if (targetIdx < 0 || targetIdx >= list.length || targetIdx === this.#bgIndex) {
      this.#scheduleNextSlide();
      return;
    }
    const prevIdx = this.#bgIndex;
    this.#applyImageToSlide(targetIdx, list[targetIdx].url);
    this.#bgIndex = targetIdx;
    persistedBgIndex = targetIdx;
    this.#publishActiveBackdrop();

    for (const slide of this.$$('.hero-slide[data-bg-index]')) {
      const idx = Number(slide.dataset.bgIndex);
      if (idx === targetIdx) {
        const pending = this.#kenCleanupTimers.get(idx);
        if (pending) {
          clearTimeout(pending);
          this.#kenCleanupTimers.delete(idx);
        }
        slide.classList.remove('is-ken');
        void slide.offsetWidth;
        slide.classList.add('active', 'is-ken');
      } else if (idx === prevIdx) {
        slide.classList.remove('active');
        // 等 1400ms 交叉淡出彻底完成后再撤销慢推拉，防止淡出中途画面跳回
        const timer = setTimeout(() => {
          slide.classList.remove('is-ken');
          this.#kenCleanupTimers.delete(idx);
        }, 1460);
        this.#kenCleanupTimers.set(idx, timer);
      } else {
        slide.classList.remove('active', 'is-ken');
      }
    }

    this.#scheduleNextSlide();
  }

  #setCleanMode(clean) {
    this.#cleanMode = clean;
    this.$('.hero')?.classList.toggle('is-clean', clean);
    window.dispatchEvent(new CustomEvent('yukilog:hero-clean', { detail: { clean } }));
  }

  /* ==================== 标题灵动往返跳波（纯 CSS 关键帧驱动，零 JS 内联动画值） ==================== */
  #stopTitleWave() {
    this.#waveRunId += 1;
    clearTimeout(this.#waveTimer);
    this.#waveTimer = 0;
  }

  #triggerCharHop(ch) {
    if (!ch) return;
    ch.classList.remove('is-hopping');
    void ch.offsetWidth;
    ch.classList.add('is-hopping');
    const clear = () => ch.classList.remove('is-hopping');
    ch.addEventListener('animationend', clear, { once: true, signal: this.signal });
    setTimeout(clear, TITLE_HOP_MS + 80);
  }

  #startTitleWave() {
    if (this.#reducedMotion() || this.#waveTimer) return;
    const chars = this.$$('.hero-char');
    if (!chars.length) return;

    this.#waveRunId += 1;
    const runId = this.#waveRunId;
    let idx = 0;
    let dir = 1; // 1: 左 → 右；-1: 右 → 左

    const hopNext = () => {
      this.#waveTimer = 0;
      if (runId !== this.#waveRunId || !this.#titleHovered || !this.isConnected) return;

      this.#triggerCharHop(chars[idx]);

      const next = idx + dir;
      if (next >= chars.length || next < 0) {
        dir = -dir;
        // 到端头从容呼吸后再往回逐字轻跳（避免端头字连续连跳两次）
        idx = chars.length > 1 ? idx + dir : 0;
        this.#waveTimer = setTimeout(hopNext, TITLE_HOP_MS * 0.6 + TITLE_TURN_PAUSE_MS);
      } else {
        idx = next;
        this.#waveTimer = setTimeout(hopNext, TITLE_WAVE_STEP_MS);
      }
    };

    // 悬停后先让字间距舒展开 130ms，再轻快启动首轮逐字弹跳
    this.#waveTimer = setTimeout(hopNext, 130);
  }

  /* ==================== 三层独立惯性光标 3D 视差 ==================== */
  #scheduleParallaxFrame() {
    if (this.#parallaxRaf) return;
    this.#parallaxRaf = requestAnimationFrame(this.#stepParallax);
  }

  #stepParallax = () => {
    this.#parallaxRaf = 0;
    const hero = this.$('.hero');
    if (!hero || document.hidden || !this.#heroVisible || this.#reducedMotion()) return;

    // 远景背景最沉稳、中景标题居中、近景语录卡最灵动跟手，形成鲜明空间纵深错动
    this.#pxBg += (this.#pxTarget - this.#pxBg) * 0.055;
    this.#pyBg += (this.#pyTarget - this.#pyBg) * 0.055;
    this.#pxTitle += (this.#pxTarget - this.#pxTitle) * 0.078;
    this.#pyTitle += (this.#pyTarget - this.#pyTitle) * 0.078;
    this.#pxCard += (this.#pxTarget - this.#pxCard) * 0.12;
    this.#pyCard += (this.#pyTarget - this.#pyCard) * 0.12;

    hero.style.setProperty('--px-bg', this.#pxBg.toFixed(4));
    hero.style.setProperty('--py-bg', this.#pyBg.toFixed(4));
    hero.style.setProperty('--px-title', this.#pxTitle.toFixed(4));
    hero.style.setProperty('--py-title', this.#pyTitle.toFixed(4));
    hero.style.setProperty('--px-card', this.#pxCard.toFixed(4));
    hero.style.setProperty('--py-card', this.#pyCard.toFixed(4));

    const settled =
      Math.abs(this.#pxTarget - this.#pxBg) <= 0.001 &&
      Math.abs(this.#pyTarget - this.#pyBg) <= 0.001 &&
      Math.abs(this.#pxTarget - this.#pxTitle) <= 0.001 &&
      Math.abs(this.#pyTarget - this.#pyTitle) <= 0.001 &&
      Math.abs(this.#pxTarget - this.#pxCard) <= 0.001 &&
      Math.abs(this.#pyTarget - this.#pyCard) <= 0.001;

    if (!settled) {
      this.#parallaxRaf = requestAnimationFrame(this.#stepParallax);
    }
  };

  /* ==================== 8 秒自动循环打字机（打出 → 停留 8s → 逐字删掉 → 重打） ==================== */
  #currentQuote() {
    const s = this.#site;
    return s?.heroQuote || s?.siteDescription || PUBLIC_COPY.hero.defaultQuote;
  }

  #stopQuoteLoop() {
    this.#typeRunId += 1;
    clearTimeout(this.#typeTimer);
    this.#typeTimer = 0;
  }

  #resumeQuoteLoopIfNeeded() {
    if (this.#reducedMotion() || !this.isConnected || this.#typeTimer) return;
    if (window.__yukilogPreludeState === 'playing') return;
    const chars = [...this.#currentQuote()];
    if (!chars.length) return;
    this.#startQuoteLoop(this.#typeIndex >= chars.length ? 'hold' : 'type', true);
  }

  #startQuoteLoop(phase = 'type', force = false) {
    const typed = this.$('.quote-typed');
    const caret = this.$('.quote-caret');
    if (!typed || !caret) return;

    const fullText = this.#currentQuote();
    const chars = [...fullText];

    if (this.#reducedMotion() || !chars.length) {
      this.#stopQuoteLoop();
      typed.textContent = fullText;
      this.#typeIndex = chars.length;
      caret.classList.add('is-hidden');
      return;
    }

    if (this.#typeStarted && !force) return;

    this.#stopQuoteLoop();
    const runId = this.#typeRunId;
    this.#typeStarted = true;
    caret.classList.remove('is-hidden');

    const schedule = (fn, ms) => {
      this.#typeTimer = setTimeout(() => {
        this.#typeTimer = 0;
        if (runId !== this.#typeRunId || !this.isConnected || this.#reducedMotion()) return;
        if (!this.#heroVisible || document.hidden) return;
        fn();
      }, ms);
    };

    const stepDelete = () => {
      if (this.#typeIndex > 0) {
        this.#typeIndex -= 1;
        typed.textContent = chars.slice(0, this.#typeIndex).join('');
        schedule(stepDelete, 28);
      } else {
        schedule(stepType, QUOTE_EMPTY_PAUSE_MS);
      }
    };

    const stepType = () => {
      if (this.#typeIndex < chars.length) {
        this.#typeIndex += 1;
        typed.textContent = chars.slice(0, this.#typeIndex).join('');
        const lastCh = chars[this.#typeIndex - 1];
        const delay = /[，、。；！？,.!?]/.test(lastCh) ? 140 : 50;
        schedule(stepType, delay);
      } else {
        schedule(stepDelete, QUOTE_HOLD_MS);
      }
    };

    if (phase === 'delete') {
      this.#typeIndex = Math.min(this.#typeIndex, chars.length);
      schedule(this.#typeIndex === 0 ? stepType : stepDelete, 50);
    } else if (phase === 'hold') {
      this.#typeIndex = chars.length;
      typed.textContent = fullText;
      schedule(stepDelete, QUOTE_HOLD_MS);
    } else {
      this.#typeIndex = 0;
      typed.textContent = '';
      schedule(stepType, force ? 80 : 240);
    }
  }

  template() {
    const s = this.#site;
    const h = PUBLIC_COPY.hero;
    const title = s?.heroTitle || h.defaultTitle;
    const accentSet = new Set([...(s?.heroTitleAccent ?? h.defaultAccent)]);
    const quote = this.#currentQuote();
    const bgs = s?.heroBackgrounds || [];
    const socialLinks = [...(s?.socialLinks || []), { label: 'RSS', url: '/feed.xml' }];
    const waiting =
      window.__yukilogPreludeState === 'playing' || Boolean(window.__yukilogHeroStaging);
    const wantsType = !this.#reducedMotion();

    return html`
      <section class="hero ${waiting ? 'is-waiting' : ''} ${this.#cleanMode ? 'is-clean' : ''}">
        ${bgs.length
          ? html`
              <div class="hero-bg-stage" role="img" aria-label="${h.bgAria}">
                <div class="hero-bg-parallax">
                  ${bgs.map((item, idx) => {
                    const isActive = idx === this.#bgIndex;
                    const activeCls = isActive ? ' active is-ken' : '';
                    const bgSrc = decodedUrlCache.has(item.url) ? item.url : '';
                    if (item.position) {
                      const style = `--bg-pos:${item.position};--bg-size:${item.size || 'cover'};`;
                      return html`
                        <div class="hero-slide${activeCls}" data-bg-index="${idx}">
                          <div class="hero-layer" data-bg-src="${bgSrc}" style="${style}"></div>
                        </div>
                      `;
                    }
                    return html`
                      <div class="hero-slide${activeCls}" data-bg-index="${idx}">
                        <div class="hero-layer is-blur" data-bg-src="${bgSrc}" aria-hidden="true"></div>
                        <div class="hero-layer is-contain" data-bg-src="${bgSrc}"></div>
                      </div>
                    `;
                  })}
                </div>
              </div>
            `
          : ''}

        <div class="hero-overlay" aria-hidden="true"></div>
        <yukilog-atmosphere class="hero-atmosphere" aria-hidden="true"></yukilog-atmosphere>

        <div class="hero-inner">
          <div class="hero-title-depth">
            <h1 class="hero-title">
              ${[...title].map(
                (ch, i) =>
                  html`<span class="hero-char-slot" style="--char-index:${i}"><span class="hero-char ${accentSet.has(ch) ? 'is-accent' : ''}">${ch}</span></span>`,
              )}
            </h1>
          </div>

          <div class="hero-quote-depth">
            <div class="welcome-quote">
              <span class="quote-glow" aria-hidden="true"></span>
              <p class="quote-text" data-act="replay-quote">
                <span class="quote-ghost" aria-hidden="true">${quote}</span>
                <span class="quote-live"><span class="quote-typed">${wantsType && !this.#typeStarted ? '' : quote}</span><span class="quote-caret ${wantsType ? '' : 'is-hidden'}" aria-hidden="true"></span></span>
              </p>
              <nav class="social-row" aria-label="${h.socialAria}">
                ${socialLinks.map(
                  (link, idx) => html`
                    <a
                      class="social-icon"
                      href="${link.url}"
                      target="${/^https?:/.test(link.url) ? '_blank' : '_self'}"
                      rel="me noopener noreferrer"
                      data-tip="${link.label}"
                      aria-label="${link.label}"
                      data-accent="${(idx % HERO_ACCENT_VARS.length) + 1}"
                      style="--social-color:${readHeroAccents()[idx % HERO_ACCENT_VARS.length]};--social-index:${idx}"
                    >
                      <yukilog-icon name="${resolveSocialIcon(link.label)}" size="20"></yukilog-icon>
                    </a>
                  `,
                )}
              </nav>
            </div>
          </div>
        </div>

        <div class="hero-waves" aria-hidden="true">
          <div class="wave-slot wave-slot-back">
            <svg class="wave wave-back" viewBox="0 0 1400 90" preserveAspectRatio="none">
              <path d="M0 52 C 70 32, 130 66, 210 50 S 350 30, 430 52 S 590 72, 700 52 C 770 32, 830 66, 910 50 S 1050 30, 1130 52 S 1290 72, 1400 52 L1400 90 L0 90 Z"></path>
            </svg>
          </div>
          <div class="wave-slot wave-slot-mid">
            <svg class="wave wave-mid" viewBox="0 0 1200 90" preserveAspectRatio="none">
              <path d="M0 60 C 60 44, 120 74, 200 58 S 340 38, 440 62 S 560 48, 600 60 C 660 44, 720 74, 800 58 S 940 38, 1040 62 S 1160 48, 1200 60 L1200 90 L0 90 Z"></path>
            </svg>
          </div>
          <div class="wave-slot wave-slot-front">
            <svg class="wave wave-front" viewBox="0 0 1600 90" preserveAspectRatio="none">
              <path d="M0 64 C 90 46, 170 76, 280 60 S 460 40, 580 64 S 730 52, 800 64 C 890 46, 970 76, 1080 60 S 1260 40, 1380 64 S 1530 52, 1600 64 L1600 90 L0 90 Z"></path>
            </svg>
          </div>
        </div>

        <button class="enter-button" type="button" data-act="enter" aria-label="${h.enterAria}">
          <span class="enter-guide">
            <span>${h.enter}</span>
            <yukilog-icon name="chevron-down" size="28"></yukilog-icon>
          </span>
        </button>
      </section>
    `;
  }

  onRendered() {
    this.#teardownRuntime();

    // 补挂已解码的图片（避免首次 render 后立即挂图的竞态）
    const list = this.#site?.heroBackgrounds || [];
    list.forEach((item, idx) => {
      if (decodedUrlCache.has(item.url)) this.#applyImageToSlide(idx, item.url);
    });
    if (list.length > 1 && this.#seeded) {
      this.#scheduleNextSlide();
    }

    const hero = this.$('.hero');
    const atmosphere = this.$('yukilog-atmosphere');

    if (hero && typeof IntersectionObserver === 'function') {
      this.#intersectionObserver = new IntersectionObserver(
        (entries) => {
          this.#heroVisible = entries.some((entry) => entry.isIntersecting);
          if (this.#heroVisible && !document.hidden) {
            this.#resumeQuoteLoopIfNeeded();
          }
        },
        { threshold: 0.02 },
      );
      this.#intersectionObserver.observe(hero);
    }

    // 点击空白壁纸区域：平滑收起/恢复全部首屏 UI
    hero?.addEventListener(
      'click',
      (e) => {
        if (window.getSelection?.()?.toString()) return;
        if (this.#cleanMode) {
          this.#setCleanMode(false);
          return;
        }
        const hitUi = e.composedPath().some(
          (n) =>
            n instanceof Element &&
            (n.classList?.contains('hero-title') ||
              n.classList?.contains('welcome-quote') ||
              n.classList?.contains('enter-button') ||
              n.tagName === 'A' ||
              n.tagName === 'BUTTON'),
        );
        if (!hitUi) {
          this.#setCleanMode(true);
        }
      },
      { signal: this.signal },
    );

    // 全局指针追踪：三层独立惯性视差 + 樱雪流萤微风 + 语录玻璃卡追光
    const quoteCard = this.$('.welcome-quote');
    hero?.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        const rect = hero.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        atmosphere?.onPointerMove(x, y);

        if (!this.#reducedMotion() && rect.width > 0 && rect.height > 0) {
          this.#pxTarget = Math.max(-1, Math.min(1, (x / rect.width - 0.5) * 2));
          this.#pyTarget = Math.max(-1, Math.min(1, (y / rect.height - 0.5) * 2));
          this.#scheduleParallaxFrame();
        }

        if (quoteCard && !this.#cleanMode) {
          const qRect = quoteCard.getBoundingClientRect();
          const pad = 110;
          const near =
            e.clientX >= qRect.left - pad &&
            e.clientX <= qRect.right + pad &&
            e.clientY >= qRect.top - pad &&
            e.clientY <= qRect.bottom + pad;
          quoteCard.classList.toggle('is-pointer-near', near);
          if (near) {
            quoteCard.style.setProperty('--qx', `${Math.round(e.clientX - qRect.left)}px`);
            quoteCard.style.setProperty('--qy', `${Math.round(e.clientY - qRect.top)}px`);
          }
        }
      },
      { passive: true, signal: this.signal },
    );

    hero?.addEventListener(
      'pointerleave',
      () => {
        atmosphere?.onPointerLeave();
        this.#pxTarget = 0;
        this.#pyTarget = 0;
        this.#scheduleParallaxFrame();
        quoteCard?.classList.remove('is-pointer-near');
      },
      { signal: this.signal },
    );

    // 标题悬停：字间距舒展 + 左右往返跳波
    const titleEl = this.$('.hero-title');
    titleEl?.addEventListener(
      'pointerenter',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        this.#titleHovered = true;
        titleEl.classList.add('is-hovered');
        this.#startTitleWave();
      },
      { signal: this.signal },
    );
    titleEl?.addEventListener(
      'pointerleave',
      () => {
        this.#titleHovered = false;
        titleEl.classList.remove('is-hovered');
        this.#stopTitleWave();
      },
      { signal: this.signal },
    );

    // 点击语录文字触发平滑回删并重打 + 社交图标微磁吸
    this.$('[data-act="replay-quote"]')?.addEventListener(
      'click',
      () => {
        if (!this.#reducedMotion()) {
          this.#startQuoteLoop(this.#typeIndex > 0 ? 'delete' : 'type', true);
        }
      },
      { signal: this.signal },
    );

    for (const icon of this.$$('.social-icon')) {
      icon.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerType !== 'mouse' || this.#reducedMotion()) return;
          const r = icon.getBoundingClientRect();
          const dx = ((e.clientX - (r.left + r.width / 2)) / (r.width / 2)) * 4.5;
          const dy = ((e.clientY - (r.top + r.height / 2)) / (r.height / 2)) * 4.5;
          icon.style.setProperty('--mx', `${dx.toFixed(1)}px`);
          icon.style.setProperty('--my', `${dy.toFixed(1)}px`);
        },
        { passive: true, signal: this.signal },
      );
      icon.addEventListener(
        'pointerleave',
        () => {
          icon.style.setProperty('--mx', '0px');
          icon.style.setProperty('--my', '0px');
        },
        { signal: this.signal },
      );
    }

    // 底部 ENTER 按钮：派发事件交由首页协同全屏转场与内容分幕编排
    this.$('[data-act="enter"]')?.addEventListener(
      'click',
      (event) => {
        event.currentTarget?.blur();
        const btnRect = event.currentTarget?.getBoundingClientRect();
        const x = event.clientX || (btnRect ? btnRect.left + btnRect.width / 2 : window.innerWidth * 0.5);
        const y = event.clientY || (btnRect ? btnRect.top + btnRect.height / 2 : window.innerHeight * 0.9);
        this.emit('yukilog:hero-enter', { x, y });
      },
      { signal: this.signal },
    );

    if (
      !this.#typeStarted &&
      window.__yukilogPreludeState !== 'playing' &&
      !window.__yukilogHeroStaging
    ) {
      this.#startQuoteLoop('type', false);
    }
  }
}

defineElement('yukilog-hero', YukilogHero);
