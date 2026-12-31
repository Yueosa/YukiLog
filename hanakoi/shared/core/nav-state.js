/**
 * 全站导航历史与滚动进度管理器（纯原生零依赖，同时覆盖公开站 History 路由与管理台 Hash 路由）。
 * - 为每次站内 SPA 路由分配唯一 navId 写入 history.state；
 * - 离开页面前自动保存当前滚动高度（含 window.scrollY）；
 * - 后退/点击 <yukilog-back-pill> 时精确恢复原页面的滚动进度，并实时提供来源标签（如「返回首页」「返回正文外链扫描」）。
 */

import { COMMON_COPY } from '../copy/common.js';
import { PUBLIC_COPY } from '../copy/public.js';
import { ADMIN_COPY } from '../copy/admin.js';

const scrollMemory = new Map();
let navSeq = 0;
let activeRestoreCleanup = null;

function nextNavId() {
  return `yk-${Date.now().toString(36)}-${++navSeq}`;
}

export function describeRouteOrigin(pathname = window.location.pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  const o = PUBLIC_COPY.navOrigins;
  if (path === '/') return o.home;
  if (path === '/articles') return o.articles;
  if (path.startsWith('/articles/')) return o.article;
  if (path === '/series') return o.series;
  if (path.startsWith('/series/')) return o.seriesDetail;
  if (path === '/dynamics') return o.dynamics;
  if (path === '/friends') return o.friends;
  if (path === '/search') return o.search;
  return COMMON_COPY.nav.backPrev;
}

export function describeHashOrigin(rawHash = window.location.hash) {
  const cleaned = String(rawHash || '').replace(/^#/, '').replace(/^\/?admin#?/, '/');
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
}

/** 确保当前 history entry 拥有受管状态对象。 */
export function ensureCurrentNavState() {
  const cur = history.state;
  if (cur && typeof cur === 'object' && cur.__ykNavId) {
    return cur;
  }
  const initial = {
    __ykNavId: nextNavId(),
    fromPath: null,
    fromLabel: null,
  };
  try {
    history.replaceState(initial, '', window.location.href);
  } catch {
    /* 静默容错 */
  }
  return initial;
}

/** 在离开当前页面前保存滚动位置。 */
export function snapshotCurrentScroll() {
  const state = ensureCurrentNavState();
  scrollMemory.set(state.__ykNavId, {
    x: window.scrollX || 0,
    y: window.scrollY || 0,
  });
}

/** 构建公开站下一次 pushState 的受管导航状态（记录来源路径与文案）。 */
export function createNextNavState() {
  const fromPath = `${window.location.pathname}${window.location.search}`;
  return {
    __ykNavId: nextNavId(),
    fromPath,
    fromLabel: describeRouteOrigin(window.location.pathname),
  };
}

/** 构建管理台 Hash 路由下一次导航的受管状态（记录来源 Hash 与文案）。 */
export function createNextHashNavState(fromHash = window.location.hash || '#/') {
  const normalized = fromHash && fromHash.startsWith('#') ? fromHash : '#/';
  return {
    __ykNavId: nextNavId(),
    fromPath: normalized,
    fromLabel: describeHashOrigin(normalized),
  };
}

/**
 * 接管浏览器原生 <a href="#/..."> 触发的 hashchange：
 * 若该历史记录条目尚未受管（说明是前进跳转而非 history.back()），自动补齐来源 Hash 与返回文案。
 */
export function adoptHashNavigation(prevHash) {
  const cur = history.state;
  if (cur && typeof cur === 'object' && cur.__ykNavId) {
    return { state: cur, isBackOrManaged: true };
  }
  const state = createNextHashNavState(prevHash);
  try {
    history.replaceState(state, '', window.location.href);
  } catch {
    /* 静默容错 */
  }
  return { state, isBackOrManaged: false };
}

/** 当前文章/子页是否拥有站内来源（可无损 history.back() 返回）。 */
export function hasInSiteBackTarget() {
  return Boolean(history.state?.fromPath);
}

/** 获取当前返回按钮应当显示的来源文案。 */
export function getBackLabel(fallbackLabel = PUBLIC_COPY.navOrigins.articles) {
  return history.state?.fromLabel || fallbackLabel;
}

/** 查询当前历史条目已保存的垂直滚动位置（用于判断后退回首页是回首屏还是回内容流）。 */
export function getSavedScrollYForCurrent() {
  const id = history.state?.__ykNavId;
  const saved = id ? scrollMemory.get(id) : null;
  return saved?.y || 0;
}

/**
 * 在 popstate/hashchange 回到历史记录项时，等待异步内容撑开高度后无损恢复滚动位置。
 * 用户一旦手动滚轮或触控操作立即让出控制权，绝不跟用户抢滚动条。
 */
export function restoreScrollForCurrent() {
  activeRestoreCleanup?.();
  activeRestoreCleanup = null;

  const id = history.state?.__ykNavId;
  const saved = id ? scrollMemory.get(id) : null;
  if (!saved || saved.y <= 0) {
    return false;
  }

  const targetY = saved.y;
  let done = false;
  let attempts = 0;
  let timer = null;
  let observer = null;

  const stop = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    observer?.disconnect();
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('pointerdown', stop);
    activeRestoreCleanup = null;
  };

  const tryApply = () => {
    if (done) return;
    attempts += 1;
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (maxY >= targetY - 4 || attempts >= 24) {
      window.scrollTo({ top: Math.min(targetY, maxY), left: saved.x, behavior: 'instant' });
      if (maxY >= targetY - 4 || attempts >= 24) {
        stop();
        return;
      }
    }
    timer = setTimeout(tryApply, 60);
  };

  window.addEventListener('wheel', stop, { passive: true, once: true });
  window.addEventListener('touchstart', stop, { passive: true, once: true });
  window.addEventListener('pointerdown', stop, { passive: true, once: true });
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => tryApply());
    observer.observe(document.documentElement);
  }
  activeRestoreCleanup = stop;
  requestAnimationFrame(tryApply);
  setTimeout(stop, 1600);
  return true;
}

export function cancelPendingScrollRestore() {
  activeRestoreCleanup?.();
  activeRestoreCleanup = null;
}
