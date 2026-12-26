/**
 * 管理端 Hash Query 状态持久化工具：
 * - 将各列表页的筛选条件、Tab、搜索词与页码无损编码到 location.hash（如 #/articles?status=draft&page=3）；
 * - 写入采用 history.replaceState 并严格保留 history.state（不破坏 nav-state.js 返回来源与滚动记忆）；
 * - 同步派发 yukilog:hash-sync 通知外壳更新 #lastHash，确保进入编辑页后点返回胶囊精准还原筛选与页码。
 */

/** 解析当前（或指定）hash 的路径段与查询参数。 */
export function parseHashUrl(rawHash = window.location.hash) {
  let hash = String(rawHash || '#/').replace(/^#/, '');
  hash = hash.replace(/^\/?admin#?/, '/');
  if (!hash.startsWith('/')) hash = `/${hash}`;
  const qIndex = hash.indexOf('?');
  const path = qIndex >= 0 ? hash.slice(0, qIndex) : hash;
  const query = qIndex >= 0 ? hash.slice(qIndex + 1) : '';
  return {
    path: path || '/',
    params: new URLSearchParams(query),
  };
}

/** 读取当前 hash 中的 URLSearchParams。 */
export function readHashParams(rawHash = window.location.hash) {
  return parseHashUrl(rawHash).params;
}

/**
 * 将当前页的筛选/分页参数静默写入 hash query（自动过滤空值与默认值）。
 * @param {string} routeBase 如 '#/articles' 或 '/articles'
 * @param {Record<string, string | number | boolean | null | undefined>} entries
 * @param {Record<string, string | number | boolean>} [defaults] 与默认值一致的键自动省略，保持 URL 简洁
 */
export function writeHashParams(routeBase, entries = {}, defaults = {}) {
  const normalizedBase = routeBase.startsWith('#')
    ? routeBase
    : `#${routeBase.startsWith('/') ? routeBase : `/${routeBase}`}`;

  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(entries)) {
    if (raw === undefined || raw === null || raw === '') continue;
    const str = String(raw);
    if (defaults[key] !== undefined && str === String(defaults[key])) continue;
    params.set(key, str);
  }

  const qs = params.toString();
  const nextHash = qs ? `${normalizedBase}?${qs}` : normalizedBase;
  if (window.location.hash === nextHash) return nextHash;

  const target = `${window.location.pathname}${window.location.search}${nextHash}`;
  history.replaceState(history.state, '', target);
  window.dispatchEvent(new CustomEvent('yukilog:hash-sync', { detail: { hash: nextHash } }));
  return nextHash;
}
