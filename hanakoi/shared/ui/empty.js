/** <yukilog-empty text="..." variant="default|surface"> 与 <yukilog-skeleton lines="3" height="16" variant="list|grid" count="6" cols="3">（样式独立在 empty.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';

const sheet = await loadStyleSheet(new URL('./empty.css', import.meta.url));

export class YukilogEmpty extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['text', 'variant'];

  template() {
    const text = this.getAttribute('text') || COMMON_COPY.status.empty;
    const variant = this.getAttribute('variant') || 'default';
    return html`<div class="box variant-${variant}"><span>${text}</span><slot></slot></div>`;
  }
}

export class YukilogSkeleton extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['lines', 'height', 'variant', 'count', 'cols'];

  template() {
    const variant = this.getAttribute('variant') || 'list';
    if (variant === 'grid') {
      const count = Math.max(1, Math.min(24, Number(this.getAttribute('count')) || 6));
      const colsNum = Number(this.getAttribute('cols'));
      const hasCols = Number.isInteger(colsNum) && colsNum >= 1 && colsNum <= 6;
      const hasHeight = Boolean(this.getAttribute('height'));
      return html`
        <div class="sk-grid${hasCols ? ' has-cols' : ''}${hasHeight ? ' has-height' : ''}" aria-hidden="true">
          ${Array.from(
            { length: count },
            () => html`
              <div class="sk-card">
                <div class="sk-media"></div>
                <div class="sk-card-body">
                  <div class="bar sk-title"></div>
                  <div class="bar sk-meta"></div>
                </div>
              </div>
            `,
          )}
        </div>
      `;
    }

    const lines = Math.max(1, Math.min(12, Number(this.getAttribute('lines')) || 3));
    const height = this.getAttribute('height') || '16px';
    const cssH = /^\d+$/.test(height) ? `${height}px` : height;
    return html`<div class="sk-list">${Array.from({ length: lines }, () => html`<div class="bar" style="--sk-h:${cssH}"></div>`)}</div>`;
  }

  onRendered() {
    const grid = this.$('.sk-grid');
    if (!grid) return;
    const colsNum = Number(this.getAttribute('cols'));
    if (Number.isInteger(colsNum) && colsNum >= 1 && colsNum <= 6) {
      grid.style.setProperty('--sk-cols', String(colsNum));
    }
    const height = this.getAttribute('height');
    if (height) {
      const cssH = /^\d+$/.test(height) ? `${height}px` : height;
      grid.style.setProperty('--sk-media-h', cssH);
    }
  }
}

defineElement('yukilog-empty', YukilogEmpty);
defineElement('yukilog-skeleton', YukilogSkeleton);
