/**
 * 管理端文章写作工作台：<yukilog-admin-article-edit>
 * - 双形态零重建切换（共享同一颗 `<yuki-editor>` 与同一棵 `.meta-col` DOM，切换 0ms 且永不丢失光标与 Undo 历史）：
 *   1) **沉浸模式（默认，`immersive = true`）**：收起管理台顶栏，`<yuki-editor>` 独占 `100vw × 100dvh`，支持 `写作 / 分栏（4:6） / 预览`，元信息栏收为右侧滑出抽屉（`Ctrl/⌘+,`），26px 底部状态栏常亮翡翠绿检查摘要与 Front Matter 同步胶囊；
 *   2) **普通模式（`immersive = false`）**：100% 保持原版 7:3 经典双栏样式（顶部透明操作栏 + 左 70% 单栏圆角卡片仅含 `写作 / 预览` 无分栏 + 右 30% 常驻 `.meta-col` 元信息与检查面板，支持预览态「宽屏预览」）；
 * - Front Matter 双向标签同步与孤立标签自动清理：不仅识别新增/自动新建标签，当从 Front Matter 中删除标签（或清空 `tags: []`）时即时提醒移除关联，并自动删除无其他文章引用的孤立标签。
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
import '../../yuki-editor/index.js';
import { checkFrontMatter, checkRenderedArticle } from '../state/article-checks.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';
import { normalizePastedMediaFile } from '../state/upload-batch.js';
import {
  computeFrontMatterPlan,
  frontMatterFingerprint,
  parseFrontMatter,
} from '../state/front-matter.js';

const LOCAL_DRAFT_DEBOUNCE_MS = 1200;

const IS_APPLE_PLATFORM =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const META_DRAWER_SHORTCUT = IS_APPLE_PLATFORM ? '⌘,' : 'Ctrl+,';
const MODE_TOGGLE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘E' : 'Ctrl+E';
const IMMERSIVE_SHORTCUT = IS_APPLE_PLATFORM ? '⌘⇧F' : 'Ctrl+Shift+F';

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

function sanitizePlaceholderName(name) {
  return (
    String(name || 'media')
      .replace(/[\r\n]+/g, ' ')
      .replace(/--+/g, '_')
      .trim() || 'media'
  );
}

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
  static styles = [sheet];
  static observedAttributes = ['article-id'];

  #mounted = false;
  #immersive = true; // 默认沉浸模式，切换普通模式时还原原版 7:3 经典双栏（无分栏）
  #savedImmersiveMode = 'split';
  #previewWide = false;
  #drawerOpen = false;

  #detectedMatter = null;
  #matterPlan = null;
  #dismissedMatterKey = '';
  #sessionHadMatterTags = false;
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

  get #yukiEditor() {
    return this.$('#yuki-editor');
  }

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
    this.$('#art-dirty-badge')?.classList.toggle('is-hidden', !dirty);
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

  #setImmersive(nextActive) {
    const active = Boolean(nextActive);
    if (active === this.#immersive && this.hasAttribute('immersive') === active) {
      this.#syncImmersiveLayout();
      return;
    }
    const ye = this.#yukiEditor;
    if (!active) {
      // 切回普通模式：记忆沉浸态视图，收起抽屉，并将编辑器切为单栏 chromeless（无分栏）
      if (ye) this.#savedImmersiveMode = ye.mode || 'split';
      this.#drawerOpen = false;
      this.#immersive = false;
      if (ye) {
        ye.immersive = false;
        ye.chromeless = true;
        if (ye.mode === 'split') {
          ye.setMode('write', { focusEditor: true });
        }
      }
    } else {
      // 进入沉浸模式：关闭普通态宽屏预览，恢复 YukiEditor 完整顶栏/状态栏与 4:6 分栏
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
    if (!this.#immersive) {
      this.#drawerOpen = false;
      this.#syncDrawerUI();
      return;
    }
    this.#drawerOpen = Boolean(next);
    this.#syncDrawerUI();
  }

  #syncDrawerUI() {
    const open = this.#immersive && this.#drawerOpen;
    this.$('#meta-backdrop')?.classList.toggle('is-open', open);
    const col = this.$('#meta-col');
    if (col) {
      col.classList.toggle('is-drawer-open', open);
      if (this.#immersive) {
        col.setAttribute('aria-hidden', open ? 'false' : 'true');
      } else {
        col.removeAttribute('aria-hidden');
      }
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

  /**
   * 检查给定的候选标签 ID 是否已彻底沦为孤立标签（既不在当前草稿中，也未被数据库中任何文章持有），若是则立即从后端删除。
   */
  async #cleanupUnreferencedTagIds(candidateIds) {
    const ids = [...new Set((candidateIds || []).filter(Boolean))];
    if (!ids.length) return 0;

    const activeDraftIds = new Set((this.#draft.tag_ids || []).filter(Boolean));
    const persistedSelfIds = new Set(
      this.#draft.id ? (this.#savedBaseline?.tag_ids || []).filter(Boolean) : [],
    );
    const usedByOtherArticles = new Set();
    for (const art of adminStore.articles || []) {
      if (this.#draft.id && art.id === this.#draft.id) continue;
      for (const tid of art.tag_ids || []) {
        if (tid) usedByOtherArticles.add(tid);
      }
    }

    let deleted = 0;
    const deletedSet = new Set();
    for (const id of ids) {
      if (activeDraftIds.has(id)) continue;
      if (persistedSelfIds.has(id)) continue;
      if (usedByOtherArticles.has(id)) continue;
      if (!adminStore.tags.some((t) => t.id === id)) continue;
      try {
        await adminApi.deleteTag(id);
        deletedSet.add(id);
        deleted += 1;
      } catch {
        // 若并发被其他文章引用触发 RESTRICT 则安全跳过
      }
    }

    if (deletedSet.size > 0) {
      adminStore.markLocal('tags');
      adminStore.tags = adminStore.tags.filter((t) => !deletedSet.has(t.id));
      this.#syncOptionsFromStore();
    }
    return deleted;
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

    void this.#syncArticle();
  }

  onDisconnect() {
    window.dispatchEvent(
      new CustomEvent('yukilog:admin-immersive', { detail: { active: false } }),
    );
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    clearTimeout(this.#checkTimer);
    this.#checkTimer = 0;
    clearTimeout(this.#localDraftTimer);
    this.#localDraftTimer = 0;
    this.#checkAbort?.abort();
    this.#checkSource = null;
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
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    clearTimeout(this.#localDraftTimer);
    this.#localDraftTimer = 0;
    this.#detectedMatter = null;
    this.#matterPlan = null;
    this.#dismissedMatterKey = '';
    this.#sessionHadMatterTags = false;
    this.#matterModalItems = [];
    this.#pendingLocalDraft = null;
    this.#checkSource = null;
    const matterModal = this.$('#matter-modal');
    if (matterModal) matterModal.open = false;
    this.#syncDrawerUI();

    this.$('#edit-back-pill')?.refresh?.();
    this.$('#normal-back-pill')?.refresh?.();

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
      this.#sessionHadMatterTags = Boolean(parseFrontMatter(data.body_markdown)?.hasTags);
      this.#captureSavedBaseline(this.#draft);
      this.#checkLocalDraftBackup(id);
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

    // 普通模式顶栏控件同步（仅 write / preview 两态，无分栏）
    const normalSeg = this.$('#normal-mode-seg');
    const normalMode = isPreview ? 'preview' : 'write';
    if (normalSeg && normalSeg.value !== normalMode) {
      normalSeg.value = normalMode;
    }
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
    if (el) el.textContent = ADMIN_COPY.articles.wordCount(countWords(this.#draft.body_markdown));
  }

  #syncFooterToggles() {
    const featToggle = this.$('yukilog-toggle[data-field="featured"]');
    if (featToggle) featToggle.toggleAttribute('checked', Boolean(this.#draft.featured));
    const commentsToggle = this.$('yukilog-toggle[data-field="allow_comments"]');
    if (commentsToggle) commentsToggle.toggleAttribute('checked', Boolean(this.#draft.allow_comments));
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

  #syncMetaButtonIndicator() {
    const dot = this.$('#meta-btn-dot');
    if (!dot) return;
    const errors = this.#checkIssues.filter((i) => i.severity === 'error').length;
    const warnings = this.#checkIssues.length - errors;
    const fp = frontMatterFingerprint(this.#detectedMatter);
    const hasMatter = Boolean(
      this.#matterPlan?.hasAnything && fp && this.#dismissedMatterKey !== fp,
    );

    dot.classList.remove('is-hidden', 'tone-danger', 'tone-warn', 'tone-primary');
    if (errors > 0) {
      dot.classList.add('tone-danger');
    } else if (hasMatter) {
      dot.classList.add('tone-primary');
    } else if (warnings > 0) {
      dot.classList.add('tone-warn');
    } else {
      dot.classList.add('is-hidden');
    }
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
    };

    renderPrimaryActions(this.$('#topbar-actions'));
    renderPrimaryActions(this.$('#normal-topbar-actions'));
    this.#syncBusyButtons();
  }

  #syncPreviewMasthead() {
    const host = this.$('#preview-masthead');
    if (!host) return;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = cover ? cover.card_url || cover.url || '' : '';
    const title = this.#draft.title.trim();
    const summary = this.#draft.summary.trim();

    if (!coverUrl && !title && !summary) {
      host.replaceChildren();
      this.#yukiEditor?.relayoutPreview?.();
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
                  max-height="340px"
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
    this.#yukiEditor?.relayoutPreview?.();
  }

  #scheduleMatterDetection() {
    this.#scheduleChecks();
    clearTimeout(this.#matterTimer);
    this.#matterTimer = setTimeout(() => {
      this.#refreshMatterDetection();
    }, 180);
  }

  #refreshMatterDetection() {
    this.#scheduleChecks();
    // 始终使用本地同步 parseFrontMatter，即时识别 tags: [] 或删除标签，不受后端二进制是否重编影响
    const fm = parseFrontMatter(this.#draft.body_markdown);
    if (fm?.hasTags) {
      this.#sessionHadMatterTags = true;
    }
    const prevFp = frontMatterFingerprint(this.#detectedMatter);
    const nextFp = frontMatterFingerprint(fm);
    if (prevFp !== nextFp && this.#dismissedMatterKey && this.#dismissedMatterKey !== nextFp) {
      this.#dismissedMatterKey = '';
    }
    this.#detectedMatter = fm;
    this.#matterPlan = computeFrontMatterPlan(fm, this.#draft, adminStore, {
      forceTagsSync: Boolean(fm && !fm.hasTags && this.#sessionHadMatterTags),
    });
    if (this.#mounted) {
      this.#syncMatterBanner();
      this.#syncMetaButtonIndicator();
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
        if (controller.signal.aborted || !this.isConnected || this.#draft.body_markdown !== source) {
          return;
        }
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
    const errors = this.#checkIssues.filter((issue) => issue.severity === 'error').length;
    const warnings = this.#checkIssues.length - errors;

    const ye = this.#yukiEditor;
    if (ye) {
      ye.diagnostics = {
        state: this.#checkState,
        errors,
        warnings,
      };
    }
    this.#syncMetaButtonIndicator();

    const host = this.$('#article-checks');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const scrollBox = this.#immersive ? this.$('#meta-drawer-body') : this.$('.meta-panel');
    const previousScroll = scrollBox?.scrollTop || 0;

    renderInto(
      host,
      html`
        <div class="check-heading">
          <strong>${c.checksTitle}</strong>
          <yukilog-badge
            tone="${errors ? 'danger' : warnings ? 'warn' : this.#checkState === 'ready' ? 'success' : 'default'}"
          >${c.checksSummary(errors, warnings)}</yukilog-badge>
        </div>
        <p class="check-hint">${c.checksHint}</p>
        <p class="check-status" role="status">${
          this.#checkState === 'pending'
            ? c.checksPending
            : this.#checkState === 'failed'
              ? c.checksFailed
              : !this.#checkIssues.length
                ? c.checksClean
                : ''
        }</p>
        ${this.#checkState === 'failed'
          ? html`<yukilog-button size="sm" tone="ghost" data-check-retry>${c.checksRetry}</yukilog-button>`
          : ''}
        <ul class="check-list">
          ${this.#checkIssues.map((issue) => {
            const message = c.checkMessages[issue.code];
            return html`<li class="check-item" data-severity="${issue.severity}" data-check-line="${issue.line}">
              <div class="check-location">
                <yukilog-badge tone="${issue.severity === 'error' ? 'danger' : 'warn'}">${
                  issue.severity === 'error' ? c.checksError : c.checksWarn
                }</yukilog-badge>
                <yukilog-button size="sm" tone="ghost" data-check-line="${issue.line}">${c.checksLine(issue.line)}</yukilog-button>
              </div>
              <span>${typeof message === 'function' ? message(issue.detail) : message}</span>
            </li>`;
          })}
        </ul>
      `,
    );

    if (scrollBox) scrollBox.scrollTop = previousScroll;
  }

  #syncMatterBanner() {
    const host = this.$('#matter-host');
    const statusPill = this.$('#status-matter-btn');
    const statusText = this.$('#status-matter-text');
    const c = ADMIN_COPY.articles;
    const plan = this.#matterPlan;
    const fp = frontMatterFingerprint(this.#detectedMatter);
    const active = Boolean(plan?.hasAnything && fp && this.#dismissedMatterKey !== fp);

    if (statusPill && statusText) {
      statusPill.classList.toggle('is-hidden', !active);
      if (active) {
        statusText.textContent =
          plan.removedTagCount > 0 || plan.actionableCount > 0
            ? c.matterBannerSummary(
                plan.actionableCount,
                plan.newTagCount,
                plan.unmatchedCount,
                plan.removedTagCount,
                plan.orphanTagCount,
              )
            : c.statusFrontMatterUnmatched;
      }
    }

    if (!host) return;
    if (!active) {
      host.replaceChildren();
      return;
    }

    const summary = c.matterBannerSummary(
      plan.actionableCount,
      plan.newTagCount,
      plan.unmatchedCount,
      plan.removedTagCount,
      plan.orphanTagCount,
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
        this.#syncMetaButtonIndicator();
      });
  }

  #matterFieldLabel(key) {
    const c = ADMIN_COPY.articles;
    switch (key) {
      case 'title':
        return c.fieldTitle;
      case 'slug':
        return c.fieldSlug;
      case 'summary':
        return c.fieldSummary;
      case 'category':
        return c.fieldCategory;
      case 'series':
        return c.fieldSeries;
      case 'tags':
        return c.fieldTags;
      default:
        return key;
    }
  }

  #openMatterModal() {
    const fm = parseFrontMatter(this.#draft.body_markdown);
    if (!fm) return;
    const plan = computeFrontMatterPlan(fm, this.#draft, adminStore, {
      forceTagsSync: Boolean(!fm.hasTags && this.#sessionHadMatterTags),
    });
    if (!plan.hasAnything) {
      this.#matterPlan = plan;
      this.#syncMatterBanner();
      return;
    }
    this.#detectedMatter = fm;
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
              const addCount =
                (item.matchedNewTags?.length || 0) + (item.missingTagNames?.length || 0);
              const removedList = item.removedTags || [];
              const nonOrphanRemoved = removedList.filter((t) => !t.isOrphan);
              const orphanRemoved = removedList.filter((t) => t.isOrphan);
              const badgeTone = orphanRemoved.length
                ? 'danger'
                : removedList.length
                  ? 'warn'
                  : item.missingTagNames.length
                    ? 'primary'
                    : 'default';

              return html`
                <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                  <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="${badgeTone}">
                        ${c.matterTagSyncBadge(addCount, removedList.length, orphanRemoved.length)}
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
                      ${nonOrphanRemoved.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagRemove}：</span>
                              ${nonOrphanRemoved.map(
                                (tag) => html`<yukilog-badge tone="warn">- #${tag.name}</yukilog-badge>`,
                              )}
                            </div>
                          `
                        : ''}
                      ${orphanRemoved.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagRemoveOrphan}：</span>
                              ${orphanRemoved.map(
                                (tag) => html`<yukilog-badge tone="danger">× #${tag.name}</yukilog-badge>`,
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
    let removedTagCount = 0;
    let deletedOrphanCount = 0;
    let deferredOrphanCount = 0;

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
          const removedList = item.removedTags || [];
          for (const rem of removedList) {
            if (nextIds.delete(rem.id)) removedTagCount += 1;
          }
          for (const tag of item.matchedNewTags || []) {
            nextIds.add(tag.id);
          }
          for (const name of item.missingTagNames || []) {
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
            adminStore.markLocal('tags');
            const created = await adminApi.createTag({ name, slug });
            adminStore.tags = [...adminStore.tags, created];
            nextIds.add(created.id);
            createdTagCount += 1;
          }
          this.#draft.tag_ids = [...nextIds];

          // 立即删除所有尚未写入数据库 article_tags 关联的孤立标签；已持久化在本篇旧关联中的孤立标签将在保存时自动清理
          const orphanIds = (item.orphanRemovedTags || []).map((t) => t.id);
          if (orphanIds.length > 0) {
            deletedOrphanCount += await this.#cleanupUnreferencedTagIds(orphanIds);
            deferredOrphanCount += Math.max(0, orphanIds.length - deletedOrphanCount);
          }
          appliedCount += 1;
        }
      }

      const modal = this.$('#matter-modal');
      if (modal) modal.open = false;

      const fp = frontMatterFingerprint(this.#detectedMatter);
      this.#refreshMatterDetection();
      if (this.#matterPlan?.hasAnything && this.#matterPlan.actionableCount === 0) {
        this.#dismissedMatterKey = fp;
      }

      this.#syncAllFields();
      this.#notifyDirty();
      toast.success(
        c.matterSyncedDetail(
          appliedCount,
          createdTagCount,
          removedTagCount,
          deletedOrphanCount,
          deferredOrphanCount,
        ),
      );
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
    const coverUrl = cover ? cover.card_url || cover.url || '' : '';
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
            ${this.#draft.updated_at
              ? c.timeAt(c.updatedLabel, formatDate(this.#draft.updated_at, { withTime: true }))
              : c.unsavedHint}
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
    this.#syncImmersiveLayout();
    this.#syncActionButtons();
    this.#syncLocalDraftBanner();
    this.#syncOptionsFromStore();
    this.#syncCoverStrip();
    this.#syncPublishedAtInput();
    this.#syncPreviewMasthead();
    this.#syncWordCount();
    this.#refreshMatterDetection();

    const ye = this.#yukiEditor;
    if (ye) {
      ye.chromeless = !this.#immersive;
      ye.immersive = this.#immersive;
      if (ye.value !== this.#draft.body_markdown) {
        ye.value = this.#draft.body_markdown;
      }
    }
    this.#syncModeControls();

    const titleInput = this.$('[data-field="title"]');
    if (titleInput) titleInput.value = this.#draft.title;

    const slugInput = this.$('[data-field="slug"]');
    if (slugInput) slugInput.value = this.#draft.slug;

    const summaryInput = this.$('[data-field="summary"]');
    if (summaryInput) summaryInput.value = this.#draft.summary;

    this.#syncFooterToggles();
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
    const editor = this.#yukiEditor;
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
              if (
                nextPlaceholder !== job.placeholder &&
                editor.replaceFirst(job.placeholder, nextPlaceholder)
              ) {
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
    if (!this.#draft.title.trim()) {
      this.#openMetaPanel({ focusTitle: true });
      return toast.error(c.titleRequired);
    }
    if (!this.#draft.slug.trim()) {
      this.#draft.slug = slugify(this.#draft.title);
      const slugInput = this.$('[data-field="slug"]');
      if (slugInput) slugInput.value = this.#draft.slug;
    }
    if (!this.#draft.category_id) {
      this.#openMetaPanel();
      return toast.error(c.categoryRequired);
    }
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
    const prevPersistedTagIds = [...(this.#savedBaseline?.tag_ids || [])];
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
        this.#draft.tag_ids = saved.tag_ids || this.#draft.tag_ids;
        if (saved.status === 'published') {
          this.#draft.published_at = saved.published_at || '';
        }

        clearTimeout(this.#localDraftTimer);
        this.#localDraftTimer = 0;
        removeLocalDraft(localDraftStorageKey(''));
        removeLocalDraft(localDraftStorageKey(saved.id));
        this.#pendingLocalDraft = null;

        this.#captureSavedBaseline(this.#draft);
        adminStore.patchArticle(saved);

        // 文章关联落库后，自动清理从旧基线摘除且不再被任何文章引用的孤立标签
        const detachedFromSaved = prevPersistedTagIds.filter(
          (id) => !this.#draft.tag_ids.includes(id),
        );
        if (detachedFromSaved.length > 0) {
          const cleaned = await this.#cleanupUnreferencedTagIds(detachedFromSaved);
          if (cleaned > 0) {
            toast.info(c.orphanTagsCleanedToast(cleaned));
          }
        }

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

  async #runShareAction(actionId, menuEl) {
    if (!this.#draft?.id || this.#draft.status !== 'published' || !this.#draft.slug?.trim()) {
      return;
    }
    const media = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = media ? media.card_url || media.url || '' : '';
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
    menuEl?.toggleAttribute('busy', true);
    try {
      await handleArticleShareAction(actionId, {
        article: articleForShare,
        site: adminStore.publicSite || adminStore.settings || {},
        onToast: showShareToast,
      });
    } finally {
      menuEl?.removeAttribute('busy');
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      <!-- 普通模式顶栏：100% 保持原版 7:3 经典样式（仅写作 / 预览两态，不含分栏） -->
      <div class="topbar normal-topbar">
        <div class="topbar-left">
          <yukilog-back-pill
            id="normal-back-pill"
            fallback="#/articles"
            fallback-label="${ADMIN_COPY.navOrigins.articles}"
          ></yukilog-back-pill>
          <span class="word-count" id="normal-word-count"></span>
        </div>

        <div class="topbar-right">
          <yukilog-button
            id="normal-insert-media-btn"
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
            id="normal-punct-btn"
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
            id="normal-mode-seg"
            value="write"
            data-tip="${c.editorModeToggleTip(MODE_TOGGLE_SHORTCUT)}"
            data-tip-pos="bottom"
          ></yukilog-segmented>
          <yukilog-button
            id="enter-immersive-btn"
            tone="secondary"
            size="sm"
            pill
            data-tip="${c.enterImmersiveTip(IMMERSIVE_SHORTCUT)}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="maximize" size="13"></yukilog-icon>
            <span>${c.enterImmersiveBtn}</span>
          </yukilog-button>
          <a
            class="topbar-public-link is-hidden"
            id="normal-public-link"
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
            id="normal-share-menu"
            variant="pill"
            align="right"
            icon="share"
            label="${COMMON_COPY.share.button}"
            aria-label="${COMMON_COPY.share.articleAriaLabel}"
          ></yukilog-action-menu>
          <yukilog-button
            class="is-hidden"
            id="normal-push-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${ADMIN_COPY.dispatch.triggerTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${ADMIN_COPY.dispatch.triggerBtn}</span>
          </yukilog-button>
          <div class="topbar-actions" id="normal-topbar-actions"></div>
        </div>
      </div>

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

        <div class="meta-backdrop" id="meta-backdrop"></div>

        <!-- 同一套元信息面板：普通模式下为右侧 30% 常驻栏，沉浸模式下化身为右侧滑出抽屉 -->
        <aside class="meta-col" id="meta-col" aria-label="${c.metaDrawerTitle}">
          <header class="meta-drawer-head">
            <h3 class="meta-drawer-title">${c.metaDrawerTitle}</h3>
            <yukilog-button
              id="meta-drawer-close"
              size="xs"
              tone="ghost"
              icon
              pill
              aria-label="${COMMON_COPY.actions.close}"
            >
              <yukilog-icon name="close" size="15"></yukilog-icon>
            </yukilog-button>
          </header>

          <div class="meta-drawer-body" id="meta-drawer-body">
            <div class="drawer-published-ops is-hidden" id="drawer-published-ops">
              <a
                class="topbar-public-link is-hidden"
                id="art-public-link"
                href="/articles"
                target="_blank"
                rel="noopener noreferrer"
                data-tip="${c.viewPublic}"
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
              >
                <yukilog-icon name="bell" size="14"></yukilog-icon>
                <span>${ADMIN_COPY.dispatch.triggerBtn}</span>
              </yukilog-button>
            </div>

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
                  <yukilog-textarea
                    label="${c.fieldSummary}"
                    rows="3"
                    maxlength="500"
                    data-field="summary"
                  ></yukilog-textarea>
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
          </div>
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
      ye.uploadFiles = (files, { fromPaste }) => this.#uploadInlineMediaFiles(files, { fromPaste });

      ye.addEventListener(
        'input',
        (e) => {
          this.#draft.body_markdown = e.detail?.value ?? '';
          this.#syncWordCount();
          this.#scheduleMatterDetection();
          this.#notifyDirty();
        },
        opts,
      );

      ye.addEventListener(
        'preview-rendered',
        (e) => {
          if (e.detail?.source === this.#draft.body_markdown) {
            this.#refreshMatterDetection();
          }
        },
        opts,
      );

      ye.addEventListener(
        'mode-change',
        () => {
          this.#syncModeControls();
        },
        opts,
      );

      ye.addEventListener(
        'width-tier-change',
        (e) => {
          const compact = Boolean(e.detail?.compactIcons);
          this.$('#insert-media-btn')?.toggleAttribute('icon', compact);
        },
        opts,
      );

      ye.addEventListener(
        'immersive-change',
        (e) => {
          this.#setImmersive(Boolean(e.detail?.immersive));
        },
        opts,
      );

      ye.addEventListener('save', () => void this.#save(false), opts);

      ye.addEventListener(
        'diagnostics-click',
        () => {
          this.#openMetaPanel({ scrollToChecks: true });
        },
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
    this.$('#status-matter-btn')?.addEventListener('click', () => this.#openMatterModal(), opts);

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
          this.#scheduleChecks(true);
          return;
        }
        const line = Number(target.dataset.checkLine);
        if (this.#immersive) this.#setDrawerOpen(false);
        this.#yukiEditor?.revealLine?.(line);
      },
      opts,
    );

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
      opts,
    );

    this.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail?.value ?? '';
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      opts,
    );

    this.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.summary = e.detail?.value ?? '';
        this.#syncPreviewMasthead();
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      opts,
    );

    this.$('[data-field="category"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.category_id = e.detail?.value || '';
        this.#refreshMatterDetection();
        this.#notifyDirty();
      },
      opts,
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
      opts,
    );

    const tagInput = this.$('yukilog-tag-input');
    tagInput?.addEventListener(
      'change',
      (e) => {
        const prevIds = [...(this.#draft.tag_ids || [])];
        const nextIds = e.detail?.value || [];
        this.#draft.tag_ids = nextIds;
        const removedIds = prevIds.filter((id) => !nextIds.includes(id));
        if (removedIds.length > 0) {
          void this.#cleanupUnreferencedTagIds(removedIds).then((cleaned) => {
            if (cleaned > 0) toast.info(c.orphanTagsCleanedToast(cleaned));
            this.#refreshMatterDetection();
          });
        } else {
          this.#refreshMatterDetection();
        }
        this.#notifyDirty();
      },
      opts,
    );
    tagInput?.addEventListener(
      'create-tag',
      (e) => {
        const name = e.detail?.name;
        if (!name) return;
        const slug = slugify(name) || `tag-${Date.now()}`;
        void adminStore.runQuiet(async () => {
          adminStore.markLocal('tags');
          const created = await adminApi.createTag({ name, slug });
          adminStore.tags = [...adminStore.tags, created];
          this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, created.id])];
          this.#syncOptionsFromStore();
          this.#refreshMatterDetection();
          this.#notifyDirty();
        }, ADMIN_COPY.articles.tagCreatedToast(name));
      },
      opts,
    );

    const publishedInput = this.$('#published-at-input');
    const onPublishedInput = (e) => {
      e.stopPropagation();
      this.#draft.published_at = localInputToIso(publishedInput?.value || '');
      this.#syncPublishedAtInput();
      this.#notifyDirty();
    };
    publishedInput?.addEventListener('input', onPublishedInput, opts);
    publishedInput?.addEventListener('change', onPublishedInput, opts);

    this.$('#clear-published-at-btn')?.addEventListener(
      'click',
      () => {
        this.#draft.published_at = '';
        if (publishedInput) publishedInput.value = '';
        this.#syncPublishedAtInput();
        this.#notifyDirty();
      },
      opts,
    );

    this.$('yukilog-toggle[data-field="featured"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.featured = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      opts,
    );

    this.$('yukilog-toggle[data-field="allow_comments"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.allow_comments = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      opts,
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
      opts,
    );

    const inlinePicker = this.$('#inline-media-picker');
    if (inlinePicker) {
      inlinePicker.uploadHandler = (files, onProgress) =>
        this.#uploadFilesForPicker(files, onProgress);
      inlinePicker.addEventListener(
        'pick',
        (e) => {
          const list =
            Array.isArray(e.detail?.mediaList) && e.detail.mediaList.length
              ? e.detail.mediaList
              : e.detail?.media
                ? [e.detail.media]
                : [];
          const snippet = list.map(formatMediaLy).filter(Boolean).join('\n\n');
          if (!snippet) return;
          this.#yukiEditor?.insertAtCursor?.(snippet);
          this.#yukiEditor?.focus?.();
        },
        opts,
      );
    }

    const openInlinePicker = () => {
      if (!inlinePicker) return;
      inlinePicker.media = classifyMediaList(
        adminStore.media,
        adminStore,
        this.#currentMediaContext(),
      );
      inlinePicker.setSelected([]);
      inlinePicker.open = true;
    };
    this.$('#insert-media-btn')?.addEventListener('click', openInlinePicker, opts);
    this.$('#normal-insert-media-btn')?.addEventListener('click', openInlinePicker, opts);

    for (const menuId of ['#art-share-menu', '#normal-share-menu']) {
      const shareMenu = this.$(menuId);
      if (shareMenu) {
        shareMenu.items = ARTICLE_SHARE_ITEMS;
        shareMenu.addEventListener(
          'select',
          (e) => void this.#runShareAction(e.detail?.id, shareMenu),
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
