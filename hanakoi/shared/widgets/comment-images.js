/**
 * <yukilog-comment-images>：评论附图圆角缩略图横排组件。
 * - 支持传入 `images` 数组属性（兼容 `thumb_url`/`thumbUrl`、`mime_type`/`media_type`/`mediaType`）；
 * - GIF 自动加载原图并显示角标；
 * - 内置点击打开全局 `openImageViewer` 灯箱（支持同条评论左右切换）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { openImageViewer } from '../ui/image-viewer.js';

const sheet = await loadStyleSheet(new URL('./comment-images.css', import.meta.url));

function normalizeImage(item) {
  if (!item || typeof item !== 'object') return null;
  const url = String(item.url || '').trim();
  if (!url) return null;
  const mime = String(
    item.mime_type || item.mimeType || item.media_type || item.mediaType || '',
  ).toLowerCase();
  const isGif = mime === 'image/gif' || /\.gif(?:$|\?)/i.test(url);
  const thumbUrl = isGif
    ? url
    : String(item.thumb_url || item.thumbUrl || url).trim() || url;
  return {
    url,
    thumbUrl,
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
    isGif,
    alt: String(item.alt || '').trim(),
  };
}

export class YukilogCommentImages extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['alt', 'compact'];

  #images = [];
  #renderAbort = null;

  get images() {
    return this.#images;
  }
  set images(val) {
    const raw = Array.isArray(val) ? val : [];
    this.#images = raw.map(normalizeImage).filter(Boolean);
    this.requestRender();
  }

  get alt() {
    return this.getAttribute('alt') || COMMON_COPY.commentMedia.imageAlt;
  }
  set alt(val) {
    if (val === null || val === undefined || val === '') this.removeAttribute('alt');
    else this.setAttribute('alt', String(val));
  }

  get compact() {
    return this.hasAttribute('compact');
  }
  set compact(val) {
    this.toggleAttribute('compact', Boolean(val));
  }

  onDisconnect() {
    this.#renderAbort?.abort();
    this.#renderAbort = null;
  }

  template() {
    if (!this.#images.length) return '';
    const fallbackAlt = this.alt;
    const gifLabel = COMMON_COPY.commentMedia.gifBadge;

    return html`
      <div class="comment-images">
        ${this.#images.map((img, idx) => {
          const itemAlt = img.alt || fallbackAlt;
          return html`
            <button
              type="button"
              class="comment-img-btn"
              data-idx="${idx}"
              aria-label="${itemAlt}"
            >
              <img
                src="${img.thumbUrl}"
                alt="${itemAlt}"
                loading="lazy"
                decoding="async"
                ${img.width > 0 ? html`width="${img.width}"` : ''}
                ${img.height > 0 ? html`height="${img.height}"` : ''}
              >
              ${img.isGif ? html`<span class="cm-gif-tag">${gifLabel}</span>` : ''}
            </button>
          `;
        })}
      </div>
    `;
  }

  onRendered() {
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    if (!this.#images.length) return;
    const fallbackAlt = this.alt;
    const viewerItems = this.#images.map((img) => ({
      src: img.url,
      alt: img.alt || fallbackAlt,
    }));

    for (const btn of this.$$('.comment-img-btn')) {
      btn.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          const idx = Number(btn.dataset.idx) || 0;
          openImageViewer(viewerItems, idx);
        },
        { signal },
      );
    }
  }
}

defineElement('yukilog-comment-images', YukilogCommentImages);
