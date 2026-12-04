/** <yukilog-checkbox label="..." checked disabled> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const STYLES = `
:host {
  display: inline-flex;
}
.wrap {
  display: inline-flex;
  align-items: center;
  gap: var(--yk-space-2);
  cursor: pointer;
  user-select: none;
  font-size: var(--yk-text-sm);
  color: var(--yk-color-ink);
}
.wrap.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1.5px solid var(--yk-color-border-strong);
  border-radius: 5px;
  background: var(--yk-color-surface);
  color: #ffffff;
  cursor: inherit;
  transition: background var(--yk-dur-fast) var(--yk-ease-out), border-color var(--yk-dur-fast) var(--yk-ease-out);
}
.box[aria-checked='true'] {
  border-color: var(--yk-color-primary-strong);
  background: var(--yk-color-primary-strong);
}
`;

export class YukilogCheckbox extends YukilogElement {
  static styles = [STYLES];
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
