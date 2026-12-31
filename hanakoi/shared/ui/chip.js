/**
 * <yukilog-chip tone="default|primary|secondary|ink" size="xs|sm|md" count="..." active removable disabled>：
 * 全站共享胶囊筛选/标签芯片组件，支持激活态（aria-pressed="true"）、右侧计数角标与柔和移除指示。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./chip.css', import.meta.url));

export class YukilogChip extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['active', 'removable', 'count', 'tone', 'size', 'disabled', 'aria-label'];

  get active() {
    return this.hasAttribute('active');
  }
  set active(val) {
    this.toggleAttribute('active', Boolean(val));
  }

  get removable() {
    return this.hasAttribute('removable');
  }
  set removable(val) {
    this.toggleAttribute('removable', Boolean(val));
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }
  set disabled(val) {
    this.toggleAttribute('disabled', Boolean(val));
  }

  get count() {
    return this.getAttribute('count') ?? '';
  }
  set count(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('count');
    else this.setAttribute('count', String(val));
  }

  get tone() {
    return this.getAttribute('tone') || 'default';
  }
  set tone(val) {
    if (!val) this.removeAttribute('tone');
    else this.setAttribute('tone', String(val));
  }

  get size() {
    return this.getAttribute('size') || 'md';
  }
  set size(val) {
    if (!val) this.removeAttribute('size');
    else this.setAttribute('size', String(val));
  }

  template() {
    const tone = this.tone;
    const size = this.size;
    const active = this.active;
    const removable = this.removable;
    const disabled = this.disabled;
    const rawCount = this.getAttribute('count');
    const hasCount = rawCount !== null && rawCount !== '';
    const cls = `chip tone-${tone} size-${size}${active ? ' is-active' : ''}${removable ? ' is-removable' : ''}`;
    const showPressed = active || !removable;

    return html`
      <button
        class="${cls}"
        type="button"
        ${showPressed ? html`aria-pressed="${active ? 'true' : 'false'}"` : ''}
        ${disabled ? 'disabled' : ''}
      >
        <span class="label"><slot></slot></span>
        ${hasCount ? html`<span class="count">${rawCount}</span>` : ''}
        ${removable ? html`<span class="remove" aria-hidden="true">×</span>` : ''}
      </button>
    `;
  }

  onRendered() {
    const btn = this.$('button');
    if (!btn) return;
    const ariaLabel = this.getAttribute('aria-label');
    if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);

    if (this.removable) {
      btn.addEventListener(
        'click',
        () => {
          if (!this.disabled) this.emit('remove');
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-chip', YukilogChip);
