/** <yukilog-modal title="..." size="sm|md|lg|xl" layer="dialog|overlay" open>：支持原生 <dialog> 与非 Top Layer 固定遮罩层双模式的无障碍弹窗。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./modal.css', import.meta.url));

export class YukilogModal extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['title', 'heading', 'size', 'open', 'layer'];

  #title = '';

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
  }

  get layer() {
    return this.getAttribute('layer') === 'overlay' ? 'overlay' : 'dialog';
  }
  set layer(val) {
    if (val) this.setAttribute('layer', String(val));
    else this.removeAttribute('layer');
  }

  get heading() {
    return this.#title;
  }
  set heading(val) {
    this.#title = String(val ?? '');
    const headingEl = this.$('.title');
    if (headingEl) headingEl.textContent = this.#title;
    else this.requestRender();
  }

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      // 清除宿主 HTML 原生 title 属性，杜绝浏览器在弹窗任意区域弹出丑陋灰色系统 tooltip
      this.removeAttribute('title');
    }

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.layer === 'overlay' && this.open) {
          event.preventDefault();
          this.close();
        }
      },
      { signal: this.signal },
    );
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'title' || name === 'heading') {
      if (next !== null) {
        this.#title = next;
        if (name === 'title') this.removeAttribute('title');
        const headingEl = this.$('.title');
        if (headingEl) headingEl.textContent = this.#title;
        else if (this.isConnected) this.requestRender();
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }

  template() {
    const size = this.getAttribute('size') || 'md';
    const content = html`
      <header class="head">
        <h3 id="yk-modal-title" class="title">${this.#title}</h3>
        <button class="close" type="button" aria-label="${COMMON_COPY.actions.close}">
          <yukilog-icon name="close" size="18"></yukilog-icon>
        </button>
      </header>
      <div class="body"><slot></slot></div>
      <footer class="foot" hidden><slot name="footer"></slot></footer>
    `;

    if (this.layer === 'overlay') {
      return html`
        <div class="overlay${this.open ? ' is-open' : ''}" ${this.open ? '' : 'hidden'}>
          <div
            class="panel size-${size}"
            role="dialog"
            aria-modal="true"
            aria-labelledby="yk-modal-title"
            tabindex="-1"
          >
            ${content}
          </div>
        </div>
      `;
    }

    return html`<dialog class="size-${size}">${content}</dialog>`;
  }

  onRendered() {
    this.$('.close')?.addEventListener('click', () => this.close(), { signal: this.signal });

    const foot = this.$('.foot');
    const footSlot = this.$('slot[name="footer"]');
    if (foot && footSlot) {
      const syncFoot = () => {
        const hasContent = footSlot
          .assignedNodes({ flatten: true })
          .some((node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''));
        foot.hidden = !hasContent;
      };
      syncFoot();
      footSlot.addEventListener('slotchange', syncFoot, { signal: this.signal });
    }

    if (this.layer === 'overlay') {
      const overlay = this.$('.overlay');
      const panel = this.$('.panel');
      overlay?.addEventListener(
        'click',
        (event) => {
          if (event.target === overlay) this.close();
        },
        { signal: this.signal },
      );
      if (this.open && panel && !this.contains(document.activeElement) && !this.shadowRoot.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
      return;
    }

    const dialog = this.$('dialog');
    if (!dialog) return;
    if (this.open && !dialog.open) {
      dialog.showModal();
    } else if (!this.open && dialog.open) {
      dialog.close();
    }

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
