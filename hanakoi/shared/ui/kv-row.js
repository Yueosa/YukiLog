/**
 * <yukilog-kv-row label="..." value="..." mono tone="default|muted|success|warn|danger" compact>：
 * L1 原子键值展示行。
 * - 默认插槽：省略 value 属性时承载自定义富内容（如徽标、链接、按钮）；
 * - 持久化外壳架构：实时遥测或状态刷新时原位更新文本与色调，零 DOM 重建。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./kv-row.css', import.meta.url));

const VALID_TONES = new Set(['default', 'muted', 'success', 'warn', 'danger']);

export class YukilogKvRow extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'value', 'mono', 'tone', 'compact'];

  #mounted = false;

  get mono() {
    return this.hasAttribute('mono');
  }
  set mono(val) {
    this.toggleAttribute('mono', Boolean(val));
  }

  get compact() {
    return this.hasAttribute('compact');
  }
  set compact(val) {
    this.toggleAttribute('compact', Boolean(val));
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="kv-row">
        <span class="label" id="label"></span>
        <span class="value-wrap tone-default" id="value-wrap">
          <span class="value-text is-hidden" id="value-text"></span>
          <span class="value-slot" id="value-slot"><slot></slot></span>
        </span>
      </div>
    `;
  }

  onRendered() {
    this.#sync();
  }

  #sync() {
    if (!this.#mounted) return;
    const label = this.getAttribute('label') || '';
    const hasValueAttr = this.hasAttribute('value');
    const rawValue = this.getAttribute('value') ?? '';
    const rawTone = this.getAttribute('tone') || 'default';
    const tone = VALID_TONES.has(rawTone) ? rawTone : 'default';

    const labelEl = this.$('#label');
    if (labelEl) {
      labelEl.textContent = label;
      labelEl.classList.toggle('is-hidden', !label);
    }

    const wrapEl = this.$('#value-wrap');
    if (wrapEl) {
      wrapEl.className = `value-wrap tone-${tone}`;
    }

    const textEl = this.$('#value-text');
    const slotEl = this.$('#value-slot');
    if (textEl && slotEl) {
      textEl.textContent = hasValueAttr ? rawValue : '';
      textEl.classList.toggle('is-hidden', !hasValueAttr);
      slotEl.classList.toggle('is-hidden', hasValueAttr);
    }
  }
}

defineElement('yukilog-kv-row', YukilogKvRow);
