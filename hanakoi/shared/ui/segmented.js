/**
 * <yukilog-segmented value="..." tone="surface|ink" memory-key="...">
 * 全站唯一分段胶囊选择器（管理端与公开站共用），内置物理弹簧滑块 syncPillThumb。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { syncPillThumb } from '../core/motion.js';

const sheet = await loadStyleSheet(new URL('./segmented.css', import.meta.url));
let autoIdSeq = 0;

export class YukilogSegmented extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['value', 'tone', 'memory-key'];

  #options = [];
  #value = '';
  #fallbackKey = `yk-seg-${++autoIdSeq}`;
  #resizeObserver = null;

  get options() {
    return this.#options;
  }
  set options(list) {
    this.#options = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get value() {
    return this.#value;
  }
  set value(next) {
    this.#value = String(next ?? '');
    this.requestRender();
  }

  onConnect() {
    if (this.hasAttribute('value')) this.#value = this.getAttribute('value') ?? '';
    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncThumb());
      this.#resizeObserver.observe(this);
    }
    document.fonts?.ready?.then(() => {
      if (this.isConnected) this.#syncThumb();
    });
  }

  onDisconnect() {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'value') {
      this.#value = next ?? '';
      this.requestRender();
      return;
    }
    super.attributeChangedCallback();
  }

  #syncThumb() {
    const group = this.$('.group');
    const active = group?.querySelector('.item[aria-pressed="true"]');
    const key = this.getAttribute('memory-key') || this.#fallbackKey;
    syncPillThumb(group, active, key);
  }

  template() {
    return html`
      <div class="group" role="group">
        <span class="yk-pill-thumb" aria-hidden="true"></span>
        ${this.#options.map((opt) => {
          const active = String(opt.value) === this.#value;
          return html`
            <button
              class="item"
              type="button"
              aria-pressed="${active ? 'true' : 'false'}"
              data-value="${opt.value}"
            >
              <span>${opt.label}</span>
              ${opt.count !== undefined && opt.count !== null ? html`<span class="count">${opt.count}</span>` : ''}
            </button>
          `;
        })}
      </div>
    `;
  }

  onRendered() {
    for (const btn of this.$$('.item')) {
      btn.addEventListener(
        'click',
        () => {
          const next = btn.dataset.value ?? '';
          if (next === this.#value) return;
          this.#value = next;
          this.requestRender();
          this.emit('change', { value: this.#value });
        },
        { signal: this.signal },
      );
    }
    requestAnimationFrame(() => this.#syncThumb());
  }
}

defineElement('yukilog-segmented', YukilogSegmented);
