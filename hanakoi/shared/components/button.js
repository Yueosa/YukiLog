/** <yukilog-button tone="primary|ink|secondary|danger|ghost" size="xs|sm|md|lg" icon pill full loading disabled href> */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { navigatePath } from '../core/router.js';

const sheet = await loadStyleSheet(new URL('./button.css', import.meta.url));

export class YukilogButton extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = [
    'tone',
    'size',
    'type',
    'disabled',
    'loading',
    'href',
    'pill',
    'full',
    'icon',
    'aria-label',
  ];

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

  get icon() {
    return this.hasAttribute('icon');
  }
  set icon(val) {
    this.toggleAttribute('icon', Boolean(val));
  }

  template() {
    const tone = this.getAttribute('tone') || 'secondary';
    const size = this.getAttribute('size') || 'md';
    const type = this.getAttribute('type') || 'button';
    const href = this.getAttribute('href');
    const pill = this.hasAttribute('pill') ? ' pill' : '';
    const full = this.hasAttribute('full') ? ' full' : '';
    const icon = this.hasAttribute('icon') ? ' icon' : '';
    const loading = this.loading ? ' is-loading' : '';
    const cls = `btn tone-${tone} size-${size}${icon}${pill}${full}${loading}`;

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
    const btn = this.$('button');
    const ariaLabel = this.getAttribute('aria-label');
    if (ariaLabel) (btn || link)?.setAttribute('aria-label', ariaLabel);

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
