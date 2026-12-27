/**
 * 管理端文章写作工作台：<yukilog-admin-article-edit>
 * - 持久化双模外壳：<yukilog-editor> 与含头图/标题/摘要刊头的 <yukilog-prose> 并存切换，写作 ↔ 预览同步滚动进度且绝不丢失光标与 Undo 历史；
 * - 脏状态追踪 + 未保存离开守卫（hasUnsavedChanges / yukilog:dirty-change）+ localStorage 防抖本地草稿自动暂存与恢复；
 * - 正文直插媒体闭环：顶栏「插入媒体」多选/直传弹窗 + 编辑区粘贴/拖拽图片/视频/音频占位符原地回填；
 * - 发布态语义自适应顶栏（已发布：查看公开页 / 撤回草稿 / 保存更新；草稿：保存草稿 / 发布文章）+ 发布时间选择器 + 发布前错误检查二次确认；
 * - 7:3 一屏 100dvh 布局 + Ctrl+S / Cmd+S 快捷保存 + 新建首存后无刷新更新 URL。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../shared/core/yukilog-share.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { isImageViewerOpen } from '../../shared/components/image-viewer.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import '../../shared/components/checkbox.js';
import '../../shared/components/modal.js';
import '../../shared/components/badge.js';
import { checkFrontMatter, checkRenderedArticle } from '../state/article-checks.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import '../components/punctuation-modal.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';
import { normalizePastedMediaFile } from '../state/upload-batch.js';
import {
  computeFrontMatterPlan,
  frontMatterFingerprint,
  parseFrontMatter,
} from '../state/front-matter.js';
import {
  ArticlePreviewStageController,
  previewStageSheet,
} from './article-edit/preview-stage.js';

const LOCAL_DRAFT_DEBOUNCE_MS = 1200;
const INLINE_MEDIA_EXT_RE = /\.(mp3|ogg|wav|flac|m4a|aac|mp4|webm)$/i;

const sheet = await loadStyleSheet(new URL('./article-edit.css', import.meta.url));

function countWords(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

function isoToLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

function localInputToIso(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  const date = match
    ? new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6] || 0),
      )
    : new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString();
}

function stripUploadMeta(res) {
  const { duplicated: _d, similar_media: _s, ...media } = res || {};
  return media;
}

function formatMediaLy(item) {
  const url = item?.url || (item?.storage_key ? `/media/${item.storage_key}` : '');
  if (!url) return '';
  const alt =
    String(item?.original_name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[\[\]]/g, '')
      .trim() || ADMIN_COPY.media.defaultAlt;
  const mime = String(item?.media_type || '').toLowerCase();
  if (mime.startsWith('video/')) return `![${alt}](${url}){type=video}`;
  if (mime.startsWith('audio/')) return `![${alt}](${url}){type=audio}`;
  return `![${alt}](${url})`;
}

function isSupportedInlineMedia(file) {
  if (!file) return false;
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  if (mime === 'video/mp4' || mime === 'video/webm') return true;
  if (mime.startsWith('audio/')) return true;
  return INLINE_MEDIA_EXT_RE.test(String(file.name || ''));
}

function extractClipboardMediaFiles(clipboardData) {
  if (!clipboardData) return [];
  const direct = [...(clipboardData.files || [])];
  if (direct.length) return direct.filter(isSupportedInlineMedia);
  const fromItems = [...(clipboardData.items || [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean);
  return fromItems.filter(isSupportedInlineMedia);
}

function extractDropMediaFiles(dataTransfer) {
  if (!dataTransfer) return [];
  return [...(dataTransfer.files || [])].filter(isSupportedInlineMedia);
}

function dataTransferHasFiles(dataTransfer) {
  return Array.from(dataTransfer?.types || []).includes('Files');
}

function sanitizePlaceholderName(name) {
  return String(name || 'media')
    .replace(/[\r\n]+/g, ' ')
    .replace(/--+/g, '_')
    .trim() || 'media';
}

const IS_APPLE_PLATFORM =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const MODE_TOGGLE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘E' : 'Ctrl+E';

function localDraftStorageKey(id) {
  return `yukilog:article-draft:${id || 'new'}`;
}

function readLocalDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.draft || typeof parsed.draft !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalDraft(key, draft) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), draft }));
  } catch {
    // 忽略隐私模式或配额限制
  }
}

function removeLocalDraft(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略隐私模式限制
  }
}

export class YukilogAdminArticleEdit extends YukilogElement {
  static styles = [sheet, previewStageSheet];
  static observedAttributes = ['article-id'];

  #mounted = false;
  #mode = 'write'; // write | preview
  #previewWide = false;
  #previewHtml = '';
  #previewCachedSource = null;
  #previewProseReady = false;
  #previewTimer = 0;
  #previewAbort = null;
  #previewInflight = null;
  #previewIdleHandle = 0;
  #previewIdleUsesRic = false;
  #previewPendingData = null;
  #pendingPreviewAnchor = null;
  #savedEditorScrollTop = null;
  #previewUserScrolled = false;
  #previewStage = new ArticlePreviewStageController({
    getRoot: () => this.root,
    getPane: () => this.$('#preview-pane'),
    getProse: () => this.$('yukilog-prose'),
    onUserScroll: () => {
      this.#previewUserScrolled = true;
      this.#pendingPreviewAnchor = null;
    },
  });
  #detectedMatter = null;
  #matterPlan = null;
  #dismissedMatterKey = '';
  #matterTimer = 0;
  #checkTimer = 0;
  #checkAbort = null;
  #checkSource = null;
  #checkIssues = [];
  #checkState = 'pending';
  #matterModalItems = [];
  #applyingMatter = false;
  #loadedId = '__init__';
  #articleSessionEpoch = 0;
  #saving = false;
  #withdrawing = false;
  #draft = this.#blankDraft();
  #savedBaseline = null;
  #savedSnapshot = '';
  #lastDirty = false;
  #localDraftTimer = 0;
  #pendingLocalDraft = null;
  #uploadTokenSeq = 0;

  #blankDraft() {
    return {
      id: null,
      title: '',
      slug: '',
      category_id: adminStore.categories[0]?.id || '',
      series_id: null,
      series_order: null,
      series_title: null,
      cover_media_id: null,
      summary: '',
      body_markdown: '',
      allow_comments: true,
      featured: false,
      tag_ids: [],
      published_at: '',
      status: 'draft',
      updated_at: null,
      view_count: 0,
    };
  }

  #pickTrackableDraft(d = this.#draft) {
    return {
      title: String(d.title || ''),
      slug: String(d.slug || ''),
      category_id: String(d.category_id || ''),
      series_id: d.series_id || null,
      cover_media_id: d.cover_media_id || null,
      summary: String(d.summary || ''),
      body_markdown: String(d.body_markdown || ''),
      allow_comments: Boolean(d.allow_comments),
      featured: Boolean(d.featured),
      tag_ids: Array.isArray(d.tag_ids) ? [...new Set(d.tag_ids.filter(Boolean))] : [],
      published_at: String(d.published_at || ''),
    };
  }

  #serializeDraft(d = this.#draft) {
    const tagIds = Array.isArray(d.tag_ids)
      ? [...new Set(d.tag_ids.filter(Boolean))].sort()
      : [];
    return JSON.stringify({
      title: String(d.title || ''),
      slug: String(d.slug || ''),
      category_id: String(d.category_id || ''),
      series_id: d.series_id || null,
      cover_media_id: d.cover_media_id || null,
      summary: String(d.summary || ''),
      body_markdown: String(d.body_markdown || ''),
      allow_comments: Boolean(d.allow_comments),
      featured: Boolean(d.featured),
      tag_ids: tagIds,
      published_at: isoToLocalInput(d.published_at),
    });
  }

  #captureSavedBaseline(draft = this.#draft) {
    this.#savedBaseline = this.#pickTrackableDraft(draft);
    this.#savedSnapshot = this.#serializeDraft(this.#savedBaseline);
    this.#notifyDirty({ scheduleBackup: false });
  }

  /** 供管理端全局未保存离开守卫查询。 */
  hasUnsavedChanges() {
    if (!this.#savedSnapshot) return false;
    return this.#serializeDraft(this.#draft) !== this.#savedSnapshot;
  }

  #notifyDirty({ scheduleBackup = true } = {}) {
    const dirty = this.hasUnsavedChanges();
    if (dirty !== this.#lastDirty) {
      this.#lastDirty = dirty;
      window.dispatchEvent(new Event('yukilog:dirty-change'));
    }
    if (!scheduleBackup) return;
    if (dirty) {
      this.#scheduleLocalDraftBackup();
    } else {
      clearTimeout(this.#localDraftTimer);
      this.#localDraftTimer = 0;
      if (!this.#pendingLocalDraft) {
        removeLocalDraft(localDraftStorageKey(this.#draft.id));
      }
    }
  }

  #scheduleLocalDraftBackup() {
    clearTimeout(this.#localDraftTimer);
    const key = localDraftStorageKey(this.#draft.id);
    const epoch = this.#articleSessionEpoch;
    this.#localDraftTimer = setTimeout(() => {
      this.#localDraftTimer = 0;
      if (!this.isConnected || epoch !== this.#articleSessionEpoch) return;
      if (!this.hasUnsavedChanges()) return;
      writeLocalDraft(key, this.#pickTrackableDraft(this.#draft));
    }, LOCAL_DRAFT_DEBOUNCE_MS);
  }

  #checkLocalDraftBackup(id) {
    const key = localDraftStorageKey(id);
    const stored = readLocalDraft(key);
    if (!stored?.draft) {
      this.#pendingLocalDraft = null;
      if (this.#mounted) this.#syncLocalDraftBanner();
      return;
    }

    const candidate = {
      ...this.#draft,
      title: typeof stored.draft.title === 'string' ? stored.draft.title : this.#draft.title,
      slug: typeof stored.draft.slug === 'string' ? stored.draft.slug : this.#draft.slug,
      category_id:
        typeof stored.draft.category_id === 'string'
          ? stored.draft.category_id
          : this.#draft.category_id,
      series_id: stored.draft.series_id ?? null,
      cover_media_id: stored.draft.cover_media_id ?? null,
      summary: typeof stored.draft.summary === 'string' ? stored.draft.summary : this.#draft.summary,
      body_markdown:
        typeof stored.draft.body_markdown === 'string'
          ? stored.draft.body_markdown
          : this.#draft.body_markdown,
      allow_comments:
        typeof stored.draft.allow_comments === 'boolean'
          ? stored.draft.allow_comments
          : this.#draft.allow_comments,
      featured:
        typeof stored.draft.featured === 'boolean'
          ? stored.draft.featured
          : this.#draft.featured,
      tag_ids: Array.isArray(stored.draft.tag_ids)
        ? stored.draft.tag_ids.filter(Boolean)
        : this.#draft.tag_ids,
      published_at:
        typeof stored.draft.published_at === 'string'
          ? stored.draft.published_at
          : this.#draft.published_at,
    };

    if (this.#serializeDraft(candidate) === this.#savedSnapshot) {
      removeLocalDraft(key);
      this.#pendingLocalDraft = null;
      if (this.#mounted) this.#syncLocalDraftBanner();
      return;
    }

    this.#pendingLocalDraft = {
      key,
      savedAt: Number(stored.savedAt) || Date.now(),
      draft: this.#pickTrackableDraft(candidate),
    };
    if (this.#mounted) this.#syncLocalDraftBanner();
  }

  #syncLocalDraftBanner() {
    const host = this.$('#local-draft-host');
    if (!host) return;
    if (!this.#pendingLocalDraft) {
      host.replaceChildren();
      return;
    }
    const c = ADMIN_COPY.articles;
    const savedTime = formatDate(new Date(this.#pendingLocalDraft.savedAt).toISOString(), {
      withTime: true,
    });
    renderInto(
      host,
      html`
        <div class="local-draft-banner" role="status">
          <span class="local-draft-text">${c.localDraftFound(savedTime)}</span>
          <div class="local-draft-ops">
            <yukilog-button size="sm" tone="primary" pill data-act="restore-local-draft">
              ${c.localDraftRestore}
            </yukilog-button>
            <yukilog-button size="sm" tone="ghost" pill data-act="discard-local-draft">
              ${c.localDraftDiscard}
            </yukilog-button>
          </div>
        </div>
      `,
    );

    host.querySelector('[data-act="restore-local-draft"]')?.addEventListener('click', () => {
      const restored = this.#pendingLocalDraft?.draft;
      if (!restored) return;
      const prevSeriesId = this.#draft.series_id;
      Object.assign(this.#draft, restored);
      if (this.#draft.series_id !== prevSeriesId) {
        this.#draft.series_order = null;
        this.#draft.series_title = null;
      }
      this.#pendingLocalDraft = null;
      this.#syncLocalDraftBanner();
      this.#syncAllFields();
      this.#notifyDirty();
      toast.success(c.localDraftRestoredToast);
    });

    host.querySelector('[data-act="discard-local-draft"]')?.addEventListener('click', () => {
      if (this.#pendingLocalDraft?.key) removeLocalDraft(this.#pendingLocalDraft.key);
      this.#pendingLocalDraft = null;
      this.#syncLocalDraftBanner();
    });
  }

  onConnect() {
    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.some((s) => ['categories', 'series', 'tags', 'media'].includes(s))) return;
        }
        if (this.#mounted) {
          this.#syncOptionsFromStore();
          this.#syncCoverStrip();
          this.#syncPreviewMasthead();
          this.#refreshMatterDetection();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#previewStage.hasOpenPopover()) {
          e.preventDefault();
          this.#previewStage.closeTopPopover();
          return;
        }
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

    window.addEventListener(
      'dragend',
      () => {
        this.$('#editor-pane')?.classList.remove('is-dragover');
      },
      { signal: this.signal },
    );

    void this.#syncArticle();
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

  #cancelPreviewIdleMount() {
    if (!this.#previewIdleHandle) return;
    if (this.#previewIdleUsesRic && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this.#previewIdleHandle);
    } else {
      clearTimeout(this.#previewIdleHandle);
    }
    this.#previewIdleHandle = 0;
    this.#previewIdleUsesRic = false;
  }

  #cancelPreviewWork({ resetCache = false } = {}) {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    this.#previewAbort?.abort();
    this.#previewAbort = null;
    this.#previewInflight = null;
    this.#cancelPreviewIdleMount();
    this.#previewPendingData = null;
    if (resetCache) {
      this.#previewHtml = '';
      this.#previewCachedSource = null;
      this.#previewProseReady = false;
      this.$('#preview-pane')?.classList.remove('is-syncing');
    }
  }

  onDisconnect() {
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    clearTimeout(this.#checkTimer);
    this.#checkTimer = 0;
    clearTimeout(this.#localDraftTimer);
    this.#localDraftTimer = 0;
    this.#checkAbort?.abort();
    this.#checkSource = null;
    this.#cancelPreviewWork();
    this.#previewStage.disconnect();
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'article-id') {
      void this.#syncArticle();
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  async #syncArticle() {
    const id = this.getAttribute('article-id') || '';
    if (id === this.#loadedId) return;
    const epoch = ++this.#articleSessionEpoch;
    this.#loadedId = id;
    this.#mode = 'write';
    this.#previewWide = false;
    this.#cancelPreviewWork({ resetCache: true });
    this.#pendingPreviewAnchor = null;
    this.#savedEditorScrollTop = null;
    this.#previewUserScrolled = false;
    this.#previewStage.reset();
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    clearTimeout(this.#localDraftTimer);
    this.#localDraftTimer = 0;
    this.#detectedMatter = null;
    this.#matterPlan = null;
    this.#dismissedMatterKey = '';
    this.#matterModalItems = [];
    this.#pendingLocalDraft = null;
    const matterModal = this.$('#matter-modal');
    if (matterModal) matterModal.open = false;

    this.$('#edit-back-pill')?.refresh?.();

    if (!id) {
      this.#draft = this.#blankDraft();
      this.#captureSavedBaseline(this.#draft);
      this.#checkLocalDraftBackup('');
      if (this.#mounted) this.#syncAllFields();
      return;
    }
    try {
      const data = await adminApi.getArticle(id);
      if (epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      this.#draft = {
        id: data.id,
        title: data.title,
        slug: data.slug,
        category_id: data.category_id,
        series_id: data.series_id,
        series_order: data.series_order ?? null,
        series_title: data.series_title ?? null,
        cover_media_id: data.cover_media_id,
        summary: data.summary || '',
        body_markdown: data.body_markdown,
        allow_comments: data.allow_comments,
        featured: Boolean(data.featured_at),
        tag_ids: data.tag_ids || [],
        published_at: data.published_at || '',
        status: data.status,
        updated_at: data.updated_at,
        view_count: data.view_count ?? 0,
      };
      this.#captureSavedBaseline(this.#draft);
      this.#checkLocalDraftBackup(id);
      if (this.#mounted) this.#syncAllFields();
    } catch (error) {
      if (epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      toast.error(error?.message || ADMIN_COPY.articles.loadFailed);
    }
  }

  #hasOpenModal() {
    if (
      isImageViewerOpen() ||
      this.$('#cover-media-picker')?.open ||
      this.$('#inline-media-picker')?.open ||
      this.$('#matter-modal')?.open ||
      this.$('#art-punct-modal')?.open
    ) {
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
      const ed = this.$('yukilog-editor');
      const anchor = ed?.getViewportAnchor?.() || {
        edge: 'middle',
        line: 1,
        focusFrac: 0.5,
        ratio: ed?.getScrollRatio?.() ?? 0,
      };
      this.#savedEditorScrollTop = ed?.getScrollTop?.() ?? null;
      this.#pendingPreviewAnchor = anchor;
      this.#previewUserScrolled = false;
      this.#mode = 'preview';

      const source = this.#draft.body_markdown;
      if (this.#previewPendingData?.source === source) {
        this.#applyCommittedPreview(source, this.#previewPendingData.res);
      }
      this.#syncPreviewMasthead();

      const isExactCached = this.#previewCachedSource === source;
      const needsFreshFetch = !isExactCached;
      const previewPane = this.$('#preview-pane');
      const hideUntilReady = needsFreshFetch && !this.#previewHtml && Boolean(source.trim());
      previewPane?.classList.toggle('is-syncing', hideUntilReady);

      // 桌面端预排版区保持真实尺寸：可在揭开预览面板前先完成精确滚位，彻底零闪动
      const preMeasured = Boolean(previewPane && previewPane.clientWidth > 0);
      if (!hideUntilReady && preMeasured) {
        this.#previewStage.syncLayoutNow();
        this.#applyPreviewAnchor(anchor);
      }

      this.#syncModeView();

      if (!hideUntilReady) {
        if (!preMeasured) {
          this.#previewStage.syncLayoutNow();
        }
        this.#applyPreviewAnchor(anchor);
        this.#previewStage.updateScrollStateNow();
        if (isExactCached && this.#previewProseReady) {
          this.#pendingPreviewAnchor = null;
        }
      }

      if (needsFreshFetch) {
        clearTimeout(this.#previewTimer);
        this.#previewTimer = 0;
        void this.#loadPreview(anchor);
      }
      return;
    }

    // 返回写作时绝不跟随预览滚动位置；桌面端因编辑器未进 display:none，原位零跳动保留
    const savedTop = this.#savedEditorScrollTop;
    this.#pendingPreviewAnchor = null;
    this.#mode = 'write';
    this.$('#preview-pane')?.classList.remove('is-syncing');
    this.#syncModeView();
    const ed = this.$('yukilog-editor');
    if (Number.isFinite(savedTop) && Math.abs((ed?.getScrollTop?.() ?? 0) - savedTop) > 1) {
      ed?.setScrollTop?.(savedTop);
    }
    if (focusEditor) {
      ed?.focus?.({ preventScroll: true });
    }
    if (Number.isFinite(savedTop)) {
      requestAnimationFrame(() => {
        if (this.#mode !== 'write') return;
        if (Math.abs((ed?.getScrollTop?.() ?? 0) - savedTop) > 1) {
          ed?.setScrollTop?.(savedTop);
        }
        if (focusEditor) ed?.focus?.({ preventScroll: true });
      });
    }
  }

  #syncModeView() {
    const modeSeg = this.$('[data-role="mode"]');
    if (modeSeg && modeSeg.value !== this.#mode) modeSeg.value = this.#mode;
    const isWrite = this.#mode === 'write';
    const c = ADMIN_COPY.articles;

    const editorPane = this.$('#editor-pane');
    if (editorPane) {
      editorPane.classList.toggle('pane-inactive', !isWrite);
      editorPane.toggleAttribute('inert', !isWrite);
    }
    const previewPane = this.$('#preview-pane');
    if (previewPane) {
      previewPane.classList.toggle('pane-inactive', isWrite);
      previewPane.toggleAttribute('inert', isWrite);
    }

    this.$('#insert-media-btn')?.classList.toggle('is-hidden', !isWrite);
    this.$('#art-punct-btn')?.classList.toggle('is-hidden', !isWrite);

    const wideBtn = this.$('#preview-wide-btn');
    if (wideBtn) {
      wideBtn.classList.toggle('is-hidden', isWrite);
      wideBtn.setAttribute('tone', this.#previewWide ? 'primary' : 'secondary');
      wideBtn.dataset.tip = this.#previewWide ? c.previewWideRestoreTip : c.previewWideExpandTip;
      const label = wideBtn.querySelector('#preview-wide-label');
      if (label) label.textContent = this.#previewWide ? c.previewWideRestore : c.previewWideExpand;
    }

    this.$('.workspace')?.classList.toggle('is-preview-wide', !isWrite && this.#previewWide);
    this.#previewStage.onModeChange(!isWrite);
  }

  #syncFooterToggles() {
    const featToggle = this.$('yukilog-toggle[data-field="featured"]');
    if (featToggle) featToggle.toggleAttribute('checked', Boolean(this.#draft.featured));
    const commentsToggle = this.$('yukilog-toggle[data-field="allow_comments"]');
    if (commentsToggle) commentsToggle.toggleAttribute('checked', Boolean(this.#draft.allow_comments));
  }

  #syncWordCount() {
    const el = this.$('#word-count');
    if (el) el.textContent = ADMIN_COPY.articles.wordCount(countWords(this.#draft.body_markdown));
  }

  #syncPublishedAtInput() {
    const input = this.$('#published-at-input');
    const clearBtn = this.$('#clear-published-at-btn');
    const formatted = isoToLocalInput(this.#draft.published_at);
    if (input && input.value !== formatted) {
      input.value = formatted;
    }
    if (clearBtn) {
      clearBtn.classList.toggle('is-hidden', !formatted);
    }
  }

  #syncActionButtons() {
    const host = this.$('#topbar-actions');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const isPublished = this.#draft.status === 'published';
    const canPush = Boolean(this.#draft?.id && isPublished);

    const pubLink = this.$('#art-public-link');
    if (pubLink) {
      const canView = Boolean(isPublished && this.#draft.slug);
      pubLink.classList.toggle('is-hidden', !canView);
      if (canView) pubLink.setAttribute('href', `/articles/${this.#draft.slug}`);
    }
    const shareMenu = this.$('#art-share-menu');
    if (shareMenu) {
      const canShare = Boolean(this.#draft?.id && isPublished && this.#draft.slug);
      shareMenu.classList.toggle('is-hidden', !canShare);
      if (!canShare) shareMenu.open = false;
    }
    this.$('#art-push-btn')?.classList.toggle('is-hidden', !canPush);

    if (isPublished) {
      renderInto(
        host,
        html`
          <yukilog-button tone="secondary" size="sm" pill data-act="withdraw">
            ${c.withdrawDraft}
          </yukilog-button>
          <yukilog-button tone="ink" size="sm" pill data-act="save">
            ${c.saveUpdate}
          </yukilog-button>
        `,
      );
    } else {
      renderInto(
        host,
        html`
          <yukilog-button tone="secondary" size="sm" pill data-act="save">
            ${c.saveDraft}
          </yukilog-button>
          <yukilog-button tone="ink" size="sm" pill data-act="publish">
            ${c.publishNow}
          </yukilog-button>
        `,
      );
    }

    this.#syncBusyButtons();
  }

  #syncPreviewMasthead() {
    const host = this.$('#preview-masthead');
    if (!host) return;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = cover ? (cover.card_url || cover.url || '') : '';
    const title = this.#draft.title.trim();
    const summary = this.#draft.summary.trim();

    if (!coverUrl && !title && !summary) {
      host.replaceChildren();
      return;
    }

    renderInto(
      host,
      html`
        ${coverUrl
          ? html`
              <div class="preview-cover-wrap">
                <yukilog-cover
                  adaptive
                  max-height="360px"
                  src="${coverUrl}"
                  alt="${title || ADMIN_COPY.articles.fieldCover}"
                  seed="${this.#draft.slug || 'preview'}"
                ></yukilog-cover>
              </div>
            `
          : ''}
        ${title ? html`<h1 class="preview-title">${title}</h1>` : ''}
        ${summary ? html`<p class="preview-lead">${summary}</p>` : ''}
      `,
    );
  }

  #collectPreviewSourceBlocks() {
    const pane = this.$('#preview-pane');
    const prose = this.$('yukilog-prose');
    if (!pane || !prose?.root) return [];
    const paneRect = pane.getBoundingClientRect();
    const scrollTop = pane.scrollTop;
    const blocks = [];
    for (const el of prose.root.querySelectorAll('[data-lm-source-start]')) {
      const start = Number(el.dataset.lmSourceStart);
      if (!Number.isFinite(start) || start <= 0) continue;
      const rawEnd = Number(el.dataset.lmSourceEnd);
      const end = Number.isFinite(rawEnd) && rawEnd >= start ? rawEnd : start;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;
      const top = rect.top - paneRect.top + scrollTop;
      blocks.push({
        start,
        end,
        span: end - start,
        top,
        bottom: top + rect.height,
        height: rect.height,
      });
    }
    return blocks;
  }

  #resolvePreviewScrollTop(anchor) {
    const pane = this.$('#preview-pane');
    if (!pane || !anchor) return 0;
    const maxScroll = Math.max(0, pane.scrollHeight - pane.clientHeight);
    if (maxScroll <= 0 || anchor.edge === 'top') return 0;
    if (anchor.edge === 'bottom') return maxScroll;

    const blocks = this.#collectPreviewSourceBlocks();
    const fallbackRatio = Math.max(0, Math.min(1, Number(anchor.ratio) || 0));
    if (!blocks.length || !Number.isFinite(anchor.line)) {
      return Math.round(maxScroll * fallbackRatio);
    }

    const line = anchor.line;
    let hit = null;
    let prev = null;
    let next = null;

    for (const b of blocks) {
      if (line >= b.start && line <= b.end + 1) {
        if (!hit || b.span < hit.span || (b.span === hit.span && b.height < hit.height)) {
          hit = b;
        }
      } else if (b.end < line) {
        if (!prev || b.end > prev.end || (b.end === prev.end && b.span < prev.span)) {
          prev = b;
        }
      } else if (b.start > line) {
        if (!next || b.start < next.start || (b.start === next.start && b.span < next.span)) {
          next = b;
        }
      }
    }

    let targetDocY;
    if (hit) {
      const denom = Math.max(1, hit.end - hit.start + 1);
      const frac = Math.max(0, Math.min(1, (line - hit.start) / denom));
      targetDocY = hit.top + frac * hit.height;
    } else if (prev && next) {
      const gap = Math.max(1, next.start - prev.end);
      const frac = Math.max(0, Math.min(1, (line - prev.end) / gap));
      targetDocY = prev.bottom + frac * Math.max(0, next.top - prev.bottom);
    } else if (next) {
      const frac = Math.max(0, Math.min(1, (line - 1) / Math.max(1, next.start - 1)));
      targetDocY = frac * next.top;
    } else if (prev) {
      targetDocY = prev.bottom;
    } else {
      return Math.round(maxScroll * fallbackRatio);
    }

    const focusFrac = Number.isFinite(anchor.focusFrac)
      ? Math.max(0, Math.min(1, anchor.focusFrac))
      : 0.5;
    // 顶部半屏过渡区平滑抵消封面刊头高度差，避免从 scrollTop=0 轻滚几像素就跨过整张封面图
    let mastheadBlend = 0;
    if (focusFrac < 0.5 && blocks.length) {
      const firstBlockTop = Math.min(...blocks.map((b) => b.top));
      const t = focusFrac / 0.5;
      mastheadBlend = (1 - t) * Math.max(0, firstBlockTop);
    }
    const desired = targetDocY - pane.clientHeight * focusFrac - mastheadBlend;
    return Math.max(0, Math.min(maxScroll, Math.round(desired)));
  }

  #applyPreviewAnchor(anchor) {
    const pane = this.$('#preview-pane');
    if (!pane || !anchor) return;
    pane.scrollTop = this.#resolvePreviewScrollTop(anchor);
  }

  #getPreviewViewportAnchor() {
    const pane = this.$('#preview-pane');
    if (!pane) return null;
    const scrollTop = pane.scrollTop;
    const clientHeight = pane.clientHeight;
    const maxScroll = Math.max(0, pane.scrollHeight - clientHeight);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;

    if (maxScroll <= 1 || scrollTop <= 8) {
      return { edge: 'top', line: 1, focusFrac: 0, ratio: 0 };
    }
    if (scrollTop >= maxScroll - 8) {
      return { edge: 'bottom', line: Infinity, focusFrac: 1, ratio: 1 };
    }

    const edgeSpan = Math.min(clientHeight * 0.5, maxScroll * 0.5);
    let focusFrac = 0.5;
    if (edgeSpan > 0) {
      if (scrollTop < edgeSpan) focusFrac = 0.5 * (scrollTop / edgeSpan);
      else if (scrollTop > maxScroll - edgeSpan) {
        focusFrac = 1 - 0.5 * ((maxScroll - scrollTop) / edgeSpan);
      }
    }

    const sampleY = scrollTop + clientHeight * focusFrac;
    const blocks = this.#collectPreviewSourceBlocks();
    let hit = null;
    let prev = null;
    let next = null;
    for (const b of blocks) {
      if (sampleY >= b.top && sampleY <= b.bottom) {
        if (!hit || b.span < hit.span || (b.span === hit.span && b.height < hit.height)) hit = b;
      } else if (b.bottom < sampleY) {
        if (!prev || b.bottom > prev.bottom || (b.bottom === prev.bottom && b.span < prev.span)) prev = b;
      } else if (b.top > sampleY) {
        if (!next || b.top < next.top || (b.top === next.top && b.span < next.span)) next = b;
      }
    }

    let line = 1;
    if (hit) {
      const frac = hit.height > 0 ? Math.max(0, Math.min(1, (sampleY - hit.top) / hit.height)) : 0;
      line = hit.start + frac * Math.max(1, hit.end - hit.start + 1);
    } else if (prev && next) {
      const gapY = Math.max(1, next.top - prev.bottom);
      const frac = Math.max(0, Math.min(1, (sampleY - prev.bottom) / gapY));
      line = prev.end + frac * Math.max(1, next.start - prev.end);
    } else if (next) {
      line = 1 + (sampleY / Math.max(1, next.top)) * Math.max(0, next.start - 1);
    } else if (prev) {
      line = prev.end + 1;
    } else {
      return { edge: 'middle', line: 1, focusFrac, ratio };
    }

    return { edge: 'middle', line, focusFrac, ratio };
  }

  #scheduleMatterDetection() {
    this.#scheduleChecks();
    clearTimeout(this.#matterTimer);
    this.#matterTimer = setTimeout(() => {
      this.#refreshMatterDetection();
    }, 220);
  }

  #refreshMatterDetection(overrideMatter = undefined) {
    this.#scheduleChecks();
    const fm =
      overrideMatter !== undefined
        ? overrideMatter
        : parseFrontMatter(this.#draft.body_markdown);
    const prevFp = frontMatterFingerprint(this.#detectedMatter);
    const nextFp = frontMatterFingerprint(fm);
    if (prevFp !== nextFp && this.#dismissedMatterKey && this.#dismissedMatterKey !== nextFp) {
      this.#dismissedMatterKey = '';
    }
    this.#detectedMatter = fm;
    this.#matterPlan = computeFrontMatterPlan(fm, this.#draft, adminStore);
    if (this.#mounted) {
      this.#syncMatterBanner();
    }
  }

  #scheduleChecks(force = false) {
    if (!this.#mounted) return;
    const source = this.#draft.body_markdown;
    if (!force && source === this.#checkSource) return;
    this.#checkSource = source;
    clearTimeout(this.#checkTimer);
    this.#checkAbort?.abort();
    const controller = new AbortController();
    this.#checkAbort = controller;
    this.#checkIssues = checkFrontMatter(source);
    this.#checkState = source.trim() ? 'pending' : 'ready';
    this.#renderChecks();
    if (!source.trim()) return;
    this.#checkTimer = setTimeout(async () => {
      try {
        const rendered = await adminApi.inspectMarkup(source, controller.signal);
        if (controller.signal.aborted || !this.isConnected || this.#draft.body_markdown !== source) return;
        this.#checkIssues = [...checkFrontMatter(source), ...checkRenderedArticle(source, rendered)];
        this.#checkState = 'ready';
      } catch {
        if (controller.signal.aborted || !this.isConnected) return;
        this.#checkState = 'failed';
      }
      this.#renderChecks();
    }, 600);
  }

  #renderChecks() {
    const host = this.$('#article-checks');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const errors = this.#checkIssues.filter((issue) => issue.severity === 'error').length;
    const warnings = this.#checkIssues.length - errors;
    const panel = this.$('.meta-panel');
    const previousScroll = panel?.scrollTop || 0;
    renderInto(host, html`
      <div class="check-heading">
        <strong>${c.checksTitle}</strong>
        <yukilog-badge tone="${errors ? 'danger' : warnings ? 'warn' : this.#checkState === 'ready' ? 'success' : 'default'}">${c.checksSummary(errors, warnings)}</yukilog-badge>
      </div>
      <p class="check-hint">${c.checksHint}</p>
      <p class="check-status" role="status">${this.#checkState === 'pending' ? c.checksPending
        : this.#checkState === 'failed' ? c.checksFailed : !this.#checkIssues.length ? c.checksClean : ''}</p>
      ${this.#checkState === 'failed' ? html`<yukilog-button size="sm" tone="ghost" data-check-retry>${c.checksRetry}</yukilog-button>` : ''}
      <ul class="check-list">
        ${this.#checkIssues.map((issue) => {
          const message = c.checkMessages[issue.code];
          return html`<li class="check-item" data-severity="${issue.severity}" data-check-line="${issue.line}">
            <div class="check-location">
              <yukilog-badge tone="${issue.severity === 'error' ? 'danger' : 'warn'}">${issue.severity === 'error' ? c.checksError : c.checksWarn}</yukilog-badge>
              <yukilog-button size="sm" tone="ghost" data-check-line="${issue.line}">${c.checksLine(issue.line)}</yukilog-button>
            </div>
            <span>${typeof message === 'function' ? message(issue.detail) : message}</span>
          </li>`;
        })}
      </ul>
    `);
    if (panel) panel.scrollTop = previousScroll;
  }

  #syncMatterBanner() {
    const host = this.$('#matter-host');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const plan = this.#matterPlan;
    const fp = frontMatterFingerprint(this.#detectedMatter);
    if (!plan?.hasAnything || !fp || this.#dismissedMatterKey === fp) {
      host.replaceChildren();
      return;
    }
    const summary = c.matterBannerSummary(
      plan.actionableCount,
      plan.newTagCount,
      plan.unmatchedCount,
    );
    renderInto(
      host,
      html`
        <div class="matter-banner">
          <span class="matter-banner-text">${summary}</span>
          <div class="matter-banner-ops">
            <yukilog-button size="sm" tone="primary" data-act="review-matter">${c.applyMatter}</yukilog-button>
            <yukilog-button size="sm" tone="ghost" data-act="dismiss-matter">${c.matterDismiss}</yukilog-button>
          </div>
        </div>
      `,
    );
    host
      .querySelector('[data-act="review-matter"]')
      ?.addEventListener('click', () => this.#openMatterModal());
    host
      .querySelector('[data-act="dismiss-matter"]')
      ?.addEventListener('click', () => {
        this.#dismissedMatterKey = fp;
        this.#syncMatterBanner();
      });
  }

  #matterFieldLabel(key) {
    const c = ADMIN_COPY.articles;
    switch (key) {
      case 'title': return c.fieldTitle;
      case 'slug': return c.fieldSlug;
      case 'summary': return c.fieldSummary;
      case 'category': return c.fieldCategory;
      case 'series': return c.fieldSeries;
      case 'tags': return c.fieldTags;
      default: return key;
    }
  }

  #openMatterModal() {
    const fm = this.#detectedMatter || parseFrontMatter(this.#draft.body_markdown);
    if (!fm) return;
    const plan = computeFrontMatterPlan(fm, this.#draft, adminStore);
    if (!plan.hasAnything) {
      this.#matterPlan = plan;
      this.#syncMatterBanner();
      return;
    }
    this.#matterPlan = plan;
    this.#matterModalItems = plan.items.map((item) => ({ ...item }));
    this.#renderMatterModal();
    const modal = this.$('#matter-modal');
    if (modal) modal.open = true;
  }

  #renderMatterModal() {
    const body = this.$('#matter-modal-body');
    const foot = this.$('#matter-modal-foot');
    if (!body || !foot) return;
    const c = ADMIN_COPY.articles;
    const selectedCount = this.#matterModalItems.filter((it) => it.actionable && it.checked).length;
    const hasActionable = this.#matterModalItems.some((it) => it.actionable);

    renderInto(
      body,
      html`
        <p class="matter-modal-hint">${hasActionable ? c.matterModalHint : c.matterNoActionableHint}</p>
        <div class="matter-diff-list">
          ${this.#matterModalItems.map((item) => {
            const fieldLabel = this.#matterFieldLabel(item.key);
            if (!item.actionable) {
              const note =
                item.key === 'category'
                  ? c.matterUnmatchedCategory(item.unmatchedRaw)
                  : c.matterUnmatchedSeries(item.unmatchedRaw);
              return html`
                <div class="matter-diff-row is-unmatched">
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="warn">${c.matterStatusUnmatched}</yukilog-badge>
                    </div>
                    <p class="matter-unmatched-note">${note}</p>
                  </div>
                </div>
              `;
            }

            if (item.kind === 'tags') {
              return html`
                <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                  <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="${item.missingTagNames.length ? 'primary' : 'default'}">
                        ${item.missingTagNames.length
                          ? `${c.matterTagCreate} ${item.missingTagNames.length}`
                          : c.matterTagAttach}
                      </yukilog-badge>
                    </div>
                    <div class="matter-tag-groups">
                      ${item.matchedNewTags.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagAttach}：</span>
                              ${item.matchedNewTags.map(
                                (tag) => html`<yukilog-badge tone="default">#${tag.name}</yukilog-badge>`,
                              )}
                            </div>
                          `
                        : ''}
                      ${item.missingTagNames.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagCreate}：</span>
                              ${item.missingTagNames.map(
                                (name) => html`<yukilog-badge tone="primary">+ #${name}</yukilog-badge>`,
                              )}
                            </div>
                          `
                        : ''}
                    </div>
                  </div>
                </div>
              `;
            }

            return html`
              <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                <div class="matter-diff-main">
                  <div class="matter-diff-head">
                    <span class="matter-diff-field">${fieldLabel}</span>
                    <yukilog-badge tone="${item.isOverwrite ? 'secondary' : 'primary'}">
                      ${item.isOverwrite ? c.matterStatusUpdate : c.matterStatusFill}
                    </yukilog-badge>
                  </div>
                  <div class="matter-diff-values">
                    <span class="matter-val-old ${item.currentText ? '' : 'is-empty'}">
                      ${item.currentText || c.matterEmptyVal}
                    </span>
                    <span class="matter-val-arrow" aria-hidden="true">→</span>
                    <span class="matter-val-new">${item.nextText}</span>
                  </div>
                </div>
              </div>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      foot,
      html`
        <div class="matter-modal-foot">
          <yukilog-button size="sm" tone="ghost" data-act="cancel-matter">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button
            size="sm"
            tone="primary"
            data-act="confirm-matter"
            ${selectedCount === 0 || this.#applyingMatter ? 'disabled' : ''}
            ${this.#applyingMatter ? 'loading' : ''}
          >
            ${c.matterConfirmBtn(selectedCount)}
          </yukilog-button>
        </div>
      `,
    );

    for (const cb of body.querySelectorAll('yukilog-checkbox[data-matter-key]')) {
      cb.addEventListener('change', (e) => {
        const key = cb.dataset.matterKey;
        const target = this.#matterModalItems.find((it) => it.key === key);
        if (!target) return;
        target.checked = Boolean(e.detail?.checked);
        const row = body.querySelector(`[data-matter-row="${CSS.escape(key)}"]`);
        row?.classList.toggle('is-checked', target.checked);
        const nextCount = this.#matterModalItems.filter((it) => it.actionable && it.checked).length;
        const confirmBtn = foot.querySelector('[data-act="confirm-matter"]');
        if (confirmBtn) {
          confirmBtn.textContent = c.matterConfirmBtn(nextCount);
          confirmBtn.toggleAttribute('disabled', nextCount === 0 || this.#applyingMatter);
        }
      });
    }

    foot.querySelector('[data-act="cancel-matter"]')?.addEventListener('click', () => {
      const modal = this.$('#matter-modal');
      if (modal) modal.open = false;
    });
    foot
      .querySelector('[data-act="confirm-matter"]')
      ?.addEventListener('click', () => void this.#confirmApplyMatter());
  }

  async #confirmApplyMatter() {
    if (this.#applyingMatter) return;
    const selected = this.#matterModalItems.filter((it) => it.actionable && it.checked);
    if (!selected.length) return;

    this.#applyingMatter = true;
    this.#renderMatterModal();

    const c = ADMIN_COPY.articles;
    let appliedCount = 0;
    let createdTagCount = 0;

    try {
      for (const item of selected) {
        if (item.key === 'title') {
          this.#draft.title = item.value;
          appliedCount += 1;
        } else if (item.key === 'slug') {
          this.#draft.slug = item.value;
          appliedCount += 1;
        } else if (item.key === 'summary') {
          this.#draft.summary = item.value;
          appliedCount += 1;
        } else if (item.key === 'category') {
          this.#draft.category_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'series') {
          if (this.#draft.series_id !== item.value) {
            this.#draft.series_order = null;
            this.#draft.series_title = null;
          }
          this.#draft.series_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'tags') {
          const nextIds = new Set(this.#draft.tag_ids || []);
          for (const tag of item.matchedNewTags) {
            nextIds.add(tag.id);
          }
          for (const name of item.missingTagNames) {
            const existing = adminStore.tags.find(
              (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase(),
            );
            if (existing) {
              nextIds.add(existing.id);
              continue;
            }
            const baseSlug = slugify(name) || `tag-${Date.now()}-${createdTagCount}`;
            let slug = baseSlug;
            let suffix = 2;
            while (adminStore.tags.some((t) => t.slug === slug)) {
              slug = `${baseSlug}-${suffix}`;
              suffix += 1;
            }
            const created = await adminApi.createTag({ name, slug });
            adminStore.tags = [...adminStore.tags, created];
            nextIds.add(created.id);
            createdTagCount += 1;
          }
          this.#draft.tag_ids = [...nextIds];
          appliedCount += 1;
        }
      }

      const modal = this.$('#matter-modal');
      if (modal) modal.open = false;

      const fp = frontMatterFingerprint(this.#detectedMatter);
      this.#refreshMatterDetection(this.#detectedMatter);
      if (this.#matterPlan?.hasAnything && this.#matterPlan.actionableCount === 0) {
        this.#dismissedMatterKey = fp;
      }

      this.#syncAllFields();
      this.#notifyDirty();
      toast.success(c.matterSyncedDetail(appliedCount, createdTagCount));
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#applyingMatter = false;
      const modal = this.$('#matter-modal');
      if (modal?.open) this.#renderMatterModal();
    }
  }

  #syncCoverStrip() {
    const host = this.$('#cover-strip');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = cover ? (cover.card_url || cover.url || '') : '';
    const isPublished = this.#draft.status === 'published';

    renderInto(
      host,
      html`
        <button class="cover-thumb" type="button" data-act="pick-cover" aria-label="${cover ? c.changeCover : c.pickCover}">
          <yukilog-cover fill src="${coverUrl}" alt="${this.#draft.title || c.fieldCover}" seed="${this.#draft.slug || 'cover'}"></yukilog-cover>
          ${!coverUrl
            ? html`<span class="cover-thumb-empty">
                <yukilog-icon name="media" size="18"></yukilog-icon>
                <span>${c.pickCover}</span>
              </span>`
            : ''}
        </button>

        <div class="cover-meta">
          <div class="cover-status-row">
            <yukilog-badge tone="${isPublished ? 'success' : 'warn'}">
              ${COMMON_COPY.status[this.#draft.status] || this.#draft.status}
            </yukilog-badge>
            ${isPublished && this.#draft.slug
              ? html`<a
                  class="public-pill-link"
                  href="/articles/${this.#draft.slug}"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-tip="${c.viewPublic}"
                >
                  <span>${c.viewPublic}</span>
                  <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                </a>`
              : ''}
          </div>
          <div class="cover-time">
            ${this.#draft.updated_at ? c.timeAt(c.updatedLabel, formatDate(this.#draft.updated_at, { withTime: true })) : c.unsavedHint}
          </div>
          <div class="cover-ops">
            <yukilog-button size="sm" tone="secondary" data-act="pick-cover">${cover ? c.changeCover : c.pickCover}</yukilog-button>
            ${cover ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-cover">${c.clearCover}</yukilog-button>` : ''}
          </div>
        </div>
      `,
    );

    const picker = this.$('#cover-media-picker');
    for (const btn of host.querySelectorAll('[data-act="pick-cover"]')) {
      btn.addEventListener('click', () => {
        if (!picker) return;
        picker.media = classifyMediaList(adminStore.media, adminStore, this.#currentMediaContext());
        picker.setSelected(this.#draft.cover_media_id);
        picker.open = true;
      });
    }
    host.querySelector('[data-act="clear-cover"]')?.addEventListener('click', () => {
      this.#draft.cover_media_id = null;
      this.#syncCoverStrip();
      this.#syncPreviewMasthead();
      this.#notifyDirty();
    });
  }

  #syncOptionsFromStore() {
    const c = ADMIN_COPY.articles;

    const catSel = this.$('[data-field="category"]');
    if (catSel) {
      catSel.options = adminStore.categories.map((cat) => ({ value: cat.id, label: cat.name }));
      if (!this.#draft.category_id && adminStore.categories[0]?.id) {
        const wasDirty = this.hasUnsavedChanges();
        this.#draft.category_id = adminStore.categories[0].id;
        // 首次异步拉取分类自动补齐默认主分类时，不误标未保存
        if (!wasDirty && !this.#draft.id) {
          this.#captureSavedBaseline(this.#draft);
        }
      }
      catSel.value = this.#draft.category_id || '';
    }

    const seriesSel = this.$('[data-field="series"]');
    if (seriesSel) {
      seriesSel.options = [
        { value: '', label: c.fieldSeriesNone },
        ...adminStore.series.map((s) => ({ value: s.id, label: s.name })),
      ];
      seriesSel.value = this.#draft.series_id || '';
    }

    const tagInput = this.$('yukilog-tag-input');
    if (tagInput) {
      tagInput.tags = adminStore.tags;
      tagInput.value = this.#draft.tag_ids;
    }

    const classified = classifyMediaList(adminStore.media, adminStore, this.#currentMediaContext());
    const coverPicker = this.$('#cover-media-picker');
    if (coverPicker) coverPicker.media = classified;
    const inlinePicker = this.$('#inline-media-picker');
    if (inlinePicker) inlinePicker.media = classified;
  }

  #syncAllFields() {
    this.#syncModeView();
    this.#syncActionButtons();
    this.#syncLocalDraftBanner();
    this.#syncOptionsFromStore();
    this.#syncCoverStrip();
    this.#syncPublishedAtInput();
    this.#syncPreviewMasthead();
    this.#refreshMatterDetection();
    this.#syncWordCount();

    const editor = this.$('yukilog-editor');
    if (editor && editor.value !== this.#draft.body_markdown) {
      editor.value = this.#draft.body_markdown;
    }

    const prose = this.$('yukilog-prose');
    if (prose && this.#previewCachedSource === null) prose.contentHtml = this.#previewHtml;
    this.#schedulePreviewPreload(120);

    const titleInput = this.$('[data-field="title"]');
    if (titleInput) titleInput.value = this.#draft.title;

    const slugInput = this.$('[data-field="slug"]');
    if (slugInput) slugInput.value = this.#draft.slug;

    const summaryInput = this.$('[data-field="summary"]');
    if (summaryInput) summaryInput.value = this.#draft.summary;

    this.#syncFooterToggles();
  }

  #syncBusyButtons() {
    const saveBtn = this.$('#topbar-actions [data-act="save"]');
    const pubBtn = this.$('#topbar-actions [data-act="publish"]');
    const withdrawBtn = this.$('#topbar-actions [data-act="withdraw"]');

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
    const shareMenu = this.$('#art-share-menu');
    if (shareMenu) {
      shareMenu.toggleAttribute('disabled', this.#saving || this.#withdrawing);
    }
    const pushBtn = this.$('#art-push-btn');
    if (pushBtn) {
      pushBtn.toggleAttribute('disabled', this.#saving || this.#withdrawing);
    }
  }

  async #uploadFilesForPicker(files, onProgress) {
    const release = adminStore.holdLocalMutation('media');
    const uploaded = [];
    let done = 0;
    try {
      for (const file of files) {
        const res = await adminApi.uploadMedia(file);
        const media = stripUploadMeta(res);
        adminStore.addMedia(media, { skipOverview: true });
        uploaded.push(media);
        done += 1;
        onProgress?.(done, files.length);
      }
      if (uploaded.length) void adminStore.refreshOverviewQuiet();
      return uploaded;
    } finally {
      release();
    }
  }

  async #uploadInlineMediaFiles(files, { fromPaste = false } = {}) {
    const editor = this.$('yukilog-editor');
    if (!editor || !files.length) return;
    const c = ADMIN_COPY.articles;
    const epoch = this.#articleSessionEpoch;
    const pastePrefix = this.#draft.slug || this.#draft.title || 'article';

    const formatUploadingPlaceholder = (token, safeName, detail = '') =>
      detail ? `// uploading:${token}:${safeName} (${detail})\n` : `// uploading:${token}:${safeName}\n`;

    const jobs = files.map((rawFile, idx) => {
      const file = fromPaste ? normalizePastedMediaFile(rawFile, pastePrefix, idx) : rawFile;
      const token = `${++this.#uploadTokenSeq}-${Math.random().toString(36).slice(2, 6)}`;
      const safeName = sanitizePlaceholderName(file.name);
      const placeholder = formatUploadingPlaceholder(token, safeName, '0%');
      return { file, token, safeName, placeholder, lastPct: -1, lastStage: '', lastEmitAt: 0 };
    });

    editor.insertAtCursor(jobs.map((j) => j.placeholder).join(''));
    toast.info(
      c.uploadingInline(
        jobs.length > 1 ? `${jobs[0].file.name} (+${jobs.length - 1})` : jobs[0].file.name,
      ),
    );

    const release = adminStore.holdLocalMutation('media');
    let okCount = 0;
    try {
      for (const job of jobs) {
        try {
          const res = await adminApi.uploadMedia(job.file, {
            onProgress: ({ percent, phase }) => {
              if (!this.isConnected || epoch !== this.#articleSessionEpoch) return;
              const now = performance.now();
              const cleanPct = Math.max(0, Math.min(100, Math.round(percent || 0)));
              const isProc = phase === 'processing' || cleanPct >= 100;
              const nextStage = isProc ? 'processing' : 'uploading';
              const stageChanged = nextStage !== job.lastStage;
              if (!stageChanged && (cleanPct - job.lastPct < 4 || now - job.lastEmitAt < 120)) {
                return;
              }
              job.lastPct = cleanPct;
              job.lastStage = nextStage;
              job.lastEmitAt = now;
              const detail = isProc ? c.uploadingInlineStageProcessing : `${cleanPct}%`;
              const nextPlaceholder = formatUploadingPlaceholder(job.token, job.safeName, detail);
              if (nextPlaceholder !== job.placeholder && editor.replaceFirst(job.placeholder, nextPlaceholder)) {
                job.placeholder = nextPlaceholder;
              }
            },
          });
          const media = stripUploadMeta(res);
          adminStore.addMedia(media, { skipOverview: true });
          const snippet = formatMediaLy(media);
          if (this.isConnected && epoch === this.#articleSessionEpoch) {
            editor.replaceFirst(job.placeholder, snippet ? `${snippet}\n` : '');
          }
          okCount += 1;
        } catch {
          if (this.isConnected && epoch === this.#articleSessionEpoch) {
            editor.replaceFirst(job.placeholder, '');
          }
          toast.error(c.uploadInlineFailed);
        }
      }
      if (okCount > 0) {
        void adminStore.refreshOverviewQuiet();
        toast.success(c.uploadedInlineToast(okCount));
      }
    } finally {
      release();
    }
  }

  #applyCommittedPreview(source, res) {
    this.#cancelPreviewIdleMount();
    this.#previewPendingData = null;
    if (!this.isConnected || source !== this.#draft.body_markdown) return;

    const prose = this.$('yukilog-prose');
    const nextHtml = String(res?.html || '');
    const unchanged = this.#previewCachedSource === source && this.#previewHtml === nextHtml;
    this.#previewCachedSource = source;
    this.#syncPreviewMasthead();

    if (!source.trim() || !nextHtml) {
      this.#previewHtml = '';
      this.#previewProseReady = true;
      this.#previewStage.reset();
      if (prose) prose.contentHtml = '';
      this.#refreshMatterDetection(res?.frontMatter ?? null);
      this.$('#preview-pane')?.classList.remove('is-syncing');
      if (this.#mode === 'preview' && this.#pendingPreviewAnchor && !this.#previewUserScrolled) {
        const anchor = this.#pendingPreviewAnchor;
        this.#pendingPreviewAnchor = null;
        this.#applyPreviewAnchor(anchor);
        this.#previewStage.updateScrollStateNow();
      }
      return;
    }

    if (unchanged && this.#previewProseReady) {
      this.$('#preview-pane')?.classList.remove('is-syncing');
      if (this.#mode === 'preview') {
        this.#previewStage.syncLayoutNow();
        if (this.#pendingPreviewAnchor && !this.#previewUserScrolled) {
          const anchor = this.#pendingPreviewAnchor;
          this.#pendingPreviewAnchor = null;
          this.#applyPreviewAnchor(anchor);
        }
        this.#previewStage.updateScrollStateNow();
      }
      return;
    }

    const htmlChanged = nextHtml !== this.#previewHtml || !this.#previewProseReady;
    this.#previewHtml = nextHtml;
    this.#previewStage.setData({
      headings: res.headings || [],
      notes: res.notes || [],
    });
    if (htmlChanged) {
      this.#previewProseReady = false;
      if (prose) prose.contentHtml = nextHtml;
    }
    this.#refreshMatterDetection(res.frontMatter || parseFrontMatter(source));

    if (this.#mode === 'preview' && !htmlChanged) {
      this.#previewStage.syncLayoutNow();
      if (this.#pendingPreviewAnchor && !this.#previewUserScrolled) {
        const anchor = this.#pendingPreviewAnchor;
        this.#pendingPreviewAnchor = null;
        this.#applyPreviewAnchor(anchor);
      }
      this.#previewStage.updateScrollStateNow();
      this.$('#preview-pane')?.classList.remove('is-syncing');
    }
  }

  #commitPreviewResult(source, res, { immediate = false } = {}) {
    if (!this.isConnected || source !== this.#draft.body_markdown) return;
    if (immediate || this.#mode === 'preview') {
      this.#applyCommittedPreview(source, res);
      return;
    }
    this.#cancelPreviewIdleMount();
    this.#previewPendingData = { source, res };
    const flush = () => {
      this.#previewIdleHandle = 0;
      this.#previewIdleUsesRic = false;
      if (this.#previewPendingData?.source === source) {
        this.#applyCommittedPreview(source, this.#previewPendingData.res);
      }
    };
    if (typeof requestIdleCallback === 'function') {
      this.#previewIdleUsesRic = true;
      this.#previewIdleHandle = requestIdleCallback(flush, { timeout: 400 });
    } else {
      this.#previewIdleUsesRic = false;
      this.#previewIdleHandle = setTimeout(flush, 32);
    }
  }

  #schedulePreviewPreload(delayMs = 750) {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    if (!this.#mounted || !this.isConnected) return;

    const source = this.#draft.body_markdown;
    if (this.#previewPendingData && this.#previewPendingData.source !== source) {
      this.#cancelPreviewIdleMount();
      this.#previewPendingData = null;
    }
    if (this.#previewInflight && this.#previewInflight.source !== source) {
      this.#previewAbort?.abort();
      this.#previewAbort = null;
      this.#previewInflight = null;
    }

    if (source === this.#previewCachedSource || this.#previewPendingData?.source === source) return;
    if (this.#previewInflight?.source === source) return;

    if (!source.trim()) {
      this.#applyCommittedPreview(source, { html: '', headings: [], notes: [], frontMatter: null });
      return;
    }

    const epoch = this.#articleSessionEpoch;
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      if (!this.isConnected || epoch !== this.#articleSessionEpoch) return;
      void this.#fetchPreviewForSource(this.#draft.body_markdown, { background: true });
    }, delayMs);
  }

  async #fetchPreviewForSource(source, { background = false } = {}) {
    const epoch = this.#articleSessionEpoch;
    if (!source.trim()) {
      this.#applyCommittedPreview(source, { html: '', headings: [], notes: [], frontMatter: null });
      return;
    }
    if (this.#previewPendingData?.source === source) {
      if (!background) this.#applyCommittedPreview(source, this.#previewPendingData.res);
      return;
    }
    if (this.#previewCachedSource === source) return;

    if (this.#previewInflight?.source === source) {
      try {
        const res = await this.#previewInflight.promise;
        if (epoch !== this.#articleSessionEpoch || !this.isConnected || this.#draft.body_markdown !== source) return;
        if (!background && res) this.#applyCommittedPreview(source, res);
      } catch (error) {
        if (error?.name === 'AbortError' || epoch !== this.#articleSessionEpoch || !this.isConnected) return;
        if (!background) {
          this.$('#preview-pane')?.classList.remove('is-syncing');
          toast.error(error?.message || ADMIN_COPY.articles.previewFailed);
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
      if (controller.signal.aborted || epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      if (this.#draft.body_markdown !== source) return;
      this.#commitPreviewResult(source, res, { immediate: !background || this.#mode === 'preview' });
    } catch (error) {
      if (this.#previewInflight === entry) this.#previewInflight = null;
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      if (epoch !== this.#articleSessionEpoch || !this.isConnected) return;
      if (!background) {
        this.$('#preview-pane')?.classList.remove('is-syncing');
        toast.error(error?.message || ADMIN_COPY.articles.previewFailed);
      }
    }
  }

  async #loadPreview(targetAnchor = null) {
    const source = this.#draft.body_markdown;
    if (targetAnchor) {
      this.#pendingPreviewAnchor = targetAnchor;
    }
    await this.#fetchPreviewForSource(source, { background: false });
  }

  async #withdraw() {
    if (this.#saving || this.#withdrawing || !this.#draft.id) return;
    const c = ADMIN_COPY.articles;
    const confirmed = await confirmModal({
      title: c.withdrawConfirmTitle,
      message: c.withdrawConfirmMsg,
      confirmText: c.withdrawDraft,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!confirmed) return;

    this.#withdrawing = true;
    this.#syncBusyButtons();
    try {
      await adminStore.runQuiet(async () => {
        const withdrawn = await adminApi.withdrawArticle(this.#draft.id);
        this.#draft.status = withdrawn.status;
        this.#draft.published_at = withdrawn.published_at || '';
        this.#draft.updated_at = withdrawn.updated_at;
        this.#draft.featured = Boolean(withdrawn.featured_at);
        if (this.#savedBaseline) {
          this.#savedBaseline = {
            ...this.#savedBaseline,
            published_at: this.#draft.published_at,
            featured: this.#draft.featured,
          };
          this.#savedSnapshot = this.#serializeDraft(this.#savedBaseline);
        }
        adminStore.patchArticle(withdrawn);
        this.#syncPublishedAtInput();
        this.#syncFooterToggles();
        this.#syncCoverStrip();
        this.#syncActionButtons();
        this.#notifyDirty({ scheduleBackup: false });
      }, c.withdrawnToast);
    } finally {
      this.#withdrawing = false;
      this.#syncBusyButtons();
    }
  }

  async #save(publishAfter = false) {
    if (this.#saving || this.#withdrawing) return;
    const c = ADMIN_COPY.articles;
    if (!this.#draft.title.trim()) return toast.error(c.titleRequired);
    if (!this.#draft.slug.trim()) {
      this.#draft.slug = slugify(this.#draft.title);
      const slugInput = this.$('[data-field="slug"]');
      if (slugInput) slugInput.value = this.#draft.slug;
    }
    if (!this.#draft.category_id) return toast.error(c.categoryRequired);
    if (!this.#draft.body_markdown.trim()) return toast.error(c.bodyRequired);

    if (publishAfter) {
      const errCount = this.#checkIssues.filter((issue) => issue.severity === 'error').length;
      if (errCount > 0) {
        const confirmed = await confirmModal({
          title: c.publishWithErrorsTitle,
          message: c.publishWithErrorsConfirm(errCount),
          confirmText: c.publishAnyway,
          cancelText: COMMON_COPY.actions.cancel,
          tone: 'danger',
        });
        if (!confirmed) return;
      }
    }

    const isCreate = !this.#draft.id;
    const payload = {
      category_id: this.#draft.category_id,
      cover_media_id: this.#draft.cover_media_id || null,
      series_id: this.#draft.series_id || null,
      series_order: this.#draft.series_id ? (this.#draft.series_order ?? null) : null,
      series_title: this.#draft.series_id ? (this.#draft.series_title ?? null) : null,
      title: this.#draft.title.trim(),
      slug: this.#draft.slug.trim(),
      summary: this.#draft.summary.trim() || null,
      body_markdown: this.#draft.body_markdown,
      allow_comments: this.#draft.allow_comments,
      tag_ids: this.#draft.tag_ids,
      published_at: this.#draft.published_at || null,
    };

    this.#saving = true;
    this.#syncBusyButtons();
    try {
      await adminStore.runQuiet(async () => {
        let saved;
        if (this.#draft.id) {
          saved = await adminApi.updateArticle(this.#draft.id, payload);
        } else {
          saved = await adminApi.createArticle(payload);
          this.#draft.id = saved.id;
          this.#loadedId = saved.id;
        }

        const solidifyCreated = (created) => {
          this.#draft.status = created.status;
          this.#draft.updated_at = created.updated_at;
          this.#draft.featured = Boolean(created.featured_at);
          clearTimeout(this.#localDraftTimer);
          this.#localDraftTimer = 0;
          removeLocalDraft(localDraftStorageKey(''));
          this.#pendingLocalDraft = null;
          this.#captureSavedBaseline(this.#draft);
          adminStore.patchArticle(created);
          this.#syncLocalDraftBanner();
          this.#syncFooterToggles();
          this.#syncCoverStrip();
          this.#syncActionButtons();
          navigateHash(`#/articles/${created.id}`, { replace: true });
        };

        if (publishAfter) {
          try {
            saved = await adminApi.publishArticle(saved.id, this.#draft.published_at || null);
          } catch (publishErr) {
            // 若新建草稿已成功而发布接口失败，先固化草稿 ID 与 URL，避免重试创建重复文章
            if (isCreate) solidifyCreated(saved);
            throw publishErr;
          }
        }

        if (Boolean(saved.featured_at) !== Boolean(this.#draft.featured)) {
          try {
            saved = await adminApi.setArticleFeatured(saved.id, Boolean(this.#draft.featured));
          } catch (featErr) {
            if (isCreate) solidifyCreated(saved);
            throw featErr;
          }
        }

        this.#draft.title = saved.title;
        this.#draft.slug = saved.slug;
        this.#draft.summary = saved.summary || '';
        this.#draft.status = saved.status;
        this.#draft.featured = Boolean(saved.featured_at);
        this.#draft.updated_at = saved.updated_at;
        this.#draft.view_count = saved.view_count ?? this.#draft.view_count ?? 0;
        this.#draft.series_order = saved.series_order ?? null;
        this.#draft.series_title = saved.series_title ?? null;
        if (saved.status === 'published') {
          this.#draft.published_at = saved.published_at || '';
        }

        clearTimeout(this.#localDraftTimer);
        this.#localDraftTimer = 0;
        removeLocalDraft(localDraftStorageKey(''));
        removeLocalDraft(localDraftStorageKey(saved.id));
        this.#pendingLocalDraft = null;

        // 必须在 navigateHash 之前刷新已保存基线，避免全局未保存路由守卫拦截
        this.#captureSavedBaseline(this.#draft);
        adminStore.patchArticle(saved);

        const titleInput = this.$('[data-field="title"]');
        if (titleInput && titleInput.value !== this.#draft.title) titleInput.value = this.#draft.title;
        const slugInput = this.$('[data-field="slug"]');
        if (slugInput && slugInput.value !== this.#draft.slug) slugInput.value = this.#draft.slug;
        const summaryInput = this.$('[data-field="summary"]');
        if (summaryInput && summaryInput.value !== this.#draft.summary) {
          summaryInput.value = this.#draft.summary;
        }

        this.#syncLocalDraftBanner();
        this.#syncPublishedAtInput();
        this.#syncFooterToggles();
        this.#syncCoverStrip();
        this.#syncActionButtons();
        this.#syncPreviewMasthead();

        if (isCreate) {
          navigateHash(`#/articles/${saved.id}`, { replace: true });
        }
      }, publishAfter ? c.savedAndPublishedToast : COMMON_COPY.status.saved);
    } finally {
      this.#saving = false;
      this.#syncBusyButtons();
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      <div class="topbar">
        <div class="topbar-left">
          <yukilog-back-pill id="edit-back-pill" fallback="#/articles" fallback-label="${ADMIN_COPY.navOrigins.articles}"></yukilog-back-pill>
          <span class="word-count" id="word-count"></span>
        </div>

        <div class="topbar-right">
          <yukilog-button
            id="insert-media-btn"
            tone="secondary"
            size="sm"
            pill
            data-tip="${c.insertMediaTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="media" size="13"></yukilog-icon>
            <span>${c.insertMedia}</span>
          </yukilog-button>
          <yukilog-button
            id="art-punct-btn"
            tone="secondary"
            size="sm"
            pill
            data-tip="${c.punctuationTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="sliders" size="13"></yukilog-icon>
            <span>${c.punctuationBtn}</span>
          </yukilog-button>
          <yukilog-button
            id="preview-wide-btn"
            class="is-hidden"
            tone="secondary"
            size="sm"
            pill
            data-tip="${c.previewWideExpandTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="sidebar" size="13"></yukilog-icon>
            <span id="preview-wide-label">${c.previewWideExpand}</span>
          </yukilog-button>
          <yukilog-segmented
            value="${this.#mode}"
            data-role="mode"
            memory-key="admin:editor-mode"
            data-tip="${c.editorModeToggleTip(MODE_TOGGLE_SHORTCUT)}"
            data-tip-pos="bottom"
          ></yukilog-segmented>
          <a
            class="topbar-public-link is-hidden"
            id="art-public-link"
            href="/articles"
            target="_blank"
            rel="noopener noreferrer"
            data-tip="${c.viewPublic}"
            data-tip-pos="bottom"
          >
            <span>${c.viewPublic}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          <yukilog-action-menu
            class="is-hidden"
            id="art-share-menu"
            variant="pill"
            align="right"
            icon="share"
            label="${COMMON_COPY.share.button}"
            aria-label="${COMMON_COPY.share.articleAriaLabel}"
          ></yukilog-action-menu>
          <yukilog-button
            class="is-hidden"
            id="art-push-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${ADMIN_COPY.dispatch.triggerTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${ADMIN_COPY.dispatch.triggerBtn}</span>
          </yukilog-button>
          <div class="topbar-actions" id="topbar-actions"></div>
        </div>
      </div>

      <div id="local-draft-host"></div>

      <div class="workspace">
        <div class="editor-col">
          <div class="editor-pane" id="editor-pane">
            <yukilog-editor placeholder="${c.sourcePlaceholder}"></yukilog-editor>
          </div>
          <div class="preview-box pane-inactive" id="preview-pane" inert>
            <div class="preview-stage" id="preview-stage">
              <aside class="preview-toc-rail" id="preview-toc-rail" aria-label="${c.previewTocTitle}"></aside>
              <div class="preview-head-slot">
                <header class="preview-masthead" id="preview-masthead"></header>
                <div class="preview-toc-inline-host" id="preview-toc-inline"></div>
              </div>
              <div class="preview-prose-slot">
                <yukilog-prose></yukilog-prose>
              </div>
              <aside class="preview-notes" id="preview-notes" aria-label="${c.previewNotesTitle}"></aside>
            </div>
            <div class="note-pop-stack" id="preview-note-pop-stack" popover="manual" aria-label="${c.previewNotesTitle}"></div>
          </div>
        </div>

        <aside class="meta-col">
          <section class="cover-strip" id="cover-strip"></section>
          <div id="matter-host"></div>

          <section class="meta-panel">
            <div class="meta-grid">
              <yukilog-input label="${c.fieldTitle}" data-field="title"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-field="slug"></yukilog-input>

              <div class="meta-pair">
                <yukilog-select label="${c.fieldCategory}" data-field="category"></yukilog-select>
                <yukilog-select label="${c.fieldSeries}" data-field="series"></yukilog-select>
              </div>

              <yukilog-tag-input label="${c.fieldTags}"></yukilog-tag-input>

              <div class="summary-wrap">
                <yukilog-textarea label="${c.fieldSummary}" rows="3" maxlength="500" data-field="summary"></yukilog-textarea>
              </div>

              <div class="datetime-field">
                <div class="datetime-head">
                  <label class="datetime-label" for="published-at-input">${c.fieldPublishedAt}</label>
                  <yukilog-button
                    id="clear-published-at-btn"
                    class="is-hidden"
                    size="xs"
                    tone="ghost"
                    data-act="clear-published-at"
                  >${c.clearPublishedAt}</yukilog-button>
                </div>
                <input id="published-at-input" class="datetime-control" type="datetime-local">
                <span class="datetime-hint">${c.fieldPublishedAtHint}</span>
              </div>
            </div>

            <section id="article-checks" class="article-checks"></section>

            <footer class="meta-foot">
              <yukilog-toggle data-field="featured" label="${c.fieldFeatured}"></yukilog-toggle>
              <yukilog-toggle data-field="allow_comments" label="${c.fieldAllowComments}"></yukilog-toggle>
            </footer>
          </section>
        </aside>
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
      <yukilog-punctuation-modal id="art-punct-modal"></yukilog-punctuation-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.articles;

    this.$('#article-checks')?.addEventListener(
      'click',
      (event) => {
        const target = event.target.closest('[data-check-line], [data-check-retry]');
        if (!target) return;
        if (target.hasAttribute('data-check-retry')) {
          this.#scheduleChecks(true);
          return;
        }
        const line = Number(target.dataset.checkLine);
        this.#pendingPreviewAnchor = null;
        this.#savedEditorScrollTop = null;
        this.#mode = 'write';
        this.#syncModeView();
        requestAnimationFrame(() => this.$('yukilog-editor')?.revealLine(line));
      },
      { signal: this.signal },
    );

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

    const previewPane = this.$('#preview-pane');
    const markUserScrolled = () => {
      this.#previewUserScrolled = true;
      this.#pendingPreviewAnchor = null;
    };
    previewPane?.addEventListener('wheel', markUserScrolled, { passive: true, signal: this.signal });
    previewPane?.addEventListener('touchstart', markUserScrolled, {
      passive: true,
      signal: this.signal,
    });
    previewPane?.addEventListener('pointerdown', markUserScrolled, {
      passive: true,
      signal: this.signal,
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (this.#mode !== 'preview') return;
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
          markUserScrolled();
        }
      },
      { passive: true, signal: this.signal },
    );

    this.#previewStage.connect(this.signal);

    this.$('yukilog-prose')?.addEventListener(
      'prose-ready',
      () => {
        this.#previewProseReady = true;
        const prose = this.$('yukilog-prose');
        if (prose?.root) {
          for (const img of prose.root.querySelectorAll('img')) {
            if (img.loading === 'lazy') img.loading = 'eager';
          }
        }
        this.#previewStage.onProseReady();
        if (this.#mode === 'preview') {
          this.#previewStage.syncLayoutNow();
          if (this.#pendingPreviewAnchor && !this.#previewUserScrolled) {
            const anchor = this.#pendingPreviewAnchor;
            this.#pendingPreviewAnchor = null;
            this.#applyPreviewAnchor(anchor);
          }
          this.#previewStage.updateScrollStateNow();
          this.$('#preview-pane')?.classList.remove('is-syncing');
        }
      },
      { signal: this.signal },
    );

    this.$('#preview-wide-btn')?.addEventListener(
      'click',
      () => {
        const anchor = this.#getPreviewViewportAnchor();
        this.#previewWide = !this.#previewWide;
        this.#syncModeView();
        this.#previewStage.syncLayoutNow();
        if (anchor) this.#applyPreviewAnchor(anchor);
        this.#previewStage.updateScrollStateNow();
      },
      { signal: this.signal },
    );

    const editor = this.$('yukilog-editor');
    editor?.addEventListener(
      'input',
      (e) => {
        this.#draft.body_markdown = e.detail?.value ?? '';
        this.#syncWordCount();
        this.#scheduleMatterDetection();
        this.#schedulePreviewPreload(750);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const editorPane = this.$('#editor-pane');
    if (editorPane) {
      editorPane.addEventListener(
        'paste',
        (e) => {
          const files = extractClipboardMediaFiles(e.clipboardData);
          if (!files.length) return;
          e.preventDefault();
          e.stopPropagation();
          void this.#uploadInlineMediaFiles(files, { fromPaste: true });
        },
        { capture: true, signal: this.signal },
      );

      const onDragOver = (e) => {
        if (!dataTransferHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        editorPane.classList.add('is-dragover');
      };
      editorPane.addEventListener('dragenter', onDragOver, { capture: true, signal: this.signal });
      editorPane.addEventListener('dragover', onDragOver, { capture: true, signal: this.signal });
      editorPane.addEventListener(
        'dragleave',
        (e) => {
          const rect = editorPane.getBoundingClientRect();
          if (
            e.clientX <= rect.left ||
            e.clientX >= rect.right ||
            e.clientY <= rect.top ||
            e.clientY >= rect.bottom
          ) {
            editorPane.classList.remove('is-dragover');
          }
        },
        { capture: true, signal: this.signal },
      );
      editorPane.addEventListener(
        'drop',
        (e) => {
          editorPane.classList.remove('is-dragover');
          if (!dataTransferHasFiles(e.dataTransfer)) return;
          e.preventDefault();
          e.stopPropagation();
          const files = extractDropMediaFiles(e.dataTransfer);
          if (files.length) void this.#uploadInlineMediaFiles(files);
        },
        { capture: true, signal: this.signal },
      );
    }

    this.$('[data-field="title"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.title = e.detail?.value ?? '';
        if (!this.#draft.id && !this.#draft.slug) {
          this.#draft.slug = slugify(this.#draft.title);
          const slugEl = this.$('[data-field="slug"]');
          if (slugEl) slugEl.value = this.#draft.slug;
        }
        this.#syncPreviewMasthead();
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail?.value ?? '';
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.summary = e.detail?.value ?? '';
        this.#syncPreviewMasthead();
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-field="category"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.category_id = e.detail?.value || '';
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-field="series"]')?.addEventListener(
      'change',
      (e) => {
        const nextSeries = e.detail?.value || null;
        if (nextSeries !== this.#draft.series_id) {
          this.#draft.series_order = null;
          this.#draft.series_title = null;
        }
        this.#draft.series_id = nextSeries;
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const tagInput = this.$('yukilog-tag-input');
    tagInput?.addEventListener(
      'change',
      (e) => {
        this.#draft.tag_ids = e.detail?.value || [];
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );
    tagInput?.addEventListener(
      'create-tag',
      (e) => {
        const name = e.detail?.name;
        if (!name) return;
        const slug = slugify(name) || `tag-${Date.now()}`;
        void adminStore.runQuiet(async () => {
          const created = await adminApi.createTag({ name, slug });
          adminStore.tags = [...adminStore.tags, created];
          this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, created.id])];
          this.#syncOptionsFromStore();
          this.#refreshMatterDetection();
          this.#notifyDirty();
        }, ADMIN_COPY.articles.tagCreatedToast(name));
      },
      { signal: this.signal },
    );

    const publishedInput = this.$('#published-at-input');
    const onPublishedInput = (e) => {
      e.stopPropagation();
      this.#draft.published_at = localInputToIso(publishedInput?.value || '');
      this.#syncPublishedAtInput();
      this.#notifyDirty();
    };
    publishedInput?.addEventListener('input', onPublishedInput, { signal: this.signal });
    publishedInput?.addEventListener('change', onPublishedInput, { signal: this.signal });

    this.$('#clear-published-at-btn')?.addEventListener(
      'click',
      () => {
        this.#draft.published_at = '';
        if (publishedInput) publishedInput.value = '';
        this.#syncPublishedAtInput();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('yukilog-toggle[data-field="featured"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.featured = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('yukilog-toggle[data-field="allow_comments"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.allow_comments = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const coverPicker = this.$('#cover-media-picker');
    coverPicker?.addEventListener(
      'pick',
      (e) => {
        this.#draft.cover_media_id = e.detail?.media?.id || null;
        this.#syncCoverStrip();
        this.#syncPreviewMasthead();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const inlinePicker = this.$('#inline-media-picker');
    if (inlinePicker) {
      inlinePicker.uploadHandler = (files, onProgress) =>
        this.#uploadFilesForPicker(files, onProgress);
      inlinePicker.addEventListener(
        'pick',
        (e) => {
          const list = Array.isArray(e.detail?.mediaList) && e.detail.mediaList.length
            ? e.detail.mediaList
            : e.detail?.media
              ? [e.detail.media]
              : [];
          const snippet = list.map(formatMediaLy).filter(Boolean).join('\n\n');
          if (!snippet) return;
          const ed = this.$('yukilog-editor');
          ed?.insertAtCursor(snippet);
          ed?.focus();
        },
        { signal: this.signal },
      );
    }

    this.$('#insert-media-btn')?.addEventListener(
      'click',
      () => {
        if (!inlinePicker) return;
        inlinePicker.media = classifyMediaList(adminStore.media, adminStore, this.#currentMediaContext());
        inlinePicker.setSelected([]);
        inlinePicker.open = true;
      },
      { signal: this.signal },
    );

    this.$('#art-punct-btn')?.addEventListener(
      'click',
      () => {
        if (this.#mode !== 'write') {
          this.#mode = 'write';
          const seg = this.$('[data-role="mode"]');
          if (seg) seg.value = 'write';
          this.#syncModeView();
        }
        const ed = this.$('yukilog-editor');
        this.$('#art-punct-modal')?.openForEditor?.(ed);
      },
      { signal: this.signal },
    );

    const shareMenu = this.$('#art-share-menu');
    if (shareMenu) {
      shareMenu.items = ARTICLE_SHARE_ITEMS;
      shareMenu.addEventListener(
        'select',
        async (e) => {
          if (!this.#draft?.id || this.#draft.status !== 'published' || !this.#draft.slug?.trim()) {
            return;
          }
          const media = this.#draft.cover_media_id
            ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
            : null;
          const coverUrl = media ? (media.card_url || media.url || '') : '';
          const categoryName = this.#draft.category_id
            ? adminStore.categories.find((cat) => cat.id === this.#draft.category_id)?.name || ''
            : '';
          const seriesName = this.#draft.series_id
            ? adminStore.series.find((s) => s.id === this.#draft.series_id)?.name || ''
            : '';
          const tagMap = new Map(adminStore.tags.map((t) => [t.id, t.name]));
          const tagNames = (this.#draft.tag_ids || []).map((id) => tagMap.get(id)).filter(Boolean);
          const storedArt = adminStore.articles.find((a) => a.id === this.#draft.id);
          const articleForShare = {
            ...this.#draft,
            slug: this.#draft.slug.trim(),
            coverUrl,
            categoryName,
            seriesName,
            tagNames,
            publishedAt: this.#draft.published_at || this.#draft.updated_at,
            view_count: this.#draft.view_count ?? storedArt?.view_count ?? 0,
          };
          shareMenu.toggleAttribute('busy', true);
          try {
            await handleArticleShareAction(e.detail?.id, {
              article: articleForShare,
              site: adminStore.publicSite || adminStore.settings || {},
              onToast: showShareToast,
            });
          } finally {
            shareMenu.removeAttribute('busy');
          }
        },
        { signal: this.signal },
      );
    }

    this.$('#art-push-btn')?.addEventListener(
      'click',
      () => {
        if (!this.#draft?.id || this.#draft.status !== 'published') return;
        openDispatchModal({ targetType: 'article', targetId: this.#draft.id });
      },
      { signal: this.signal },
    );

    this.$('#topbar-actions')?.addEventListener(
      'click',
      (e) => {
        const actEl = e.target.closest('[data-act]');
        if (!actEl) return;
        const act = actEl.dataset.act;
        if (act === 'save') void this.#save(false);
        else if (act === 'publish') void this.#save(true);
        else if (act === 'withdraw') void this.#withdraw();
      },
      { signal: this.signal },
    );

    this.#syncAllFields();
  }
}

defineElement('yukilog-admin-article-edit', YukilogAdminArticleEdit);
