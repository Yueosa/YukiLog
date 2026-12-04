/** <yukilog-segmented value="...">：分段胶囊选择器，用于排序/视图/筛选切换。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./segmented.css', import.meta.url));

export class YukilogSegmented extends YukilogElement {
  static styles = [sheet];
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
