/**
 * <yukilog-filter-bar compact>：
 * 管理端统一的毛玻璃筛选工具栏胶囊。
 * - 插槽：slot="start"（搜索框）、默认插槽（分段/下拉筛选）、slot="end"（右对齐主操作与重置按钮）；
 * - 空插槽自动隐藏，避免产生多余间距。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';

const sheet = await loadStyleSheet(new URL('./filter-bar.css', import.meta.url));

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim().length > 0),
  );
}

export class YukilogFilterBar extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['compact'];

  #mounted = false;
  #bound = false;

  get compact() {
    return this.hasAttribute('compact');
  }
  set compact(val) {
    this.toggleAttribute('compact', Boolean(val));
  }

  onDisconnect() {
    this.#bound = false;
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="filter-bar" role="region">
        <div class="bar-start is-empty" id="bar-start"><slot name="start"></slot></div>
        <div class="bar-main is-empty" id="bar-main"><slot></slot></div>
        <div class="bar-end is-empty" id="bar-end"><slot name="end"></slot></div>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('slot[name="start"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('#bar-main slot')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('slot[name="end"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
    }
    this.#syncSlots();
  }

  #syncSlots() {
    if (!this.#mounted) return;
    this.$('#bar-start')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="start"]')));
    this.$('#bar-main')?.classList.toggle('is-empty', !hasAssignedContent(this.$('#bar-main slot')));
    this.$('#bar-end')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="end"]')));
  }
}

defineElement('yukilog-filter-bar', YukilogFilterBar);
