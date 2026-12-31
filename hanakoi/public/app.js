/**
 * 公开站互动版入口外壳：<yukilog-app>
 * - 外壳 DOM 仅初始化挂载一次，绝不因 site 数据异步到达而销毁重建 <yukilog-prelude> 或当前页面！
 * - 顶部三胶囊全站常驻：左(头像+名字单击→首页、长按→管理台 + 书简版小胶囊 + 订阅铃铛) · 中(主导航) · 右(重构 · 叙事 · 幻想)；
 * - 路由表、顶栏浮件与移动端底部抽屉拆分至 ./shell/{routes,nav-bar,mobile-drawer}.js，零额外静态依赖闭包。
 */

import '../shared/ui/public.js';
import './widgets/prelude.js';
import './widgets/transition-stage.js';
import { openSubscribeModal } from './widgets/subscribe-loader.js';

import { YukilogElement, defineElement, loadStyleSheet } from '../shared/core/element.js';
import { html } from '../shared/core/html.js';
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
  restoreScrollForCurrent,
} from '../shared/core/nav-state.js';
import { navigatePath } from '../shared/core/router.js';
import { PUBLIC_COPY } from '../shared/copy/public.js';
import { COMMON_COPY } from '../shared/copy/common.js';
import { publicApi } from './api/client.js';
import {
  activeNavKey,
  ensureRouteLoaded,
  matchRoute,
  pageTagForRoute,
  registerPublicRouteOrigins,
} from './shell/routes.js';
import {
  ImmersiveNoticeController,
  bindIdentityLongPress,
  buildSsrHref,
  getRouteDirection,
  renderCornerNav,
  renderFloatingNavBar,
  renderModeNotice,
  renderToTopButton,
  syncNavActiveState,
  syncSiteIdentityDom,
} from './shell/nav-bar.js';
import { renderMobileDrawer } from './shell/mobile-drawer.js';

