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
  static observedAttributes = ['title', 'heading', 'subtitle', 'count'];

  #title = '';

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      // 清除宿主 HTML 原生 title 属性，防止悬停面板触发浏览器原生灰 tooltip
      this.removeAttribute('title');
    }
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'title' || name === 'heading') {
      if (next !== null) {
        this.#title = next;
        if (name === 'title') this.removeAttribute('title');
        if (this.isConnected) this.requestRender();
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  template() {
    const title = this.#title;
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
