/**
 * 文章列表页：单卡渲染、原地增量局部补丁（不闪烁封面）与卡片操作绑定（card-view.js）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../../shared/core/yukilog-share.js';
import { navigateHash } from '../../../shared/core/router.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { openDispatchModal } from '../../widgets/dispatch-modal.js';
import { adminStore } from '../../state/store.js';

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

function enrichArticleForShare(art) {
  const media = art.cover_media_id
    ? adminStore.media.find((m) => m.id === art.cover_media_id)
    : null;
  const coverUrl = media ? media.card_url || media.url || '' : '';
  const categoryName = art.category_id
    ? adminStore.categories.find((cat) => cat.id === art.category_id)?.name || ''
    : '';
  const seriesName = art.series_id
    ? adminStore.series.find((s) => s.id === art.series_id)?.name || ''
    : '';
  const tagMap = new Map(adminStore.tags.map((t) => [t.id, t.name]));
  const tagNames = (art.tag_ids || []).map((id) => tagMap.get(id)).filter(Boolean);
  return { ...art, coverUrl, categoryName, seriesName, tagNames };
}

export function articleTimeBadge(art, sort) {
  const c = ADMIN_COPY.articles;
  if (sort === 'published_desc' || sort === 'published_asc') {
    return art.published_at
      ? {
          short: `${c.publishedLabel} ${formatDate(art.published_at)}`,
          full: c.timeAt(c.publishedLabel, formatDate(art.published_at, { withTime: true })),
        }
      : {
          short: c.draftUnpublished,
          full: c.timeAt(c.updatedLabel, formatDate(art.updated_at, { withTime: true })),
        };
  }
  if (sort === 'created_desc') {
    return {
      short: `${c.createdLabel} ${formatDate(art.created_at)}`,
      full: c.timeAt(c.createdLabel, formatDate(art.created_at, { withTime: true })),
    };
  }
  return {
    short: `${c.updatedLabel} ${formatDate(art.updated_at)}`,
    full: c.timeAt(c.updatedLabel, formatDate(art.updated_at, { withTime: true })),
  };
}

export function renderCardBadges(art) {
  const c = ADMIN_COPY.articles;
  const isPublished = art.status === 'published';
  return html`
    <span class="status-pill ${isPublished ? 'is-pub' : 'is-draft'}">
      <span class="status-dot" aria-hidden="true"></span>
      <span>${COMMON_COPY.status[art.status] || art.status}</span>
    </span>
    ${art.featured_at
      ? html`<span class="status-pill is-featured">${c.filterFeatured}</span>`
      : ''}
  `;
}

export function renderCardPublicLink(art) {
  if (art.status !== 'published') return '';
  const c = ADMIN_COPY.articles;
  return html`<a
    class="cover-public-link"
    href="/articles/${art.slug}"
    target="_blank"
    rel="noopener"
    data-tip="${c.viewPublic}"
    data-tip-pos="bottom"
    data-stop
    aria-label="${c.viewPublic}"
  ><yukilog-icon name="arrow-up-right" size="14"></yukilog-icon></a>`;
}

export function renderCardStats(art, sort) {
  if (art.status !== 'published') return '';
  const c = ADMIN_COPY.articles;
  const viewsText = c.viewsMeta(Number(art.view_count) || 0);
  const likesText = c.likesMeta(Number(art.like_count) || 0);
  const isViewsSort = sort === 'views_desc';
  const isLikesSort = sort === 'likes_desc';
  return html`
    <span class="card-stats" data-tip="${viewsText} · ${likesText}">
      <span class="card-stat ${isViewsSort ? 'is-emphasis-view' : ''}">${viewsText}</span>
      <span class="card-stat-sep" aria-hidden="true">·</span>
      <span class="card-stat ${isLikesSort ? 'is-emphasis-like' : ''}">${likesText}</span>
    </span>
  `;
}

export function renderCardOps(art) {
  const c = ADMIN_COPY.articles;
  const isPublished = art.status === 'published';
  return html`
    <yukilog-button size="sm" tone="secondary" data-edit="${art.id}">
      ${COMMON_COPY.actions.edit}
    </yukilog-button>
    <div class="card-ops-right">
      ${isPublished
        ? html`
            <yukilog-button
              size="sm"
              tone="${art.featured_at ? 'primary' : 'ghost'}"
              data-feature="${art.id}"
              data-val="${art.featured_at ? '0' : '1'}"
            >
              ${art.featured_at ? c.unfeature : c.feature}
            </yukilog-button>
            <yukilog-button size="sm" tone="ghost" data-withdraw="${art.id}">
              ${c.withdraw}
            </yukilog-button>
            ${art.slug
              ? html`
                  <yukilog-action-menu
                    variant="icon"
                    align="right"
                    icon="share"
                    data-share="${art.id}"
                    data-tip="${COMMON_COPY.share.articleAriaLabel}"
                    aria-label="${COMMON_COPY.share.articleAriaLabel}"
                  ></yukilog-action-menu>
                `
              : ''}
            <yukilog-button
              size="sm"
              tone="ghost"
              icon
              data-push="${art.id}"
              data-tip="${ADMIN_COPY.dispatch.triggerTip}"
              aria-label="${ADMIN_COPY.dispatch.triggerBtnLong}"
            >
              <yukilog-icon name="bell" size="14"></yukilog-icon>
            </yukilog-button>
          `
        : html`
            <yukilog-button size="sm" tone="primary" data-publish="${art.id}">
              ${c.publish}
            </yukilog-button>
          `}
      <button
        class="icon-del-btn"
        type="button"
        data-del="${art.id}"
        data-title="${art.title}"
        data-tip="${COMMON_COPY.actions.delete}"
        aria-label="${COMMON_COPY.actions.delete}"
      >
        <yukilog-icon name="trash" size="14"></yukilog-icon>
      </button>
    </div>
  `;
}

export function renderArticleCard({
  art,
  coverUrl,
  catName,
  seriesName,
  sort,
  activeCategoryId,
  activeSeriesId,
}) {
  const c = ADMIN_COPY.articles;
  const timeInfo = articleTimeBadge(art, sort);
  const isPublished = art.status === 'published';

  return html`
    <article class="article-card ${isPublished ? '' : 'is-draft'}" data-art-id="${art.id}">
      <div class="card-cover" data-edit="${art.id}">
        <div class="cover-media-clip">
          <yukilog-cover
            fill
            src="${coverUrl}"
            alt="${art.title}"
            ratio="16 / 10"
            seed="${art.slug || art.id}"
          ></yukilog-cover>
          ${!coverUrl
            ? html`<span class="cover-placeholder" aria-hidden="true">
                <yukilog-icon name="article" size="18"></yukilog-icon>
                <span>${c.noCover}</span>
              </span>`
            : ''}
        </div>

        <div class="cover-badges">${renderCardBadges(art)}</div>
        <div class="cover-public-slot">${renderCardPublicLink(art)}</div>

        ${seriesName
          ? html`<button
              class="cover-series-chip ${activeSeriesId === art.series_id ? 'is-active' : ''}"
              type="button"
              data-filter-series="${art.series_id}"
              data-stop
            >
              <yukilog-icon name="series" size="11"></yukilog-icon>
              <span>${seriesName}</span>
            </button>`
          : ''}
      </div>

      <div class="card-body">
        <h3 class="card-title" data-edit="${art.id}">${art.title}</h3>
        <div class="card-meta-row">
          <button
            class="cat-chip ${activeCategoryId === art.category_id ? 'is-active' : ''}"
            type="button"
            data-filter-cat="${art.category_id}"
          >${catName}</button>
          <div class="card-meta-right">
            <span class="card-stats-slot ${isPublished ? '' : 'is-hidden'}">${renderCardStats(art, sort)}</span>
            <span class="card-time" data-tip="${timeInfo.full}">${timeInfo.short}</span>
          </div>
        </div>
      </div>

      <footer class="card-foot">
        <div class="card-ops">${renderCardOps(art)}</div>
      </footer>
    </article>
  `;
}

export async function confirmDeleteArticle(id, title) {
  if (!id) return;
  const c = ADMIN_COPY.articles;
  const ok = await confirmModal({
    title: c.deleteTitle,
    message: c.deleteConfirm(title),
    confirmText: COMMON_COPY.actions.delete,
    tone: 'danger',
  });
  if (!ok) return;
  void adminStore.runQuiet(async () => {
    await adminApi.deleteArticle(id);
    adminStore.removeArticle(id);
  }, COMMON_COPY.status.deleted);
}

export function bindArticleOpsEvents(scope) {
  const c = ADMIN_COPY.articles;

  for (const el of scope.querySelectorAll('[data-edit]')) {
    el.addEventListener('click', () => navigateHash(`#/articles/${el.dataset.edit}`));
  }

  for (const el of scope.querySelectorAll('[data-publish]')) {
    el.addEventListener('click', () => {
      el.setAttribute('loading', '');
      void adminStore
        .runQuiet(async () => {
          const updated = await adminApi.publishArticle(el.dataset.publish);
          adminStore.patchArticle(updated);
        }, c.publishedToast)
        .catch(() => el.removeAttribute('loading'));
    });
  }

  for (const el of scope.querySelectorAll('[data-withdraw]')) {
    el.addEventListener('click', () => {
      el.setAttribute('loading', '');
      void adminStore
        .runQuiet(async () => {
          const updated = await adminApi.withdrawArticle(el.dataset.withdraw);
          adminStore.patchArticle(updated);
        }, c.withdrawnToast)
        .catch(() => el.removeAttribute('loading'));
    });
  }

  for (const el of scope.querySelectorAll('[data-feature]')) {
    el.addEventListener('click', () => {
      const setFeatured = el.dataset.val === '1';
      el.setAttribute('loading', '');
      void adminStore
        .runQuiet(async () => {
          const updated = await adminApi.setArticleFeatured(el.dataset.feature, setFeatured);
          adminStore.patchArticle(updated);
        }, setFeatured ? c.featuredToast : c.unfeaturedToast)
        .catch(() => el.removeAttribute('loading'));
    });
  }

  for (const el of scope.querySelectorAll('[data-push]')) {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = el.dataset.push;
      if (!id) return;
      openDispatchModal({ targetType: 'article', targetId: id });
    });
  }

  for (const el of scope.querySelectorAll('[data-del]')) {
    el.addEventListener('click', () => {
      void confirmDeleteArticle(el.dataset.del, el.dataset.title || '');
    });
  }

  for (const menu of scope.querySelectorAll('yukilog-action-menu[data-share]')) {
    menu.items = ARTICLE_SHARE_ITEMS;
    menu.addEventListener('click', (e) => e.stopPropagation());
    menu.addEventListener('select', async (e) => {
      const art = adminStore.articles.find((a) => a.id === menu.dataset.share);
      if (!art || art.status !== 'published' || !art.slug) return;
      menu.toggleAttribute('busy', true);
      try {
        await handleArticleShareAction(e.detail?.id, {
          article: enrichArticleForShare(art),
          site: adminStore.publicSite || adminStore.settings || {},
          onToast: showShareToast,
        });
      } finally {
        menu.removeAttribute('busy');
      }
    });
  }
}

export function patchArticleCardDom(card, art, sort) {
  const isPublished = art.status === 'published';
  card.classList.toggle('is-draft', !isPublished);

  const badgesHost = card.querySelector('.cover-badges');
  if (badgesHost) renderInto(badgesHost, renderCardBadges(art));

  const pubHost = card.querySelector('.cover-public-slot');
  if (pubHost) {
    renderInto(pubHost, renderCardPublicLink(art));
    for (const el of pubHost.querySelectorAll('[data-stop]')) {
      el.addEventListener('click', (e) => e.stopPropagation());
    }
  }

  const statsHost = card.querySelector('.card-stats-slot');
  if (statsHost) {
    statsHost.classList.toggle('is-hidden', !isPublished);
    renderInto(statsHost, renderCardStats(art, sort));
  }

  const timeEl = card.querySelector('.card-time');
  if (timeEl) {
    const info = articleTimeBadge(art, sort);
    timeEl.textContent = info.short;
    timeEl.setAttribute('data-tip', info.full);
  }

  const opsHost = card.querySelector('.card-ops');
  if (opsHost) {
    renderInto(opsHost, renderCardOps(art));
    bindArticleOpsEvents(opsHost);
  }
}
