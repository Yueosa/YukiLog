/**
 * <yukilog-drawer open title="..." placement="bottom|right">：
 * 移动端与窄屏通用的底部上滑抽屉 / 右侧滑入抽屉（毛玻璃遮罩、丝滑进出动画、ESC 与点击遮罩关闭）。
 * - 插槽：默认插槽（主体内容）、slot="header-actions"（顶栏右侧补充操作）、slot="footer"（底栏操作区）；
 * - 事件：关闭时派发 close 事件。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { isImageViewerOpen } from './image-viewer.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./drawer.css', import.meta.url));

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim().length > 0),
  );
}

export class YukilogDrawer extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['open', 'title', 'heading', 'placement', 'aria-label'];

  #mounted = false;
  #bound = false;
  #title = '';
  #wasOpen = false;
  #prevFocus = null;

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
  }

  get heading() {
    return this.#title;
  }
  set heading(val) {
    this.#title = String(val ?? '');
    this.#sync();
  }

  get placement() {
    return this.getAttribute('placement') === 'right' ? 'right' : 'bottom';
  }
  set placement(val) {
    const normalized = val === 'right' ? 'right' : 'bottom';
    this.setAttribute('placement', normalized);
  }

  get bodyElement() {
    return this.$('.drawer-body');
  }

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      // 清除原生 title 属性，避免整个抽屉区域悬停弹出浏览器灰色默认 tooltip
      this.removeAttribute('title');
    }

    window.addEventListener(
      'keydown',
      (event) => {
        if (!this.open || event.key !== 'Escape' || event.defaultPrevented) return;
        if (
          isImageViewerOpen() ||
          document.querySelector(
            'yukilog-modal[open], yukilog-confirm-modal[open], yukilog-dispatch-modal[open]',
          )
        ) {
          return;
        }
        event.preventDefault();
        this.close();
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#bound = false;
    this.#wasOpen = false;
    this.#prevFocus = null;
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    if (name === 'title' || name === 'heading') {
      if (nextVal !== null) {
        this.#title = nextVal;
        if (name === 'title') this.removeAttribute('title');
        this.#sync();
      }
      return;
    }
    if (name === 'open' || name === 'placement' || name === 'aria-label') {
      this.#sync();
      return;
    }
    super.attributeChangedCallback(name, _oldVal, nextVal);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="drawer-root placement-bottom" id="drawer-root" role="dialog" aria-modal="true" aria-hidden="true">
        <div class="drawer-backdrop" id="drawer-backdrop"></div>
        <section class="drawer-panel" id="drawer-panel" tabindex="-1">
          <div class="drawer-handle" aria-hidden="true"><span></span></div>
          <header class="drawer-head">
            <h3 class="drawer-title" id="drawer-title"></h3>
            <div class="drawer-head-ops">
              <slot name="header-actions"></slot>
              <button class="drawer-close" id="drawer-close" type="button" aria-label="${COMMON_COPY.actions.close}">
                <yukilog-icon name="close" size="18"></yukilog-icon>
              </button>
            </div>
          </header>
          <div class="drawer-body"><slot></slot></div>
          <footer class="drawer-foot is-empty" id="drawer-foot"><slot name="footer"></slot></footer>
        </section>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('#drawer-backdrop')?.addEventListener('click', () => this.close(), opts);
      this.$('#drawer-close')?.addEventListener('click', () => this.close(), opts);
      const footerSlot = this.$('slot[name="footer"]');
      footerSlot?.addEventListener('slotchange', () => this.#syncFooterVisibility(), opts);
    }
    this.#syncFooterVisibility();
    this.#sync();
  }

  #syncFooterVisibility() {
    const foot = this.$('#drawer-foot');
    const slot = this.$('slot[name="footer"]');
    if (!foot || !slot) return;
    foot.classList.toggle('is-empty', !hasAssignedContent(slot));
  }

  #sync() {
    if (!this.#mounted) return;
    const root = this.$('#drawer-root');
    const panel = this.$('#drawer-panel');
    const titleEl = this.$('#drawer-title');
    if (!root || !panel) return;

    const place = this.placement;
    root.classList.toggle('placement-bottom', place === 'bottom');
    root.classList.toggle('placement-right', place === 'right');

    if (titleEl) titleEl.textContent = this.#title;
    const label = this.getAttribute('aria-label') || this.#title || COMMON_COPY.drawer.defaultAria;
    root.setAttribute('aria-label', label);

    const isOpen = this.open;
    root.classList.toggle('is-open', isOpen);
    root.setAttribute('aria-hidden', isOpen ? 'false' : 'true');

    if (isOpen && !this.#wasOpen) {
      this.#wasOpen = true;
      this.#prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => {
        if (this.open) panel.focus({ preventScroll: true });
      });
    } else if (!isOpen && this.#wasOpen) {
      this.#wasOpen = false;
      const prev = this.#prevFocus;
      this.#prevFocus = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }
  }
}

defineElement('yukilog-drawer', YukilogDrawer);
