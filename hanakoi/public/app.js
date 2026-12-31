/**
 * 公开站互动版入口外壳：<yukilog-app>
 * - 外壳 DOM 仅初始化挂载一次，绝不因 site 数据异步到达而销毁重建 <yukilog-prelude> 或当前页面！
 * - 顶部三胶囊全站常驻：左(头像+名字单击→首页、长按→管理台 + 书简版小胶囊 + 订阅铃铛) · 中(主导航) · 右(重构 · 叙事 · 幻想)，移除底部页脚。
 */

import '../shared/components/public.js';
import './components/prelude.js';
import './components/transition-stage.js';
import { openSubscribeModal } from './components/subscribe-loader.js';

import { YukilogElement, defineElement, loadStyleSheet } from '../shared/core/element.js';
import { html, renderInto } from '../shared/core/html.js';
import {
  PAGE_REVEAL_DELAY_MS,
  animatePageEnter,
  clearPageRevealStage,
  consumeBookFlip,
  consumeCoverTransition,
  isPageRevealStaged,
  isReducedMotion,
  playHeroReveal,
  runCoverReturnTransition,
  runCoverTransition,
  runSceneTransition,
  setSuppressPageEntrance,
  smoothScrollTo,
  stagePageReveal,
  syncPillThumb,
  triggerPageReveal,
} from '../shared/core/motion.js';
import {
  ensureCurrentNavState,
  getSavedScrollYForCurrent,
  registerRouteOriginResolver,
  restoreScrollForCurrent,
  setDefaultBackLabel,
} from '../shared/core/nav-state.js';
import { navigatePath } from '../shared/core/router.js';
import { PUBLIC_COPY } from '../shared/copy/public.js';
import { COMMON_COPY } from '../shared/copy/common.js';
import { publicApi } from './api/client.js';

registerRouteOriginResolver((path) => {
  const o = PUBLIC_COPY.navOrigins;
  if (path === '/') return o.home;
  if (path === '/articles') return o.articles;
  if (path.startsWith('/articles/')) return o.article;
  if (path === '/series') return o.series;
  if (path.startsWith('/series/')) return o.seriesDetail;
  if (path === '/dynamics' || path.startsWith('/dynamics/')) return o.dynamics;
  if (path === '/friends') return o.friends;
  if (path === '/search') return o.search;
  if (path === '/arcade') return o.arcade;
  return COMMON_COPY.nav.backPrev;
});
setDefaultBackLabel(PUBLIC_COPY.navOrigins.articles);

const ROUTE_LOADERS = Object.freeze({
  home: () => import('./pages/home.js'),
  articles: () => import('./pages/articles.js'),
  article: () => import('./pages/article-detail.js'),
  series: () => import('./pages/series.js'),
  'series-detail': () => import('./pages/series.js'),
  dynamics: () => import('./pages/dynamics.js'),
  friends: () => import('./pages/friends.js'),
  search: () => import('./pages/search.js'),
  arcade: () => import('./arcade/hub.js'),
  'not-found': () => import('./pages/not-found.js'),
});

const routeModulePromises = new Map();

function ensureRouteLoaded(routeName) {
  const key = routeName === 'series-detail' ? 'series' : (ROUTE_LOADERS[routeName] ? routeName : 'home');
  if (!routeModulePromises.has(key)) {
    routeModulePromises.set(key, ROUTE_LOADERS[key]());
  }
  return routeModulePromises.get(key);
}

const NAV = Object.freeze([
  { key: 'home', label: PUBLIC_COPY.nav.home, href: '/', icon: 'home' },
  { key: 'articles', label: PUBLIC_COPY.nav.articles, href: '/articles', icon: 'article' },
  { key: 'series', label: PUBLIC_COPY.nav.series, href: '/series', icon: 'series' },
  { key: 'dynamics', label: PUBLIC_COPY.nav.dynamics, href: '/dynamics', icon: 'dynamic' },
  { key: 'friends', label: PUBLIC_COPY.nav.friends, href: '/friends', icon: 'link' },
]);

const NAV_ORDER = Object.freeze({
  home: 0,
  articles: 1,
  series: 2,
  dynamics: 3,
  friends: 4,
  search: 5,
});

function matchRoute(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { name: 'home' };
  if (path === '/articles') return { name: 'articles' };
  if (path.startsWith('/articles/')) return { name: 'article', slug: decodeURIComponent(path.slice('/articles/'.length)) };
  if (path === '/series') return { name: 'series' };
  if (path.startsWith('/series/')) return { name: 'series-detail', slug: decodeURIComponent(path.slice('/series/'.length)) };
  if (path === '/dynamics') return { name: 'dynamics', focus: '' };
  if (path.startsWith('/dynamics/')) {
    return { name: 'dynamics', focus: decodeURIComponent(path.slice('/dynamics/'.length)) };
  }
  if (path === '/friends') return { name: 'friends' };
  if (path === '/search') return { name: 'search' };
  if (path === '/arcade') return { name: 'arcade' };
  if (path === '/404') return { name: 'not-found', missingPath: '' };
  return { name: 'not-found', missingPath: path };
}

const sheet = await loadStyleSheet(new URL('./app.css', import.meta.url));

export class YukilogApp extends YukilogElement {
  static styles = [sheet];

