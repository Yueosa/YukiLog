/**
 * 管理端文章列表页：<yukilog-admin-articles>
 * - 单栏紧凑控制条（搜索 / 状态分段 / 分类 / 系列 / 排序 / 重置 / 写新文章），持久化不丢焦；
 * - 全分辨率自适应弹性展柜（按视口高度动态计算每页篇数 + 4/3/2/1 响应式列数 + 吸底分页，支持键盘 ←/→ 翻页）；
 * - 精选/发布/撤回走单卡原地 DOM 更新，绝不触发整页重绘与封面闪烁。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../shared/core/yukilog-share.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const NONE_SERIES = '__none__';
const QUERY_DEFAULTS = Object.freeze({
  status: 'all',
  cat: '',
  series: '',
  sort: 'updated_desc',
  q: '',
  page: 1,
});
const VALID_STATUS = new Set(['all', 'published', 'draft', 'featured']);
const VALID_SORT = new Set([
  'updated_desc',
  'published_desc',
  'published_asc',
  'created_desc',
  'views_desc',
  'likes_desc',
  'title_asc',
]);

const sheet = await loadStyleSheet(new URL('./articles.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

function enrichArticleForShare(art) {
  const media = art.cover_media_id
    ? adminStore.media.find((m) => m.id === art.cover_media_id)
    : null;
  const coverUrl = media ? (media.card_url || media.url || '') : '';
  const categoryName = art.category_id
    ? adminStore.categories.find((cat) => cat.id === art.category_id)?.name || ''
    : '';
  const seriesName = art.series_id
    ? adminStore.series.find((s) => s.id === art.series_id)?.name || ''
    : '';
  const tagMap = new Map(adminStore.tags.map((t) => [t.id, t.name]));
  const tagNames = (art.tag_ids || []).map((id) => tagMap.get(id)).filter(Boolean);
  return {
    ...art,
    coverUrl,
    categoryName,
    seriesName,
    tagNames,
  };
}

export class YukilogAdminArticles extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #status = 'all';
  #categoryId = '';
  #seriesId = '';
  #sort = 'updated_desc';
  #query = '';
  #page = 1;
  #pageSize = 9;
  #pageFit = null;
  #fitReady = false;
  #pinnedPage = 0;
  #totalPages = 1;
  #pendingDelete = null;
  #lastVersion = -1;

  #applyParams(params, { pinPage = false } = {}) {
    const rawStatus = params.get('status') || '';
    const nextStatus = VALID_STATUS.has(rawStatus) ? rawStatus : QUERY_DEFAULTS.status;
    const nextCat = params.get('cat') || QUERY_DEFAULTS.cat;
    const nextSeries = params.get('series') || QUERY_DEFAULTS.series;
    const rawSort = params.get('sort') || '';
    const nextSort = VALID_SORT.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const changed =
      nextStatus !== this.#status ||
      nextCat !== this.#categoryId ||
      nextSeries !== this.#seriesId ||
      nextSort !== this.#sort ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;

    this.#status = nextStatus;
    this.#categoryId = nextCat;
    this.#seriesId = nextSeries;
    this.#sort = nextSort;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#pinnedPage = pinPage && nextPage > 1 ? nextPage : 0;
    return changed;
  }

  #syncHash() {
    writeHashParams(
      '#/articles',
      {
        status: this.#status,
        cat: this.#categoryId,
        series: this.#seriesId,
        sort: this.#sort,
        q: this.#query,
        page: this.#page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const changed = this.#applyParams(params);
    if (!changed || !this.#mounted) return;
    this.#syncControls();
    this.#renderContent(0, true);
  }

  onConnect() {
    this.#applyParams(readHashParams(), { pinPage: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'article-patch') {
          this.#handleArticlePatch(event.detail.article);
          return;
        }
        if (kind === 'article-remove') {
          this.#syncControls();
          this.#renderContent(0, false);
          return;
        }
        if (this.#lastVersion !== adminStore.articlesVersion) {
          this.#syncControls();
          this.#renderContent(0, false);
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const modal = this.$('#art-delete-modal');
        if (modal?.open) return;
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          e.preventDefault();
          this.#goPage(this.#page - 1);
        } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
          e.preventDefault();
          this.#goPage(this.#page + 1);
        }
      },
      { signal: this.signal },
    );
  }

  #goPage(next) {
    this.#pinnedPage = 0;
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderContent(dir, true);
  }

  #matchesFilters(art) {
    if (this.#status === 'published' && art.status !== 'published') return false;
    if (this.#status === 'draft' && art.status !== 'draft') return false;
    if (this.#status === 'featured' && !art.featured_at) return false;
    if (this.#categoryId && art.category_id !== this.#categoryId) return false;
    if (this.#seriesId === NONE_SERIES && art.series_id) return false;
    if (this.#seriesId && this.#seriesId !== NONE_SERIES && art.series_id !== this.#seriesId) return false;
    const q = this.#query.trim().toLowerCase();
    if (q && !`${art.title} ${art.slug} ${art.summary || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }

  #hasActiveFilters() {
    return Boolean(
      this.#query.trim() ||
        this.#status !== 'all' ||
        this.#categoryId ||
        this.#seriesId ||
        this.#sort !== 'updated_desc',
    );
  }

  #filteredSorted() {
    const list = adminStore.articles.filter((art) => this.#matchesFilters(art));
    const sorted = [...list];
    switch (this.#sort) {
      case 'published_desc':
        sorted.sort((a, b) => (tsOf(b.published_at) || tsOf(b.updated_at)) - (tsOf(a.published_at) || tsOf(a.updated_at)));
        break;
      case 'published_asc':
        sorted.sort((a, b) => (tsOf(a.published_at) || tsOf(a.created_at)) - (tsOf(b.published_at) || tsOf(b.created_at)));
        break;
      case 'created_desc':
        sorted.sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
        break;
      case 'views_desc':
        sorted.sort(
          (a, b) => (Number(b.view_count) || 0) - (Number(a.view_count) || 0) || tsOf(b.updated_at) - tsOf(a.updated_at),
        );
        break;
      case 'likes_desc':
        sorted.sort(
          (a, b) => (Number(b.like_count) || 0) - (Number(a.like_count) || 0) || tsOf(b.updated_at) - tsOf(a.updated_at),
        );
        break;
      case 'title_asc':
        sorted.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN'));
        break;
      case 'updated_desc':
      default:
        sorted.sort((a, b) => tsOf(b.updated_at) - tsOf(a.updated_at));
        break;
    }
    return sorted;
  }

  #handleArticlePatch(art) {
    this.#lastVersion = adminStore.articlesVersion;
    this.#syncControls();
    const card = this.$(`article.article-card[data-art-id="${art.id}"]`);
    if (card && this.#matchesFilters(art)) {
      this.#patchCardDom(card, art);
      return;
    }
    this.#renderContent(0, false);
  }

  #renderCardBadges(art) {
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

  #renderCardPublicLink(art) {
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

  #renderCardStats(art) {
    if (art.status !== 'published') return '';
    const c = ADMIN_COPY.articles;
    const viewsText = c.viewsMeta(Number(art.view_count) || 0);
    const likesText = c.likesMeta(Number(art.like_count) || 0);
    const isViewsSort = this.#sort === 'views_desc';
    const isLikesSort = this.#sort === 'likes_desc';
    return html`
      <span class="card-stats" data-tip="${viewsText} · ${likesText}">
        <span class="card-stat ${isViewsSort ? 'is-emphasis-view' : ''}">${viewsText}</span>
        <span class="card-stat-sep" aria-hidden="true">·</span>
        <span class="card-stat ${isLikesSort ? 'is-emphasis-like' : ''}">${likesText}</span>
      </span>
    `;
  }

  #renderCardOps(art) {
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

  #patchCardDom(card, art) {
    const isPublished = art.status === 'published';
    card.classList.toggle('is-draft', !isPublished);

    const badgesHost = card.querySelector('.cover-badges');
    if (badgesHost) renderInto(badgesHost, this.#renderCardBadges(art));

    const pubHost = card.querySelector('.cover-public-slot');
    if (pubHost) {
      renderInto(pubHost, this.#renderCardPublicLink(art));
      for (const el of pubHost.querySelectorAll('[data-stop]')) {
        el.addEventListener('click', (e) => e.stopPropagation());
      }
    }

    const statsHost = card.querySelector('.card-stats-slot');
    if (statsHost) {
      statsHost.classList.toggle('is-hidden', !isPublished);
      renderInto(statsHost, this.#renderCardStats(art));
    }

    const timeEl = card.querySelector('.card-time');
    if (timeEl) {
      const info = this.#timeBadge(art);
      timeEl.textContent = info.short;
      timeEl.setAttribute('data-tip', info.full);
    }

    const opsHost = card.querySelector('.card-ops');
    if (opsHost) {
      renderInto(opsHost, this.#renderCardOps(art));
      this.#bindOpsEvents(opsHost);
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.articles;
    const all = adminStore.articles;

    const seg = this.$('#art-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'published', label: c.filterPublished, count: all.filter((a) => a.status === 'published').length },
        { value: 'draft', label: c.filterDraft, count: all.filter((a) => a.status === 'draft').length },
        { value: 'featured', label: c.filterFeatured, count: all.filter((a) => Boolean(a.featured_at)).length },
      ];
      seg.value = this.#status;
    }

    const catCounts = new Map();
    const seriesCounts = new Map();
    let noSeriesCount = 0;
    for (const art of all) {
      if (art.category_id) catCounts.set(art.category_id, (catCounts.get(art.category_id) || 0) + 1);
      if (art.series_id) seriesCounts.set(art.series_id, (seriesCounts.get(art.series_id) || 0) + 1);
      else noSeriesCount += 1;
    }

    const catSel = this.$('#art-cat');
    if (catSel) {
      catSel.options = [
        { value: '', label: c.filterCategoryAll, meta: String(all.length) },
        ...adminStore.categories.map((cat) => ({
          value: cat.id,
          label: cat.name,
          meta: String(catCounts.get(cat.id) || 0),
        })),
      ];
      catSel.value = this.#categoryId;
    }

    const seriesSel = this.$('#art-series');
    if (seriesSel) {
      seriesSel.options = [
        { value: '', label: c.filterSeriesAll, meta: String(all.length) },
        { value: NONE_SERIES, label: c.filterSeriesNone, meta: String(noSeriesCount) },
        ...adminStore.series.map((s) => ({
          value: s.id,
          label: s.name,
          meta: String(seriesCounts.get(s.id) || 0),
        })),
      ];
      seriesSel.value = this.#seriesId;
    }

    const sortSel = this.$('#art-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'updated_desc', label: c.sortUpdatedDesc },
        { value: 'published_desc', label: c.sortPublishedDesc },
        { value: 'published_asc', label: c.sortPublishedAsc },
        { value: 'created_desc', label: c.sortCreatedDesc },
        { value: 'views_desc', label: c.sortViewsDesc },
        { value: 'likes_desc', label: c.sortLikesDesc },
        { value: 'title_asc', label: c.sortTitleAsc },
      ];
      sortSel.value = this.#sort;
    }

    const searchInput = this.$('#art-search');
    if (searchInput && searchInput.value !== this.#query) {
      searchInput.value = this.#query;
    }

    const resetBtn = this.$('#art-reset');
    if (resetBtn) {
      resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
    }
  }

  #timeBadge(art) {
    const c = ADMIN_COPY.articles;
    if (this.#sort === 'published_desc' || this.#sort === 'published_asc') {
      return art.published_at
        ? { short: `${c.publishedLabel} ${formatDate(art.published_at)}`, full: c.timeAt(c.publishedLabel, formatDate(art.published_at, { withTime: true })) }
        : { short: c.draftUnpublished, full: c.timeAt(c.updatedLabel, formatDate(art.updated_at, { withTime: true })) };
    }
    if (this.#sort === 'created_desc') {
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

  #openDeleteModal(id, title) {
    this.#pendingDelete = { id, title };
    const modal = this.$('#art-delete-modal');
    const msg = this.$('#art-delete-msg');
    if (msg) msg.textContent = ADMIN_COPY.articles.deleteConfirm(title);
    if (modal) modal.open = true;
  }

  #renderContent(direction = 0, animate = true) {
    this.#lastVersion = adminStore.articlesVersion;
    const gridHost = this.$('#art-grid-host');
    const footHost = this.$('#art-foot-host');
    if (!gridHost || !footHost) return;

    const c = ADMIN_COPY.articles;
    const filtered = this.#filteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#fitReady && !this.#pinnedPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    const resetBtn = this.$('#art-reset');
    if (resetBtn) {
      resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
    }

    if (!total) {
      renderInto(
        gridHost,
        html`
          <yukilog-empty
            class="stage-empty"
            variant="surface"
            text="${this.#hasActiveFilters() ? c.emptyFiltered : COMMON_COPY.status.empty}"
          >
            ${this.#hasActiveFilters()
              ? html`<yukilog-button size="sm" pill data-act="empty-reset">${c.resetFilters}</yukilog-button>`
              : ''}
          </yukilog-empty>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      gridHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);
    const catMap = new Map(adminStore.categories.map((item) => [item.id, item.name]));
    const seriesMap = new Map(adminStore.series.map((item) => [item.id, item.name]));
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));

    renderInto(
      gridHost,
      html`
        <div class="card-grid">
          ${pageItems.map((art) => {
            const media = art.cover_media_id ? mediaMap.get(art.cover_media_id) : null;
            const coverUrl = media ? (media.card_url || media.url || '') : '';
            const catName = catMap.get(art.category_id) || c.uncategorized;
            const seriesName = art.series_id ? seriesMap.get(art.series_id) || '' : '';
            const timeInfo = this.#timeBadge(art);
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

                  <div class="cover-badges">${this.#renderCardBadges(art)}</div>
                  <div class="cover-public-slot">${this.#renderCardPublicLink(art)}</div>

                  ${seriesName
                    ? html`<button
                        class="cover-series-chip ${this.#seriesId === art.series_id ? 'is-active' : ''}"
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
                      class="cat-chip ${this.#categoryId === art.category_id ? 'is-active' : ''}"
                      type="button"
                      data-filter-cat="${art.category_id}"
                    >${catName}</button>
                    <div class="card-meta-right">
                      <span class="card-stats-slot ${isPublished ? '' : 'is-hidden'}">${this.#renderCardStats(art)}</span>
                      <span class="card-time" data-tip="${timeInfo.full}">${timeInfo.short}</span>
                    </div>
                  </div>
                </div>

                <footer class="card-foot">
                  <div class="card-ops">${this.#renderCardOps(art)}</div>
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-articles" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    this.#bindGridEvents(gridHost, footHost);
    if (animate) {
      animateStagger(gridHost.querySelectorAll('.article-card'), { direction, stagger: 20, distance: 12, duration: 240 });
    }
  }

  #bindOpsEvents(scope) {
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
        this.#openDeleteModal(el.dataset.del, el.dataset.title || '');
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

  #bindGridEvents(gridHost, footHost) {
    for (const el of gridHost.querySelectorAll('[data-stop]')) {
      el.addEventListener('click', (e) => e.stopPropagation());
    }

    for (const el of gridHost.querySelectorAll('.card-cover[data-edit], .card-title[data-edit]')) {
      el.addEventListener('click', () => navigateHash(`#/articles/${el.dataset.edit}`));
    }

    for (const el of gridHost.querySelectorAll('[data-filter-cat]')) {
      el.addEventListener('click', () => {
        const next = el.dataset.filterCat || '';
        this.#pinnedPage = 0;
        this.#categoryId = this.#categoryId === next ? '' : next;
        this.#page = 1;
        this.#syncHash();
        this.#syncControls();
        this.#renderContent(0, true);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-filter-series]')) {
      el.addEventListener('click', () => {
        const next = el.dataset.filterSeries || '';
        this.#pinnedPage = 0;
        this.#seriesId = this.#seriesId === next ? '' : next;
        this.#page = 1;
        this.#syncHash();
        this.#syncControls();
        this.#renderContent(0, true);
      });
    }

    for (const ops of gridHost.querySelectorAll('.card-ops')) {
      this.#bindOpsEvents(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      const next = Number(e.detail?.page) || 1;
      this.#goPage(next);
    });
  }

  #resetFilters() {
    this.#pinnedPage = 0;
    this.#query = '';
    this.#status = 'all';
    this.#categoryId = '';
    this.#seriesId = '';
    this.#sort = 'updated_desc';
    this.#page = 1;
    this.#syncHash();
    this.#syncControls();
    this.#renderContent(0, true);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      <section class="toolbar-row">
        <yukilog-input
          class="ctrl-search"
          id="art-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>

        <yukilog-segmented
          class="ctrl-status"
          id="art-status"
          value="${this.#status}"
          memory-key="admin:articles-status"
        ></yukilog-segmented>

        <div class="ctrl-selects">
          <yukilog-select id="art-cat" placeholder="${c.filterCategoryAll}"></yukilog-select>
          <yukilog-select id="art-series" placeholder="${c.filterSeriesAll}"></yukilog-select>
          <yukilog-select id="art-sort" placeholder="${c.sortUpdatedDesc}"></yukilog-select>
        </div>

        <div class="ctrl-right">
          <button
            class="reset-icon-btn is-hidden"
            id="art-reset"
            type="button"
            data-tip="${c.resetFilters}"
            data-tip-pos="bottom"
            aria-label="${c.resetFilters}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
          <yukilog-button tone="ink" pill data-act="new">
            <yukilog-icon name="plus" size="14"></yukilog-icon>
            ${c.newArticle}
          </yukilog-button>
        </div>
      </section>

      <div class="stage-host" id="art-grid-host"></div>
      <footer class="showcase-foot" id="art-foot-host"></footer>

      <yukilog-modal id="art-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="art-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncControls();

    this.#fitReady = false;
    this.#pageFit = observePageFit(
      this.$('#art-grid-host'),
      {
        getColumns: () => {
          const w = window.innerWidth;
          return w >= 1440 ? 4 : w >= 900 ? 3 : w >= 580 ? 2 : 1;
        },
        rowHeight: 332,
        rowGap: 14,
        footReserve: 80,
        minRows: 2,
        min: 4,
        max: 24,
        fallback: 9,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#pageSize) return;
        if (!this.#fitReady) {
          this.#pageSize = nextSize;
          return;
        }
        if (this.#pinnedPage > 0) {
          this.#pageSize = nextSize;
          this.#page = this.#pinnedPage;
          this.#pinnedPage = 0;
        } else {
          const anchor = (this.#page - 1) * this.#pageSize;
          this.#pageSize = nextSize;
          this.#page = Math.floor(anchor / nextSize) + 1;
          this.#syncHash();
        }
        this.#renderContent(0, false);
      },
    );
    this.#pageFit.measure();
    this.#fitReady = true;
    requestAnimationFrame(() => {
      this.#pinnedPage = 0;
    });
    this.#renderContent(0, true);

    this.$('#art-search')?.addEventListener(
      'input',
      (e) => {
        this.#pinnedPage = 0;
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    this.$('#art-status')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#status = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#art-cat')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#categoryId = e.detail?.value || '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#art-series')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#seriesId = e.detail?.value || '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#art-sort')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#sort = e.detail?.value || 'updated_desc';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#art-reset')?.addEventListener('click', () => this.#resetFilters(), { signal: this.signal });
    this.$('[data-act="new"]')?.addEventListener('click', () => navigateHash('#/articles/new'), { signal: this.signal });

    const modal = this.$('#art-delete-modal');
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDelete = null;
        if (modal) modal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const target = this.#pendingDelete;
        this.#pendingDelete = null;
        if (modal) modal.open = false;
        if (!target) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteArticle(target.id);
          adminStore.removeArticle(target.id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-articles', YukilogAdminArticles);
