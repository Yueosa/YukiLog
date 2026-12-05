/**
 * 轻量前端路由辅助（公开站 History 模式 / 管理端 Hash 模式）。
 * 集成全站导航历史与滚动高度快照（nav-state.js），确保从任何页面进出都能无损恢复原进度。
 */

import {
  cancelPendingScrollRestore,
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

/** 优先无损回退到站内来源页（保留筛选条件与滚动高度），无站内来源时跳回 fallbackUrl。 */
export function navigateBackOr(fallbackUrl = '/articles') {
  if (hasInSiteBackTarget() && window.history.length > 1) {
    window.history.back();
    return;
  }
  navigatePath(fallbackUrl);
}

export function navigateHash(hash) {
  const normalized = hash.startsWith('#') ? hash : `#${hash}`;
  if (window.location.hash === normalized) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = normalized;
  }
}

export function parseQuery(search = window.location.search) {
  return new URLSearchParams(search);
}
