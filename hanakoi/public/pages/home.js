/** 公开站首页：<yukilog-page-home>
 * - <yukilog-hero> 持久化挂载绝不被重绘销毁，仅局部更新文章流与侧栏数据；
 * - 左栏 01 精选文章栏与右侧 02 最近动态顶部严格平齐吸顶；01/02/03 统一编号体系。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateStagger,
  cancelSmoothScroll,
  playHeroReveal,
  runSceneTransition,
  smoothScrollTo,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { formatMonthDay, relTime, textFromHtml, truncate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const SORT_TITLES = PUBLIC_COPY.home.sortTitles;

const SORT_ORDER = Object.freeze({ featured: 0, popular: 1, recent: 2 });

function parseTimeMs(value) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

const sheet = await loadStyleSheet(new URL('./home.css', import.meta.url));

export class YukilogPageHome extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #sort = 'featured';
  #articles = [];
  #totalArticles = 0;
  #featuredSeries = [];
  #dynamics = [];
  #pulse = [];
  #loading = true;
  #mounted = false;
  #snapping = false;
  #wheelLockUntil = 0;
  #settleTimer = 0;
  #contentRevealed = false;
  #visitedFeed = false;
  #subEmail = '';
  #subArticles = true;
  #subDynamics = false;

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    const hero = this.$('yukilog-hero');
    if (hero) hero.site = value;
    this.#renderSubBox();
  }

  onConnect() {
    const sortParam = parseQuery().get('sort');
    if (sortParam && SORT_TITLES[sortParam]) this.#sort = sortParam;
    if (window.scrollY > window.innerHeight * 0.5) {
      this.#contentRevealed = true;
      this.#visitedFeed = true;
    }
    this.addEventListener('yukilog:hero-enter', this.#onHeroEnter, { signal: this.signal });
    window.addEventListener('wheel', this.#onWheel, { passive: false, signal: this.signal });
    window.addEventListener('scroll', this.#onScrollSettle, { passive: true, signal: this.signal });
    void this.#load();
  }

  onDisconnect() {
    cancelSmoothScroll();
    clearTimeout(this.#settleTimer);
  }

  #heroHeight() {
    const hero = this.$('yukilog-hero');
    return Math.round(hero?.getBoundingClientRect().height || window.innerHeight);
  }

  /** 首页下方内容区首次进入时的三拍分幕编排（左刊头 → 左卡片流 → 右双面板，绝不碰 .rail 的 sticky 定位）。 */
  #playContentEntrance(force = false) {
    if (this.#contentRevealed && !force) return;
    this.#contentRevealed = true;
    this.#visitedFeed = true;
    const head = this.$('.masthead-minimal');
    const cards = this.$$('.feed-list > *');
    const panels = this.$$('.rail > .rail-panel, .rail > .rail-sub');
    if (head) {
      animateStagger([head], { direction: 0, distance: 18, duration: 420, delayBase: 0, scale: 0.99 });
    }
    if (cards.length) {
      animateStagger(cards.slice(0, 6), { direction: 0, stagger: 55, distance: 26, duration: 460, delayBase: 60, scale: 0.975 });
    }
    if (panels.length) {
      animateStagger(panels, { direction: 1, stagger: 70, distance: 22, duration: 480, delayBase: 110, scale: 0.985 });
    }
  }

  /** 统一首屏 ↔ 内容区翻页调度（ENTER 按钮与鼠标滚轮共用 GPU 缓存壁纸樱雪斜切）。 */
  #flipHeroSection(goingDown, origin = {}) {
    if (this.#snapping) return;
    const h = this.#heroHeight();
    const targetY = goingDown ? h : 0;
    this.#snapping = true;
    clearTimeout(this.#settleTimer);

    void runSceneTransition(
      () => {
        if (!goingDown) {
          window.dispatchEvent(new CustomEvent('yukilog:hero-stage', { detail: { staging: true } }));
        }
        window.scrollTo({ top: targetY, behavior: 'instant' });
      },
      {
        x: origin.x,
        y: origin.y,
        direction: goingDown ? 1 : -1,
        toHero: !goingDown,
        onRevealStart: () => {
          if (goingDown) {
            this.#playContentEntrance(true);
          } else {
            setTimeout(() => {
              if (window.scrollY < 40) playHeroReveal();
            }, 360);
          }
        },
      },
    ).then(() => {
      this.#snapping = false;
      this.#wheelLockUntil = performance.now() + 360;
    });
  }

  #onHeroEnter = (event) => {
    const { x, y } = event.detail || {};
    this.#flipHeroSection(true, { x, y });
  };

  #snapTo(top) {
    this.#snapping = true;
    clearTimeout(this.#settleTimer);
    const goingDown = top > 0;
    void smoothScrollTo(top, { duration: 720 }).then(({ completed }) => {
      this.#snapping = false;
      this.#wheelLockUntil = performance.now() + 260;
      if (!completed) return;
      if (goingDown) {
        this.#playContentEntrance(false);
      } else if (this.#visitedFeed) {
        playHeroReveal();
      }
    });
  }

  /**
   * 首屏 ↔ 内容区整屏滚轮翻页（与 ENTER 统一采用首屏壁纸樱雪斜切）：
   * - 在首屏向下滚 → 触发樱雪斜切切入内容区顶部并分幕亮相；
   * - 在内容区顶部向上滚 → 触发反向樱雪斜切回到首屏并播放全元素水波纹入场；
   * - 若光标在右侧可滚动面板内且面板还能滚，绝不劫持其内部滚轮。
   */
  #onWheel = (event) => {
    if (event.ctrlKey || Math.abs(event.deltaY) < 4) return;
    const path = event.composedPath();
    const scrollBox = path.find((el) => el instanceof HTMLElement && el.classList?.contains('rail-scroll'));
    if (scrollBox) {
      const canUp = scrollBox.scrollTop > 0;
      const canDown = scrollBox.scrollTop + scrollBox.clientHeight < scrollBox.scrollHeight - 1;
      if ((event.deltaY < 0 && canUp) || (event.deltaY > 0 && canDown)) return;
    }

    const h = this.#heroHeight();
    const y = window.scrollY;
    if (this.#snapping || performance.now() < this.#wheelLockUntil) {
      if (y < h + 40) event.preventDefault();
      return;
    }

    const projectedY = y + event.deltaY;
    if (event.deltaY > 0 && y < h - 8) {
      event.preventDefault();
      this.#flipHeroSection(true, { x: event.clientX, y: event.clientY });
    } else if (event.deltaY < 0 && y > 4 && (y <= h + 24 || projectedY < h)) {
      event.preventDefault();
      this.#flipHeroSection(false, { x: event.clientX, y: event.clientY });
    }
  };

  /** 兜底纠偏：拖拽滚动条或触控板惯性停在半首屏禁区时自动吸附到 0 或 heroHeight。 */
  #onScrollSettle = () => {
    clearTimeout(this.#settleTimer);
    if (this.#snapping) return;
    const h = this.#heroHeight();
    const y = window.scrollY;
    if (y > 8 && y < h - 8) {
      this.#settleTimer = setTimeout(() => {
        if (this.#snapping) return;
        const cur = window.scrollY;
        const hh = this.#heroHeight();
        if (cur > 8 && cur < hh - 8) {
          this.#snapTo(cur < hh * 0.5 ? 0 : hh);
        }
      }, 160);
    }
  };

  async #load() {
    this.#loading = true;
    this.#renderFeed();
    try {
      const pageSize = this.#sort === 'featured' ? 50 : 12;
      const [arts, sers, dyns, pls] = await Promise.all([
        publicApi.articles({ sort: this.#sort, pageSize }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 10 }),
        publicApi.pulse(),
      ]);
      this.#articles = arts.items || [];
      this.#totalArticles = arts.total || this.#articles.length;
      this.#featuredSeries = (sers.items || []).filter((s) => s.featured);
      this.#dynamics = dyns.items || [];
      this.#pulse = pls.items || [];
      this.#loading = false;
      this.#renderFeed();
      this.#renderRail();
    } catch (error) {
      this.#loading = false;
      this.#renderFeed();
      toast.error(error?.message || COMMON_COPY.status.networkError);
    }
  }

  async #changeSort(nextSort) {
    if (nextSort === this.#sort) return;
    const dir = (SORT_ORDER[nextSort] ?? 0) > (SORT_ORDER[this.#sort] ?? 0) ? 1 : -1;
    this.#sort = nextSort;
    window.history.replaceState(null, '', nextSort === 'featured' ? '/' : `/?sort=${nextSort}`);
    this.#syncSortHeader();
    this.#loading = true;
    this.#renderFeed();
    try {
      const res = await publicApi.articles({ sort: this.#sort, pageSize: this.#sort === 'featured' ? 50 : 12 });
      this.#articles = res.items || [];
      this.#totalArticles = res.total || this.#articles.length;
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.#renderFeed(dir);
    }
  }

  #visibleEntries() {
    if (this.#sort !== 'featured') {
      return this.#articles.slice(0, 8).map((article) => ({ kind: 'article', item: article }));
    }
    const featuredArticles = this.#articles.filter((a) => a.featured);
    if (!this.#featuredSeries.length && !featuredArticles.length) {
      return this.#articles.slice(0, 8).map((article) => ({ kind: 'article', item: article }));
    }
    const entries = [
      ...this.#featuredSeries.map((series, order) => ({
        kind: 'series',
        item: series,
        time: parseTimeMs(series.latestAt),
        order,
      })),
      ...featuredArticles.map((article, order) => ({
        kind: 'article',
        item: article,
        time: parseTimeMs(article.publishedAt),
        order,
      })),
    ];
    entries.sort((a, b) => {
      if (b.time !== a.time) return b.time - a.time;
      if (a.kind !== b.kind) return a.kind === 'series' ? -1 : 1;
      return a.order - b.order;
    });
    return entries;
  }

  #syncSortHeader() {
    const titleEl = this.$('#sort-title');
    if (titleEl) titleEl.textContent = SORT_TITLES[this.#sort] || SORT_TITLES.featured;
    for (const btn of this.$$('[data-sort]')) {
      btn.setAttribute('aria-pressed', btn.dataset.sort === this.#sort ? 'true' : 'false');
    }
    requestAnimationFrame(() => {
      syncPillThumb(this.$('.sort-tabs'), this.$('.sort-tabs button[aria-pressed="true"]'), 'home:sort');
    });
  }

  #bindSpaLinks(container) {
    for (const a of container.querySelectorAll('a[data-spa]')) {
      a.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }

  #renderFeed(animDir = null) {
    const host = this.$('#feed-body');
    if (!host) return;
    const artCopy = PUBLIC_COPY.articles;
    const idCopy = PUBLIC_COPY.identity;
    const entries = this.#visibleEntries();
    const shownArticles = entries.filter((entry) => entry.kind === 'article').length;
    const firstIsSeries = entries[0]?.kind === 'series';

    renderInto(
      host,
      html`
        ${this.#loading
          ? html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`
          : entries.length
            ? html`
                <div class="feed-list">
                  ${entries.map((entry) =>
                    entry.kind === 'series'
                      ? html`<yukilog-series-spot variant="banner" data-series-slug="${entry.item.slug}"></yukilog-series-spot>`
                      : html`<yukilog-article-card data-slug="${entry.item.slug}"></yukilog-article-card>`,
                  )}
                </div>
                ${this.#totalArticles > shownArticles
                  ? html`<div class="feed-more-wrap"><a class="feed-more" href="/articles" data-spa>${idCopy.allArticles} →</a></div>`
                  : ''}
              `
            : html`<yukilog-empty text="${artCopy.empty}"></yukilog-empty>`}
      `,
    );

    const items = [...host.querySelectorAll('.feed-list > *')];
    let articleIndex = 0;
    items.forEach((el, index) => {
      const entry = entries[index];
      if (!entry) return;
      if (entry.kind === 'series') {
        el.data = { series: entry.item, chapters: null };
      } else {
        el.data = {
          article: entry.item,
          reversed: firstIsSeries ? articleIndex % 2 === 0 : articleIndex % 2 === 1,
        };
        articleIndex += 1;
      }
    });
    this.#bindSpaLinks(host);
    if (!this.#loading && animDir !== null) {
      animateStagger(items, { direction: animDir, stagger: 32, distance: 20 });
    }
  }

  #renderRail() {
    const dynHost = this.$('#rail-dynamics-list');
    if (dynHost) {
      renderInto(
        dynHost,
        this.#dynamics.length
          ? html`${this.#dynamics.map((dyn) => {
              const thumbs = (dyn.mediaCardUrls?.length ? dyn.mediaCardUrls : dyn.mediaUrls) || [];
              const shown = thumbs.slice(0, 3);
              const overflow = thumbs.length - shown.length;
              return html`
                <a class="dyn-card" href="/dynamics#dynamic-${dyn.id}" data-spa>
                  <div class="dyn-head">
                    <time>${formatMonthDay(dyn.createdAt)}</time>
                    ${dyn.mood ? html`<span class="dyn-mood">${dyn.mood}</span>` : ''}
                  </div>
                  <p class="dyn-text">${truncate(textFromHtml(dyn.contentHtml), 76)}</p>
                  ${shown.length
                    ? html`
                        <div class="dyn-thumbs">
                          ${shown.map((url, idx) => html`
                            <span class="dyn-thumb">
                              <img src="${url}" alt="" loading="lazy">
                              ${idx === shown.length - 1 && overflow > 0
                                ? html`<span class="dyn-thumb-more">+${overflow}</span>`
                                : ''}
                            </span>
                          `)}
                        </div>
                      `
                    : ''}
                </a>
              `;
            })}`
          : html`<yukilog-empty text="${PUBLIC_COPY.dynamics.empty}"></yukilog-empty>`,
      );
      this.#bindSpaLinks(dynHost);
    }

    const pulseHost = this.$('#rail-pulse-list');
    if (pulseHost) {
      const idCopy = PUBLIC_COPY.identity;
      renderInto(
        pulseHost,
        this.#pulse.length
          ? html`${this.#pulse.map(
              (item) => html`
                <a
                  class="pulse-row"
                  href="${item.targetUrl}"
                  ${/^https?:/.test(item.targetUrl) ? 'target="_blank" rel="noopener noreferrer"' : 'data-spa'}
                >
                  <span class="pulse-avatar" style="background:${paletteFor(item.author)}">
                    ${item.author.slice(0, 1)}
                    ${item.avatarUrl ? html`<img src="${item.avatarUrl}" alt="" loading="lazy" data-fallback-img>` : ''}
                  </span>
                  <div class="pulse-body">
                    <div class="pulse-meta">
                      <span class="pulse-tag is-${item.kind}">${item.kind === 'comment' ? idCopy.pulseTagComment : idCopy.pulseTagFriend}</span>
                      <time>${relTime(item.createdAt)}</time>
                    </div>
                    <span class="pulse-text">
                      ${item.kind === 'comment'
                        ? html`<strong>${item.author}</strong> ${idCopy.pulseCommentVerb}${item.targetTitle ? html`《${item.targetTitle}》` : idCopy.pulseDynamicTarget}`
                        : html`<strong>${item.author}</strong> ${idCopy.pulseFriendVerb}`}
                    </span>
                  </div>
                </a>
              `,
            )}`
          : html`<yukilog-empty text="${idCopy.pulseEmpty}"></yukilog-empty>`,
      );
      for (const img of pulseHost.querySelectorAll('img[data-fallback-img]')) {
        img.addEventListener('error', () => img.remove(), { once: true, signal: this.signal });
      }
      this.#bindSpaLinks(pulseHost);
    }
  }

  #renderSubBox() {
    const host = this.$('#rail-sub-host');
    if (!host) return;
    if (!this.#site?.mailEnabled) {
      host.replaceChildren();
      return;
    }
    renderInto(
      host,
      html`
        <section class="rail-sub">
          <form class="sub-form" id="sub-form">
            <input type="email" placeholder="${PUBLIC_COPY.subscribe.emailPlaceholder}" value="${this.#subEmail}" required>
            <div class="sub-row">
              <div class="sub-checks">
                <yukilog-checkbox label="${PUBLIC_COPY.subscribe.articles}" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                <yukilog-checkbox label="${PUBLIC_COPY.subscribe.dynamics}" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
              </div>
              <button class="sub-submit" type="submit">${PUBLIC_COPY.subscribe.submit}</button>
            </div>
          </form>
        </section>
      `,
    );
    const subForm = host.querySelector('#sub-form');
    if (subForm) {
      subForm.querySelector('input[type="email"]')?.addEventListener('input', (e) => { this.#subEmail = e.target.value; }, { signal: this.signal });
      subForm.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      subForm.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      subForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!this.#subArticles && !this.#subDynamics) return toast.error(PUBLIC_COPY.subscribe.selectOne);
        try {
          await publicApi.subscribe({
            email: this.#subEmail.trim(),
            subscribe_articles: this.#subArticles,
            subscribe_dynamics: this.#subDynamics,
          });
          this.#subEmail = '';
          toast.success(PUBLIC_COPY.subscribe.submitted);
          this.#renderSubBox();
        } catch (err) {
          toast.error(err?.message || COMMON_COPY.status.unknownError);
        }
      }, { signal: this.signal });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;

    const idCopy = PUBLIC_COPY.identity;
    const artCopy = PUBLIC_COPY.articles;

    return html`
      <yukilog-hero></yukilog-hero>

      <div class="grid-feed-rail" id="home-main">
        <main class="feed-col">
          <header class="masthead-minimal">
            <span class="sec-no">01</span>
            <h2 id="sort-title">${SORT_TITLES[this.#sort] || SORT_TITLES.featured}</h2>
            <div class="sort-tabs" role="group" aria-label="${PUBLIC_COPY.home.sortAria}">
              <span class="yk-pill-thumb" aria-hidden="true"></span>
              ${[
                ['featured', artCopy.sortFeatured],
                ['popular', artCopy.sortPopular],
                ['recent', artCopy.sortRecent],
              ].map(
                ([val, label]) => html`
                  <button type="button" data-sort="${val}" aria-pressed="${this.#sort === val ? 'true' : 'false'}">${label}</button>
                `,
              )}
            </div>
          </header>

          <div id="feed-body"></div>
        </main>

        <aside class="rail">
          <section class="rail-panel rail-panel-dynamics">
            <header class="rail-panel-head">
              <h3 class="panel-title"><span class="panel-no">02</span>${idCopy.recentDynamicsKicker}</h3>
              <a class="strip-more" href="/dynamics" data-spa>${idCopy.allDynamics}</a>
            </header>
            <div class="rail-scroll" id="rail-dynamics-list"></div>
          </section>

          <section class="rail-panel rail-panel-pulse">
            <header class="rail-panel-head">
              <h3 class="panel-title"><span class="panel-no">03</span>${idCopy.pulseKicker}</h3>
            </header>
            <div class="rail-scroll" id="rail-pulse-list"></div>
          </section>

          <div id="rail-sub-host"></div>
        </aside>
      </div>
    `;
  }

  onRendered() {
    const hero = this.$('yukilog-hero');
    if (hero && this.#site) hero.site = this.#site;

    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => void this.#changeSort(btn.dataset.sort), { signal: this.signal });
    }
    this.#bindSpaLinks(this.root);
    this.#syncSortHeader();
    this.#renderFeed();
    this.#renderRail();
    this.#renderSubBox();
  }
}

defineElement('yukilog-page-home', YukilogPageHome);
