/** <yukilog-segmented value="...">：分段胶囊选择器，用于排序/视图/筛选切换。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const STYLES = `
:host {
  display: inline-flex;
}
.group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-pill);
  background: var(--yk-color-surface-muted);
}
.item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 0 var(--yk-space-3);
  border: 0;
  border-radius: var(--yk-radius-pill);
  background: transparent;
  color: var(--yk-color-ink-muted);
  font: inherit;
  font-size: var(--yk-text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--yk-dur-fast) var(--yk-ease-out), color var(--yk-dur-fast) var(--yk-ease-out);
}
.item:hover {
  color: var(--yk-color-ink);
}
.item[aria-pressed='true'] {
  background: var(--yk-color-surface);
  color: var(--yk-color-primary-strong);
  box-shadow: var(--yk-shadow-xs);
}
.count {
  font-family: var(--yk-font-mono);
  font-size: 11px;
  opacity: 0.72;
}
`;

export class YukilogSegmented extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['value'];

  #options = [];
  #value = '';

  get options() {
    return this.#options;
  }
  set options(list) {
    this.#options = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get value() {
    return this.#value;
  }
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
      <div class="group" role="group">
        ${this.#options.map((opt) => {
          const active = String(opt.value) === this.#value;
          return html`
            <button class="item" type="button" aria-pressed="${active ? 'true' : 'false'}" data-value="${opt.value}">
              <span>${opt.label}</span>
              ${opt.count !== undefined ? html`<span class="count">${opt.count}</span>` : ''}
            </button>
          `;
        })}
      </div>
    `;
  }

  onRendered() {
    for (const btn of this.$$('.item')) {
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

defineElement('yukilog-segmented', YukilogSegmented);
