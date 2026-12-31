/**
 * 评论区图片附件共享工具：
 * - 单条最多 3 张、单张 <= 2 MiB，支持 JPG/PNG/WebP/GIF；
 * - 超出 2 MiB 时先提醒用户，经确认后通过原生 Canvas 阶梯缩边压缩至 2 MiB 内（GIF 超限时明确提示将转为静态图）；
 * - 支持点击选图、Ctrl+V 粘贴截图与拖拽入图，局部 DOM 更新绝不丢失输入框焦点；
 * - 已发布评论展示圆角缩略图（GIF 直接播放动图），点击调用全局 openImageViewer 灯箱。
 */

import { html, renderInto } from './html.js';
import { COMMON_COPY } from '../copy/common.js';

export const MAX_COMMENT_IMAGES = 3;
export const MAX_COMMENT_IMAGE_BYTES = 2 * 1024 * 1024;
export const COMMENT_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
const COMPRESS_EDGES = [1440, 1200, 960, 720, 560];
const COMPRESS_QUALITIES = [0.84, 0.74, 0.62, 0.5, 0.38];

export function formatCommentImageSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function isSupportedCommentImage(file) {
  if (!file) return false;
  if (file.type && ALLOWED_MIMES.has(file.type.toLowerCase())) return true;
  return ALLOWED_EXT_RE.test(file.name || '');
}

export function isGifFile(file) {
  if (!file) return false;
  return (file.type || '').toLowerCase() === 'image/gif' || /\.gif$/i.test(file.name || '');
}

