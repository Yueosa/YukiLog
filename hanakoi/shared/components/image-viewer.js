/** <yukilog-image-viewer> 与全局 openImageViewer(items, index)：全屏灯箱（滚轮缩放、拖拽、切换、ESC）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const VIEWER_EVENT = 'yukilog:open-lightbox';

export function openImageViewer(items, index = 0) {
  const list = (Array.isArray(items) ? items : [items]).map((item) =>
    typeof item === 'string' ? { src: item, alt: '' } : item,
  );
  window.dispatchEvent(new CustomEvent(VIEWER_EVENT, { detail: { items: list, index } }));
}

const sheet = await loadStyleSheet(new URL('./image-viewer.css', import.meta.url));

export class YukilogImageViewer extends YukilogElement {
  static styles = [sheet];

  #items = [];
  #index = 0;
  #scale = 1;
  #fit = 1;
  #x = 0;
  #y = 0;
  #w = 0;
  #drag = null;
  #badgeTimer = 0;

  onConnect() {
    window.addEventListener(
      VIEWER_EVENT,
      (event) => {
        const { items = [], index = 0 } = event.detail ?? {};
        if (!items.length) return;
        this.#items = items;
        this.#index = Math.max(0, Math.min(items.length - 1, index));
        this.#openCurrent();
      },
      { signal: this.signal },
    );
  }

  #openCurrent() {
    const dialog = this.$('dialog');
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    this.#renderCurrentImage();
  }

  #renderCurrentImage() {
    const item = this.#items[this.#index];
    if (!item) return;
    const img = this.$('.stage img');
    const prev = this.$('.prev');
    const next = this.$('.next');
    const counter = this.$('.counter');
    img.src = item.src;
    img.alt = item.alt || '';
    const multi = this.#items.length > 1;
    prev.hidden = !multi;
    next.hidden = !multi;
    counter.hidden = !multi;
    counter.textContent = `${this.#index + 1} / ${this.#items.length}`;
    if (img.complete && img.naturalWidth) this.#fitImage();
  }

  #applyZoom() {
    const img = this.$('.stage img');
    const zoom = this.$('.zoom');
    img.style.transform = `translate(${this.#x}px, ${this.#y}px) scale(${this.#scale})`;
    zoom.textContent = `${Math.round(this.#scale * 100)}%`;
    zoom.classList.add('show');
    clearTimeout(this.#badgeTimer);
    this.#badgeTimer = setTimeout(() => zoom.classList.remove('show'), 800);
  }

  #resetZoom() {
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    const h = (this.#w * (img.naturalHeight || 1)) / (img.naturalWidth || 1);
    this.#scale = this.#fit;
    this.#x = (stage.clientWidth - this.#w * this.#scale) / 2;
    this.#y = (stage.clientHeight - h * this.#scale) / 2;
    this.#applyZoom();
  }

  #fitImage() {
    const dialog = this.$('dialog');
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    if (!dialog?.open || !img.naturalWidth) return;
    this.#w = Math.min(img.naturalWidth, stage.clientWidth * 0.9, 1400);
    const h = (this.#w * img.naturalHeight) / img.naturalWidth;
    img.style.width = `${this.#w}px`;
    this.#fit = Math.min((stage.clientWidth * 0.92) / this.#w, (stage.clientHeight * 0.86) / h, 2);
    this.#resetZoom();
  }

  #zoomAt(cx, cy, factor) {
    if (!this.#w) return;
    const nextScale = Math.min(8, Math.max(0.15, this.#scale * factor));
    this.#x = cx - ((cx - this.#x) * nextScale) / this.#scale;
    this.#y = cy - ((cy - this.#y) * nextScale) / this.#scale;
    this.#scale = nextScale;
    this.#applyZoom();
  }

  template() {
    const lb = COMMON_COPY.lightbox;
    return html`
      <dialog aria-label="${lb.zoomIn}">
        <div class="stage"><img alt="" draggable="false"></div>
        <div class="zoom" aria-hidden="true"></div>
        <div class="tools">
          <button class="tool-btn" data-act="in" type="button" aria-label="${lb.zoomIn}"><yukilog-icon name="zoom-in" size="17"></yukilog-icon></button>
          <button class="tool-btn" data-act="out" type="button" aria-label="${lb.zoomOut}"><yukilog-icon name="zoom-out" size="17"></yukilog-icon></button>
          <button class="tool-btn" data-act="reset" type="button" aria-label="${lb.reset}"><yukilog-icon name="refresh" size="17"></yukilog-icon></button>
          <button class="tool-btn" data-act="close" type="button" aria-label="${lb.close}"><yukilog-icon name="close" size="17"></yukilog-icon></button>
        </div>
        <button class="nav-btn prev" type="button" hidden aria-label="${lb.prev}"><yukilog-icon name="chevron-left" size="20"></yukilog-icon></button>
        <button class="nav-btn next" type="button" hidden aria-label="${lb.next}"><yukilog-icon name="chevron-right" size="20"></yukilog-icon></button>
        <span class="counter" hidden></span>
        <span class="hint">${lb.hint}</span>
      </dialog>
    `;
  }

  onRendered() {
    const dialog = this.$('dialog');
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    if (!dialog || !stage || !img) return;

    img.addEventListener('load', () => this.#fitImage(), { signal: this.signal });
    window.addEventListener('resize', () => this.#fitImage(), { signal: this.signal });
    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.#zoomAt(e.clientX, e.clientY, Math.pow(1.0018, -e.deltaY));
      },
      { passive: false, signal: this.signal },
    );
    stage.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.isPrimary || e.button !== 0) return;
        if (e.target === stage) {
          dialog.close();
          return;
        }
        this.#drag = { id: e.pointerId, x: e.clientX - this.#x, y: e.clientY - this.#y };
        stage.classList.add('panning');
        stage.setPointerCapture(e.pointerId);
      },
      { signal: this.signal },
    );
    stage.addEventListener(
      'pointermove',
      (e) => {
        if (this.#drag?.id !== e.pointerId) return;
        this.#x = e.clientX - this.#drag.x;
        this.#y = e.clientY - this.#drag.y;
        this.#applyZoom();
      },
      { signal: this.signal },
    );
    stage.addEventListener(
      'lostpointercapture',
      () => {
        this.#drag = null;
        stage.classList.remove('panning');
      },
      { signal: this.signal },
    );
    stage.addEventListener(
      'dblclick',
      (e) => {
        if (this.#scale > this.#fit * 1.06) this.#resetZoom();
        else this.#zoomAt(e.clientX, e.clientY, Math.min(3, this.#fit * 2.4) / this.#scale);
      },
      { signal: this.signal },
    );

    this.$('[data-act="in"]')?.addEventListener('click', () => this.#zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.25), { signal: this.signal });
    this.$('[data-act="out"]')?.addEventListener('click', () => this.#zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 0.8), { signal: this.signal });
    this.$('[data-act="reset"]')?.addEventListener('click', () => this.#resetZoom(), { signal: this.signal });
    this.$('[data-act="close"]')?.addEventListener('click', () => dialog.close(), { signal: this.signal });

    const move = (step) => {
      if (this.#items.length < 2) return;
      this.#index = (this.#index + step + this.#items.length) % this.#items.length;
      this.#renderCurrentImage();
    };
    this.$('.prev')?.addEventListener('click', () => move(-1), { signal: this.signal });
    this.$('.next')?.addEventListener('click', () => move(1), { signal: this.signal });
    dialog.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'ArrowLeft') move(-1);
        if (e.key === 'ArrowRight') move(1);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-image-viewer', YukilogImageViewer);
