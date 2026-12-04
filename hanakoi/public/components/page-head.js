/**
 * <yukilog-page-head kicker title lead bg center compact>：公开内页统一刊头组件。
 * 支持 slot="top-right" 与 slot="bottom-right"，在横幅右侧优雅承载统计徽标与排序/视图控件。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';

const sheet = await loadStyleSheet(new URL('./page-head.css', import.meta.url));

export class YukilogPageHead extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['kicker', 'title', 'lead', 'bg', 'center', 'compact'];

  template() {
    const kicker = this.getAttribute('kicker') || '';
    const title = this.getAttribute('title') || '';
    const lead = this.getAttribute('lead') || '';
    const bg = this.getAttribute('bg') || '';
    const center = this.hasAttribute('center');
    const compact = this.hasAttribute('compact');
    const cls = `page-head${bg ? ' has-bg' : ''}${center ? ' is-center' : ''}${compact ? ' is-compact' : ''}`;

    return html`
      <header class="${cls}" style="${bg ? `background-image:url('${bg}')` : ''}">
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
}

defineElement('yukilog-page-head', YukilogPageHead);
