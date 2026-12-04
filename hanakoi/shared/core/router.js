/** 轻量前端路由辅助（公开站 History 模式 / 管理端 Hash 模式）。 */

export function navigatePath(url, { replace = false } = {}) {
  const next = new URL(url, window.location.origin);
  const target = `${next.pathname}${next.search}${next.hash}`;
  if (replace) history.replaceState(null, '', target);
  else history.pushState(null, '', target);
  window.dispatchEvent(new Event('yukilog:navigate'));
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
