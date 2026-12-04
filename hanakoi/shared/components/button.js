/** <yukilog-button tone="primary|secondary|danger|ghost" size="sm|md|lg" loading disabled href> */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import { navigatePath } from '../core/router.js';

const STYLES = `
:host {
  display: inline-flex;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--yk-space-2);
  min-height: 36px;
  padding: 0 var(--yk-space-4);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  font: inherit;
  font-size: var(--yk-text-sm);
  font-weight: 600;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition:
    background var(--yk-dur-fast) var(--yk-ease-out),
    border-color var(--yk-dur-fast) var(--yk-ease-out),
    color var(--yk-dur-fast) var(--yk-ease-out),
    transform var(--yk-dur-fast) var(--yk-ease-out),
    box-shadow var(--yk-dur-fast) var(--yk-ease-out);
}
.btn:hover:not(:disabled) {
  border-color: var(--yk-color-primary-strong);
  background: var(--yk-color-surface-subtle);
}
.btn:active:not(:disabled) {
  transform: translateY(1px);
}
.btn:disabled,
.btn[aria-disabled='true'] {
  opacity: 0.5;
  cursor: not-allowed;
  pointer-events: none;
}

.btn.tone-primary {
  border-color: var(--yk-color-primary-strong);
  background: var(--yk-color-primary-strong);
  color: #ffffff;
}
.btn.tone-primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--yk-color-primary-strong) 88%, #000);
  border-color: color-mix(in srgb, var(--yk-color-primary-strong) 88%, #000);
}

.btn.tone-secondary {
  border-color: var(--yk-color-border);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
}

.btn.tone-danger {
  border-color: color-mix(in srgb, var(--yk-color-danger) 35%, var(--yk-color-border));
  background: var(--yk-color-danger-soft);
  color: var(--yk-color-danger);
}
.btn.tone-danger:hover:not(:disabled) {
  border-color: var(--yk-color-danger);
  background: var(--yk-color-danger);
  color: #ffffff;
}

.btn.tone-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--yk-color-ink-muted);
}
.btn.tone-ghost:hover:not(:disabled) {
  background: var(--yk-color-surface-muted);
  color: var(--yk-color-ink);
}

.btn.size-sm {
  min-height: 30px;
  padding: 0 var(--yk-space-3);
  font-size: var(--yk-text-xs);
}
.btn.size-lg {
  min-height: 42px;
  padding: 0 var(--yk-space-6);
  font-size: var(--yk-text-md);
}
.btn.pill {
  border-radius: var(--yk-radius-pill);
}
.btn.full {
  width: 100%;
}

.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: yk-spin 650ms linear infinite;
}
@keyframes yk-spin {
  to { transform: rotate(360deg); }
}
`;

export class YukilogButton extends YukilogElement {
  static styles = [STYLES];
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
