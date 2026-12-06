/**
 * 公开站文章页：<yukilog-page-articles>
 * - 桌面端 100dvh 杂志展柜（pageSize = 6），支持 3×2 画报竖卡与 2×3 紧凑横卡一键 FLIP 变形切换；
 * - 视图切换、排序、分类筛选、底部翻页全线配备弹簧滑动胶囊指示器 + 方向性卡片错落淡入。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { animateStagger, captureRects, playFlip, syncPillThumb } from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-modal.js';
import { publicApi } from '../api/client.js';

const PAGE_SIZE = 6;
const [showcaseSheet, sheet] = await Promise.all([
  loadStyleSheet(new URL('../components/article-showcase.css', import.meta.url)),
  loadStyleSheet(new URL('./articles.css', import.meta.url)),
]);

export class YukilogPageArticles extends YukilogElement {
  static styles = [showcaseSheet, sheet];

  #site = null;
  #items = [];
  #categories = [];
  #total = 0;
  #totalAll = 0;
  #page = 1;
  #totalPages = 1;
  #sort = 'recent';
  #category = '';
  #tag = '';
  #layout = 'grid-3';
  #loading = true;
  #pendingDir = 0;
  #pendingFlip = null;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    this.#readQueryAndLoad();
    window.addEventListener('yukilog:navigate', () => this.#readQueryAndLoad(), { signal: this.signal });
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    window.addEventListener('resize', () => this.#syncAllThumbs(), { passive: true, signal: this.signal });
  }

  #onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft' && this.#page > 1) {
      this.#go({ page: this.#page - 1 });
    } else if (event.key === 'ArrowRight' && this.#page < this.#totalPages) {
      this.#go({ page: this.#page + 1 });
    }
  };

  #readQueryAndLoad() {
    const q = parseQuery();
    const nextSort = q.get('sort') || 'recent';
    const nextCategory = q.get('category') || '';
    const nextTag = q.get('tag') || '';
    const nextPage = Math.max(1, Number(q.get('page')) || 1);

    if (nextPage !== this.#page) {
      this.#pendingDir = nextPage > this.#page ? 1 : -1;
    } else {
      this.#pendingDir = 0;
    }

    this.#sort = nextSort;
    this.#category = nextCategory;
    this.#tag = nextTag;
    this.#page = nextPage;
    void this.#load();
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const res = await publicApi.articles({
        sort: this.#sort,
        category: this.#category,
        tag: this.#tag,
        page: this.#page,
        pageSize: PAGE_SIZE,
      });
      this.#items = res.items || [];
      this.#total = res.total ?? this.#items.length;
      this.#totalAll = res.totalAll ?? this.#total;
      this.#categories = res.categories || [];
      this.#totalPages = Math.max(1, res.totalPages || 1);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  #go(patch) {
    const q = new URLSearchParams();
    const sort = patch.sort ?? this.#sort;
    const category = patch.category !== undefined ? patch.category : this.#category;
    const tag = patch.tag !== undefined ? patch.tag : this.#tag;
    const page = patch.page ?? 1;
    if (sort && sort !== 'recent') q.set('sort', sort);
    if (category) q.set('category', category);
    if (tag) q.set('tag', tag);
    if (page > 1) q.set('page', String(page));
    const qs = q.toString();
    navigatePath(`/articles${qs ? `?${qs}` : ''}`);
  }

  #syncAllThumbs() {
    syncPillThumb(this.$('.view-switch'), this.$('.view-switch button[aria-pressed="true"]'), 'articles:view');
    syncPillThumb(this.$('.sort-tabs'), this.$('.sort-tabs button[aria-pressed="true"]'), 'articles:sort');
    syncPillThumb(this.$('.cat-bar'), this.$('.cat-bar .cat-chip.is-active'), 'articles:cat');
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Archive" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">${c.totalStat(this.#total)}</span>
          <button slot="bottom-right" type="button" class="head-sub-btn" data-act="open-subscribe">
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${c.subscribeButton}</span>
          </button>
        </yukilog-page-head>

        <div class="toolbar-row">
          <div class="cat-bar" role="navigation" aria-label="${c.categoryFilterAria}">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
            ${this.#categories.length
              ? html`
                  <button type="button" class="cat-chip ${!this.#category ? 'is-active' : ''}" data-cat="">
                    <span>${c.categoryAll}</span><span class="cnt">${this.#totalAll}</span>
                  </button>
                  ${this.#categories.map(
                    (cat) => html`
                      <button type="button" class="cat-chip ${this.#category === cat.slug ? 'is-active' : ''}" data-cat="${cat.slug}">
                        <span>${cat.name}</span><span class="cnt">${cat.count}</span>
                      </button>
                    `,
                  )}
                `
              : ''}
            ${this.#tag
              ? html`<button type="button" class="tag-chip" data-act="clear-tag">#${this.#tag} ×</button>`
              : ''}
          </div>

          <div class="toolbar-right">
            <div class="view-switch" role="group" aria-label="${c.viewSwitchAria}">
              <span class="yk-pill-thumb" aria-hidden="true"></span>
              <button
                type="button"
                data-layout="grid-3"
                data-tip="${c.viewGrid3Tip}"
                aria-label="${c.viewGrid3Tip}"
                aria-pressed="${this.#layout === 'grid-3' ? 'true' : 'false'}"
              ><yukilog-icon name="grid-3" size="15"></yukilog-icon></button>
              <button
                type="button"
                data-layout="grid-2"
                data-tip="${c.viewGrid2Tip}"
                aria-label="${c.viewGrid2Tip}"
                aria-pressed="${this.#layout === 'grid-2' ? 'true' : 'false'}"
              ><yukilog-icon name="grid-2" size="15"></yukilog-icon></button>
            </div>
            <div class="sort-tabs" role="group" aria-label="${c.sortAria}">
              <span class="yk-pill-thumb" aria-hidden="true"></span>
              ${[
                ['recent', c.sortRecent],
                ['featured', c.sortFeatured],
                ['popular', c.sortPopular],
              ].map(
                ([val, label]) => html`
                  <button type="button" data-sort="${val}" aria-pressed="${this.#sort === val ? 'true' : 'false'}">${label}</button>
                `,
              )}
            </div>
          </div>
        </div>

        <div class="shelf-wrap">
          ${this.#loading
            ? html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`
            : this.#items.length
              ? html`
                  <div class="shelf layout-${this.#layout}">
                    ${this.#items.map((art) => {
                      const tagText = (art.tags || []).slice(0, 3).map((t) => `#${t.name}`).join(' ');
                      return html`
                        <a class="card" href="/articles/${art.slug}" data-flip-id="${art.slug}" data-spa>
                          <div class="card-cover">
                            ${art.coverUrl
                              ? html`<img class="cover-img" src="${art.coverUrl}" alt="${art.title}" loading="lazy">`
                              : html`<div class="cover-fallback" style="background:${paletteFor(art.slug)}"></div>`}
                            ${art.category ? html`<span class="cover-cat">${art.category.name}</span>` : ''}
                            <span class="cover-date">${formatMonthDay(art.publishedAt)}</span>
                          </div>
                          <div class="card-body">
                            <h2 class="card-title"><span>${art.title}</span></h2>
                            ${art.summary ? html`<p class="card-summary">${art.summary}</p>` : ''}
                            <div class="card-foot">
                              <span class="card-tags">${tagText}</span>
                              <span class="card-stats">
                                <span class="stat-item"><yukilog-icon name="eye" size="12"></yukilog-icon>${art.views}</span>
                                <span class="stat-item"><yukilog-icon name="heart" size="12"></yukilog-icon>${art.likes}</span>
                              </span>
                            </div>
                          </div>
                        </a>
                      `;
                    })}
                  </div>
                `
              : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
        </div>

        ${this.#totalPages > 1
          ? html`
              <div class="pager-wrap">
                <yukilog-pager scope="articles" page="${this.#page}" total-pages="${this.#totalPages}"></yukilog-pager>
              </div>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    requestAnimationFrame(() => this.#syncAllThumbs());

    if (this.#pendingFlip) {
      const rects = this.#pendingFlip;
      this.#pendingFlip = null;
      playFlip(this.root, rects);
    } else if (!this.#loading && this.#items.length) {
      animateStagger(this.$$('.shelf .card'), { direction: this.#pendingDir, stagger: 32, distance: 26 });
      this.#pendingDir = 0;
    }

    for (const btn of this.$$('[data-layout]')) {
      btn.addEventListener('click', () => {
        if (this.#layout === btn.dataset.layout) return;
        this.#pendingFlip = captureRects(this.root);
        this.#layout = btn.dataset.layout;
        this.requestRender();
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => this.#go({ sort: btn.dataset.sort, page: 1 }), { signal: this.signal });
    }
    for (const btn of this.$$('[data-cat]')) {
      btn.addEventListener('click', () => {
        const nextCat = btn.dataset.cat;
        this.#go({ category: nextCat === this.#category ? '' : nextCat, page: 1 });
      }, { signal: this.signal });
    }
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => openSubscribeModal(), { signal: this.signal });
    this.$('[data-act="clear-tag"]')?.addEventListener('click', () => this.#go({ tag: '', page: 1 }), { signal: this.signal });
    this.$('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#go({ page: e.detail.page });
    }, { signal: this.signal });

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-articles', YukilogPageArticles);
