/** <yukilog-focal-picker>：首屏背景焦点框选（点击定位 x% y%，滚轮缩放 w% h%）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './modal.js';
import './button.js';

const sheet = await loadStyleSheet(new URL('./focal-picker.css', import.meta.url));

export class YukilogFocalPicker extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['open'];

  #src = '';
  #x = 50;
  #y = 50;
  #zoom = 100; // 100 表示 cover，>100 表示局部放大百分比

  get open() { return this.hasAttribute('open'); }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
    this.requestRender();
  }

  configure({ src, position, size }) {
    this.#src = src || '';
    const pos = /^(\d{1,3})%\s+(\d{1,3})%$/.exec(position || '');
    this.#x = pos ? Math.min(100, Number(pos[1])) : 50;
    this.#y = pos ? Math.min(100, Number(pos[2])) : 50;
    const sz = /^(\d{2,4})%\s+(\d{2,4})%$/.exec(size || '');
    this.#zoom = sz ? Math.min(400, Math.max(100, Number(sz[1]))) : 100;
    this.open = true;
  }

  template() {
    const posStr = `${this.#x}% ${this.#y}%`;
    const bgSize = this.#zoom > 100 ? `${this.#zoom}% ${this.#zoom}%` : 'cover';
    return html`
      <yukilog-modal title="框选首屏焦点与缩放" size="lg" ${this.open ? 'open' : ''}>
        <p class="hint">在 16:9 画幅内点击或拖拽设定焦点位置；滚轮可局部放大（100% 为默认铺满）。</p>
        <div
          class="canvas"
          style="background-image:url('${this.#src}');background-position:${posStr};background-size:${bgSize};"
        >
          <span class="dot" style="left:${this.#x}%;top:${this.#y}%"></span>
        </div>
        <div class="readout">焦点：${posStr} · 缩放：${bgSize}</div>
        <div slot="footer">
          <yukilog-button tone="ghost" data-act="clear">清除焦点（恢复默认）</yukilog-button>
          <yukilog-button tone="secondary" data-act="cancel">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save">${COMMON_COPY.actions.save}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const modal = this.$('yukilog-modal');
    modal?.addEventListener(
      'close',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );

    const canvas = this.$('.canvas');
    const setPoint = (e) => {
      const rect = canvas.getBoundingClientRect();
      this.#x = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
      this.#y = Math.round(Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)));
      this.requestRender();
    };
    canvas?.addEventListener(
      'pointerdown',
      (e) => {
        canvas.setPointerCapture(e.pointerId);
        setPoint(e);
      },
      { signal: this.signal },
    );
    canvas?.addEventListener(
      'pointermove',
      (e) => {
        if (canvas.hasPointerCapture(e.pointerId)) setPoint(e);
      },
      { signal: this.signal },
    );
    canvas?.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 15 : -15;
        this.#zoom = Math.max(100, Math.min(400, this.#zoom + delta));
        this.requestRender();
      },
      { passive: false, signal: this.signal },
    );

    this.$('[data-act="cancel"]')?.addEventListener(
      'click',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );
    this.$('[data-act="clear"]')?.addEventListener(
      'click',
      () => {
        this.open = false;
        this.emit('focal-clear');
      },
      { signal: this.signal },
    );
    this.$('[data-act="save"]')?.addEventListener(
      'click',
      () => {
        const position = `${this.#x}% ${this.#y}%`;
        const size = this.#zoom > 100 ? `${this.#zoom}% ${this.#zoom}%` : null;
        this.open = false;
        this.emit('focal-save', { position, size });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-focal-picker', YukilogFocalPicker);
