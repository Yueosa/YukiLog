/**
 * <yukilog-form-field label="..." hint="..." error="..." required inline for-id="...">：
 * L1 原子表单字段布局外壳。
 * - 插槽：默认插槽（承载输入框/选择框/多行框/开关等控件）、slot="label-extra"（标签右侧计数或徽标）；
 * - 持久化外壳架构：实时校验切换 error/hint 时绝不重建插槽，防止输入态控件失焦。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./form-field.css', import.meta.url));

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0),
  );
}

export class YukilogFormField extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'hint', 'error', 'required', 'inline', 'for-id'];

  #mounted = false;
  #bound = false;

  get required() {
    return this.hasAttribute('required');
  }
  set required(val) {
    this.toggleAttribute('required', Boolean(val));
  }

  get inline() {
    return this.hasAttribute('inline');
  }
  set inline(val) {
    this.toggleAttribute('inline', Boolean(val));
  }

  onDisconnect() {
    this.#bound = false;
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="field">
        <div class="head is-hidden" id="head">
          <label class="label is-hidden" id="label">
            <span id="label-text"></span>
            <span class="req is-hidden" id="req" aria-hidden="true">*</span>
          </label>
          <span class="label-extra is-empty" id="label-extra"><slot name="label-extra"></slot></span>
        </div>
        <div class="control"><slot id="control-slot"></slot></div>
        <div class="feedback is-hidden" id="feedback">
          <p class="error is-hidden" id="error" role="alert"></p>
          <p class="hint is-hidden" id="hint"></p>
        </div>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('slot[name="label-extra"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('#label')?.addEventListener('click', () => this.#focusControl(), opts);
    }
    this.#sync();
    this.#syncSlots();
  }

  #focusControl() {
    const forId = this.getAttribute('for-id') || '';
    const rootNode = this.getRootNode?.();
    let target = forId && typeof rootNode?.getElementById === 'function' ? rootNode.getElementById(forId) : null;
    if (!target) {
      const assigned = this.$('#control-slot')?.assignedElements({ flatten: true }) || [];
      target = assigned[0] || null;
    }
    if (!target) return;
    if (typeof target.focus === 'function') {
      target.focus();
    }
    if (document.activeElement !== target && target.shadowRoot) {
      const inner = target.shadowRoot.querySelector('input, textarea, button, [tabindex]:not([tabindex="-1"])');
      inner?.focus?.();
    }
  }

  #sync() {
    if (!this.#mounted) return;
    const label = this.getAttribute('label') || '';
    const forId = this.getAttribute('for-id') || '';
    const required = this.required;
    const error = this.getAttribute('error') || '';
    const hint = this.getAttribute('hint') || '';

    const labelEl = this.$('#label');
    const labelText = this.$('#label-text');
    const reqEl = this.$('#req');
    if (labelEl && labelText && reqEl) {
      labelText.textContent = label;
      labelEl.classList.toggle('is-hidden', !label);
      reqEl.classList.toggle('is-hidden', !required);
      if (forId) labelEl.setAttribute('for', forId);
      else labelEl.removeAttribute('for');
    }

    const errorEl = this.$('#error');
    const hintEl = this.$('#hint');
    const feedbackEl = this.$('#feedback');
    if (errorEl && hintEl && feedbackEl) {
      errorEl.textContent = error;
      errorEl.classList.toggle('is-hidden', !error);
      hintEl.textContent = error ? '' : hint;
      hintEl.classList.toggle('is-hidden', Boolean(error) || !hint);
      feedbackEl.classList.toggle('is-hidden', !error && !hint);
    }

    this.#syncHeadVisibility();
  }

  #syncHeadVisibility() {
    const head = this.$('#head');
    if (!head) return;
    const hasLabel = Boolean(this.getAttribute('label'));
    const hasExtra = !this.$('#label-extra')?.classList.contains('is-empty');
    head.classList.toggle('is-hidden', !hasLabel && !hasExtra);
  }

  #syncSlots() {
    if (!this.#mounted) return;
    this.$('#label-extra')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="label-extra"]')));
    this.#syncHeadVisibility();
  }
}

defineElement('yukilog-form-field', YukilogFormField);
