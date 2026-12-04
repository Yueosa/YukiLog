/** <yukilog-tabs value="...">：规范的下划线标签栏切换器。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const STYLES = `
:host { display: block; }
.tabs {
  display: flex;
  align-items: center;
  gap: var(--yk-space-1);
  border-bottom: 1px solid var(--yk-color-border);
  overflow-x: auto;
}
.tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: var(--yk-space-2) var(--yk-space-4);
  border: 0;
  background: transparent;
  color: var(--yk-color-ink-muted);
  font: inherit;
  font-size: var(--yk-text-sm);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: color var(--yk-dur-fast) var(--yk-ease-out);
}
.tab:hover { color: var(--yk-color-ink); }
.tab[aria-selected='true'] { color: var(--yk-color-primary-strong); }
.tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  left: var(--yk-space-3);
  right: var(--yk-space-3);
  bottom: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--yk-color-primary-strong);
}
.count {
  font-family: var(--yk-font-mono);
  font-size: 11px;
  opacity: 0.72;
}
`;

export class YukilogTabs extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['value'];

  #items = [];
  #value = '';

  get items() { return this.#items; }
  set items(list) {
    this.#items = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get value() { return this.#value; }
  set value(next) {
    this.#value = String(next ?? '');
    this.requestRender();
  }

  onConnect() {
    if (this.hasAttribute('value')) this.#value = this.getAttribute('value') ?? '';
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'value') {
      this.#value = next ?? '';
      this.requestRender();
      return;
    }
    super.attributeChangedCallback();
  }

  template() {
    return html`
      <div class="tabs" role="tablist">
        ${this.#items.map((item) => {
          const active = String(item.value) === this.#value;
          return html`
            <button class="tab" type="button" role="tab" aria-selected="${active ? 'true' : 'false'}" data-value="${item.value}">
              <span>${item.label}</span>
              ${item.count !== undefined ? html`<span class="count">${item.count}</span>` : ''}
            </button>
          `;
        })}
      </div>
    `;
  }

  onRendered() {
    for (const btn of this.$$('.tab')) {
      btn.addEventListener(
        'click',
        () => {
          const next = btn.dataset.value ?? '';
          if (next === this.#value) return;
          this.#value = next;
          this.requestRender();
          this.emit('change', { value: this.#value });
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-tabs', YukilogTabs);
