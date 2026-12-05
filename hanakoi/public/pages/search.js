/**
 * 公开站搜索工作台：<yukilog-page-search>
 * - 范围：全部 / 文章 / 系列 / 动态（严格排除评论与友链，保护第三方隐私）；
 * - 支持多词空格检索、分类/标签/系列复合筛选、轻量双端年月滑块、相关度/最新/最热排序；
 * - 持久化外壳 + 局部 renderInto，输入、切换 Tab、拖动时间滑块绝不丢焦或抖动；
 * - 展示命中片段并携带精准定位参数 (?hl=...#heading-id)，落地直达命中文本位置。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { highlightTermsHtml } from '../../shared/core/highlight.js';
import { animateStagger, syncPillThumb } from '../../shared/core/motion.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./search.css', import.meta.url));

const SCOPES = ['all', 'articles', 'series', 'dynamics'];
const SORTS = ['relevance', 'recent', 'popular'];

function fmtMonth(ym) {
  return ym ? ym.replace('-', '.') : '';
}

export class YukilogPageSearch extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #q = '';
  #scope = 'all';
  #sort = 'relevance';
  #category = '';
  #tag = '';
  #series = '';
  #from = '';
  #to = '';
  #page = 1;

  #facets = { categories: [], tags: [], series: [], months: [] };
  #filtersOpen = false;
  #loading = false;
  #result = null;
  #debounceTimer = null;
  #reqSeq = 0;

  onConnect() {
    this.#readUrlParams();
    window.addEventListener(
      'yukilog:focus-search',
      () => {
        const input = this.$('#search-input');
        input?.focus();
        input?.select();
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'popstate',
      () => {
        if (window.location.pathname !== '/search') return;
        this.#readUrlParams();
        this.#syncInputDom();
        this.#renderControlBar();
        this.#renderFilterDrawer();
        void this.#runSearch({ syncUrl: false });
      },
      { signal: this.signal },
    );

    void this.#loadFacets();
    if (this.#hasActiveSearch()) {
      void this.#runSearch({ syncUrl: false });
    }
  }

  onDisconnect() {
    clearTimeout(this.#debounceTimer);
  }

  #readUrlParams() {
    const q = parseQuery();
    this.#q = q.get('q') || '';
    const scope = q.get('scope') || 'all';
    this.#scope = SCOPES.includes(scope) ? scope : 'all';
    const sort = q.get('sort') || 'relevance';
    this.#sort = SORTS.includes(sort) ? sort : 'relevance';
    this.#category = q.get('category') || '';
    this.#tag = q.get('tag') || '';
    this.#series = q.get('series') || '';
    this.#from = q.get('from') || '';
    this.#to = q.get('to') || '';
    this.#page = Math.max(1, Number(q.get('page')) || 1);
    if (this.#activeFilterCount() > 0) {
      this.#filtersOpen = true;
    }
  }

  #hasActiveSearch() {
    return Boolean(
      this.#q.trim()
      || this.#category
      || this.#tag
      || this.#series
      || this.#from
      || this.#to
      || this.#scope !== 'all',
    );
  }

  #activeFilterCount() {
    let n = 0;
    if (this.#category) n += 1;
    if (this.#tag) n += 1;
    if (this.#series) n += 1;
    if (this.#from || this.#to) n += 1;
    return n;
  }

  #buildUrl() {
    const params = new URLSearchParams();
    if (this.#q.trim()) params.set('q', this.#q.trim());
    if (this.#scope !== 'all') params.set('scope', this.#scope);
    if (this.#sort !== 'relevance') params.set('sort', this.#sort);
    if (this.#category) params.set('category', this.#category);
    if (this.#tag) params.set('tag', this.#tag);
    if (this.#series) params.set('series', this.#series);
    if (this.#from) params.set('from', this.#from);
    if (this.#to) params.set('to', this.#to);
    if (this.#page > 1 && this.#scope !== 'all') params.set('page', String(this.#page));
    const qs = params.toString();
    return qs ? `/search?${qs}` : '/search';
  }

  async #loadFacets() {
    try {
      const data = await publicApi.searchFacets();
      this.#facets = {
        categories: data.categories || [],
        tags: data.tags || [],
        series: data.series || [],
        months: data.months || [],
      };
      this.#renderFilterDrawer();
      if (!this.#hasActiveSearch()) {
        this.#renderResults();
      }
    } catch {
      /* 静默降级，仍支持纯关键词搜索 */
    }
  }

  async #runSearch({ syncUrl = true } = {}) {
    if (syncUrl) {
      window.history.replaceState(null, '', this.#buildUrl());
    }
    this.#renderControlBar();
    this.#renderFilterDrawer();

    if (!this.#hasActiveSearch()) {
      this.#result = null;
      this.#loading = false;
      this.#syncHeadStat();
      this.#renderResults();
      return;
    }

    const seq = ++this.#reqSeq;
    this.#loading = true;
    this.#renderResults();

    try {
      const data = await publicApi.search({
        q: this.#q.trim(),
        scope: this.#scope,
        sort: this.#sort,
        category: this.#category,
        tag: this.#tag,
        series: this.#series,
        from: this.#from,
        to: this.#to,
        page: this.#page,
        pageSize: 10,
      });
      if (seq !== this.#reqSeq) return;
      this.#result = data;
    } catch (err) {
      if (seq !== this.#reqSeq) return;
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      if (seq === this.#reqSeq) {
        this.#loading = false;
        this.#syncHeadStat();
        this.#renderControlBar();
        this.#renderResults();
      }
    }
  }

  #scheduleSearch(delay = 280) {
    clearTimeout(this.#debounceTimer);
    this.#page = 1;
    this.#debounceTimer = setTimeout(() => void this.#runSearch(), delay);
  }

  #syncInputDom() {
    const input = this.$('#search-input');
    if (input && input.value !== this.#q) input.value = this.#q;
    this.$('#search-clear')?.classList.toggle('is-hidden', !this.#q);
  }

  #syncHeadStat() {
    const el = this.$('#head-stat');
    if (!el) return;
    if (!this.#result || !this.#hasActiveSearch()) {
      el.textContent = '';
      return;
    }
    const total = (this.#result.articles?.total || 0)
      + (this.#result.series?.total || 0)
      + (this.#result.dynamics?.total || 0);
    el.textContent = PUBLIC_COPY.search.totalHits(total);
  }

  #articleHref(hit) {
    const params = new URLSearchParams();
    if (hit.matchText) params.set('hl', hit.matchText);
    const qs = params.toString();
    const hash = hit.matchHeadingId ? `#${encodeURIComponent(hit.matchHeadingId)}` : '';
    return `/articles/${encodeURIComponent(hit.slug)}${qs ? `?${qs}` : ''}${hash}`;
  }

  #dynamicHref(hit) {
    const params = new URLSearchParams();
    if (hit.matchText) params.set('hl', hit.matchText);
    const qs = params.toString();
    return `/dynamics${qs ? `?${qs}` : ''}#dynamic-${encodeURIComponent(hit.id)}`;
  }

  #renderControlBar() {
    const host = this.$('#control-bar');
    if (!host) return;
    const c = PUBLIC_COPY.search;
    const r = this.#result;
    const totalAll = r ? (r.articles.total + r.series.total + r.dynamics.total) : null;
    const scopeDefs = [
      { key: 'all', label: c.scopeAll, count: totalAll },
      { key: 'articles', label: c.scopeArticles, count: r ? r.articles.total : null },
      { key: 'series', label: c.scopeSeries, count: r ? r.series.total : null },
      { key: 'dynamics', label: c.scopeDynamics, count: r ? r.dynamics.total : null },
    ];
    const sortDefs = [
      { key: 'relevance', label: c.sortRelevance },
      { key: 'recent', label: c.sortRecent },
      { key: 'popular', label: c.sortPopular },
    ];
    const filterCount = this.#activeFilterCount();

    renderInto(
      host,
      html`
        <div class="pill-group" id="scope-pills" role="tablist" aria-label="${c.title}">
          <span class="yk-pill-thumb" aria-hidden="true"></span>
          ${scopeDefs.map(
            (s) => html`
              <button
                type="button"
                role="tab"
                class="pill-btn ${this.#scope === s.key ? 'is-active' : ''}"
                data-scope="${s.key}"
              >
                <span>${s.label}</span>
                ${s.count !== null ? html`<span class="pill-count">${s.count}</span>` : ''}
              </button>
            `,
          )}
        </div>

        <div class="right-controls">
          <div class="pill-group" id="sort-pills">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
            ${sortDefs.map(
              (s) => html`
                <button
                  type="button"
                  class="pill-btn ${this.#sort === s.key ? 'is-active' : ''}"
                  data-sort="${s.key}"
                >${s.label}</button>
              `,
            )}
          </div>

          <button
            type="button"
            class="filter-toggle ${this.#filtersOpen || filterCount > 0 ? 'is-open' : ''}"
            id="filter-toggle"
          >
            <yukilog-icon name="sliders" size="14"></yukilog-icon>
            <span>${c.filterToggle}</span>
            ${filterCount > 0 ? html`<span class="filter-badge">${filterCount}</span>` : ''}
          </button>
        </div>
      `,
    );

    requestAnimationFrame(() => {
      syncPillThumb(this.$('#scope-pills'), this.$('#scope-pills .is-active'), 'search:scope');
      syncPillThumb(this.$('#sort-pills'), this.$('#sort-pills .is-active'), 'search:sort');
    });

    for (const btn of host.querySelectorAll('[data-scope]')) {
      btn.addEventListener('click', () => {
        if (this.#scope === btn.dataset.scope) return;
        this.#scope = btn.dataset.scope;
        this.#page = 1;
        void this.#runSearch();
      });
    }
    for (const btn of host.querySelectorAll('[data-sort]')) {
      btn.addEventListener('click', () => {
        if (this.#sort === btn.dataset.sort) return;
        this.#sort = btn.dataset.sort;
        this.#page = 1;
        void this.#runSearch();
      });
    }
    host.querySelector('#filter-toggle')?.addEventListener('click', () => {
      this.#filtersOpen = !this.#filtersOpen;
      this.$('#filter-drawer')?.classList.toggle('is-open', this.#filtersOpen);
      this.#renderControlBar();
    });
  }

  #renderFilterDrawer() {
    const drawer = this.$('#filter-drawer');
    const host = this.$('#filter-panel-host');
    if (!drawer || !host) return;
    drawer.classList.toggle('is-open', this.#filtersOpen);

    const c = PUBLIC_COPY.search;
    const months = this.#facets.months || [];
    const hasMonths = months.length >= 2;
    const maxIdx = Math.max(0, months.length - 1);
    const startIdx = this.#from ? Math.max(0, months.indexOf(this.#from)) : 0;
    const endIdx = this.#to && months.includes(this.#to) ? months.indexOf(this.#to) : maxIdx;
    const low = Math.min(startIdx, endIdx);
    const high = Math.max(startIdx, endIdx);

    const activeChips = [];
    if (this.#category) {
      const cat = this.#facets.categories.find((x) => x.slug === this.#category);
      activeChips.push({ key: 'category', label: `${c.filterCategory}: ${cat?.name || this.#category}` });
    }
    if (this.#tag) {
      const tag = this.#facets.tags.find((x) => x.slug === this.#tag);
      activeChips.push({ key: 'tag', label: `#${tag?.name || this.#tag}` });
    }
    if (this.#series) {
      const ser = this.#facets.series.find((x) => x.slug === this.#series);
      activeChips.push({ key: 'series', label: `${c.filterSeries}: ${ser?.name || this.#series}` });
    }
    if (this.#from || this.#to) {
      const a = fmtMonth(this.#from || months[0] || '');
      const b = fmtMonth(this.#to || months[maxIdx] || '');
      activeChips.push({ key: 'time', label: `${a} — ${b}` });
    }

    renderInto(
      host,
      html`
        <div class="filter-panel">
          <div class="filter-grid">
            <label class="filter-field">
              <span class="filter-label">${c.filterCategory}</span>
              <select class="filter-select" id="f-cat">
                <option value="">${c.filterAllOption}</option>
                ${this.#facets.categories.map(
                  (item) => html`<option value="${item.slug}" ${this.#category === item.slug ? 'selected' : ''}>${item.name} (${item.count})</option>`,
                )}
              </select>
            </label>

            <label class="filter-field">
              <span class="filter-label">${c.filterTag}</span>
              <select class="filter-select" id="f-tag">
                <option value="">${c.filterAllOption}</option>
                ${this.#facets.tags.map(
                  (item) => html`<option value="${item.slug}" ${this.#tag === item.slug ? 'selected' : ''}>#${item.name} (${item.count})</option>`,
                )}
              </select>
            </label>

            <label class="filter-field">
              <span class="filter-label">${c.filterSeries}</span>
              <select class="filter-select" id="f-series">
                <option value="">${c.filterAllOption}</option>
                ${this.#facets.series.map(
                  (item) => html`<option value="${item.slug}" ${this.#series === item.slug ? 'selected' : ''}>${item.name} (${item.count})</option>`,
                )}
              </select>
            </label>
          </div>

          ${hasMonths
            ? html`
                <div class="time-row">
                  <div class="time-head">
                    <span class="filter-label">${c.filterTime}</span>
                    <span class="time-readout" id="time-readout">
                      ${low === 0 && high === maxIdx ? c.timeAll : `${fmtMonth(months[low])} — ${fmtMonth(months[high])}`}
                    </span>
                  </div>
                  <div class="dual-range" id="dual-range">
                    <div class="dual-track"></div>
                    <div class="dual-fill"></div>
                    <input type="range" id="range-from" min="0" max="${maxIdx}" step="1" value="${low}" aria-label="${c.filterTime}">
                    <input type="range" id="range-to" min="0" max="${maxIdx}" step="1" value="${high}" aria-label="${c.filterTime}">
                  </div>
                  <div class="time-ticks">
                    <span>${fmtMonth(months[0])}</span>
                    <span>${fmtMonth(months[maxIdx])}</span>
                  </div>
                </div>
              `
            : ''}

          ${activeChips.length
            ? html`
                <div class="filter-foot">
                  <div class="active-chips">
                    ${activeChips.map(
                      (ch) => html`<button type="button" class="chip is-removable" data-rm="${ch.key}">${ch.label} ×</button>`,
                    )}
                  </div>
                  <button type="button" class="reset-link" id="reset-filters">${c.filterClear}</button>
                </div>
              `
            : ''}
        </div>
      `,
    );

    const dual = host.querySelector('#dual-range');
    const syncSliderVisual = (a, b) => {
      if (!dual || maxIdx === 0) return;
      const p1 = (Math.min(a, b) / maxIdx) * 100;
      const p2 = (Math.max(a, b) / maxIdx) * 100;
      dual.style.setProperty('--range-start', `${p1}%`);
      dual.style.setProperty('--range-end', `${p2}%`);
      const readout = host.querySelector('#time-readout');
      if (readout) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        readout.textContent = lo === 0 && hi === maxIdx
          ? c.timeAll
          : `${fmtMonth(months[lo])} — ${fmtMonth(months[hi])}`;
      }
    };
    syncSliderVisual(low, high);

    host.querySelector('#f-cat')?.addEventListener('change', (e) => {
      this.#category = e.target.value;
      this.#page = 1;
      void this.#runSearch();
    });
    host.querySelector('#f-tag')?.addEventListener('change', (e) => {
      this.#tag = e.target.value;
      this.#page = 1;
      void this.#runSearch();
    });
    host.querySelector('#f-series')?.addEventListener('change', (e) => {
      this.#series = e.target.value;
      this.#page = 1;
      void this.#runSearch();
    });

    const rFrom = host.querySelector('#range-from');
    const rTo = host.querySelector('#range-to');
    if (rFrom && rTo) {
      const onInput = () => syncSliderVisual(Number(rFrom.value), Number(rTo.value));
      const onCommit = () => {
        const lo = Math.min(Number(rFrom.value), Number(rTo.value));
        const hi = Math.max(Number(rFrom.value), Number(rTo.value));
        if (lo === 0 && hi === maxIdx) {
          this.#from = '';
          this.#to = '';
        } else {
          this.#from = months[lo];
          this.#to = months[hi];
        }
        this.#page = 1;
        void this.#runSearch();
      };
      rFrom.addEventListener('input', onInput);
      rTo.addEventListener('input', onInput);
      rFrom.addEventListener('change', onCommit);
      rTo.addEventListener('change', onCommit);
    }

    for (const btn of host.querySelectorAll('[data-rm]')) {
      btn.addEventListener('click', () => {
        const k = btn.dataset.rm;
        if (k === 'category') this.#category = '';
        if (k === 'tag') this.#tag = '';
        if (k === 'series') this.#series = '';
        if (k === 'time') { this.#from = ''; this.#to = ''; }
        this.#page = 1;
        void this.#runSearch();
      });
    }
    host.querySelector('#reset-filters')?.addEventListener('click', () => {
      this.#category = '';
      this.#tag = '';
      this.#series = '';
      this.#from = '';
      this.#to = '';
      this.#page = 1;
      void this.#runSearch();
    });
  }

  #renderExplore(host) {
    const c = PUBLIC_COPY.search;
    const { categories, tags, series } = this.#facets;
    renderInto(
      host,
      html`
        <div class="explore-wrap">
          <p class="explore-hint">${c.emptyPrompt}</p>

          ${categories.length
            ? html`
                <section class="explore-group">
                  <h2 class="explore-title">${c.exploreCategories}</h2>
                  <div class="explore-chips">
                    ${categories.map(
                      (item) => html`
                        <button type="button" class="chip" data-pick-cat="${item.slug}">
                          <span>${item.name}</span>
                          <span class="chip-count">${item.count}</span>
                        </button>
                      `,
                    )}
                  </div>
                </section>
              `
            : ''}

          ${tags.length
            ? html`
                <section class="explore-group">
                  <h2 class="explore-title">${c.exploreTags}</h2>
                  <div class="explore-chips">
                    ${tags.slice(0, 18).map(
                      (item) => html`
                        <button type="button" class="chip" data-pick-tag="${item.slug}">
                          <span>#${item.name}</span>
                          <span class="chip-count">${item.count}</span>
                        </button>
                      `,
                    )}
                  </div>
                </section>
              `
            : ''}

          ${series.length
            ? html`
                <section class="explore-group">
                  <h2 class="explore-title">${c.exploreSeries}</h2>
                  <div class="explore-chips">
                    ${series.map(
                      (item) => html`
                        <button type="button" class="chip" data-pick-series="${item.slug}">
                          <span>${item.name}</span>
                          <span class="chip-count">${item.count}</span>
                        </button>
                      `,
                    )}
                  </div>
                </section>
              `
            : ''}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-pick-cat]')) {
      btn.addEventListener('click', () => {
        this.#category = btn.dataset.pickCat;
        this.#filtersOpen = true;
        this.#page = 1;
        void this.#runSearch();
      });
    }
    for (const btn of host.querySelectorAll('[data-pick-tag]')) {
      btn.addEventListener('click', () => {
        this.#tag = btn.dataset.pickTag;
        this.#filtersOpen = true;
        this.#page = 1;
        void this.#runSearch();
      });
    }
    for (const btn of host.querySelectorAll('[data-pick-series]')) {
      btn.addEventListener('click', () => {
        this.#series = btn.dataset.pickSeries;
        this.#filtersOpen = true;
        this.#page = 1;
        void this.#runSearch();
      });
    }
  }

  #renderResults() {
    const host = this.$('#results-host');
    if (!host) return;
    const c = PUBLIC_COPY.search;

    if (this.#loading) {
      renderInto(host, html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`);
      return;
    }

    if (!this.#hasActiveSearch()) {
      this.#renderExplore(host);
      return;
    }

    const r = this.#result;
    const terms = r?.terms || [];
    const seriesHits = r?.series?.items || [];
    const articleHits = r?.articles?.items || [];
    const dynamicHits = r?.dynamics?.items || [];
    const totalHits = (r?.articles?.total || 0) + (r?.series?.total || 0) + (r?.dynamics?.total || 0);

    if (!r || totalHits === 0) {
      renderInto(host, html`<p class="empty-state">${c.emptyResult}</p>`);
      return;
    }

    const activeSection = this.#scope === 'articles'
      ? r.articles
      : this.#scope === 'series'
        ? r.series
        : this.#scope === 'dynamics'
          ? r.dynamics
          : null;

    renderInto(
      host,
      html`
        ${seriesHits.length
          ? html`
              <section class="section-block">
                <div class="section-head">
                  <h2 class="section-cap">${c.seriesHeading(r.series.total)}</h2>
                  ${this.#scope === 'all' && r.series.total > seriesHits.length
                    ? html`<button type="button" class="section-more" data-jump-scope="series">${c.viewAllScope(r.series.total)}</button>`
                    : ''}
                </div>
                <div class="series-grid">
                  ${seriesHits.map(
                    (ser) => html`
                      <a class="series-hit" href="/series/${encodeURIComponent(ser.slug)}" data-spa>
                        ${ser.coverUrl
                          ? html`<img class="series-thumb" src="${ser.coverUrl}" alt="${ser.name}" loading="lazy">`
                          : html`<span class="series-thumb-fallback" style="background:${paletteFor(ser.slug)}">${ser.name.slice(0, 1)}</span>`}
                        <div class="series-body">
                          <h3 class="series-title">${highlightTermsHtml(ser.name, terms)}</h3>
                          ${ser.snippet ? html`<p class="series-desc">${highlightTermsHtml(ser.snippet, terms)}</p>` : ''}
                          <div class="series-meta">
                            ${c.matchLabels[ser.matchSource] ? html`<span class="match-badge">${c.matchLabels[ser.matchSource]}</span>` : ''}
                            <span>${ser.articleCount} ${PUBLIC_COPY.series.chapterUnit}</span>
                          </div>
                        </div>
                      </a>
                    `,
                  )}
                </div>
              </section>
            `
          : ''}

        ${articleHits.length
          ? html`
              <section class="section-block">
                <div class="section-head">
                  <h2 class="section-cap">${c.articlesHeading(r.articles.total)}</h2>
                  ${this.#scope === 'all' && r.articles.total > articleHits.length
                    ? html`<button type="button" class="section-more" data-jump-scope="articles">${c.viewAllScope(r.articles.total)}</button>`
                    : ''}
                </div>
                <div class="hit-list">
                  ${articleHits.map((art) => {
                    const badge = c.matchLabels[art.matchSource] || '';
                    return html`
                      <a class="hit-card" href="${this.#articleHref(art)}" data-spa>
                        <div class="hit-meta">
                          ${badge ? html`<span class="match-badge ${art.matchSource === 'body' ? 'is-body' : ''}">${badge}</span>` : ''}
                          ${art.category ? html`<span class="meta-cat">${art.category.name}</span>` : ''}
                          ${art.series ? html`<span class="meta-series">${art.series.name}</span>` : ''}
                          <time>${formatDotDate(art.publishedAt)}</time>
                          <span class="meta-stat">${art.views} ${PUBLIC_COPY.articles.viewsUnit} · ${art.likes} ${PUBLIC_COPY.articles.likesUnit}</span>
                        </div>
                        <h3 class="hit-title">${highlightTermsHtml(art.title, terms)}</h3>
                        ${art.snippet ? html`<p class="hit-snippet">${highlightTermsHtml(art.snippet, terms)}</p>` : ''}
                        <div class="hit-foot">
                          <div class="hit-tags">
                            ${(art.tags || []).map((t) => html`<span class="hit-tag">#${highlightTermsHtml(t.name, terms)}</span>`)}
                          </div>
                          ${art.matchText ? html`<span class="jump-hint">${c.jumpHint}</span>` : ''}
                        </div>
                      </a>
                    `;
                  })}
                </div>
              </section>
            `
          : ''}

        ${dynamicHits.length
          ? html`
              <section class="section-block">
                <div class="section-head">
                  <h2 class="section-cap">${c.dynamicsHeading(r.dynamics.total)}</h2>
                  ${this.#scope === 'all' && r.dynamics.total > dynamicHits.length
                    ? html`<button type="button" class="section-more" data-jump-scope="dynamics">${c.viewAllScope(r.dynamics.total)}</button>`
                    : ''}
                </div>
                <div class="hit-list">
                  ${dynamicHits.map((dyn) => {
                    const badge = c.matchLabels[dyn.matchSource] || '';
                    return html`
                      <a class="hit-card" href="${this.#dynamicHref(dyn)}" data-spa>
                        <div class="hit-meta">
                          ${badge ? html`<span class="match-badge ${dyn.matchSource === 'body' ? 'is-body' : ''}">${badge}</span>` : ''}
                          ${dyn.mood ? html`<span class="meta-mood">${highlightTermsHtml(dyn.mood, terms)}</span>` : ''}
                          <time>${formatDotDate(dyn.createdAt)}</time>
                          <span class="meta-stat">${dyn.likes} ${PUBLIC_COPY.articles.likesUnit}</span>
                        </div>
                        ${dyn.snippet ? html`<p class="hit-snippet">${highlightTermsHtml(dyn.snippet, terms)}</p>` : ''}
                        ${dyn.matchText ? html`<div class="hit-foot"><span class="jump-hint">${c.jumpHint}</span></div>` : ''}
                      </a>
                    `;
                  })}
                </div>
              </section>
            `
          : ''}

        ${activeSection && activeSection.totalPages > 1
          ? html`<div class="pager-host"><yukilog-pager page="${this.#page}" total-pages="${activeSection.totalPages}"></yukilog-pager></div>`
          : ''}
      `,
    );

    animateStagger(host.querySelectorAll('.hit-card, .series-hit'));

    for (const btn of host.querySelectorAll('[data-jump-scope]')) {
      btn.addEventListener('click', () => {
        this.#scope = btn.dataset.jumpScope;
        this.#page = 1;
        void this.#runSearch();
      });
    }
    host.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#page = e.detail.page;
      void this.#runSearch();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    for (const a of host.querySelectorAll('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(a.getAttribute('href'));
      });
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.search;

    return html`
      <main class="inner-page">
        <yukilog-page-head kicker="${c.kicker}" title="${c.title}" lead="${c.lead}" compact>
          <span slot="top-right" class="head-stat" id="head-stat"></span>
        </yukilog-page-head>

        <section class="search-shell">
          <form class="search-box" id="search-form">
            <span class="search-icon"><yukilog-icon name="search" size="18"></yukilog-icon></span>
            <input
              id="search-input"
              type="search"
              autocomplete="off"
              maxlength="100"
              placeholder="${c.placeholder}"
              value="${this.#q}"
            >
            <span class="kbd-hint" aria-hidden="true">/</span>
            <button
              type="button"
              class="clear-btn ${this.#q ? '' : 'is-hidden'}"
              id="search-clear"
              aria-label="${c.clearAria}"
            >
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </button>
            <button type="submit" class="submit-btn">${COMMON_COPY.actions.search}</button>
          </form>

          <div class="control-bar" id="control-bar"></div>

          <div class="filter-drawer ${this.#filtersOpen ? 'is-open' : ''}" id="filter-drawer">
            <div class="filter-drawer-inner" id="filter-panel-host"></div>
          </div>
        </section>

        <div class="results-host" id="results-host"></div>
      </main>
    `;
  }

  onRendered() {
    const form = this.$('#search-form');
    const input = this.$('#search-input');
    const clearBtn = this.$('#search-clear');

    input?.addEventListener('input', (e) => {
      this.#q = e.target.value;
      clearBtn?.classList.toggle('is-hidden', !this.#q);
      this.#scheduleSearch(280);
    }, { signal: this.signal });

    clearBtn?.addEventListener('click', () => {
      this.#q = '';
      this.#syncInputDom();
      this.#page = 1;
      void this.#runSearch();
      input?.focus();
    }, { signal: this.signal });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(this.#debounceTimer);
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    this.#renderControlBar();
    this.#renderFilterDrawer();
    this.#renderResults();
    requestAnimationFrame(() => input?.focus());
  }
}

defineElement('yukilog-page-search', YukilogPageSearch);
