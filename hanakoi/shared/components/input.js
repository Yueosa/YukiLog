/** <yukilog-input label type placeholder value maxlength hint error required> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./input.css', import.meta.url));

export class YukilogInput extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'type', 'placeholder', 'value', 'name', 'maxlength', 'hint', 'error', 'disabled', 'required', 'autocomplete'];

  #value = '';

  get value() {
    const el = this.$('input');
    return el ? el.value : this.#value;
  }
  set value(next) {
    this.#value = String(next ?? '');
    const el = this.$('input');
    if (el && el.value !== this.#value) el.value = this.#value;
    this.#updateCounter();
  }

  focus() {
    this.$('input')?.focus();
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
    const type = this.getAttribute('type') || 'text';
    const placeholder = this.getAttribute('placeholder') || '';
    const name = this.getAttribute('name') || '';
    const maxlength = this.getAttribute('maxlength') || '';
    const hint = this.getAttribute('hint') || '';
    const error = this.getAttribute('error') || '';
    const autocomplete = this.getAttribute('autocomplete') || '';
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
        <input
          class="control ${error ? 'has-error' : ''}"
          type="${type}"
          name="${name}"
          placeholder="${placeholder}"
          ${maxlength ? html`maxlength="${maxlength}"` : ''}
          ${autocomplete ? html`autocomplete="${autocomplete}"` : ''}
          ${disabled ? 'disabled' : ''}
          ${required ? 'required' : ''}
        >
        ${error ? html`<span class="error">${error}</span>` : hint ? html`<span class="hint">${hint}</span>` : ''}
      </label>
    `;
  }

  onRendered() {
    const input = this.$('input');
    if (!input) return;
    input.value = this.#value;
    input.addEventListener(
      'input',
      (event) => {
        event.stopPropagation();
        this.#value = input.value;
        this.#updateCounter();
        this.emit('input', { value: this.#value });
      },
      { signal: this.signal },
    );
    input.addEventListener(
      'change',
      (event) => {
        event.stopPropagation();
        this.#value = input.value;
        this.emit('change', { value: this.#value });
      },
      { signal: this.signal },
    );
    input.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter' && this.closest('form')) {
          const form = this.closest('form');
          if (form && !event.isComposing) form.requestSubmit();
        }
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-input', YukilogInput);
