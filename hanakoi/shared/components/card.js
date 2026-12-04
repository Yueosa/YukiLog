/** <yukilog-card> & <yukilog-panel>：统一全站卡片与分区面板容器，彻底收束表面/边框/圆角/内边距样式。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const CARD_STYLES = `
:host {
  display: block;
}
.card {
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-card);
  background: var(--yk-color-surface);
  box-shadow: var(--yk-shadow-xs);
  overflow: hidden;
  transition:
    border-color var(--yk-dur-normal) var(--yk-ease-out),
    box-shadow var(--yk-dur-normal) var(--yk-ease-out),
    transform var(--yk-dur-normal) var(--yk-ease-out);
}
.card.is-interactive:hover {
  border-color: color-mix(in srgb, var(--yk-color-primary) 55%, var(--yk-color-border));
  box-shadow: var(--yk-shadow-sm);
  transform: translateY(-2px);
}
.pad-none { padding: 0; }
.pad-sm { padding: var(--yk-space-3); }
.pad-md { padding: var(--yk-space-5); }
.pad-lg { padding: var(--yk-space-6); }
`;

export class YukilogCard extends YukilogElement {
  static styles = [CARD_STYLES];
  static observedAttributes = ['padding', 'interactive'];

  template() {
    const padding = this.getAttribute('padding') || 'md';
    const interactive = this.hasAttribute('interactive') ? ' is-interactive' : '';
    return html`<div class="card pad-${padding}${interactive}"><slot></slot></div>`;
  }
}

const PANEL_STYLES = `
:host {
  display: block;
}
.panel {
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-card);
  background: var(--yk-color-surface);
  padding: var(--yk-space-5);
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-4);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  padding-bottom: var(--yk-space-3);
  border-bottom: 1px solid var(--yk-color-border);
}
.titles {
  display: flex;
  align-items: baseline;
  gap: var(--yk-space-2);
  min-width: 0;
}
.title {
  margin: 0;
  font-size: var(--yk-text-base);
  font-weight: 700;
  color: var(--yk-color-ink);
}
.count {
  font-family: var(--yk-font-mono);
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-faint);
}
.subtitle {
  margin: 0;
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
}
.actions {
  display: flex;
  align-items: center;
  gap: var(--yk-space-2);
}
`;

export class YukilogPanel extends YukilogElement {
  static styles = [PANEL_STYLES];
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
