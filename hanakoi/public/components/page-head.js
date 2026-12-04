/** <yukilog-page-head kicker title lead bg center>：公开内页统一刊头组件（JS 与 CSS 分离）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';

const sheet = await loadStyleSheet(new URL('./page-head.css', import.meta.url));

export class YukilogPageHead extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['kicker', 'title', 'lead', 'bg', 'center'];

  template() {
    const kicker = this.getAttribute('kicker') || '';
    const title = this.getAttribute('title') || '';
    const lead = this.getAttribute('lead') || '';
    const bg = this.getAttribute('bg') || '';
    const center = this.hasAttribute('center');
    const cls = `page-head${bg ? ' has-bg' : ''}${center ? ' is-center' : ''}`;

    return html`
      <header class="${cls}" style="${bg ? `background-image:url('${bg}')` : ''}">
        ${kicker ? html`<p class="kicker">${kicker}</p>` : ''}
        <h1>${title}</h1>
        ${lead ? html`<p class="lede">${lead}</p>` : ''}
      </header>
    `;
  }
}

defineElement('yukilog-page-head', YukilogPageHead);
