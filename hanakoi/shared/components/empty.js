/** <yukilog-empty text="..."> 与 <yukilog-skeleton lines="3" height="16">（样式独立在 empty.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';

const sheet = await loadStyleSheet(new URL('./empty.css', import.meta.url));

export class YukilogEmpty extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['text'];

  template() {
    const text = this.getAttribute('text') || COMMON_COPY.status.empty;
    return html`<div class="box"><span>${text}</span><slot></slot></div>`;
  }
}

export class YukilogSkeleton extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['lines', 'height'];

  template() {
    const lines = Math.max(1, Math.min(12, Number(this.getAttribute('lines')) || 3));
    const height = this.getAttribute('height') || '16px';
    const cssH = /^\d+$/.test(height) ? `${height}px` : height;
    return html`<div class="sk-list">${Array.from({ length: lines }, () => html`<div class="bar" style="--sk-h:${cssH}"></div>`)}</div>`;
  }
}

defineElement('yukilog-empty', YukilogEmpty);
defineElement('yukilog-skeleton', YukilogSkeleton);
