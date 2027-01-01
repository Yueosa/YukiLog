/**
 * 管理端入口外壳：<yukilog-admin>
 * - 登录页：全屏柔暗风景 + 顶角胶囊 + 居中高透毛玻璃护照卡
 * - 工作台：顶部三胶囊浮动顶栏（左信息显示 → 公开站 · 中 Tab 导航面板含弹簧滑块 · 右退出登录）
 * - 持久化外壳架构：仅在 checking / login / shell 切换时重建外壳，store 更新与路由切换均走局部更新，绝不打断子页输入或状态。
 */

import '../shared/ui/index.js';
import '../shared/widgets/index.js';
import './widgets/index.js';

import { YukilogElement, defineElement, loadStyleSheet } from '../shared/core/element.js';
import { html, renderInto } from '../shared/core/html.js';
import { animatePageEnter, syncPillThumb } from '../shared/core/motion.js';
import {
  adoptHashNavigation,
  ensureCurrentNavState,
  registerHashOriginResolver,
  restoreScrollForCurrent,
  setDefaultBackLabel,
} from '../shared/core/nav-state.js';
import { ADMIN_COPY } from '../shared/copy/admin.js';
import { COMMON_COPY } from '../shared/copy/common.js';
import { confirmModal } from '../shared/ui/confirm-modal.js';
import { toast } from '../shared/ui/toast.js';
import { adminStore } from './state/store.js';
import { cssUrl } from '../shared/core/format.js';

const ROUTE_LOADERS = Object.freeze({
  dashboard: () => import('./pages/dashboard.js'),
  articles: () => import('./pages/articles.js'),
  'article-edit': () => import('./pages/article-edit.js'),
  series: () => import('./pages/series.js'),
  'series-edit': () => import('./pages/series-edit.js'),
  dynamics: () => import('./pages/dynamics.js'),
  'dynamic-edit': () => import('./pages/dynamic-edit.js'),
  categories: () => import('./pages/categories.js'),
  tags: () => import('./pages/tags.js'),
  comments: () => import('./pages/comments.js'),
  media: () => import('./pages/media.js'),
  friends: () => import('./pages/friends.js'),
  arcade: () => import('./pages/arcade.js'),
  notifications: () => import('./pages/notifications.js'),
  subscriptions: () => import('./pages/subscriptions.js'),
  mail: () => import('./pages/mail.js'),
  status: () => import('./pages/status.js'),
  settings: () => import('./pages/settings.js'),
});

const ROUTE_SKELETON = Object.freeze({
  dashboard: 'bento',
  status: 'bento',
  comments: 'split',
  arcade: 'split',
  mail: 'split',
  media: 'media',
  'article-edit': 'form',
  'series-edit': 'form',
  'dynamic-edit': 'form',
  settings: 'form',
  articles: 'cards',
  series: 'cards',
  dynamics: 'cards',
  categories: 'cards',
  tags: 'cards',
  friends: 'cards',
  notifications: 'cards',
  subscriptions: 'cards',
});

const SELF_FETCH_ROUTES = new Set(['status', 'mail', 'arcade']);

const routeModulePromises = new Map();
const loadedRouteModules = new Set();

function resolveLoaderKey(routeName) {
  return ROUTE_LOADERS[routeName] ? routeName : 'dashboard';
}

function ensureRouteLoaded(routeName) {
  const key = resolveLoaderKey(routeName);
  if (!routeModulePromises.has(key)) {
    const promise = ROUTE_LOADERS[key]()
      .then((mod) => {
        loadedRouteModules.add(key);
        return mod;
      })
      .catch((err) => {
        routeModulePromises.delete(key);
        throw err;
      });
    routeModulePromises.set(key, promise);
  }
  return routeModulePromises.get(key);
}

registerHashOriginResolver((cleaned) => {
  const [pathPart = '', queryPart = ''] = cleaned.split('?');
  const [head, second] = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart);
  const o = ADMIN_COPY.navOrigins;

  switch (head) {
    case undefined:
      return o.dashboard;
    case 'articles':
      return second ? o.articleEdit : o.articles;
    case 'series':
      return second ? o.seriesEdit : o.series;
    case 'dynamics':
      return second ? o.dynamicEdit : o.dynamics;
    case 'categories':
    case 'taxonomy':
      return o.categories;
    case 'tags':
      return o.tags;
    case 'comments':
      return o.comments;
    case 'media':
      return params.get('tab') === 'external' ? o.mediaExternal : o.media;
    case 'friends':
      return o.friends;
    case 'arcade':
      return o.arcade;
    case 'notifications':
      return o.notifications;
    case 'subscriptions':
      return o.subscriptions;
    case 'mail':
      return o.mail;
    case 'status':
      return o.status;
    case 'settings':
    case 'appearance':
      return o.settings;
    default:
      return COMMON_COPY.nav.backPrev;
  }
});
setDefaultBackLabel(ADMIN_COPY.navOrigins.dashboard);

const NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: ADMIN_COPY.navShort.dashboard, fullLabel: ADMIN_COPY.nav.dashboard, href: '#/', icon: 'dashboard' },
  { key: 'articles', label: ADMIN_COPY.navShort.articles, fullLabel: ADMIN_COPY.nav.articles, href: '#/articles', icon: 'article' },
  { key: 'series', label: ADMIN_COPY.navShort.series, fullLabel: ADMIN_COPY.nav.series, href: '#/series', icon: 'series' },
  { key: 'dynamics', label: ADMIN_COPY.navShort.dynamics, fullLabel: ADMIN_COPY.nav.dynamics, href: '#/dynamics', icon: 'dynamic' },
  { key: 'categories', label: ADMIN_COPY.navShort.categories, fullLabel: ADMIN_COPY.nav.categories, href: '#/categories', icon: 'grid-2' },
  { key: 'tags', label: ADMIN_COPY.navShort.tags, fullLabel: ADMIN_COPY.nav.tags, href: '#/tags', icon: 'tag' },
  { key: 'comments', label: ADMIN_COPY.navShort.comments, fullLabel: ADMIN_COPY.nav.comments, href: '#/comments', icon: 'comment' },
  { key: 'media', label: ADMIN_COPY.navShort.media, fullLabel: ADMIN_COPY.nav.media, href: '#/media', icon: 'media' },
  { key: 'friends', label: ADMIN_COPY.navShort.friends, fullLabel: ADMIN_COPY.nav.friends, href: '#/friends', icon: 'link' },
  { key: 'arcade', label: ADMIN_COPY.navShort.arcade, fullLabel: ADMIN_COPY.nav.arcade, href: '#/arcade', icon: 'gamepad' },
  { key: 'notifications', label: ADMIN_COPY.navShort.notifications, fullLabel: ADMIN_COPY.nav.notifications, href: '#/notifications', icon: 'bell' },
  { key: 'subscriptions', label: ADMIN_COPY.navShort.subscriptions, fullLabel: ADMIN_COPY.nav.subscriptions, href: '#/subscriptions', icon: 'rss' },
  { key: 'mail', label: ADMIN_COPY.navShort.mail, fullLabel: ADMIN_COPY.nav.mail, href: '#/mail', icon: 'mail' },
  { key: 'status', label: ADMIN_COPY.navShort.status, fullLabel: ADMIN_COPY.nav.status, href: '#/status', icon: 'activity' },
  { key: 'settings', label: ADMIN_COPY.navShort.settings, fullLabel: ADMIN_COPY.nav.settings, href: '#/settings', icon: 'settings' },
]);

const NAV_ORDER = Object.freeze(
  Object.fromEntries(NAV_ITEMS.map((item, index) => [item.key, index])),
);

