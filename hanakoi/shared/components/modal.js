/** <yukilog-modal title="..." size="sm|md|lg|xl" open>：基于原生 <dialog> 的无障碍弹窗。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const STYLES = `
:host {
  display: contents;
}
dialog {
  width: min(var(--modal-w, 560px), calc(100vw - 32px));
  max-height: calc(100dvh - 48px);
  padding: 0;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-lg);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  box-shadow: var(--yk-shadow-lg);
  overflow: hidden;
}
dialog::backdrop {
  background: var(--yk-color-backdrop);
  backdrop-filter: blur(4px);
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
.size-sm { --modal-w: 420px; }
.size-md { --modal-w: 560px; }
.size-lg { --modal-w: 760px; }
.size-xl { --modal-w: 980px; }

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  padding: var(--yk-space-4) var(--yk-space-5);
  border-bottom: 1px solid var(--yk-color-border);
}
.title {
  margin: 0;
  font-size: var(--yk-text-lg);
  font-weight: 700;
}
.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--yk-radius-sm);
  background: transparent;
  color: var(--yk-color-ink-muted);
  cursor: pointer;
}
.close:hover {
  background: var(--yk-color-surface-muted);
  color: var(--yk-color-ink);
}
.body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--yk-space-5);
}
.foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--yk-space-2);
  padding: var(--yk-space-3) var(--yk-space-5);
  border-top: 1px solid var(--yk-color-border);
  background: var(--yk-color-surface-subtle);
}
.foot:empty {
  display: none;
}
`;

export class YukilogModal extends YukilogElement {
  static styles = [STYLES];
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
