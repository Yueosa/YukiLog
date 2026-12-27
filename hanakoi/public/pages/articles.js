/**
 * 公开站文章页：<yukilog-page-articles>
 * - 桌面端 100dvh 杂志展柜（pageSize = 6），持久化外壳 + 共享 <yukilog-article-shelf> 局部更新，切换排序/分类/翻页/布局零刊头重播；
 * - 樱雪斜切后分幕编排：刊头揭幕 → 工具带左右对流落位 → 6 张画报卡斜角波浪铺陈 → 底部分页浮现；
 * - 支持 3×2 画报竖卡与 2×3 紧凑横卡一键 FLIP 变形切换与方向性翻页错落滑入。
 */

import '../components/page-head.js';
import '../components/article-shelf.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateEntrance,
  animateExit,
  isPageEntranceSuppressed,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
import { publicApi } from '../api/client.js';

const PAGE_SIZE = 6;
const sheet = await loadStyleSheet(new URL('./articles.css', import.meta.url));

export class YukilogPageArticles extends YukilogElement {
  static styles = [sheet];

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
  #layout = 'grid3';
  #loading = true;
  #listReadyResolvers = [];
  #shellMounted = false;
  #revealed = isReducedMotion() || isPageEntranceSuppressed();
  #catsEntered = isPageEntranceSuppressed();
  #cardsEntered = isPageEntranceSuppressed();
  #pendingDir = 0;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.#syncHead();
  }

  onConnect() {
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    this.#readQueryAndLoad();
    window.addEventListener(
      'yukilog:navigate',
      () => {
        if (window.location.pathname.replace(/\/+$/, '') !== '/articles') return;
        this.#readQueryAndLoad();
      },
      { signal: this.signal },
    );
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    window.addEventListener('resize', () => this.#syncAllThumbs(), { passive: true, signal: this.signal });
  }

  onDisconnect() {
    this.#resolveListReady();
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

  #shelf() {
    return this.$('#articles-shelf');
  }

  #syncHead() {
    const pageEl = this.$('.inner-page');
    const head = this.$('yukilog-page-head');
    const stat = this.$('#articles-total-stat');
    const subBtn = this.$('[data-act="open-subscribe"]');
    const bg = this.#site?.mastheadUrl || '';
    if (pageEl) pageEl.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
    if (stat) stat.textContent = PUBLIC_COPY.articles.totalStat(this.#total);
    if (subBtn) subBtn.setAttribute('tone', bg ? 'secondary' : 'ink');
  }

  #syncControlPressed() {
    for (const btn of this.$$('[data-layout]')) {
      btn.setAttribute('aria-pressed', this.#layout === btn.dataset.layout ? 'true' : 'false');
    }
    for (const btn of this.$$('[data-sort]')) {
      btn.setAttribute('aria-pressed', this.#sort === btn.dataset.sort ? 'true' : 'false');
    }
  }

  #readQueryAndLoad() {
    const q = parseQuery();
    const nextSort = q.get('sort') || 'recent';
    const nextCategory = q.get('category') || '';
    const nextTag = q.get('tag') || '';
    const nextPage = Math.max(1, Number(q.get('page')) || 1);

    this.#pendingDir = nextPage !== this.#page ? (nextPage > this.#page ? 1 : -1) : 0;
    this.#sort = nextSort;
    this.#category = nextCategory;
    this.#tag = nextTag;
    this.#page = nextPage;
    this.#syncControlPressed();
    void this.#load();
  }

  async #load() {
    this.#loading = true;
    this.#renderShelf();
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
      this.#syncHead();
      this.#renderCategories();
      this.#renderShelf({ animate: true });
      this.#resolveListReady();
      notifyBootPageReady();
      requestAnimationFrame(() => this.#syncAllThumbs());
    }
  }

  /** 等待当前页文章卡片渲染完成（供反向 Cover FLIP 缩回原卡片定位使用）。 */
  whenListReady(timeoutMs = 550) {
    const shelf = this.#shelf();
    if (!this.#loading && shelf?.shadowRoot?.querySelector('.shelf .card')) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(done, timeoutMs);
      this.#listReadyResolvers.push(done);
    });
  }

  #resolveListReady() {
    if (!this.#listReadyResolvers.length) return;
    const list = this.#listReadyResolvers.splice(0);
    for (const fn of list) fn();
  }

  findArticleCoverTarget(slug) {
    return this.#shelf()?.findArticleCoverTarget?.(slug) ?? null;
  }

  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    animateExit([this.$('yukilog-page-head')], { dy: -18, scale: 0.985, duration: 180 });
    animateExit([this.$('.toolbar-row')], { dy: -12, scale: 0.99, duration: 170 });
    return this.#shelf()?.playCoverExit?.(activeSlug) ?? true;
  }

  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const head = this.$('yukilog-page-head');
    const catBar = this.$('.cat-bar');
    const toolbarRight = this.$('.toolbar-right');
    if (head) animateEntrance([head], { dx: 0, dy: -18, duration: 420, delayBase: 0, scale: 0.99 });
    if (catBar) animateEntrance([catBar], { dx: -20, dy: 0, duration: 400, delayBase: 35, scale: 0.99 });
    if (toolbarRight) animateEntrance([toolbarRight], { dx: 22, dy: 0, duration: 400, delayBase: 45, scale: 0.99 });
    this.#shelf()?.playCoverReturnEnter?.(returnSlug);
    requestAnimationFrame(() => this.#syncAllThumbs());
  }

  playCoverReturnLanded(returnSlug) {
    this.#shelf()?.playCoverReturnLanded?.(returnSlug);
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
    syncPillThumb(this.$('.cat-bar'), this.$('.cat-bar .cat-chip[active]'), 'articles:cat');
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();
    this.#syncAllThumbs();

    const catItems = this.$$('.cat-bar .cat-chip, .cat-bar .tag-chip');
    if (catItems.length) {
      this.#playCatsEntrance(85);
    }

    const toolbarRight = this.$('.toolbar-right');
    if (toolbarRight) {
      animateEntrance([toolbarRight], { dx: 24, dy: 0, duration: 480, delayBase: 120, scale: 0.985 });
    }

    if (!this.#loading && this.#items.length) {
      this.#cardsEntered = true;
      this.#shelf()?.playShelfEntrance?.({ delayBase: 135, footDelayBase: 285 });
    }
  }

  #playCatsEntrance(delayBase = 40) {
    if (this.#catsEntered) return;
    const catItems = this.$$('.cat-bar .cat-chip, .cat-bar .tag-chip');
    if (!catItems.length) return;
    this.#catsEntered = true;
    animateEntrance(catItems, {
      dx: -16,
      dy: 6,
      stagger: 28,
      duration: 440,
      delayBase,
      scale: 0.96,
    });
    const catThumb = this.$('.cat-bar > .yk-pill-thumb');
    if (catThumb) {
      animateEntrance([catThumb], { dx: -10, dy: 0, duration: 420, delayBase: delayBase + 15, scale: 0.94 });
    }
  }

  #renderCategories() {
    const bar = this.$('.cat-bar');
    if (!bar) return;
    const c = PUBLIC_COPY.articles;
    renderInto(
      bar,
      html`
        <span class="yk-pill-thumb" aria-hidden="true"></span>
        ${this.#categories.length
          ? html`
              <yukilog-chip
                class="cat-chip"
                tone="ink"
                size="md"
                count="${this.#totalAll}"
                data-cat=""
                ${!this.#category ? 'active' : ''}
              >${c.categoryAll}</yukilog-chip>
              ${this.#categories.map(
                (cat) => html`
                  <yukilog-chip
                    class="cat-chip"
                    tone="ink"
                    size="md"
                    count="${cat.count}"
                    data-cat="${cat.slug}"
                    ${this.#category === cat.slug ? 'active' : ''}
                  >${cat.name}</yukilog-chip>
                `,
              )}
            `
          : ''}
        ${this.#tag
          ? html`<yukilog-chip class="tag-chip" tone="secondary" size="sm" removable data-act="clear-tag">#${this.#tag}</yukilog-chip>`
          : ''}
      `,
    );

    for (const btn of bar.querySelectorAll('[data-cat]')) {
      btn.addEventListener(
        'click',
        () => {
          const nextCat = btn.dataset.cat;
          this.#go({ category: nextCat === this.#category ? '' : nextCat, page: 1 });
        },
        { signal: this.signal },
      );
    }
    bar.querySelector('[data-act="clear-tag"]')?.addEventListener(
      'click',
      () => this.#go({ tag: '', page: 1 }),
      { signal: this.signal },
    );

    if (this.#revealed && !this.#catsEntered && this.#categories.length) {
      requestAnimationFrame(() => {
        this.#syncAllThumbs();
        this.#playCatsEntrance(30);
      });
    }
  }

  #renderShelf({ animate = false } = {}) {
    const shelf = this.#shelf();
    if (!shelf) return;
    shelf.data = {
      layout: this.#layout,
      loading: this.#loading,
      items: this.#items,
      emptyText: PUBLIC_COPY.articles.empty,
      summary: '',
      page: this.#page,
      totalPages: this.#totalPages,
      scope: 'articles',
    };
    if (animate && !this.#loading && this.#items.length && this.#revealed && !isPageEntranceSuppressed()) {
      if (!this.#cardsEntered) {
        this.#cardsEntered = true;
        shelf.playShelfEntrance({ delayBase: 135, footDelayBase: 210 });
      } else {
        shelf.playShelfStagger(this.#pendingDir);
        this.#pendingDir = 0;
      }
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.articles;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="${c.kicker}" title="${c.title}" lead="${c.lead}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <span slot="top-right" class="head-stat" id="articles-total-stat">${c.totalStat(this.#total)}</span>
          <yukilog-button
            slot="bottom-right"
            class="head-sub-btn"
            tone="${bg ? 'secondary' : 'ink'}"
            pill
            data-act="open-subscribe"
          >
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${c.subscribeButton}</span>
          </yukilog-button>
        </yukilog-page-head>

        <div class="toolbar-row">
          <div class="cat-bar" role="navigation" aria-label="${c.categoryFilterAria}">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
          </div>

          <div class="toolbar-right">
            <div class="view-switch" role="group" aria-label="${c.viewSwitchAria}">
              <span class="yk-pill-thumb" aria-hidden="true"></span>
              <button
                type="button"
                data-layout="grid3"
                data-tip="${c.viewGrid3Tip}"
                aria-label="${c.viewGrid3Tip}"
                aria-pressed="${this.#layout === 'grid3' ? 'true' : 'false'}"
              ><yukilog-icon name="grid-3" size="15"></yukilog-icon></button>
              <button
                type="button"
                data-layout="grid2"
                data-tip="${c.viewGrid2Tip}"
                aria-label="${c.viewGrid2Tip}"
                aria-pressed="${this.#layout === 'grid2' ? 'true' : 'false'}"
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

        <yukilog-article-shelf id="articles-shelf" layout="${this.#layout}" scope="articles" loading></yukilog-article-shelf>
      </main>
    `;
  }

  onRendered() {
    this.#syncHead();
    this.#syncControlPressed();
    this.#renderCategories();
    this.#renderShelf();
    requestAnimationFrame(() => this.#syncAllThumbs());

    this.#shelf()?.addEventListener(
      'page-change',
      (e) => {
        if (e.detail?.page) this.#go({ page: e.detail.page });
      },
      { signal: this.signal },
    );

    for (const btn of this.$$('[data-layout]')) {
      btn.addEventListener(
        'click',
        () => {
          if (this.#layout === btn.dataset.layout) return;
          this.#shelf()?.captureFlip?.();
          this.#layout = btn.dataset.layout;
          this.#syncControlPressed();
          this.#renderShelf();
          requestAnimationFrame(() => this.#syncAllThumbs());
        },
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => this.#go({ sort: btn.dataset.sort, page: 1 }), { signal: this.signal });
    }
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => openSubscribeModal(), { signal: this.signal });
  }
}

defineElement('yukilog-page-articles', YukilogPageArticles);