function parseHash(rawHash = location.hash) {
  let hash = String(rawHash || '').replace(/^#/, '');
  hash = hash.replace(/^\/?admin#?/, '/');
  const [pathPart = '', queryPart = ''] = hash.split('?');
  const [head, second] = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart);
  switch (head) {
    case undefined:
      return { name: 'dashboard', query: queryPart };
    case 'articles':
      if (second === 'new') return { name: 'article-edit', id: '', query: queryPart };
      if (second) return { name: 'article-edit', id: second, query: queryPart };
      return { name: 'articles', query: queryPart };
    case 'series':
      if (second === 'new') return { name: 'series-edit', id: '', query: queryPart };
      if (second) return { name: 'series-edit', id: second, query: queryPart };
      return { name: 'series', query: queryPart };
    case 'dynamics':
      if (second === 'new') return { name: 'dynamic-edit', id: '', query: queryPart };
      if (second) return { name: 'dynamic-edit', id: second, query: queryPart };
      return { name: 'dynamics', query: queryPart };
    case 'categories':
    case 'taxonomy': // 旧书签平滑落入分类管理页
      return { name: 'categories', query: queryPart };
    case 'tags':
      return { name: 'tags', query: queryPart };
    case 'comments':
      return { name: 'comments', query: queryPart };
    case 'media':
      return { name: 'media', tab: params.get('tab') || '', query: queryPart };
    case 'friends':
      return { name: 'friends', query: queryPart };
    case 'arcade':
      return { name: 'arcade', tab: params.get('tab') || '', query: queryPart };
    case 'notifications':
      return { name: 'notifications', tab: params.get('tab') || '', query: queryPart };
    case 'subscriptions':
      return { name: 'subscriptions', tab: params.get('tab') || '', query: queryPart };
    case 'mail':
      return { name: 'mail', tab: params.get('tab') || '', query: queryPart };
    case 'status':
      return { name: 'status', query: queryPart };
    case 'settings':
    case 'appearance': // 旧书签平滑落入站点设置页
      return { name: 'settings', query: queryPart };
    default:
      return { name: 'dashboard', query: queryPart };
  }
}

function pageIdentityKey(route) {
  return `${route?.name || 'dashboard'}:${route?.id || ''}`;
}

const sheet = await loadStyleSheet(new URL('./app.css', import.meta.url));

export class YukilogAdmin extends YukilogElement {
  static styles = [sheet];

  #route = parseHash();
  #lastHash = window.location.hash || '#/';
  #checking = true;
  #renderedMode = '';
  #currentRouteKey = '';
  #routeLoadSeq = 0;
  #idlePreloadScheduled = false;
  #idlePreloadTimer = 0;
  #idlePreloadCallback = 0;
  #mobileOpen = false;
  #immersive = false;
  #guardingNav = false;
  #loginUser = '';
  #loginPass = '';
  #loginError = '';
  #bgPickIndex = Math.floor(Math.random() * 12);

  #scheduleIdleRoutePreload() {
    if (this.#idlePreloadScheduled) return;
    this.#idlePreloadScheduled = true;
    const connection = navigator.connection;
    if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return;
    const queue = ['articles', 'comments', 'media', 'friends'].filter(
      (k) => !loadedRouteModules.has(k),
    );
    const schedule = () => {
      if (!this.isConnected || this.#renderedMode !== 'shell' || !queue.length) return;
      const run = (deadline) => {
        if (!this.isConnected || this.#renderedMode !== 'shell') return;
        if (document.hidden || deadline?.timeRemaining() < 12 || navigator.scheduling?.isInputPending?.()) {
          this.#idlePreloadTimer = setTimeout(schedule, 1200);
          return;
        }
        const key = queue.shift();
        if (!key || loadedRouteModules.has(key)) {
          schedule();
          return;
        }
        void ensureRouteLoaded(key).catch(() => {}).finally(schedule);
      };
      if (window.requestIdleCallback) this.#idlePreloadCallback = window.requestIdleCallback(run);
      else this.#idlePreloadTimer = setTimeout(() => run(), 1600);
    };
    this.#idlePreloadTimer = setTimeout(schedule, 1400);
  }

  onDisconnect() {
    clearTimeout(this.#idlePreloadTimer);
    if (this.#idlePreloadCallback) window.cancelIdleCallback?.(this.#idlePreloadCallback);
    this.#idlePreloadScheduled = false;
  }

  #activePageHasUnsaved() {
    if (this.#renderedMode !== 'shell') return false;
    const page = this.$('#admin-stage')?.firstElementChild;
    return Boolean(page && typeof page.hasUnsavedChanges === 'function' && page.hasUnsavedChanges());
  }

  #syncDirtyIndicator() {
    const pill = this.$('#admin-dirty-pill');
    if (!pill) return;
    pill.classList.toggle('is-hidden', !this.#activePageHasUnsaved());
  }

  #syncImmersiveShell() {
    const shell = this.$('.admin-shell');
    if (!shell) return;
    const active = this.#immersive && this.#route.name === 'article-edit';
    shell.classList.toggle('is-immersive', active);
  }

  async #confirmLeaveIfDirty() {
    if (!this.#activePageHasUnsaved()) return true;
    const s = ADMIN_COPY.shell;
    return confirmModal({
      title: s.unsavedTitle,
      message: s.unsavedConfirm,
      confirmText: s.unsavedLeave,
      cancelText: s.unsavedStay,
      tone: 'danger',
    });
  }

  #applyRoute(prevHash, nextHash, eventType) {
    const prevNav = this.#activeNavKey();
    const { isBackOrManaged } = adoptHashNavigation(prevHash);
    this.#lastHash = nextHash;
    this.#route = parseHash(nextHash);
    const nextNav = this.#activeNavKey();
    this.#mobileOpen = false;
    if (this.#renderedMode === 'shell') {
      void this.#syncRouteView(this.#routeDirection(prevNav, nextNav), true);
      this.#syncMobileDrawer();
      this.#syncDirtyIndicator();
      if (eventType === 'popstate' && isBackOrManaged) {
        if (!restoreScrollForCurrent()) window.scrollTo({ top: 0, behavior: 'instant' });
      } else if (pageIdentityKey(parseHash(prevHash)) !== pageIdentityKey(this.#route)) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    }
  }

  onConnect() {
    ensureCurrentNavState();
    this.#lastHash = window.location.hash || '#/';

    const onRouteChange = async (event) => {
      const currentHash = window.location.hash || '#/';
      if (currentHash === this.#lastHash && event?.type === 'popstate') return;
      const prevHash = this.#lastHash;
      const prevIdentity = pageIdentityKey(parseHash(prevHash));
      const nextIdentity = pageIdentityKey(parseHash(currentHash));

      // 离开存在未保存修改的编辑/配置页时拦截并二次确认
      if (prevIdentity !== nextIdentity && this.#activePageHasUnsaved()) {
        if (this.#guardingNav) {
          history.replaceState(history.state, '', `${location.pathname}${location.search}${prevHash}`);
          return;
        }
        this.#guardingNav = true;
        history.replaceState(history.state, '', `${location.pathname}${location.search}${prevHash}`);
        try {
          const leave = await this.#confirmLeaveIfDirty();
          if (!leave) return;
          history.replaceState(history.state, '', `${location.pathname}${location.search}${currentHash}`);
          this.#applyRoute(prevHash, currentHash, event?.type);
        } finally {
          this.#guardingNav = false;
        }
        return;
      }

      this.#applyRoute(prevHash, currentHash, event?.type);
    };

    window.addEventListener('hashchange', (e) => void onRouteChange(e), { signal: this.signal });
    window.addEventListener('popstate', (e) => void onRouteChange(e), { signal: this.signal });

    window.addEventListener(
      'yukilog:hash-sync',
      (e) => {
        if (e.detail?.hash) {
          this.#lastHash = e.detail.hash;
          this.#route = parseHash(this.#lastHash);
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'yukilog:dirty-change',
      () => this.#syncDirtyIndicator(),
      { signal: this.signal },
    );

    window.addEventListener(
      'yukilog:admin-immersive',
      (e) => {
        this.#immersive = Boolean(e.detail?.active);
        this.#syncImmersiveShell();
        if (!this.#immersive && this.#renderedMode === 'shell') {
          requestAnimationFrame(() => this.#syncNavThumb());
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'beforeunload',
      (event) => {
        if (this.#activePageHasUnsaved()) {
          event.preventDefault();
          event.returnValue = '';
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'resize',
      () => {
        if (this.#renderedMode === 'shell') this.#syncNavThumb();
      },
      { passive: true, signal: this.signal },
    );

    document.fonts?.ready?.then(() => {
      if (this.isConnected && this.#renderedMode === 'shell') {
        this.#syncNavThumb();
      }
    });

    adminStore.addEventListener(
      'change',
      (event) => {
        if (event.detail?.kind === 'notice') {
          const { level, message } = event.detail;
          if (message) {
            if (level === 'success') toast.success(message);
            else if (level === 'error') toast.error(message);
            else toast.info(message);
          }
          return;
        }
        const nextMode = this.#desiredMode();
        if (nextMode !== this.#renderedMode) {
          this.#currentRouteKey = '';
          this.requestRender();
          return;
        }
        if (nextMode === 'login') {
          this.#syncLoginStage();
        } else if (nextMode === 'shell') {
          this.#syncShellChrome();
        }
      },
      { signal: this.signal },
    );

    void adminStore.loadPublicIdentity();
    void adminStore.restoreSession().finally(() => {
      this.#checking = false;
      const nextMode = this.#desiredMode();
      if (nextMode !== this.#renderedMode) {
        this.#currentRouteKey = '';
        this.requestRender();
      } else if (nextMode === 'shell') {
        this.#syncShellChrome();
      }
    });
  }

  #desiredMode() {
    if (this.#checking) return 'checking';
    return adminStore.admin ? 'shell' : 'login';
  }

  #activeNavKey() {
    if (this.#route.name === 'article-edit') return 'articles';
    if (this.#route.name === 'series-edit') return 'series';
    if (this.#route.name === 'dynamic-edit') return 'dynamics';
    return this.#route.name;
  }

  #routeDirection(prevKey, nextKey) {
    if (prevKey === nextKey) return 0;
    const a = NAV_ORDER[prevKey];
    const b = NAV_ORDER[nextKey];
    if (a === undefined || b === undefined) return 0;
    return b > a ? 1 : -1;
  }

  #syncNavThumb() {
    const pill = this.$('.admin-pill-center');
    const activeEl = pill?.querySelector('.nav-item.active');
    syncPillThumb(pill, activeEl, 'admin:topnav');
  }

  #pickLoginBackdrop(site) {
    const list = site?.heroBackgrounds || [];
    if (list.length) {
      return list[this.#bgPickIndex % list.length]?.url || '';
    }
    return site?.mastheadUrl || '';
  }

  #syncLoginStage() {
    const site = adminStore.publicSite;
    const bgUrl = this.#pickLoginBackdrop(site);
    const backdrop = this.$('#login-backdrop');
    if (backdrop && bgUrl && backdrop.dataset.src !== bgUrl) {
      backdrop.dataset.src = bgUrl;
      const img = new Image();
      img.onload = () => {
        backdrop.style.backgroundImage = cssUrl(bgUrl);
        backdrop.classList.add('is-ready');
      };
      img.src = bgUrl;
    }

    const avatarHost = this.$('#login-avatar');
    if (avatarHost && site) {
      const name = site.ownerName || site.siteTitle || ADMIN_COPY.brand;
      renderInto(
        avatarHost,
        site.avatarUrl
          ? html`<img src="${site.avatarUrl}" alt="${name}">`
          : html`${name.slice(0, 1)}`,
      );
    }

    const titleEl = this.$('#login-title');
    if (titleEl && site?.siteTitle) {
      titleEl.textContent = site.siteTitle;
    }

    const errEl = this.$('#login-err');
    if (errEl) {
      errEl.textContent = this.#loginError;
      errEl.classList.toggle('is-hidden', !this.#loginError);
    }

    const submitBtn = this.$('#login-submit');
    if (submitBtn) {
      if (adminStore.busy) submitBtn.setAttribute('loading', '');
      else submitBtn.removeAttribute('loading');
    }
  }

  #syncShellChrome() {
    const site = adminStore.publicSite;
    const admin = adminStore.admin;
    const displayName = admin?.display_name || site?.ownerName || ADMIN_COPY.brand;
    const username = admin?.username ? `@${admin.username}` : (site?.siteTitle || ADMIN_COPY.brandSub);
    const avatarUrl = site?.avatarUrl || '';

    const avatarSlot = this.$('#admin-avatar-slot');
    if (avatarSlot) {
      renderInto(
        avatarSlot,
        avatarUrl
          ? html`<img class="pill-avatar" src="${avatarUrl}" alt="${displayName}">`
          : html`<span class="pill-avatar">${displayName.slice(0, 1)}</span>`,
      );
    }

    const nameEl = this.$('#admin-pill-name');
    if (nameEl) nameEl.textContent = displayName;

    const handleEl = this.$('#admin-pill-handle');
    if (handleEl) handleEl.textContent = username;

    const unread = adminStore.unreadNotifications;
    const unreadEl = this.$('#nav-unread-badge');
    if (unreadEl) {
      unreadEl.textContent = unread > 99 ? '99+' : String(unread);
      unreadEl.classList.toggle('is-hidden', !unread);
    }

    if (this.#mobileOpen) {
      this.#syncMobileDrawer();
    }
    requestAnimationFrame(() => this.#syncNavThumb());
  }

  #pageTagForRoute() {
    switch (this.#route.name) {
      case 'dashboard': return ['yukilog-admin-dashboard', null];
      case 'articles': return ['yukilog-admin-articles', null];
      case 'article-edit': return ['yukilog-admin-article-edit', { attr: 'article-id', val: this.#route.id || '' }];
      case 'series': return ['yukilog-admin-series', null];
      case 'series-edit': return ['yukilog-admin-series-edit', { attr: 'series-id', val: this.#route.id || '' }];
      case 'dynamics': return ['yukilog-admin-dynamics', null];
      case 'dynamic-edit': return ['yukilog-admin-dynamic-edit', { attr: 'dynamic-id', val: this.#route.id || '' }];
      case 'categories': return ['yukilog-admin-categories', null];
      case 'tags': return ['yukilog-admin-tags', null];
      case 'comments': return ['yukilog-admin-comments', null];
      case 'media': return ['yukilog-admin-media', { attr: 'tab', val: this.#route.tab || 'library' }];
      case 'friends': return ['yukilog-admin-friends', null];
      case 'arcade': return ['yukilog-admin-arcade', null];
      case 'notifications': return ['yukilog-admin-notifications', null];
      case 'subscriptions': return ['yukilog-admin-subscriptions', null];
      case 'mail': return ['yukilog-admin-mail', null];
      case 'status': return ['yukilog-admin-status', null];
      case 'settings': return ['yukilog-admin-settings', null];
      default: return ['yukilog-admin-dashboard', null];
    }
  }

  async #syncRouteView(direction = 0, animate = true) {
    if (this.#route.name !== 'article-edit' && this.#immersive) {
      this.#immersive = false;
    }
    this.#syncImmersiveShell();

    const active = this.#activeNavKey();
    for (const el of this.$$('[data-nav-key]')) {
      const isCurrent = el.dataset.navKey === active;
      el.classList.toggle('active', isCurrent);
      el.setAttribute('aria-current', isCurrent ? 'page' : 'false');
    }

    const currentItem = NAV_ITEMS.find((item) => item.key === active) || NAV_ITEMS[0];
    const mobileLabel = this.$('#mobile-nav-current');
    if (mobileLabel) mobileLabel.textContent = currentItem.label;

    const main = this.$('.admin-main');
    if (main) {
      const isEditor =
        this.#route.name === 'article-edit' ||
        this.#route.name === 'series-edit' ||
        this.#route.name === 'dynamic-edit';
      const isShowcase =
        this.#route.name === 'articles' ||
        this.#route.name === 'series' ||
        this.#route.name === 'dynamics' ||
        this.#route.name === 'categories' ||
        this.#route.name === 'tags' ||
        this.#route.name === 'comments' ||
        this.#route.name === 'friends' ||
        this.#route.name === 'arcade' ||
        this.#route.name === 'notifications' ||
        this.#route.name === 'subscriptions' ||
        this.#route.name === 'mail' ||
        this.#route.name === 'status' ||
        this.#route.name === 'settings' ||
        this.#route.name === 'media';
      main.classList.toggle('is-editor', isEditor);
      main.classList.toggle('is-showcase', isShowcase);
    }

    requestAnimationFrame(() => this.#syncNavThumb());

    const routeSnapshot = this.#route;
    const routeKey = `${routeSnapshot.name}:${routeSnapshot.id || ''}:${routeSnapshot.tab || ''}`;
    const stage = this.$('#admin-stage');
    if (!stage) return;

    if (routeKey === this.#currentRouteKey) {
      stage.firstElementChild?.onRouteQueryChange?.(new URLSearchParams(routeSnapshot.query || ''));
      return;
    }

    const loadSeq = ++this.#routeLoadSeq;
    const loaderKey = resolveLoaderKey(routeSnapshot.name);
    const isInitial = !this.#currentRouteKey;
    const prevName = this.#currentRouteKey.split(':')[0];
    const [tag, param] = this.#pageTagForRoute();
    const existing = stage.firstElementChild;
    const samePage = Boolean(existing && existing.tagName.toLowerCase() === tag);
    const needsModule = !loadedRouteModules.has(loaderKey);
    const needsHydrate = !SELF_FETCH_ROUTES.has(loaderKey) && !adminStore.hydrated;

    let showedSkeleton = false;
    if ((needsModule || needsHydrate) && !samePage) {
      const skel = document.createElement('yukilog-skeleton');
      skel.className = 'route-skeleton';
      skel.setAttribute('variant', ROUTE_SKELETON[loaderKey] || 'cards');
      stage.replaceChildren(skel);
      if (animate && !isInitial && prevName !== routeSnapshot.name) {
        animatePageEnter(skel, direction);
      }
      showedSkeleton = true;
    }

    try {
      await Promise.all([
        ensureRouteLoaded(loaderKey),
        needsHydrate ? adminStore.waitHydrated() : Promise.resolve(),
      ]);
    } catch {
      if (this.isConnected && loadSeq === this.#routeLoadSeq) {
        toast.error(COMMON_COPY.status.networkError);
        if (showedSkeleton) {
          const liveStage = this.$('#admin-stage');
          if (liveStage) {
            renderInto(
              liveStage,
              html`
                <yukilog-empty variant="surface" text="${COMMON_COPY.status.networkError}">
                  <yukilog-button size="sm" tone="secondary" pill data-act="retry-route">
                    ${COMMON_COPY.actions.retry}
                  </yukilog-button>
                </yukilog-empty>
              `,
            );
            liveStage.querySelector('[data-act="retry-route"]')?.addEventListener(
              'click',
              () => void this.#syncRouteView(0, false),
              { once: true, signal: this.signal },
            );
          }
        }
      }
      return;
    }

    if (!this.isConnected || loadSeq !== this.#routeLoadSeq || this.#renderedMode !== 'shell') {
      return;
    }

    const liveStage = this.$('#admin-stage');
    if (!liveStage) return;

    this.#currentRouteKey = routeKey;

    const liveExisting = liveStage.firstElementChild;
    const stillSamePage = Boolean(liveExisting && liveExisting.tagName.toLowerCase() === tag);
    if (stillSamePage) {
      if (param) liveExisting.setAttribute(param.attr, param.val);
      liveExisting.onRouteQueryChange?.(new URLSearchParams(routeSnapshot.query || ''));
    } else {
      const el = document.createElement(tag);
      if (param) el.setAttribute(param.attr, param.val);
      liveStage.replaceChildren(el);
    }

    const page = liveStage.firstElementChild;
    if (page && !stillSamePage) {
      if (showedSkeleton) {
        animatePageEnter(page, 0);
      } else if (animate && !isInitial && prevName !== routeSnapshot.name) {
        animatePageEnter(page, direction);
      }
    }
    this.#syncDirtyIndicator();
  }

  #syncMobileDrawer() {
    const host = this.$('#mobile-drawer-host');
    if (!host) return;
    if (!this.#mobileOpen) {
      host.replaceChildren();
      return;
    }

    const active = this.#activeNavKey();
    const unread = adminStore.unreadNotifications;
    const siteTitle = adminStore.publicSite?.siteTitle || ADMIN_COPY.brand;

    renderInto(
      host,
      html`
        <div class="mobile-menu-overlay" data-act="close-menu">
          <section class="mobile-menu" data-stop>
            <header class="mobile-menu-header">
              <strong>${siteTitle} · ${ADMIN_COPY.brandSub}</strong>
              <button class="mobile-close" type="button" data-act="close-menu" aria-label="${ADMIN_COPY.shell.closeMenu}">
                <yukilog-icon name="close" size="18"></yukilog-icon>
              </button>
            </header>
            <nav class="mobile-menu-nav" aria-label="${ADMIN_COPY.shell.navAria}">
              ${NAV_ITEMS.map(
                (item) => html`
                  <a
                    class="mobile-nav-item ${item.key === active ? 'active' : ''}"
                    href="${item.href}"
                    data-mobile-nav="${item.key}"
                  >
                    <yukilog-icon name="${item.icon}" size="18"></yukilog-icon>
                    <span>${item.label}</span>
                    ${item.key === 'notifications' && unread
                      ? html`<span class="mobile-unread">${unread > 99 ? '99+' : unread}</span>`
                      : ''}
                  </a>
                `,
              )}
            </nav>
          </section>
        </div>
      `,
    );

    for (const el of host.querySelectorAll('[data-act="close-menu"]')) {
      el.addEventListener(
        'click',
        () => {
          this.#mobileOpen = false;
          this.#syncMobileDrawer();
        },
        { signal: this.signal },
      );
    }
    host.querySelector('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });
    for (const a of host.querySelectorAll('a[data-mobile-nav]')) {
      const navKey = a.dataset.mobileNav || '';
      if (navKey) {
        a.addEventListener(
          'pointerdown',
          () => void ensureRouteLoaded(navKey).catch(() => {}),
          { passive: true, signal: this.signal },
        );
      }
      a.addEventListener(
        'click',
        () => {
          this.#mobileOpen = false;
          this.#syncMobileDrawer();
        },
        { signal: this.signal },
      );
    }
  }

  template() {
    const mode = this.#desiredMode();
    if (mode === this.#renderedMode) return null;
    this.#renderedMode = mode;

    if (mode === 'checking') {
      return html`
        <div class="checking-stage">
          <yukilog-empty text="${ADMIN_COPY.auth.checking}"></yukilog-empty>
        </div>
        <yukilog-cursor></yukilog-cursor>
      `;
    }

    if (mode === 'login') {
      const site = adminStore.publicSite;
      const auth = ADMIN_COPY.auth;
      const ownerInitial = (site?.ownerName || site?.siteTitle || ADMIN_COPY.brand).slice(0, 1);

      return html`
        <section class="login-stage">
          <div class="login-backdrop" id="login-backdrop" aria-hidden="true"></div>
          <div class="login-scrim" aria-hidden="true"></div>

          <header class="login-corners">
            <a class="login-pill" href="/">
              <yukilog-icon name="chevron-left" size="14"></yukilog-icon>
              <span>${auth.backToSite}</span>
            </a>
            <span class="login-pill is-traits">${auth.traits}</span>
          </header>

          <div class="login-card">
            <div class="login-brand">
              <div class="login-avatar-ring">
                <span class="login-avatar" id="login-avatar">${ownerInitial}</span>
              </div>
              <p class="login-kicker">${auth.consoleTag}</p>
              <h1 id="login-title">${site?.siteTitle || ADMIN_COPY.brand}</h1>
              <p>${auth.subtitle}</p>
            </div>

            <form class="login-form" id="login-form">
              <yukilog-input
                label="${auth.username}"
                name="username"
                autocomplete="username"
                placeholder="${auth.usernamePlaceholder}"
                required
                value="${this.#loginUser}"
              ></yukilog-input>
              <yukilog-input
                label="${auth.password}"
                name="password"
                type="password"
                autocomplete="current-password"
                placeholder="${auth.passwordPlaceholder}"
                required
                value="${this.#loginPass}"
              ></yukilog-input>
              <p class="login-err ${this.#loginError ? '' : 'is-hidden'}" id="login-err">${this.#loginError}</p>
              <div class="login-submit-row">
                <yukilog-button id="login-submit" tone="ink" size="lg" pill full type="submit" ${adminStore.busy ? 'loading' : ''}>
                  ${auth.login}
                </yukilog-button>
              </div>
            </form>
          </div>
        </section>
        <yukilog-cursor></yukilog-cursor>
        <yukilog-toast-host></yukilog-toast-host>
      `;
    }

    const active = this.#activeNavKey();
    const currentItem = NAV_ITEMS.find((item) => item.key === active) || NAV_ITEMS[0];
    const unread = adminStore.unreadNotifications;
    const site = adminStore.publicSite;
    const admin = adminStore.admin;
    const displayName = admin?.display_name || site?.ownerName || ADMIN_COPY.brand;
    const handleText = admin?.username ? `@${admin.username}` : (site?.siteTitle || ADMIN_COPY.brandSub);

    return html`
      <div class="admin-shell">
        <header class="admin-nav-bar">
          <!-- 左胶囊：身份与站点信息显示（新标签页访问公开站，避免误跳丢失草稿） -->
          <a
            class="admin-pill admin-pill-identity"
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            data-tip="${ADMIN_COPY.shell.visitSiteNewTab}"
            data-tip-pos="bottom"
            aria-label="${ADMIN_COPY.shell.visitSiteNewTab}"
          >
            <span id="admin-avatar-slot">
              ${site?.avatarUrl
                ? html`<img class="pill-avatar" src="${site.avatarUrl}" alt="${displayName}">`
                : html`<span class="pill-avatar">${displayName.slice(0, 1)}</span>`}
            </span>
            <span class="pill-identity-meta">
              <strong class="pill-name" id="admin-pill-name">${displayName}</strong>
              <span class="pill-handle" id="admin-pill-handle">${handleText}</span>
            </span>
            <span class="pill-visit-arrow" aria-hidden="true">
              <yukilog-icon name="arrow-up-right" size="14"></yukilog-icon>
            </span>
          </a>

          <!-- 中胶囊：Tab 导航面板（共享弹簧黑滑块 + 窄屏自动切换紧凑菜单胶囊） -->
          <nav class="admin-pill admin-pill-center" aria-label="${ADMIN_COPY.shell.navAria}">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
            <div class="nav-links">
              ${NAV_ITEMS.map(
                (item) => html`
                  <a
                    class="nav-item ${item.key === active ? 'active' : ''}"
                    data-nav-key="${item.key}"
                    href="${item.href}"
                    aria-current="${item.key === active ? 'page' : 'false'}"
                  >
                    <span>${item.label}</span>
                    ${item.key === 'notifications'
                      ? html`<span class="nav-unread ${unread ? '' : 'is-hidden'}" id="nav-unread-badge">${unread > 99 ? '99+' : unread}</span>`
                      : ''}
                  </a>
                `,
              )}
            </div>
            <button
              class="nav-mobile-trigger"
              type="button"
              data-act="menu"
              aria-label="${ADMIN_COPY.shell.openMenu}"
            >
              <yukilog-icon name="menu" size="16"></yukilog-icon>
              <span id="mobile-nav-current">${currentItem.label}</span>
            </button>
          </nav>

          <!-- 右胶囊组：未保存修改指示 + 退出登录 -->
          <div class="admin-right-cluster">
            <span class="admin-dirty-pill is-hidden" id="admin-dirty-pill" role="status">
              <span class="dirty-dot" aria-hidden="true"></span>
              <span>${ADMIN_COPY.shell.unsavedBadge}</span>
            </span>
            <button
              class="admin-pill admin-pill-logout"
              type="button"
              data-act="logout"
              data-tip="${ADMIN_COPY.shell.logoutTip}"
              data-tip-pos="bottom"
              aria-label="${ADMIN_COPY.shell.logout}"
            >
              <yukilog-icon name="logout" size="15"></yukilog-icon>
              <span class="logout-label">${ADMIN_COPY.shell.logout}</span>
            </button>
          </div>
        </header>

        <div id="mobile-drawer-host"></div>

        <main class="admin-main ${this.#route.name === 'article-edit' || this.#route.name === 'series-edit' || this.#route.name === 'dynamic-edit' ? 'is-editor' : ''} ${this.#route.name === 'articles' || this.#route.name === 'series' || this.#route.name === 'dynamics' || this.#route.name === 'categories' || this.#route.name === 'tags' || this.#route.name === 'comments' || this.#route.name === 'friends' || this.#route.name === 'arcade' || this.#route.name === 'notifications' || this.#route.name === 'subscriptions' || this.#route.name === 'mail' || this.#route.name === 'status' || this.#route.name === 'settings' || this.#route.name === 'media' ? 'is-showcase' : ''}">
          <div class="admin-stage" id="admin-stage"></div>
        </main>
      </div>
      <yukilog-cursor></yukilog-cursor>
      <yukilog-image-viewer></yukilog-image-viewer>
      <yukilog-toast-host></yukilog-toast-host>
    `;
  }

  onRendered() {
    if (this.#renderedMode === 'login') {
      const form = this.$('#login-form');
      if (!form) return;
      this.#syncLoginStage();
      const userInput = this.$('yukilog-input[name="username"]');
      const passInput = this.$('yukilog-input[name="password"]');
      userInput?.addEventListener('input', (e) => { this.#loginUser = e.detail?.value ?? userInput.value; }, { signal: this.signal });
      passInput?.addEventListener('input', (e) => { this.#loginPass = e.detail?.value ?? passInput.value; }, { signal: this.signal });
      form.addEventListener(
        'submit',
        (event) => {
          event.preventDefault();
          const username = String(userInput?.value ?? this.#loginUser ?? '').trim();
          const password = String(passInput?.value ?? this.#loginPass ?? '');
          this.#loginUser = username;
          this.#loginPass = password;
          this.#loginError = '';
          this.#syncLoginStage();
          void adminStore.run(async () => {
            try {
              await adminStore.login(username, password);
              this.#loginPass = '';
            } catch (err) {
              this.#loginError = err?.message || ADMIN_COPY.auth.loginFailed;
              this.#syncLoginStage();
              throw err;
            }
          });
        },
        { signal: this.signal },
      );
      requestAnimationFrame(() => userInput?.focus?.());
      return;
    }

    if (this.#renderedMode === 'shell') {
      this.#syncShellChrome();
      void this.#syncRouteView(0, false);
      this.#scheduleIdleRoutePreload();

      for (const a of this.$$('.admin-pill-center a[data-nav-key]')) {
        const navKey = a.dataset.navKey || '';
        if (!navKey) continue;
        let warmTimer = 0;
        const pOpts = { passive: true, signal: this.signal };
        a.addEventListener(
          'pointerenter',
          () => {
            if (loadedRouteModules.has(resolveLoaderKey(navKey))) return;
            clearTimeout(warmTimer);
            warmTimer = setTimeout(() => void ensureRouteLoaded(navKey).catch(() => {}), 70);
          },
          pOpts,
        );
        a.addEventListener('pointerleave', () => clearTimeout(warmTimer), pOpts);
        a.addEventListener(
          'pointerdown',
          () => {
            clearTimeout(warmTimer);
            if (!loadedRouteModules.has(resolveLoaderKey(navKey))) {
              void ensureRouteLoaded(navKey).catch(() => {});
            }
          },
          pOpts,
        );
      }

      this.$('[data-act="logout"]')?.addEventListener(
        'click',
        async () => {
          const s = ADMIN_COPY.shell;
          const dirty = this.#activePageHasUnsaved();
          const ok = await confirmModal({
            title: s.logoutConfirmTitle,
            message: dirty ? s.logoutConfirmDirty : s.logoutConfirmMsg,
            confirmText: s.logout,
            cancelText: COMMON_COPY.actions.cancel,
            tone: 'danger',
          });
          if (!ok) return;
          await adminStore.logout();
        },
        { signal: this.signal },
      );
      this.$('[data-act="menu"]')?.addEventListener(
        'click',
        () => {
          this.#mobileOpen = !this.#mobileOpen;
          this.#syncMobileDrawer();
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin', YukilogAdmin);
