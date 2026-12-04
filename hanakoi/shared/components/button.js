/** <yukilog-button tone="primary|secondary|danger|ghost" size="sm|md|lg" loading disabled href> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { navigatePath } from '../core/router.js';

const sheet = await loadStyleSheet(new URL('./button.css', import.meta.url));

export class YukilogButton extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tone', 'size', 'type', 'disabled', 'loading', 'href', 'pill', 'full'];

  get disabled() {
    return this.hasAttribute('disabled') || this.hasAttribute('loading');
  }
  set disabled(val) {
    this.toggleAttribute('disabled', Boolean(val));
  }

  get loading() {
    return this.hasAttribute('loading');
  }
  set loading(val) {
    this.toggleAttribute('loading', Boolean(val));
  }

  template() {
    const tone = this.getAttribute('tone') || 'secondary';
    const size = this.getAttribute('size') || 'md';
    const type = this.getAttribute('type') || 'button';
    const href = this.getAttribute('href');
    const pill = this.hasAttribute('pill') ? ' pill' : '';
    const full = this.hasAttribute('full') ? ' full' : '';
    const cls = `btn tone-${tone} size-${size}${pill}${full}`;

    if (href) {
      return html`<a class="${cls}" href="${href}" aria-disabled="${this.disabled ? 'true' : 'false'}"><slot></slot></a>`;
    }
    return html`
      <button class="${cls}" type="${type}" ${this.disabled ? 'disabled' : ''}>
        ${this.loading ? html`<span class="spinner" aria-hidden="true"></span>` : ''}
        <slot></slot>
      </button>
    `;
  }

  onRendered() {
    const link = this.$('a');
    if (link && this.hasAttribute('data-spa')) {
      link.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          navigatePath(link.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
    const btn = this.$('button');
    if (btn && this.getAttribute('type') === 'submit') {
      btn.addEventListener(
        'click',
        () => {
          const form = this.closest('form');
          if (form) form.requestSubmit();
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-button', YukilogButton);
