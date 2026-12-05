/**
 * 全站导航历史与滚动进度管理器（纯原生零依赖，同时覆盖公开站 History 路由与管理台 Hash 路由）。
 * - 为每次站内 SPA 路由分配唯一 navId 写入 history.state；
 * - 离开页面前自动保存当前滚动高度（含 window.scrollY）；
 * - 后退/点击 <yukilog-back-pill> 时精确恢复原页面的滚动进度，并实时提供来源标签（如「返回首页」「返回正文外链扫描」）。
 */

const scrollMemory = new Map();
let navSeq = 0;
let activeRestoreCleanup = null;

function nextNavId() {
  return `yk-${Date.now().toString(36)}-${++navSeq}`;
}

export function describeRouteOrigin(pathname = window.location.pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return '返回首页';
  if (path === '/articles') return '返回文章列表';
  if (path.startsWith('/articles/')) return '返回文章';
  if (path === '/series') return '返回系列';
  if (path.startsWith('/series/')) return '返回系列目录';
  if (path === '/dynamics') return '返回动态';
  if (path === '/friends') return '返回友链';
  if (path === '/search') return '返回搜索结果';
  return '返回上一页';
}

export function describeHashOrigin(rawHash = window.location.hash) {
  const cleaned = String(rawHash || '').replace(/^#/, '').replace(/^\/?admin#?/, '/');
  const [pathPart = '', queryPart = ''] = cleaned.split('?');
  const [head, second] = pathPart.split('/').filter(Boolean);
  const params = new URLSearchParams(queryPart);

  switch (head) {
    case undefined:
      return '返回概览';
    case 'articles':
      return second ? '返回文章编辑' : '返回文章列表';
    case 'series':
      return second ? '返回系列编排' : '返回系列列表';
    case 'dynamics':
      return second ? '返回动态编辑' : '返回动态列表';
    case 'categories':
    case 'taxonomy':
      return '返回分类管理';
    case 'tags':
      return '返回标签管理';
    case 'comments':
      return '返回评论';
    case 'media':
      return params.get('tab') === 'external' ? '返回正文外链扫描' : '返回媒体库';
    case 'friends':
      return '返回友链';
    case 'notifications':
      return '返回消息';
    case 'subscriptions':
      return '返回订阅';
    case 'settings':
    case 'appearance':
      return '返回站点设置';
    default:
      return '返回上一页';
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
export function getBackLabel(fallbackLabel = '返回文章列表') {
  return history.state?.fromLabel || fallbackLabel;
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
