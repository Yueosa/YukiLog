/**
 * 文章编辑工作台：草稿数据结构、脏状态序列化、保存/发布/撤回与孤立标签落库清理流程（persistence.js）。
 */

import { slugify } from '../../../shared/core/format.js';
import { navigateHash } from '../../../shared/core/router.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { isoToLocalInput } from './meta-drawer.js';

export function blankArticleDraft() {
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

export function pickTrackableDraft(d) {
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

export function serializeArticleDraft(d) {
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

export function mapApiArticleToDraft(data) {
  return {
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
}

export async function runWithdrawArticleWorkflow({
  draft,
  getSavedBaseline,
  updateSavedBaseline,
  onBusyChange,
  onAfterWithdraw,
}) {
  const c = ADMIN_COPY.articles;
  const confirmed = await confirmModal({
    title: c.withdrawConfirmTitle,
    message: c.withdrawConfirmMsg,
    confirmText: c.withdrawDraft,
    cancelText: COMMON_COPY.actions.cancel,
    tone: 'danger',
  });
  if (!confirmed) return false;

  onBusyChange?.(true);
  try {
    await adminStore.runQuiet(async () => {
      const withdrawn = await adminApi.withdrawArticle(draft.id);
      draft.status = withdrawn.status;
      draft.published_at = withdrawn.published_at || '';
      draft.updated_at = withdrawn.updated_at;
      draft.featured = Boolean(withdrawn.featured_at);
      const baseline = getSavedBaseline();
      if (baseline) {
        updateSavedBaseline({
          ...baseline,
          published_at: draft.published_at,
          featured: draft.featured,
        });
      }
      adminStore.patchArticle(withdrawn);
      onAfterWithdraw?.();
    }, c.withdrawnToast);
    return true;
  } finally {
    onBusyChange?.(false);
  }
}

export async function runSaveArticleWorkflow({
  draft,
  savedBaseline,
  publishAfter,
  errorCount,
  onOpenMetaPanel,
  onSyncSlugInput,
  onBusyChange,
  onCreatedId,
  onClearLocalDraft,
  onCaptureBaseline,
  onSyncAfterCreateError,
  onCleanupOrphanTags,
  onAfterSave,
}) {
  const c = ADMIN_COPY.articles;
  if (!draft.title.trim()) {
    onOpenMetaPanel?.({ focusTitle: true });
    toast.error(c.titleRequired);
    return false;
  }
  if (!draft.slug.trim()) {
    draft.slug = slugify(draft.title);
    onSyncSlugInput?.(draft.slug);
  }
  if (!draft.category_id) {
    onOpenMetaPanel?.();
    toast.error(c.categoryRequired);
    return false;
  }
  if (!draft.body_markdown.trim()) {
    toast.error(c.bodyRequired);
    return false;
  }

  if (publishAfter && errorCount > 0) {
    const confirmed = await confirmModal({
      title: c.publishWithErrorsTitle,
      message: c.publishWithErrorsConfirm(errorCount),
      confirmText: c.publishAnyway,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!confirmed) return false;
  }

  const isCreate = !draft.id;
  const prevPersistedTagIds = [...(savedBaseline?.tag_ids || [])];
  const payload = {
    category_id: draft.category_id,
    cover_media_id: draft.cover_media_id || null,
    series_id: draft.series_id || null,
    series_order: draft.series_id ? (draft.series_order ?? null) : null,
    series_title: draft.series_id ? (draft.series_title ?? null) : null,
    title: draft.title.trim(),
    slug: draft.slug.trim(),
    summary: draft.summary.trim() || null,
    body_markdown: draft.body_markdown,
    allow_comments: draft.allow_comments,
    tag_ids: draft.tag_ids,
    published_at: draft.published_at || null,
  };

  onBusyChange?.(true);
  const releaseArticles = adminStore.holdLocalMutation('articles');
  try {
    await adminStore.runQuiet(async () => {
      let saved;
      if (draft.id) {
        saved = await adminApi.updateArticle(draft.id, payload);
      } else {
        saved = await adminApi.createArticle(payload);
        draft.id = saved.id;
        onCreatedId?.(saved.id);
      }

      const solidifyCreated = (created) => {
        draft.status = created.status;
        draft.updated_at = created.updated_at;
        draft.featured = Boolean(created.featured_at);
        onClearLocalDraft?.(['']);
        onCaptureBaseline?.(draft);
        adminStore.patchArticle(created);
        onSyncAfterCreateError?.();
        navigateHash(`#/articles/${created.id}`, { replace: true });
      };

      if (publishAfter) {
        try {
          saved = await adminApi.publishArticle(saved.id, draft.published_at || null);
        } catch (publishErr) {
          if (isCreate) solidifyCreated(saved);
          throw publishErr;
        }
      }

      if (Boolean(saved.featured_at) !== Boolean(draft.featured)) {
        try {
          saved = await adminApi.setArticleFeatured(saved.id, Boolean(draft.featured));
        } catch (featErr) {
          if (isCreate) solidifyCreated(saved);
          throw featErr;
        }
      }

      draft.title = saved.title;
      draft.slug = saved.slug;
      draft.summary = saved.summary || '';
      draft.status = saved.status;
      draft.featured = Boolean(saved.featured_at);
      draft.updated_at = saved.updated_at;
      draft.view_count = saved.view_count ?? draft.view_count ?? 0;
      draft.series_order = saved.series_order ?? null;
      draft.series_title = saved.series_title ?? null;
      draft.tag_ids = saved.tag_ids || draft.tag_ids;
      if (saved.status === 'published') {
        draft.published_at = saved.published_at || '';
      }

      onClearLocalDraft?.(['', saved.id]);
      onCaptureBaseline?.(draft);
      adminStore.patchArticle(saved);

      // 文章关联落库后，自动清理从旧基线摘除且不再被任何文章引用的孤立标签
      const detachedFromSaved = prevPersistedTagIds.filter((id) => !draft.tag_ids.includes(id));
      if (detachedFromSaved.length > 0) {
        const cleaned = await onCleanupOrphanTags?.(detachedFromSaved);
        if (cleaned > 0) toast.info(c.orphanTagsCleanedToast(cleaned));
      }

      onAfterSave?.();
      if (isCreate) {
        navigateHash(`#/articles/${saved.id}`, { replace: true });
      }
    }, publishAfter ? c.savedAndPublishedToast : COMMON_COPY.status.saved);

    return true;
  } finally {
    releaseArticles();
    onBusyChange?.(false);
  }
}
