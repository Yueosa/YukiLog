/** <yukilog-hero>：公开站沉浸式全屏首屏独立组件（轮换背景 + 焦点图层 + 语录卡 + 社交图标 + 三层波浪 + ENTER）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';

const SOCIAL_COLORS = Object.freeze([
  '#6e7f8d',
  '#e3a0ae',
  '#7eb6d9',
  '#8fafc4',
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
  #retained = new Set();
  #retainedImages = [];

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    if (value?.heroBackgrounds?.length) {
      this.#seedBackgrounds(value.heroBackgrounds);
    }
    this.requestRender();
  }

  onDisconnect() {
    clearInterval(this.#bgTimer);
  }

  #retainImage(url) {
    if (this.#retained.has(url)) return Promise.resolve();
    return new Promise((resolve) => {
      const img = new Image();
      this.#retainedImages.push(img);
      img.onload = () => {
        this.#retained.add(url);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
  }

  #seedBackgrounds(bgs) {
    clearInterval(this.#bgTimer);
    this.#bgIndex = Math.floor(Math.random() * bgs.length);
    const active = bgs[this.#bgIndex];
    void this.#retainImage(active.url).then(() => {
      for (const item of bgs) {
        if (item.url !== active.url) void this.#retainImage(item.url);
      }
      if (this.#site?.mastheadUrl) void this.#retainImage(this.#site.mastheadUrl);
      this.requestRender();
    });
    if (bgs.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#bgTimer = setInterval(() => {
        const len = this.#site?.heroBackgrounds?.length || 1;
        if (len <= 1) return;
        this.#bgIndex = (this.#bgIndex + 1) % len;
        for (const el of this.$$('.hero-bg-layer[data-bg-index]')) {
          el.classList.toggle('active', Number(el.dataset.bgIndex) === this.#bgIndex);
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
      <section class="hero">
        ${bgs.length
          ? html`
              <div class="hero-bg-stack" role="img" aria-label="首屏背景">
                ${bgs.map((item, idx) => {
                  if (item.position) return '';
                  const showImg = idx === this.#bgIndex || this.#retained.has(item.url);
                  const style = showImg ? `background-image:url('${item.url}')` : '';
                  const activeCls = idx === this.#bgIndex ? ' active' : '';
                  return html`
                    <div class="hero-bg-layer blur${activeCls}" data-bg-index="${idx}" style="${style}" aria-hidden="true"></div>
                    <div class="hero-bg-layer${activeCls}" data-bg-index="${idx}" style="${style}"></div>
                  `;
                })}
              </div>
              <div class="hero-bg-static" aria-hidden="true">
                ${bgs.map((item, idx) => {
                  if (!item.position) return '';
                  const showImg = idx === this.#bgIndex || this.#retained.has(item.url);
                  const parts = [
                    `background-position:${item.position}`,
                    `background-size:${item.size || 'cover'}`,
                  ];
                  if (showImg) parts.push(`background-image:url('${item.url}')`);
                  const activeCls = idx === this.#bgIndex ? ' active' : '';
                  return html`<div class="hero-bg-layer${activeCls}" data-bg-index="${idx}" style="${parts.join(';')}"></div>`;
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
                    title="${link.label}"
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
