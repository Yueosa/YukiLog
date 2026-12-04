/** <yukilog-badge tone="default|primary|secondary|success|warn|danger"> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./badge.css', import.meta.url));

export class YukilogBadge extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tone'];

  template() {
    const tone = this.getAttribute('tone') || 'default';
    return html`<span class="badge tone-${tone}"><slot></slot></span>`;
  }
}

defineElement('yukilog-badge', YukilogBadge);
