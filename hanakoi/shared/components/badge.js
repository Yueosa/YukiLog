/** <yukilog-badge tone="default|primary|secondary|success|warn|danger|ink|light|dark" size="xs|sm|md" variant="soft|solid|glass" clickable> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./badge.css', import.meta.url));

export class YukilogBadge extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tone', 'size', 'variant', 'clickable'];

  template() {
    const tone = this.getAttribute('tone') || 'default';
    const size = this.getAttribute('size') || 'md';
    const variant = this.getAttribute('variant') || 'soft';
    const clickable = this.hasAttribute('clickable');
    const cls = `badge variant-${variant} tone-${tone} size-${size}${clickable ? ' is-clickable' : ''}`;

    if (clickable) {
      return html`<button class="${cls}" type="button"><slot></slot></button>`;
    }
    return html`<span class="${cls}"><slot></slot></span>`;
  }
}

defineElement('yukilog-badge', YukilogBadge);
