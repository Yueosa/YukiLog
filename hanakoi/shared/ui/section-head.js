/**
 * <yukilog-section-head title="..." subtitle="..." kicker="..." icon="..." compact>：
 * L1 原子分区标题头（公开站与管理端共用）。
 * - 插槽：slot="meta"（标题旁徽标/计数）、slot="actions"（右对齐控件与主操作）；
 * - 自动剥离宿主原生 title 属性以防触发浏览器原生灰色 tooltip（同时支持 heading 别名与 .title 属性读写）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./section-head.css', import.meta.url));

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0),
  );
}

export class YukilogSectionHead extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['title', 'heading', 'subtitle', 'kicker', 'icon', 'compact'];

  #mounted = false;
  #bound = false;
  #title = '';

  get title() {
    return this.#title;
  }
  set title(val) {
    this.#title = String(val ?? '');
    if (this.hasAttribute('title')) this.removeAttribute('title');
    if (this.isConnected) this.#sync();
  }

  get compact() {
    return this.hasAttribute('compact');
  }
  set compact(val) {
    this.toggleAttribute('compact', Boolean(val));
  }

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      this.removeAttribute('title');
    }
  }

  onDisconnect() {
    this.#bound = false;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'title' || name === 'heading') {
      if (next !== null) {
        this.#title = next;
        if (name === 'title') this.removeAttribute('title');
        if (this.isConnected) this.requestRender();
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <header class="section-head">
        <div class="main">
          <span class="emblem is-hidden" id="emblem" aria-hidden="true">
            <yukilog-icon id="icon" size="16"></yukilog-icon>
          </span>
          <div class="copy">
            <p class="kicker is-hidden" id="kicker"></p>
            <div class="title-row">
              <h2 class="title is-hidden" id="title"></h2>
              <span class="meta is-empty" id="meta"><slot name="meta"></slot></span>
            </div>
            <p class="subtitle is-hidden" id="subtitle"></p>
          </div>
        </div>
        <div class="actions is-empty" id="actions"><slot name="actions"></slot></div>
      </header>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('slot[name="meta"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('slot[name="actions"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
    }
    this.#sync();
    this.#syncSlots();
  }

  #sync() {
    if (!this.#mounted) return;
    const icon = this.getAttribute('icon') || '';
    const emblem = this.$('#emblem');
    const iconEl = this.$('#icon');
    if (emblem && iconEl) {
      emblem.classList.toggle('is-hidden', !icon);
      if (icon) {
        const size = this.compact ? '14' : '16';
        if (iconEl.getAttribute('name') !== icon) iconEl.setAttribute('name', icon);
        if (iconEl.getAttribute('size') !== size) iconEl.setAttribute('size', size);
      }
    }

    const kicker = this.getAttribute('kicker') || '';
    const kickerEl = this.$('#kicker');
    if (kickerEl) {
      kickerEl.textContent = kicker;
      kickerEl.classList.toggle('is-hidden', !kicker);
    }

    const titleEl = this.$('#title');
    if (titleEl) {
      titleEl.textContent = this.#title;
      titleEl.classList.toggle('is-hidden', !this.#title);
    }

    const subtitle = this.getAttribute('subtitle') || '';
    const subtitleEl = this.$('#subtitle');
    if (subtitleEl) {
      subtitleEl.textContent = subtitle;
      subtitleEl.classList.toggle('is-hidden', !subtitle);
    }
  }

  #syncSlots() {
    if (!this.#mounted) return;
    this.$('#meta')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="meta"]')));
    this.$('#actions')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="actions"]')));
  }
}

defineElement('yukilog-section-head', YukilogSectionHead);
