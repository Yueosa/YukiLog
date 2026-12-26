/**
 * 管理端系列列表页：<yukilog-admin-series>
 * - 单栏紧凑控制条（搜索 / 精选分段 / 排序 / 重置 / 新建系列），持久化不丢焦；
 * - 全分辨率自适应弹性展柜（按视口高度动态计算每页个数 + 4/3/2/1 响应式列数 + 吸底分页，支持键盘 ←/→ 翻页）；
 * - 切换精选走单卡原地 DOM 更新，点击进入独立编辑与可视化分章编排工作台（#/series/:id）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const QUERY_DEFAULTS = Object.freeze({
  filter: 'all',
  sort: 'count_desc',
  q: '',
  page: 1,
});
const VALID_FILTER = new Set(['all', 'featured', 'normal']);
const VALID_SORT = new Set(['count_desc', 'name_asc', 'featured_first']);

const sheet = await loadStyleSheet(new URL('./series.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export class YukilogAdminSeries extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #filter = 'all'; // all | featured | normal
  #sort = 'count_desc'; // count_desc | name_asc | featured_first
  #query = '';
  #page = 1;
  #pageSize = 9;
  #pageFit = null;
  #fitReady = false;
  #pinnedPage = 0;
  #totalPages = 1;
  #pendingDelete = null;

  #applyParams(params, { pinPage = false } = {}) {
    const rawFilter = params.get('filter') || '';
    const nextFilter = VALID_FILTER.has(rawFilter) ? rawFilter : QUERY_DEFAULTS.filter;
    const rawSort = params.get('sort') || '';
    const nextSort = VALID_SORT.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const changed =
      nextFilter !== this.#filter ||
      nextSort !== this.#sort ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;

    this.#filter = nextFilter;
    this.#sort = nextSort;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#pinnedPage = pinPage && nextPage > 1 ? nextPage : 0;
    return changed;
  }

  #syncHash() {
    writeHashParams(
      '#/series',
      {
        filter: this.#filter,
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
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'series-patch') {
          this.#handleSeriesPatch(event.detail.series);
          return;
        }
        this.#syncControls();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#series-delete-modal')?.open) return;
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

  #matchesFilters(s) {
    if (this.#filter === 'featured' && !s.featured) return false;
    if (this.#filter === 'normal' && s.featured) return false;
    const q = this.#query.trim().toLowerCase();
    if (q && !`${s.name} ${s.slug} ${s.description || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }

  #hasActiveFilters() {
    return Boolean(this.#query.trim() || this.#filter !== 'all' || this.#sort !== 'count_desc');
  }

  #filteredSorted() {
    const list = adminStore.series.filter((s) => this.#matchesFilters(s));
    const sorted = [...list];
    switch (this.#sort) {
      case 'name_asc':
        sorted.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
        break;
      case 'featured_first':
        sorted.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.chapter_count || 0) - (a.chapter_count || 0));
        break;
      case 'count_desc':
      default:
        sorted.sort((a, b) => (b.chapter_count || 0) - (a.chapter_count || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
        break;
    }
    return sorted;
  }

  #handleSeriesPatch(s) {
    this.#syncControls();
    const card = this.$(`article.series-card[data-series-id="${s.id}"]`);
    if (card && this.#matchesFilters(s)) {
      this.#patchCardDom(card, s);
      return;
    }
    this.#renderContent(0, false);
  }

  #renderCardBadges(s) {
    const c = ADMIN_COPY.series;
    return html`
      <span class="meta-pill">${c.chapterCount(s.chapter_count ?? 0)}</span>
      ${s.featured ? html`<span class="meta-pill is-featured">${c.filterFeatured}</span>` : ''}
    `;
  }

  #renderCardOps(s) {
    const c = ADMIN_COPY.series;
    return html`
      <yukilog-button size="sm" tone="secondary" data-open="${s.id}">
        ${c.manageChapters}
      </yukilog-button>
      <div class="card-ops-right">
        <yukilog-button
          size="sm"
          tone="${s.featured ? 'primary' : 'ghost'}"
          data-feature="${s.id}"
          data-val="${s.featured ? '0' : '1'}"
        >
          ${s.featured ? c.unfeature : c.feature}
        </yukilog-button>
        <button
          class="icon-del-btn"
          type="button"
          data-del="${s.id}"
          data-name="${s.name}"
          data-tip="${COMMON_COPY.actions.delete}"
          aria-label="${COMMON_COPY.actions.delete}"
        >
          <yukilog-icon name="trash" size="14"></yukilog-icon>
        </button>
      </div>
    `;
  }

  #patchCardDom(card, s) {
    const badges = card.querySelector('.cover-badges');
    if (badges) renderInto(badges, this.#renderCardBadges(s));

    const ops = card.querySelector('.card-ops');
    if (ops) {
      renderInto(ops, this.#renderCardOps(s));
      this.#bindOpsEvents(ops);
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.series;
    const all = adminStore.series;

    const seg = this.$('#series-filter');
    if (seg) {
      const featuredCount = all.filter((s) => Boolean(s.featured)).length;
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'featured', label: c.filterFeatured, count: featuredCount },
        { value: 'normal', label: c.filterNormal, count: all.length - featuredCount },
      ];
      seg.value = this.#filter;
    }

    const sortSel = this.$('#series-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'count_desc', label: c.sortCountDesc },
        { value: 'featured_first', label: c.sortFeaturedFirst },
        { value: 'name_asc', label: c.sortNameAsc },
      ];
      sortSel.value = this.#sort;
    }

    const search = this.$('#series-search');
    if (search && search.value !== this.#query) search.value = this.#query;

    const resetBtn = this.$('#series-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
  }

  #openDeleteModal(id, name) {
    this.#pendingDelete = { id, name };
    const modal = this.$('#series-delete-modal');
    const msg = this.$('#series-delete-msg');
    if (msg) msg.textContent = ADMIN_COPY.series.deleteConfirm(name);
    if (modal) modal.open = true;
  }

  #bindOpsEvents(scope) {
    const c = ADMIN_COPY.series;

    for (const el of scope.querySelectorAll('[data-open]')) {
      el.addEventListener('click', () => navigateHash(`#/series/${el.dataset.open}`));
    }

    for (const el of scope.querySelectorAll('[data-feature]')) {
      el.addEventListener('click', () => {
        const s = adminStore.series.find((item) => item.id === el.dataset.feature);
        if (!s) return;
        const nextFeatured = el.dataset.val === '1';
        el.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.updateSeries(s.id, {
              name: s.name,
              slug: s.slug,
              description: s.description || null,
              cover_media_id: s.cover_media_id || null,
              featured: nextFeatured,
            });
            adminStore.patchSeries(updated);
          }, nextFeatured ? c.featuredToast : c.unfeaturedToast)
          .catch(() => el.removeAttribute('loading'));
      });
    }

    for (const el of scope.querySelectorAll('[data-del]')) {
      el.addEventListener('click', () => {
        this.#openDeleteModal(el.dataset.del, el.dataset.name || '');
      });
    }
  }

  #renderContent(direction = 0, animate = true) {
    const gridHost = this.$('#series-grid-host');
    const footHost = this.$('#series-foot-host');
    if (!gridHost || !footHost) return;

    const c = ADMIN_COPY.series;
    const filtered = this.#filteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#fitReady && !this.#pinnedPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    const resetBtn = this.$('#series-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());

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
              : html`<yukilog-button tone="ink" size="sm" pill data-act="empty-new">
                  <yukilog-icon name="plus" size="14"></yukilog-icon>
                  ${c.newSeries}
                </yukilog-button>`}
          </yukilog-empty>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      gridHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      gridHost.querySelector('[data-act="empty-new"]')?.addEventListener('click', () => navigateHash('#/series/new'));
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));

    renderInto(
      gridHost,
      html`
        <div class="card-grid">
          ${pageItems.map((s) => {
            const media = s.cover_media_id ? mediaMap.get(s.cover_media_id) : null;
            const coverUrl = media ? (media.card_url || media.url || '') : '';
            return html`
              <article class="series-card" data-series-id="${s.id}">
                <div class="card-cover" data-open="${s.id}">
                  <div class="cover-media-clip">
                    <yukilog-cover
                      fill
                      src="${coverUrl}"
                      alt="${s.name}"
                      ratio="16 / 10"
                      seed="${s.slug || s.id}"
                    ></yukilog-cover>
                    ${!coverUrl
                      ? html`<span class="cover-placeholder" aria-hidden="true">
                          <yukilog-icon name="series" size="20"></yukilog-icon>
                          <span>${c.noCover}</span>
                        </span>`
                      : ''}
                  </div>

                  <div class="cover-badges">${this.#renderCardBadges(s)}</div>

                  <a
                    class="cover-public-link"
                    href="/series/${s.slug}"
                    target="_blank"
                    rel="noopener"
                    data-tip="${c.viewPublic}"
                    data-tip-pos="bottom"
                    data-stop
                    aria-label="${c.viewPublic}"
                  >
                    <yukilog-icon name="arrow-up-right" size="14"></yukilog-icon>
                  </a>
                </div>

                <div class="card-body">
                  <h3 class="card-title" data-open="${s.id}">${s.name}</h3>
                  <p class="card-desc ${s.description ? '' : 'is-empty'}">${s.description || c.noDesc}</p>
                  <div class="card-slug">/series/${s.slug}</div>
                </div>

                <footer class="card-foot">
                  <div class="card-ops">${this.#renderCardOps(s)}</div>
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
          ? html`<yukilog-pager scope="admin-series" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const el of gridHost.querySelectorAll('[data-stop]')) {
      el.addEventListener('click', (e) => e.stopPropagation());
    }
    for (const el of gridHost.querySelectorAll('.card-cover[data-open], .card-title[data-open]')) {
      el.addEventListener('click', () => navigateHash(`#/series/${el.dataset.open}`));
    }
    for (const ops of gridHost.querySelectorAll('.card-ops')) {
      this.#bindOpsEvents(ops);
    }
    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(gridHost.querySelectorAll('.series-card'), { direction, stagger: 22, distance: 12, duration: 240 });
    }
  }

  #resetFilters() {
    this.#pinnedPage = 0;
    this.#query = '';
    this.#filter = 'all';
    this.#sort = 'count_desc';
    this.#page = 1;
    this.#syncHash();
    this.#syncControls();
    this.#renderContent(0, true);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.series;

    return html`
      <section class="toolbar-row">
        <yukilog-input
          class="ctrl-search"
          id="series-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>

        <yukilog-segmented
          class="ctrl-filter"
          id="series-filter"
          value="${this.#filter}"
          memory-key="admin:series-filter"
        ></yukilog-segmented>

        <yukilog-select
          class="ctrl-sort"
          id="series-sort"
          placeholder="${c.sortCountDesc}"
        ></yukilog-select>

        <div class="ctrl-right">
          <button
            class="reset-icon-btn is-hidden"
            id="series-reset"
            type="button"
            data-tip="${c.resetFilters}"
            data-tip-pos="bottom"
            aria-label="${c.resetFilters}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
          <yukilog-button tone="ink" pill data-act="new">
            <yukilog-icon name="plus" size="14"></yukilog-icon>
            ${c.newSeries}
          </yukilog-button>
        </div>
      </section>

      <div class="stage-host" id="series-grid-host"></div>
      <footer class="showcase-foot" id="series-foot-host"></footer>

      <yukilog-modal id="series-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="series-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncControls();

    this.#fitReady = false;
    this.#pageFit = observePageFit(
      this.$('#series-grid-host'),
      {
        getColumns: () => {
          const w = window.innerWidth;
          return w >= 1440 ? 4 : w >= 900 ? 3 : w >= 580 ? 2 : 1;
        },
        rowHeight: 310,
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

    this.$('#series-search')?.addEventListener(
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

    this.$('#series-filter')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#filter = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#series-sort')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#sort = e.detail?.value || 'count_desc';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#series-reset')?.addEventListener('click', () => this.#resetFilters(), { signal: this.signal });
    this.$('[data-act="new"]')?.addEventListener('click', () => navigateHash('#/series/new'), { signal: this.signal });

    const modal = this.$('#series-delete-modal');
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
          await adminApi.deleteSeries(target.id);
          adminStore.removeSeries(target.id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-series', YukilogAdminSeries);
