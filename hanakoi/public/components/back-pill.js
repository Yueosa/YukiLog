/**
 * <yukilog-back-pill fallback="/articles" fallback-label="返回文章列表">
 * 全站唯一来源感知返回胶囊组件（严格基于 Design Tokens，免疫父 flex 拉伸）。
 * 自动消费 nav-state.js 显示真实来源页面并无损恢复其筛选条件与滚动高度。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { getBackLabel } from '../../shared/core/nav-state.js';
import { navigateBackOr } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./back-pill.css', import.meta.url));

export class YukilogBackPill extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['fallback', 'fallback-label', 'tone'];

  template() {
    const fallbackLabel = this.getAttribute('fallback-label') || PUBLIC_COPY.articles.backToList;
    const label = getBackLabel(fallbackLabel);
    return html`
      <button type="button" class="back-btn" id="btn">
        <yukilog-icon name="chevron-left" size="14"></yukilog-icon>
        <span>${label}</span>
      </button>
    `;
  }

  onRendered() {
    const fallback = this.getAttribute('fallback') || '/articles';
    this.$('#btn')?.addEventListener(
      'click',
      () => navigateBackOr(fallback),
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-back-pill', YukilogBackPill);
