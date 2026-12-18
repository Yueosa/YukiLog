/** <yukilog-toggle label="..." hint="..." checked disabled> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./toggle.css', import.meta.url));

export class YukilogToggle extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'hint', 'checked', 'disabled'];

  get checked() {
    return this.hasAttribute('checked');
  }
  set checked(val) {
    this.toggleAttribute('checked', Boolean(val));
  }

  template() {
    const label = this.getAttribute('label') || '';
    const hint = this.getAttribute('hint') || '';
    const disabled = this.hasAttribute('disabled');
    return html`
      <div class="row ${disabled ? 'is-disabled' : ''}">
        <button
          class="switch"
          type="button"
          role="switch"
          aria-label="${label}"
          aria-checked="${this.checked ? 'true' : 'false'}"
          ${disabled ? 'disabled' : ''}
        >
          <span class="thumb"></span>
        </button>
        ${label || hint
          ? html`<span class="copy">
              ${label ? html`<span class="label">${label}</span>` : ''}
              ${hint ? html`<span class="hint">${hint}</span>` : ''}
            </span>`
          : ''}
      </div>
    `;
  }

  onRendered() {
    const toggle = () => {
      if (this.hasAttribute('disabled')) return;
      this.checked = !this.checked;
      this.emit('change', { checked: this.checked });
    };
    this.$('.row')?.addEventListener('click', toggle, { signal: this.signal });
  }
}

defineElement('yukilog-toggle', YukilogToggle);
