/** 管理端 API 客户端：严格封装全部 /api/admin/* 端点。 */

import { apiRequest, apiUpload } from '../../shared/core/http.js';

export const adminApi = Object.freeze({
  /* 认证 */
  session: () => apiRequest('/api/admin/auth/session'),
  login: (username, password) =>
    apiRequest('/api/admin/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => apiRequest('/api/admin/auth/logout', { method: 'POST' }),
  changePassword: (current_password, new_password) =>
    apiRequest('/api/admin/auth/password', {
      method: 'PUT',
      body: { current_password, new_password },
    }),

  /* 概览与站点公开身份（供登录页展示） */
  publicSite: () => apiRequest('/api/public/site'),
  overview: () => apiRequest('/api/admin/overview'),

  /* 文章与预览 */
  listArticles: () => apiRequest('/api/admin/articles'),
  getArticle: (id) => apiRequest(`/api/admin/articles/${id}`),
  createArticle: (body) => apiRequest('/api/admin/articles', { method: 'POST', body }),
  updateArticle: (id, body) => apiRequest(`/api/admin/articles/${id}`, { method: 'PUT', body }),
  deleteArticle: (id) => apiRequest(`/api/admin/articles/${id}`, { method: 'DELETE' }),
  publishArticle: (id, published_at = null) =>
    apiRequest(`/api/admin/articles/${id}/publish`, {
      method: 'POST',
      body: published_at ? { published_at } : {},
    }),
  withdrawArticle: (id) => apiRequest(`/api/admin/articles/${id}/withdraw`, { method: 'POST' }),
  setArticleFeatured: (id, featured) =>
    apiRequest(`/api/admin/articles/${id}/featured`, { method: 'PUT', body: { featured } }),
  previewMarkup: (source, signal) =>
    apiRequest('/api/admin/markup-preview', { method: 'POST', body: { source }, signal }),
  inspectMarkup: (source, signal) =>
    apiRequest('/api/admin/markup-preview', { method: 'POST', body: { source, inspect: true }, signal }),

  /* 系列与章节 */
  listSeries: () => apiRequest('/api/admin/series'),
  createSeries: (body) => apiRequest('/api/admin/series', { method: 'POST', body }),
  updateSeries: (id, body) => apiRequest(`/api/admin/series/${id}`, { method: 'PATCH', body }),
  deleteSeries: (id) => apiRequest(`/api/admin/series/${id}`, { method: 'DELETE' }),
  getSeriesOutline: (id) => apiRequest(`/api/admin/series/${id}/chapters`),
  saveSeriesChapters: (id, body) =>
    apiRequest(`/api/admin/series/${id}/chapters`, { method: 'PUT', body }),

  /* 动态 */
  listDynamics: () => apiRequest('/api/admin/dynamics'),
  getDynamic: (id) => apiRequest(`/api/admin/dynamics/${id}`),
  createDynamic: (body) => apiRequest('/api/admin/dynamics', { method: 'POST', body }),
  updateDynamic: (id, body) => apiRequest(`/api/admin/dynamics/${id}`, { method: 'PUT', body }),
  deleteDynamic: (id) => apiRequest(`/api/admin/dynamics/${id}`, { method: 'DELETE' }),
  publishDynamic: (id) => apiRequest(`/api/admin/dynamics/${id}/publish`, { method: 'POST', body: {} }),
  withdrawDynamic: (id) => apiRequest(`/api/admin/dynamics/${id}/withdraw`, { method: 'POST' }),

  /* 分类与标签 */
  listCategories: () => apiRequest('/api/admin/categories'),
  createCategory: (body) => apiRequest('/api/admin/categories', { method: 'POST', body }),
  updateCategory: (id, body) => apiRequest(`/api/admin/categories/${id}`, { method: 'PUT', body }),
  deleteCategory: (id) => apiRequest(`/api/admin/categories/${id}`, { method: 'DELETE' }),
  migrateCategory: (id, target_category_id) =>
    apiRequest(`/api/admin/categories/${id}/migrate`, { method: 'POST', body: { target_category_id } }),

  listTags: () => apiRequest('/api/admin/tags'),
  createTag: (body) => apiRequest('/api/admin/tags', { method: 'POST', body }),
  updateTag: (id, body) => apiRequest(`/api/admin/tags/${id}`, { method: 'PUT', body }),
  deleteTag: (id) => apiRequest(`/api/admin/tags/${id}`, { method: 'DELETE' }),
  mergeTag: (id, target_tag_id) =>
    apiRequest(`/api/admin/tags/${id}/merge`, { method: 'POST', body: { target_tag_id } }),
  cleanUnusedTags: () => apiRequest('/api/admin/tags/clean-unused', { method: 'POST' }),

  /* 评论 */
  listComments: () => apiRequest('/api/admin/comments'),
  updateCommentStatus: (id, status) =>
    apiRequest(`/api/admin/comments/${id}`, { method: 'PUT', body: { status } }),
  replyComment: (id, content) =>
    apiRequest(`/api/admin/comments/${id}/reply`, { method: 'POST', body: { content } }),
  batchComments: (ids, action) =>
    apiRequest('/api/admin/comments/batch', { method: 'POST', body: { ids, action } }),
  deleteComment: (id) => apiRequest(`/api/admin/comments/${id}`, { method: 'DELETE' }),

  /* 媒体 */
  listMedia: () => apiRequest('/api/admin/media'),
  uploadMedia: (file, options = {}) => {
    const form = new FormData();
    form.append('file', file);
    return apiUpload('/api/admin/media', form, options);
  },
  fetchMediaUrl: (url) => apiRequest('/api/admin/media/fetch-url', { method: 'POST', body: { url } }),
  reviewMediaDuplicate: (media_a_id, media_b_id, decision) =>
    apiRequest('/api/admin/media/duplicate-review', {
      method: 'PUT',
      body: { media_a_id, media_b_id, decision },
    }),
  externalMediaRefs: () => apiRequest('/api/admin/media/external-refs'),
  renameMedia: (id, original_name) =>
    apiRequest(`/api/admin/media/${id}`, { method: 'PATCH', body: { original_name } }),
  deleteMedia: (id) => apiRequest(`/api/admin/media/${id}`, { method: 'DELETE' }),

  /* 友链 */
  listFriends: () => apiRequest('/api/admin/friend-links'),
  createFriend: (body) => apiRequest('/api/admin/friend-links', { method: 'POST', body }),
  updateFriend: (id, body) => apiRequest(`/api/admin/friend-links/${id}`, { method: 'PUT', body }),
  deleteFriend: (id) => apiRequest(`/api/admin/friend-links/${id}`, { method: 'DELETE' }),
  rejectFriend: (id, body = {}) =>
    apiRequest(`/api/admin/friend-links/${id}/reject`, { method: 'POST', body }),
  checkFriend: (id) => apiRequest(`/api/admin/friend-links/${id}/check`, { method: 'POST' }),

  /* 通知 */
  listNotifications: (unreadOnly = false) =>
    apiRequest(`/api/admin/notifications${unreadOnly ? '?unread_only=true' : ''}`),
  markNotificationRead: (id) => apiRequest(`/api/admin/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () => apiRequest('/api/admin/notifications/read-all', { method: 'POST' }),
  retryNotificationEmail: (id) =>
    apiRequest(`/api/admin/notifications/${id}/email-retry`, { method: 'POST' }),
  cancelNotificationEmail: (id) =>
    apiRequest(`/api/admin/notifications/${id}/email-cancel`, { method: 'POST' }),
  getNotificationSettings: () => apiRequest('/api/admin/notification-settings'),
  putNotificationSettings: (body) =>
    apiRequest('/api/admin/notification-settings', { method: 'PUT', body }),

  /* 订阅、推送管理器与投递 */
  listSubscribers: () => apiRequest('/api/admin/subscribers'),
  deleteSubscriber: (id) => apiRequest(`/api/admin/subscribers/${id}`, { method: 'DELETE' }),
  listDeliveries: () => apiRequest('/api/admin/deliveries'),
  retryDelivery: (id) => apiRequest(`/api/admin/deliveries/${id}/retry`, { method: 'POST' }),
  cancelDelivery: (id) => apiRequest(`/api/admin/deliveries/${id}/cancel`, { method: 'POST' }),
  listDispatches: (params = {}) => {
    const sp = new URLSearchParams();
    if (params.page && Number(params.page) > 1) sp.set('page', String(params.page));
    if (params.page_size) sp.set('page_size', String(params.page_size));
    if (params.channel && params.channel !== 'all') sp.set('channel', params.channel);
    if (params.action && params.action !== 'all') sp.set('action', params.action);
    if (params.status && params.status !== 'all') sp.set('status', params.status);
    if (params.q && String(params.q).trim()) sp.set('q', String(params.q).trim());
    const qs = sp.toString();
    return apiRequest(`/api/admin/dispatches${qs ? `?${qs}` : ''}`);
  },
  previewDispatch: (targetType, targetId) => {
    const sp = new URLSearchParams({ target_type: targetType, target_id: targetId });
    return apiRequest(`/api/admin/dispatches/preview?${sp.toString()}`);
  },
  createDispatch: (body) => apiRequest('/api/admin/dispatches', { method: 'POST', body }),
  listBatchDeliveries: (batchKey) => {
    const sp = new URLSearchParams({ batch_key: batchKey });
    return apiRequest(`/api/admin/dispatches/deliveries?${sp.toString()}`);
  },
  sendDispatchNow: (id) => apiRequest(`/api/admin/dispatches/${id}/send-now`, { method: 'POST' }),
  cancelDispatch: (id) => apiRequest(`/api/admin/dispatches/${id}/cancel`, { method: 'POST' }),
  retryFailedDispatch: (id) =>
    apiRequest(`/api/admin/dispatches/${id}/retry-failed`, { method: 'POST' }),

  /* 邮件中心（总览、事件触发规则、模板工坊、实时预览、测试发信与统一发件箱） */
  getMailOverview: () => apiRequest('/api/admin/mail/overview'),
  updateMailRule: (eventKey, enabled) =>
    apiRequest(`/api/admin/mail/rules/${encodeURIComponent(eventKey)}`, {
      method: 'PUT',
      body: { enabled: Boolean(enabled) },
    }),
  listMailTemplates: () => apiRequest('/api/admin/mail/templates'),
  saveMailTemplate: (key, body) =>
    apiRequest(`/api/admin/mail/templates/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body,
    }),
  resetMailTemplate: (key) =>
    apiRequest(`/api/admin/mail/templates/${encodeURIComponent(key)}/reset`, {
      method: 'POST',
    }),
  previewMailTemplate: (key, body = {}, signal) =>
    apiRequest(`/api/admin/mail/templates/${encodeURIComponent(key)}/preview`, {
      method: 'POST',
      body,
      signal,
    }),
  sendTestMail: (key, body) =>
    apiRequest(`/api/admin/mail/templates/${encodeURIComponent(key)}/test`, {
      method: 'POST',
      body,
    }),
  listMailOutbox: (params = {}, signal) => {
    const sp = new URLSearchParams();
    if (params.page && Number(params.page) > 1) sp.set('page', String(params.page));
    if (params.page_size) sp.set('page_size', String(params.page_size));
    if (params.kind && params.kind !== 'all') sp.set('kind', params.kind);
    if (params.status && params.status !== 'all') sp.set('status', params.status);
    if (params.q && String(params.q).trim()) sp.set('q', String(params.q).trim());
    const qs = sp.toString();
    return apiRequest(`/api/admin/mail/outbox${qs ? `?${qs}` : ''}`, { signal });
  },
  retryMailOutbox: (id, confirmUncertain = false) =>
    apiRequest(`/api/admin/mail/outbox/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: { confirm_uncertain: Boolean(confirmUncertain) },
    }),
  cancelMailOutbox: (id) =>
    apiRequest(`/api/admin/mail/outbox/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    }),

  /* 站点设置（精简版，已移除过时外观机制） */
  getSettings: () => apiRequest('/api/admin/settings'),
  putSettings: (body) => apiRequest('/api/admin/settings', { method: 'PUT', body }),

  /* 系统运行状态、预警体检与阈值配置 */
  getSystemStatus: () => apiRequest('/api/admin/system/status'),
  checkSystemAlerts: () => apiRequest('/api/admin/system/check-alerts', { method: 'POST' }),
  putSystemThresholds: (body) => apiRequest('/api/admin/system/thresholds', { method: 'PUT', body }),

  /* 游戏厅管理（上下架、排序、玩法说明与排行榜记录） */
  listArcadeGames: () => apiRequest('/api/admin/arcade/games'),
  updateArcadeGame: (game, body) =>
    apiRequest(`/api/admin/arcade/games/${encodeURIComponent(game)}`, { method: 'PUT', body }),
  clearArcadeGameScores: (game, variant = null) =>
    apiRequest(`/api/admin/arcade/games/${encodeURIComponent(game)}/clear-scores`, {
      method: 'POST',
      body: variant && variant !== 'all' ? { variant } : {},
    }),
  listArcadeScores: (params = {}) => {
    const sp = new URLSearchParams();
    if (params.game && params.game !== 'all') sp.set('game', params.game);
    if (params.variant && params.variant !== 'all') sp.set('variant', params.variant);
    if (params.q && String(params.q).trim()) sp.set('q', String(params.q).trim());
    if (params.sort) sp.set('sort', params.sort);
    if (params.page && Number(params.page) > 1) sp.set('page', String(params.page));
    if (params.pageSize) sp.set('pageSize', String(params.pageSize));
    const qs = sp.toString();
    return apiRequest(`/api/admin/arcade/scores${qs ? `?${qs}` : ''}`);
  },
  deleteArcadeScore: (id) => apiRequest(`/api/admin/arcade/scores/${id}`, { method: 'DELETE' }),
  batchDeleteArcadeScores: (ids) =>
    apiRequest('/api/admin/arcade/scores/batch-delete', { method: 'POST', body: { ids } }),
});
