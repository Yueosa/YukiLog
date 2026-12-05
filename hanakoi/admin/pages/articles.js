/**
 * 管理端文章列表页：<yukilog-admin-articles>
 * - 持久化双层控制舱（搜索 / 状态分段 / 分类·系列·标签三维度筛选 / 5 档排序 / 一键重置），输入与切筛选绝不丢焦；
 * - 3×3 视觉文章卡片展柜（封面自适应预览、状态与精选浮标、点击分类/系列/标签快捷反选、公开页直达、自定义确认弹窗）；
 * - 底部复用全站共享 <yukilog-pager> 毛玻璃弹簧滑块翻页。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const PAGE_SIZE = 9;
const NONE_SERIES = '__none__';

const sheet = await loadStyleSheet(new URL('./articles.css', import.meta.url));

function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

export class YukilogAdminArticles extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #status = 'all';
  #categoryId = '';
  #seriesId = '';
  #tagId = '';
  #sort = 'updated_desc';
  #query = '';
  #page = 1;
  #pendingDelete = null;

  onConnect() {
    adminStore.addEventListener(
      'change',
      () => {
        if (this.#mounted) {
          this.#syncControls();
          this.#renderContent(0);
        } else {
          this.requestRender();
        }
      },
      { signal: this.signal },
    );
  }

  #hasActiveFilters() {
    return Boolean(
      this.#query.trim() ||
        this.#status !== 'all' ||
        this.#categoryId ||
        this.#seriesId ||
        this.#tagId ||
        this.#sort !== 'updated_desc',
    );
  }

  #filteredSorted() {
    const q = this.#query.trim().toLowerCase();
    const list = adminStore.articles.filter((art) => {
      if (this.#status === 'published' && art.status !== 'published') return false;
      if (this.#status === 'draft' && art.status !== 'draft') return false;
      if (this.#status === 'featured' && !art.featured_at) return false;
      if (this.#categoryId && art.category_id !== this.#categoryId) return false;
      if (this.#seriesId === NONE_SERIES && art.series_id) return false;
      if (this.#seriesId && this.#seriesId !== NONE_SERIES && art.series_id !== this.#seriesId) return false;
      if (this.#tagId && !(art.tag_ids || []).includes(this.#tagId)) return false;
      if (q && !`${art.title} ${art.slug} ${art.summary || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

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
    const tagCounts = new Map();
    let noSeriesCount = 0;
    for (const art of all) {
      if (art.category_id) catCounts.set(art.category_id, (catCounts.get(art.category_id) || 0) + 1);
      if (art.series_id) seriesCounts.set(art.series_id, (seriesCounts.get(art.series_id) || 0) + 1);
      else noSeriesCount += 1;
      for (const tid of art.tag_ids || []) {
        tagCounts.set(tid, (tagCounts.get(tid) || 0) + 1);
      }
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

    const tagSel = this.$('#art-tag');
    if (tagSel) {
      tagSel.options = [
        { value: '', label: c.filterTagAll, meta: String(all.length) },
        ...adminStore.tags.map((t) => ({
          value: t.id,
          label: `#${t.name}`,
          meta: String(tagCounts.get(t.id) || 0),
        })),
      ];
      tagSel.value = this.#tagId;
    }

    const sortSel = this.$('#art-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'updated_desc', label: c.sortUpdatedDesc },
        { value: 'published_desc', label: c.sortPublishedDesc },
        { value: 'published_asc', label: c.sortPublishedAsc },
        { value: 'created_desc', label: c.sortCreatedDesc },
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
        ? { short: `${c.publishedLabel} ${formatDate(art.published_at)}`, full: `${c.publishedLabel}于 ${formatDate(art.published_at, { withTime: true })}` }
        : { short: c.draftUnpublished, full: `${c.updatedLabel}于 ${formatDate(art.updated_at, { withTime: true })}` };
    }
    if (this.#sort === 'created_desc') {
      return {
        short: `${c.createdLabel} ${formatDate(art.created_at)}`,
        full: `${c.createdLabel}于 ${formatDate(art.created_at, { withTime: true })}`,
      };
    }
    return {
      short: `${c.updatedLabel} ${formatDate(art.updated_at)}`,
      full: `${c.updatedLabel}于 ${formatDate(art.updated_at, { withTime: true })}`,
    };
  }

  #openDeleteModal(id, title) {
    this.#pendingDelete = { id, title };
    const modal = this.$('#art-delete-modal');
    const msg = this.$('#art-delete-msg');
    if (msg) msg.textContent = ADMIN_COPY.articles.deleteConfirm(title);
    if (modal) modal.open = true;
  }

  #renderContent(direction = 0) {
    const gridHost = this.$('#art-grid-host');
    const pagerHost = this.$('#art-pager-host');
    const countEl = this.$('#art-count');
    if (!gridHost || !pagerHost) return;

    const c = ADMIN_COPY.articles;
    const filtered = this.#filteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (this.#page > totalPages) this.#page = totalPages;

    if (countEl) {
      countEl.textContent = c.resultSummary(total, this.#page, totalPages);
    }

    const resetBtn = this.$('#art-reset');
    if (resetBtn) {
      resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
    }

    if (!total) {
      renderInto(
        gridHost,
        html`
          <div class="empty-box">
            <yukilog-empty text="${this.#hasActiveFilters() ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty>
            ${this.#hasActiveFilters()
              ? html`<yukilog-button size="sm" pill data-act="empty-reset">${c.resetFilters}</yukilog-button>`
              : ''}
          </div>
        `,
      );
      pagerHost.replaceChildren();
      gridHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      return;
    }

    const start = (this.#page - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);
    const catMap = new Map(adminStore.categories.map((item) => [item.id, item.name]));
    const seriesMap = new Map(adminStore.series.map((item) => [item.id, item.name]));
    const tagMap = new Map(adminStore.tags.map((item) => [item.id, item.name]));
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
            const tagList = (art.tag_ids || [])
              .map((tid) => ({ id: tid, name: tagMap.get(tid) }))
              .filter((t) => Boolean(t.name));
            const shownTags = tagList.slice(0, 3);
            const extraTagCount = Math.max(0, tagList.length - shownTags.length);
            const timeInfo = this.#timeBadge(art);
            const isPublished = art.status === 'published';

            return html`
              <article class="article-card ${isPublished ? '' : 'is-draft'}">
                <div class="card-cover" data-edit="${art.id}">
                  <div class="cover-media-clip">
                    <yukilog-cover
                      src="${coverUrl}"
                      alt="${art.title}"
                      ratio="16 / 10"
                      seed="${art.slug || art.id}"
                    ></yukilog-cover>
                    ${!coverUrl
                      ? html`<span class="cover-placeholder" aria-hidden="true">
                          <yukilog-icon name="article" size="22"></yukilog-icon>
                          <span>${c.noCover}</span>
                        </span>`
                      : ''}
                  </div>

                  <div class="cover-badges">
                    <span class="status-pill ${isPublished ? 'is-pub' : 'is-draft'}">
                      <span class="status-dot" aria-hidden="true"></span>
                      <span>${COMMON_COPY.status[art.status] || art.status}</span>
                    </span>
                    ${art.featured_at
                      ? html`<span class="status-pill is-featured">${c.filterFeatured}</span>`
                      : ''}
                  </div>

                  ${isPublished
                    ? html`<a
                        class="cover-public-link"
                        href="/articles/${art.slug}"
                        target="_blank"
                        rel="noopener"
                        data-tip="${c.viewPublic}"
                        data-stop
                        aria-label="${c.viewPublic}"
                      ><yukilog-icon name="arrow-up-right" size="15"></yukilog-icon></a>`
                    : ''}

                  ${seriesName
                    ? html`<button
                        class="cover-series-chip ${this.#seriesId === art.series_id ? 'is-active' : ''}"
                        type="button"
                        data-filter-series="${art.series_id}"
                        data-stop
                      >
                        <yukilog-icon name="series" size="12"></yukilog-icon>
                        <span>${seriesName}</span>
                      </button>`
                    : ''}
                </div>

                <div class="card-body">
                  <h3 class="card-title" data-edit="${art.id}">${art.title}</h3>
                  <p class="card-summary ${art.summary ? '' : 'is-slug'}">${art.summary || `/${art.slug}`}</p>

                  <div class="card-taxonomy">
                    <button
                      class="tax-chip is-cat ${this.#categoryId === art.category_id ? 'is-active' : ''}"
                      type="button"
                      data-filter-cat="${art.category_id}"
                    >${catName}</button>
                    ${shownTags.map(
                      (tag) => html`
                        <button
                          class="tax-chip is-tag ${this.#tagId === tag.id ? 'is-active' : ''}"
                          type="button"
                          data-filter-tag="${tag.id}"
                        >#${tag.name}</button>
                      `,
                    )}
                    ${extraTagCount ? html`<span class="tax-more">+${extraTagCount}</span>` : ''}
                  </div>
                </div>

                <footer class="card-foot">
                  <div class="card-time-row">
                    <span class="card-time" data-tip="${timeInfo.full}">${timeInfo.short}</span>
                    <span class="card-slug">/${art.slug}</span>
                  </div>

                  <div class="card-ops">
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
                        <yukilog-icon name="trash" size="15"></yukilog-icon>
                      </button>
                    </div>
                  </div>
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      pagerHost,
      totalPages > 1
        ? html`<yukilog-pager scope="admin-articles" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
        : '',
    );

    this.#bindGridEvents(gridHost, pagerHost);
    animateStagger(gridHost.querySelectorAll('.article-card'), { direction, stagger: 24, distance: 14, duration: 280 });
  }

  #bindGridEvents(gridHost, pagerHost) {
    const c = ADMIN_COPY.articles;

    for (const el of gridHost.querySelectorAll('[data-stop]')) {
      el.addEventListener('click', (e) => e.stopPropagation());
    }

    for (const el of gridHost.querySelectorAll('[data-edit]')) {
      el.addEventListener('click', () => navigateHash(`#/articles/${el.dataset.edit}`));
    }

    for (const el of gridHost.querySelectorAll('[data-filter-cat]')) {
      el.addEventListener('click', () => {
        const next = el.dataset.filterCat || '';
        this.#categoryId = this.#categoryId === next ? '' : next;
        this.#page = 1;
        this.#syncControls();
        this.#renderContent(0);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-filter-series]')) {
      el.addEventListener('click', () => {
        const next = el.dataset.filterSeries || '';
        this.#seriesId = this.#seriesId === next ? '' : next;
        this.#page = 1;
        this.#syncControls();
        this.#renderContent(0);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-filter-tag]')) {
      el.addEventListener('click', () => {
        const next = el.dataset.filterTag || '';
        this.#tagId = this.#tagId === next ? '' : next;
        this.#page = 1;
        this.#syncControls();
        this.#renderContent(0);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-publish]')) {
      el.addEventListener('click', () => {
        void adminStore.run(async () => {
          await adminApi.publishArticle(el.dataset.publish);
          await adminStore.refreshAll();
        }, c.publishedToast);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-withdraw]')) {
      el.addEventListener('click', () => {
        void adminStore.run(async () => {
          await adminApi.withdrawArticle(el.dataset.withdraw);
          await adminStore.refreshAll();
        }, c.withdrawnToast);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-feature]')) {
      el.addEventListener('click', () => {
        const setFeatured = el.dataset.val === '1';
        void adminStore.run(async () => {
          await adminApi.setArticleFeatured(el.dataset.feature, setFeatured);
          await adminStore.refreshAll();
        }, setFeatured ? c.featuredToast : c.unfeaturedToast);
      });
    }

    for (const el of gridHost.querySelectorAll('[data-del]')) {
      el.addEventListener('click', () => {
        this.#openDeleteModal(el.dataset.del, el.dataset.title || '');
      });
    }

    pagerHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      const next = Number(e.detail?.page) || 1;
      if (next === this.#page) return;
      const dir = next > this.#page ? 1 : -1;
      this.#page = next;
      this.#renderContent(dir);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  #resetFilters() {
    this.#query = '';
    this.#status = 'all';
    this.#categoryId = '';
    this.#seriesId = '';
    this.#tagId = '';
    this.#sort = 'updated_desc';
    this.#page = 1;
    this.#syncControls();
    this.#renderContent(0);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      <section class="toolbar-panel">
        <div class="toolbar-primary">
          <yukilog-input
            id="art-search"
            placeholder="${c.searchPlaceholder}"
            value="${this.#query}"
          ></yukilog-input>
          <yukilog-segmented
            id="art-status"
            value="${this.#status}"
            memory-key="admin:articles-status"
          ></yukilog-segmented>
          <yukilog-button class="btn-new" tone="ink" pill data-act="new">
            <yukilog-icon name="plus" size="15"></yukilog-icon>
            ${c.newArticle}
          </yukilog-button>
        </div>

        <div class="toolbar-filters">
          <div class="filter-selects">
            <yukilog-select id="art-cat" placeholder="${c.filterCategoryAll}"></yukilog-select>
            <yukilog-select id="art-series" placeholder="${c.filterSeriesAll}"></yukilog-select>
            <yukilog-select id="art-tag" placeholder="${c.filterTagAll}"></yukilog-select>
            <yukilog-select id="art-sort" placeholder="${c.sortUpdatedDesc}"></yukilog-select>
          </div>

          <div class="toolbar-meta">
            <span class="result-count" id="art-count"></span>
            <button class="reset-chip is-hidden" id="art-reset" type="button">
              <yukilog-icon name="close" size="12"></yukilog-icon>
              <span>${c.resetFilters}</span>
            </button>
          </div>
        </div>
      </section>

      <div id="art-grid-host"></div>
      <div class="pager-wrap" id="art-pager-host"></div>

      <yukilog-modal id="art-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="art-delete-msg"></p>
        <div slot="footer" class="modal-ops">
          <yukilog-button tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncControls();
    this.#renderContent(0);

    this.$('#art-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#renderContent(0);
      },
      { signal: this.signal },
    );

    this.$('#art-status')?.addEventListener(
      'change',
      (e) => {
        this.#status = e.detail?.value || 'all';
        this.#page = 1;
        this.#renderContent(0);
      },
      { signal: this.signal },
    );

    this.$('#art-cat')?.addEventListener(
      'change',
      (e) => {
        this.#categoryId = e.detail?.value || '';
        this.#page = 1;
        this.#renderContent(0);
      },
      { signal: this.signal },
    );

    this.$('#art-series')?.addEventListener(
      'change',
      (e) => {
        this.#seriesId = e.detail?.value || '';
        this.#page = 1;
        this.#renderContent(0);
      },
      { signal: this.signal },
    );

    this.$('#art-tag')?.addEventListener(
      'change',
      (e) => {
        this.#tagId = e.detail?.value || '';
        this.#page = 1;
        this.#renderContent(0);
      },
      { signal: this.signal },
    );

    this.$('#art-sort')?.addEventListener(
      'change',
      (e) => {
        this.#sort = e.detail?.value || 'updated_desc';
        this.#page = 1;
        this.#renderContent(0);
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
        void adminStore.run(async () => {
          await adminApi.deleteArticle(target.id);
          await adminStore.refreshAll();
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-articles', YukilogAdminArticles);
