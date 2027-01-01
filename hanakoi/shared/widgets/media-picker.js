/**
 * <yukilog-media-picker>：管理端共享媒体选择弹窗。
 * - 支持按用途分类筛选（全部 / 未使用 / 首屏背景 / 刊头背景 / 文章封面 / 系列封面 / 动态配图 / 正文媒体 / 头像）；
 * - 持久化弹窗外壳 + 局部 renderInto，输入搜索或切换分类绝不丢焦不闪屏；
 * - 支持图片 / GIF / 视频 / 音频预览（音视频自动渲染清晰徽章占位，跳过灯箱放大）；
 * - 支持可选 allow-upload 直传（通过外部注入 uploadHandler 属性，共享组件不硬耦合管理端 API）；
 * - 支持单选/多选、双击快选、右上小图标直达灯箱看高清大图。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { ADMIN_COPY } from '../copy/admin.js';
import { formatBytes } from '../core/format.js';
import { openImageViewer } from '../ui/image-viewer.js';
import { toast } from '../ui/toast.js';
import '../ui/modal.js';
import '../ui/button.js';
import '../ui/input.js';
import '../ui/empty.js';
import '../ui/icon.js';

const CATEGORY_ORDER = Object.freeze([
  'all',
  'unused',
  'current_doc',
  'local_draft',
  'used',
  'hero',
  'masthead',
  'article_cover',
  'series_cover',
  'dynamic',
  'inline',
  'avatar',
]);

const DEFAULT_UPLOAD_ACCEPT = 'image/*,video/mp4,video/webm,audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac';

const sheet = await loadStyleSheet(new URL('./media-picker.css', import.meta.url));

function resolveMediaUrl(item) {
  return item?.url || (item?.storage_key ? `/media/${item.storage_key}` : '');
}

function resolveAudioFormatLabel(item) {
  const mime = String(item?.media_type || '').toLowerCase();
  const name = String(item?.original_name || '').toLowerCase();
  const extMatch = name.match(/\.([a-z0-9]+)$/);
  if (extMatch) {
    const ext = extMatch[1];
    if (['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus', 'weba'].includes(ext)) {
      return ext.toUpperCase();
    }
  }
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('ogg')) return 'OGG';
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('flac')) return 'FLAC';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
  if (mime.includes('aac')) return 'AAC';
  if (mime.includes('opus')) return 'OPUS';
  if (mime.startsWith('audio/')) {
    const sub = mime.slice('audio/'.length).split(';')[0].replace(/^x-/, '').toUpperCase();
    if (sub) return sub;
  }
  return ADMIN_COPY.media.audioBadge;
}

function resolveVideoFormatLabel(item) {
  const mime = String(item?.media_type || '').toLowerCase();
  const name = String(item?.original_name || '').toLowerCase();
  const extMatch = name.match(/\.([a-z0-9]+)$/);
  if (extMatch) {
    const ext = extMatch[1];
    if (['mp4', 'webm', 'mov', 'm4v', 'mkv'].includes(ext)) {
      return ext.toUpperCase();
    }
  }
  if (mime.includes('webm')) return 'WEBM';
  if (mime.includes('mp4')) return 'MP4';
  if (mime.startsWith('video/')) {
    const sub = mime.slice('video/'.length).split(';')[0].replace(/^x-/, '').toUpperCase();
    if (sub) return sub;
  }
  return ADMIN_COPY.media.videoBadge;
}

export class YukilogMediaPicker extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['open', 'multiple', 'images-only', 'allow-upload', 'title', 'heading'];

  #mounted = false;
  #title = '';
  #media = [];
  #selected = new Set();
  #query = '';
  #category = 'all';
  #uploadHandler = null;
  #uploading = false;
  #uploadDone = 0;
  #uploadTotal = 0;

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      this.removeAttribute('title');
    }
  }

  get media() {
    return this.#media;
  }
  set media(list) {
    this.#media = Array.isArray(list) ? list : [];
    if (this.#mounted) this.#syncContent();
    else this.requestRender();
  }

  get uploadHandler() {
    return this.#uploadHandler;
  }
  set uploadHandler(fn) {
    this.#uploadHandler = typeof fn === 'function' ? fn : null;
  }

  get uploadFn() {
    return this.#uploadHandler;
  }
  set uploadFn(fn) {
    this.uploadHandler = fn;
  }

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    const next = Boolean(val);
    this.toggleAttribute('open', next);
    if (next) {
      this.#query = '';
      this.#category = 'all';
    }
    this.#syncModalState();
  }

  setSelected(ids) {
    this.#selected = new Set(Array.isArray(ids) ? ids.filter(Boolean) : ids ? [ids] : []);
    if (this.#mounted) this.#syncContent();
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'title' || name === 'heading') {
      if (next !== null) {
        this.#title = next;
        if (name === 'title') this.removeAttribute('title');
        const modal = this.$('yukilog-modal');
        if (modal) modal.heading = this.#title || COMMON_COPY.picker.mediaTitle;
      }
      return;
    }
    if (!this.#mounted) {
      super.attributeChangedCallback(name, _old, next);
      return;
    }
    if (name === 'open') {
      this.#syncModalState();
      return;
    }
    if (name === 'allow-upload') {
      this.#syncUploadControls();
      return;
    }
    if (name === 'images-only') {
      this.#syncUploadControls();
    }
    this.#syncContent();
  }

  #uploadAccept() {
    return this.hasAttribute('images-only') ? 'image/*' : DEFAULT_UPLOAD_ACCEPT;
  }

  #syncUploadControls() {
    const wrap = this.$('#picker-upload-wrap');
    const btn = this.$('#picker-upload-btn');
    const label = this.$('#picker-upload-label');
    const input = this.$('#picker-upload-input');
    const allow = this.hasAttribute('allow-upload');
    wrap?.classList.toggle('is-hidden', !allow);
    if (input) input.setAttribute('accept', this.#uploadAccept());
    if (btn) btn.toggleAttribute('loading', this.#uploading);
    if (label) {
      label.textContent = this.#uploading
        ? ADMIN_COPY.media.pickerUploading(this.#uploadDone, this.#uploadTotal)
        : ADMIN_COPY.media.pickerUploadBtn;
    }
  }

  async #handleUploadFiles(files) {
    if (!files.length || this.#uploading) return;
    if (typeof this.#uploadHandler !== 'function') {
      this.emit('upload', { files });
      return;
    }

    this.#uploading = true;
    this.#uploadDone = 0;
    this.#uploadTotal = files.length;
    this.#syncUploadControls();

    try {
      const onProgress = (done, total = files.length) => {
        this.#uploadDone = Math.max(0, Number(done) || 0);
        this.#uploadTotal = Math.max(1, Number(total) || files.length);
        this.#syncUploadControls();
      };
      const uploaded = await this.#uploadHandler(files, onProgress);
      const items = (Array.isArray(uploaded) ? uploaded : uploaded ? [uploaded] : []).filter(
        (m) => m && m.id,
      );
      if (items.length) {
        const existingById = new Map(this.#media.map((m) => [m.id, m]));
        const hasUsageMeta = this.#media.some((m) => Array.isArray(m._usages));
        const hasCurrentDoc = this.#media.some((m) => m._hasCurrentDocContext);
        const currentDocLabel = this.#media.find((m) => m._currentDocLabel)?._currentDocLabel || '';
        const uploadedIds = new Set(items.map((m) => m.id));
        const mergedFront = items.map((item) => {
          const existing = existingById.get(item.id);
          if (existing && Array.isArray(existing._usages) && !Array.isArray(item._usages)) {
            return {
              ...existing,
              ...item,
              _usages: existing._usages,
              _isUsed: existing._isUsed,
              _inCurrentDoc: existing._inCurrentDoc,
              _hasCurrentDocContext: existing._hasCurrentDocContext,
              _currentDocLabel: existing._currentDocLabel,
              _primaryCategory: existing._primaryCategory,
              _primaryLabel: existing._primaryLabel,
              _refs: existing._refs,
            };
          }
          if (hasUsageMeta && !Array.isArray(item._usages)) {
            return {
              ...item,
              _usages: ['unused'],
              _isUsed: false,
              _inCurrentDoc: false,
              _hasCurrentDocContext: hasCurrentDoc,
              _currentDocLabel: currentDocLabel,
              _primaryCategory: 'unused',
              _primaryLabel: ADMIN_COPY.media.categories.unused,
              _refs: [],
            };
          }
          return item;
        });
        this.#media = [...mergedFront, ...this.#media.filter((m) => !uploadedIds.has(m.id))];

        if (this.hasAttribute('multiple')) {
          for (const item of items) this.#selected.add(item.id);
        } else {
          this.#selected = new Set([items[0].id]);
        }

        this.#category = 'all';
        this.#query = '';
        const search = this.$('#picker-search');
        if (search && search.value) search.value = '';

        this.#syncContent();
        toast.success(ADMIN_COPY.media.pickerUploadedToast(items.length));
      }
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.media.uploadFailed);
    } finally {
      this.#uploading = false;
      this.#uploadDone = 0;
      this.#uploadTotal = 0;
      this.#syncUploadControls();
    }
  }

  #syncModalState() {
    if (!this.#mounted) {
      this.requestRender();
      return;
    }
    const modal = this.$('yukilog-modal');
    if (modal) modal.open = this.open;
    const search = this.$('#picker-search');
    if (search && search.value !== this.#query) search.value = this.#query;
    this.#syncUploadControls();
    if (this.open) this.#syncContent();
  }

  #confirm() {
    const picked = this.#media.filter((m) => this.#selected.has(m.id));
    this.open = false;
    this.emit('pick', { media: picked[0] ?? null, mediaList: picked });
  }

  #baseList() {
    const imagesOnly = this.hasAttribute('images-only');
    return this.#media.filter((item) => {
      if (imagesOnly && !item.media_type?.startsWith('image/')) return false;
      return true;
    });
  }

  #categoryOptions(base) {
    const hasUsageMeta = base.some((item) => Array.isArray(item._usages));
    if (!hasUsageMeta) return [];

    const labels = ADMIN_COPY.media.categories;
    const hasCurrentDoc = base.some((item) => item._hasCurrentDocContext);
    const currentDocLabel =
      base.find((item) => item._currentDocLabel)?._currentDocLabel || labels.current_doc;
    const counts = new Map();
    for (const key of CATEGORY_ORDER) counts.set(key, 0);
    counts.set('all', base.length);

    for (const item of base) {
      const usages = Array.isArray(item._usages) && item._usages.length ? item._usages : ['unused'];
      const isUsed = typeof item._isUsed === 'boolean' ? item._isUsed : !usages.includes('unused');
      if (isUsed) counts.set('used', (counts.get('used') || 0) + 1);
      for (const u of usages) {
        counts.set(u, (counts.get(u) || 0) + 1);
      }
    }

    return CATEGORY_ORDER.map((key) => ({
      key,
      label: key === 'current_doc' ? currentDocLabel : labels[key] || key,
      count: counts.get(key) || 0,
    })).filter(
      (opt) =>
        opt.key === 'all' ||
        opt.key === 'unused' ||
        (opt.key === 'current_doc' && hasCurrentDoc) ||
        (opt.key !== 'current_doc' && opt.count > 0),
    );
  }

  #syncFooter() {
    const btn = this.$('[data-act="confirm"]');
    if (!btn) return;
    btn.textContent = `${COMMON_COPY.actions.confirm}（${this.#selected.size}）`;
    if (this.#selected.size) btn.removeAttribute('disabled');
    else btn.setAttribute('disabled', '');
  }

  #syncContent() {
    const catHost = this.$('#picker-cats');
    const gridHost = this.$('#picker-grid');
    if (!catHost || !gridHost) return;

    const base = this.#baseList();
    const catOpts = this.#categoryOptions(base);

    if (catOpts.length) {
      if (!catOpts.some((opt) => opt.key === this.#category)) this.#category = 'all';
      renderInto(
        catHost,
        html`
          <div class="cat-bar" role="group">
            ${catOpts.map(
              (opt) => html`
                <button
                  class="cat-pill ${this.#category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''} ${opt.key === 'current_doc' ? 'is-current' : ''} ${opt.key === 'local_draft' ? 'is-local-draft' : ''} ${opt.key === 'used' ? 'is-used' : ''}"
                  type="button"
                  data-cat="${opt.key}"
                >
                  <span>${opt.label}</span>
                  <span class="cat-count">${opt.count}</span>
                </button>
              `,
            )}
          </div>
        `,
      );
      for (const btn of catHost.querySelectorAll('[data-cat]')) {
        btn.addEventListener('click', () => {
          const next = btn.dataset.cat || 'all';
          if (next === this.#category) return;
          this.#category = next;
          this.#syncContent();
        });
      }
    } else {
      catHost.replaceChildren();
    }

    const q = this.#query.trim().toLowerCase();
    const list = base.filter((item) => {
      if (this.#category !== 'all' && Array.isArray(item._usages)) {
        const isUsed = typeof item._isUsed === 'boolean' ? item._isUsed : !item._usages.includes('unused');
        if (this.#category === 'used') {
          if (!isUsed) return false;
        } else if (this.#category === 'unused') {
          if (isUsed) return false;
        } else if (!item._usages.includes(this.#category)) {
          return false;
        }
      }
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      renderInto(gridHost, html`<yukilog-empty text="${ADMIN_COPY.media.pickerEmpty}"></yukilog-empty>`);
      this.#syncFooter();
      return;
    }

    const imageGallery = [];
    const zoomIndexById = new Map();
    for (const item of list) {
      const mime = String(item.media_type || '').toLowerCase();
      if (!mime.startsWith('video/') && !mime.startsWith('audio/')) {
        zoomIndexById.set(item.id, imageGallery.length);
        imageGallery.push({ src: resolveMediaUrl(item), alt: item.original_name || '' });
      }
    }

    const c = ADMIN_COPY.media;
    renderInto(
      gridHost,
      html`
        <div class="grid">
          ${list.map((item) => {
            const selected = this.#selected.has(item.id);
            const mime = String(item.media_type || '').toLowerCase();
            const isVideo = mime.startsWith('video/');
            const isAudio = mime.startsWith('audio/');
            const isGif = mime === 'image/gif';
            const posterUrl = item.thumb_url || item.card_url || '';
            const src = posterUrl || resolveMediaUrl(item);
            const zoomIdx = zoomIndexById.get(item.id);
            const badgeLabel = item._primaryLabel || '';
            const isUnused = item._primaryCategory === 'unused';
            const isCurrentDoc = item._primaryCategory === 'current_doc';
            const isLocalDraft = item._primaryCategory === 'local_draft';
            const refs = Array.isArray(item._refs) ? item._refs : [];
            const refSummary = refs.length ? refs.join(' · ') : '';
            const semanticUsages = Array.isArray(item._usages)
              ? item._usages.filter((u) => u !== 'current_doc')
              : [];
            const extraCount = isCurrentDoc
              ? Math.max(0, semanticUsages.length - 1)
              : Math.max(0, (item._usages?.length || 1) - 1);
            return html`
              <div class="item ${selected ? 'is-selected' : ''} ${!isUnused ? 'is-used' : ''}" role="button" tabindex="0" data-id="${item.id}">
                <div class="thumb-wrap ${isAudio ? 'is-audio' : isVideo ? 'is-video' : ''}">
                  ${isAudio
                    ? html`
                        <div class="thumb-fallback is-audio">
                          <span class="audio-disc" aria-hidden="true">
                            <yukilog-icon name="music" size="22"></yukilog-icon>
                          </span>
                          <span class="media-ext-label">${resolveAudioFormatLabel(item)}</span>
                        </div>
                      `
                    : isVideo
                      ? posterUrl
                        ? html`
                            <img class="thumb" src="${posterUrl}" alt="${item.original_name}" loading="lazy">
                            <span class="video-play-overlay" aria-hidden="true">▶</span>
                          `
                        : html`
                            <div class="thumb-fallback is-video">
                              <span class="video-disc" aria-hidden="true">▶</span>
                              <span class="media-ext-label">${resolveVideoFormatLabel(item)}</span>
                            </div>
                          `
                      : html`<img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">`}
                  ${badgeLabel
                    ? html`<span class="usage-chip ${isUnused ? 'is-unused' : isCurrentDoc ? 'is-current' : isLocalDraft ? 'is-local-draft' : ''}" ${refSummary ? html`data-tip="${refSummary}" data-tip-pos="bottom"` : ''}>${badgeLabel}${extraCount ? ` +${extraCount}` : ''}</span>`
                    : ''}
                  ${isAudio
                    ? html`<span class="kind-chip is-audio">${c.audioBadge}</span>`
                    : isVideo
                      ? html`<span class="kind-chip is-video">${c.videoBadge}</span>`
                      : isGif
                        ? html`<span class="kind-chip is-gif">${c.gifBadge}</span>`
                        : ''}
                  ${selected
                    ? html`<span class="check-badge" aria-hidden="true"><yukilog-icon name="check" size="12"></yukilog-icon></span>`
                    : ''}
                  ${zoomIdx !== undefined
                    ? html`
                        <button
                          class="zoom-btn"
                          type="button"
                          data-zoom-idx="${zoomIdx}"
                          aria-label="${COMMON_COPY.picker.previewLargeAria}"
                        >
                          <yukilog-icon name="zoom-in" size="13"></yukilog-icon>
                        </button>
                      `
                    : ''}
                </div>
                <div class="meta">
                  <span class="name">${item.original_name}</span>
                  ${refSummary
                    ? html`<span class="ref-line" data-tip="${refSummary}">${refs[0]}${refs.length > 1 ? ` +${refs.length - 1}` : ''}</span>`
                    : html`<span class="size">${formatBytes(item.byte_size)}${item.width ? ` · ${item.width}×${item.height}` : ''}</span>`}
                </div>
              </div>
            `;
          })}
        </div>
      `,
    );

    const multiple = this.hasAttribute('multiple');
    for (const card of gridHost.querySelectorAll('.item')) {
      const toggle = () => {
        const id = card.dataset.id;
        if (multiple) {
          if (this.#selected.has(id)) this.#selected.delete(id);
          else this.#selected.add(id);
        } else {
          this.#selected = new Set([id]);
        }
        this.#syncSelectionDom(gridHost);
        this.#syncFooter();
      };
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
      card.addEventListener('dblclick', () => {
        this.#selected = new Set([card.dataset.id]);
        this.#confirm();
      });
    }

    for (const btn of gridHost.querySelectorAll('[data-zoom-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openImageViewer(imageGallery, Number(btn.dataset.zoomIdx) || 0);
      });
    }

    this.#syncFooter();
  }

  #syncSelectionDom(gridHost) {
    for (const card of gridHost.querySelectorAll('.item')) {
      const isSelected = this.#selected.has(card.dataset.id);
      card.classList.toggle('is-selected', isSelected);
      const wrap = card.querySelector('.thumb-wrap');
      const existing = wrap?.querySelector('.check-badge');
      if (isSelected && !existing && wrap) {
        const badge = document.createElement('span');
        badge.className = 'check-badge';
        badge.setAttribute('aria-hidden', 'true');
        const icon = document.createElement('yukilog-icon');
        icon.setAttribute('name', 'check');
        icon.setAttribute('size', '12');
        badge.appendChild(icon);
        wrap.appendChild(badge);
      } else if (!isSelected && existing) {
        existing.remove();
      }
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const title = this.#title || COMMON_COPY.picker.mediaTitle;

    return html`
      <yukilog-modal heading="${title}" size="xl" ${this.open ? 'open' : ''}>
        <div class="toolbar">
          <yukilog-input
            id="picker-search"
            placeholder="${ADMIN_COPY.media.pickerSearchPlaceholder}"
            value="${this.#query}"
          ></yukilog-input>
          <div class="toolbar-upload ${this.hasAttribute('allow-upload') ? '' : 'is-hidden'}" id="picker-upload-wrap">
            <yukilog-button id="picker-upload-btn" size="sm" tone="secondary" pill>
              <yukilog-icon name="upload" size="13"></yukilog-icon>
              <span id="picker-upload-label">${ADMIN_COPY.media.pickerUploadBtn}</span>
            </yukilog-button>
            <input
              id="picker-upload-input"
              class="visually-hidden"
              type="file"
              multiple
              accept="${this.#uploadAccept()}"
            >
          </div>
        </div>
        <div id="picker-cats"></div>
        <div class="grid-host" id="picker-grid"></div>
        <div slot="footer" class="footer-ops">
          <yukilog-button tone="ghost" pill data-act="cancel">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="ink" pill data-act="confirm" disabled>${COMMON_COPY.actions.confirm}（0）</yukilog-button>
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

    this.$('#picker-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#syncContent();
      },
      { signal: this.signal },
    );

    const fileInput = this.$('#picker-upload-input');
    this.$('#picker-upload-btn')?.addEventListener(
      'click',
      () => {
        if (this.#uploading) return;
        fileInput?.click();
      },
      { signal: this.signal },
    );

    fileInput?.addEventListener(
      'input',
      (e) => {
        e.stopPropagation();
      },
      { signal: this.signal },
    );
    fileInput?.addEventListener(
      'change',
      (e) => {
        e.stopPropagation();
        const files = [...(fileInput.files || [])];
        fileInput.value = '';
        if (files.length) void this.#handleUploadFiles(files);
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

    this.$('[data-act="confirm"]')?.addEventListener('click', () => this.#confirm(), { signal: this.signal });

    this.#syncUploadControls();
    this.#syncContent();
  }
}

defineElement('yukilog-media-picker', YukilogMediaPicker);
