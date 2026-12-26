/**
 * <yukilog-admin-list-page summary="..." page="1" total-pages="1" scope="...">：
 * 管理端统一列表页弹性外壳（100% 高度自适应列布局，替代各页重复的 calc(100dvh - 94px)）。
 * - 插槽：slot="head"（页头/标签行）、slot="toolbar"（筛选控制条，自带 z-index: 6）、
 *   默认插槽（弹性主体列表/网格）、slot="footer"（自定义底栏，未提供时自动启用内置三栏分页条）；
 * - 内置分页条复用 <yukilog-pager>，点击页码向上冒泡 page-change（detail: { page }）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import '../../shared/components/pager.js';

const sheet = await loadStyleSheet(new URL('./list-page.css', import.meta.url));

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim().length > 0),
  );
}

export class YukilogAdminListPage extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['summary', 'page', 'total-pages', 'scope'];

  #mounted = false;
  #bound = false;
  #summary = '';
  #page = 1;
  #totalPages = 1;
  #scope = 'admin-list';
  #hasCustomFooter = false;

  get summary() {
    return this.#summary;
  }
  set summary(val) {
    this.#summary = String(val ?? '');
    this.#syncFooter();
  }

  get page() {
    return this.#page;
  }
  set page(val) {
    this.#page = Math.max(1, Number(val) || 1);
    this.#syncFooter();
  }

  get totalPages() {
    return this.#totalPages;
  }
  set totalPages(val) {
    this.#totalPages = Math.max(1, Number(val) || 1);
    this.#syncFooter();
  }

  get scope() {
    return this.#scope;
  }
  set scope(val) {
    this.#scope = String(val || 'admin-list');
    this.#syncFooter();
  }

  onConnect() {
    if (this.hasAttribute('summary')) this.#summary = this.getAttribute('summary') || '';
    if (this.hasAttribute('page')) this.#page = Math.max(1, Number(this.getAttribute('page')) || 1);
    if (this.hasAttribute('total-pages')) {
      this.#totalPages = Math.max(1, Number(this.getAttribute('total-pages')) || 1);
    }
    if (this.hasAttribute('scope')) this.#scope = this.getAttribute('scope') || 'admin-list';
  }

  onDisconnect() {
    this.#bound = false;
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    switch (name) {
      case 'summary':
        this.#summary = nextVal ?? '';
        this.#syncFooter();
        return;
      case 'page':
        this.#page = Math.max(1, Number(nextVal) || 1);
        this.#syncFooter();
        return;
      case 'total-pages':
        this.#totalPages = Math.max(1, Number(nextVal) || 1);
        this.#syncFooter();
        return;
      case 'scope':
        this.#scope = nextVal || 'admin-list';
        this.#syncFooter();
        return;
      default:
        super.attributeChangedCallback(name, _oldVal, nextVal);
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="list-head is-empty" id="head-wrap">
        <slot name="head"></slot>
      </div>
      <div class="list-toolbar is-empty" id="toolbar-wrap">
        <slot name="toolbar"></slot>
      </div>
      <div class="stage-body">
        <slot></slot>
      </div>
      <div class="list-footer is-empty" id="footer-wrap">
        <slot name="footer"></slot>
        <div class="showcase-foot is-hidden" id="builtin-foot">
          <span class="foot-count" id="foot-count"></span>
          <yukilog-pager class="foot-pager" id="foot-pager" page="1" total-pages="1" scope="admin-list"></yukilog-pager>
          <span class="foot-spacer" aria-hidden="true"></span>
        </div>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('slot[name="head"]')?.addEventListener('slotchange', () => this.#syncSlotWrappers(), opts);
      this.$('slot[name="toolbar"]')?.addEventListener('slotchange', () => this.#syncSlotWrappers(), opts);
      this.$('slot[name="footer"]')?.addEventListener('slotchange', () => this.#syncSlotWrappers(), opts);
    }
    this.#syncSlotWrappers();
  }

  #syncSlotWrappers() {
    if (!this.#mounted) return;
    const headWrap = this.$('#head-wrap');
    const toolbarWrap = this.$('#toolbar-wrap');
    headWrap?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="head"]')));
    toolbarWrap?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="toolbar"]')));
    this.#hasCustomFooter = hasAssignedContent(this.$('slot[name="footer"]'));
    this.#syncFooter();
  }

  #syncFooter() {
    if (!this.#mounted) return;
    const footerWrap = this.$('#footer-wrap');
    const builtinFoot = this.$('#builtin-foot');
    const countEl = this.$('#foot-count');
    const pager = this.$('#foot-pager');
    if (!footerWrap || !builtinFoot) return;

    if (this.#hasCustomFooter) {
      builtinFoot.classList.add('is-hidden');
      footerWrap.classList.remove('is-empty');
      return;
    }

    const showBuiltin = Boolean(this.#summary) || this.#totalPages > 1;
    builtinFoot.classList.toggle('is-hidden', !showBuiltin);
    footerWrap.classList.toggle('is-empty', !showBuiltin);
    if (!showBuiltin) return;

    if (countEl) countEl.textContent = this.#summary;
    if (pager) {
      pager.setAttribute('scope', this.#scope);
      pager.setAttribute('page', String(this.#page));
      pager.setAttribute('total-pages', String(this.#totalPages));
      pager.classList.toggle('is-hidden', this.#totalPages <= 1);
    }
  }
}

defineElement('yukilog-admin-list-page', YukilogAdminListPage);
