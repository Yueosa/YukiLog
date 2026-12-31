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
import { formatDate } from '../../shared/core/format.js';
import {
  DYNAMIC_SHARE_ITEMS,
  dynamicSharePath,
  handleDynamicShareAction,
  shortDynamicId,
} from '../../shared/core/yukilog-share.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { confirmModal } from '../../shared/ui/confirm-modal.js';
import { toast } from '../../shared/ui/toast.js';
import { isImageViewerOpen } from '../../shared/ui/image-viewer.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../widgets/dispatch-modal.js';
import '../../shared/widgets/punctuation-modal.js';
import { adminStore } from '../state/store.js';
import { createDynamicPreviewController } from './dynamic-edit/preview-pane.js';
import { createDynamicMediaController } from './dynamic-edit/media-paste.js';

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
  #saving = false;
  #withdrawing = false;
  #savedSnapshot = '';
  #lastDirty = false;
  #draft = this.#blankDraft();

  #preview = createDynamicPreviewController({
    root: this,
    getDraft: () => this.#draft,
    isMounted: () => this.#mounted,
    isConnected: () => this.isConnected,
  });

  #media = createDynamicMediaController({
    root: this,
    getDraft: () => this.#draft,
    getCurrentMediaContext: () => this.#currentMediaContext(),
    isPreviewMode: () => this.#preview.mode === 'preview',
    onPreviewRefresh: () => this.#preview.renderCard(),
    onCountersSync: () => this.#syncCounters(),
    onDirty: () => this.#notifyDirty(),
  });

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
        this.#media.renderGallery();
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
          this.#preview.setMode(this.#preview.mode === 'preview' ? 'write' : 'preview', { focusEditor: true });
        }
      },
      { capture: true, signal: this.signal },
    );

    // 支持页面内直接 Ctrl+V 粘贴剪贴板图片作为动态配图（泛名自动按动态与时间戳命名）
    window.addEventListener('paste', (event) => this.#media.handlePasteEvent(event), { signal: this.signal });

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

  onDisconnect() {
    this.#preview.cancel();
    this.#media.destroy();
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
    this.#media.reset();
    this.#loadedId = id;
    this.#savedSnapshot = '';
    this.#preview.resetToWrite();
    this.$('#dyn-back-pill')?.refresh?.();
    if (this.#mounted) this.#media.syncDropStatus();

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
        if (this.#preview.mode === 'preview') this.#preview.renderCard();
        this.#notifyDirty();
      });
    }
  }

  #syncShareMenu() {
    const menu = this.$('#dyn-share-menu');
    if (!menu) return;
    const canShare = Boolean(this.#draft.id && this.#draft.status === 'published');
    menu.classList.toggle('is-hidden', !canShare);
    if (!canShare) menu.open = false;
  }

  #syncAllFields() {
    this.#preview.syncModeView();
    this.#syncCounters();
    this.#syncStatusFoot();
    this.#syncShareMenu();
    this.#syncActionButtons();
    this.#renderMoodPresets();
    this.#media.renderGallery();

    const editor = this.$('yukilog-editor');
    if (editor && editor.value !== this.#draft.content_markdown) {
      editor.value = this.#draft.content_markdown;
    }
    this.#preview.schedulePreload(120);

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
            value="${this.#preview.mode}"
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
            <yukilog-section-head compact heading="${c.fieldMood}">
              <button slot="actions" class="clear-link is-hidden" id="mood-clear-btn" type="button">${c.clearMood}</button>
            </yukilog-section-head>
            <yukilog-input
              id="mood-input"
              maxlength="40"
              placeholder="${c.fieldMoodPlaceholder}"
            ></yukilog-input>
            <div id="mood-presets"></div>
          </section>

          <!-- 配图增强舱：拖拽上传 + 点击上传 + 媒体库选图 + 点击放大灯箱 -->
          <section class="side-panel media-panel">
            <yukilog-section-head compact heading="${c.fieldMedia}">
              <span slot="meta" class="count-pill" id="media-count-badge">${c.mediaCount(0)}</span>
              <yukilog-button slot="actions" size="sm" tone="secondary" pill data-act="pick-media">
                <yukilog-icon name="media" size="13"></yukilog-icon>
                ${c.pickFromLibrary}
              </yukilog-button>
            </yukilog-section-head>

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

      <yukilog-media-picker multiple images-only heading="${c.pickerTitle}"></yukilog-media-picker>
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
      modeSeg.value = this.#preview.mode;
      modeSeg.addEventListener(
        'change',
        (e) => {
          this.#preview.setMode(e.detail?.value || 'write');
        },
        { signal: this.signal },
      );
    }

    this.$('#dyn-punct-btn')?.addEventListener(
      'click',
      () => {
        if (this.#preview.mode !== 'write') {
          this.#preview.setMode('write');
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
        this.#preview.schedulePreload(750);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#mood-input')?.addEventListener(
      'input',
      (e) => {
        this.#draft.mood = e.detail?.value ?? '';
        this.#renderMoodPresets();
        if (this.#preview.mode === 'preview') this.#preview.renderCard();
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
        if (this.#preview.mode === 'preview') this.#preview.renderCard();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.#media.bindControls(this.signal);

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
