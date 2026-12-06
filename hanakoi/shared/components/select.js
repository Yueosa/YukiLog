/** <yukilog-select>：完全自定义样式下拉选择器，彻底取代浏览器原生 <select> 外观。
 * 支持通过 `.options = [{ value, label, meta? }]` 或子 `<option>` 声明选项，支持键盘上下/Enter/ESC。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./select.css', import.meta.url));

export class YukilogSelect extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'placeholder', 'value', 'disabled'];

  #options = [];
  #value = '';
  #open = false;
  #focusIndex = -1;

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
    if (!this.#options.length) {
      const domOpts = [...this.querySelectorAll('option')].map((o) => ({
        value: o.value,
        label: o.textContent.trim(),
      }));
      if (domOpts.length) this.#options = domOpts;
    }
    if (this.hasAttribute('value')) this.#value = this.getAttribute('value') ?? '';
    document.addEventListener(
      'click',
      (event) => {
        if (this.#open && !event.composedPath().includes(this)) {
          this.#open = false;
          this.requestRender();
        }
      },
      { signal: this.signal },
    );
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'value') {
      this.#value = next ?? '';
      this.requestRender();
      return;
    }
    super.attributeChangedCallback();
  }

  #selectOption(val) {
    this.#value = String(val);
    this.#open = false;
    this.requestRender();
    this.emit('change', { value: this.#value });
  }

  template() {
    const label = this.getAttribute('label') || '';
    const placeholder = this.getAttribute('placeholder') || COMMON_COPY.picker.selectPlaceholder;
    const disabled = this.hasAttribute('disabled');
    const selected = this.#options.find((opt) => String(opt.value) === this.#value);

    return html`
      <div class="field">
        ${label ? html`<span class="label">${label}</span>` : ''}
        <div class="wrap">
          <button
            class="trigger"
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded="${this.#open ? 'true' : 'false'}"
            ${disabled ? 'disabled' : ''}
          >
            <span class="text ${selected ? '' : 'is-placeholder'}">
              ${selected ? selected.label : placeholder}
            </span>
            <yukilog-icon class="chevron" name="chevron-down" size="15"></yukilog-icon>
          </button>
          <div class="menu" role="listbox" ${this.#open ? '' : 'hidden'}>
            ${this.#options.map((opt, idx) => {
              const isSelected = String(opt.value) === this.#value;
              const isFocused = idx === this.#focusIndex;
              return html`
                <button
                  class="opt ${isSelected ? 'is-selected' : ''} ${isFocused ? 'is-focused' : ''}"
                  type="button"
                  role="option"
                  aria-selected="${isSelected ? 'true' : 'false'}"
                  data-value="${opt.value}"
                >
                  <span>${opt.label}</span>
                  ${opt.meta ? html`<span class="meta">${opt.meta}</span>` : ''}
                </button>
              `;
            })}
          </div>
        </div>
      </div>
    `;
  }

  onRendered() {
    const trigger = this.$('.trigger');
    if (trigger) {
      trigger.addEventListener(
        'click',
        () => {
          this.#open = !this.#open;
          this.#focusIndex = this.#options.findIndex((o) => String(o.value) === this.#value);
          this.requestRender();
        },
        { signal: this.signal },
      );
      trigger.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape' && this.#open) {
            event.preventDefault();
            this.#open = false;
            this.requestRender();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!this.#open) this.#open = true;
            this.#focusIndex = Math.min(this.#options.length - 1, this.#focusIndex + 1);
            this.requestRender();
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (!this.#open) this.#open = true;
            this.#focusIndex = Math.max(0, this.#focusIndex - 1);
            this.requestRender();
          } else if (event.key === 'Enter' && this.#open && this.#focusIndex >= 0) {
            event.preventDefault();
            const opt = this.#options[this.#focusIndex];
            if (opt) this.#selectOption(opt.value);
          }
        },
        { signal: this.signal },
      );
    }

    for (const btn of this.$$('.opt')) {
      btn.addEventListener(
        'click',
        () => this.#selectOption(btn.dataset.value ?? ''),
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-select', YukilogSelect);