  #coverMountHeld = false;
  #site = null;
  #route = matchRoute(window.location.pathname);
  #pastHero = false;
  #mobileOpen = false;
  #shellMounted = false;
  #currentRouteKey = '';
  #prevNavKey = '';
  #navSeq = 0;
  #navChoreoTimer = 0;
  #idlePreloadScheduled = false;
  #idlePreloadTimer = 0;
  #idlePreloadCallback = 0;
  #immersiveNoticePending = false;
  #immersiveNoticeTimer = 0;
  #immersiveNoticeShowTimer = 0;
  #immersiveNoticeHideTimer = 0;
  #identityChargeTimer = 0;
  #identityFireTimer = 0;
  #identityPulseTimer = 0;
  #identityFlagTimer = 0;

  #scheduleIdleRoutePreload() {
    if (this.#idlePreloadScheduled) return;
    this.#idlePreloadScheduled = true;
    const connection = navigator.connection;
    if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return;
    // Only warm likely destinations; every import gets a fresh idle opportunity.
    const queue = ['articles', 'series'];
    const schedule = () => {
      if (!this.isConnected || !queue.length) return;
      const run = (deadline) => {
        if (!this.isConnected) return;
        if (document.hidden || deadline?.timeRemaining() < 12 || navigator.scheduling?.isInputPending?.()) {
          this.#idlePreloadTimer = setTimeout(schedule, 1000);
          return;
        }
        const key = queue.shift();
        void ensureRouteLoaded(key).catch(() => {}).finally(schedule);
      };
      if (window.requestIdleCallback) this.#idlePreloadCallback = window.requestIdleCallback(run);
      else this.#idlePreloadTimer = setTimeout(() => run(), 1500);
    };
    this.#idlePreloadTimer = setTimeout(schedule, 1500);
  }

