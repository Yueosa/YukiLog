/**
 * 文章编辑工作台：共享元信息侧栏/抽屉模板与表单控制器（meta-drawer.js）。
 * - 同一棵 `.meta-col` DOM 在普通模式下为右侧 30% 常驻栏、沉浸模式下化身为右侧滑出抽屉；
 * - 消费 L1 原语 <yukilog-section-head> 与 <yukilog-form-field>（发布时间自定义字段与抽屉头）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate, slugify } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { classifyMediaList } from '../../state/media-usage.js';

export function isoToLocalInput(iso) {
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

export function localInputToIso(value) {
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

export function renderMetaDrawerPanel() {
  const c = ADMIN_COPY.articles;
  return html`
    <div class="meta-backdrop" id="meta-backdrop"></div>

    <!-- 同一套元信息面板：普通模式下为右侧 30% 常驻栏，沉浸模式下化身为右侧滑出抽屉 -->
    <aside class="meta-col" id="meta-col" aria-label="${c.metaDrawerTitle}">
      <yukilog-section-head compact class="meta-drawer-head" heading="${c.metaDrawerTitle}">
        <yukilog-button
          slot="actions"
          id="meta-drawer-close"
          size="xs"
          tone="ghost"
          icon
          pill
          aria-label="${COMMON_COPY.actions.close}"
        >
          <yukilog-icon name="close" size="15"></yukilog-icon>
        </yukilog-button>
      </yukilog-section-head>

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

            <yukilog-form-field
              label="${c.fieldPublishedAt}"
              hint="${c.fieldPublishedAtHint}"
              for-id="published-at-input"
            >
              <yukilog-button
                slot="label-extra"
                id="clear-published-at-btn"
                class="is-hidden"
                size="xs"
                tone="ghost"
                data-act="clear-published-at"
              >${c.clearPublishedAt}</yukilog-button>
              <input id="published-at-input" class="datetime-control" type="datetime-local">
            </yukilog-form-field>
          </div>

          <section id="article-checks" class="article-checks"></section>

          <footer class="meta-foot">
            <yukilog-toggle data-field="featured" label="${c.fieldFeatured}"></yukilog-toggle>
            <yukilog-toggle data-field="allow_comments" label="${c.fieldAllowComments}"></yukilog-toggle>
          </footer>
        </section>
      </div>
    </aside>
  `;
}

export function createMetaDrawerController({
  root,
  getDraft,
  hasUnsavedChanges,
  captureSavedBaseline,
  getCurrentMediaContext,
  onSyncMasthead,
  onRefreshMatter,
  onCleanupOrphanTags,
  onDirty,
}) {
  function syncPublishedAtInput() {
    const input = root.$('#published-at-input');
    const clearBtn = root.$('#clear-published-at-btn');
    const formatted = isoToLocalInput(getDraft().published_at);
    if (input && input.value !== formatted) input.value = formatted;
    clearBtn?.classList.toggle('is-hidden', !formatted);
  }

  function syncFooterToggles() {
    const draft = getDraft();
    root.$('yukilog-toggle[data-field="featured"]')?.toggleAttribute('checked', Boolean(draft.featured));
    root.$('yukilog-toggle[data-field="allow_comments"]')?.toggleAttribute('checked', Boolean(draft.allow_comments));
  }

  function syncCoverStrip() {
    const host = root.$('#cover-strip');
    if (!host) return;
    const draft = getDraft();
    const c = ADMIN_COPY.articles;
    const cover = draft.cover_media_id
      ? adminStore.media.find((m) => m.id === draft.cover_media_id)
      : null;
    const coverUrl = cover ? cover.card_url || cover.url || '' : '';
    const isPublished = draft.status === 'published';

    renderInto(
      host,
      html`
        <button class="cover-thumb" type="button" data-act="pick-cover" aria-label="${cover ? c.changeCover : c.pickCover}">
          <yukilog-cover fill src="${coverUrl}" alt="${draft.title || c.fieldCover}" seed="${draft.slug || 'cover'}"></yukilog-cover>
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
              ${COMMON_COPY.status[draft.status] || draft.status}
            </yukilog-badge>
            ${isPublished && draft.slug
              ? html`<a
                  class="public-pill-link"
                  href="/articles/${draft.slug}"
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
            ${draft.updated_at
              ? c.timeAt(c.updatedLabel, formatDate(draft.updated_at, { withTime: true }))
              : c.unsavedHint}
          </div>
          <div class="cover-ops">
            <yukilog-button size="sm" tone="secondary" data-act="pick-cover">${cover ? c.changeCover : c.pickCover}</yukilog-button>
            ${cover ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-cover">${c.clearCover}</yukilog-button>` : ''}
          </div>
        </div>
      `,
    );

    const picker = root.$('#cover-media-picker');
    for (const btn of host.querySelectorAll('[data-act="pick-cover"]')) {
      btn.addEventListener('click', () => {
        if (!picker) return;
        picker.media = classifyMediaList(adminStore.media, adminStore, getCurrentMediaContext());
        picker.setSelected(getDraft().cover_media_id);
        picker.open = true;
      });
    }
    host.querySelector('[data-act="clear-cover"]')?.addEventListener('click', () => {
      getDraft().cover_media_id = null;
      syncCoverStrip();
      onSyncMasthead?.();
      onDirty?.();
    });
  }

  function syncOptionsFromStore() {
    const draft = getDraft();
    const c = ADMIN_COPY.articles;

    const catSel = root.$('[data-field="category"]');
    if (catSel) {
      catSel.options = adminStore.categories.map((cat) => ({ value: cat.id, label: cat.name }));
      if (!draft.category_id && adminStore.categories[0]?.id) {
        const wasDirty = hasUnsavedChanges();
        draft.category_id = adminStore.categories[0].id;
        if (!wasDirty && !draft.id) captureSavedBaseline(draft);
      }
      catSel.value = draft.category_id || '';
    }

    const seriesSel = root.$('[data-field="series"]');
    if (seriesSel) {
      seriesSel.options = [
        { value: '', label: c.fieldSeriesNone },
        ...adminStore.series.map((s) => ({ value: s.id, label: s.name })),
      ];
      seriesSel.value = draft.series_id || '';
    }

    const tagInput = root.$('yukilog-tag-input');
    if (tagInput) {
      tagInput.tags = adminStore.tags;
      tagInput.value = draft.tag_ids;
    }

    const classified = classifyMediaList(adminStore.media, adminStore, getCurrentMediaContext());
    const coverPicker = root.$('#cover-media-picker');
    if (coverPicker) coverPicker.media = classified;
    const inlinePicker = root.$('#inline-media-picker');
    if (inlinePicker) inlinePicker.media = classified;
  }

  function syncTextFields() {
    const draft = getDraft();
    const titleInput = root.$('[data-field="title"]');
    if (titleInput && titleInput.value !== draft.title) titleInput.value = draft.title;
    const slugInput = root.$('[data-field="slug"]');
    if (slugInput && slugInput.value !== draft.slug) slugInput.value = draft.slug;
    const summaryInput = root.$('[data-field="summary"]');
    if (summaryInput && summaryInput.value !== draft.summary) summaryInput.value = draft.summary;
  }

  function bindControls(signal) {
    const c = ADMIN_COPY.articles;
    const opts = { signal };

    root.$('[data-field="title"]')?.addEventListener(
      'input',
      (e) => {
        const draft = getDraft();
        draft.title = e.detail?.value ?? '';
        if (!draft.id && !draft.slug) {
          draft.slug = slugify(draft.title);
          const slugEl = root.$('[data-field="slug"]');
          if (slugEl) slugEl.value = draft.slug;
        }
        onSyncMasthead?.();
        onRefreshMatter?.();
        onDirty?.();
      },
      opts,
    );

    root.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        getDraft().slug = e.detail?.value ?? '';
        onRefreshMatter?.();
        onDirty?.();
      },
      opts,
    );

    root.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        getDraft().summary = e.detail?.value ?? '';
        onSyncMasthead?.();
        onRefreshMatter?.();
        onDirty?.();
      },
      opts,
    );

    root.$('[data-field="category"]')?.addEventListener(
      'change',
      (e) => {
        getDraft().category_id = e.detail?.value || '';
        onRefreshMatter?.();
        onDirty?.();
      },
      opts,
    );

    root.$('[data-field="series"]')?.addEventListener(
      'change',
      (e) => {
        const draft = getDraft();
        const nextSeries = e.detail?.value || null;
        if (nextSeries !== draft.series_id) {
          draft.series_order = null;
          draft.series_title = null;
        }
        draft.series_id = nextSeries;
        onRefreshMatter?.();
        onDirty?.();
      },
      opts,
    );

    const tagInput = root.$('yukilog-tag-input');
    tagInput?.addEventListener(
      'change',
      (e) => {
        const draft = getDraft();
        const prevIds = [...(draft.tag_ids || [])];
        const nextIds = e.detail?.value || [];
        draft.tag_ids = nextIds;
        const removedIds = prevIds.filter((id) => !nextIds.includes(id));
        if (removedIds.length > 0) {
          void onCleanupOrphanTags?.(removedIds).then((cleaned) => {
            if (cleaned > 0) toast.info(c.orphanTagsCleanedToast(cleaned));
            onRefreshMatter?.();
          });
        } else {
          onRefreshMatter?.();
        }
        onDirty?.();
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
          const draft = getDraft();
          draft.tag_ids = [...new Set([...draft.tag_ids, created.id])];
          syncOptionsFromStore();
          onRefreshMatter?.();
          onDirty?.();
        }, c.tagCreatedToast(name));
      },
      opts,
    );

    const publishedInput = root.$('#published-at-input');
    const onPublishedInput = (e) => {
      e.stopPropagation();
      getDraft().published_at = localInputToIso(publishedInput?.value || '');
      syncPublishedAtInput();
      onDirty?.();
    };
    publishedInput?.addEventListener('input', onPublishedInput, opts);
    publishedInput?.addEventListener('change', onPublishedInput, opts);

    root.$('#clear-published-at-btn')?.addEventListener(
      'click',
      () => {
        getDraft().published_at = '';
        if (publishedInput) publishedInput.value = '';
        syncPublishedAtInput();
        onDirty?.();
      },
      opts,
    );

    root.$('yukilog-toggle[data-field="featured"]')?.addEventListener(
      'change',
      (e) => {
        getDraft().featured = Boolean(e.detail?.checked);
        onDirty?.();
      },
      opts,
    );

    root.$('yukilog-toggle[data-field="allow_comments"]')?.addEventListener(
      'change',
      (e) => {
        getDraft().allow_comments = Boolean(e.detail?.checked);
        onDirty?.();
      },
      opts,
    );
  }

  return {
    syncPublishedAtInput,
    syncFooterToggles,
    syncCoverStrip,
    syncOptionsFromStore,
    syncTextFields,
    bindControls,
  };
}
