/**
 * <yukilog-prelude mode="home|page">：自研「夜航启幕」全站冷入开屏加载控制器。
 * - 首帧 0ms 由服务端 HTML 直出 #yk-boot-prelude 消除冷启动白屏，本组件挂载后原位无缝接管（零闪屏、零动画重播）；
 * - 覆盖全部直达 URL：首页等待首屏壁纸解码就绪后触发水波纹展开；任意内页直达等待本页核心数据就绪后立刻退幕并触发完整分幕入场；
 * - 任意点击或按 Esc/Space/Enter 即刻丝滑退场。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./prelude.css', import.meta.url));

export class YukilogPrelude extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['await-hero', 'mode'];

  #bootEl = null;
  #leaving = false;
  #done = false;
  #contentReady = false;
  #minElapsed = false;
  #minTimer = 0;
  #maxTimer = 0;
  #removeTimer = 0;

  onConnect() {
    this.#bootEl = document.getElementById('yk-boot-prelude');
    if (window.__yukilogPreludeState === 'done') {
      window.__yukilogPreludeState = 'done';
      this.#done = true;
      this.#bootEl?.remove();
      this.#bootEl = null;
      window.dispatchEvent(new CustomEvent('yukilog:prelude-done'));
      return;
    }

    window.__yukilogPreludeState = 'playing';
    const mode = this.getAttribute('mode') || (this.hasAttribute('await-hero') ? 'home' : 'page');
    const awaitHero = mode === 'home';

    if (this.#bootEl) {
      this.#bootEl.addEventListener(
        'click',
        (e) => {
          if (e.target?.closest?.('a')) return;
          this.#dismiss();
        },
        { signal: this.signal },
      );
    }

    if (awaitHero) {
      if (window.__yukilogHeroReady) {
        this.#contentReady = true;
      } else {
        window.addEventListener(
          'yukilog:hero-ready',
          () => {
            this.#contentReady = true;
            if (this.#minElapsed) this.#dismiss();
          },
          { once: true, signal: this.signal },
        );
      }
    } else if (window.__yukilogBootPageReady) {
      this.#contentReady = true;
    } else {
      window.addEventListener(
        'yukilog:boot-page-ready',
        () => {
          this.#contentReady = true;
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

    // 按页面导航起算剩余保底时长：云端脚本已耗时 500ms+ 时不再叠加整段死等，兼顾徽标绘制完整感与秒开体感
    const elapsed = performance.now();
    const targetTotalMin = awaitHero ? 1320 : 680;
    const minWait = Math.max(awaitHero ? 260 : 200, Math.round(targetTotalMin - elapsed));
    const maxWait = awaitHero ? 4200 : 2400;

    this.#minTimer = setTimeout(() => {
      this.#minElapsed = true;
      if (this.#contentReady) this.#dismiss();
    }, minWait);

    this.#maxTimer = setTimeout(() => {
      this.#dismiss();
    }, maxWait);
  }

  onDisconnect() {
    clearTimeout(this.#minTimer);
    clearTimeout(this.#maxTimer);
    clearTimeout(this.#removeTimer);
  }

  #dismiss() {
    if (this.#leaving || this.#done) return;
    this.#leaving = true;
    clearTimeout(this.#minTimer);
    clearTimeout(this.#maxTimer);
    window.__yukilogPreludeState = 'done';

    const curtain = this.#bootEl || this.$('.prelude');
    curtain?.classList.add('is-leaving');
    window.dispatchEvent(new CustomEvent('yukilog:prelude-done'));

    this.#removeTimer = setTimeout(() => {
      this.#done = true;
      if (this.#bootEl) {
        this.#bootEl.remove();
        this.#bootEl = null;
      } else if (this.isConnected) {
        this.requestRender();
      }
    }, 560);
  }

  template() {
    // 服务端首帧已输出 #yk-boot-prelude 时由本组件直接接管，绝不重复渲染第二份幕布导致动画重启
    if (this.#done || this.#bootEl) return '';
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
