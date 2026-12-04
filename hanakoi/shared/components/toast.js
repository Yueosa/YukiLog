/** <yukilog-toast-host> 与全局 toast.info / toast.success / toast.error 提示 API。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const TOAST_EVENT = 'yukilog:toast';

export const toast = Object.freeze({
  show(message, tone = 'info', duration = 3200) {
    window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message, tone, duration } }));
  },
  info(message) {
    this.show(message, 'info');
  },
  success(message) {
    this.show(message, 'success');
  },
  error(message) {
    this.show(message, 'danger', 4500);
  },
});

const STYLES = `
:host {
  position: fixed;
  top: var(--yk-space-5);
  right: var(--yk-space-5);
  z-index: var(--yk-z-toast);
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-2);
  pointer-events: none;
  max-width: min(360px, calc(100vw - 32px));
}
.item {
  pointer-events: auto;
  padding: var(--yk-space-3) var(--yk-space-4);
  border-radius: var(--yk-radius-md);
  border: 1px solid var(--yk-color-border);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  font-size: var(--yk-text-sm);
  font-weight: 500;
  box-shadow: var(--yk-shadow-md);
  animation: yk-toast-in var(--yk-dur-normal) var(--yk-ease-out);
}
.tone-success {
  border-color: color-mix(in srgb, var(--yk-color-success) 40%, var(--yk-color-border));
  background: var(--yk-color-success-soft);
  color: var(--yk-color-success);
}
.tone-danger {
  border-color: color-mix(in srgb, var(--yk-color-danger) 40%, var(--yk-color-border));
  background: var(--yk-color-danger-soft);
  color: var(--yk-color-danger);
}
.tone-info {
  border-color: color-mix(in srgb, var(--yk-color-primary) 45%, var(--yk-color-border));
  background: var(--yk-color-surface);
}
@keyframes yk-toast-in {
  from { opacity: 0; transform: translateY(-8px); }
}
`;

export class YukilogToastHost extends YukilogElement {
  static styles = [STYLES];

  #items = [];
  #seq = 0;

  onConnect() {
    window.addEventListener(
      TOAST_EVENT,
      (event) => {
        const { message, tone = 'info', duration = 3200 } = event.detail ?? {};
        if (!message) return;
        const id = ++this.#seq;
        this.#items = [...this.#items, { id, message, tone }];
        this.requestRender();
        setTimeout(() => {
          this.#items = this.#items.filter((item) => item.id !== id);
          this.requestRender();
        }, duration);
      },
      { signal: this.signal },
    );
  }

  template() {
    return html`${this.#items.map(
      (item) => html`<div class="item tone-${item.tone}" role="status">${item.message}</div>`,
    )}`;
  }
}

defineElement('yukilog-toast-host', YukilogToastHost);
