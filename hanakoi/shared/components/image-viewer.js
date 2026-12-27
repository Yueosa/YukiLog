/** <yukilog-image-viewer> 与全局 openImageViewer(items, index)：全屏灯箱（滚轮/双指缩放、拖拽平移、横滑切换、原图/下载、说明栏、ESC）。
 *  采用普通叠层（--yk-z-lightbox: 400）而非 showModal() Top Layer，确保公开站自定义 SVG 光标（900）与 Toast（500）始终清晰可见。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import './icon.js';

const VIEWER_EVENT = 'yukilog:open-lightbox';
let activeViewerCount = 0;

export function isImageViewerOpen() {
  return activeViewerCount > 0;
}

function deriveDownloadName(src) {
  if (!src || src.startsWith('data:') || src.startsWith('blob:')) return '';
  try {
    const parsed = new URL(src, window.location.origin);
    const segment = decodeURIComponent(parsed.pathname.split('/').pop() || '').trim();
    return segment && !segment.includes('/') ? segment : '';
  } catch {
    return '';
  }
}

export function openImageViewer(items, index = 0) {
  const list = (Array.isArray(items) ? items : [items]).map((item) =>
    typeof item === 'string' ? { src: item, alt: '', caption: '' } : item,
  );
  window.dispatchEvent(new CustomEvent(VIEWER_EVENT, { detail: { items: list, index } }));
}

const sheet = await loadStyleSheet(new URL('./image-viewer.css', import.meta.url));

export class YukilogImageViewer extends YukilogElement {
  static styles = [sheet];

  #open = false;
  #items = [];
  #index = 0;
  #scale = 1;
  #fit = 1;
  #x = 0;
  #y = 0;
  #w = 0;
  #pointers = new Map();
  #pinch = null;
  #drag = null;
  #swipe = null;
  #backdropTap = null;
  #swipeDx = 0;
  #badgeTimer = 0;
  #snapTimer = 0;
  #prevFocus = null;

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

    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.#open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.#close();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.#move(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.#move(1);
        }
      },
      { capture: true, signal: this.signal },
    );
  }

  onDisconnect() {
    clearTimeout(this.#badgeTimer);
    if (this.#open) activeViewerCount = Math.max(0, activeViewerCount - 1);
    this.#open = false;
    this.removeAttribute('open');
    this.#resetInteractionState();
  }

  #resetInteractionState() {
    this.#pointers.clear();
    this.#pinch = null;
    this.#drag = null;
    this.#swipe = null;
    this.#backdropTap = null;
    this.#swipeDx = 0;
    clearTimeout(this.#snapTimer);
    this.#snapTimer = 0;
    this.$('.stage')?.classList.remove('panning', 'is-swiping');
    this.$('.stage img')?.classList.remove('is-snapping');
  }

  #openCurrent() {
    const lightbox = this.$('.lightbox');
    if (!lightbox) return;
    if (!this.#open) {
      this.#prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.#open = true;
      activeViewerCount += 1;
      this.toggleAttribute('open', true);
      lightbox.hidden = false;
      lightbox.classList.add('is-open');
      lightbox.focus({ preventScroll: true });
    }
    this.#renderCurrentImage();
  }

  #close() {
    if (!this.#open) return;
    const lightbox = this.$('.lightbox');
    this.#open = false;
    activeViewerCount = Math.max(0, activeViewerCount - 1);
    this.removeAttribute('open');
    this.#resetInteractionState();
    if (lightbox) {
      lightbox.classList.remove('is-open');
      lightbox.hidden = true;
    }
    this.#prevFocus?.focus?.({ preventScroll: true });
    this.#prevFocus = null;
  }

  #move(step) {
    if (this.#items.length < 2) return;
    this.#index = (this.#index + step + this.#items.length) % this.#items.length;
    this.#renderCurrentImage();
  }

  #renderCurrentImage() {
    const item = this.#items[this.#index];
    if (!item) return;
    this.#resetInteractionState();
    const img = this.$('.stage img');
    const prev = this.$('.prev');
    const next = this.$('.next');
    const counter = this.$('.counter');
    const caption = this.$('.caption');
    const openOrig = this.$('[data-act="open-orig"]');
    const download = this.$('[data-act="download"]');

    img.src = item.src;
    img.alt = item.alt || '';
    const multi = this.#items.length > 1;
    prev.hidden = !multi;
    next.hidden = !multi;
    counter.hidden = !multi;
    counter.textContent = `${this.#index + 1} / ${this.#items.length}`;

    const captionText = String(item.caption || item.alt || '').trim();
    if (caption) {
      caption.textContent = captionText;
      caption.hidden = !captionText;
    }

    const origHref = item.origSrc || item.src || '';
    if (openOrig) {
      openOrig.href = origHref;
      openOrig.hidden = !origHref;
    }
    if (download) {
      download.href = origHref;
      download.hidden = !origHref;
      download.setAttribute('download', deriveDownloadName(origHref));
    }

    if (img.complete && img.naturalWidth) this.#fitImage();
  }

  #applyTransform() {
    const img = this.$('.stage img');
    if (!img) return;
    img.style.transform = `translate3d(${this.#x + this.#swipeDx}px, ${this.#y}px, 0) scale(${this.#scale})`;
  }

  #applyZoom(showBadge = true) {
    this.#applyTransform();
    if (!showBadge) return;
    const zoom = this.$('.zoom');
    if (!zoom) return;
    zoom.textContent = `${Math.round(this.#scale * 100)}%`;
    zoom.classList.add('show');
    clearTimeout(this.#badgeTimer);
    this.#badgeTimer = setTimeout(() => zoom.classList.remove('show'), 800);
  }

  #snapBackSwipe() {
    const img = this.$('.stage img');
    this.#swipeDx = 0;
    if (!img) return;
    clearTimeout(this.#snapTimer);
    img.classList.add('is-snapping');
    this.#applyTransform();
    this.#snapTimer = setTimeout(() => {
      img.classList.remove('is-snapping');
      this.#snapTimer = 0;
    }, 260);
  }

  #resetZoom() {
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    const h = (this.#w * (img.naturalHeight || 1)) / (img.naturalWidth || 1);
    this.#swipeDx = 0;
    this.#scale = this.#fit;
    this.#x = (stage.clientWidth - this.#w * this.#scale) / 2;
    this.#y = (stage.clientHeight - h * this.#scale) / 2;
    this.#applyZoom();
  }

  #fitImage() {
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    if (!this.#open || !stage || !img.naturalWidth) return;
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
      <div class="lightbox" role="dialog" aria-modal="true" aria-label="${lb.zoomIn}" tabindex="-1" hidden>
        <div class="stage"><img alt="" draggable="false"></div>
        <div class="zoom" aria-hidden="true"></div>
        <div class="tools">
          <button class="tool-btn" data-act="in" type="button" data-tip="${lb.zoomIn}" data-tip-pos="bottom" aria-label="${lb.zoomIn}"><yukilog-icon name="zoom-in" size="17"></yukilog-icon></button>
          <button class="tool-btn" data-act="out" type="button" data-tip="${lb.zoomOut}" data-tip-pos="bottom" aria-label="${lb.zoomOut}"><yukilog-icon name="zoom-out" size="17"></yukilog-icon></button>
          <button class="tool-btn" data-act="reset" type="button" data-tip="${lb.reset}" data-tip-pos="bottom" aria-label="${lb.reset}"><yukilog-icon name="refresh" size="17"></yukilog-icon></button>
          <a class="tool-btn" data-act="open-orig" target="_blank" rel="noopener noreferrer" data-tip="${lb.openOriginal}" data-tip-pos="bottom" aria-label="${lb.openOriginal}"><yukilog-icon name="arrow-up-right" size="16"></yukilog-icon></a>
          <a class="tool-btn" data-act="download" download data-tip="${lb.download}" data-tip-pos="bottom" aria-label="${lb.download}"><yukilog-icon name="download" size="16"></yukilog-icon></a>
          <button class="tool-btn" data-act="close" type="button" data-tip="${lb.close}" data-tip-pos="bottom" aria-label="${lb.close}"><yukilog-icon name="close" size="17"></yukilog-icon></button>
        </div>
        <button class="nav-btn prev" type="button" hidden aria-label="${lb.prev}"><yukilog-icon name="chevron-left" size="20"></yukilog-icon></button>
        <button class="nav-btn next" type="button" hidden aria-label="${lb.next}"><yukilog-icon name="chevron-right" size="20"></yukilog-icon></button>
        <p class="caption" hidden></p>
        <span class="counter" hidden></span>
        <span class="hint">${lb.hint}</span>
      </div>
    `;
  }

  onRendered() {
    const stage = this.$('.stage');
    const img = this.$('.stage img');
    if (!stage || !img) return;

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
    const finishPointer = (pointerId, isUp) => {
      if (!this.#pointers.has(pointerId)) return;
      this.#pointers.delete(pointerId);
      if (stage.hasPointerCapture?.(pointerId)) {
        try {
          stage.releasePointerCapture(pointerId);
        } catch {
          /* 已释放忽略 */
        }
      }

      if (this.#pinch) {
        if (this.#pointers.size < 2) {
          this.#pinch = null;
          if (this.#pointers.size === 1 && this.#scale > this.#fit * 1.06) {
            const [[remId, remPos]] = [...this.#pointers.entries()];
            this.#drag = { id: remId, x: remPos.x - this.#x, y: remPos.y - this.#y };
            stage.classList.add('panning');
          } else if (this.#pointers.size === 0 && this.#scale < this.#fit * 0.98) {
            this.#resetZoom();
          }
        }
        return;
      }

      if (this.#backdropTap?.id === pointerId) {
        const shouldClose = isUp && !this.#backdropTap.moved;
        this.#backdropTap = null;
        if (shouldClose) this.#close();
        return;
      }

      if (this.#swipe?.id === pointerId) {
        const sw = this.#swipe;
        this.#swipe = null;
        stage.classList.remove('is-swiping');
        if (isUp && Math.abs(sw.dx) > 56 && Math.abs(sw.dx) > Math.abs(sw.dy) * 1.2) {
          this.#swipeDx = 0;
          this.#move(sw.dx < 0 ? 1 : -1);
        } else if (this.#swipeDx !== 0) {
          this.#snapBackSwipe();
        }
        return;
      }

      if (this.#drag?.id === pointerId) {
        this.#drag = null;
        stage.classList.remove('panning');
      }
    };

    stage.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        clearTimeout(this.#snapTimer);
        img.classList.remove('is-snapping');

        this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          /* 部分合成指针不支持捕获时静默降级 */
        }

        if (this.#pointers.size === 2) {
          this.#drag = null;
          this.#swipe = null;
          this.#backdropTap = null;
          if (this.#swipeDx !== 0) {
            this.#swipeDx = 0;
            this.#applyTransform();
          }
          stage.classList.remove('panning', 'is-swiping');
          const [p1, p2] = [...this.#pointers.values()];
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          this.#pinch = {
            dist: Math.max(1, dist),
            mx: (p1.x + p2.x) / 2,
            my: (p1.y + p2.y) / 2,
          };
          return;
        }

        if (this.#pointers.size > 2) return;

        if (e.target === stage) {
          this.#backdropTap = { id: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
          return;
        }

        const atFit = this.#scale <= this.#fit * 1.06;
        if (atFit && this.#items.length > 1) {
          this.#swipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, axis: '' };
          return;
        }

        this.#drag = { id: e.pointerId, x: e.clientX - this.#x, y: e.clientY - this.#y };
        stage.classList.add('panning');
      },
      { signal: this.signal },
    );
    stage.addEventListener(
      'pointermove',
      (e) => {
        if (!this.#pointers.has(e.pointerId)) return;
        this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

        if (this.#pointers.size >= 2 && this.#pinch) {
          const [p1, p2] = [...this.#pointers.values()];
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;
          this.#x += mx - this.#pinch.mx;
          this.#y += my - this.#pinch.my;
          if (this.#pinch.dist > 1 && dist > 1) {
            this.#zoomAt(mx, my, dist / this.#pinch.dist);
          } else {
            this.#applyTransform();
          }
          this.#pinch = { dist: Math.max(1, dist), mx, my };
          return;
        }

        if (this.#backdropTap?.id === e.pointerId) {
          const dx = e.clientX - this.#backdropTap.startX;
          const dy = e.clientY - this.#backdropTap.startY;
          if (Math.hypot(dx, dy) > 8) {
            this.#backdropTap.moved = true;
            if (this.#scale <= this.#fit * 1.06 && this.#items.length > 1 && Math.abs(dx) > Math.abs(dy) * 1.1) {
              this.#swipe = {
                id: e.pointerId,
                startX: this.#backdropTap.startX,
                startY: this.#backdropTap.startY,
                dx,
                dy,
                axis: 'x',
              };
              this.#backdropTap = null;
              stage.classList.add('is-swiping');
              this.#swipeDx = dx * 0.72;
              this.#applyTransform();
            }
          }
          return;
        }

        if (this.#swipe?.id === e.pointerId) {
          const dx = e.clientX - this.#swipe.startX;
          const dy = e.clientY - this.#swipe.startY;
          this.#swipe.dx = dx;
          this.#swipe.dy = dy;
          if (!this.#swipe.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
            this.#swipe.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
          }
          if (this.#swipe.axis === 'x') {
            stage.classList.add('is-swiping');
            this.#swipeDx = dx * 0.72;
            this.#applyTransform();
          }
          return;
        }

        if (this.#drag?.id === e.pointerId) {
          this.#x = e.clientX - this.#drag.x;
          this.#y = e.clientY - this.#drag.y;
          this.#applyZoom(false);
        }
      },
      { signal: this.signal },
    );
    stage.addEventListener('pointerup', (e) => finishPointer(e.pointerId, true), { signal: this.signal });
    stage.addEventListener('pointercancel', (e) => finishPointer(e.pointerId, false), { signal: this.signal });
    stage.addEventListener('lostpointercapture', (e) => finishPointer(e.pointerId, false), { signal: this.signal });
    stage.addEventListener(
      'dblclick',
      (e) => {
        if (e.target === stage) return;
        if (this.#scale > this.#fit * 1.06) this.#resetZoom();
        else this.#zoomAt(e.clientX, e.clientY, Math.min(3, this.#fit * 2.4) / this.#scale);
      },
      { signal: this.signal },
    );

    this.$('[data-act="in"]')?.addEventListener('click', () => this.#zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.25), { signal: this.signal });
    this.$('[data-act="out"]')?.addEventListener('click', () => this.#zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 0.8), { signal: this.signal });
    this.$('[data-act="reset"]')?.addEventListener('click', () => this.#resetZoom(), { signal: this.signal });
    this.$('[data-act="close"]')?.addEventListener('click', () => this.#close(), { signal: this.signal });

    this.$('.prev')?.addEventListener('click', () => this.#move(-1), { signal: this.signal });
    this.$('.next')?.addEventListener('click', () => this.#move(1), { signal: this.signal });
  }
}

defineElement('yukilog-image-viewer', YukilogImageViewer);
