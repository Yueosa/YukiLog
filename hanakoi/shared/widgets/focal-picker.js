/**
 * <yukilog-focal-picker>：首屏背景焦点与局部缩放框选器。
 * - 持久化弹窗外壳 + 直接 DOM 样式同步，拖拽焦点与调节缩放 60fps 丝滑零卡顿；
 * - 支持画布内点击/拖拽设定焦点 x% y%，支持鼠标滚轮与底部滑块双方式缩放（100%–350%）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import '../ui/modal.js';
import '../ui/button.js';
import { cssUrl } from '../core/format.js';

const sheet = await loadStyleSheet(new URL('./focal-picker.css', import.meta.url));

export class YukilogFocalPicker extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['open'];

  #mounted = false;
  #src = '';
  #x = 50;
  #y = 50;
  #zoom = 100;

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
    this.#syncModal();
  }

  configure({ src, position, size }) {
    this.#src = src || '';
    const pos = /^(\d{1,3})%\s+(\d{1,3})%$/.exec(position || '');
    this.#x = pos ? Math.min(100, Number(pos[1])) : 50;
    this.#y = pos ? Math.min(100, Number(pos[2])) : 50;
    const sz = /^(\d{2,4})%\s+(\d{2,4})%$/.exec(size || '');
    this.#zoom = sz ? Math.min(350, Math.max(100, Number(sz[1]))) : 100;
    this.open = true;
    this.#syncCanvas();
  }

  #syncModal() {
    if (!this.#mounted) {
      this.requestRender();
      return;
    }
    const modal = this.$('yukilog-modal');
    if (modal) modal.open = this.open;
    if (this.open) this.#syncCanvas();
  }

  #syncCanvas() {
    const canvas = this.$('#focal-canvas');
    const dot = this.$('#focal-dot');
    const readout = this.$('#focal-readout');
    const slider = this.$('#focal-zoom-range');
    const posStr = `${this.#x}% ${this.#y}%`;
    const bgSize = this.#zoom > 100 ? `${this.#zoom}% ${this.#zoom}%` : 'cover';

    if (canvas) {
      canvas.style.backgroundImage = cssUrl(this.#src);
      canvas.style.backgroundPosition = posStr;
      canvas.style.backgroundSize = bgSize;
    }
    if (dot) {
      dot.style.left = `${this.#x}%`;
      dot.style.top = `${this.#y}%`;
    }
    if (readout) {
      readout.textContent = COMMON_COPY.focalPicker.readout(posStr, this.#zoom);
    }
    if (slider && Number(slider.value) !== this.#zoom) {
      slider.value = String(this.#zoom);
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;

    const fp = COMMON_COPY.focalPicker;
    return html`
      <yukilog-modal title="${fp.title}" size="lg" ${this.open ? 'open' : ''}>
        <p class="hint">${fp.hint}</p>
        <div class="canvas" id="focal-canvas">
          <span class="dot" id="focal-dot"></span>
        </div>
        <div class="controls">
          <span class="readout" id="focal-readout">${fp.readout('50% 50%', 100)}</span>
          <label class="zoom-bar">
            <span>${fp.zoomLabel}</span>
            <input id="focal-zoom-range" type="range" min="100" max="350" step="5" value="100">
          </label>
        </div>
        <div slot="footer" class="foot-ops">
          <yukilog-button tone="ghost" pill data-act="clear">${fp.resetDefault}</yukilog-button>
          <div class="foot-right">
            <yukilog-button tone="secondary" pill data-act="cancel">${COMMON_COPY.actions.cancel}</yukilog-button>
            <yukilog-button tone="ink" pill data-act="save">${COMMON_COPY.actions.save}</yukilog-button>
          </div>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncCanvas();

    this.$('yukilog-modal')?.addEventListener(
      'close',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );

    const canvas = this.$('#focal-canvas');
    const setPoint = (e) => {
      const rect = canvas.getBoundingClientRect();
      this.#x = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
      this.#y = Math.round(Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)));
      this.#syncCanvas();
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
        this.#zoom = Math.max(100, Math.min(350, this.#zoom + delta));
        this.#syncCanvas();
      },
      { passive: false, signal: this.signal },
    );

    const slider = this.$('#focal-zoom-range');
    slider?.addEventListener(
      'input',
      (e) => {
        e.stopPropagation();
        this.#zoom = Math.max(100, Math.min(350, Number(slider.value) || 100));
        this.#syncCanvas();
      },
      { signal: this.signal },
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