async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return {
        width: bmp.width,
        height: bmp.height,
        draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
        close: () => bmp.close?.(),
      };
    } catch {
      // 某些浏览器对特殊 GIF 的 createImageBitmap 支持不一，自动回退 <img> 解码
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * 原生 Canvas 压缩至 <= 2 MiB：优先尝试 WebP，回退白底 JPEG 阶梯降边降质。
 * 注：对超大 GIF 会提取首帧并转为静态压缩图。
 */
export async function compressCommentImage(file) {
  const src = await decodeImageSource(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas_unavailable');

    const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
    const prefersWebp = (file.type || '').toLowerCase() === 'image/png' || (file.type || '').toLowerCase() === 'image/webp';

    for (const maxEdge of COMPRESS_EDGES) {
      const scale = Math.min(1, maxEdge / Math.max(src.width, src.height));
      const w = Math.max(1, Math.round(src.width * scale));
      const h = Math.max(1, Math.round(src.height * scale));
      canvas.width = w;
      canvas.height = h;

      for (const quality of COMPRESS_QUALITIES) {
        if (prefersWebp) {
          ctx.clearRect(0, 0, w, h);
          src.draw(ctx, w, h);
          const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
          if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size <= MAX_COMMENT_IMAGE_BYTES) {
            return new File([webpBlob], `${baseName}.webp`, { type: 'image/webp' });
          }
        }
        // 白底绘制后转 JPEG，确保透明 PNG 在回退 JPEG 时不出现黑底
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        src.draw(ctx, w, h);
        const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (jpegBlob && jpegBlob.size <= MAX_COMMENT_IMAGE_BYTES) {
          return new File([jpegBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
        }
      }
    }
    throw new Error('compress_limit_exceeded');
  } finally {
    src.close?.();
  }
}

/** 构造评论提交体：无图沿用轻量 JSON，有图自动切换 multipart FormData。 */
export function buildCommentSubmitBody(fields, files = []) {
  if (!files?.length) {
    return {
      parent_id: fields.parent_id || null,
      reply_to_comment_id: fields.reply_to_comment_id || null,
      display_name: fields.display_name,
      email: fields.email || null,
      website: fields.website || null,
      content: fields.content,
    };
  }
  const fd = new FormData();
  fd.append('display_name', fields.display_name);
  if (fields.email) fd.append('email', fields.email);
  if (fields.website) fd.append('website', fields.website);
  fd.append('content', fields.content);
  if (fields.parent_id) fd.append('parent_id', fields.parent_id);
  if (fields.reply_to_comment_id) fd.append('reply_to_comment_id', fields.reply_to_comment_id);
  for (const file of files.slice(0, MAX_COMMENT_IMAGES)) {
    fd.append('image', file, file.name || 'image');
  }
  return fd;
}

/** 渲染已发布评论或后台审核卡上的缩略图横排（GIF 直接加载动图 URL）。 */
export function renderCommentImagesHtml(images, altText = COMMON_COPY.commentMedia.imageAlt) {
  const list = Array.isArray(images) ? images : [];
  if (!list.length) return '';
  return html`
    <div class="comment-images">
      ${list.map((img, idx) => {
        const fullUrl = img.url || '';
        const isGif = (img.mediaType || img.media_type || '').toLowerCase() === 'image/gif';
        const thumbUrl = isGif ? fullUrl : (img.thumbUrl || img.thumb_url || fullUrl);
        return html`
          <button
            type="button"
            class="comment-img-btn"
            data-cm-img-idx="${idx}"
            data-full-src="${fullUrl}"
            aria-label="${altText}"
          >
            <img src="${thumbUrl}" alt="${altText}" loading="lazy" decoding="async">
            ${isGif ? html`<span class="cm-gif-tag">GIF</span>` : ''}
          </button>
        `;
      })}
    </div>
  `;
}

/** 为容器内所有 .comment-images 绑定灯箱点击，同条评论内支持左右切换。 */
export function bindCommentImageLightboxes(container, openViewer, { signal } = {}) {
  if (!container || typeof openViewer !== 'function') return;
  for (const group of container.querySelectorAll('.comment-images')) {
    const btns = [...group.querySelectorAll('.comment-img-btn')];
    const viewerItems = btns.map((btn) => ({
      src: btn.dataset.fullSrc || '',
      alt: btn.getAttribute('aria-label') || '',
    }));
    btns.forEach((btn, idx) => {
      btn.addEventListener(
        'click',
        () => openViewer(viewerItems, idx),
        signal ? { signal } : undefined,
      );
    });
  }
}

/**
 * 评论输入框附图状态控制器（每页实例化 1 个，支持文章页与动态页复用）。
 */
export class CommentImagePicker {
  #items = [];
  #oversizeQueue = [];
  #compressing = false;
  #nextId = 1;
  #stripHost = null;
  #countEl = null;
  #pickBtn = null;
  #onToast = null;
  #onChange = null;

  get files() {
    return this.#items.map((item) => item.file);
  }

  get count() {
    return this.#items.length;
  }

  get hasPending() {
    return this.#items.length > 0 || this.#oversizeQueue.length > 0 || this.#compressing;
  }

  bind({
    form,
    textarea,
    pickBtn,
    countEl,
    fileInput,
    stripHost,
    signal,
    onExpand,
    onToast,
    onChange,
  }) {
    this.#stripHost = stripHost || null;
    this.#countEl = countEl || null;
    this.#pickBtn = pickBtn || null;
    this.#onToast = onToast || null;
    this.#onChange = onChange || null;

    if (pickBtn && fileInput) {
      pickBtn.addEventListener(
        'click',
        () => {
          onExpand?.();
          fileInput.click();
        },
        signal ? { signal } : undefined,
      );
      fileInput.addEventListener(
        'change',
        () => {
          if (fileInput.files?.length) {
            this.addFiles(fileInput.files);
            onExpand?.();
          }
          fileInput.value = '';
        },
        signal ? { signal } : undefined,
      );
    }

    if (textarea) {
      textarea.addEventListener(
        'paste',
        (event) => {
          const dt = event.clipboardData;
          if (!dt) return;
          const pasted = [];
          if (dt.items?.length) {
            for (const item of dt.items) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const f = item.getAsFile();
                if (f) pasted.push(f);
              }
            }
          } else if (dt.files?.length) {
            for (const f of dt.files) {
              if (isSupportedCommentImage(f)) pasted.push(f);
            }
          }
          if (!pasted.length) return;
          event.preventDefault();
          onExpand?.();
          this.addFiles(pasted);
        },
        signal ? { signal } : undefined,
      );
    }

    if (form) {
      let dragDepth = 0;
      const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
      form.addEventListener(
        'dragenter',
        (e) => {
          if (!hasFiles(e)) return;
          dragDepth += 1;
          form.classList.add('is-dragover');
        },
        signal ? { signal } : undefined,
      );
      form.addEventListener(
        'dragover',
        (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
        },
        signal ? { signal } : undefined,
      );
      form.addEventListener(
        'dragleave',
        () => {
          dragDepth = Math.max(0, dragDepth - 1);
          if (dragDepth === 0) form.classList.remove('is-dragover');
        },
        signal ? { signal } : undefined,
      );
      form.addEventListener(
        'drop',
        (e) => {
          dragDepth = 0;
          form.classList.remove('is-dragover');
          const dropped = e.dataTransfer?.files;
          if (!dropped?.length) return;
          e.preventDefault();
          onExpand?.();
          this.addFiles(dropped);
        },
        signal ? { signal } : undefined,
      );
    }

    this.render();
  }

  addFiles(fileList) {
    const cm = COMMON_COPY.commentMedia;
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    let slots = MAX_COMMENT_IMAGES - this.#items.length - this.#oversizeQueue.length;
    if (slots <= 0) {
      this.#onToast?.('error', cm.imageLimitReached);
      return;
    }

    let skippedUnsupported = false;
    let skippedOverflow = false;

    for (const file of incoming) {
      if (!isSupportedCommentImage(file)) {
        skippedUnsupported = true;
        continue;
      }
      if (slots <= 0) {
        skippedOverflow = true;
        break;
      }
      if (file.size <= MAX_COMMENT_IMAGE_BYTES) {
        this.#items.push({
          id: this.#nextId++,
          file,
          url: URL.createObjectURL(file),
          isGif: isGifFile(file),
        });
      } else {
        this.#oversizeQueue.push({
          file,
          isGif: isGifFile(file),
        });
      }
      slots -= 1;
    }

    if (skippedUnsupported) this.#onToast?.('error', cm.imageUnsupported);
    if (skippedOverflow) this.#onToast?.('error', cm.imageLimitReached);

    this.render();
    this.#onChange?.();
  }

  remove(id) {
    const idx = this.#items.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const [removed] = this.#items.splice(idx, 1);
    if (removed?.url) URL.revokeObjectURL(removed.url);
    this.render();
    this.#onChange?.();
  }

  cancelOversize() {
    if (!this.#oversizeQueue.length || this.#compressing) return;
    this.#oversizeQueue = [];
    this.render();
    this.#onChange?.();
  }

  async confirmCompress() {
    if (!this.#oversizeQueue.length || this.#compressing) return;
    const cm = COMMON_COPY.commentMedia;
    this.#compressing = true;
    this.render();

    const queue = this.#oversizeQueue;
    this.#oversizeQueue = [];
    let failed = 0;

    for (const entry of queue) {
      if (this.#items.length >= MAX_COMMENT_IMAGES) break;
      try {
        const compressed = await compressCommentImage(entry.file);
        this.#items.push({
          id: this.#nextId++,
          file: compressed,
          url: URL.createObjectURL(compressed),
          isGif: false,
        });
      } catch {
        failed += 1;
      }
    }

    this.#compressing = false;
    if (failed > 0) this.#onToast?.('error', cm.compressFailed);
    this.render();
    this.#onChange?.();
  }

  clear() {
    for (const item of this.#items) {
      if (item.url) URL.revokeObjectURL(item.url);
    }
    this.#items = [];
    this.#oversizeQueue = [];
    this.#compressing = false;
    this.render();
    this.#onChange?.();
  }

  render() {
    if (this.#countEl) {
      this.#countEl.textContent = this.#items.length
        ? `${this.#items.length}/${MAX_COMMENT_IMAGES}`
        : '';
    }
    if (this.#pickBtn) {
      this.#pickBtn.disabled = this.#items.length >= MAX_COMMENT_IMAGES || this.#compressing;
    }

    const host = this.#stripHost;
    if (!host) return;
    const cm = COMMON_COPY.commentMedia;

    if (!this.#items.length && !this.#oversizeQueue.length && !this.#compressing) {
      host.replaceChildren();
      return;
    }

    const hasOversize = this.#oversizeQueue.length > 0;
    const hasOversizeGif = this.#oversizeQueue.some((entry) => entry.isGif);
    const summaryLabel = this.#oversizeQueue
      .map((entry) => `${entry.file.name || cm.imageAlt}（${formatCommentImageSize(entry.file.size)}）`)
      .join('、');

    renderInto(
      host,
      html`
        ${this.#items.length
          ? html`
              <div class="cm-pending-list">
                ${this.#items.map(
                  (item) => html`
                    <div class="cm-pending-item">
                      <img src="${item.url}" alt="${cm.imageAlt}">
                      ${item.isGif ? html`<span class="cm-gif-tag">GIF</span>` : ''}
                      <button
                        type="button"
                        class="cm-pending-remove"
                        data-rm-img="${item.id}"
                        aria-label="${cm.removeImageAria}"
                      >×</button>
                    </div>
                  `,
                )}
              </div>
            `
          : ''}
        ${hasOversize || this.#compressing
          ? html`
              <div class="cm-oversize-prompt" role="status">
                <p class="cm-oversize-text">
                  ${this.#compressing
                    ? cm.compressing
                    : hasOversizeGif
                      ? cm.oversizeGifPrompt(summaryLabel)
                      : cm.oversizePrompt(summaryLabel)}
                </p>
                ${this.#compressing
                  ? ''
                  : html`
                      <div class="cm-oversize-actions">
                        <yukilog-button size="sm" tone="primary" pill data-cm-compress="1">
                          ${cm.compressAndAdd}
                        </yukilog-button>
                        <yukilog-button size="sm" tone="secondary" pill data-cm-cancel="1">
                          ${COMMON_COPY.actions.cancel}
                        </yukilog-button>
                      </div>
                    `}
              </div>
            `
          : ''}
      `,
    );

    for (const btn of host.querySelectorAll('[data-rm-img]')) {
      btn.addEventListener('click', () => this.remove(Number(btn.dataset.rmImg)));
    }
    host.querySelector('[data-cm-compress]')?.addEventListener('click', () => {
      void this.confirmCompress();
    });
    host.querySelector('[data-cm-cancel]')?.addEventListener('click', () => {
      this.cancelOversize();
    });
  }
}
