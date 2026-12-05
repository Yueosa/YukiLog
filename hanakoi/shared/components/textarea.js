/** <yukilog-textarea label placeholder value rows maxlength hint> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./textarea.css', import.meta.url));

export class YukilogTextarea extends YukilogElement {
  static styles = [sheet];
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
      (event) => {
        event.stopPropagation();
        this.#value = el.value;
        this.#updateCounter();
        this.emit('input', { value: this.#value });
      },
      { signal: this.signal },
    );
    el.addEventListener(
      'change',
      (event) => {
        event.stopPropagation();
        this.#value = el.value;
        this.emit('change', { value: this.#value });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-textarea', YukilogTextarea);
