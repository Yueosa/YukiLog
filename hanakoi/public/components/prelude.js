/**
 * <yukilog-prelude>：自研「夜航启幕」开屏动画兼首图加载屏。
 * - 冷进入首页时展示（仅当前会话首页首次，SPA 换页回来不重复打扰）；
 * - 同步等待 yukilog:hero-ready 首图就绪信号（最短 900ms 仪式感，最长 5500ms 硬兜底）；
 * - 任意点击或按 Esc/Space/Enter 即刻丝滑退场。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';

const sheet = await loadStyleSheet(new URL('./prelude.css', import.meta.url));
let hasPlayedThisLoad = false;

export class YukilogPrelude extends YukilogElement {
  static styles = [sheet];

  #leaving = false;
  #done = false;
  #heroReady = false;
  #minElapsed = false;
  #minTimer = 0;
  #maxTimer = 0;

  onConnect() {
    if (hasPlayedThisLoad || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#done = true;
      window.dispatchEvent(new CustomEvent('yukilog:prelude-done'));
      return;
    }
    hasPlayedThisLoad = true;

    const onHeroReady = () => {
      this.#heroReady = true;
      if (this.#minElapsed) this.#dismiss();
    };
    window.addEventListener('yukilog:hero-ready', onHeroReady, { once: true, signal: this.signal });

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        this.#dismiss();
      }
    };
    window.addEventListener('keydown', onKey, { signal: this.signal });

    this.#minTimer = setTimeout(() => {
      this.#minElapsed = true;
      if (this.#heroReady) this.#dismiss();
    }, 900);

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
      <div class="prelude ${this.#leaving ? 'is-leaving' : ''}" role="status" aria-label="正在展开首屏">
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
