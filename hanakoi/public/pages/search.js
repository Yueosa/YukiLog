/**
 * 公开站搜索工作台：<yukilog-page-search>
 * - 组合 L1 原语 <yukilog-filter-bar>、<yukilog-section-head>、<yukilog-chip>、<yukilog-badge>、<yukilog-segmented tone="ink">、<yukilog-select>、<yukilog-pager>、<yukilog-empty>；
 * - 范围：全部 / 文章 / 系列 / 动态（严格排除评论与友链，保护第三方隐私）；
 * - 持久化外壳 DOM，输入/切换/筛选零丢焦零重绘闪烁；命中卡片携带 ?hl=...#heading-id 直达命中句。
 */

import '../widgets/page-head.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { highlightTermsHtml } from '../../shared/core/highlight.js';
import { animateEntrance, animateStagger, isReducedMotion, notifyBootPageReady, onPageReveal, scaleEnterMs } from '../../shared/core/motion.js';
import { formatDotDate } from '../../shared/core/format.js';
import { dynamicSharePath } from '../../shared/core/yukilog-share.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/ui/toast.js';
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
  #revealed = isReducedMotion();
  #exploreEntered = false;
  #haloTimer = 0;
  #focusTimer = 0;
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
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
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
        this.#syncControls();
        this.#syncFilterControls();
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
    clearTimeout(this.#haloTimer);
    clearTimeout(this.#focusTimer);
  }

  /** 首进斜切揭示后的检索工作台分幕入场：刊头画线 → 搜索胶囊扩张并绽放一次聚焦光晕 → 控制带与探索卡片依次落位。 */
  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();

    const searchBox = this.$('.search-box');
    if (searchBox) {
      animateEntrance([searchBox], { dx: 0, dy: 18, duration: 520, delayBase: 80, scale: 0.972 });
      clearTimeout(this.#haloTimer);
      searchBox.classList.remove('is-halo-wake');
      void searchBox.offsetWidth;
      searchBox.classList.add('is-halo-wake');
      this.#haloTimer = setTimeout(() => {
        searchBox.classList.remove('is-halo-wake');
      }, scaleEnterMs(1050));
    }

    const controlBar = this.$('.control-bar');
    if (controlBar) {
      animateEntrance([controlBar], { dx: 0, dy: 14, duration: 460, delayBase: 160, scale: 0.988 });
    }

    if (!this.#hasActiveSearch()) {
      this.#playExploreEntrance(220);
    } else if (!this.#loading) {
      const hits = this.$$('.hit-card, .series-hit');
      if (hits.length) {
        animateEntrance(hits, { dx: 0, dy: 18, stagger: 42, duration: 460, delayBase: 225, scale: 0.985 });
      }
    }

    if (matchMedia('(pointer: fine)').matches) {
      clearTimeout(this.#focusTimer);
      this.#focusTimer = setTimeout(() => {
        if (!this.isConnected) return;
        const active = document.activeElement;
        if (!active || active === document.body || active === this) {
          this.$('#search-input')?.focus({ preventScroll: true });
        }
      }, scaleEnterMs(240));
    }
  }

  #playExploreEntrance(delayBase = 40) {
    const groups = this.$$('.explore-group');
    const hint = this.$('.explore-hint');
    if (!groups.length && !hint) return;
    if (groups.length) this.#exploreEntered = true;
    if (hint) {
      animateEntrance([hint], { dx: 0, dy: 10, duration: 400, delayBase, scale: 0.99 });
    }
    if (groups.length) {
      animateEntrance(groups, {
        dx: 0,
        dy: 20,
        stagger: 68,
        duration: 480,
        delayBase: delayBase + 30,
        scale: 0.985,
      });
    }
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
      this.#syncFilterControls();
      if (!this.#hasActiveSearch()) {
        this.#renderResults();
        notifyBootPageReady();
      }
    } catch {
      /* 静默降级，仍支持纯关键词搜索 */
      if (!this.#hasActiveSearch()) notifyBootPageReady();
    }
  }

  async #runSearch({ syncUrl = true } = {}) {
    if (syncUrl) {
      window.history.replaceState(window.history.state, '', this.#buildUrl());
    }
    this.#syncControls();
    this.#syncFilterControls();

    if (!this.#hasActiveSearch()) {
      this.#result = null;
      this.#loading = false;
      this.#syncHeadStat();
      this.#syncControls();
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
        this.#syncControls();
        this.#renderResults();
        notifyBootPageReady();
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
    return `${dynamicSharePath(hit)}${qs ? `?${qs}` : ''}`;
  }

  /** 直接同步持久化的 <yukilog-segmented> 属性，零重建零闪屏 */
  #syncControls() {
    const c = PUBLIC_COPY.search;
    const r = this.#result;
    const totalAll = r ? (r.articles.total + r.series.total + r.dynamics.total) : undefined;

    const scopeSeg = this.$('#scope-seg');
    if (scopeSeg) {
      scopeSeg.options = [
        { value: 'all', label: c.scopeAll, count: totalAll },
        { value: 'articles', label: c.scopeArticles, count: r ? r.articles.total : undefined },
        { value: 'series', label: c.scopeSeries, count: r ? r.series.total : undefined },
        { value: 'dynamics', label: c.scopeDynamics, count: r ? r.dynamics.total : undefined },
      ];
      scopeSeg.value = this.#scope;
    }

    const sortSeg = this.$('#sort-seg');
    if (sortSeg) {
      sortSeg.options = [
        { value: 'relevance', label: c.sortRelevance },
        { value: 'recent', label: c.sortRecent },
        { value: 'popular', label: c.sortPopular },
      ];
      sortSeg.value = this.#sort;
    }

    const filterCount = this.#activeFilterCount();
    const isOpen = this.#filtersOpen || filterCount > 0;
    const toggleBtn = this.$('#filter-toggle');
    const badge = this.$('#filter-badge');
    if (toggleBtn) {
      toggleBtn.classList.toggle('is-open', isOpen);
      toggleBtn.setAttribute('tone', isOpen ? 'primary' : 'secondary');
    }
    if (badge) {
      badge.textContent = String(filterCount);
      badge.setAttribute('tone', isOpen ? 'light' : 'primary');
      badge.classList.toggle('is-hidden', filterCount === 0);
    }
    this.$('#filter-drawer')?.classList.toggle('is-open', this.#filtersOpen);
  }

  /** 同步持久化的 3 个 <yukilog-select>、双端时间滑块与激活筛选 chips */
  #syncFilterControls() {
    const c = PUBLIC_COPY.search;
    const catSel = this.$('#f-cat');
    if (catSel) {
      catSel.options = [
        { value: '', label: c.filterAllOption },
        ...this.#facets.categories.map((item) => ({
          value: item.slug,
          label: item.name,
          meta: String(item.count),
        })),
      ];
      catSel.value = this.#category;
    }

    const tagSel = this.$('#f-tag');
    if (tagSel) {
      tagSel.options = [
        { value: '', label: c.filterAllOption },
        ...this.#facets.tags.map((item) => ({
          value: item.slug,
          label: `#${item.name}`,
          meta: String(item.count),
        })),
      ];
      tagSel.value = this.#tag;
    }

    const serSel = this.$('#f-series');
    if (serSel) {
      serSel.options = [
        { value: '', label: c.filterAllOption },
        ...this.#facets.series.map((item) => ({
          value: item.slug,
          label: item.name,
          meta: String(item.count),
        })),
      ];
      serSel.value = this.#series;
    }

    const months = this.#facets.months || [];
    const timeRow = this.$('#time-row');
    if (timeRow) {
      const hasMonths = months.length >= 2;
      timeRow.classList.toggle('is-hidden', !hasMonths);
      if (hasMonths) {
        const maxIdx = months.length - 1;
        const startIdx = this.#from && months.includes(this.#from) ? months.indexOf(this.#from) : 0;
        const endIdx = this.#to && months.includes(this.#to) ? months.indexOf(this.#to) : maxIdx;
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);

        const rFrom = this.$('#range-from');
        const rTo = this.$('#range-to');
        if (rFrom && rTo) {
          rFrom.max = String(maxIdx);
          rTo.max = String(maxIdx);
          rFrom.value = String(lo);
          rTo.value = String(hi);
        }
        const tStart = this.$('#tick-start');
        const tEnd = this.$('#tick-end');
        if (tStart) tStart.textContent = fmtMonth(months[0]);
        if (tEnd) tEnd.textContent = fmtMonth(months[maxIdx]);
        this.#updateSliderVisual(lo, hi);
      }
    }

    const footHost = this.$('#filter-foot-host');
    if (footHost) {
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
        const b = fmtMonth(this.#to || months[months.length - 1] || '');
        activeChips.push({ key: 'time', label: `${a} — ${b}` });
      }

      renderInto(
        footHost,
        activeChips.length
            ? html`
              <div class="filter-foot">
                <div class="active-chips">
                  ${activeChips.map(
                    (ch) => html`<yukilog-chip tone="primary" size="sm" removable data-rm="${ch.key}">${ch.label}</yukilog-chip>`,
                  )}
                </div>
                <yukilog-button size="xs" tone="ghost" pill id="reset-filters">${c.filterClear}</yukilog-button>
              </div>
            `
          : '',
      );

      for (const chip of footHost.querySelectorAll('[data-rm]')) {
        chip.addEventListener('remove', () => {
          const k = chip.dataset.rm;
          if (k === 'category') this.#category = '';
          if (k === 'tag') this.#tag = '';
          if (k === 'series') this.#series = '';
          if (k === 'time') { this.#from = ''; this.#to = ''; }
          this.#page = 1;
          void this.#runSearch();
        });
      }
      footHost.querySelector('#reset-filters')?.addEventListener('click', () => {
        this.#category = '';
        this.#tag = '';
        this.#series = '';
        this.#from = '';
        this.#to = '';
        this.#page = 1;
        void this.#runSearch();
      });
    }
  }

  #updateSliderVisual(a, b) {
    const months = this.#facets.months || [];
    const maxIdx = Math.max(1, months.length - 1);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const dual = this.$('#dual-range');
    if (dual) {
      dual.style.setProperty('--range-start', `${(lo / maxIdx) * 100}%`);
      dual.style.setProperty('--range-end', `${(hi / maxIdx) * 100}%`);
    }
    const readout = this.$('#time-readout');
    if (readout) {
      readout.textContent = lo === 0 && hi === maxIdx
        ? PUBLIC_COPY.search.timeAll
        : `${fmtMonth(months[lo])} — ${fmtMonth(months[hi])}`;
    }
  }

  #renderExploreGroup({ icon, heading, count, chips }) {
    return html`
      <section class="explore-group">
        <yukilog-section-head compact icon="${icon}" heading="${heading}">
          <yukilog-badge slot="meta" size="xs" tone="default">${count}</yukilog-badge>
        </yukilog-section-head>
        <div class="explore-chips">${chips}</div>
      </section>
    `;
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
            ? this.#renderExploreGroup({
                icon: 'grid-2',
                heading: c.exploreCategories,
                count: categories.length,
                chips: categories.map(
                  (item) => html`<yukilog-chip size="sm" count="${item.count}" data-pick-cat="${item.slug}">${item.name}</yukilog-chip>`,
                ),
              })
            : ''}

          ${tags.length
            ? this.#renderExploreGroup({
                icon: 'tag',
                heading: c.exploreTags,
                count: tags.length,
                chips: tags.slice(0, 18).map(
                  (item) => html`<yukilog-chip size="sm" count="${item.count}" data-pick-tag="${item.slug}">#${item.name}</yukilog-chip>`,
                ),
              })
            : ''}

          ${series.length
            ? this.#renderExploreGroup({
                icon: 'series',
                heading: c.exploreSeries,
                count: series.length,
                chips: series.map(
                  (item) => html`<yukilog-chip size="sm" count="${item.count}" data-pick-series="${item.slug}">${item.name}</yukilog-chip>`,
                ),
              })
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

    if (this.#revealed && !this.#exploreEntered && host.querySelector('.explore-group')) {
      this.#playExploreEntrance(30);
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
      renderInto(host, html`<yukilog-empty text="${c.emptyResult}" variant="surface"></yukilog-empty>`);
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
                <yukilog-section-head compact class="result-section-head" icon="series" heading="${c.seriesHeading(r.series.total)}">
                  ${this.#scope === 'all' && r.series.total > seriesHits.length
                    ? html`<yukilog-button slot="actions" size="xs" tone="ghost" pill data-jump-scope="series">${c.viewAllScope(r.series.total)}</yukilog-button>`
                    : ''}
                </yukilog-section-head>
                <div class="series-grid">
                  ${seriesHits.map(
                    (ser) => html`
                      <a class="series-hit" href="/series/${encodeURIComponent(ser.slug)}" data-spa>
                        <yukilog-cover
                          class="series-thumb"
                          fill
                          fit="cover"
                          src="${ser.coverUrl || ''}"
                          alt="${ser.name}"
                          seed="${ser.slug}"
                        ></yukilog-cover>
                        <div class="series-body">
                          <h3 class="series-title">${highlightTermsHtml(ser.name, terms)}</h3>
                          ${ser.snippet ? html`<p class="series-desc">${highlightTermsHtml(ser.snippet, terms)}</p>` : ''}
                          <div class="series-meta">
                            ${c.matchLabels[ser.matchSource] ? html`<yukilog-badge size="xs" tone="primary">${c.matchLabels[ser.matchSource]}</yukilog-badge>` : ''}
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
                <yukilog-section-head compact class="result-section-head" icon="article" heading="${c.articlesHeading(r.articles.total)}">
                  ${this.#scope === 'all' && r.articles.total > articleHits.length
                    ? html`<yukilog-button slot="actions" size="xs" tone="ghost" pill data-jump-scope="articles">${c.viewAllScope(r.articles.total)}</yukilog-button>`
                    : ''}
                </yukilog-section-head>
                <div class="hit-list">
                  ${articleHits.map((art) => {
                    const badge = c.matchLabels[art.matchSource] || '';
                    return html`
                      <a class="hit-card" href="${this.#articleHref(art)}" data-spa>
                        <div class="hit-meta">
                          ${badge ? html`<yukilog-badge size="xs" tone="${art.matchSource === 'body' ? 'secondary' : 'primary'}">${badge}</yukilog-badge>` : ''}
                          ${art.category ? html`<span class="meta-cat">${art.category.name}</span>` : ''}
                          ${art.series ? html`<yukilog-badge size="xs" tone="default">${art.series.name}</yukilog-badge>` : ''}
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
                <yukilog-section-head compact class="result-section-head" icon="dynamic" heading="${c.dynamicsHeading(r.dynamics.total)}">
                  ${this.#scope === 'all' && r.dynamics.total > dynamicHits.length
                    ? html`<yukilog-button slot="actions" size="xs" tone="ghost" pill data-jump-scope="dynamics">${c.viewAllScope(r.dynamics.total)}</yukilog-button>`
                    : ''}
                </yukilog-section-head>
                <div class="hit-list">
                  ${dynamicHits.map((dyn) => {
                    const badge = c.matchLabels[dyn.matchSource] || '';
                    return html`
                      <a class="hit-card" href="${this.#dynamicHref(dyn)}" data-spa>
                        <div class="hit-meta">
                          ${badge ? html`<yukilog-badge size="xs" tone="${dyn.matchSource === 'body' ? 'secondary' : 'primary'}">${badge}</yukilog-badge>` : ''}
                          ${dyn.mood ? html`<yukilog-badge size="xs" tone="secondary">${highlightTermsHtml(dyn.mood, terms)}</yukilog-badge>` : ''}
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

    if (this.#revealed) {
      animateStagger(host.querySelectorAll('.hit-card, .series-hit'));
    }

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
      <main class="inner-page ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="${c.kicker}" heading="${c.title}" lead="${c.lead}" compact ${this.#revealed ? '' : 'staged'}>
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
            <yukilog-button
              icon
              size="xs"
              tone="ghost"
              pill
              class="clear-btn ${this.#q ? '' : 'is-hidden'}"
              id="search-clear"
              aria-label="${c.clearAria}"
            >
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </yukilog-button>
            <yukilog-button type="submit" tone="ink" pill class="submit-btn">${COMMON_COPY.actions.search}</yukilog-button>
          </form>

          <yukilog-filter-bar compact class="control-bar">
            <yukilog-segmented id="scope-seg" tone="ink" memory-key="search:scope" value="${this.#scope}"></yukilog-segmented>
            <yukilog-segmented slot="end" id="sort-seg" tone="ink" memory-key="search:sort" value="${this.#sort}"></yukilog-segmented>
            <yukilog-button slot="end" class="filter-toggle" tone="secondary" pill id="filter-toggle">
              <yukilog-icon name="sliders" size="14"></yukilog-icon>
              <span>${c.filterToggle}</span>
              <yukilog-badge class="filter-badge is-hidden" id="filter-badge" size="xs" variant="solid" tone="primary">0</yukilog-badge>
            </yukilog-button>
          </yukilog-filter-bar>

          <div class="filter-drawer" id="filter-drawer">
            <div class="filter-panel">
              <div class="filter-grid">
                <yukilog-select id="f-cat" label="${c.filterCategory}" placeholder="${c.filterAllOption}"></yukilog-select>
                <yukilog-select id="f-tag" label="${c.filterTag}" placeholder="${c.filterAllOption}"></yukilog-select>
                <yukilog-select id="f-series" label="${c.filterSeries}" placeholder="${c.filterAllOption}"></yukilog-select>
              </div>

              <div class="time-row is-hidden" id="time-row">
                <div class="time-head">
                  <span class="filter-label">${c.filterTime}</span>
                  <span class="time-readout" id="time-readout">${c.timeAll}</span>
                </div>
                <div class="dual-range" id="dual-range">
                  <div class="dual-track"></div>
                  <div class="dual-fill"></div>
                  <input type="range" id="range-from" min="0" max="1" step="1" value="0" aria-label="${c.filterTime}">
                  <input type="range" id="range-to" min="0" max="1" step="1" value="1" aria-label="${c.filterTime}">
                </div>
                <div class="time-ticks">
                  <span id="tick-start"></span>
                  <span id="tick-end"></span>
                </div>
              </div>

              <div id="filter-foot-host"></div>
            </div>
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

    this.$('#scope-seg')?.addEventListener('change', (e) => {
      this.#scope = e.detail.value;
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    this.$('#sort-seg')?.addEventListener('change', (e) => {
      this.#sort = e.detail.value;
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    this.$('#filter-toggle')?.addEventListener('click', () => {
      this.#filtersOpen = !this.#filtersOpen;
      this.#syncControls();
    }, { signal: this.signal });

    this.$('#f-cat')?.addEventListener('change', (e) => {
      this.#category = e.detail.value;
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    this.$('#f-tag')?.addEventListener('change', (e) => {
      this.#tag = e.detail.value;
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    this.$('#f-series')?.addEventListener('change', (e) => {
      this.#series = e.detail.value;
      this.#page = 1;
      void this.#runSearch();
    }, { signal: this.signal });

    const rFrom = this.$('#range-from');
    const rTo = this.$('#range-to');
    if (rFrom && rTo) {
      const onInput = () => this.#updateSliderVisual(Number(rFrom.value), Number(rTo.value));
      const onCommit = () => {
        const months = this.#facets.months || [];
        const maxIdx = Math.max(0, months.length - 1);
        const lo = Math.min(Number(rFrom.value), Number(rTo.value));
        const hi = Math.max(Number(rFrom.value), Number(rTo.value));
        if (lo === 0 && hi === maxIdx) {
          this.#from = '';
          this.#to = '';
        } else {
          this.#from = months[lo] || '';
          this.#to = months[hi] || '';
        }
        this.#page = 1;
        void this.#runSearch();
      };
      rFrom.addEventListener('input', onInput, { signal: this.signal });
      rTo.addEventListener('input', onInput, { signal: this.signal });
      rFrom.addEventListener('change', onCommit, { signal: this.signal });
      rTo.addEventListener('change', onCommit, { signal: this.signal });
    }

    this.#syncControls();
    this.#syncFilterControls();
    this.#renderResults();
    if (this.#revealed && matchMedia('(pointer: fine)').matches) {
      requestAnimationFrame(() => input?.focus({ preventScroll: true }));
    }
  }
}

defineElement('yukilog-page-search', YukilogPageSearch);
