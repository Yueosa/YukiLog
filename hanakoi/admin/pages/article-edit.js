/**
 * 管理端文章写作工作台：<yukilog-admin-article-edit>
 * - 双形态零重建切换（共享同一颗 `<yuki-editor>` 与同一棵 `.meta-col` DOM，切换 0ms 且永不丢失光标与 Undo 历史）：
 *   1) **沉浸模式（默认，`immersive = true`）**：收起管理台顶栏，`<yuki-editor>` 独占 `100vw × 100dvh`，支持 `写作 / 分栏（4:6） / 预览`，元信息栏收为右侧滑出抽屉（`Ctrl/⌘+,`），26px 底部状态栏常亮翡翠绿检查摘要与 Front Matter 同步胶囊；
 *   2) **普通模式（`immersive = false`）**：100% 保持原版 7:3 经典双栏样式（顶部透明操作栏 + 左 70% 单栏圆角卡片仅含 `写作 / 预览` 无分栏 + 右 30% 常驻 `.meta-col` 元信息与检查面板，支持预览态「宽屏预览」）；
 * - 业务拆分至 `./article-edit/{front-matter,preview-sync,media-upload,meta-drawer,classic-form,persistence}.js`。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { ARTICLE_SHARE_ITEMS } from '../../shared/core/yukilog-share.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/ui/toast.js';
import { isImageViewerOpen } from '../../shared/ui/image-viewer.js';
import '../../shared/ui/checkbox.js';
import '../../shared/ui/modal.js';
import '../../shared/ui/badge.js';
import '../../yuki-editor/index.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../widgets/dispatch-modal.js';
import { adminStore } from '../state/store.js';
import { parseFrontMatter } from '../state/front-matter.js';
import {
  cleanupUnreferencedTagIds,
  createFrontMatterController,
} from './article-edit/front-matter.js';
import { createPreviewSyncController } from './article-edit/preview-sync.js';
import { createArticleMediaController } from './article-edit/media-upload.js';
import {
  createMetaDrawerController,
  renderMetaDrawerPanel,
} from './article-edit/meta-drawer.js';
import {
  countArticleWords,
  createLocalDraftController,
  renderClassicTopbar,
  runArticleShareAction,
} from './article-edit/classic-form.js';
import {
  blankArticleDraft,
  mapApiArticleToDraft,
  pickTrackableDraft,
  runSaveArticleWorkflow,
  runWithdrawArticleWorkflow,
  serializeArticleDraft,
} from './article-edit/persistence.js';

const IS_APPLE_PLATFORM =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const META_DRAWER_SHORTCUT = IS_APPLE_PLATFORM ? '⌘,' : 'Ctrl+,';
const MODE_TOGGLE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘E' : 'Ctrl+E';
const IMMERSIVE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘⇧F' : 'Ctrl+Shift+F';

const sheet = await loadStyleSheet(new URL('./article-edit.css', import.meta.url));

export class YukilogAdminArticleEdit extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['article-id'];

  #mounted = false;
  #immersive = true; // 默认沉浸模式，切换普通模式时还原原版 7:3 经典双栏（无分栏）
  #savedImmersiveMode = 'split';
  #previewWide = false;
  #drawerOpen = false;
  #loadedId = '__init__';
  #articleSessionEpoch = 0;
  #saving = false;
  #withdrawing = false;
  #draft = blankArticleDraft();
  #savedBaseline = null;
  #savedSnapshot = '';
  #lastDirty = false;

  #frontMatter = createFrontMatterController({
    root: this,
    getDraft: () => this.#draft,
    getSavedBaseline: () => this.#savedBaseline,
    isMounted: () => this.#mounted,
    onScheduleChecks: () => this.#previewSync.scheduleChecks(),
    onOptionsUpdated: () => this.#metaDrawer.syncOptionsFromStore(),
    onSyncAllFields: () => this.#syncAllFields(),
    onDirty: () => this.#notifyDirty(),
    onIndicatorSync: () => this.#syncMetaButtonIndicator(),
  });

  #previewSync = createPreviewSyncController({
    root: this,
    getYukiEditor: () => this.#yukiEditor,
    getDraft: () => this.#draft,
    isMounted: () => this.#mounted,
    isConnected: () => this.isConnected,
    isImmersive: () => this.#immersive,
    onIndicatorSync: () => this.#syncMetaButtonIndicator(),
  });

  #media = createArticleMediaController({
    root: this,
    getYukiEditor: () => this.#yukiEditor,
    getDraft: () => this.#draft,
    getSessionEpoch: () => this.#articleSessionEpoch,
    isConnected: () => this.isConnected,
    getCurrentMediaContext: () => this.#currentMediaContext(),
    onCoverChanged: () => {
      this.#metaDrawer.syncCoverStrip();
      this.#previewSync.syncPreviewMasthead();
      this.#notifyDirty();
      this.#localDraft.flushBackupNow();
    },
    onBodyMediaChanged: () => {
      const liveBody = this.#yukiEditor?.value;
      if (typeof liveBody === 'string' && liveBody !== this.#draft.body_markdown) {
        this.#draft.body_markdown = liveBody;
      }
      this.#localDraft.flushBackupNow();
    },
  });

  #metaDrawer = createMetaDrawerController({
    root: this,
    getDraft: () => this.#draft,
    hasUnsavedChanges: () => this.hasUnsavedChanges(),
    captureSavedBaseline: (d) => this.#captureSavedBaseline(d),
    getCurrentMediaContext: () => this.#currentMediaContext(),
    onSyncMasthead: () => this.#previewSync.syncPreviewMasthead(),
    onRefreshMatter: () => this.#frontMatter.refresh(),
    onCleanupOrphanTags: (ids) => this.#cleanupUnreferencedTagIds(ids),
    onDirty: () => this.#notifyDirty(),
  });

  #localDraft = createLocalDraftController({
    root: this,
    getDraft: () => this.#draft,
    getSavedSnapshot: () => this.#savedSnapshot,
    getSessionEpoch: () => this.#articleSessionEpoch,
    isMounted: () => this.#mounted,
    isConnected: () => this.isConnected,
    hasUnsavedChanges: () => this.hasUnsavedChanges(),
    pickTrackableDraft,
    serializeDraft: serializeArticleDraft,
    onRestored: () => {
      this.#syncAllFields();
      this.#notifyDirty();
    },
  });

  get #yukiEditor() {
    return this.$('#yuki-editor');
  }

  #captureSavedBaseline(draft = this.#draft) {
    this.#savedBaseline = pickTrackableDraft(draft);
    this.#savedSnapshot = serializeArticleDraft(this.#savedBaseline);
    this.#notifyDirty({ scheduleBackup: false });
  }

  /** 供管理端全局未保存离开守卫查询。 */
  hasUnsavedChanges() {
    if (!this.#savedSnapshot) return false;
    return serializeArticleDraft(this.#draft) !== this.#savedSnapshot;
  }

  #notifyDirty({ scheduleBackup = true } = {}) {
    const dirty = this.hasUnsavedChanges();
    this.$('#art-dirty-badge')?.classList.toggle('is-hidden', !dirty);
    if (dirty !== this.#lastDirty) {
      this.#lastDirty = dirty;
      window.dispatchEvent(new Event('yukilog:dirty-change'));
    }
    if (!scheduleBackup) return;
    if (dirty) {
      this.#localDraft.scheduleBackup();
    } else {
      this.#localDraft.clearWhenClean(this.#draft.id);
    }
  }

  #cleanupUnreferencedTagIds(candidateIds) {
    return cleanupUnreferencedTagIds({
      candidateIds,
      draft: this.#draft,
      savedBaseline: this.#savedBaseline,
      onStoreUpdated: () => this.#metaDrawer.syncOptionsFromStore(),
    });
  }

  #setImmersive(nextActive) {
    const active = Boolean(nextActive);
    if (active === this.#immersive && this.hasAttribute('immersive') === active) {
      this.#syncImmersiveLayout();
      return;
    }
    const ye = this.#yukiEditor;
    if (!active) {
      if (ye) this.#savedImmersiveMode = ye.mode || 'split';
      this.#drawerOpen = false;
      this.#immersive = false;
      if (ye) {
        ye.immersive = false;
        ye.chromeless = true;
        if (ye.mode === 'split') ye.setMode('write', { focusEditor: true });
      }
    } else {
      this.#previewWide = false;
      this.#drawerOpen = false;
      this.#immersive = true;
      if (ye) {
        ye.chromeless = false;
        ye.immersive = true;
        const restoreMode =
          this.#savedImmersiveMode === 'split' && ye.mode === 'write'
            ? 'split'
            : ye.mode || 'split';
        ye.setMode(restoreMode, { focusEditor: restoreMode !== 'preview' });
      }
    }
    this.#syncImmersiveLayout();
    this.#syncModeControls();
  }

  #syncImmersiveLayout() {
    this.toggleAttribute('immersive', this.#immersive);
    window.dispatchEvent(
      new CustomEvent('yukilog:admin-immersive', { detail: { active: this.#immersive } }),
    );
    const ye = this.#yukiEditor;
    if (ye) {
      ye.extraShortcuts = this.#immersive
        ? [{ keys: 'Ctrl + ,', macKeys: '⌘ ,', label: ADMIN_COPY.articles.metaDrawerShortcutLabel }]
        : [];
    }
    this.#syncDrawerUI();
  }

  #setDrawerOpen(next) {
    this.#drawerOpen = this.#immersive ? Boolean(next) : false;
    this.#syncDrawerUI();
  }

  #syncDrawerUI() {
    const open = this.#immersive && this.#drawerOpen;
    this.$('#meta-backdrop')?.classList.toggle('is-open', open);
    const col = this.$('#meta-col');
    if (col) {
      col.classList.toggle('is-drawer-open', open);
      if (this.#immersive) col.setAttribute('aria-hidden', open ? 'false' : 'true');
      else col.removeAttribute('aria-hidden');
    }
  }

  #openMetaPanel({ scrollToChecks = false, focusTitle = false } = {}) {
    if (this.#immersive) {
      this.#setDrawerOpen(true);
    } else if (this.#previewWide) {
      this.#previewWide = false;
      this.#syncModeControls();
    }
    if (scrollToChecks) {
      requestAnimationFrame(() => {
        this.$('#article-checks')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    } else if (focusTitle) {
      requestAnimationFrame(() => {
        this.$('[data-field="title"]')?.focus?.();
      });
    }
  }

  onConnect() {
    this.#syncImmersiveLayout();

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (
          kind === 'busy' ||
          kind === 'overview' ||
          kind === 'identity' ||
          kind === 'dispatches-changed'
        ) {
          return;
        }
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.some((s) => ['categories', 'series', 'tags', 'media', 'articles'].includes(s))) {
            return;
          }
        }
        if (this.#mounted) {
          this.#metaDrawer.syncOptionsFromStore();
          this.#metaDrawer.syncCoverStrip();
          this.#previewSync.syncPreviewMasthead();
          this.#frontMatter.refresh();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#immersive && this.#drawerOpen && !e.defaultPrevented) {
          if (this.#hasOpenModal()) return;
          e.preventDefault();
          this.#setDrawerOpen(false);
          return;
        }
        if (e.isComposing || e.altKey || e.shiftKey) return;
        const primaryMod = IS_APPLE_PLATFORM ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
        if (primaryMod && (e.code === 'Comma' || e.key === ',') && this.#immersive) {
          if (this.#hasOpenModal()) return;
          e.preventDefault();
          e.stopPropagation();
          this.#setDrawerOpen(!this.#drawerOpen);
        }
      },
      { capture: true, signal: this.signal },
    );

    window.addEventListener(
      'pagehide',
      () => this.#localDraft.flushIfPending(),
      { signal: this.signal },
    );

    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          this.#localDraft.flushIfPending();
        }
      },
      { signal: this.signal },
    );

    void this.#syncArticle();
  }

  onDisconnect() {
    window.dispatchEvent(
      new CustomEvent('yukilog:admin-immersive', { detail: { active: false } }),
    );
    this.#frontMatter.dispose();
    this.#previewSync.dispose();
    this.#localDraft.dispose();
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'article-id') {
      void this.#syncArticle();
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #currentMediaContext() {
    return {
      kind: 'article',
      id: this.#draft.id || null,
      title: this.#draft.title || '',
      body: this.#draft.body_markdown || '',
      coverMediaId: this.#draft.cover_media_id || null,
    };
  }

  #hasOpenModal() {
    if (
      isImageViewerOpen() ||
      this.$('#cover-media-picker')?.open ||
      this.$('#inline-media-picker')?.open ||
      this.$('#matter-modal')?.open
    ) {
      return true;
    }
    return Boolean(
      document.querySelector(
        'yukilog-modal[open], yukilog-confirm-modal[open], yukilog-dispatch-modal[open]',
      ),
    );
  }

  async #syncArticle() {
    const id = this.getAttribute('article-id') || '';
    if (id === this.#loadedId) return;
    const epoch = ++this.#articleSessionEpoch;
    this.#loadedId = id;
    this.#previewWide = false;
    this.#drawerOpen = false;
    this.#frontMatter.reset();
    this.#localDraft.reset();
    this.#previewSync.reset();
    this.#syncDrawerUI();

    this.$('#edit-back-pill')?.refresh?.();
    this.$('#normal-back-pill')?.refresh?.();

    if (!id) {
      this.#draft = blankArticleDraft();
      this.#captureSavedBaseline(this.#draft);
      this.#localDraft.checkBackup('');
      if (this.#mounted) this.#syncAllFields();
      return;
    }
    try {
      const data = await adminApi.getArticle(id);
      if (epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      this.#draft = mapApiArticleToDraft(data);
      this.#frontMatter.setSessionHadMatterTags(Boolean(parseFrontMatter(data.body_markdown)?.hasTags));
      this.#captureSavedBaseline(this.#draft);
      this.#localDraft.checkBackup(id);
      if (this.#mounted) this.#syncAllFields();
    } catch (error) {
      if (epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      toast.error(error?.message || ADMIN_COPY.articles.loadFailed);
    }
  }

  #syncModeControls() {
    const ye = this.#yukiEditor;
    const mode = ye?.mode || 'split';
    const isPreview = mode === 'preview';
    const isWrite = mode === 'write';
    const c = ADMIN_COPY.articles;

    this.$('#insert-media-btn')?.classList.toggle('is-hidden', isPreview);

    const normalSeg = this.$('#normal-mode-seg');
    const normalMode = isPreview ? 'preview' : 'write';
    if (normalSeg && normalSeg.value !== normalMode) normalSeg.value = normalMode;
    this.$('#normal-insert-media-btn')?.classList.toggle('is-hidden', !isWrite);
    this.$('#normal-punct-btn')?.classList.toggle('is-hidden', !isWrite);

    const wideBtn = this.$('#preview-wide-btn');
    if (wideBtn) {
      wideBtn.classList.toggle('is-hidden', !isPreview);
      wideBtn.setAttribute('tone', this.#previewWide ? 'primary' : 'secondary');
      wideBtn.dataset.tip = this.#previewWide ? c.previewWideRestoreTip : c.previewWideExpandTip;
      const label = wideBtn.querySelector('#preview-wide-label');
      if (label) label.textContent = this.#previewWide ? c.previewWideRestore : c.previewWideExpand;
    }

    this.$('.workspace')?.classList.toggle(
      'is-preview-wide',
      !this.#immersive && isPreview && this.#previewWide,
    );
  }

  #syncWordCount() {
    const el = this.$('#normal-word-count');
    if (el) el.textContent = ADMIN_COPY.articles.wordCount(countArticleWords(this.#draft.body_markdown));
  }

  #syncMetaButtonIndicator() {
    const dot = this.$('#meta-btn-dot');
    if (!dot) return;
    const errors = this.#previewSync.getErrorCount();
    const warnings = this.#previewSync.getWarningCount();
    const hasMatter = this.#frontMatter.hasActiveMatter();

    dot.classList.remove('is-hidden', 'tone-danger', 'tone-warn', 'tone-primary');
    if (errors > 0) dot.classList.add('tone-danger');
    else if (hasMatter) dot.classList.add('tone-primary');
    else if (warnings > 0) dot.classList.add('tone-warn');
    else dot.classList.add('is-hidden');
  }

  #syncActionButtons() {
    const c = ADMIN_COPY.articles;
    const isPublished = this.#draft.status === 'published';
    const canPush = Boolean(this.#draft?.id && isPublished);
    const canView = Boolean(isPublished && this.#draft.slug);
    const canShare = Boolean(this.#draft?.id && isPublished && this.#draft.slug);

    const statusBadge = this.$('#art-status-badge');
    if (statusBadge) {
      statusBadge.setAttribute('tone', isPublished ? 'success' : 'warn');
      statusBadge.textContent = COMMON_COPY.status[this.#draft.status] || this.#draft.status;
    }

    this.$('#art-dirty-badge')?.classList.toggle('is-hidden', !this.hasUnsavedChanges());

    for (const linkId of ['#art-public-link', '#normal-public-link']) {
      const pubLink = this.$(linkId);
      if (pubLink) {
        pubLink.classList.toggle('is-hidden', !canView);
        if (canView) pubLink.setAttribute('href', `/articles/${this.#draft.slug}`);
      }
    }
    for (const menuId of ['#art-share-menu', '#normal-share-menu']) {
      const shareMenu = this.$(menuId);
      if (shareMenu) {
        shareMenu.classList.toggle('is-hidden', !canShare);
        if (!canShare) shareMenu.open = false;
      }
    }
    this.$('#art-push-btn')?.classList.toggle('is-hidden', !canPush);
    this.$('#normal-push-btn')?.classList.toggle('is-hidden', !canPush);
    this.$('#drawer-published-ops')?.classList.toggle('is-hidden', !isPublished);

    const renderPrimaryActions = (host) => {
      if (!host) return;
      renderInto(
        host,
        isPublished
          ? html`
              <yukilog-button tone="secondary" size="sm" pill data-act="withdraw">${c.withdrawDraft}</yukilog-button>
              <yukilog-button tone="ink" size="sm" pill data-act="save">${c.saveUpdate}</yukilog-button>
            `
          : html`
              <yukilog-button tone="secondary" size="sm" pill data-act="save">${c.saveDraft}</yukilog-button>
              <yukilog-button tone="ink" size="sm" pill data-act="publish">${c.publishNow}</yukilog-button>
            `,
      );
    };

    renderPrimaryActions(this.$('#topbar-actions'));
    renderPrimaryActions(this.$('#normal-topbar-actions'));
    this.#syncBusyButtons();
  }

  #syncAllFields() {
    this.#syncImmersiveLayout();
    this.#syncActionButtons();
    this.#localDraft.syncBanner();
    this.#metaDrawer.syncOptionsFromStore();
    this.#metaDrawer.syncCoverStrip();
    this.#metaDrawer.syncPublishedAtInput();
    this.#previewSync.syncPreviewMasthead();
    this.#syncWordCount();
    this.#frontMatter.refresh();

    const ye = this.#yukiEditor;
    if (ye) {
      ye.chromeless = !this.#immersive;
      ye.immersive = this.#immersive;
      if (ye.value !== this.#draft.body_markdown) ye.value = this.#draft.body_markdown;
    }
    this.#syncModeControls();
    this.#metaDrawer.syncTextFields();
    this.#metaDrawer.syncFooterToggles();
  }

  #syncBusyButtons() {
    for (const prefix of ['#topbar-actions', '#normal-topbar-actions']) {
      const saveBtn = this.$(`${prefix} [data-act="save"]`);
      const pubBtn = this.$(`${prefix} [data-act="publish"]`);
      const withdrawBtn = this.$(`${prefix} [data-act="withdraw"]`);
      if (saveBtn) {
        saveBtn.toggleAttribute('loading', this.#saving);
        saveBtn.toggleAttribute('disabled', this.#withdrawing);
      }
      if (pubBtn) {
        pubBtn.toggleAttribute('loading', this.#saving);
        pubBtn.toggleAttribute('disabled', this.#withdrawing);
      }
      if (withdrawBtn) {
        withdrawBtn.toggleAttribute('loading', this.#withdrawing);
        withdrawBtn.toggleAttribute('disabled', this.#saving);
      }
    }
    for (const sel of ['#art-share-menu', '#normal-share-menu', '#art-push-btn', '#normal-push-btn']) {
      this.$(sel)?.toggleAttribute('disabled', this.#saving || this.#withdrawing);
    }
  }

  async #withdraw() {
    if (this.#saving || this.#withdrawing || !this.#draft.id) return;
    await runWithdrawArticleWorkflow({
      draft: this.#draft,
      getSavedBaseline: () => this.#savedBaseline,
      updateSavedBaseline: (next) => {
        this.#savedBaseline = next;
        this.#savedSnapshot = serializeArticleDraft(next);
      },
      onBusyChange: (busy) => {
        this.#withdrawing = busy;
        this.#syncBusyButtons();
      },
      onAfterWithdraw: () => {
        this.#metaDrawer.syncPublishedAtInput();
        this.#metaDrawer.syncFooterToggles();
        this.#metaDrawer.syncCoverStrip();
        this.#syncActionButtons();
        this.#notifyDirty({ scheduleBackup: false });
      },
    });
  }

  async #save(publishAfter = false) {
    if (this.#saving || this.#withdrawing) return;
    const liveBody = this.#yukiEditor?.value;
    if (typeof liveBody === 'string' && liveBody !== this.#draft.body_markdown) {
      this.#draft.body_markdown = liveBody;
    }
    await runSaveArticleWorkflow({
      draft: this.#draft,
      savedBaseline: this.#savedBaseline,
      publishAfter,
      errorCount: this.#previewSync.getErrorCount(),
      onOpenMetaPanel: (opts) => this.#openMetaPanel(opts),
      onSyncSlugInput: (slug) => {
        const slugInput = this.$('[data-field="slug"]');
        if (slugInput) slugInput.value = slug;
      },
      onBusyChange: (busy) => {
        this.#saving = busy;
        this.#syncBusyButtons();
      },
      onCreatedId: (id) => {
        this.#loadedId = id;
      },
      onClearLocalDraft: (ids) => this.#localDraft.clearSavedDraft(ids),
      onCaptureBaseline: (d) => this.#captureSavedBaseline(d),
      onSyncAfterCreateError: () => {
        this.#localDraft.syncBanner();
        this.#metaDrawer.syncFooterToggles();
        this.#metaDrawer.syncCoverStrip();
        this.#syncActionButtons();
      },
      onCleanupOrphanTags: (ids) => this.#cleanupUnreferencedTagIds(ids),
      onAfterSave: () => {
        this.#metaDrawer.syncTextFields();
        this.#localDraft.syncBanner();
        this.#metaDrawer.syncPublishedAtInput();
        this.#metaDrawer.syncFooterToggles();
        this.#metaDrawer.syncCoverStrip();
        this.#syncActionButtons();
        this.#previewSync.syncPreviewMasthead();
      },
    });
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      ${renderClassicTopbar({
        modeToggleShortcut: MODE_TOGGLE_SHORTCUT,
        immersiveShortcut: IMMERSIVE_SHORTCUT,
      })}

      <div id="local-draft-host"></div>

      <div class="workspace">
        <div class="editor-col">
          <yuki-editor
            id="yuki-editor"
            mode="split"
            ${this.#immersive ? 'immersive' : 'chromeless'}
            placeholder="${c.sourcePlaceholder}"
          >
            <div slot="toolbar-left" class="art-toolbar-left">
              <yukilog-back-pill
                id="edit-back-pill"
                fallback="#/articles"
                fallback-label="${ADMIN_COPY.navOrigins.articles}"
              ></yukilog-back-pill>
              <yukilog-badge id="art-status-badge" size="xs" tone="warn">${COMMON_COPY.status.draft}</yukilog-badge>
              <yukilog-badge id="art-dirty-badge" class="is-hidden" size="xs" tone="warn">${c.unsavedShort}</yukilog-badge>
            </div>

            <div slot="toolbar-tools" class="art-toolbar-tools">
              <yukilog-button
                id="insert-media-btn"
                tone="secondary"
                size="sm"
                pill
                data-tip="${c.insertMediaTip}"
                data-tip-pos="bottom"
              >
                <yukilog-icon name="media" size="13"></yukilog-icon>
                <span class="art-btn-label">${c.insertMedia}</span>
              </yukilog-button>
            </div>

            <div slot="toolbar-actions" class="art-toolbar-actions">
              <yukilog-button
                id="open-meta-drawer-btn"
                tone="secondary"
                size="sm"
                pill
                data-tip="${c.metaDrawerTip(META_DRAWER_SHORTCUT)}"
                data-tip-pos="bottom"
              >
                <yukilog-icon name="sidebar" size="13"></yukilog-icon>
                <span>${c.metaDrawerBtn}</span>
                <span class="meta-btn-dot is-hidden" id="meta-btn-dot" aria-hidden="true"></span>
              </yukilog-button>
              <div class="topbar-actions" id="topbar-actions"></div>
            </div>

            <header slot="preview-masthead" class="preview-masthead" id="preview-masthead"></header>

            <button
              slot="status-extra"
              type="button"
              class="status-matter-btn is-hidden"
              id="status-matter-btn"
              data-tip="${c.statusFrontMatterTip}"
            >
              <span class="status-matter-dot" aria-hidden="true"></span>
              <span id="status-matter-text"></span>
            </button>
          </yuki-editor>
        </div>

        ${renderMetaDrawerPanel()}
      </div>

      <yukilog-media-picker id="cover-media-picker" images-only heading="${c.pickCover}"></yukilog-media-picker>
      <yukilog-media-picker
        id="inline-media-picker"
        multiple
        allow-upload
        heading="${c.insertMediaPickerTitle}"
      ></yukilog-media-picker>
      <yukilog-modal id="matter-modal" size="md" heading="${c.matterModalTitle}">
        <div id="matter-modal-body"></div>
        <div slot="footer" id="matter-modal-foot"></div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.articles;
    const opts = { signal: this.signal };

    const normalSeg = this.$('#normal-mode-seg');
    if (normalSeg) {
      normalSeg.options = [
        { value: 'write', label: c.editorTabWrite },
        { value: 'preview', label: c.editorTabPreview },
      ];
      normalSeg.addEventListener(
        'change',
        (e) => {
          const val = e.detail?.value === 'preview' ? 'preview' : 'write';
          this.#yukiEditor?.setMode?.(val, { focusEditor: val === 'write' });
        },
        opts,
      );
    }

    const ye = this.#yukiEditor;
    if (ye) {
      ye.renderer = (source, { signal }) => adminApi.previewMarkup(source, signal);
      ye.uploadFiles = (files, { fromPaste }) => this.#media.uploadInlineMediaFiles(files, { fromPaste });

      ye.addEventListener(
        'input',
        (e) => {
          this.#draft.body_markdown = e.detail?.value ?? '';
          this.#syncWordCount();
          this.#frontMatter.schedule();
          this.#notifyDirty();
        },
        opts,
      );
      ye.addEventListener(
        'preview-rendered',
        (e) => {
          if (e.detail?.source === this.#draft.body_markdown) this.#frontMatter.refresh();
        },
        opts,
      );
      ye.addEventListener('mode-change', () => this.#syncModeControls(), opts);
      ye.addEventListener(
        'width-tier-change',
        (e) => this.$('#insert-media-btn')?.toggleAttribute('icon', Boolean(e.detail?.compactIcons)),
        opts,
      );
      ye.addEventListener(
        'immersive-change',
        (e) => this.#setImmersive(Boolean(e.detail?.immersive)),
        opts,
      );
      ye.addEventListener('save', () => void this.#save(false), opts);
      ye.addEventListener(
        'diagnostics-click',
        () => this.#openMetaPanel({ scrollToChecks: true }),
        opts,
      );
    }

    this.$('#enter-immersive-btn')?.addEventListener('click', () => this.#setImmersive(true), opts);
    this.$('#open-meta-drawer-btn')?.addEventListener(
      'click',
      () => this.#setDrawerOpen(!this.#drawerOpen),
      opts,
    );
    this.$('#meta-backdrop')?.addEventListener('click', () => this.#setDrawerOpen(false), opts);
    this.$('#meta-drawer-close')?.addEventListener('click', () => this.#setDrawerOpen(false), opts);
    this.$('#status-matter-btn')?.addEventListener('click', () => this.#frontMatter.openModal(), opts);

    this.$('#preview-wide-btn')?.addEventListener(
      'click',
      () => {
        this.#previewWide = !this.#previewWide;
        this.#syncModeControls();
        this.#yukiEditor?.relayoutPreview?.();
      },
      opts,
    );
    this.$('#normal-punct-btn')?.addEventListener(
      'click',
      () => this.#yukiEditor?.openPunctuationModal?.(),
      opts,
    );

    this.$('#article-checks')?.addEventListener(
      'click',
      (event) => {
        const target = event.target.closest('[data-check-line], [data-check-retry]');
        if (!target) return;
        if (target.hasAttribute('data-check-retry')) {
          this.#previewSync.scheduleChecks(true);
          return;
        }
        const line = Number(target.dataset.checkLine);
        if (this.#immersive) this.#setDrawerOpen(false);
        this.#yukiEditor?.revealLine?.(line);
      },
      opts,
    );

    this.#metaDrawer.bindControls(this.signal);
    this.#media.bindPickers(this.signal);

    for (const menuId of ['#art-share-menu', '#normal-share-menu']) {
      const shareMenu = this.$(menuId);
      if (shareMenu) {
        shareMenu.items = ARTICLE_SHARE_ITEMS;
        shareMenu.addEventListener(
          'select',
          (e) => void runArticleShareAction(this.#draft, e.detail?.id, shareMenu),
          opts,
        );
      }
    }

    const openPush = () => {
      if (!this.#draft?.id || this.#draft.status !== 'published') return;
      openDispatchModal({ targetType: 'article', targetId: this.#draft.id });
    };
    this.$('#art-push-btn')?.addEventListener('click', openPush, opts);
    this.$('#normal-push-btn')?.addEventListener('click', openPush, opts);

    const onActionClick = (e) => {
      const actEl = e.target.closest('[data-act]');
      if (!actEl) return;
      const act = actEl.dataset.act;
      if (act === 'save') void this.#save(false);
      else if (act === 'publish') void this.#save(true);
      else if (act === 'withdraw') void this.#withdraw();
    };
    this.$('#topbar-actions')?.addEventListener('click', onActionClick, opts);
    this.$('#normal-topbar-actions')?.addEventListener('click', onActionClick, opts);

    this.#syncAllFields();
  }
}

defineElement('yukilog-admin-article-edit', YukilogAdminArticleEdit);