  #playNavChoreo() {
    const corners = this.$('.nav-corners');
    if (!corners) return;
    clearTimeout(this.#navChoreoTimer);
    corners.classList.remove('is-waiting', 'is-choreo');
    void corners.offsetWidth;
    corners.classList.add('is-choreo');
    this.#navChoreoTimer = setTimeout(() => {
      corners.classList.remove('is-choreo');
    }, 1160);
  }

  onDisconnect() {
    clearTimeout(this.#idlePreloadTimer);
    if (this.#idlePreloadCallback) window.cancelIdleCallback?.(this.#idlePreloadCallback);
    this.#idlePreloadScheduled = false;
    clearTimeout(this.#navChoreoTimer);
    clearTimeout(this.#immersiveNoticeTimer);
    clearTimeout(this.#immersiveNoticeShowTimer);
    clearTimeout(this.#immersiveNoticeHideTimer);
    clearTimeout(this.#identityChargeTimer);
    clearTimeout(this.#identityFireTimer);
    clearTimeout(this.#identityPulseTimer);
    clearTimeout(this.#identityFlagTimer);
    this.#setArcadeFullscreen(false);
  }

  #setArcadeFullscreen(active) {
    const enabled = Boolean(active);
    this.$('.nav-bar')?.classList.toggle('is-arcade-fullscreen', enabled);
    this.$('.nav-corners')?.classList.toggle('is-arcade-fullscreen', enabled);
    this.$('.to-top')?.classList.toggle('is-arcade-fullscreen', enabled);
  }

  #armImmersiveNoticeDismiss() {
    clearTimeout(this.#immersiveNoticeTimer);
    this.#immersiveNoticeTimer = setTimeout(() => {
      this.#dismissImmersiveNotice();
    }, 12000);
  }

  #revealImmersiveNotice() {
    const el = this.$('.mode-notice');
    if (!el || !this.isConnected) return;
    clearTimeout(this.#immersiveNoticeHideTimer);
    el.hidden = false;
    requestAnimationFrame(() => {
      if (!this.isConnected || el.hidden) return;
      el.classList.add('show');
    });
    this.#armImmersiveNoticeDismiss();
  }

  #dismissImmersiveNotice() {
    const el = this.$('.mode-notice');
    clearTimeout(this.#immersiveNoticeTimer);
    clearTimeout(this.#immersiveNoticeShowTimer);
    clearTimeout(this.#immersiveNoticeHideTimer);
    if (!el || el.hidden) return;
    el.classList.remove('show');
    this.#immersiveNoticeHideTimer = setTimeout(() => {
      if (this.isConnected) el.hidden = true;
    }, 280);
  }

  onConnect() {
    window.addEventListener('yukilog:subscribe-ready', () => {
      const modal = this.$('yukilog-subscribe-modal');
      if (modal && this.#site) modal.site = this.#site;
    }, { signal: this.signal });
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    ensureCurrentNavState();
    this.#pastHero = this.#route.name !== 'home';
    // 冷启动首帧并行拉取当前路由 JS 模块、当前页业务 API 与站点元信息，彻底消灭串行瀑布
    void ensureRouteLoaded(this.#route.name);
    publicApi.prefetchRoute(`${window.location.pathname}${window.location.search}`);

    const onRoute = (event) => {
      const isPop = event?.type === 'popstate';
      const prevRoute = this.#route;
      const prevKey = this.#activeNavKey();
      const prevRouteKey = this.#currentRouteKey;
      const nextRoute = matchRoute(window.location.pathname);
      const nextRouteKey = `${nextRoute.name}:${nextRoute.slug || ''}`;
      const returningHomeFromFeed =
        nextRoute.name === 'home' && prevRouteKey === 'home:' && window.scrollY > 40 && !window.location.hash;
      // Back can arrive before a pending cover flight has mounted its article.
      // Recreate the retained source page: its exit animations and hidden cover
      // must not survive cancellation of the pending navigation.
      const cancelledPendingMount = isPop && nextRouteKey === prevRouteKey
        && `${prevRoute.name}:${prevRoute.slug || ''}` !== nextRouteKey;
      const pageChanged = nextRouteKey !== prevRouteKey || cancelledPendingMount;
      const savedPopScrollY = isPop ? getSavedScrollYForCurrent() : 0;

      // 在切换路由前先捕获来源页与已登记的共享变形/书页翻篇意图
      const prevPage = this.$('.content')?.firstElementChild || null;
      const coverOrigin = !isPop && nextRoute.name === 'article'
        ? consumeCoverTransition('article', nextRoute.slug)
        : null;
      const bookFlipDir = !isPop && prevRoute.name === 'article' && nextRoute.name === 'article'
        ? consumeBookFlip()
        : 0;
      const canCoverReturn =
        isPop
        && prevRoute.name === 'article'
        && ['home', 'articles', 'series-detail'].includes(nextRoute.name);
      const returnOrigin = canCoverReturn ? prevPage?.captureMastheadOrigin?.() : null;

      if (cancelledPendingMount) {
        this.#currentRouteKey = '';
        this.$('.content')?.replaceChildren();
      }
      this.#route = nextRoute;
      if (pageChanged || nextRoute.name !== 'arcade') {
        this.#setArcadeFullscreen(false);
      }
      const nextKey = this.#activeNavKey();
      this.#mobileOpen = false;
      this.#pastHero = this.#route.name !== 'home' || (isPop && savedPopScrollY > window.innerHeight * 0.45);
      const dir = this.#routeDirection(prevKey, nextKey);
      this.#prevNavKey = prevKey;
      this.#syncMobileDrawer();

      const applyNow = async (animateEnter) => {
        await this.#syncRouteView(dir, animateEnter);
        if (isPop) {
          const restored = restoreScrollForCurrent();
          if (!restored && !window.location.hash) {
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
        } else if (!window.location.hash) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        this.#onScroll();
      };

      // 1. 正向共享封面 FLIP：点击瞬间并行启动模块加载与文章详情请求，与 195ms 退场并发抢跑！
      if (coverOrigin && pageChanged) {
        const seq = ++this.#navSeq;
        clearPageRevealStage();
        const preloadReady = Promise.all([
          ensureRouteLoaded('article').catch(() => {}),
          publicApi.prefetchArticle(nextRoute.slug),
        ]);
        void runCoverTransition(
          async () => {
            await preloadReady;
            if (seq !== this.#navSeq) return;
            const currentEl = this.$('.content')?.firstElementChild;
            if (currentEl?.tagName?.toLowerCase() === 'yukilog-page-article') {
              currentEl.setMorphHold?.(true);
            }
            this.#coverMountHeld = true;
            try {
              await applyNow(false);
            } finally {
              this.#coverMountHeld = false;
            }
            if (seq !== this.#navSeq) return;
            const page = this.$('.content')?.firstElementChild;
            page?.setMorphHold?.(true);
            await page?.whenMastheadReady?.();
          },
          {
            origin: coverOrigin,
            contentEl: this.$('.content'),
            onSourceExit: () => prevPage?.playCoverExit?.(coverOrigin.slug) || false,
            getTarget: () => this.$('.content')?.firstElementChild?.getMastheadTargets?.() || null,
            onPreHandoff: () => {
              if (seq !== this.#navSeq) return;
              this.$('.content')?.firstElementChild?.prepareMorphHandoff?.();
            },
            onLandReveal: (info) => {
              if (seq !== this.#navSeq) return;
              this.$('.content')?.firstElementChild?.playMorphReveal?.(info);
            },
          },
        );
        return;
      }

      // 2. 同系列文章内轻量书页翻篇：退隐同时并发预取下一章正文
      if (bookFlipDir && pageChanged && prevPage?.tagName?.toLowerCase() === 'yukilog-page-article') {
        const seq = ++this.#navSeq;
        clearPageRevealStage();
        const prefetch = publicApi.prefetchArticle(nextRoute.slug);
        void (async () => {
          await Promise.all([prevPage.playBookFlipOut?.(bookFlipDir), prefetch]);
          if (seq !== this.#navSeq) return;
          prevPage.setPendingBookFlip?.(bookFlipDir);
          await applyNow(false);
        })();
        return;
      }

      // 3. 详情页返回列表页的反向共享封面 FLIP：退场期间同步预热目标列表模块与缓存
      if (returnOrigin && pageChanged) {
        const seq = ++this.#navSeq;
        clearPageRevealStage();
        const destHref = `${window.location.pathname}${window.location.search}`;
        const destReady = ensureRouteLoaded(nextRoute.name).catch(() => {});
        publicApi.prefetchRoute(destHref);
        void runCoverReturnTransition(
          async () => {
            await destReady;
            if (seq !== this.#navSeq) return;
            setSuppressPageEntrance(true);
            try {
              await applyNow(false);
              const destPage = this.$('.content')?.firstElementChild;
              await destPage?.whenListReady?.();
            } finally {
              setSuppressPageEntrance(false);
            }
            if (seq !== this.#navSeq) return;
            if (savedPopScrollY > 0) {
              const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
              window.scrollTo({ top: Math.min(savedPopScrollY, maxY), behavior: 'instant' });
              this.#onScroll();
            }
          },
          {
            origin: returnOrigin,
            contentEl: this.$('.content'),
            onArticleExit: () => prevPage?.playCoverReturnExit?.() || false,
            findDestCover: () => this.$('.content')?.firstElementChild?.findArticleCoverTarget?.(returnOrigin.slug) || null,
            onDestEnter: (slug) => {
              if (seq !== this.#navSeq) return;
              this.$('.content')?.firstElementChild?.playCoverReturnEnter?.(slug);
            },
            onDestLanded: (slug) => {
              if (seq !== this.#navSeq) return;
              this.$('.content')?.firstElementChild?.playCoverReturnLanded?.(slug);
            },
          },
        );
        return;
      }

      // 4. 其余所有跨页切换：在 420ms 樱雪斜切合拢期间同步预加载路由模块与页面 API，揭幕瞬间数据已就绪！
      if (pageChanged || returningHomeFromFeed) {
        const seq = ++this.#navSeq;
        const goingHomeHero = nextRoute.name === 'home' && !window.location.hash && (!isPop || savedPopScrollY < 40);
        const modReady = ensureRouteLoaded(nextRoute.name).catch(() => {});
        if (pageChanged) {
          publicApi.prefetchRoute(`${window.location.pathname}${window.location.search}`);
        }
        void runSceneTransition(
          async () => {
            await modReady;
            if (seq !== this.#navSeq) return;
            if (goingHomeHero) {
              clearPageRevealStage();
              window.__yukilogHeroStaging = true;
              window.dispatchEvent(new CustomEvent('yukilog:hero-stage', { detail: { staging: true } }));
            } else {
              stagePageReveal();
            }
            await applyNow(false);
          },
          {
            toHero: goingHomeHero,
            onRevealStart: () => {
              window.__yukilogHeroStaging = false;
              if (seq !== this.#navSeq) return;
              if (goingHomeHero && window.scrollY < 40) {
                setTimeout(() => {
                  if (seq === this.#navSeq && this.#route.name === 'home' && window.scrollY < 40) {
                    playHeroReveal();
                  }
                }, 360);
              } else if (!goingHomeHero) {
                if (isPageRevealStaged()) {
                  setTimeout(() => {
                    if (seq === this.#navSeq) triggerPageReveal();
                  }, PAGE_REVEAL_DELAY_MS);
                } else {
                  triggerPageReveal();
                }
              }
            },
          },
        );
        return;
      }

      void applyNow(false);
    };
    window.addEventListener('popstate', onRoute, { signal: this.signal });
    window.addEventListener('yukilog:navigate', onRoute, { signal: this.signal });
    window.addEventListener(
      'yukilog:hero-stage',
      (e) => {
        const corners = this.$('.nav-corners');
        if (!corners) return;
        if (e.detail?.staging) {
          clearTimeout(this.#navChoreoTimer);
          corners.classList.remove('is-choreo');
          corners.classList.add('is-waiting');
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:hero-reveal',
      () => {
        if (this.#route.name === 'home' && window.scrollY < 40) {
          this.#playNavChoreo();
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:prelude-done',
      () => {
        this.#scheduleIdleRoutePreload();
        if (this.#route.name === 'home' && window.scrollY < 40) {
          setTimeout(() => {
            if (this.#route.name === 'home' && window.scrollY < 40) {
              playHeroReveal();
            }
          }, 220);
        } else if (isPageRevealStaged()) {
          setTimeout(() => {
            if (isPageRevealStaged()) triggerPageReveal();
          }, 140);
        }
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:hero-clean',
      (e) => {
        this.$('.nav-corners')?.classList.toggle('is-hero-clean', Boolean(e.detail?.clean));
      },
      { signal: this.signal },
    );
    window.addEventListener(
      'yukilog:arcade-fullscreen',
      (e) => {
        this.#setArcadeFullscreen(Boolean(e.detail?.active));
      },
      { signal: this.signal },
    );
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
    window.addEventListener('resize', () => this.#syncNavThumb(), { passive: true, signal: this.signal });
    window.addEventListener(
      'keydown',
      (e) => {
        const isCmdK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
        const tag = e.composedPath?.()[0]?.tagName || '';
        const editing = tag === 'INPUT' || tag === 'TEXTAREA' || e.composedPath?.()[0]?.isContentEditable;
        if (isCmdK || (!editing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/')) {
          e.preventDefault();
          if (window.location.pathname !== '/search') {
            navigatePath('/search');
          } else {
            window.dispatchEvent(new CustomEvent('yukilog:focus-search'));
          }
        }
      },
      { signal: this.signal },
    );

    void publicApi.site().then((data) => {
      this.#site = data;
      document.title = data.siteTitle || COMMON_COPY.brand;
      this.#syncSiteIdentity();
    });
  }

  #routeDirection(prevKey, nextKey) {
    if (prevKey === nextKey) return 0;
    const a = NAV_ORDER[prevKey];
    const b = NAV_ORDER[nextKey];
    if (a === undefined || b === undefined) return 0;
    return b > a ? 1 : -1;
  }

  #syncNavThumb() {
    const pill = this.$('.nav-pill-center');
    const activeEl = pill?.querySelector('.active');
    syncPillThumb(pill, activeEl, 'app:topnav');
  }

  #onScroll = () => {
    const past = this.#route.name !== 'home' || window.scrollY > window.innerHeight * 0.45;
    if (past !== this.#pastHero) {
      this.#pastHero = past;
      this.$('.nav-corners')?.classList.toggle('hidden', past);
      this.$('.nav-bar')?.classList.toggle('nav-sticky', past);
    }
    const toTop = this.$('.to-top');
    if (toTop) {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const pct = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      toTop.classList.toggle('show', window.scrollY > 360);
      const ring = this.$('.ring-fg');
      if (ring) ring.style.strokeDashoffset = String(125.66 * (1 - pct));
    }
  };

  #activeNavKey() {
    if (this.#route.name === 'article') return 'articles';
    if (this.#route.name === 'series-detail') return 'series';
    return this.#route.name;
  }

  #ssrHref() {
    const url = new URL(window.location.href);
    url.searchParams.delete('ssr');
    url.searchParams.set('render_preference', 'ssr');
    return `${url.pathname}?${url.searchParams}`;
  }

  #pageTagForRoute() {
    switch (this.#route.name) {
      case 'home': return ['yukilog-page-home', null];
      case 'articles': return ['yukilog-page-articles', null];
      case 'article': return ['yukilog-page-article', this.#route.slug];
      case 'series': return ['yukilog-page-series', null];
      case 'series-detail': return ['yukilog-page-series-detail', this.#route.slug];
      case 'dynamics': return ['yukilog-page-dynamics', null];
      case 'friends': return ['yukilog-page-friends', null];
      case 'search': return ['yukilog-page-search', null];
      case 'arcade': return ['yukilog-arcade-hub', null];
      case 'not-found': return ['yukilog-page-not-found', null];
      default: return ['yukilog-page-not-found', null];
    }
  }

  #syncSiteIdentity() {
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const owner = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatar = this.#site?.avatarUrl || '';

    const brand = this.$('.nav-corners .brand');
    if (brand) brand.textContent = siteTitle;

    const pillName = this.$('.pill-name');
    if (pillName) pillName.textContent = owner;

    const avatarSlot = this.$('#pill-avatar-slot');
    if (avatarSlot) {
      renderInto(
        avatarSlot,
        avatar
          ? html`<img class="pill-avatar" src="${avatar}" alt="${owner}">`
          : html`<span class="pill-avatar">${owner.slice(0, 1)}</span>`,
      );
    }

    const page = this.$('.content')?.firstElementChild;
    if (page && this.#site && 'site' in page) {
      page.site = this.#site;
    }
    const subModal = this.$('yukilog-subscribe-modal');
    if (subModal && this.#site) subModal.site = this.#site;
  }

  #syncRouteView(direction = 0, animate = true) {
    const active = this.#activeNavKey();
    for (const el of this.$$('[data-nav-key]')) {
      el.classList.toggle('active', el.dataset.navKey === active);
    }
    const ssrBtn = this.$('.nav-pill-ssr');
    if (ssrBtn) ssrBtn.setAttribute('href', this.#ssrHref());
    this.$('.nav-pill-arcade')?.classList.toggle('is-active', active === 'arcade');

    this.$('.nav-corners')?.classList.toggle('hidden', this.#pastHero);
    this.$('.nav-bar')?.classList.toggle('nav-sticky', this.#pastHero);
    this.$('.to-top')?.classList.toggle('is-article-route', this.#route.name === 'article');
    requestAnimationFrame(() => this.#syncNavThumb());

    const routeKey = `${this.#route.name}:${this.#route.slug || ''}`;
    if (routeKey !== this.#currentRouteKey) {
      const isInitial = !this.#currentRouteKey;
      this.#currentRouteKey = routeKey;
      const content = this.$('.content');
      if (content) {
        const [tag, slug] = this.#pageTagForRoute();
        const mountPage = () => {
          if (this.#currentRouteKey !== routeKey || !this.isConnected) return;
          const existing = content.firstElementChild;
          if (existing && existing.tagName.toLowerCase() === tag) {
            if (this.#coverMountHeld) existing.setMorphHold?.(true);
            if (slug !== null) existing.setAttribute('slug', slug);
            if (this.#route.name === 'dynamics') {
              if (this.#route.focus) existing.setAttribute('focus', this.#route.focus);
              else existing.removeAttribute('focus');
            }
            if (this.#route.name === 'not-found') {
              if (this.#route.missingPath) existing.setAttribute('missing-path', this.#route.missingPath);
              else existing.removeAttribute('missing-path');
            }
          } else {
            const el = document.createElement(tag);
            if (this.#coverMountHeld) el.setMorphHold?.(true);
            if (slug !== null) el.setAttribute('slug', slug);
            if (this.#route.name === 'dynamics' && this.#route.focus) {
              el.setAttribute('focus', this.#route.focus);
            }
            if (this.#route.name === 'not-found' && this.#route.missingPath) {
              el.setAttribute('missing-path', this.#route.missingPath);
            }
            content.replaceChildren(el);
          }
          const page = content.firstElementChild;
          if (page && this.#site && 'site' in page) {
            page.site = this.#site;
          }
          if (animate && !isInitial && page) {
            animatePageEnter(page, direction);
          }
          this.#onScroll();
        };

        if (customElements.get(tag)) {
          mountPage();
          return Promise.resolve();
        }
        return ensureRouteLoaded(this.#route.name).then(mountPage);
      }
    } else if (this.#route.name === 'dynamics') {
      const page = this.$('.content')?.firstElementChild;
      if (page?.tagName?.toLowerCase() === 'yukilog-page-dynamics') {
        const nextFocus = this.#route.focus || '';
        if ((page.getAttribute('focus') || '') !== nextFocus) {
          if (nextFocus) page.setAttribute('focus', nextFocus);
          else page.removeAttribute('focus');
        }
      }
    } else if (this.#route.name === 'not-found') {
      const page = this.$('.content')?.firstElementChild;
      if (page?.tagName?.toLowerCase() === 'yukilog-page-not-found') {
        const nextMissing = this.#route.missingPath || '';
        if ((page.getAttribute('missing-path') || '') !== nextMissing) {
          if (nextMissing) page.setAttribute('missing-path', nextMissing);
          else page.removeAttribute('missing-path');
        }
      }
    }
    this.#onScroll();
    return Promise.resolve();
  }

  #syncMobileDrawer() {
    const host = this.$('#mobile-drawer-host');
    if (!host) return;
    if (!this.#mobileOpen) {
      host.replaceChildren();
      return;
    }
    const active = this.#activeNavKey();
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    renderInto(
      host,
      html`
        <div class="mobile-menu-overlay" data-act="close-menu">
          <section class="mobile-menu" data-stop>
            <header class="mobile-menu-header">
              <strong>${siteTitle}</strong>
              <button class="nav-action" type="button" data-act="close-menu" aria-label="${PUBLIC_COPY.nav.closeMenu}">
                <yukilog-icon name="close" size="18"></yukilog-icon>
              </button>
            </header>
            <nav class="mobile-menu-nav">
              ${NAV.map(
                (item) => html`
                  <a class="mobile-nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>
                    <yukilog-icon name="${item.icon}" size="20"></yukilog-icon>
                    <span>${item.label}</span>
                  </a>
                `,
              )}
              <a class="mobile-nav-item ${active === 'search' ? 'active' : ''}" href="/search" data-spa>
                <yukilog-icon name="search" size="20"></yukilog-icon>
                <span>${PUBLIC_COPY.nav.search}</span>
              </a>
              <a class="mobile-nav-item ${active === 'arcade' ? 'active' : ''}" href="/arcade" data-spa>
                <yukilog-icon name="gamepad" size="20"></yukilog-icon>
                <span>${PUBLIC_COPY.nav.arcade}</span>
              </a>
              <a class="mobile-nav-item" href="${this.#ssrHref()}">
                <yukilog-icon name="article" size="20"></yukilog-icon>
                <span>${PUBLIC_COPY.nav.ssrMode}</span>
              </a>
              <button class="mobile-nav-item" type="button" data-act="mobile-subscribe">
                <yukilog-icon name="bell" size="20"></yukilog-icon>
                <span>${PUBLIC_COPY.nav.subscribeUpdates}</span>
              </button>
            </nav>
          </section>
        </div>
      `,
    );
    for (const el of host.querySelectorAll('[data-act="close-menu"]')) {
      el.addEventListener('click', () => {
        this.#mobileOpen = false;
        this.#syncMobileDrawer();
      }, { signal: this.signal });
    }
    host.querySelector('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });
    host.querySelector('[data-act="mobile-subscribe"]')?.addEventListener(
      'click',
      () => {
        this.#mobileOpen = false;
        this.#syncMobileDrawer();
        const modal = this.$('yukilog-subscribe-modal');
        if (modal && this.#site) modal.site = this.#site;
        void openSubscribeModal();
      },
      { signal: this.signal },
    );
    for (const a of host.querySelectorAll('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        this.#mobileOpen = false;
        this.#syncMobileDrawer();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;

    const active = this.#activeNavKey();
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const owner = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const navCopy = PUBLIC_COPY.nav;
    const url = new URL(window.location.href);
    const fromRenderPref = url.searchParams.get('render_preference') === 'spa';
    const fromSsrSwitch = fromRenderPref || url.searchParams.get('ssr') === '0';
    if (fromRenderPref) {
      url.searchParams.delete('render_preference');
      const clean = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', clean);
    }
    this.#immersiveNoticePending =
      fromSsrSwitch &&
      !(this.#route.name === 'article' && this.#route.slug === 'browsing-issues');
    const showPrelude = !isReducedMotion() && window.__yukilogPreludeState !== 'done';
    const isHomePrelude = this.#route.name === 'home' && window.scrollY < 40;
    if (showPrelude && !isHomePrelude) {
      stagePageReveal(4200);
    }

    return html`
      ${showPrelude ? html`<yukilog-prelude mode="${isHomePrelude ? 'home' : 'page'}"></yukilog-prelude>` : ''}

      <div class="nav-corners ${this.#pastHero ? 'hidden' : ''} ${showPrelude && isHomePrelude ? 'is-waiting' : ''}">
        <a class="brand" href="/" data-spa>${siteTitle}</a>
        <nav class="nav-links" aria-label="${navCopy.ariaMain}">
          ${NAV.map(
            (item, idx) =>
              html`<a class="nav-item ${item.key === active ? 'active' : ''}" data-nav-key="${item.key}" href="${item.href}" data-spa style="--nav-index:${idx}">${item.label}</a>`,
          )}
        </nav>
        <div class="nav-actions">
          <a class="nav-action" href="/search" data-spa data-tip="${navCopy.search}" data-tip-pos="bottom" aria-label="${navCopy.search}">
            <yukilog-icon name="search" size="18"></yukilog-icon>
          </a>
          <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="${navCopy.openMenu}">
            <yukilog-icon name="menu" size="20"></yukilog-icon>
          </button>
        </div>
      </div>

      <div class="nav-bar ${this.#pastHero ? 'nav-sticky' : ''}">
        <div class="nav-left-group">
          <a
            class="nav-pill nav-pill-identity"
            href="/"
            data-spa
            data-tip="${navCopy.backHome}"
            data-tip-pos="bottom"
            aria-label="${navCopy.backHome}"
          >
            <span class="pill-avatar-wrap">
              <span id="pill-avatar-slot"><span class="pill-avatar">${owner.slice(0, 1)}</span></span>
              <svg class="pill-charge-ring" viewBox="0 0 36 36" aria-hidden="true">
                <defs>
                  <linearGradient id="pill-charge-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" class="pill-charge-stop-start"></stop>
                    <stop offset="100%" class="pill-charge-stop-end"></stop>
                  </linearGradient>
                </defs>
                <circle class="pill-charge-track" cx="18" cy="18" r="16.5"></circle>
                <circle class="pill-charge-arc" cx="18" cy="18" r="16.5"></circle>
              </svg>
            </span>
            <span class="pill-name">${owner}</span>
          </a>

          <a
            class="nav-pill nav-pill-ssr"
            href="${this.#ssrHref()}"
            data-tip="${navCopy.switchSsr}"
            data-tip-pos="bottom"
            aria-label="${navCopy.switchSsr}"
          ><yukilog-icon name="book" size="18"></yukilog-icon></a>

          <button
            type="button"
            class="nav-pill nav-pill-sub"
            data-act="open-subscribe"
            data-tip="${navCopy.subscribeUpdates}"
            data-tip-pos="bottom"
            aria-label="${navCopy.subscribeUpdates}"
          ><yukilog-icon name="bell" size="18"></yukilog-icon></button>

          <a
            class="nav-pill nav-pill-arcade ${active === 'arcade' ? 'is-active' : ''}"
            href="/arcade"
            data-spa
            data-tip="${navCopy.arcade}"
            data-tip-pos="bottom"
            aria-label="${navCopy.arcade}"
          ><yukilog-icon name="gamepad" size="18"></yukilog-icon></a>
        </div>

        <nav class="nav-pill nav-pill-center" aria-label="${navCopy.ariaMain}">
          <span class="yk-pill-thumb" aria-hidden="true"></span>
          <div class="nav-links">
            ${NAV.map(
              (item) => html`<a class="nav-item ${item.key === active ? 'active' : ''}" data-nav-key="${item.key}" href="${item.href}" data-spa>${item.label}</a>`,
            )}
          </div>
          <a class="nav-search-text ${active === 'search' ? 'active' : ''}" data-nav-key="search" href="/search" data-spa>${navCopy.search}</a>
          <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="${navCopy.openMenu}">
            <yukilog-icon name="menu" size="18"></yukilog-icon>
          </button>
        </nav>

        <div class="nav-pill nav-pill-traits" aria-label="${navCopy.traitsAria}">
          <span>${PUBLIC_COPY.identity.traits}</span>
        </div>
      </div>

      <div id="mobile-drawer-host"></div>

      <div class="content"></div>

      <button class="to-top" type="button" data-act="top" data-tip="${navCopy.backToTop}" aria-label="${navCopy.backToTop}">
        <svg class="ring" viewBox="0 0 46 46" aria-hidden="true">
          <circle class="ring-bg" cx="23" cy="23" r="20"></circle>
          <circle class="ring-fg" cx="23" cy="23" r="20"></circle>
        </svg>
        <yukilog-icon name="arrow-up" size="18"></yukilog-icon>
      </button>

      <aside class="mode-notice" role="status" aria-live="polite" hidden>
        <span class="mode-notice-icon" aria-hidden="true">
          <yukilog-icon name="book" size="15"></yukilog-icon>
        </span>
        <span class="mode-notice-text">
          ${navCopy.immersiveNoticePrefix}
          <a class="mode-notice-link" href="${navCopy.immersiveNoticeHref}" data-spa data-act="mode-notice-link">
            <span>${navCopy.immersiveNoticeLink}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
        </span>
        <button
          class="mode-notice-close"
          type="button"
          data-act="dismiss-mode-notice"
          aria-label="${navCopy.dismissNotice}"
        >
          <yukilog-icon name="close" size="14"></yukilog-icon>
        </button>
      </aside>

      <yukilog-transition-stage></yukilog-transition-stage>
      <yukilog-cursor></yukilog-cursor>
      <yukilog-subscribe-modal></yukilog-subscribe-modal>
      <yukilog-image-viewer></yukilog-image-viewer>
      <yukilog-toast-host></yukilog-toast-host>
    `;
  }

  onRendered() {
    void this.#syncRouteView();
    if (this.#site) this.#syncSiteIdentity();

    for (const btn of this.$$('[data-act="menu"]')) {
      btn.addEventListener('click', () => {
        this.#mobileOpen = !this.#mobileOpen;
        this.#syncMobileDrawer();
      }, { signal: this.signal });
    }
    this.$('[data-act="top"]')?.addEventListener('click', (e) => {
      if (this.#route.name === 'home' && window.scrollY > 40) {
        void runSceneTransition(
          () => {
            clearPageRevealStage();
            window.dispatchEvent(new CustomEvent('yukilog:hero-stage', { detail: { staging: true } }));
            window.scrollTo({ top: 0, behavior: 'instant' });
            this.#onScroll();
          },
          {
            x: e.clientX,
            y: e.clientY,
            toHero: true,
            onRevealStart: () => {
              setTimeout(() => {
                if (this.#route.name === 'home' && window.scrollY < 40) playHeroReveal();
              }, 360);
            },
          },
        );
        return;
      }
      void smoothScrollTo(0, { duration: 780 });
    }, { signal: this.signal });
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => {
      void openSubscribeModal();
    }, { signal: this.signal });

    const modeNotice = this.$('.mode-notice');
    if (modeNotice) {
      modeNotice.addEventListener('pointerenter', () => clearTimeout(this.#immersiveNoticeTimer), {
        passive: true,
        signal: this.signal,
      });
      modeNotice.addEventListener('pointerleave', () => {
        if (modeNotice.classList.contains('show')) this.#armImmersiveNoticeDismiss();
      }, { passive: true, signal: this.signal });
      this.$('[data-act="dismiss-mode-notice"]')?.addEventListener('click', () => {
        this.#dismissImmersiveNotice();
      }, { signal: this.signal });
      this.$('[data-act="mode-notice-link"]')?.addEventListener('click', () => {
        this.#dismissImmersiveNotice();
      }, { signal: this.signal });
    }
    if (this.#immersiveNoticePending) {
      this.#immersiveNoticePending = false;
      const scheduleReveal = (delay) => {
        clearTimeout(this.#immersiveNoticeShowTimer);
        this.#immersiveNoticeShowTimer = setTimeout(() => {
          this.#revealImmersiveNotice();
        }, delay);
      };
      if (window.__yukilogPreludeState === 'done') {
        scheduleReveal(280);
      } else {
        window.addEventListener('yukilog:prelude-done', () => scheduleReveal(780), {
          once: true,
          signal: this.signal,
        });
      }
    }

    this.#bindIdentityLongPress();

    for (const a of this.$$('a[data-spa]')) {
      const warmTarget = () => {
        const href = a.getAttribute('href');
        if (!href) return;
        const target = matchRoute(new URL(href, window.location.origin).pathname);
        void ensureRouteLoaded(target.name);
        publicApi.prefetchRoute(href);
      };
      let hoverTimer = 0;
      a.addEventListener('pointerenter', () => {
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(warmTarget, 75);
      }, { passive: true, signal: this.signal });
      a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), { passive: true, signal: this.signal });
      a.addEventListener('pointerdown', () => {
        clearTimeout(hoverTimer);
        warmTarget();
      }, { passive: true, signal: this.signal });
      a.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
  }
  #bindIdentityLongPress() {
    const pill = this.$('.nav-pill-identity');
    if (!pill) return;

    let activePointerId = null;
    let activePointerType = '';
    let startX = 0;
    let startY = 0;
    let charging = false;
    let triggeredLongPress = false;

    const cancelCharge = () => {
      clearTimeout(this.#identityChargeTimer);
      clearTimeout(this.#identityFireTimer);
      this.#identityChargeTimer = 0;
      this.#identityFireTimer = 0;
      activePointerId = null;
      activePointerType = '';
      charging = false;
      pill.classList.remove('is-charging');
    };

    pill.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
        cancelCharge();
        triggeredLongPress = false;
        clearTimeout(this.#identityFlagTimer);
        activePointerId = e.pointerId;
        activePointerType = e.pointerType || '';
        startX = e.clientX;
        startY = e.clientY;

        this.#identityChargeTimer = setTimeout(() => {
          if (activePointerId === null) return;
          charging = true;
          pill.classList.add('is-charging');
        }, 120);

        this.#identityFireTimer = setTimeout(() => {
          if (activePointerId === null) return;
          cancelCharge();
          triggeredLongPress = true;
          clearTimeout(this.#identityFlagTimer);
          this.#identityFlagTimer = setTimeout(() => {
            triggeredLongPress = false;
          }, 600);
          pill.classList.add('is-charged');
          clearTimeout(this.#identityPulseTimer);
          this.#identityPulseTimer = setTimeout(() => {
            pill.classList.remove('is-charged');
          }, 420);
          window.location.assign('/admin');
        }, 650);
      },
      { signal: this.signal },
    );

    pill.addEventListener(
      'pointermove',
      (e) => {
        if (activePointerId === null || e.pointerId !== activePointerId) return;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
          cancelCharge();
        }
      },
      { passive: true, signal: this.signal },
    );

    const onRelease = (e) => {
      if (activePointerId === null) return;
      if (e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      cancelCharge();
    };
    pill.addEventListener('pointerup', onRelease, { signal: this.signal });
    pill.addEventListener('pointercancel', onRelease, { signal: this.signal });
    pill.addEventListener('pointerleave', onRelease, { signal: this.signal });

    pill.addEventListener(
      'contextmenu',
      (e) => {
        if (charging && activePointerType === 'touch') {
          e.preventDefault();
          return;
        }
        cancelCharge();
      },
      { signal: this.signal },
    );

    pill.addEventListener(
      'click',
      (e) => {
        if (triggeredLongPress) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          triggeredLongPress = false;
          clearTimeout(this.#identityFlagTimer);
        }
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-app', YukilogApp);
