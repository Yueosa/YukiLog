/**
 * 管理端独立动态编辑与发布工作台：<yukilog-admin-dynamic-edit>
 * - 顶栏：共享 <yukilog-back-pill> 来源感知返回 + 字数/配图统计 + 写作/预览切换 + 保存草稿/发布（Ctrl+S）；
 * - 左栏：全高 <yukilog-editor>（CodeMirror 6）与原位实时预览（含心情与配图九宫格）并存切换不丢状态；
 * - 右栏：
 *   1. 此刻心情：完全自定义输入框 + 精选预设心情与历史心情快捷胶囊双向联动；
 *   2. 配图画廊（最多 9 张）：支持点击上传、拖拽上传、Ctrl+V 粘贴上传与分类媒体库选图；
 *      已选图片支持点击全屏灯箱放大、左右调序与一键移除。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes, formatDate } from '../../shared/core/format.js';
import {
  DYNAMIC_SHARE_ITEMS,
  dynamicSharePath,
  handleDynamicShareAction,
  shortDynamicId,
} from '../../shared/core/yukilog-share.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { toast } from '../../shared/components/toast.js';
import { isImageViewerOpen, openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import '../components/punctuation-modal.js';
import { adminStore } from '../state/store.js';
import { createMediaUploadQueue, normalizePastedMediaFile } from '../state/upload-batch.js';
import { classifyMediaList, describeMediaRefs } from '../state/media-usage.js';

const MAX_MEDIA = 9;
const IS_APPLE_PLATFORM =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const MODE_TOGGLE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘E' : 'Ctrl+E';

const sheet = await loadStyleSheet(new URL('./dynamic-edit.css', import.meta.url));

function countWords(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

export class YukilogAdminDynamicEdit extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['dynamic-id'];

  #mounted = false;
  #loadedId = '__init__';
  #mode = 'write'; // write | preview
  #previewHtml = '';
  #previewCachedSource = null;
  #previewTimer = 0;
  #previewAbort = null;
  #previewInflight = null;
  #savedEditorScrollTop = null;
  #saving = false;
  #withdrawing = false;
  #savedSnapshot = '';
  #lastDirty = false;
  #uploadState = null;
  #uploadQueue = null;
  #runDupCount = 0;
  #runFirstSimilar = null;
  #draft = this.#blankDraft();

  #blankDraft() {
    return {
      id: null,
      short_id: '',
      content_markdown: '',
      mood: '',
      allow_comments: true,
      media_ids: [],
      status: 'draft',
      published_at: null,
      created_at: null,
      updated_at: null,
    };
  }

  onConnect() {
    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.some((s) => ['dynamics', 'media'].includes(s))) return;
        }
        if (!this.#mounted) return;
        const id = this.getAttribute('dynamic-id') || '';
        if (id && !this.#draft.id && adminStore.dynamics.some((d) => d.id === id)) {
          this.#loadedId = '__reload__';
          void this.#syncDynamic();
          return;
        }
        this.#renderMoodPresets();
        this.#renderMediaGallery();
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void this.#save(false);
          return;
        }
        if (
          !e.isComposing &&
          !e.altKey &&
          !e.shiftKey &&
          (IS_APPLE_PLATFORM ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
          (e.code === 'KeyE' || e.key?.toLowerCase() === 'e')
        ) {
          if (this.#hasOpenModal()) return;
          e.preventDefault();
          e.stopPropagation();
          this.#setMode(this.#mode === 'preview' ? 'write' : 'preview', { focusEditor: true });
        }
      },
      { capture: true, signal: this.signal },
    );

    // 支持页面内直接 Ctrl+V 粘贴剪贴板图片作为动态配图（泛名自动按动态与时间戳命名）
    window.addEventListener(
      'paste',
      (event) => {
        const prefix = this.#draft.short_id ? `dynamic-${this.#draft.short_id}` : 'dynamic';
        const files = [...(event.clipboardData?.files || [])]
          .filter((f) => f.type.startsWith('image/'))
          .map((f, idx) => normalizePastedMediaFile(f, prefix, idx));
        if (!files.length) return;
        event.preventDefault();
        void this.#uploadImages(files);
      },
      { signal: this.signal },
    );

    void this.#syncDynamic();
  }

  #currentMediaContext() {
    return {
      kind: 'dynamic',
      id: this.#draft.id || null,
      body: this.#draft.content_markdown || '',
      mediaIds: Array.isArray(this.#draft.media_ids) ? this.#draft.media_ids : [],
    };
  }

  #cancelPreviewWork({ resetCache = false } = {}) {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    this.#previewAbort?.abort();
    this.#previewAbort = null;
    this.#previewInflight = null;
    if (resetCache) {
      this.#previewHtml = '';
      this.#previewCachedSource = null;
      this.#savedEditorScrollTop = null;
    }
  }

  #hasOpenModal() {
    if (isImageViewerOpen() || this.$('yukilog-media-picker')?.open || this.$('#dyn-punct-modal')?.open) {
      return true;
    }
    return Boolean(
      document.querySelector(
        'yukilog-modal[open], yukilog-confirm-modal[open], yukilog-dispatch-modal[open]',
      ),
    );
  }

  #setMode(nextMode, { focusEditor = false } = {}) {
    const target = nextMode === 'preview' ? 'preview' : 'write';
    if (target === this.#mode) return;
    if (target === 'preview') {
      this.#savedEditorScrollTop = this.$('yukilog-editor')?.getScrollTop?.() ?? null;
      this.#mode = 'preview';
      this.#syncModeView();
      this.#renderPreviewCard();
      if (this.#previewCachedSource !== this.#draft.content_markdown) {
        void this.#loadPreview();
      }
      return;
    }
    const savedTop = this.#savedEditorScrollTop;
    this.#mode = 'write';
    this.#syncModeView();
    const ed = this.$('yukilog-editor');
    if (Number.isFinite(savedTop)) ed?.setScrollTop?.(savedTop);
    if (focusEditor) ed?.focus?.({ preventScroll: true });
    if (Number.isFinite(savedTop)) {
      requestAnimationFrame(() => {
        if (this.#mode !== 'write') return;
        ed?.setScrollTop?.(savedTop);
        if (focusEditor) ed?.focus?.({ preventScroll: true });
      });
    }
  }

  onDisconnect() {
    this.#cancelPreviewWork();
    this.#uploadQueue?.destroy();
    this.#uploadQueue = null;
    this.#uploadState = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'dynamic-id') {
      void this.#syncDynamic();
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #snapshotDraft() {
    return JSON.stringify({
      content_markdown: String(this.#draft.content_markdown ?? ''),
      mood: String(this.#draft.mood ?? ''),
      allow_comments: Boolean(this.#draft.allow_comments),
      media_ids: Array.isArray(this.#draft.media_ids) ? [...this.#draft.media_ids] : [],
    });
  }

  #markClean() {
    this.#savedSnapshot = this.#snapshotDraft();
    this.#lastDirty = false;
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  #notifyDirty(force = false) {
    const dirty = this.hasUnsavedChanges();
    if (force || dirty !== this.#lastDirty) {
      this.#lastDirty = dirty;
      window.dispatchEvent(new Event('yukilog:dirty-change'));
    }
  }

  hasUnsavedChanges() {
    if (!this.#savedSnapshot) return false;
    return this.#snapshotDraft() !== this.#savedSnapshot;
  }

  async #syncDynamic() {
    const id = this.getAttribute('dynamic-id') || '';
    if (id === this.#loadedId) return;
    this.#uploadQueue?.destroy();
    this.#uploadQueue = null;
    this.#uploadState = null;
    this.#runDupCount = 0;
    this.#runFirstSimilar = null;
    this.#loadedId = id;
    this.#savedSnapshot = '';
    this.#mode = 'write';
    this.#cancelPreviewWork({ resetCache: true });
    this.$('#dyn-back-pill')?.refresh?.();
    if (this.#mounted) this.#syncDropStatus();

    if (!id) {
      this.#draft = this.#blankDraft();
      this.#markClean();
      if (this.#mounted) this.#syncAllFields();
      return;
    }

    const cached = adminStore.dynamics.find((d) => d.id === id);
    if (cached) {
      this.#draft = {
        id: cached.id,
        short_id: cached.short_id || shortDynamicId(cached.id),
        content_markdown: cached.content_markdown,
        mood: cached.mood || '',
        allow_comments: cached.allow_comments,
        media_ids: (cached.media || []).map((m) => m.id),
        status: cached.status,
        published_at: cached.published_at,
        created_at: cached.created_at,
        updated_at: cached.updated_at,
      };
      this.#markClean();
      if (this.#mounted) this.#syncAllFields();
      return;
    }

    this.#notifyDirty(true);
    try {
      const data = await adminApi.getDynamic(id);
      if (this.#loadedId !== id) return;
      this.#draft = {
        id: data.id,
        short_id: data.short_id || shortDynamicId(data.id),
        content_markdown: data.content_markdown,
        mood: data.mood || '',
        allow_comments: data.allow_comments,
        media_ids: (data.media || []).map((m) => m.id),
        status: data.status,
        published_at: data.published_at,
        created_at: data.created_at,
        updated_at: data.updated_at,
      };
      this.#markClean();
      if (this.#mounted) this.#syncAllFields();
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.dynamics.loadFailed);
    }
  }

  #allMoodChoices() {
    const set = new Set(ADMIN_COPY.dynamics.presetMoods);
    for (const d of adminStore.dynamics) {
      const m = (d.mood || '').trim();
      if (m) set.add(m);
    }
    return [...set];
  }

  #syncCounters() {
    const c = ADMIN_COPY.dynamics;
    const stats = this.$('#dyn-stats');
    if (stats) {
      stats.textContent = `${c.wordCount(countWords(this.#draft.content_markdown))} · ${c.mediaCount(this.#draft.media_ids.length)}`;
    }
    const mediaBadge = this.$('#media-count-badge');
    if (mediaBadge) {
      mediaBadge.textContent = c.mediaCount(this.#draft.media_ids.length);
    }
  }

  #syncStatusFoot() {
    const host = this.$('#status-meta');
    if (!host) return;
    const c = ADMIN_COPY.dynamics;
    const isPub = this.#draft.status === 'published';
    renderInto(
      host,
      html`
        <yukilog-badge tone="${isPub ? 'success' : 'warn'}">
          ${COMMON_COPY.status[this.#draft.status] || this.#draft.status}
        </yukilog-badge>
        <span class="foot-time">
          ${this.#draft.updated_at
            ? c.timeAt(c.updatedLabel, formatDate(this.#draft.updated_at, { withTime: true }))
            : c.draftUnpublished}
        </span>
      `,
    );
  }

  #syncModeView() {
    const seg = this.$('[data-role="mode"]');
    if (seg && seg.value !== this.#mode) seg.value = this.#mode;
    this.$('#editor-pane')?.classList.toggle('is-hidden', this.#mode !== 'write');
    this.$('#preview-pane')?.classList.toggle('is-hidden', this.#mode !== 'preview');
  }

  #syncBusyButtons() {
    for (const sel of ['#btn-save-draft', '#btn-publish', '#btn-save-update']) {
      const btn = this.$(sel);
      if (!btn) continue;
      if (this.#saving) btn.setAttribute('loading', '');
      else btn.removeAttribute('loading');
    }
    const withdrawBtn = this.$('#btn-withdraw');
    if (withdrawBtn) {
      if (this.#withdrawing) withdrawBtn.setAttribute('loading', '');
      else withdrawBtn.removeAttribute('loading');
    }
    const pushBtn = this.$('#dyn-push-btn');
    if (pushBtn) {
      pushBtn.toggleAttribute('disabled', this.#saving || this.#withdrawing);
    }
  }

  #syncActionButtons() {
    const isPub = Boolean(this.#draft?.id && this.#draft?.status === 'published');
    const pubLink = this.$('#dyn-public-link');
    if (pubLink) {
      pubLink.classList.toggle('is-hidden', !isPub);
      if (isPub) pubLink.setAttribute('href', dynamicSharePath(this.#draft));
    }
    this.$('#dyn-push-btn')?.classList.toggle('is-hidden', !isPub);
    this.$('#btn-withdraw')?.classList.toggle('is-hidden', !isPub);
    this.$('#btn-save-update')?.classList.toggle('is-hidden', !isPub);
    this.$('#btn-save-draft')?.classList.toggle('is-hidden', isPub);
    this.$('#btn-publish')?.classList.toggle('is-hidden', isPub);
    this.#syncBusyButtons();
  }

  #syncDropStatus() {
    const c = ADMIN_COPY.dynamics;
    const zone = this.$('#upload-zone');
    const titleEl = this.$('#upload-title');
    const hintEl = this.$('#upload-hint');
    const statsEl = this.$('#upload-stats');
    const bar = this.$('#upload-progress');
    const cancelBtn = this.$('#upload-cancel-btn');
    const retryBtn = this.$('#upload-retry-btn');
    const retryLabel = this.$('#upload-retry-label');
    const clearBtn = this.$('#upload-clear-failed-btn');
    const st = this.#uploadState;

    const isActive = Boolean(st?.active);
    const hasFailed = !isActive && Number(st?.failedCount) > 0;
    const isOffline = isActive && Boolean(st.offlineWaiting);
    const isRetrying = isActive && !isOffline && Boolean(st.retrying);

    zone?.classList.toggle('is-uploading', isActive);
    zone?.classList.toggle('is-offline', isOffline);
    zone?.classList.toggle('is-retrying', isRetrying);
    zone?.classList.toggle('is-has-failed', hasFailed);

    if (!isActive) {
      if (bar) {
        bar.value = 0;
        bar.removeAttribute('processing');
        bar.removeAttribute('indeterminate');
        bar.removeAttribute('tone');
      }
      if (statsEl) {
        statsEl.textContent = '';
        statsEl.classList.add('is-hidden');
      }
      cancelBtn?.classList.add('is-hidden');

      if (hasFailed) {
        if (titleEl) titleEl.textContent = c.uploadFailedBannerTitle(st.failedCount);
        if (hintEl) hintEl.textContent = c.uploadFailedBannerHint(st.lastFailedName, st.lastFailedMessage);
        if (retryLabel) retryLabel.textContent = c.retryFailedAction(st.failedCount);
        retryBtn?.classList.remove('is-hidden');
        clearBtn?.classList.remove('is-hidden');
      } else {
        if (titleEl) titleEl.textContent = c.dropUploadTitle;
        if (hintEl) hintEl.textContent = c.dropUploadHint;
        retryBtn?.classList.add('is-hidden');
        clearBtn?.classList.add('is-hidden');
      }
      return;
    }

    retryBtn?.classList.add('is-hidden');
    clearBtn?.classList.add('is-hidden');
    cancelBtn?.classList.remove('is-hidden');

    if (titleEl) {
      if (isOffline) {
        titleEl.textContent = c.uploadingOfflineTitle(st.done, st.total);
      } else if (isRetrying && st.retryInfo) {
        titleEl.textContent = c.uploadingRetryingTitle(st.retryInfo.attempt, st.retryInfo.max, st.done, st.total);
      } else if (st.processing) {
        titleEl.textContent = c.uploadingProcessing(st.done, st.total);
      } else {
        titleEl.textContent = c.uploadingPercent(st.done, st.total, st.percent);
      }
    }

    if (statsEl) {
      const speedText = st.bytesPerSec >= 1024 ? `${formatBytes(st.bytesPerSec)}/s` : '';
      statsEl.textContent = c.uploadingTransferMeta(
        formatBytes(st.loadedBytes),
        formatBytes(st.totalBytes),
        speedText,
      );
      statsEl.classList.remove('is-hidden');
    }

    if (hintEl) {
      if (isOffline) {
        hintEl.textContent = c.uploadingOfflineHint;
      } else if (isRetrying && st.retryInfo) {
        hintEl.textContent = c.uploadingRetryingHint(st.retryInfo.name);
      } else if (st.processing) {
        hintEl.textContent = c.uploadingProcessingHint;
      } else if (st.activeNames.length) {
        hintEl.textContent = c.uploadingActiveFiles(st.activeNames);
      } else {
        hintEl.textContent = c.uploadingAppendHint;
      }
    }

    if (bar) {
      bar.value = st.percent;
      bar.toggleAttribute('processing', Boolean(st.processing));
      bar.toggleAttribute('indeterminate', isOffline);
      if (isOffline || isRetrying) bar.setAttribute('tone', 'warn');
      else bar.removeAttribute('tone');
    }
  }

  #renderMoodPresets() {
    const host = this.$('#mood-presets');
    const clearBtn = this.$('#mood-clear-btn');
    if (clearBtn) clearBtn.classList.toggle('is-hidden', !this.#draft.mood.trim());
    if (!host) return;

    const current = this.#draft.mood.trim();
    const choices = this.#allMoodChoices();

    renderInto(
      host,
      html`
        <div class="mood-chips">
          ${choices.map(
            (mood) => html`
              <button
                class="mood-chip ${current === mood ? 'is-active' : ''}"
                type="button"
                data-mood="${mood}"
              >${mood}</button>
            `,
          )}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-mood]')) {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.mood || '';
        this.#draft.mood = this.#draft.mood.trim() === picked ? '' : picked;
        const input = this.$('#mood-input');
        if (input) input.value = this.#draft.mood;
        this.#renderMoodPresets();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      });
    }
  }

  #renderMediaGallery() {
    const host = this.$('#media-gallery');
    if (!host) return;
    const c = ADMIN_COPY.dynamics;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const items = this.#draft.media_ids
      .map((id) => {
        const m = mediaMap.get(id);
        return m ? { id, url: m.url, thumb: m.thumb_url || m.card_url || m.url, name: m.original_name || '' } : null;
      })
      .filter(Boolean);

    this.#syncCounters();

    if (!items.length) {
      renderInto(host, html`<div class="gallery-empty">${c.noMediaHint}</div>`);
      return;
    }

    const gallery = items.map((item) => ({ src: item.url, alt: item.name }));

    renderInto(
      host,
      html`
        <div class="gallery-grid">
          ${items.map(
            (item, idx) => html`
              <div class="gallery-item">
                <button
                  class="gallery-thumb-btn"
                  type="button"
                  data-zoom-idx="${idx}"
                  aria-label="${c.zoomMediaAria(item.name)}"
                >
                  <img src="${item.thumb}" alt="${item.name}" loading="lazy">
                </button>
                <span class="gallery-idx">${idx + 1}</span>
                <button
                  class="gallery-rm"
                  type="button"
                  data-rm-idx="${idx}"
                  aria-label="${c.removeMediaAria}"
                >
                  <yukilog-icon name="close" size="12"></yukilog-icon>
                </button>
                <div class="gallery-order">
                  <button
                    type="button"
                    data-move-idx="${idx}"
                    data-dir="-1"
                    ${idx === 0 ? 'disabled' : ''}
                    aria-label="${COMMON_COPY.order.moveLeft}"
                  >‹</button>
                  <button
                    type="button"
                    data-move-idx="${idx}"
                    data-dir="1"
                    ${idx === items.length - 1 ? 'disabled' : ''}
                    aria-label="${COMMON_COPY.order.moveRight}"
                  >›</button>
                </div>
              </div>
            `,
          )}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-zoom-idx]')) {
      btn.addEventListener('click', () => {
        openImageViewer(gallery, Number(btn.dataset.zoomIdx) || 0);
      });
    }

    for (const btn of host.querySelectorAll('[data-rm-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.rmIdx);
        this.#draft.media_ids = this.#draft.media_ids.filter((_, i) => i !== idx);
        this.#renderMediaGallery();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      });
    }

    for (const btn of host.querySelectorAll('[data-move-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const i = Number(btn.dataset.moveIdx);
        const j = i + Number(btn.dataset.dir);
        if (j < 0 || j >= this.#draft.media_ids.length) return;
        const next = [...this.#draft.media_ids];
        [next[i], next[j]] = [next[j], next[i]];
        this.#draft.media_ids = next;
        this.#renderMediaGallery();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      });
    }
  }

  #renderPreviewCard() {
    const moodHost = this.$('#preview-mood');
    if (moodHost) {
      moodHost.textContent = this.#draft.mood.trim();
      moodHost.classList.toggle('is-hidden', !this.#draft.mood.trim());
    }

    const prose = this.$('#preview-prose');
    if (prose) prose.contentHtml = this.#previewHtml;

    const mediaHost = this.$('#preview-media');
    if (!mediaHost) return;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const items = this.#draft.media_ids.map((id) => mediaMap.get(id)).filter(Boolean);
    if (!items.length) {
      mediaHost.replaceChildren();
      return;
    }
    const gallery = items.map((m) => ({ src: m.url, alt: m.original_name || '' }));
    renderInto(
      mediaHost,
      html`
        <div class="preview-media-grid count-${Math.min(items.length, 3)}">
          ${items.map(
            (m, idx) => html`
              <button class="preview-img-btn" type="button" data-prev-zoom="${idx}" aria-label="${COMMON_COPY.picker.previewLargeAria}">
                <img src="${m.card_url || m.url}" alt="${m.original_name || ''}">
              </button>
            `,
          )}
        </div>
      `,
    );
    for (const btn of mediaHost.querySelectorAll('[data-prev-zoom]')) {
      btn.addEventListener('click', () => openImageViewer(gallery, Number(btn.dataset.prevZoom) || 0));
    }
  }

  #schedulePreviewPreload(delayMs = 750) {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    if (!this.#mounted || !this.isConnected) return;
    const source = this.#draft.content_markdown;
    if (this.#previewInflight && this.#previewInflight.source !== source) {
      this.#previewAbort?.abort();
      this.#previewAbort = null;
      this.#previewInflight = null;
    }
    if (source === this.#previewCachedSource || this.#previewInflight?.source === source) return;
    if (!source.trim()) {
      this.#previewCachedSource = source;
      this.#previewHtml = '';
      this.#renderPreviewCard();
      return;
    }
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      if (!this.isConnected) return;
      void this.#fetchPreviewForSource(this.#draft.content_markdown, { background: true });
    }, delayMs);
  }

  async #fetchPreviewForSource(source, { background = false } = {}) {
    if (!source.trim()) {
      this.#previewCachedSource = source;
      this.#previewHtml = '';
      this.#renderPreviewCard();
      return;
    }
    if (this.#previewCachedSource === source) {
      if (!background) this.#renderPreviewCard();
      return;
    }
    if (this.#previewInflight?.source === source) {
      try {
        await this.#previewInflight.promise;
        if (!background && this.isConnected && this.#draft.content_markdown === source) {
          this.#renderPreviewCard();
        }
      } catch (error) {
        if (!background && error?.name !== 'AbortError' && this.isConnected) {
          toast.error(error?.message || ADMIN_COPY.dynamics.previewFailed);
        }
      }
      return;
    }

    this.#previewAbort?.abort();
    const controller = new AbortController();
    this.#previewAbort = controller;
    const promise = adminApi.previewMarkup(source, controller.signal);
    const entry = { source, promise };
    this.#previewInflight = entry;
    try {
      const res = await promise;
      if (this.#previewInflight === entry) this.#previewInflight = null;
      if (controller.signal.aborted || !this.isConnected || this.#draft.content_markdown !== source) return;
      this.#previewCachedSource = source;
      this.#previewHtml = res.html || '';
      this.#renderPreviewCard();
    } catch (error) {
      if (this.#previewInflight === entry) this.#previewInflight = null;
      if (controller.signal.aborted || error?.name === 'AbortError' || !this.isConnected) return;
      if (!background) toast.error(error?.message || ADMIN_COPY.dynamics.previewFailed);
    }
  }

  async #loadPreview() {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    await this.#fetchPreviewForSource(this.#draft.content_markdown, { background: false });
  }

  #remainingMediaSlots() {
    const inFlight = this.#uploadQueue?.getPendingCount() || 0;
    return Math.max(0, MAX_MEDIA - this.#draft.media_ids.length - inFlight);
  }

  #ensureUploadQueue() {
    if (this.#uploadQueue) return this.#uploadQueue;
    const c = ADMIN_COPY.dynamics;
    this.#uploadQueue = createMediaUploadQueue({
      onProgress: (snapshot) => {
        this.#uploadState = snapshot;
        this.#syncDropStatus();
      },
      onItemDone: (res) => {
        const { duplicated, similar_media: similarMedia, ...created } = res;
        if (duplicated) this.#runDupCount += 1;
        else if (!this.#runFirstSimilar && similarMedia?.length) this.#runFirstSimilar = similarMedia[0];
        adminStore.addMedia(created, { skipOverview: true });
        if (!this.#draft.media_ids.includes(created.id) && this.#draft.media_ids.length < MAX_MEDIA) {
          this.#draft.media_ids = [...this.#draft.media_ids, created.id];
          this.#notifyDirty();
        }
        this.#renderMediaGallery();
      },
      filterAutoResume: (files) => files.slice(0, this.#remainingMediaSlots()),
      onAutoResume: (count) => {
        toast.info(c.uploadAutoResumedToast(count));
      },
      onSettled: (summary) => {
        const dupCount = this.#runDupCount;
        const firstSimilar = this.#runFirstSimilar;
        this.#runDupCount = 0;
        this.#runFirstSimilar = null;

        if (this.#mode === 'preview') this.#renderPreviewCard();
        if (summary.aborted) {
          toast.info(c.uploadingCancelled(summary.succeeded));
        } else if (summary.failed > 0) {
          const firstErr = summary.errors[0]?.error?.message || '';
          toast.error(c.uploadPartialFailed(summary.succeeded, summary.failed, firstErr));
        } else if (dupCount > 0) {
          toast.info(ADMIN_COPY.media.uploadedBatchSummary(summary.succeeded - dupCount, dupCount));
        } else if (summary.succeeded > 0) {
          toast.success(c.uploadedMediaToast(summary.succeeded));
        }

        if (firstSimilar && !summary.aborted) {
          const classified = classifyMediaList(adminStore.media, adminStore, this.#currentMediaContext());
          const refsText = describeMediaRefs(classified.find((item) => item.id === firstSimilar.id));
          toast.info(ADMIN_COPY.media.similarDynamicToast(firstSimilar.similarity, refsText));
        }

        this.#uploadState = this.#uploadQueue?.getSnapshot() || null;
        this.#syncDropStatus();
      },
    });
    return this.#uploadQueue;
  }

  #uploadImages(rawFiles) {
    const c = ADMIN_COPY.dynamics;
    const imageFiles = [...(rawFiles || [])].filter((f) => f?.type?.startsWith('image/'));
    if (!imageFiles.length) return;

    const remaining = this.#remainingMediaSlots();
    if (remaining <= 0) {
      toast.error(c.mediaLimitToast);
      return;
    }

    const accepted = imageFiles.slice(0, remaining);
    if (imageFiles.length > remaining) {
      toast.error(c.mediaLimitToast);
    }

    const queue = this.#ensureUploadQueue();
    const { added, appended } = queue.enqueue(accepted);
    if (appended && added > 0) {
      toast.info(c.uploadingAppendedToast(added));
    }
  }

  #retryFailedImages() {
    if (!this.#uploadQueue) return;
    const c = ADMIN_COPY.dynamics;
    const remaining = this.#remainingMediaSlots();
    if (remaining <= 0) {
      toast.error(c.mediaLimitToast);
      this.#uploadQueue.clearFailed();
      return;
    }
    const failedTotal = this.#uploadQueue.getFailedCount();
    this.#uploadQueue.retryFailed(remaining);
    if (failedTotal > remaining) {
      toast.error(c.mediaLimitToast);
      this.#uploadQueue.clearFailed();
    }
  }

  #clearFailedImages() {
    this.#uploadQueue?.clearFailed();
  }

  #syncShareMenu() {
    const menu = this.$('#dyn-share-menu');
    if (!menu) return;
    const canShare = Boolean(this.#draft.id && this.#draft.status === 'published');
    menu.classList.toggle('is-hidden', !canShare);
    if (!canShare) menu.open = false;
  }

  #syncAllFields() {
    this.#syncModeView();
    this.#syncCounters();
    this.#syncStatusFoot();
    this.#syncShareMenu();
    this.#syncActionButtons();
    this.#renderMoodPresets();
    this.#renderMediaGallery();

    const editor = this.$('yukilog-editor');
    if (editor && editor.value !== this.#draft.content_markdown) {
      editor.value = this.#draft.content_markdown;
    }
    this.#schedulePreviewPreload(120);

    const moodInput = this.$('#mood-input');
    if (moodInput && moodInput.value !== this.#draft.mood) {
      moodInput.value = this.#draft.mood;
    }

    const toggle = this.$('#dyn-comments-toggle');
    if (toggle) {
      if (this.#draft.allow_comments) toggle.setAttribute('checked', '');
      else toggle.removeAttribute('checked');
    }
  }

  async #save(publishAfter = false) {
    if (this.#saving || this.#withdrawing) return;
    const c = ADMIN_COPY.dynamics;
    if (!this.#draft.content_markdown.trim()) {
      return toast.error(c.contentRequired);
    }

    const payload = {
      content_markdown: this.#draft.content_markdown,
      mood: this.#draft.mood.trim() || null,
      allow_comments: Boolean(this.#draft.allow_comments),
      media_ids: this.#draft.media_ids,
    };

    const isCreate = !this.#draft.id;
    this.#saving = true;
    this.#syncBusyButtons();

    try {
      await adminStore.runQuiet(async () => {
        let saved;
        if (isCreate) {
          saved = await adminApi.createDynamic(payload);
          this.#draft.id = saved.id;
          this.#loadedId = saved.id;
        } else {
          saved = await adminApi.updateDynamic(this.#draft.id, payload);
        }
        if (publishAfter) {
          saved = await adminApi.publishDynamic(saved.id);
        }
        this.#draft.short_id = saved.short_id || shortDynamicId(saved.id);
        this.#draft.mood = saved.mood || '';
        this.#draft.status = saved.status;
        this.#draft.published_at = saved.published_at;
        this.#draft.created_at = saved.created_at;
        this.#draft.updated_at = saved.updated_at;
        const moodInput = this.$('#mood-input');
        if (moodInput && moodInput.value !== this.#draft.mood) moodInput.value = this.#draft.mood;
        adminStore.patchDynamic(saved);
        this.#markClean();
        if (isCreate) {
          navigateHash(`#/dynamics/${saved.id}`, { replace: true });
        }
        this.#syncStatusFoot();
        this.#syncShareMenu();
        this.#syncActionButtons();
      }, publishAfter ? c.savedAndPublishedToast : COMMON_COPY.status.saved);
    } finally {
      this.#saving = false;
      this.#syncBusyButtons();
    }
  }

  async #withdraw() {
    if (this.#saving || this.#withdrawing || !this.#draft.id || this.#draft.status !== 'published') return;
    const c = ADMIN_COPY.dynamics;
    const ok = await confirmModal({
      title: c.withdrawConfirmTitle,
      message: c.withdrawConfirmMsg,
      confirmText: c.withdrawDraft,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!ok) return;

    this.#withdrawing = true;
    this.#syncBusyButtons();
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.withdrawDynamic(this.#draft.id);
        this.#draft.status = updated.status || 'draft';
        this.#draft.published_at = updated.published_at ?? null;
        this.#draft.updated_at = updated.updated_at ?? this.#draft.updated_at;
        adminStore.patchDynamic(updated);
        this.#syncStatusFoot();
        this.#syncShareMenu();
        this.#syncActionButtons();
        this.#notifyDirty(true);
      }, c.withdrawnToast);
    } finally {
      this.#withdrawing = false;
      this.#syncBusyButtons();
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.dynamics;

    return html`
      <div class="topbar">
        <div class="topbar-left">
          <yukilog-back-pill id="dyn-back-pill" fallback="#/dynamics" fallback-label="${c.backToList}"></yukilog-back-pill>
          <span class="dyn-stats" id="dyn-stats"></span>
        </div>

        <div class="topbar-right">
          <yukilog-button
            id="dyn-punct-btn"
            tone="secondary"
            size="sm"
            pill
            data-tip="${ADMIN_COPY.punctuation.btnTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="sliders" size="13"></yukilog-icon>
            <span>${ADMIN_COPY.punctuation.btnLabel}</span>
          </yukilog-button>
          <yukilog-segmented
            value="${this.#mode}"
            data-role="mode"
            memory-key="admin:dyn-editor-mode"
            data-tip="${c.editorModeToggleTip(MODE_TOGGLE_SHORTCUT)}"
            data-tip-pos="bottom"
          ></yukilog-segmented>
          <a
            class="public-btn is-hidden"
            id="dyn-public-link"
            href="/dynamics"
            target="_blank"
            rel="noopener"
          >
            <span>${c.viewPublic}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          <yukilog-action-menu
            id="dyn-share-menu"
            class="is-hidden"
            variant="pill"
            align="right"
            icon="share"
            label="${COMMON_COPY.share.button}"
            aria-label="${COMMON_COPY.share.ariaLabel}"
          ></yukilog-action-menu>
          <yukilog-button
            class="is-hidden"
            id="dyn-push-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${ADMIN_COPY.dispatch.triggerTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${ADMIN_COPY.dispatch.triggerBtn}</span>
          </yukilog-button>
          <yukilog-button class="is-hidden" id="btn-withdraw" tone="secondary" size="sm" pill data-act="withdraw">
            ${c.withdrawDraft}
          </yukilog-button>
          <yukilog-button id="btn-save-draft" tone="secondary" size="sm" pill data-act="save">
            ${c.saveDraft}
          </yukilog-button>
          <yukilog-button id="btn-publish" tone="ink" size="sm" pill data-act="publish">
            ${c.saveAndPublish}
          </yukilog-button>
          <yukilog-button class="is-hidden" id="btn-save-update" tone="ink" size="sm" pill data-act="save-update">
            ${c.saveUpdate}
          </yukilog-button>
        </div>
      </div>

      <div class="workspace">
        <div class="editor-col">
          <div class="editor-pane" id="editor-pane">
            <yukilog-editor placeholder="${c.sourcePlaceholder}"></yukilog-editor>
          </div>
          <div class="preview-box is-hidden" id="preview-pane">
            <div class="preview-card">
              <span class="preview-mood is-hidden" id="preview-mood"></span>
              <yukilog-prose id="preview-prose"></yukilog-prose>
              <div id="preview-media"></div>
            </div>
          </div>
        </div>

        <aside class="side-col">
          <!-- 心情选择与自定义面板 -->
          <section class="side-panel">
            <header class="panel-head">
              <h2>${c.fieldMood}</h2>
              <button class="clear-link is-hidden" id="mood-clear-btn" type="button">${c.clearMood}</button>
            </header>
            <yukilog-input
              id="mood-input"
              maxlength="40"
              placeholder="${c.fieldMoodPlaceholder}"
            ></yukilog-input>
            <div id="mood-presets"></div>
          </section>

          <!-- 配图增强舱：拖拽上传 + 点击上传 + 媒体库选图 + 点击放大灯箱 -->
          <section class="side-panel media-panel">
            <header class="panel-head">
              <div class="panel-title-group">
                <h2>${c.fieldMedia}</h2>
                <span class="count-pill" id="media-count-badge">${c.mediaCount(0)}</span>
              </div>
              <yukilog-button size="sm" tone="secondary" pill data-act="pick-media">
                <yukilog-icon name="media" size="13"></yukilog-icon>
                ${c.pickFromLibrary}
              </yukilog-button>
            </header>

            <div class="upload-zone" id="upload-zone" role="button" tabindex="0">
              <input type="file" id="upload-file-input" multiple accept="image/*">
              <span class="upload-icon"><yukilog-icon name="upload" size="18"></yukilog-icon></span>
              <div class="upload-text">
                <div class="upload-head-row">
                  <strong id="upload-title">${c.dropUploadTitle}</strong>
                  <div class="upload-tail">
                    <span class="upload-stats is-hidden" id="upload-stats"></span>
                    <div class="upload-actions">
                      <yukilog-button class="upload-retry is-hidden" id="upload-retry-btn" tone="primary" size="xs" pill>
                        <yukilog-icon name="refresh" size="12"></yukilog-icon>
                        <span id="upload-retry-label"></span>
                      </yukilog-button>
                      <yukilog-button class="upload-clear is-hidden" id="upload-clear-failed-btn" tone="ghost" size="xs" pill>
                        ${c.clearFailedAction}
                      </yukilog-button>
                      <yukilog-button class="upload-cancel is-hidden" id="upload-cancel-btn" tone="ghost" size="xs" pill>
                        ${COMMON_COPY.actions.cancel}
                      </yukilog-button>
                    </div>
                  </div>
                </div>
                <yukilog-progress class="upload-progress" id="upload-progress" size="sm" value="0"></yukilog-progress>
                <span class="upload-hint" id="upload-hint">${c.dropUploadHint}</span>
              </div>
            </div>

            <div class="gallery-scroll" id="media-gallery"></div>

            <footer class="side-foot">
              <div class="status-meta" id="status-meta"></div>
              <yukilog-toggle id="dyn-comments-toggle" label="${c.fieldAllowComments}"></yukilog-toggle>
            </footer>
          </section>
        </aside>
      </div>

      <yukilog-media-picker multiple images-only title="${c.pickerTitle}"></yukilog-media-picker>
      <yukilog-punctuation-modal id="dyn-punct-modal"></yukilog-punctuation-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.dynamics;

    const modeSeg = this.$('[data-role="mode"]');
    if (modeSeg) {
      modeSeg.options = [
        { value: 'write', label: c.editorTabWrite },
        { value: 'preview', label: c.editorTabPreview },
      ];
      modeSeg.value = this.#mode;
      modeSeg.addEventListener(
        'change',
        (e) => {
          this.#setMode(e.detail?.value || 'write');
        },
        { signal: this.signal },
      );
    }

    this.$('#dyn-punct-btn')?.addEventListener(
      'click',
      () => {
        if (this.#mode !== 'write') {
          this.#mode = 'write';
          const seg = this.$('[data-role="mode"]');
          if (seg) seg.value = 'write';
          this.#syncModeView();
        }
        const ed = this.$('yukilog-editor');
        this.$('#dyn-punct-modal')?.openForEditor?.(ed);
      },
      { signal: this.signal },
    );

    this.$('yukilog-editor')?.addEventListener(
      'input',
      (e) => {
        this.#draft.content_markdown = e.detail?.value ?? '';
        this.#syncCounters();
        this.#schedulePreviewPreload(750);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#mood-input')?.addEventListener(
      'input',
      (e) => {
        this.#draft.mood = e.detail?.value ?? '';
        this.#renderMoodPresets();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#mood-clear-btn')?.addEventListener(
      'click',
      () => {
        this.#draft.mood = '';
        const input = this.$('#mood-input');
        if (input) input.value = '';
        this.#renderMoodPresets();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    // 拖拽 & 点击上传配图（支持上传途中继续点击、拖入或粘贴追加，以及失败后一键重试）
    const uploadZone = this.$('#upload-zone');
    const fileInput = this.$('#upload-file-input');
    this.$('#upload-cancel-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#uploadQueue?.abort();
      },
      { signal: this.signal },
    );
    this.$('#upload-retry-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#retryFailedImages();
      },
      { signal: this.signal },
    );
    this.$('#upload-clear-failed-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#clearFailedImages();
      },
      { signal: this.signal },
    );
    uploadZone?.addEventListener(
      'click',
      (e) => {
        if (e.target?.closest?.('.upload-actions')) return;
        fileInput?.click();
      },
      { signal: this.signal },
    );
    uploadZone?.addEventListener(
      'keydown',
      (e) => {
        if (e.target?.closest?.('.upload-actions')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput?.click();
        }
      },
      { signal: this.signal },
    );
    uploadZone?.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
        uploadZone.classList.add('is-dragover');
      },
      { signal: this.signal },
    );
    uploadZone?.addEventListener(
      'dragleave',
      (e) => {
        if (!uploadZone.contains(e.relatedTarget)) uploadZone.classList.remove('is-dragover');
      },
      { signal: this.signal },
    );
    uploadZone?.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        uploadZone.classList.remove('is-dragover');
        if (e.dataTransfer?.files?.length) this.#uploadImages(e.dataTransfer.files);
      },
      { signal: this.signal },
    );
    fileInput?.addEventListener(
      'change',
      () => {
        const files = [...(fileInput.files || [])];
        fileInput.value = '';
        if (files.length) this.#uploadImages(files);
      },
      { signal: this.signal },
    );

    // 媒体库选图（接入用途分类）
    const picker = this.$('yukilog-media-picker');
    picker?.addEventListener(
      'pick',
      (e) => {
        const rawList = e.detail?.mediaList || [];
        const next = [];
        for (const m of rawList) {
          if (next.length >= MAX_MEDIA) break;
          if (m?.id && !next.includes(m.id)) next.push(m.id);
        }
        if (rawList.length > MAX_MEDIA) {
          toast.info(c.mediaLimitTrimmedToast(MAX_MEDIA));
        }
        this.#draft.media_ids = next;
        this.#renderMediaGallery();
        if (this.#mode === 'preview') this.#renderPreviewCard();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-act="pick-media"]')?.addEventListener(
      'click',
      () => {
        if (!picker) return;
        picker.media = classifyMediaList(adminStore.media, adminStore, this.#currentMediaContext());
        picker.setSelected(this.#draft.media_ids);
        picker.open = true;
      },
      { signal: this.signal },
    );

    this.$('#dyn-comments-toggle')?.addEventListener(
      'change',
      (e) => {
        this.#draft.allow_comments = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const shareMenu = this.$('#dyn-share-menu');
    if (shareMenu) {
      shareMenu.items = DYNAMIC_SHARE_ITEMS;
      shareMenu.addEventListener(
        'select',
        async (e) => {
          if (!this.#draft.id || this.#draft.status !== 'published') return;
          const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
          const dynamicForShare = {
            id: this.#draft.id,
            short_id: this.#draft.short_id || shortDynamicId(this.#draft.id),
            mood: this.#draft.mood.trim() || null,
            published_at: this.#draft.published_at || this.#draft.updated_at || this.#draft.created_at,
            created_at: this.#draft.created_at || this.#draft.updated_at,
            media: this.#draft.media_ids.map((mid) => mediaMap.get(mid)).filter(Boolean),
          };
          shareMenu.setAttribute('busy', '');
          try {
            await handleDynamicShareAction(e.detail?.id, {
              dynamic: dynamicForShare,
              site: adminStore.publicSite || adminStore.settings || {},
              resolveHtml: async () => (await adminApi.previewMarkup(this.#draft.content_markdown)).html,
              onToast: (msg, kind) =>
                kind === 'success'
                  ? toast.success(msg)
                  : kind === 'error'
                    ? toast.error(msg)
                    : toast.info(msg),
            });
          } finally {
            shareMenu.removeAttribute('busy');
          }
        },
        { signal: this.signal },
      );
    }

    this.$('#dyn-push-btn')?.addEventListener(
      'click',
      () => {
        if (!this.#draft?.id || this.#draft.status !== 'published') return;
        openDispatchModal({ targetType: 'dynamic', targetId: this.#draft.id });
      },
      { signal: this.signal },
    );

    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="save-update"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="publish"]')?.addEventListener('click', () => void this.#save(true), { signal: this.signal });
    this.$('[data-act="withdraw"]')?.addEventListener('click', () => void this.#withdraw(), { signal: this.signal });

    this.#syncAllFields();
  }
}

defineElement('yukilog-admin-dynamic-edit', YukilogAdminDynamicEdit);
