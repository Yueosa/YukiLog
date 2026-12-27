/**
 * 公开站文章页：<yukilog-page-articles>
 * - 桌面端 100dvh 杂志展柜（pageSize = 6），持久化外壳 + 局部更新，切换排序/分类/翻页/布局零刊头重播；
 * - 樱雪斜切后分幕编排：刊头揭幕 → 工具带左右对流落位 → 6 张画报卡斜角波浪铺陈 → 底部分页浮现；
 * - 支持 3×2 画报竖卡与 2×3 紧凑横卡一键 FLIP 变形切换与方向性翻页错落滑入。
 */

import '../components/page-head.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateEntrance,
  animateExit,
  animateStagger,
  armCoverTransition,
  captureRects,
  isPageEntranceSuppressed,
  isReducedMotion,
  measureCoverOrigin,
  notifyBootPageReady,
  onPageReveal,
  playFlip,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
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
  #listReadyResolvers = [];
  #shellMounted = false;
  #revealed = isReducedMotion() || isPageEntranceSuppressed();
  #catsEntered = isPageEntranceSuppressed();
  #cardsEntered = isPageEntranceSuppressed();
  #pendingDir = 0;
  #pendingFlip = null;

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

    if (nextPage !== this.#page) {
      this.#pendingDir = nextPage > this.#page ? 1 : -1;
    } else {
      this.#pendingDir = 0;
    }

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
      this.#renderPager();
      this.#renderShelf();
      this.#resolveListReady();
      notifyBootPageReady();
      requestAnimationFrame(() => this.#syncAllThumbs());
    }
  }

  /** 等待当前页文章卡片渲染完成（供反向 Cover FLIP 缩回原卡片定位使用）。 */
  whenListReady(timeoutMs = 550) {
    if (!this.#loading && this.$('.shelf .card')) return Promise.resolve(true);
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

  /** 返回指定文章 slug 卡片封面的视口几何（不在视口内则返回 null）。 */
  findArticleCoverTarget(slug) {
    if (!slug) return null;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(slug)}"]`);
    const coverEl = card?.querySelector('.card-cover');
    if (!coverEl) return null;
    const r = coverEl.getBoundingClientRect();
    if (r.width < 20 || r.height < 20 || r.bottom < 48 || r.top > window.innerHeight - 24) return null;
    return {
      el: coverEl,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      radius: getComputedStyle(coverEl).borderRadius || '12px',
    };
  }

  /** 正向 Cover FLIP 起飞前：刊头与工具带向上轻退，兄弟卡片四周微沉退让，突出升起的封面。 */
  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    animateExit([this.$('yukilog-page-head')], { dy: -18, scale: 0.985, duration: 180 });
    animateExit([this.$('.toolbar-row')], { dy: -12, scale: 0.99, duration: 170 });
    animateExit([this.$('.pager-wrap')], { dy: 16, scale: 0.98, duration: 165 });
    const siblings = [];
    for (const card of this.$$('.shelf .card')) {
      if (card.dataset.flipId === activeSlug) {
        const cov = card.querySelector('.card-cover');
        if (cov) cov.style.visibility = 'hidden';
        animateExit([card.querySelector('.card-body')], { dy: 10, scale: 0.98, duration: 150 });
        animateExit([card], { scale: 1, duration: 165 });
      } else {
        siblings.push(card);
      }
    }
    animateExit(siblings, { dy: 16, scale: 0.955, duration: 185, stagger: 16, maxStagger: 64 });
    return true;
  }

  /** 反向 Cover FLIP 返回展柜：目标卡保持 0px 静止承接封面缩回，刊头/工具带/兄弟卡片空间同步归位！ */
  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const head = this.$('yukilog-page-head');
    const catBar = this.$('.cat-bar');
    const toolbarRight = this.$('.toolbar-right');
    const pager = this.$('.pager-wrap');
    if (head) animateEntrance([head], { dx: 0, dy: -18, duration: 420, delayBase: 0, scale: 0.99 });
    if (catBar) animateEntrance([catBar], { dx: -20, dy: 0, duration: 400, delayBase: 35, scale: 0.99 });
    if (toolbarRight) animateEntrance([toolbarRight], { dx: 22, dy: 0, duration: 400, delayBase: 45, scale: 0.99 });
    if (pager) animateEntrance([pager], { dx: 0, dy: 16, duration: 380, delayBase: 140, scale: 0.985 });

    const siblings = [];
    for (const card of this.$$('.shelf .card')) {
      if (returnSlug && card.dataset.flipId === returnSlug) {
        const body = card.querySelector('.card-body');
        if (body) animateEntrance([body], { dx: 0, dy: 12, duration: 380, delayBase: 90, scale: 0.99 });
      } else {
        siblings.push(card);
      }
    }
    if (siblings.length) {
      animateEntrance(siblings, { dx: 0, dy: 24, stagger: 38, duration: 460, delayBase: 30, scale: 0.955 });
    }
    requestAnimationFrame(() => this.#syncAllThumbs());
  }

  playCoverReturnLanded(returnSlug) {
    if (!returnSlug || isReducedMotion()) return;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(returnSlug)}"]`);
    if (!card || typeof card.animate !== 'function') return;
    card.animate(
      [
        { boxShadow: '0 16px 34px -16px color-mix(in srgb, var(--yk-color-primary) 42%, transparent)' },
        { boxShadow: '0 2px 10px rgb(28 39 51 / 4%)' },
      ],
      { duration: 420, easing: 'ease-out' },
    );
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

  /** 首进斜切揭示后的杂志展柜分幕入场：刊头 → 工具带左右对流 → 卡片斜角波浪 → 底部分页。 */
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
      this.#playCardsEntrance(true);
      this.#playPagerEntrance(285);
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

  #playCardsEntrance(isInitial = false) {
    const cards = this.$$('.shelf .card');
    if (!cards.length) return;
    if (isInitial) {
      this.#cardsEntered = true;
      const cols = this.#layout === 'grid-2' ? 2 : 3;
      animateEntrance(cards, {
        dx: -14,
        dy: 24,
        duration: 540,
        delayBase: 135,
        scale: 0.955,
        delayForIndex: (i) => Math.min((Math.floor(i / cols) + (i % cols)) * 56, 280),
      });
      return;
    }
    animateStagger(cards, { direction: this.#pendingDir, stagger: 32, distance: 26 });
    this.#pendingDir = 0;
  }

  #playPagerEntrance(delayBase = 160) {
    const pager = this.$('.pager-wrap');
    if (pager) {
      animateEntrance([pager], { dx: 0, dy: 14, duration: 440, delayBase, scale: 0.985 });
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
      btn.addEventListener('click', () => {
        const nextCat = btn.dataset.cat;
        this.#go({ category: nextCat === this.#category ? '' : nextCat, page: 1 });
      }, { signal: this.signal });
    }
    bar.querySelector('[data-act="clear-tag"]')?.addEventListener('click', () => this.#go({ tag: '', page: 1 }), { signal: this.signal });

    if (this.#revealed && !this.#catsEntered && this.#categories.length) {
      requestAnimationFrame(() => {
        this.#syncAllThumbs();
        this.#playCatsEntrance(30);
      });
    }
  }

  #renderShelf() {
    const wrap = this.$('.shelf-wrap');
    if (!wrap) return;
    const c = PUBLIC_COPY.articles;

    renderInto(
      wrap,
      this.#loading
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
                          : html`<yukilog-cover class="cover-fallback" fill seed="${art.slug}"></yukilog-cover>`}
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
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`,
    );

    for (const a of wrap.querySelectorAll('a[data-spa]')) {
      const slug = a.dataset.flipId || '';
      if (slug) {
        let hoverTimer = 0;
        a.addEventListener('pointerenter', () => {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => void publicApi.prefetchArticle(slug), 75);
        }, { passive: true, signal: this.signal });
        a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), { passive: true, signal: this.signal });
        a.addEventListener('pointerdown', () => {
          clearTimeout(hoverTimer);
          void publicApi.prefetchArticle(slug);
        }, { passive: true, signal: this.signal });
      }
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const slug = a.dataset.flipId || '';
        const coverEl = a.querySelector('.card-cover');
        if (slug && coverEl) {
          const item = this.#items.find((it) => it.slug === slug);
          armCoverTransition(
            measureCoverOrigin(coverEl, {
              kind: 'article',
              slug,
              src: item?.coverUrl || '',
              bgStyle: item?.coverUrl ? '' : paletteFor(slug),
            }),
          );
        }
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }

    if (this.#pendingFlip) {
      const rects = this.#pendingFlip;
      this.#pendingFlip = null;
      playFlip(this.root, rects);
    } else if (!this.#loading && this.#items.length && this.#revealed && !isPageEntranceSuppressed()) {
      const isInitial = !this.#cardsEntered;
      this.#playCardsEntrance(isInitial);
      if (isInitial) this.#playPagerEntrance(210);
    }
  }

  #renderPager() {
    const host = this.$('#articles-pager-host');
    if (!host) return;
    renderInto(
      host,
      this.#totalPages > 1
        ? html`
            <div class="pager-wrap">
              <yukilog-pager scope="articles" page="${this.#page}" total-pages="${this.#totalPages}"></yukilog-pager>
            </div>
          `
        : '',
    );
    host.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#go({ page: e.detail.page });
    }, { signal: this.signal });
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

        <div class="shelf-wrap"></div>
        <div class="pager-host" id="articles-pager-host"></div>
      </main>
    `;
  }

  onRendered() {
    this.#syncHead();
    this.#syncControlPressed();
    this.#renderCategories();
    this.#renderShelf();
    this.#renderPager();
    requestAnimationFrame(() => this.#syncAllThumbs());

    for (const btn of this.$$('[data-layout]')) {
      btn.addEventListener('click', () => {
        if (this.#layout === btn.dataset.layout) return;
        this.#pendingFlip = captureRects(this.root);
        this.#layout = btn.dataset.layout;
        this.#syncControlPressed();
        this.#renderShelf();
        requestAnimationFrame(() => this.#syncAllThumbs());
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => this.#go({ sort: btn.dataset.sort, page: 1 }), { signal: this.signal });
    }
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => openSubscribeModal(), { signal: this.signal });
  }
}

defineElement('yukilog-page-articles', YukilogPageArticles);
