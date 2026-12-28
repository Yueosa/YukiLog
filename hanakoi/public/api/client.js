/**
 * 公开站只读与访客互动 API 客户端（严格封装 /api/public/* 与访客写端点）。
 * - 内置短 TTL 内存缓存与同 URL 并发去重（inFlight），消除 SPA 切页/返回时的重复云端等待与 300ms 限流撞车；
 * - 提供悬停/按下/路由级预取接口（prefetchArticle / prefetchSeries / prefetchRoute），在点击落指与退场动画期间提前拉取数据。
 */

import { apiRequest } from '../../shared/core/http.js';

const MAX_CACHE_ENTRIES = 80;
const responseCache = new Map();
const inFlight = new Map();

function readCache(key, ttlMs) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > ttlMs) return null;
  return entry.data;
}

function writeCache(key, data) {
  if (responseCache.has(key)) responseCache.delete(key);
  responseCache.set(key, { data, ts: Date.now() });
  if (responseCache.size > MAX_CACHE_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
}

function invalidatePrefix(prefix) {
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) responseCache.delete(key);
  }
}

function cachedGet(path, ttlMs = 60_000) {
  const hit = readCache(path, ttlMs);
  if (hit !== null) return Promise.resolve(hit);
  if (inFlight.has(path)) return inFlight.get(path);
  const promise = apiRequest(path)
    .then((data) => {
      writeCache(path, data);
      return data;
    })
    .finally(() => {
      inFlight.delete(path);
    });
  inFlight.set(path, promise);
  return promise;
}

function articlesPath({ sort = 'featured', category = '', tag = '', page = 1, pageSize = 12 } = {}) {
  const params = new URLSearchParams({ sort, page: String(page), pageSize: String(pageSize) });
  if (category) params.set('category', category);
  if (tag) params.set('tag', tag);
  return `/api/public/articles?${params}`;
}

function articleDetailPath(slug) {
  return `/api/public/articles/${encodeURIComponent(slug)}`;
}

function seriesDetailPath(slug) {
  return `/api/public/series/${encodeURIComponent(slug)}`;
}

function dynamicsPath({ page = 1, pageSize = 12, focus = '' } = {}) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (focus) params.set('focus', focus);
  return `/api/public/dynamics?${params}`;
}

