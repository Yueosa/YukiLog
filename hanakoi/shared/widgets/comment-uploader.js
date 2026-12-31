/**
 * <yukilog-comment-uploader compact disabled hide-trigger>：
 * 评论附图上传组件（独立封装多图上限校验、单图 2 MiB 限制、GIF 识别、超限确认压缩与本地缩略图预览）。
 * - 拦截内部原生 <input type="file"> 的 change/input 事件冒泡，统一派发自定义 change 事件（detail: { count, files, hasPending }）；
 * - 暴露属性与方法：files、count、hasFiles、hasPending、compressing、disabled、compact、max、clear()、pick()、addFiles(fileList)、handlePaste(event)。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import {
  COMMENT_IMAGE_ACCEPT,
  MAX_COMMENT_IMAGE_BYTES,
  MAX_COMMENT_IMAGES,
  compressCommentImage,
  formatCommentImageSize,
  isGifFile,
  isSupportedCommentImage,
} from '../core/comment-media.js';
import { COMMON_COPY } from '../copy/common.js';
import '../ui/button.js';
import '../ui/icon.js';
import { toast } from '../ui/toast.js';

const sheet = await loadStyleSheet(new URL('./comment-uploader.css', import.meta.url));

export class YukilogCommentUploader extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['compact', 'disabled', 'hide-trigger', 'max', 'label', 'strip-position'];

  #mounted = false;
  #bound = false;
  #items = [];
  #oversizeQueue = [];
  #compressing = false;
  #nextId = 1;
  #dragDepth = 0;
  #stripAbort = null;

  get files() {
    return this.#items.map((item) => item.file);
  }

  get count() {
    return this.#items.length;
  }

  get hasFiles() {
    return this.#items.length > 0;
  }

  get hasPending() {
    return this.#items.length > 0 || this.#oversizeQueue.length > 0 || this.#compressing;
  }

  get compressing() {
    return this.#compressing;
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }
  set disabled(val) {
    this.toggleAttribute('disabled', Boolean(val));
  }

  get compact() {
    return this.hasAttribute('compact');
  }
  set compact(val) {
    this.toggleAttribute('compact', Boolean(val));
  }

  get max() {
    const raw = Number(this.getAttribute('max'));
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : MAX_COMMENT_IMAGES;
  }
  set max(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) this.removeAttribute('max');
    else this.setAttribute('max', String(Math.floor(n)));
  }

  onConnect() {
    for (const item of this.#items) {
      if (!item.url && item.file) {
        item.url = URL.createObjectURL(item.file);
      }
    }
  }

  onDisconnect() {
    this.#stripAbort?.abort();
    this.#stripAbort = null;
    this.#bound = false;
    this.#revokeAll();
  }

  #revokeAll() {
    for (const item of this.#items) {
      if (item.url) {
        URL.revokeObjectURL(item.url);
        item.url = '';
      }
    }
  }

  #emitChange() {
    this.emit('change', {
      count: this.#items.length,
      files: this.files,
      hasPending: this.hasPending,
    });
  }

  pick() {
    if (this.disabled || this.#compressing || this.#items.length >= this.max) return;
    this.$('#file-input')?.click();
  }

  addFiles(fileList) {
    if (this.disabled) return;
    const cm = COMMON_COPY.commentMedia;
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    const maxCount = this.max;
    let slots = maxCount - this.#items.length - this.#oversizeQueue.length;
    if (slots <= 0) {
      toast.error(cm.imageLimitReached);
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

    if (skippedUnsupported) toast.error(cm.imageUnsupported);
    if (skippedOverflow) toast.error(cm.imageLimitReached);

    this.#syncView();
    this.#emitChange();
  }

  /** 从粘贴事件提取图片文件并导入，返回是否命中图片粘贴。 */
  handlePaste(event) {
    if (this.disabled) return false;
    const dt = event?.clipboardData;
    if (!dt) return false;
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
    if (!pasted.length) return false;
    event.preventDefault();
    this.addFiles(pasted);
    return true;
  }

  remove(id) {
    const idx = this.#items.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const [removed] = this.#items.splice(idx, 1);
    if (removed?.url) URL.revokeObjectURL(removed.url);
    this.#syncView();
    this.#emitChange();
  }

  cancelOversize() {
    if (!this.#oversizeQueue.length || this.#compressing) return;
    this.#oversizeQueue = [];
    this.#syncView();
    this.#emitChange();
  }

  async confirmCompress() {
    if (!this.#oversizeQueue.length || this.#compressing) return;
    const cm = COMMON_COPY.commentMedia;
    this.#compressing = true;
    this.#syncView();

    const queue = this.#oversizeQueue;
    this.#oversizeQueue = [];
    let failed = 0;

    for (const entry of queue) {
      if (this.#items.length >= this.max) break;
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
    if (failed > 0) toast.error(cm.compressFailed);
    this.#syncView();
    this.#emitChange();
  }

  clear() {
    this.#revokeAll();
    this.#items = [];
    this.#oversizeQueue = [];
    this.#compressing = false;
    const input = this.$('#file-input');
    if (input) input.value = '';
    this.#syncView();
    this.#emitChange();
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const cm = COMMON_COPY.commentMedia;
    const labelText = this.getAttribute('label') || cm.addImageBtn;

    return html`
      <div class="uploader" id="uploader">
        <input
          type="file"
          id="file-input"
          class="file-input"
          accept="${COMMENT_IMAGE_ACCEPT}"
          multiple
        >
        <div class="trigger-row">
          <yukilog-button
            id="pick-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${cm.addImageTip}"
            data-tip-align="start"
            aria-label="${cm.addImageTip}"
          >
            <yukilog-icon name="media" size="14"></yukilog-icon>
            <span class="trigger-label" id="trigger-label">${labelText}</span>
            <span class="trigger-count" id="trigger-count"></span>
          </yukilog-button>
          <slot></slot>
        </div>
        <div class="strip" id="strip"></div>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      this.#bindShell();
    }
    this.#syncView();
  }

  #bindShell() {
    const uploader = this.$('#uploader');
    const fileInput = this.$('#file-input');
    const pickBtn = this.$('#pick-btn');
    const opts = { signal: this.signal };

    pickBtn?.addEventListener('click', () => this.pick(), opts);

    if (fileInput) {
      // 严禁让原生 <input type="file"> 的 input/change 事件穿透 Shadow DOM 撞名覆盖 detail
      fileInput.addEventListener('input', (event) => event.stopPropagation(), opts);
      fileInput.addEventListener(
        'change',
        (event) => {
          event.stopPropagation();
          if (fileInput.files?.length) {
            this.addFiles(fileInput.files);
          }
          fileInput.value = '';
        },
        opts,
      );
    }

    if (uploader) {
      const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
      uploader.addEventListener(
        'dragenter',
        (e) => {
          if (this.disabled || !hasFiles(e)) return;
          this.#dragDepth += 1;
          uploader.classList.add('is-dragover');
        },
        opts,
      );
      uploader.addEventListener(
        'dragover',
        (e) => {
          if (this.disabled || !hasFiles(e)) return;
          e.preventDefault();
        },
        opts,
      );
      uploader.addEventListener(
        'dragleave',
        () => {
          this.#dragDepth = Math.max(0, this.#dragDepth - 1);
          if (this.#dragDepth === 0) uploader.classList.remove('is-dragover');
        },
        opts,
      );
      uploader.addEventListener(
        'drop',
        (e) => {
          this.#dragDepth = 0;
          uploader.classList.remove('is-dragover');
          if (this.disabled) return;
          const dropped = e.dataTransfer?.files;
          if (!dropped?.length) return;
          e.preventDefault();
          this.addFiles(dropped);
        },
        opts,
      );
    }
  }

  #syncView() {
    if (!this.#mounted) return;
    const cm = COMMON_COPY.commentMedia;
    const maxCount = this.max;

    const labelEl = this.$('#trigger-label');
    if (labelEl) {
      labelEl.textContent = this.getAttribute('label') || cm.addImageBtn;
    }

    const countEl = this.$('#trigger-count');
    if (countEl) {
      countEl.textContent = this.#items.length ? `${this.#items.length}/${maxCount}` : '';
    }

    const pickBtn = this.$('#pick-btn');
    if (pickBtn) {
      pickBtn.disabled = this.disabled || this.#compressing || this.#items.length >= maxCount;
    }

    const strip = this.$('#strip');
    if (!strip) return;

    this.#stripAbort?.abort();
    this.#stripAbort = new AbortController();
    const { signal } = this.#stripAbort;

    if (!this.#items.length && !this.#oversizeQueue.length && !this.#compressing) {
      strip.replaceChildren();
      return;
    }

    const hasOversize = this.#oversizeQueue.length > 0;
    const hasOversizeGif = this.#oversizeQueue.some((entry) => entry.isGif);
    const summaryLabel = this.#oversizeQueue
      .map((entry) =>
        cm.oversizeItemLabel(entry.file.name || cm.imageAlt, formatCommentImageSize(entry.file.size)),
      )
      .join(cm.oversizeListSeparator);

    renderInto(
      strip,
      html`
        ${this.#items.length
          ? html`
              <div class="pending-list">
                ${this.#items.map(
                  (item) => html`
                    <div class="pending-item">
                      <img src="${item.url}" alt="${cm.imageAlt}">
                      ${item.isGif ? html`<span class="gif-tag">${cm.gifBadge}</span>` : ''}
                      <button
                        type="button"
                        class="pending-remove"
                        data-rm-id="${item.id}"
                        aria-label="${cm.removeImageAria}"
                      >
                        <yukilog-icon name="close" size="11"></yukilog-icon>
                      </button>
                    </div>
                  `,
                )}
              </div>
            `
          : ''}
        ${hasOversize || this.#compressing
          ? html`
              <div class="oversize-prompt" role="status">
                <p class="oversize-text">
                  ${this.#compressing
                    ? cm.compressing
                    : hasOversizeGif
                      ? cm.oversizeGifPrompt(summaryLabel)
                      : cm.oversizePrompt(summaryLabel)}
                </p>
                ${this.#compressing
                  ? ''
                  : html`
                      <div class="oversize-actions">
                        <yukilog-button size="sm" tone="primary" pill data-act="compress">
                          ${cm.compressAndAdd}
                        </yukilog-button>
                        <yukilog-button size="sm" tone="secondary" pill data-act="cancel">
                          ${COMMON_COPY.actions.cancel}
                        </yukilog-button>
                      </div>
                    `}
              </div>
            `
          : ''}
      `,
    );

    for (const btn of strip.querySelectorAll('[data-rm-id]')) {
      btn.addEventListener(
        'click',
        () => this.remove(Number(btn.dataset.rmId)),
        { signal },
      );
    }
    strip.querySelector('[data-act="compress"]')?.addEventListener(
      'click',
      () => void this.confirmCompress(),
      { signal },
    );
    strip.querySelector('[data-act="cancel"]')?.addEventListener(
      'click',
      () => this.cancelOversize(),
      { signal },
    );
  }
}

defineElement('yukilog-comment-uploader', YukilogCommentUploader);
