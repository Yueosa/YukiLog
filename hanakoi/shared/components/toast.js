/** <yukilog-toast-host> 与全局 toast.info / toast.success / toast.error 提示 API。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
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

const sheet = await loadStyleSheet(new URL('./toast.css', import.meta.url));

export class YukilogToastHost extends YukilogElement {
  static styles = [sheet];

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
