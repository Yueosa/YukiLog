/** <yukilog-toggle label="..." hint="..." checked disabled> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const STYLES = `
:host {
  display: inline-flex;
}
.row {
  display: inline-flex;
  align-items: center;
  gap: var(--yk-space-3);
  cursor: pointer;
  user-select: none;
}
.row.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.switch {
  position: relative;
  width: 40px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--yk-radius-pill);
  background: var(--yk-color-border-strong);
  cursor: inherit;
  flex: none;
  transition: background var(--yk-dur-fast) var(--yk-ease-out);
}
.switch[aria-checked='true'] {
  background: var(--yk-color-primary-strong);
}
.thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: var(--yk-shadow-xs);
  transition: transform var(--yk-dur-fast) var(--yk-ease-spring);
}
.switch[aria-checked='true'] .thumb {
  transform: translateX(18px);
}
.copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.label {
  font-size: var(--yk-text-sm);
  font-weight: 600;
  color: var(--yk-color-ink);
}
.hint {
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
}
`;

export class YukilogToggle extends YukilogElement {
  static styles = [STYLES];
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
