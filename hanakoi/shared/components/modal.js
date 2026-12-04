/** <yukilog-modal title="..." size="sm|md|lg|xl" open>：基于原生 <dialog> 的无障碍弹窗。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./modal.css', import.meta.url));

export class YukilogModal extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['title', 'size', 'open'];

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
  }

  close() {
    this.open = false;
    this.emit('close');
  }

  template() {
    const title = this.getAttribute('title') || '';
    const size = this.getAttribute('size') || 'md';
    return html`
      <dialog class="size-${size}">
        <header class="head">
          <h3 class="title">${title}</h3>
          <button class="close" type="button" aria-label="${COMMON_COPY.actions.close}">
            <yukilog-icon name="close" size="18"></yukilog-icon>
          </button>
        </header>
        <div class="body"><slot></slot></div>
        <footer class="foot"><slot name="footer"></slot></footer>
      </dialog>
    `;
  }

  onRendered() {
    const dialog = this.$('dialog');
    if (!dialog) return;
    if (this.open && !dialog.open) {
      dialog.showModal();
    } else if (!this.open && dialog.open) {
      dialog.close();
    }

    this.$('.close')?.addEventListener('click', () => this.close(), { signal: this.signal });
    dialog.addEventListener(
      'cancel',
      (event) => {
        event.preventDefault();
        this.close();
      },
      { signal: this.signal },
    );
    dialog.addEventListener(
      'click',
      (event) => {
        if (event.target === dialog) this.close();
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-modal', YukilogModal);
