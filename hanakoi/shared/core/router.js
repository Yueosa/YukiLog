/**
 * 轻量前端路由辅助（公开站 History 模式 / 管理端 Hash 模式）。
 * 集成全站导航历史与滚动高度快照（nav-state.js），确保公开站与管理端从任何页面进出都能无损恢复原来源与进度。
 */

import {
  cancelPendingScrollRestore,
  createNextHashNavState,
  createNextNavState,
  ensureCurrentNavState,
  hasInSiteBackTarget,
  snapshotCurrentScroll,
} from './nav-state.js';

export function navigatePath(url, { replace = false } = {}) {
  cancelPendingScrollRestore();
  ensureCurrentNavState();
  const next = new URL(url, window.location.origin);
  const target = `${next.pathname}${next.search}${next.hash}`;
  if (replace) {
    history.replaceState(history.state, '', target);
  } else {
    snapshotCurrentScroll();
    history.pushState(createNextNavState(), '', target);
  }
  window.dispatchEvent(new Event('yukilog:navigate'));
}

export function navigateHash(hash, { replace = false } = {}) {
  cancelPendingScrollRestore();
  ensureCurrentNavState();
  const normalized = hash.startsWith('#') ? hash : `#${hash}`;
  const current = window.location.hash || '#/';
  if (current === normalized) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  const target = `${window.location.pathname}${window.location.search}${normalized}`;
  if (replace) {
    history.replaceState(history.state, '', target);
  } else {
    snapshotCurrentScroll();
    history.pushState(createNextHashNavState(current), '', target);
  }
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** 优先无损回退到站内来源页（保留筛选条件、Tab 与滚动高度），无站内来源时跳回 fallbackUrl。 */
export function navigateBackOr(fallbackUrl = '/articles') {
  if (hasInSiteBackTarget() && window.history.length > 1) {
    window.history.back();
    return;
  }
  if (String(fallbackUrl).startsWith('#')) {
    navigateHash(fallbackUrl);
  } else {
    navigatePath(fallbackUrl);
  }
}

export function parseQuery(search = window.location.search) {
  return new URLSearchParams(search);
}
