/** <yukilog-badge tone="default|primary|secondary|success|warn|danger"> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

const STYLES = `
:host {
  display: inline-flex;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: var(--yk-radius-pill);
  font-size: var(--yk-text-xs);
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.tone-default { background: var(--yk-color-surface-muted); color: var(--yk-color-ink-muted); }
.tone-primary { background: var(--yk-color-primary-soft); color: var(--yk-color-primary-strong); }
.tone-secondary { background: var(--yk-color-secondary-soft); color: var(--yk-color-secondary-strong); }
.tone-success { background: var(--yk-color-success-soft); color: var(--yk-color-success); }
.tone-warn { background: var(--yk-color-warn-soft); color: var(--yk-color-warn); }
.tone-danger { background: var(--yk-color-danger-soft); color: var(--yk-color-danger); }
`;

export class YukilogBadge extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['tone'];

  template() {
    const tone = this.getAttribute('tone') || 'default';
    return html`<span class="badge tone-${tone}"><slot></slot></span>`;
  }
}

defineElement('yukilog-badge', YukilogBadge);