registerPublicRouteOrigins();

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
  #modeNotice = new ImmersiveNoticeController({
    getRoot: () => this.root,
    isConnected: () => this.isConnected,
  });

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
    this.#modeNotice.disconnect();
    this.#setArcadeFullscreen(false);
  }

  #setArcadeFullscreen(active) {
    const enabled = Boolean(active);
    this.$('.nav-bar')?.classList.toggle('is-arcade-fullscreen', enabled);
    this.$('.nav-corners')?.classList.toggle('is-arcade-fullscreen', enabled);
    this.$('.to-top')?.classList.toggle('is-arcade-fullscreen', enabled);
  }

  onConnect() {
    const opts = { signal: this.signal };
    window.addEventListener('yukilog:subscribe-ready', () => {
      const modal = this.$('yukilog-subscribe-modal');
      if (modal && this.#site) modal.site = this.#site;
    }, opts);
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    ensureCurrentNavState();
    this.#pastHero = this.#route.name !== 'home';
    // 冷启动首帧并行拉取当前路由 JS 模块、当前页业务 API 与站点元信息，彻底消灭串行瀑布
    void ensureRouteLoaded(this.#route.name);
    publicApi.prefetchRoute(`${window.location.pathname}${window.location.search}`);

    const onRoute = (event) => this.#handleRouteChange(event);
    window.addEventListener('popstate', onRoute, opts);
    window.addEventListener('yukilog:navigate', onRoute, opts);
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
      opts,
    );
    window.addEventListener(
      'yukilog:hero-reveal',
      () => {
        if (this.#route.name === 'home' && window.scrollY < 40) {
          this.#playNavChoreo();
        }
      },
      opts,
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
      opts,
    );
    window.addEventListener(
      'yukilog:hero-clean',
      (e) => {
        this.$('.nav-corners')?.classList.toggle('is-hero-clean', Boolean(e.detail?.clean));
      },
      opts,
    );
    window.addEventListener(
      'yukilog:arcade-fullscreen',
      (e) => {
        this.#setArcadeFullscreen(Boolean(e.detail?.active));
      },
      opts,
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
      opts,
    );

    void publicApi.site().then((data) => {
      this.#site = data;
      document.title = data.siteTitle || COMMON_COPY.brand;
      this.#syncSiteIdentity();
    });
  }

  #handleRouteChange(event) {
    const isPop = event?.type === 'popstate';
    const prevRoute = this.#route;
    const prevKey = activeNavKey(prevRoute);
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
    const nextKey = activeNavKey(nextRoute);
    this.#mobileOpen = false;
    this.#pastHero = this.#route.name !== 'home' || (isPop && savedPopScrollY > window.innerHeight * 0.45);
    const dir = getRouteDirection(prevKey, nextKey);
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

  #syncSiteIdentity() {
    syncSiteIdentityDom(this.root, this.#site);
    const page = this.$('.content')?.firstElementChild;
    if (page && this.#site && 'site' in page) {
      page.site = this.#site;
    }
    const subModal = this.$('yukilog-subscribe-modal');
    if (subModal && this.#site) subModal.site = this.#site;
  }

  #syncRouteView(direction = 0, animate = true) {
    syncNavActiveState(this.root, {
      active: activeNavKey(this.#route),
      pastHero: this.#pastHero,
      ssrHref: buildSsrHref(),
      isArticleRoute: this.#route.name === 'article',
    });
    requestAnimationFrame(() => this.#syncNavThumb());

    const routeKey = `${this.#route.name}:${this.#route.slug || ''}`;
    if (routeKey !== this.#currentRouteKey) {
      const isInitial = !this.#currentRouteKey;
      this.#currentRouteKey = routeKey;
      const content = this.$('.content');
      if (content) {
        const [tag, slug] = pageTagForRoute(this.#route);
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
    renderMobileDrawer({
      host: this.$('#mobile-drawer-host'),
      open: this.#mobileOpen,
      active: activeNavKey(this.#route),
      siteTitle: this.#site?.siteTitle || COMMON_COPY.brand,
      ssrHref: buildSsrHref(),
      signal: this.signal,
      onClose: () => {
        this.#mobileOpen = false;
        this.#syncMobileDrawer();
      },
      onSubscribe: () => {
        const modal = this.$('yukilog-subscribe-modal');
        if (modal && this.#site) modal.site = this.#site;
        void openSubscribeModal();
      },
    });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;

    const active = activeNavKey(this.#route);
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const owner = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    this.#modeNotice.consumeFromLocation(this.#route);
    const showPrelude = !isReducedMotion() && window.__yukilogPreludeState !== 'done';
    const isHomePrelude = this.#route.name === 'home' && window.scrollY < 40;
    if (showPrelude && !isHomePrelude) {
      stagePageReveal(4200);
    }

    return html`
      ${showPrelude ? html`<yukilog-prelude mode="${isHomePrelude ? 'home' : 'page'}"></yukilog-prelude>` : ''}
      ${renderCornerNav({ siteTitle, active, pastHero: this.#pastHero, waiting: showPrelude && isHomePrelude })}
      ${renderFloatingNavBar({ owner, active, pastHero: this.#pastHero, ssrHref: buildSsrHref() })}
      <div id="mobile-drawer-host"></div>
      <div class="content"></div>
      ${renderToTopButton()}
      ${renderModeNotice()}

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

    const opts = { signal: this.signal };
    for (const btn of this.$$('[data-act="menu"]')) {
      btn.addEventListener('click', () => {
        this.#mobileOpen = !this.#mobileOpen;
        this.#syncMobileDrawer();
      }, opts);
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
    }, opts);
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => {
      void openSubscribeModal();
    }, opts);

    this.#modeNotice.bindRendered(this.signal);
    bindIdentityLongPress(this.$('.nav-pill-identity'), this.signal);

    for (const a of this.$$('a[data-spa]')) {
      const warmTarget = () => {
        const href = a.getAttribute('href');
        if (!href) return;
        const target = matchRoute(new URL(href, window.location.origin).pathname);
        void ensureRouteLoaded(target.name);
        publicApi.prefetchRoute(href);
      };
      let hoverTimer = 0;
      const pOpts = { passive: true, signal: this.signal };
      a.addEventListener('pointerenter', () => {
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(warmTarget, 75);
      }, pOpts);
      a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), pOpts);
      a.addEventListener('pointerdown', () => {
        clearTimeout(hoverTimer);
        warmTarget();
      }, pOpts);
      a.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          navigatePath(a.getAttribute('href'));
        },
        opts,
      );
    }
  }
}

defineElement('yukilog-app', YukilogApp);
