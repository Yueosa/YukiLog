/**
 * <yukilog-modal title="..." size="sm|md|lg|xl" layer="overlay|dialog" open>：
 * 默认采用统一设计 Token 层级（layer="overlay"，基于 --yk-z-modal），
 * 确保全站灯箱（--yk-z-lightbox）、Toast（--yk-z-toast）、Tooltip 与自定义光标严格按阶梯叠放，
 * 并内置多弹窗 LIFO 栈序、顶层 ESC 拦截与背景防滚动锁；仅在显式声明 layer="dialog" 时启用原生 Top Layer <dialog>。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./modal.css', import.meta.url));
const openOverlayStack = [];
let savedDocOverflow = '';

function syncOverlayStackOffsets() {
  for (let i = 0; i < openOverlayStack.length; i += 1) {
    const inst = openOverlayStack[i];
    const overlay = inst.shadowRoot?.querySelector('.overlay');
    if (overlay) {
      overlay.style.setProperty('--modal-stack-offset', String(Math.min(40, i)));
    }
  }
}

function registerOverlayModal(instance) {
  const wasEmpty = openOverlayStack.length === 0;
  const idx = openOverlayStack.indexOf(instance);
  if (idx >= 0) openOverlayStack.splice(idx, 1);
  openOverlayStack.push(instance);
  if (wasEmpty) {
    savedDocOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
  }
  syncOverlayStackOffsets();
}

function unregisterOverlayModal(instance) {
  const idx = openOverlayStack.indexOf(instance);
  if (idx < 0) return;
  openOverlayStack.splice(idx, 1);
  syncOverlayStackOffsets();
  if (openOverlayStack.length === 0) {
    document.documentElement.style.overflow = savedDocOverflow;
    savedDocOverflow = '';
  }
}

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
    return this.getAttribute('layer') === 'dialog' ? 'dialog' : 'overlay';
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
        if (event.defaultPrevented) return;
        if (
          event.key === 'Escape' &&
          this.layer === 'overlay' &&
          this.open &&
          openOverlayStack[openOverlayStack.length - 1] === this
        ) {
          event.preventDefault();
          this.close();
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    unregisterOverlayModal(this);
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
      if (this.open) {
        registerOverlayModal(this);
        if (panel && !this.contains(document.activeElement) && !this.shadowRoot.contains(document.activeElement)) {
          panel.focus({ preventScroll: true });
        }
      } else {
        unregisterOverlayModal(this);
      }
      return;
    }

    unregisterOverlayModal(this);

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
