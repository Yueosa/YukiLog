/** 公开站首页：<yukilog-page-home>
 * - <yukilog-hero> 持久化挂载绝不被重绘销毁，仅局部更新文章流与侧栏数据；
 * - 左栏 01 精选文章栏与右侧 02 最近动态顶部严格平齐吸顶；01/02/03 统一编号体系。 */

import '../components/hero.js';
import '../components/series-spot.js';
import '../components/article-card.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  PAGE_REVEAL_DELAY_MS,
  animateEntrance,
  animateExit,
  animateStagger,
  cancelSmoothScroll,
  isReducedMotion,
  notifyBootPageReady,
  playHeroReveal,
  runSceneTransition,
  smoothScrollTo,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { formatMonthDay, relTime, textFromHtml, truncate } from '../../shared/core/format.js';
import {
  bindAvatarFallbacks,
  buildCommentAvatarChain,
  renderAvatarImg,
} from '../../shared/core/avatar.js';
import { dynamicSharePath } from '../../shared/core/yukilog-share.js';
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
  #listReadyResolvers = [];
  #mounted = false;
  #snapping = false;
  #wheelLockUntil = 0;
  #heroReturnArmedUntil = 0;
  #heroReturnReadyAt = 0;
  #heroReturnHintTimer = 0;
  #settleTimer = 0;
  #revealTimer = 0;
  #contentRevealed = false;
  #feedEntered = false;
  #visitedFeed = false;
  #subEmail = '';
  #subArticles = true;
  #subSeries = true;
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
    clearTimeout(this.#revealTimer);
    clearTimeout(this.#heroReturnHintTimer);
    this.#resolveListReady();
  }

  /** 等待首页精选文章流渲染完成（供反向 Cover FLIP 回首页定位使用）。 */
  whenListReady(timeoutMs = 550) {
    if (!this.#loading && this.$('.feed-list yukilog-article-card')) return Promise.resolve(true);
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

  /** 查找首页精选流中指定 slug 文章卡的封面屏幕矩形（用于反向 Cover FLIP）。 */
  findArticleCoverTarget(slug) {
    if (!slug) return null;
    const card = this.$(`yukilog-article-card[data-slug="${CSS.escape(slug)}"]`);
    return card?.getCoverTarget?.() || null;
  }

  /** 正向 Cover FLIP 离开首页内容区：01 刊头上退、右双面板右滑退场、兄弟卡片轻沉（绝不碰 .rail 的 sticky）。 */
  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    animateExit([this.$('.masthead-minimal')], { dy: -18, scale: 0.985, duration: 175 });
    animateExit(this.$$('.rail > .rail-panel, .rail #rail-sub-host > .rail-sub'), {
      dx: 34,
      scale: 0.975,
      duration: 190,
      stagger: 24,
    });
    const siblings = [];
    for (const item of this.$$('.feed-list > *')) {
      if (item.dataset.slug && item.dataset.slug === activeSlug) {
        item.playCoverLifted?.();
      } else {
        siblings.push(item);
      }
    }
    animateExit(siblings, { dx: -16, dy: 14, scale: 0.965, duration: 185, stagger: 18 });
    return true;
  }

  /** 反向 Cover FLIP 回到首页内容区：目标卡片锁定 0px 静止承接封面缩回，01 刊头/右双面板/兄弟卡片同步空间归位！ */
  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const head = this.$('.masthead-minimal');
    const panels = this.$$('.rail > .rail-panel, .rail #rail-sub-host > .rail-sub');
    if (head) animateEntrance([head], { dx: 0, dy: -18, duration: 420, delayBase: 0, scale: 0.99 });
    if (panels.length) {
      animateEntrance(panels, { dx: 38, dy: 6, stagger: 75, duration: 480, delayBase: 35, scale: 0.978 });
    }
    const siblings = [];
    for (const item of this.$$('.feed-list > *')) {
      if (returnSlug && item.dataset.slug === returnSlug) {
        item.playCopyReturn?.();
      } else {
        siblings.push(item);
      }
    }
    if (siblings.length) {
      animateEntrance(siblings.slice(0, 5), { dx: -18, dy: 20, stagger: 48, duration: 460, delayBase: 25, scale: 0.965 });
    }
    this.#syncSortHeader();
  }

  playCoverReturnLanded(returnSlug) {
    if (!returnSlug || isReducedMotion()) return;
    this.$(`yukilog-article-card[data-slug="${CSS.escape(returnSlug)}"]`)?.playLandedPulse?.();
  }

  #heroHeight() {
    const hero = this.$('yukilog-hero');
    return Math.round(hero?.getBoundingClientRect().height || window.innerHeight);
  }

  /** 首页下方内容区斜切揭示后的分幕入场编排（01 刊头左右对流 → 左精选卡片流 → 右双面板与条目对向落座，绝不碰 .rail 的 sticky）。 */
  #playContentEntrance(force = false) {
    clearTimeout(this.#revealTimer);
    const main = this.$('#home-main');
    main?.classList.remove('is-staging');
    if (this.#contentRevealed && !force) return;
    this.#contentRevealed = true;
    this.#visitedFeed = true;
    this.#syncSortHeader();

    const headLeft = this.$$('.masthead-minimal .sec-no, .masthead-minimal #sort-title');
    const sortTabs = this.$('.masthead-minimal .sort-tabs');
    const cards = this.$$('.feed-list > *');
    const panels = this.$$('.rail > .rail-panel, .rail #rail-sub-host > .rail-sub');

    if (headLeft.length) {
      animateEntrance(headLeft, { dx: -18, dy: 8, stagger: 45, duration: 480, delayBase: 0, scale: 0.99 });
    }
    if (sortTabs) {
      animateEntrance([sortTabs], { dx: 22, dy: 0, duration: 480, delayBase: 55, scale: 0.985 });
    }
    if (!this.#loading && cards.length) {
      this.#feedEntered = true;
      animateEntrance(cards.slice(0, 5), {
        dx: -18,
        dy: 30,
        stagger: 76,
        duration: 580,
        delayBase: 85,
        maxStagger: 320,
        scale: 0.96,
      });
    } else if (force) {
      this.#feedEntered = false;
    }
    if (panels.length) {
      animateEntrance(panels, {
        dx: 36,
        dy: 10,
        stagger: 95,
        duration: 560,
        delayBase: 130,
        scale: 0.978,
      });
    }
    const railItems = [
      ...this.$$('#rail-dynamics-list .dyn-card').slice(0, 4),
      ...this.$$('#rail-pulse-list .pulse-row').slice(0, 4),
    ];
    if (railItems.length) {
      animateEntrance(railItems, {
        dx: 14,
        dy: 8,
        stagger: 34,
        duration: 420,
        delayBase: 245,
        maxStagger: 240,
        scale: 0.99,
      });
    }
  }

  #showHeroReturnHint(durationMs = 2600) {
    const hint = this.$('#hero-return-hint');
    if (!hint) return;
    clearTimeout(this.#heroReturnHintTimer);
    hint.classList.add('is-visible');
    hint.setAttribute('aria-hidden', 'false');
    this.#heroReturnHintTimer = setTimeout(() => {
      this.#hideHeroReturnHint({ disarm: true });
    }, durationMs);
  }

  #hideHeroReturnHint({ disarm = true } = {}) {
    clearTimeout(this.#heroReturnHintTimer);
    this.#heroReturnHintTimer = 0;
    if (disarm) {
      this.#heroReturnArmedUntil = 0;
      this.#heroReturnReadyAt = 0;
    }
    const hint = this.$('#hero-return-hint');
    if (hint) {
      hint.classList.remove('is-visible');
      hint.setAttribute('aria-hidden', 'true');
    }
  }

  /** 统一首屏 ↔ 内容区翻页调度（ENTER 按钮与鼠标滚轮共用 GPU 缓存壁纸樱雪斜切）。 */
  #flipHeroSection(goingDown, origin = {}) {
    if (this.#snapping) return;
    this.#hideHeroReturnHint({ disarm: true });
    const h = this.#heroHeight();
    const targetY = goingDown ? h : 0;
    this.#snapping = true;
    clearTimeout(this.#settleTimer);
    clearTimeout(this.#revealTimer);

    void runSceneTransition(
      () => {
        if (goingDown) {
          if (!isReducedMotion()) {
            this.$('#home-main')?.classList.add('is-staging');
          }
        } else {
          window.dispatchEvent(new CustomEvent('yukilog:hero-stage', { detail: { staging: true } }));
        }
        window.scrollTo({ top: targetY, behavior: 'instant' });
      },
      {
        x: origin.x,
        y: origin.y,
        toHero: !goingDown,
        onRevealStart: () => {
          if (goingDown) {
            if (isReducedMotion()) {
              this.#playContentEntrance(true);
            } else {
              this.#revealTimer = setTimeout(() => {
                this.#playContentEntrance(true);
              }, PAGE_REVEAL_DELAY_MS);
            }
          } else {
            setTimeout(() => {
              if (window.scrollY < 40) playHeroReveal();
            }, 360);
          }
        },
      },
    ).then(() => {
      if (goingDown && this.$('#home-main')?.classList.contains('is-staging')) {
        this.#playContentEntrance(true);
      }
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
   * - 在内容区顶部向上滚 → 首段先稳停内容区顶缘并弹出轻提示（260ms 惯性冷却 + 2.6s 二次上滚确认窗口），防惯性误触回弹；
   * - 二次上滚 → 触发反向樱雪斜切回到首屏并播放全元素水波纹入场；
   * - 若光标在右侧可滚动面板内且面板还能滚，绝不劫持其内部滚轮。
   */
  #onWheel = (event) => {
    if (document.documentElement.dataset.ykModalOpen === '1') return;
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
    const now = performance.now();
    if (this.#snapping || now < this.#wheelLockUntil) {
      if (y < h + 40) event.preventDefault();
      return;
    }

    const projectedY = y + event.deltaY;
    if (event.deltaY > 0) {
      if (this.#heroReturnArmedUntil > 0) {
        this.#hideHeroReturnHint({ disarm: true });
      }
      if (y < h - 8) {
        event.preventDefault();
        this.#flipHeroSection(true, { x: event.clientX, y: event.clientY });
      }
      return;
    }

    if (event.deltaY < 0 && y > 4 && (y <= h + 24 || projectedY < h)) {
      event.preventDefault();
      if (now < this.#heroReturnReadyAt) {
        if (y !== h) window.scrollTo({ top: h, behavior: 'instant' });
        return;
      }
      if (this.#heroReturnArmedUntil <= now) {
        window.scrollTo({ top: h, behavior: 'instant' });
        this.#heroReturnArmedUntil = now + 2600;
        this.#heroReturnReadyAt = now + 260;
        this.#showHeroReturnHint(2600);
        return;
      }
      this.#hideHeroReturnHint({ disarm: true });
      this.#flipHeroSection(false, { x: event.clientX, y: event.clientY });
    }
  };

  /** 兜底纠偏：拖拽滚动条或触控板惯性停在半首屏禁区时自动吸附到 0 或 heroHeight。 */
  #onScrollSettle = () => {
    clearTimeout(this.#settleTimer);
    if (this.#snapping) return;
    const h = this.#heroHeight();
    const y = window.scrollY;
    if (this.#heroReturnArmedUntil > 0 && y > h + 32) {
      this.#hideHeroReturnHint({ disarm: true });
    }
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
      this.#resolveListReady();
      notifyBootPageReady();
    } catch (error) {
      this.#loading = false;
      this.#renderFeed();
      this.#resolveListReady();
      notifyBootPageReady();
      toast.error(error?.message || COMMON_COPY.status.networkError);
    }
  }

  async #changeSort(nextSort) {
    if (nextSort === this.#sort) return;
    const dir = (SORT_ORDER[nextSort] ?? 0) > (SORT_ORDER[this.#sort] ?? 0) ? 1 : -1;
    this.#sort = nextSort;
    window.history.replaceState(window.history.state, '', nextSort === 'featured' ? '/' : `/?sort=${nextSort}`);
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
    } else if (!this.#loading && items.length && this.#contentRevealed && !this.#feedEntered) {
      this.#feedEntered = true;
      animateEntrance(items.slice(0, 5), {
        dx: -18,
        dy: 30,
        stagger: 76,
        duration: 580,
        delayBase: 40,
        maxStagger: 320,
        scale: 0.96,
      });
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
                <a class="dyn-card" href="${dynamicSharePath(dyn)}" data-spa>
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
      const ownerAvatarUrl = this.#site?.avatarUrl || '';
      renderInto(
        pulseHost,
        this.#pulse.length
          ? html`${this.#pulse.map((item) => {
              const isArcade = item.kind === 'arcade';
              const isComment = item.kind === 'comment';
              const chain = isArcade
                ? []
                : buildCommentAvatarChain(item, {
                    ownerAvatarUrl: isComment ? ownerAvatarUrl : '',
                  });
              const tagLabel = isComment
                ? idCopy.pulseTagComment
                : isArcade
                  ? idCopy.pulseTagArcade
                  : idCopy.pulseTagFriend;
              return html`
                <a
                  class="pulse-row"
                  href="${item.targetUrl}"
                  ${/^https?:/.test(item.targetUrl) ? 'target="_blank" rel="noopener noreferrer"' : 'data-spa'}
                >
                  ${isArcade
                    ? html`<span class="pulse-avatar is-arcade" aria-hidden="true"><yukilog-icon name="trophy" size="15"></yukilog-icon></span>`
                    : html`
                        <span class="pulse-avatar" style="background:${paletteFor(item.author)}">
                          ${item.author.slice(0, 1)}
                          ${renderAvatarImg(chain)}
                        </span>
                      `}
                  <div class="pulse-body">
                    <div class="pulse-meta">
                      <span class="pulse-tag is-${item.kind}">${tagLabel}</span>
                      <time>${relTime(item.createdAt)}</time>
                    </div>
                    <span class="pulse-text">
                      ${isComment
                        ? html`<strong>${item.author}</strong> ${idCopy.pulseCommentVerb}${item.targetTitle ? html`《${item.targetTitle}》` : idCopy.pulseDynamicTarget}`
                        : isArcade
                          ? html`<strong>${item.author}</strong> ${idCopy.pulseArcadeVerb}《${item.targetTitle}》${idCopy.pulseArcadeSuffix}${item.score !== null && item.score !== undefined ? html` · <span class="pulse-score">${idCopy.pulseArcadeScore(item.score)}</span>` : ''}`
                          : html`<strong>${item.author}</strong> ${idCopy.pulseFriendVerb}`}
                    </span>
                  </div>
                </a>
              `;
            })}`
          : html`<yukilog-empty text="${idCopy.pulseEmpty}"></yukilog-empty>`,
      );
      bindAvatarFallbacks(pulseHost, { signal: this.signal });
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
                <yukilog-checkbox label="${PUBLIC_COPY.subscribe.series}" data-sc="series" ${this.#subSeries ? 'checked' : ''}></yukilog-checkbox>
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
      subForm.querySelector('[data-sc="series"]')?.addEventListener('change', (e) => { this.#subSeries = e.detail.checked; }, { signal: this.signal });
      subForm.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      subForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!this.#subArticles && !this.#subSeries && !this.#subDynamics) return toast.error(PUBLIC_COPY.subscribe.selectOne);
        try {
          await publicApi.subscribe({
            email: this.#subEmail.trim(),
            subscribe_articles: this.#subArticles,
            subscribe_series: this.#subSeries,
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

      <div class="hero-return-hint" id="hero-return-hint" role="status" aria-live="polite" aria-hidden="true">
        <yukilog-icon name="arrow-up" size="14"></yukilog-icon>
        <span>${PUBLIC_COPY.home.wheelReturnHint}</span>
      </div>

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
