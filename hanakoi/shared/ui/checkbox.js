/** <yukilog-checkbox label="..." checked disabled> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./checkbox.css', import.meta.url));

export class YukilogCheckbox extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'checked', 'disabled'];

  get checked() {
    return this.hasAttribute('checked');
  }
  set checked(val) {
    this.toggleAttribute('checked', Boolean(val));
  }

  template() {
    const label = this.getAttribute('label') || '';
    const disabled = this.hasAttribute('disabled');
    return html`
      <div class="wrap ${disabled ? 'is-disabled' : ''}">
        <button
          class="box"
          type="button"
          role="checkbox"
          aria-checked="${this.checked ? 'true' : 'false'}"
          ${disabled ? 'disabled' : ''}
        >
          ${this.checked ? html`<yukilog-icon name="check" size="13"></yukilog-icon>` : ''}
        </button>
        ${label ? html`<span>${label}</span>` : html`<slot></slot>`}
      </div>
    `;
  }

  onRendered() {
    this.$('.wrap')?.addEventListener(
      'click',
      () => {
        if (this.hasAttribute('disabled')) return;
        this.checked = !this.checked;
        this.emit('change', { checked: this.checked });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-checkbox', YukilogCheckbox);
