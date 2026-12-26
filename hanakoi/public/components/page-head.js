/**
 * <yukilog-page-head kicker title lead bg center compact staged>：公开内页统一刊头组件。
 * - 支持 slot="top-right" 与 slot="bottom-right"，在横幅右侧优雅承载统计徽标与排序/视图控件；
 * - 支持 staged 幕后暂候与 playEntrance() 分幕入场（横幅景深定格 + 冰蓝樱粉斜掠微光 + 三拍文字阶梯 + 右翼浮件滑入）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { isReducedMotion, scaleEnterMs } from '../../shared/core/motion.js';

const sheet = await loadStyleSheet(new URL('./page-head.css', import.meta.url));

function cssUrl(url) {
  if (!url) return '';
  const safe = String(url).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, '');
  return `url("${safe}")`;
}

export class YukilogPageHead extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['kicker', 'title', 'heading', 'lead', 'bg', 'center', 'compact', 'staged'];

  #enterTimer = 0;
  #title = '';

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      this.removeAttribute('title');
    }
  }

  onDisconnect() {
    clearTimeout(this.#enterTimer);
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'title' || name === 'heading') {
      if (newVal !== null) {
        this.#title = newVal;
        if (name === 'title') this.removeAttribute('title');
        const h1 = this.$('h1');
        if (h1) h1.textContent = this.#title;
        else if (this.isConnected) this.requestRender();
      }
      return;
    }
    if (oldVal === newVal) return;
    const header = this.$('.page-head');
    if (header) {
      if (name === 'staged') {
        header.classList.toggle('is-staging', this.hasAttribute('staged') && !isReducedMotion());
        return;
      }
      if (name === 'bg') {
        const bg = newVal || '';
        header.classList.toggle('has-bg', Boolean(bg));
        const bgEl = header.querySelector('.head-bg');
        if (bgEl) {
          bgEl.dataset.bgSrc = bg;
          bgEl.style.backgroundImage = cssUrl(bg);
        }
        return;
      }
    }
    super.attributeChangedCallback();
  }

  /** 播放刊头专属入场编排（解除 staged 并触发纯 CSS 关键帧，结束后自动清理状态）。 */
  playEntrance() {
    clearTimeout(this.#enterTimer);
    this.removeAttribute('staged');
    const header = this.$('.page-head');
    if (!header) return;
    header.classList.remove('is-staging', 'is-entering');
    if (isReducedMotion()) return;
    void header.offsetWidth;
    header.classList.add('is-entering');
    this.#enterTimer = setTimeout(() => {
      header.classList.remove('is-entering');
    }, scaleEnterMs(960));
  }

  template() {
    const kicker = this.getAttribute('kicker') || '';
    const title = this.#title;
    const lead = this.getAttribute('lead') || '';
    const bg = this.getAttribute('bg') || '';
    const center = this.hasAttribute('center');
    const compact = this.hasAttribute('compact');
    const staging = this.hasAttribute('staged') && !isReducedMotion();
    const cls = `page-head${bg ? ' has-bg' : ''}${center ? ' is-center' : ''}${compact ? ' is-compact' : ''}${staging ? ' is-staging' : ''}`;

    return html`
      <header class="${cls}">
        <div class="head-bg" data-bg-src="${bg}" aria-hidden="true"></div>
        <div class="head-sheen" aria-hidden="true"></div>
        <div class="head-main">
          ${kicker ? html`<p class="kicker">${kicker}</p>` : ''}
          <h1>${title}</h1>
          ${lead ? html`<p class="lede">${lead}</p>` : ''}
        </div>
        <div class="head-aside">
          <div class="slot-top"><slot name="top-right"></slot></div>
          <div class="slot-bottom"><slot name="bottom-right"></slot></div>
        </div>
      </header>
    `;
  }

  onRendered() {
    const bgEl = this.$('.head-bg');
    if (bgEl) {
      bgEl.style.backgroundImage = cssUrl(bgEl.dataset.bgSrc || '');
    }
  }
}

defineElement('yukilog-page-head', YukilogPageHead);
