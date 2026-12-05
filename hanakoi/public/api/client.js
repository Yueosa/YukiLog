/** 公开站只读与访客互动 API 客户端（严格封装 /api/public/* 与访客写端点）。 */

import { apiRequest } from '../../shared/core/http.js';

export const publicApi = Object.freeze({
  site: () => apiRequest('/api/public/site'),

  articles: ({ sort = 'featured', category = '', tag = '', page = 1, pageSize = 12 } = {}) => {
    const params = new URLSearchParams({ sort, page: String(page), pageSize: String(pageSize) });
    if (category) params.set('category', category);
    if (tag) params.set('tag', tag);
    return apiRequest(`/api/public/articles?${params}`);
  },
  articleDetail: (slug) => apiRequest(`/api/public/articles/${encodeURIComponent(slug)}`),
  articleComments: (slug) => apiRequest(`/api/public/articles/${encodeURIComponent(slug)}/comments`),

  seriesList: () => apiRequest('/api/public/series'),
  seriesDetail: (slug) => apiRequest(`/api/public/series/${encodeURIComponent(slug)}`),

  dynamics: ({ page = 1, pageSize = 12 } = {}) =>
    apiRequest(`/api/public/dynamics?page=${page}&pageSize=${pageSize}`),
  dynamicComments: (id) => apiRequest(`/api/public/dynamics/${id}/comments`),

  friends: () => apiRequest('/api/public/friends'),
  pulse: () => apiRequest('/api/public/pulse'),
  searchFacets: () => apiRequest('/api/public/search/facets'),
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
    return apiRequest(`/api/public/search?${params}`);
  },

  /* 访客互动端点 */
  recordArticleView: (id) => apiRequest(`/api/articles/${id}/view`, { method: 'POST' }),
  getArticleMetrics: (id) => apiRequest(`/api/articles/${id}/metrics`),
  likeArticle: (id) => apiRequest(`/api/articles/${id}/like`, { method: 'PUT' }),
  unlikeArticle: (id) => apiRequest(`/api/articles/${id}/like`, { method: 'DELETE' }),
  createArticleComment: (id, body) =>
    apiRequest(`/api/articles/${id}/comments`, { method: 'POST', body }),

  getDynamicMetrics: (id) => apiRequest(`/api/dynamics/${id}/metrics`),
  likeDynamic: (id) => apiRequest(`/api/dynamics/${id}/like`, { method: 'POST' }),
  unlikeDynamic: (id) => apiRequest(`/api/dynamics/${id}/like`, { method: 'DELETE' }),
  createDynamicComment: (id, body) =>
    apiRequest(`/api/dynamics/${id}/comments`, { method: 'POST', body }),

  applyFriendLink: (body) =>
    apiRequest('/api/friend-link-applications', { method: 'POST', body }),
  subscribe: (body) => apiRequest('/api/subscriptions', { method: 'POST', body }),
});
