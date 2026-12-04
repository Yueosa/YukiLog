/**
 * <yukilog-hero>：公开站沉浸式全屏首屏独立组件。
 * - 修复跨图平滑交叉渐变：所有 slide 一次渲染入同台 DOM，预载完成直接写背景 URL 不重建 DOM，
 *   8 秒轮播只切 .active class，保证 1400ms 丝滑 crossfade；
 * - 社交图标使用 data-tip 夜航自定义气泡，彻底去除原生浏览器 title；
 * - 首图就绪派发 yukilog:hero-ready 与开屏动画无缝衔接，含轻量滚动视差。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';

const SOCIAL_COLORS = Object.freeze([
  '#8698a8',
  '#e3a0ae',
  '#7eb6d9',
  '#9ab5c7',
  '#e8a4b4',
  '#d6a1ae',
  '#f0a65a',
]);

const sheet = await loadStyleSheet(new URL('./hero.css', import.meta.url));

export class YukilogHero extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #bgIndex = 0;
  #bgTimer = 0;
  #seeded = false;
  #waitingPrelude = true;
  #retained = new Set();
  #retainedImages = [];

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    this.requestRender();
    if (value) this.#seedBackgrounds(value.heroBackgrounds || []);
  }

  onConnect() {
    window.addEventListener(
      'yukilog:prelude-done',
      () => {
        this.#waitingPrelude = false;
        this.$('.hero')?.classList.remove('is-waiting');
      },
      { once: true, signal: this.signal },
    );
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
  }

  onDisconnect() {
    clearInterval(this.#bgTimer);
  }

  #onScroll = () => {
    const stage = this.$('.hero-bg-stage');
    if (!stage || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const y = window.scrollY;
    if (y > window.innerHeight * 1.2) return;
    stage.style.transform = `translate3d(0, ${Math.round(y * 0.22)}px, 0)`;
  };

  #applyImageToSlide(idx, url) {
    const slide = this.$(`.hero-slide[data-bg-index="${idx}"]`);
    if (!slide) return;
    for (const layer of slide.querySelectorAll('.hero-layer')) {
      layer.style.backgroundImage = `url("${url}")`;
    }
  }

  #retainImage(url, idx) {
    if (this.#retained.has(url)) {
      if (idx != null) this.#applyImageToSlide(idx, url);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const img = new Image();
      this.#retainedImages.push(img);
      img.onload = () => {
        this.#retained.add(url);
        if (idx != null) this.#applyImageToSlide(idx, url);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
  }

  #seedBackgrounds(bgs) {
    if (this.#seeded) return;
    this.#seeded = true;
    clearInterval(this.#bgTimer);

    if (!bgs.length) {
      window.dispatchEvent(new CustomEvent('yukilog:hero-ready'));
      return;
    }

    this.#bgIndex = Math.floor(Math.random() * bgs.length);
    this.requestRender();

    const active = bgs[this.#bgIndex];
    void this.#retainImage(active.url, this.#bgIndex).then(() => {
      this.#applyImageToSlide(this.#bgIndex, active.url);
      window.dispatchEvent(new CustomEvent('yukilog:hero-ready'));
      bgs.forEach((item, idx) => {
        if (idx !== this.#bgIndex) void this.#retainImage(item.url, idx);
      });
      if (this.#site?.mastheadUrl) void this.#retainImage(this.#site.mastheadUrl, null);
    });

    if (bgs.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#bgTimer = setInterval(() => {
        const list = this.#site?.heroBackgrounds || [];
        if (list.length <= 1) return;
        const nextIdx = (this.#bgIndex + 1) % list.length;
        const nextItem = list[nextIdx];
        this.#applyImageToSlide(nextIdx, nextItem.url);
        this.#bgIndex = nextIdx;
        for (const slide of this.$$('.hero-slide[data-bg-index]')) {
          slide.classList.toggle('active', Number(slide.dataset.bgIndex) === this.#bgIndex);
        }
      }, 8000);
    }
  }

  template() {
    const s = this.#site;
    const h = PUBLIC_COPY.hero;
    const title = s?.heroTitle || h.defaultTitle;
    const accentSet = new Set([...(s?.heroTitleAccent ?? h.defaultAccent)]);
    const quote = s?.heroQuote || s?.siteDescription || h.defaultQuote;
    const bgs = s?.heroBackgrounds || [];
    const socialLinks = [...(s?.socialLinks || []), { label: 'RSS', url: '/feed.xml' }];

    return html`
      <section class="hero ${this.#waitingPrelude ? 'is-waiting' : ''}">
        ${bgs.length
          ? html`
              <div class="hero-bg-stage" role="img" aria-label="首屏背景">
                ${bgs.map((item, idx) => {
                  const activeCls = idx === this.#bgIndex ? ' active' : '';
                  const showImg = idx === this.#bgIndex || this.#retained.has(item.url);
                  const bgRule = showImg ? `background-image:url("${item.url}");` : '';
                  if (item.position) {
                    const style = `${bgRule}background-position:${item.position};background-size:${item.size || 'cover'};`;
                    return html`
                      <div class="hero-slide${activeCls}" data-bg-index="${idx}">
                        <div class="hero-layer" style="${style}"></div>
                      </div>
                    `;
                  }
                  return html`
                    <div class="hero-slide${activeCls}" data-bg-index="${idx}">
                      <div class="hero-layer is-blur" style="${bgRule}" aria-hidden="true"></div>
                      <div class="hero-layer is-contain" style="${bgRule}"></div>
                    </div>
                  `;
                })}
              </div>
            `
          : ''}

        <div class="hero-inner">
          <h1>
            ${[...title].map(
              (ch, i) => html`<span class="hero-char ${accentSet.has(ch) ? 'is-accent' : ''}" style="--char-index:${i}">${ch}</span>`,
            )}
          </h1>
          <div class="welcome-quote">
            <p class="quote-text">${quote}</p>
            <nav class="social-row" aria-label="社交链接">
              ${socialLinks.map(
                (link, idx) => html`
                  <a
                    class="social-icon"
                    href="${link.url}"
                    target="${/^https?:/.test(link.url) ? '_blank' : '_self'}"
                    rel="me noopener noreferrer"
                    data-tip="${link.label}"
                    aria-label="${link.label}"
                    style="color:${SOCIAL_COLORS[idx % SOCIAL_COLORS.length]}"
                  >
                    <yukilog-icon name="${resolveSocialIcon(link.label)}" size="20"></yukilog-icon>
                  </a>
                `,
              )}
            </nav>
          </div>
        </div>

        <div class="hero-waves" aria-hidden="true">
          <svg class="wave wave-back" viewBox="0 0 1400 90" preserveAspectRatio="none">
            <path d="M0 52 C 70 32, 130 66, 210 50 S 350 30, 430 52 S 590 72, 700 52 C 770 32, 830 66, 910 50 S 1050 30, 1130 52 S 1290 72, 1400 52 L1400 90 L0 90 Z"></path>
          </svg>
          <svg class="wave wave-mid" viewBox="0 0 1200 90" preserveAspectRatio="none">
            <path d="M0 60 C 60 44, 120 74, 200 58 S 340 38, 440 62 S 560 48, 600 60 C 660 44, 720 74, 800 58 S 940 38, 1040 62 S 1160 48, 1200 60 L1200 90 L0 90 Z"></path>
          </svg>
          <svg class="wave wave-front" viewBox="0 0 1600 90" preserveAspectRatio="none">
            <path d="M0 64 C 90 46, 170 76, 280 60 S 460 40, 580 64 S 730 52, 800 64 C 890 46, 970 76, 1080 60 S 1260 40, 1380 64 S 1530 52, 1600 64 L1600 90 L0 90 Z"></path>
          </svg>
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
    this.$('[data-act="enter"]')?.addEventListener(
      'click',
      () => {
        const hero = this.$('.hero');
        window.scrollTo({
          top: hero?.offsetHeight ?? window.innerHeight,
          behavior: 'smooth',
        });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-hero', YukilogHero);
