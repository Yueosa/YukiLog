/** <yukilog-select>：完全自定义样式下拉选择器，彻底取代浏览器原生 <select> 外观。
 * 支持通过 `.options = [{ value, label, meta? }]` 或子 `<option>` 声明选项，支持键盘上下/Home/End/Enter/Space/ESC 且全程保持焦点不丢。 */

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
  #activeIndex = -1;

  get options() {
    return this.#options;
  }
  set options(list) {
    this.#options = Array.isArray(list) ? list : [];
    this.#activeIndex = -1;
    this.requestRender();
  }

  get value() {
    return this.#value;
  }
  set value(next) {
    this.#value = String(next ?? '');
    if (this.$('.trigger')) this.#syncSelectedState();
    else this.requestRender();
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
          this.#closeMenu({ restoreFocus: false });
        }
      },
      { signal: this.signal },
    );
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'value') {
      this.#value = next ?? '';
      if (this.$('.trigger')) this.#syncSelectedState();
      else this.requestRender();
      return;
    }
    if (name === 'disabled' && next !== null) {
      this.#open = false;
      this.#activeIndex = -1;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #syncOpenState() {
    const trigger = this.$('.trigger');
    const menu = this.$('.menu');
    if (!trigger || !menu) return;
    trigger.setAttribute('aria-expanded', this.#open ? 'true' : 'false');
    menu.hidden = !this.#open;
    if (!this.#open) trigger.removeAttribute('aria-activedescendant');
  }

  #syncActiveOption({ scroll = true } = {}) {
    const trigger = this.$('.trigger');
    const opts = this.$$('.opt');
    let activeBtn = null;
    opts.forEach((btn, idx) => {
      const isActive = this.#open && idx === this.#activeIndex;
      btn.classList.toggle('active', isActive);
      if (isActive) activeBtn = btn;
    });
    if (trigger) {
      if (activeBtn) trigger.setAttribute('aria-activedescendant', activeBtn.id);
      else trigger.removeAttribute('aria-activedescendant');
    }
    if (scroll && activeBtn) {
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }

  #syncSelectedState() {
    const placeholder = this.getAttribute('placeholder') || COMMON_COPY.picker.selectPlaceholder;
    const selected = this.#options.find((opt) => String(opt.value) === this.#value);
    const textEl = this.$('.text');
    if (textEl) {
      textEl.textContent = selected ? selected.label : placeholder;
      textEl.classList.toggle('is-placeholder', !selected);
    }
    for (const btn of this.$$('.opt')) {
      const isSelected = (btn.dataset.value ?? '') === this.#value;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    }
  }

  #openMenu(initialIndex) {
    if (this.hasAttribute('disabled') || !this.#options.length) return;
    this.#open = true;
    if (typeof initialIndex === 'number') {
      this.#activeIndex = Math.max(0, Math.min(this.#options.length - 1, initialIndex));
    } else {
      const selIdx = this.#options.findIndex((o) => String(o.value) === this.#value);
      this.#activeIndex = selIdx >= 0 ? selIdx : 0;
    }
    this.#syncOpenState();
    this.#syncActiveOption({ scroll: true });
  }

  #closeMenu({ restoreFocus = false } = {}) {
    if (!this.#open) return;
    this.#open = false;
    this.#activeIndex = -1;
    this.#syncOpenState();
    this.#syncActiveOption({ scroll: false });
    if (restoreFocus) this.$('.trigger')?.focus();
  }

  #setActiveIndex(nextIndex) {
    if (!this.#options.length) return;
    this.#activeIndex = Math.max(0, Math.min(this.#options.length - 1, nextIndex));
    this.#syncActiveOption({ scroll: true });
  }

  #selectOption(val, { restoreFocus = true } = {}) {
    this.#value = String(val);
    this.#open = false;
    this.#activeIndex = -1;
    this.#syncSelectedState();
    this.#syncOpenState();
    this.#syncActiveOption({ scroll: false });
    if (restoreFocus) this.$('.trigger')?.focus();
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
            aria-controls="yk-select-menu"
            aria-expanded="${this.#open ? 'true' : 'false'}"
            ${disabled ? 'disabled' : ''}
          >
            <span class="text ${selected ? '' : 'is-placeholder'}">
              ${selected ? selected.label : placeholder}
            </span>
            <yukilog-icon class="chevron" name="chevron-down" size="15"></yukilog-icon>
          </button>
          <div id="yk-select-menu" class="menu" role="listbox" ${this.#open ? '' : 'hidden'}>
            ${this.#options.map((opt, idx) => {
              const isSelected = String(opt.value) === this.#value;
              const isActive = this.#open && idx === this.#activeIndex;
              return html`
                <button
                  id="yk-opt-${idx}"
                  class="opt ${isSelected ? 'is-selected' : ''} ${isActive ? 'active' : ''}"
                  type="button"
                  tabindex="-1"
                  role="option"
                  aria-selected="${isSelected ? 'true' : 'false'}"
                  data-value="${opt.value}"
                  data-index="${idx}"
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
    if (this.#open) this.#syncActiveOption({ scroll: false });

    const trigger = this.$('.trigger');
    if (trigger) {
      trigger.addEventListener(
        'click',
        () => {
          if (this.#open) this.#closeMenu();
          else this.#openMenu();
        },
        { signal: this.signal },
      );
      trigger.addEventListener(
        'keydown',
        (event) => {
          if (this.hasAttribute('disabled')) return;
          switch (event.key) {
            case 'ArrowDown': {
              event.preventDefault();
              if (!this.#open) {
                const selIdx = this.#options.findIndex((o) => String(o.value) === this.#value);
                this.#openMenu(selIdx >= 0 ? selIdx : 0);
              } else {
                const next = this.#activeIndex < 0 ? 0 : Math.min(this.#options.length - 1, this.#activeIndex + 1);
                this.#setActiveIndex(next);
              }
              break;
            }
            case 'ArrowUp': {
              event.preventDefault();
              if (!this.#open) {
                const selIdx = this.#options.findIndex((o) => String(o.value) === this.#value);
                this.#openMenu(selIdx >= 0 ? selIdx : this.#options.length - 1);
              } else {
                const next = this.#activeIndex < 0 ? this.#options.length - 1 : Math.max(0, this.#activeIndex - 1);
                this.#setActiveIndex(next);
              }
              break;
            }
            case 'Home': {
              event.preventDefault();
              if (!this.#open) this.#openMenu(0);
              else this.#setActiveIndex(0);
              break;
            }
            case 'End': {
              event.preventDefault();
              if (!this.#open) this.#openMenu(this.#options.length - 1);
              else this.#setActiveIndex(this.#options.length - 1);
              break;
            }
            case 'Enter':
            case ' ':
            case 'Spacebar': {
              event.preventDefault();
              if (this.#open) {
                const opt = this.#activeIndex >= 0 ? this.#options[this.#activeIndex] : null;
                if (opt) this.#selectOption(opt.value, { restoreFocus: true });
                else this.#closeMenu({ restoreFocus: true });
              } else {
                this.#openMenu();
              }
              break;
            }
            case 'Escape': {
              if (this.#open) {
                event.preventDefault();
                event.stopPropagation();
                this.#closeMenu({ restoreFocus: true });
              }
              break;
            }
            case 'Tab': {
              if (this.#open) this.#closeMenu({ restoreFocus: false });
              break;
            }
            default:
              break;
          }
        },
        { signal: this.signal },
      );
    }

    for (const btn of this.$$('.opt')) {
      btn.addEventListener(
        'mousedown',
        (event) => {
          event.preventDefault();
        },
        { signal: this.signal },
      );
      btn.addEventListener(
        'pointerenter',
        () => {
          const idx = Number(btn.dataset.index);
          if (Number.isInteger(idx) && idx !== this.#activeIndex) {
            this.#activeIndex = idx;
            this.#syncActiveOption({ scroll: false });
          }
        },
        { signal: this.signal },
      );
      btn.addEventListener(
        'click',
        () => this.#selectOption(btn.dataset.value ?? '', { restoreFocus: true }),
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-select', YukilogSelect);
