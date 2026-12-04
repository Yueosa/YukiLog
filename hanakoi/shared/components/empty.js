/** <yukilog-empty text="..."> 与 <yukilog-skeleton lines="3" height="16"> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';

const EMPTY_STYLES = `
:host {
  display: block;
}
.box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--yk-space-3);
  padding: var(--yk-space-10) var(--yk-space-5);
  border: 1px dashed var(--yk-color-border);
  border-radius: var(--yk-radius-card);
  background: var(--yk-color-surface-subtle);
  color: var(--yk-color-ink-muted);
  text-align: center;
  font-size: var(--yk-text-sm);
}
`;

export class YukilogEmpty extends YukilogElement {
  static styles = [EMPTY_STYLES];
  static observedAttributes = ['text'];

  template() {
    const text = this.getAttribute('text') || COMMON_COPY.status.empty;
    return html`<div class="box"><span>${text}</span><slot></slot></div>`;
  }
}

const SKELETON_STYLES = `
:host {
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-3);
}
.bar {
  height: var(--sk-h, 16px);
  border-radius: var(--yk-radius-sm);
  background: linear-gradient(
    90deg,
    var(--yk-color-surface-muted) 25%,
    var(--yk-color-surface-subtle) 50%,
    var(--yk-color-surface-muted) 75%
  );
  background-size: 200% 100%;
  animation: yk-shimmer 1.4s ease-in-out infinite;
}
.bar:last-child:not(:first-child) {
  width: 68%;
}
@keyframes yk-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
`;

export class YukilogSkeleton extends YukilogElement {
  static styles = [SKELETON_STYLES];
  static observedAttributes = ['lines', 'height'];

  template() {
    const lines = Math.max(1, Math.min(12, Number(this.getAttribute('lines')) || 3));
    const height = this.getAttribute('height') || '16px';
    const cssH = /^\d+$/.test(height) ? `${height}px` : height;
    return html`${Array.from({ length: lines }, () => html`<div class="bar" style="--sk-h:${cssH}"></div>`)}`;
  }
}

defineElement('yukilog-empty', YukilogEmpty);
defineElement('yukilog-skeleton', YukilogSkeleton);
