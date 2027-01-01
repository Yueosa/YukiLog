/**
 * <yukilog-avatar name="..." src="..." urls="..." size="xs|sm|md|lg|xl|42" zoomable zoom-src="..." alt="...">：
 * 统一头像组件，支持多级候选 URL 失败自动回退与确定性渐变首字母兜底，按需支持点击打开全屏灯箱。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { paletteFor } from './cover.js';
import { openImageViewer } from './image-viewer.js';

const PRESET_SIZES = new Set(['xs', 'sm', 'md', 'lg', 'xl']);
const sheet = await loadStyleSheet(new URL('./avatar.css', import.meta.url));

function parseUrlsAttr(raw) {
  const clean = String(raw ?? '').trim();
  if (!clean) return [];
  if (clean.startsWith('[')) {
    try {
      const parsed = JSON.parse(clean);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
    } catch {
      // 非合法 JSON 时降级按竖线拆分
    }
  }
  return clean
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

function firstInitial(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return '?';
  const chars = Array.from(clean);
  return (chars[0] || '?').toUpperCase();
}

export class YukilogAvatar extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['name', 'src', 'urls', 'size', 'zoomable', 'zoom-src', 'alt'];

  #urlsProp = null;
  #chain = [];
  #chainKey = '';
  #index = 0;
  #loaded = false;
  #exhausted = false;
  #renderAbort = null;

  get name() {
    return this.getAttribute('name') || '';
  }
  set name(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('name');
    else this.setAttribute('name', String(val));
  }

  get src() {
    return this.getAttribute('src') || '';
  }
  set src(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('src');
    else this.setAttribute('src', String(val));
  }

  get urls() {
    if (this.#urlsProp !== null) return [...this.#urlsProp];
    return parseUrlsAttr(this.getAttribute('urls'));
  }
  set urls(val) {
    if (Array.isArray(val)) {
      this.#urlsProp = val.map((item) => String(item ?? '').trim()).filter(Boolean);
    } else if (typeof val === 'string') {
      this.#urlsProp = parseUrlsAttr(val);
    } else {
      this.#urlsProp = null;
    }
    this.requestRender();
  }

  get size() {
    return this.getAttribute('size') || 'md';
  }
  set size(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('size');
    else this.setAttribute('size', String(val));
  }

  get zoomable() {
    return this.hasAttribute('zoomable');
  }
  set zoomable(val) {
    this.toggleAttribute('zoomable', Boolean(val));
  }

  get zoomSrc() {
    return this.getAttribute('zoom-src') || '';
  }
  set zoomSrc(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('zoom-src');
    else this.setAttribute('zoom-src', String(val));
  }

  get alt() {
    return this.getAttribute('alt') || '';
  }
  set alt(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('alt');
    else this.setAttribute('alt', String(val));
  }

  get activeSrc() {
    if (this.#exhausted) return '';
    return this.#chain[this.#index] || '';
  }

  onDisconnect() {
    this.#renderAbort?.abort();
    this.#renderAbort = null;
  }

  attributeChangedCallback(name, oldVal, nextVal) {
    if (name === 'urls') {
      this.#urlsProp = null;
    }
    super.attributeChangedCallback(name, oldVal, nextVal);
  }

  #resolveChain() {
    const out = [];
    const push = (candidate) => {
      const clean = String(candidate ?? '').trim();
      if (clean && !out.includes(clean)) out.push(clean);
    };
    push(this.src);
    for (const candidate of this.urls) push(candidate);
    return out;
  }

  #resolveZoomTarget() {
    if (this.#exhausted || !this.#loaded) return '';
    const explicit = this.zoomSrc.trim();
    if (explicit && this.#index === 0) return explicit;
    return this.#chain[this.#index] || '';
  }

  #resolveSizeSpec() {
    const raw = this.size.trim().toLowerCase();
    if (PRESET_SIZES.has(raw)) {
      return { presetClass: `size-${raw}`, sizeStyles: [] };
    }
    const pxMatch = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(raw);
    if (pxMatch) {
      const px = Math.max(12, Math.round(Number(pxMatch[1])));
      const fontPx = Math.max(10, Math.round(px * 0.42));
      return {
        presetClass: '',
        sizeStyles: [`--avatar-size:${px}px`, `--avatar-font-size:${fontPx}px`],
      };
    }
    return { presetClass: 'size-md', sizeStyles: [] };
  }

  template() {
    const chain = this.#resolveChain();
    const key = chain.join('\u0000');
    if (key !== this.#chainKey) {
      this.#chainKey = key;
      this.#chain = chain;
      this.#index = 0;
      this.#loaded = false;
      this.#exhausted = chain.length === 0;
    }

    const activeUrl = !this.#exhausted ? this.#chain[this.#index] || '' : '';
    const name = this.name.trim();
    const initial = firstInitial(name);
    const palette = paletteFor(name || activeUrl || 'yukilog');
    const altText = this.alt || name;
    const { presetClass, sizeStyles } = this.#resolveSizeSpec();
    const runtimeStyles = [`--avatar-bg:${palette}`, ...sizeStyles].join(';');
    const loadedClass = this.#loaded ? 'has-image' : '';

    const imgHtml = activeUrl
      ? html`<img
          class="avatar-img ${this.#loaded ? 'is-loaded' : ''}"
          src="${activeUrl}"
          alt="${altText}"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
        >`
      : '';

    if (this.zoomable) {
      const hasZoomTarget = Boolean(this.#resolveZoomTarget());
      const ariaLabel = altText || COMMON_COPY.picker.previewLargeAria;
      return html`
        <button
          type="button"
          class="avatar ${presetClass} is-zoomable ${loadedClass}"
          style="${runtimeStyles}"
          aria-label="${ariaLabel}"
          ${hasZoomTarget ? '' : 'disabled'}
        >
          <span class="avatar-initial" aria-hidden="true">${initial}</span>
          ${imgHtml}
        </button>
      `;
    }

    return html`
      <span
        class="avatar ${presetClass} ${loadedClass}"
        style="${runtimeStyles}"
        role="img"
        aria-label="${altText || initial}"
      >
        <span class="avatar-initial" aria-hidden="true">${initial}</span>
        ${imgHtml}
      </span>
    `;
  }

  onRendered() {
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    const hostEl = this.$('.avatar');
    const img = this.$('.avatar-img');
    const trigger = this.$('button.avatar');

    const syncZoomDisabled = () => {
      if (trigger) {
        trigger.disabled = !this.#resolveZoomTarget();
      }
    };

    const advanceOrExhaust = () => {
      this.#loaded = false;
      hostEl?.classList.remove('has-image');
      this.#index += 1;
      if (this.#index < this.#chain.length && img) {
        img.classList.remove('is-loaded');
        img.src = this.#chain[this.#index];
      } else {
        this.#exhausted = true;
        img?.remove();
      }
      syncZoomDisabled();
    };

    const markLoaded = () => {
      if (!img) return;
      if (!img.naturalWidth) {
        advanceOrExhaust();
        return;
      }
      this.#loaded = true;
      img.classList.add('is-loaded');
      hostEl?.classList.add('has-image');
      syncZoomDisabled();
    };

    if (img) {
      img.addEventListener('load', markLoaded, { signal });
      img.addEventListener('error', advanceOrExhaust, { signal });
      if (img.complete) {
        if (img.naturalWidth > 0) markLoaded();
        else if (img.currentSrc) advanceOrExhaust();
      }
    }

    if (trigger) {
      trigger.addEventListener(
        'click',
        (event) => {
          const target = this.#resolveZoomTarget();
          if (!target) return;
          event.stopPropagation();
          openImageViewer([{ src: target, alt: this.alt || this.name }], 0);
        },
        { signal },
      );
    }
  }
}

defineElement('yukilog-avatar', YukilogAvatar);
