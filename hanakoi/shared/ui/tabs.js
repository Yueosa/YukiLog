/**
 * <yukilog-tabs value="..." memory-key="...">：
 * 全站统一毛玻璃胶囊滑动标签栏，内置共享 .yk-pill-thumb 物理弹簧黑滑块（替代旧版蓝下划线）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { syncPillThumb } from '../core/motion.js';

const sheet = await loadStyleSheet(new URL('./tabs.css', import.meta.url));
let tabSeq = 0;

export class YukilogTabs extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['value', 'memory-key'];

  #items = [];
  #value = '';
  #fallbackKey = `yk-tabs-${++tabSeq}`;
  #resizeObserver = null;

  get items() {
    return this.#items;
  }
  set items(list) {
    this.#items = Array.isArray(list) ? list : [];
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
    super.attributeChangedCallback(name, _old, next);
  }

  #syncThumb() {
    const bar = this.$('.tabs');
    const active = bar?.querySelector('.tab[aria-selected="true"]');
    const key = this.getAttribute('memory-key') || this.#fallbackKey;
    syncPillThumb(bar, active, key);
  }

  template() {
    return html`
      <div class="tabs" role="tablist">
        <span class="yk-pill-thumb" aria-hidden="true"></span>
        ${this.#items.map((item) => {
          const active = String(item.value) === this.#value;
          return html`
            <button
              class="tab"
              type="button"
              role="tab"
              aria-selected="${active ? 'true' : 'false'}"
              data-value="${item.value}"
            >
              <span>${item.label}</span>
              ${item.count !== undefined && item.count !== null ? html`<span class="count">${item.count}</span>` : ''}
            </button>
          `;
        })}
      </div>
    `;
  }

  onRendered() {
    for (const btn of this.$$('.tab')) {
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

defineElement('yukilog-tabs', YukilogTabs);
