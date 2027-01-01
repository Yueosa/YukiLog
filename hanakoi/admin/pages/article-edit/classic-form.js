/**
 * 文章编辑工作台：普通模式经典顶栏模板、本地未保存草稿自动恢复与公开分享工具（classic-form.js）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { handleArticleShareAction } from '../../../shared/core/yukilog-share.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminStore } from '../../state/store.js';
import { LOCAL_ARTICLE_DRAFT_PREFIX } from '../../state/media-usage.js';

const LOCAL_DRAFT_DEBOUNCE_MS = 1200;

export function countArticleWords(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

export function localDraftStorageKey(id) {
  return `${LOCAL_ARTICLE_DRAFT_PREFIX}${id || 'new'}`;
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

export function removeLocalDraft(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略隐私模式限制
  }
}

export function renderClassicTopbar({ modeToggleShortcut, immersiveShortcut }) {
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
          data-tip="${c.editorModeToggleTip(modeToggleShortcut)}"
          data-tip-pos="bottom"
        ></yukilog-segmented>
        <yukilog-button
          id="enter-immersive-btn"
          tone="secondary"
          size="sm"
          pill
          data-tip="${c.enterImmersiveTip(immersiveShortcut)}"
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
  `;
}

export function createLocalDraftController({
  root,
  getDraft,
  getSavedSnapshot,
  getSessionEpoch,
  isMounted,
  isConnected,
  hasUnsavedChanges,
  pickTrackableDraft,
  serializeDraft,
  onRestored,
}) {
  let timer = 0;
  let pending = null;

  function syncBanner() {
    const host = root.$('#local-draft-host');
    if (!host) return;
    if (!pending) {
      host.replaceChildren();
      return;
    }
    const c = ADMIN_COPY.articles;
    const savedTime = formatDate(new Date(pending.savedAt).toISOString(), { withTime: true });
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
      const restored = pending?.draft;
      if (!restored) return;
      const draft = getDraft();
      const prevSeriesId = draft.series_id;
      Object.assign(draft, restored);
      if (draft.series_id !== prevSeriesId) {
        draft.series_order = null;
        draft.series_title = null;
      }
      pending = null;
      syncBanner();
      onRestored?.();
      toast.success(c.localDraftRestoredToast);
    });

    host.querySelector('[data-act="discard-local-draft"]')?.addEventListener('click', () => {
      if (pending?.key) removeLocalDraft(pending.key);
      pending = null;
      syncBanner();
    });
  }

  function scheduleBackup() {
    clearTimeout(timer);
    const key = localDraftStorageKey(getDraft().id);
    const epoch = getSessionEpoch();
    timer = setTimeout(() => {
      timer = 0;
      if (!isConnected() || epoch !== getSessionEpoch()) return;
      if (!hasUnsavedChanges()) return;
      writeLocalDraft(key, pickTrackableDraft(getDraft()));
    }, LOCAL_DRAFT_DEBOUNCE_MS);
  }

  function checkBackup(id) {
    const key = localDraftStorageKey(id);
    const stored = readLocalDraft(key);
    if (!stored?.draft) {
      pending = null;
      if (isMounted()) syncBanner();
      return;
    }

    const draft = getDraft();
    const candidate = {
      ...draft,
      title: typeof stored.draft.title === 'string' ? stored.draft.title : draft.title,
      slug: typeof stored.draft.slug === 'string' ? stored.draft.slug : draft.slug,
      category_id: typeof stored.draft.category_id === 'string' ? stored.draft.category_id : draft.category_id,
      series_id: stored.draft.series_id ?? null,
      cover_media_id: stored.draft.cover_media_id ?? null,
      summary: typeof stored.draft.summary === 'string' ? stored.draft.summary : draft.summary,
      body_markdown: typeof stored.draft.body_markdown === 'string' ? stored.draft.body_markdown : draft.body_markdown,
      allow_comments: typeof stored.draft.allow_comments === 'boolean' ? stored.draft.allow_comments : draft.allow_comments,
      featured: typeof stored.draft.featured === 'boolean' ? stored.draft.featured : draft.featured,
      tag_ids: Array.isArray(stored.draft.tag_ids) ? stored.draft.tag_ids.filter(Boolean) : draft.tag_ids,
      published_at: typeof stored.draft.published_at === 'string' ? stored.draft.published_at : draft.published_at,
    };

    if (serializeDraft(candidate) === getSavedSnapshot()) {
      removeLocalDraft(key);
      pending = null;
      if (isMounted()) syncBanner();
      return;
    }

    pending = {
      key,
      savedAt: Number(stored.savedAt) || Date.now(),
      draft: pickTrackableDraft(candidate),
    };
    if (isMounted()) syncBanner();
  }

  function flushBackupNow() {
    clearTimeout(timer);
    timer = 0;
    if (!isConnected()) return;
    const key = localDraftStorageKey(getDraft().id);
    if (hasUnsavedChanges()) {
      writeLocalDraft(key, pickTrackableDraft(getDraft()));
    } else if (!pending) {
      removeLocalDraft(key);
    }
  }

  function flushIfPending() {
    if (!timer) return;
    flushBackupNow();
  }

  function clearSavedDraft(ids = []) {
    clearTimeout(timer);
    timer = 0;
    for (const id of ids) removeLocalDraft(localDraftStorageKey(id));
    pending = null;
  }

  function clearWhenClean(id) {
    clearTimeout(timer);
    timer = 0;
    if (!pending) removeLocalDraft(localDraftStorageKey(id));
  }

  return {
    syncBanner,
    scheduleBackup,
    flushBackupNow,
    flushIfPending,
    checkBackup,
    clearSavedDraft,
    clearWhenClean,
    reset() {
      clearTimeout(timer);
      timer = 0;
      pending = null;
    },
    dispose() {
      clearTimeout(timer);
      timer = 0;
    },
  };
}

export async function runArticleShareAction(draft, actionId, menuEl) {
  if (!draft?.id || draft.status !== 'published' || !draft.slug?.trim()) return;
  const media = draft.cover_media_id
    ? adminStore.media.find((m) => m.id === draft.cover_media_id)
    : null;
  const coverUrl = media ? media.card_url || media.url || '' : '';
  const categoryName = draft.category_id
    ? adminStore.categories.find((cat) => cat.id === draft.category_id)?.name || ''
    : '';
  const seriesName = draft.series_id
    ? adminStore.series.find((s) => s.id === draft.series_id)?.name || ''
    : '';
  const tagMap = new Map(adminStore.tags.map((t) => [t.id, t.name]));
  const tagNames = (draft.tag_ids || []).map((id) => tagMap.get(id)).filter(Boolean);
  const storedArt = adminStore.articles.find((a) => a.id === draft.id);
  const articleForShare = {
    ...draft,
    slug: draft.slug.trim(),
    coverUrl,
    categoryName,
    seriesName,
    tagNames,
    publishedAt: draft.published_at || draft.updated_at,
    view_count: draft.view_count ?? storedArt?.view_count ?? 0,
  };
  menuEl?.toggleAttribute('busy', true);
  try {
    await handleArticleShareAction(actionId, {
      article: articleForShare,
      site: adminStore.publicSite || adminStore.settings || {},
      onToast: (msg, tone) => {
        if (tone === 'success') toast.success(msg);
        else if (tone === 'error') toast.error(msg);
        else toast.info(msg);
      },
    });
  } finally {
    menuEl?.removeAttribute('busy');
  }
}
