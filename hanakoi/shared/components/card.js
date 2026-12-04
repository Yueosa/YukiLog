/** <yukilog-card> & <yukilog-panel>：统一卡片与分区面板容器（样式独立在 card.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./card.css', import.meta.url));

export class YukilogCard extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['padding', 'interactive'];

  template() {
    const padding = this.getAttribute('padding') || 'md';
    const interactive = this.hasAttribute('interactive') ? ' is-interactive' : '';
    return html`<div class="card pad-${padding}${interactive}"><slot></slot></div>`;
  }
}

export class YukilogPanel extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['title', 'subtitle', 'count'];

  template() {
    const title = this.getAttribute('title') || '';
    const subtitle = this.getAttribute('subtitle') || '';
    const count = this.getAttribute('count');

    return html`
      <section class="panel">
        ${title
          ? html`<header class="head">
              <div>
                <div class="titles">
                  <h2 class="title">${title}</h2>
                  ${count !== null && count !== '' ? html`<span class="count">${count}</span>` : ''}
                </div>
                ${subtitle ? html`<p class="subtitle">${subtitle}</p>` : ''}
              </div>
              <div class="actions"><slot name="actions"></slot></div>
            </header>`
          : ''}
        <div class="body"><slot></slot></div>
      </section>
    `;
  }
}

defineElement('yukilog-card', YukilogCard);
defineElement('yukilog-panel', YukilogPanel);
