/** <yukilog-textarea label placeholder value rows maxlength hint> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const STYLES = `
:host {
  display: block;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--yk-space-2);
}
.label {
  font-size: var(--yk-text-sm);
  font-weight: 600;
  color: var(--yk-color-ink);
}
.counter {
  font-family: var(--yk-font-mono);
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-faint);
}
.control {
  width: 100%;
  padding: var(--yk-space-2) var(--yk-space-3);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  font: inherit;
  font-size: var(--yk-text-md);
  line-height: var(--yk-leading-normal);
  resize: vertical;
  outline: none;
  transition: border-color var(--yk-dur-fast) var(--yk-ease-out), box-shadow var(--yk-dur-fast) var(--yk-ease-out);
}
.control::placeholder {
  color: var(--yk-color-ink-faint);
}
.control:hover:not(:disabled) {
  border-color: var(--yk-color-border-strong);
}
.control:focus {
  border-color: var(--yk-color-primary-strong);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-primary) 24%, transparent);
}
.hint {
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
}
`;

export class YukilogTextarea extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['label', 'placeholder', 'value', 'rows', 'maxlength', 'hint', 'disabled', 'required'];

  #value = '';

  get value() {
    const el = this.$('textarea');
    return el ? el.value : this.#value;
  }
  set value(next) {
    this.#value = String(next ?? '');
    const el = this.$('textarea');
    if (el && el.value !== this.#value) el.value = this.#value;
    this.#updateCounter();
  }

  onConnect() {
    if (this.hasAttribute('value')) this.#value = this.getAttribute('value') ?? '';
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'value') {
      this.value = next ?? '';
      return;
    }
    super.attributeChangedCallback();
  }

  #updateCounter() {
    const counter = this.$('.counter');
    const max = this.getAttribute('maxlength');
    if (counter && max) counter.textContent = `${this.value.length}/${max}`;
  }

  template() {
    const label = this.getAttribute('label') || '';
    const placeholder = this.getAttribute('placeholder') || '';
    const rows = this.getAttribute('rows') || '4';
    const maxlength = this.getAttribute('maxlength') || '';
    const hint = this.getAttribute('hint') || '';
    const disabled = this.hasAttribute('disabled');
    const required = this.hasAttribute('required');

    return html`
      <label class="field">
        ${label || maxlength
          ? html`<span class="head">
              ${label ? html`<span class="label">${label}</span>` : html`<span></span>`}
              ${maxlength ? html`<span class="counter">${this.#value.length}/${maxlength}</span>` : ''}
            </span>`
          : ''}
        <textarea
          class="control"
          rows="${rows}"
          placeholder="${placeholder}"
          ${maxlength ? html`maxlength="${maxlength}"` : ''}
          ${disabled ? 'disabled' : ''}
          ${required ? 'required' : ''}
        ></textarea>
        ${hint ? html`<span class="hint">${hint}</span>` : ''}
      </label>
    `;
  }

  onRendered() {
    const el = this.$('textarea');
    if (!el) return;
    el.value = this.#value;
    el.addEventListener(
      'input',
      () => {
        this.#value = el.value;
        this.#updateCounter();
        this.emit('input', { value: this.#value });
      },
      { signal: this.signal },
    );
    el.addEventListener(
      'change',
      () => {
        this.#value = el.value;
        this.emit('change', { value: this.#value });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-textarea', YukilogTextarea);
