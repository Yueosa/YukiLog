/**
 * <yukilog-prelude await-hero>：自研「夜航启幕」开屏动画兼首图加载屏。
 * - 支持首页冷进入（带 await-hero：保底 1500ms 并等首图解码就绪）与任意页从书简版切回沉浸版（保底 1250ms）；
 * - 使用全局 window.__yukilogPreludeState 状态机，避免任何重绘误触或导致首屏卡死；
 * - 任意点击或按 Esc/Space/Enter 即刻丝滑退场。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./prelude.css', import.meta.url));

export class YukilogPrelude extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['await-hero'];

  #leaving = false;
  #done = false;
  #heroReady = false;
  #minElapsed = false;
  #minTimer = 0;
  #maxTimer = 0;

  onConnect() {
    if (window.__yukilogPreludeState === 'done' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.__yukilogPreludeState = 'done';
      this.#done = true;
      window.dispatchEvent(new CustomEvent('yukilog:prelude-done'));
      return;
    }

    window.__yukilogPreludeState = 'playing';
    const awaitHero = this.hasAttribute('await-hero');

    if (!awaitHero || window.__yukilogHeroReady) {
      this.#heroReady = true;
    } else {
      window.addEventListener(
        'yukilog:hero-ready',
        () => {
          this.#heroReady = true;
          if (this.#minElapsed) this.#dismiss();
        },
        { once: true, signal: this.signal },
      );
    }

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
          this.#dismiss();
        }
      },
      { signal: this.signal },
    );

    const minDuration = awaitHero ? 1500 : 1250;
    this.#minTimer = setTimeout(() => {
      this.#minElapsed = true;
      if (this.#heroReady) this.#dismiss();
    }, minDuration);

    this.#maxTimer = setTimeout(() => {
      this.#dismiss();
    }, 5500);
  }

  onDisconnect() {
    clearTimeout(this.#minTimer);
    clearTimeout(this.#maxTimer);
  }

  #dismiss() {
    if (this.#leaving || this.#done) return;
    this.#leaving = true;
    clearTimeout(this.#minTimer);
    clearTimeout(this.#maxTimer);
    window.__yukilogPreludeState = 'done';
    this.$('.prelude')?.classList.add('is-leaving');
    window.dispatchEvent(new CustomEvent('yukilog:prelude-done'));
    setTimeout(() => {
      this.#done = true;
      if (this.isConnected) this.requestRender();
    }, 640);
  }

  template() {
    if (this.#done) return '';
    return html`
      <div class="prelude ${this.#leaving ? 'is-leaving' : ''}" role="status" aria-label="${PUBLIC_COPY.hero.preludeAria}">
        <span class="orb orb-blue" aria-hidden="true"></span>
        <span class="orb orb-pink" aria-hidden="true"></span>

        <div class="stage">
          <svg class="emblem" viewBox="0 0 68 68" aria-hidden="true">
            <ellipse class="orbit" cx="34" cy="34" rx="28" ry="12" transform="rotate(-28 34 34)"></ellipse>
            <ellipse class="orbit-accent" cx="34" cy="34" rx="26" ry="11" transform="rotate(34 34 34)"></ellipse>
            <g class="star">
              <line x1="34" y1="18" x2="34" y2="50"></line>
              <line x1="20" y1="26" x2="48" y2="42"></line>
              <line x1="48" y1="26" x2="20" y2="42"></line>
            </g>
          </svg>
          <p class="title">YukiLog</p>
          <p class="sub">NIGHTFLIGHT · HORIZON</p>
          <div class="bar" aria-hidden="true"><i></i></div>
        </div>

        <span class="skip-hint">CLICK TO ENTER</span>
      </div>
    `;
  }

  onRendered() {
    this.$('.prelude')?.addEventListener('click', () => this.#dismiss(), { signal: this.signal });
  }
}

defineElement('yukilog-prelude', YukilogPrelude);