export const publicApi = Object.freeze({
  site: () => cachedGet('/api/public/site', 300_000),
  viewer: () => apiRequest('/api/public/viewer'),

  articles: (opts = {}) => cachedGet(articlesPath(opts), 60_000),
  articleDetail: (slug) => cachedGet(articleDetailPath(slug), 120_000),
  articleComments: (slug) => cachedGet(`/api/public/articles/${encodeURIComponent(slug)}/comments`, 20_000),

  seriesList: () => cachedGet('/api/public/series', 60_000),
  seriesDetail: (slug) => cachedGet(seriesDetailPath(slug), 90_000),

  dynamics: (opts = {}) => cachedGet(dynamicsPath(opts), 45_000),
  dynamicComments: (id) => cachedGet(`/api/public/dynamics/${id}/comments`, 20_000),

  friends: () => cachedGet('/api/public/friends', 120_000),
  pulse: () => cachedGet('/api/public/pulse', 45_000),
  searchFacets: () => cachedGet('/api/public/search/facets', 120_000),
  search: (input = {}, legacyPage = 1) => {
    const opts = typeof input === 'string' ? { q: input, page: legacyPage } : (input || {});
    const params = new URLSearchParams();
    if (opts.q) params.set('q', opts.q);
    if (opts.scope && opts.scope !== 'all') params.set('scope', opts.scope);
    if (opts.sort && opts.sort !== 'relevance') params.set('sort', opts.sort);
    if (opts.category) params.set('category', opts.category);
    if (opts.tag) params.set('tag', opts.tag);
    if (opts.series) params.set('series', opts.series);
    if (opts.from) params.set('from', opts.from);
    if (opts.to) params.set('to', opts.to);
    if (opts.page && opts.page > 1) params.set('page', String(opts.page));
    if (opts.pageSize) params.set('pageSize', String(opts.pageSize));
    return cachedGet(`/api/public/search?${params}`, 30_000);
  },

  /* 静默预取：用于卡片悬停/按下与路由冷启并发预热，不抛异常、复用并发去重 */
  prefetchArticle(slug) {
    if (!slug) return Promise.resolve(null);
    return cachedGet(articleDetailPath(slug), 120_000).catch(() => null);
  },
  prefetchSeries(slug) {
    if (!slug) return Promise.resolve(null);
    return cachedGet(seriesDetailPath(slug), 90_000).catch(() => null);
  },
  prefetchRoute(rawHref) {
    if (!rawHref) return;
    let url;
    try {
      url = new URL(rawHref, window.location.origin);
    } catch {
      return;
    }
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const q = url.searchParams;
    if (path === '/') {
      const sort = q.get('sort') || 'featured';
      void cachedGet(articlesPath({ sort, pageSize: sort === 'featured' ? 50 : 12 }), 60_000).catch(() => {});
      void cachedGet('/api/public/series', 60_000).catch(() => {});
      void cachedGet(dynamicsPath({ pageSize: 10 }), 45_000).catch(() => {});
      void cachedGet('/api/public/pulse', 45_000).catch(() => {});
      return;
    }
    if (path === '/articles') {
      void cachedGet(
        articlesPath({
          sort: q.get('sort') || 'recent',
          category: q.get('category') || '',
          tag: q.get('tag') || '',
          page: Math.max(1, Number(q.get('page')) || 1),
          pageSize: 6,
        }),
        60_000,
      ).catch(() => {});
      return;
    }
    if (path.startsWith('/articles/')) {
      const slug = decodeURIComponent(path.slice('/articles/'.length));
      if (slug) void this.prefetchArticle(slug);
      return;
    }
    if (path === '/series') {
      void cachedGet('/api/public/series', 60_000).catch(() => {});
      return;
    }
    if (path.startsWith('/series/')) {
      const slug = decodeURIComponent(path.slice('/series/'.length));
      if (slug) void this.prefetchSeries(slug);
      return;
    }
    if (path === '/dynamics') {
      const focus = url.hash.startsWith('#dynamic-')
        ? decodeURIComponent(url.hash.slice('#dynamic-'.length))
        : '';
      void cachedGet(
        dynamicsPath({ page: Math.max(1, Number(q.get('page')) || 1), pageSize: 12, focus }),
        45_000,
      ).catch(() => {});
      return;
    }
    if (path.startsWith('/dynamics/')) {
      const focus = decodeURIComponent(path.slice('/dynamics/'.length));
      if (focus) {
        void cachedGet(dynamicsPath({ page: 1, pageSize: 12, focus }), 45_000).catch(() => {});
      }
      return;
    }
    if (path === '/friends') {
      void cachedGet('/api/public/friends', 120_000).catch(() => {});
      return;
    }
    if (path === '/search') {
      void cachedGet('/api/public/search/facets', 120_000).catch(() => {});
      return;
    }
    if (path === '/arcade') {
      void cachedGet('/api/public/arcade/games', 10_000).catch(() => {});
    }
  },

  /* 访客互动端点 */
  recordArticleView: (id) => apiRequest(`/api/articles/${id}/view`, { method: 'POST' }),
  getArticleMetrics: (id) => apiRequest(`/api/articles/${id}/metrics`),
  likeArticle: (id) => apiRequest(`/api/articles/${id}/like`, { method: 'PUT' }),
  unlikeArticle: (id) => apiRequest(`/api/articles/${id}/like`, { method: 'DELETE' }),
  createArticleComment: async (id, body) => {
    const res = await apiRequest(`/api/articles/${id}/comments`, { method: 'POST', body });
    invalidatePrefix('/api/public/articles/');
    invalidatePrefix('/api/public/pulse');
    return res;
  },

  getDynamicMetrics: (id) => apiRequest(`/api/dynamics/${id}/metrics`),
  likeDynamic: (id) => apiRequest(`/api/dynamics/${id}/like`, { method: 'POST' }),
  unlikeDynamic: (id) => apiRequest(`/api/dynamics/${id}/like`, { method: 'DELETE' }),
  createDynamicComment: async (id, body) => {
    const res = await apiRequest(`/api/dynamics/${id}/comments`, { method: 'POST', body });
    invalidatePrefix(`/api/public/dynamics/${id}/comments`);
    if (res?.status === 'visible') invalidatePrefix('/api/public/dynamics?');
    invalidatePrefix('/api/public/pulse');
    return res;
  },

  applyFriendLink: (body) =>
    apiRequest('/api/friend-link-applications', { method: 'POST', body }),
  subscribe: (body) => apiRequest('/api/subscriptions', { method: 'POST', body }),

  /* 夜航电玩厅通用目录与实时排行榜端点（实时直连数据库，零前端本地存储） */
  arcadeGames: () => cachedGet('/api/public/arcade/games', 10_000),
  arcadeScores: (game, variant = '') =>
    cachedGet(
      `/api/public/arcade/${encodeURIComponent(game)}/scores${variant ? `?variant=${encodeURIComponent(variant)}` : ''}`,
      3_000,
    ),
  submitArcadeScore: async (game, body) => {
    const res = await apiRequest(`/api/public/arcade/${encodeURIComponent(game)}/scores`, {
      method: 'POST',
      body,
    });
    invalidatePrefix(`/api/public/arcade/${encodeURIComponent(game)}/scores`);
    invalidatePrefix('/api/public/arcade/games');
    invalidatePrefix('/api/public/pulse');
    return res;
  },
});
