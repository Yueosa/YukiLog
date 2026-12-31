/** <yukilog-pager page="1" total-pages="3" scope="...">：全站共享带弹簧滑块的毛玻璃翻页胶囊（派发 page-change）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { syncPillThumb } from '../core/motion.js';
import { COMMON_COPY } from '../copy/common.js';

const sheet = await loadStyleSheet(new URL('./pager.css', import.meta.url));

export class YukilogPager extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['page', 'total-pages', 'scope'];

  template() {
    const page = Math.max(1, Number(this.getAttribute('page')) || 1);
    const total = Math.max(1, Number(this.getAttribute('total-pages')) || 1);
    if (total <= 1) return '';

    const winStart = Math.max(1, Math.min(page - 2, total - 4));
    const winEnd = Math.min(total, winStart + 4);
    const nums = Array.from({ length: winEnd - winStart + 1 }, (_, i) => winStart + i);

    return html`
      <nav class="pager" aria-label="${COMMON_COPY.nav.paginationAria}">
        <span class="yk-pill-thumb" aria-hidden="true"></span>
        <button type="button" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>
          <yukilog-icon name="chevron-left" size="14"></yukilog-icon>
          <span>${COMMON_COPY.actions.prev}</span>
        </button>

        ${winStart > 1
          ? html`<button type="button" class="num" data-page="1">1</button>${winStart > 2 ? html`<span class="gap">…</span>` : ''}`
          : ''}

        ${nums.map(
          (n) => html`<button type="button" class="num ${n === page ? 'cur' : ''}" data-page="${n}" aria-current="${n === page ? 'page' : 'false'}">${n}</button>`,
        )}

        ${winEnd < total
          ? html`${winEnd < total - 1 ? html`<span class="gap">…</span>` : ''}<button type="button" class="num" data-page="${total}">${total}</button>`
          : ''}

        <span class="mobile-pos">${page} / ${total}</span>

        <button type="button" data-page="${page + 1}" ${page >= total ? 'disabled' : ''}>
          <span>${COMMON_COPY.actions.next}</span>
          <yukilog-icon name="chevron-right" size="14"></yukilog-icon>
        </button>
      </nav>
    `;
  }

  onRendered() {
    const key = `pager:${this.getAttribute('scope') || 'default'}`;
    requestAnimationFrame(() => {
      syncPillThumb(this.$('.pager'), this.$('button.cur'), key);
    });

    for (const btn of this.$$('button[data-page]')) {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        this.emit('page-change', { page: Number(btn.dataset.page) });
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-pager', YukilogPager);
