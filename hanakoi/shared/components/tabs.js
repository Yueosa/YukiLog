/** <yukilog-tabs value="...">：规范的下划线标签栏切换器。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./tabs.css', import.meta.url));

export class YukilogTabs extends YukilogElement {
  static styles = [sheet];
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
