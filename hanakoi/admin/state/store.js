/**
 * 管理端共享响应式数据仓库（轻量 EventTarget）。
 * - 支持单条原地局部更新（patch* / remove*）与自激抑制，避免无意义整页重绘；
 * - 内置 SSE 实时事件客户端（EventSource '/api/admin/events'）+ 切回标签页（visibilitychange）静默兜底同步：
 *   访客新评论/友链申请/点赞/后台友链巡检以及多端管理台操作均可毫秒级按作用域精准增量同步，绝不打断编辑页草稿。
 */

import { adminApi } from '../api/client.js';
import { COMMON_COPY } from '../../shared/copy/common.js';

const LOCAL_ECHO_WINDOW_MS = 1800;
const VISIBILITY_MIN_INTERVAL_MS = 10_000;
const EVENT_DEBOUNCE_MS = 240;
const SSE_RECONNECT_INITIAL_MS = 2000;
const SSE_RECONNECT_MAX_MS = 15_000;

class AdminStore extends EventTarget {
  admin = null;
  publicSite = null;
  overview = null;
  articles = [];
  series = [];
  dynamics = [];
  categories = [];
  tags = [];
  comments = [];
  media = [];
  friends = [];
  notifications = [];
  notificationSettings = null;
  subscribers = [];
  deliveries = [];
  settings = null;
  busy = false;
  hydrated = false;
  articlesVersion = 0;

  #hydratePromise = null;
  #eventSource = null;
  #everConnected = false;
  #reconnectTimer = 0;
  #reconnectDelayMs = SSE_RECONNECT_INITIAL_MS;
  #checkingAuthOnError = false;
  #pendingScopes = new Set();
  #flushTimer = 0;
  #localMutationAt = new Map();
  #localMutationLocks = new Map();
  #lastSyncAt = 0;
  #visibilityBound = false;

  notify(detail = { kind: 'full' }) {
    this.dispatchEvent(new CustomEvent('change', { detail }));
  }

  #emitNotice(level, message) {
    if (message) {
      this.notify({ kind: 'notice', level, message });
    }
  }

  get unreadNotifications() {
    return this.notifications.filter((n) => !n.read_at).length;
  }

  #markLocal(scope) {
    this.#localMutationAt.set(scope, Date.now());
  }

  markLocal(scope) {
    if (scope) this.#markLocal(scope);
  }

  /**
   * 批量写入（如并发上传多张媒体）期间持有本地写锁，防止服务端 SSE 回声抢跑触发全量拉取风暴。
   * 返回成对释放函数，释放时仍刷新时间戳以覆盖紧随其后的尾帧回声。
   */
  holdLocalMutation(scope) {
    if (!scope) return () => {};
    this.#markLocal(scope);
    this.#localMutationLocks.set(scope, (this.#localMutationLocks.get(scope) || 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = Math.max(0, (this.#localMutationLocks.get(scope) || 1) - 1);
      if (next === 0) this.#localMutationLocks.delete(scope);
      else this.#localMutationLocks.set(scope, next);
      this.#markLocal(scope);
    };
  }

  #isRecentLocal(scope) {
    if (!scope) return false;
    if ((this.#localMutationLocks.get(scope) || 0) > 0) return true;
    const at = this.#localMutationAt.get(scope) || 0;
    return Date.now() - at < LOCAL_ECHO_WINDOW_MS;
  }

  async run(task, successMessage = '') {
    this.busy = true;
    this.notify({ kind: 'busy' });
    try {
      const result = await task();
      if (successMessage) this.#emitNotice('success', successMessage);
      return result;
    } catch (error) {
      this.#emitNotice('error', error?.message || COMMON_COPY.status.unknownError);
      throw error;
    } finally {
      this.busy = false;
      this.notify({ kind: 'busy' });
    }
  }

  /**
   * 静默执行轻量写操作（如切换精选/发布/撤回）：
   * 不触发全局 busy 广播，避免其他页面整页重绘，失败仍自动弹 Toast。
   */
  async runQuiet(task, successMessage = '') {
    try {
      const result = await task();
      if (successMessage) this.#emitNotice('success', successMessage);
      return result;
    } catch (error) {
      this.#emitNotice('error', error?.message || COMMON_COPY.status.unknownError);
      throw error;
    }
  }

  // ===== 单条原地局部更新（顺手标记本端写操作防 SSE 自激回声） =====

  patchArticle(updated) {
    if (!updated?.id) return;
    this.#markLocal('articles');
    const idx = this.articles.findIndex((a) => a.id === updated.id);
    if (idx >= 0) {
      this.articles = [...this.articles.slice(0, idx), updated, ...this.articles.slice(idx + 1)];
    } else {
      this.articles = [updated, ...this.articles];
    }
    this.articlesVersion += 1;
    this.notify({ kind: 'article-patch', article: updated });
    void this.refreshOverviewQuiet();
  }

  removeArticle(id) {
    this.#markLocal('articles');
    this.articles = this.articles.filter((a) => a.id !== id);
    this.articlesVersion += 1;
    this.notify({ kind: 'article-remove', id });
    void this.refreshOverviewQuiet();
  }

  addMedia(item, { skipOverview = false } = {}) {
    if (!item?.id) return;
    this.#markLocal('media');
    const exists = this.media.some((m) => m.id === item.id);
    this.media = exists ? this.media.map((m) => (m.id === item.id ? item : m)) : [item, ...this.media];
    this.notify({ kind: 'media-patch', media: item });
    if (!skipOverview) void this.refreshOverviewQuiet();
  }

  removeMedia(id) {
    this.#markLocal('media');
    this.media = this.media.filter((m) => m.id !== id);
    this.notify({ kind: 'media-remove', id });
    void this.refreshOverviewQuiet();
  }

  setMedia(list) {
    if (!Array.isArray(list)) return;
    this.#markLocal('media');
    this.media = list;
    this.notify({ kind: 'media-sync' });
  }

  patchSeries(updated) {
    if (!updated?.id) return;
    this.#markLocal('series');
    const idx = this.series.findIndex((s) => s.id === updated.id);
    if (idx >= 0) {
      this.series = [...this.series.slice(0, idx), updated, ...this.series.slice(idx + 1)];
    } else {
      this.series = [updated, ...this.series];
    }
    this.notify({ kind: 'series-patch', series: updated });
  }

  removeSeries(id) {
    this.#markLocal('series');
    this.series = this.series.filter((s) => s.id !== id);
    this.articles = this.articles.map((a) =>
      a.series_id === id
        ? { ...a, series_id: null, series_order: null, series_title: null, chapter_id: null, section_number: null }
        : a,
    );
    this.articlesVersion += 1;
    this.notify({ kind: 'series-remove', id });
  }

  patchDynamic(updated) {
    if (!updated?.id) return;
    this.#markLocal('dynamics');
    const idx = this.dynamics.findIndex((d) => d.id === updated.id);
    if (idx >= 0) {
      this.dynamics = [...this.dynamics.slice(0, idx), updated, ...this.dynamics.slice(idx + 1)];
    } else {
      this.dynamics = [updated, ...this.dynamics];
    }
    this.notify({ kind: 'dynamic-patch', dynamic: updated });
    void this.refreshOverviewQuiet();
  }

  removeDynamic(id) {
    this.#markLocal('dynamics');
    this.dynamics = this.dynamics.filter((d) => d.id !== id);
    this.notify({ kind: 'dynamic-remove', id });
    void this.refreshOverviewQuiet();
  }

  patchFriend(updated) {
    if (!updated?.id) return;
    this.#markLocal('friends');
    const idx = this.friends.findIndex((f) => f.id === updated.id);
    if (idx >= 0) {
      this.friends = [...this.friends.slice(0, idx), updated, ...this.friends.slice(idx + 1)];
    } else {
      this.friends = [...this.friends, updated];
    }
    this.notify({ kind: 'friend-patch', friend: updated });
  }

  removeFriend(id) {
    this.#markLocal('friends');
    this.friends = this.friends.filter((f) => f.id !== id);
    this.notify({ kind: 'friend-remove', id });
  }

  patchComment(updated) {
    if (!updated?.id) return;
    this.#markLocal('comments');
    this.comments = this.comments.map((c) => (c.id === updated.id ? updated : c));
    this.notify({ kind: 'comment-patch', comment: updated });
    void this.refreshOverviewQuiet();
  }

  prependComment(created) {
    if (!created?.id) return;
    this.#markLocal('comments');
    const exists = this.comments.some((c) => c.id === created.id);
    this.comments = exists
      ? this.comments.map((c) => (c.id === created.id ? created : c))
      : [created, ...this.comments];
    this.notify({ kind: 'comments-sync', comment: created });
    void this.refreshOverviewQuiet();
  }

  removeComment(id) {
    this.#markLocal('comments');
    this.comments = this.comments.filter((c) => c.id !== id && c.parent_id !== id);
    this.notify({ kind: 'comment-remove', id });
    void this.refreshOverviewQuiet();
  }

  async refreshComments() {
    this.#markLocal('comments');
    this.comments = await adminApi.listComments();
    this.notify({ kind: 'comments-sync' });
    void this.refreshOverviewQuiet();
  }

  patchNotification(updated) {
    if (!updated?.id) return;
    this.#markLocal('notifications');
    this.notifications = this.notifications.map((n) => (n.id === updated.id ? updated : n));
    this.notify({ kind: 'notification-patch', notification: updated });
    void this.refreshOverviewQuiet();
  }

  markAllNotificationsReadLocal() {
    this.#markLocal('notifications');
    const now = new Date().toISOString();
    this.notifications = this.notifications.map((n) => (n.read_at ? n : { ...n, read_at: now }));
    this.notify({ kind: 'notification-all-read' });
    void this.refreshOverviewQuiet();
  }

  setNotificationSettings(updated) {
    this.#markLocal('notifications');
    this.notificationSettings = updated;
    this.notify({ kind: 'notification-settings', settings: updated });
  }

  setSettings(updated) {
    this.#markLocal('settings');
    this.settings = updated;
    this.notify({ kind: 'settings', settings: updated });
  }

  removeSubscriber(id) {
    this.#markLocal('subscriptions');
    this.subscribers = this.subscribers.filter((s) => s.id !== id);
    this.notify({ kind: 'subscriber-remove', id });
    void this.refreshOverviewQuiet();
  }

  patchDelivery(updated) {
    if (!updated?.id) return;
    this.#markLocal('deliveries');
    this.deliveries = this.deliveries.map((d) => (d.id === updated.id ? updated : d));
    this.notify({ kind: 'delivery-patch', delivery: updated });
    void this.refreshOverviewQuiet();
  }

  notifyDispatchesChanged(batch = null) {
    this.#markLocal('deliveries');
    this.notify({ kind: 'dispatches-changed', batch });
    void this.refreshOverviewQuiet();
  }

  patchCategory(updated) {
    if (!updated?.id) return;
    this.#markLocal('categories');
    const idx = this.categories.findIndex((c) => c.id === updated.id);
    if (idx >= 0) {
      this.categories = [...this.categories.slice(0, idx), updated, ...this.categories.slice(idx + 1)];
    } else {
      this.categories = [...this.categories, updated];
    }
    this.notify({ kind: 'category-patch', category: updated });
  }

  removeCategory(id) {
    this.#markLocal('categories');
    this.categories = this.categories.filter((c) => c.id !== id);
    this.notify({ kind: 'category-remove', id });
  }

  patchTag(updated) {
    if (!updated?.id) return;
    this.#markLocal('tags');
    const idx = this.tags.findIndex((t) => t.id === updated.id);
    if (idx >= 0) {
      this.tags = [...this.tags.slice(0, idx), updated, ...this.tags.slice(idx + 1)];
    } else {
      this.tags = [...this.tags, updated];
    }
    this.notify({ kind: 'tag-patch', tag: updated });
  }

  removeTags(ids) {
    this.#markLocal('tags');
    const set = new Set(Array.isArray(ids) ? ids : [ids]);
    this.tags = this.tags.filter((t) => !set.has(t.id));
    this.notify({ kind: 'tag-remove', ids: [...set] });
  }

  async refreshOverviewQuiet() {
    try {
      this.overview = await adminApi.overview();
      this.notify({ kind: 'overview' });
    } catch {
      // 忽略后台概览静默刷新失败
    }
  }

  // ===== SSE 实时事件流 & 切回标签页静默同步 =====

  connectEvents({ forceResyncOnReady = false } = {}) {
    if (!this.admin || typeof EventSource !== 'function') return;
    this.#bindVisibilitySync();
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = 0;
    }
    if (this.#eventSource && this.#eventSource.readyState !== EventSource.CLOSED) return;

    const shouldResyncOnReady = forceResyncOnReady || this.#everConnected;
    const es = new EventSource('/api/admin/events');
    this.#eventSource = es;

    es.addEventListener('ready', () => {
      if (this.#eventSource !== es) return;
      this.#reconnectDelayMs = SSE_RECONNECT_INITIAL_MS;
      // 首次握手已在 login / restoreSession 完成全量拉取；后续重连（含 CLOSED 后重建或 Nginx 1h 超时）立即全量补同步防漏事件
      const needResync = shouldResyncOnReady || this.#everConnected;
      this.#everConnected = true;
      if (needResync) {
        this.#queueScopes(['all']);
      }
    });

    es.addEventListener('auth_expired', () => {
      if (this.#eventSource !== es) return;
      this.#handleAuthExpired();
    });

    es.addEventListener('admin_event', (event) => {
      if (this.#eventSource !== es) return;
      let payload;
      try {
        payload = JSON.parse(event.data || '{}');
      } catch {
        return;
      }
      this.#handleServerEvent(payload);
    });

    es.addEventListener('error', () => {
      if (this.#eventSource !== es || !this.admin) return;
      // 浏览器在 401/403/502 或流终止时会将 readyState 置为 CLOSED，不再自动重连：此时核验会话并按退避自愈
      if (es.readyState === EventSource.CLOSED) {
        es.close();
        this.#eventSource = null;
        void this.#probeSessionOrReconnect();
      }
    });
  }

  disconnectEvents() {
    if (this.#flushTimer) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = 0;
    }
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = 0;
    }
    this.#pendingScopes.clear();
    this.#everConnected = false;
    this.#reconnectDelayMs = SSE_RECONNECT_INITIAL_MS;
    this.#checkingAuthOnError = false;
    if (this.#eventSource) {
      this.#eventSource.close();
      this.#eventSource = null;
    }
  }

  #handleAuthExpired() {
    this.disconnectEvents();
    if (!this.admin) return;
    this.admin = null;
    this.notify({ kind: 'session' });
  }

  async #probeSessionOrReconnect() {
    if (!this.admin || this.#checkingAuthOnError) return;
    this.#checkingAuthOnError = true;
    try {
      await adminApi.session();
      if (this.admin) this.#scheduleReconnect();
    } catch (error) {
      if (error?.status === 401) {
        this.#handleAuthExpired();
      } else if (this.admin) {
        this.#scheduleReconnect();
      }
    } finally {
      this.#checkingAuthOnError = false;
    }
  }

  #scheduleReconnect() {
    if (!this.admin || this.#reconnectTimer) return;
    const delay = this.#reconnectDelayMs;
    this.#reconnectDelayMs = Math.min(SSE_RECONNECT_MAX_MS, Math.round(delay * 2));
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = 0;
      if (this.admin) {
        this.connectEvents({ forceResyncOnReady: true });
      }
    }, delay);
  }

  #bindVisibilitySync() {
    if (this.#visibilityBound || typeof document === 'undefined') return;
    this.#visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !this.admin) return;
      if (!this.#eventSource || this.#eventSource.readyState === EventSource.CLOSED) {
        this.connectEvents({ forceResyncOnReady: true });
        return;
      }
      if (Date.now() - this.#lastSyncAt >= VISIBILITY_MIN_INTERVAL_MS) {
        this.#queueScopes(['overview', 'notifications', 'deliveries', 'mail']);
      }
    });
  }

  async refreshNotificationsQuiet() {
    if (!this.admin) return;
    try {
      this.notifications = await adminApi.listNotifications();
      this.notify({ kind: 'notifications' });
    } catch {
      // 忽略静默刷新异常
    }
  }

  #handleServerEvent(payload) {
    const topic = payload?.topic || '';
    const scope = payload?.scope || '';

    if (topic === 'comment_created') {
      if (payload.summary) this.#emitNotice('info', payload.summary);
      this.#queueScopes(['comments', 'notifications', 'mail', 'deliveries', 'overview', 'system']);
      return;
    }
    if (topic === 'friend_applied') {
      if (payload.summary) this.#emitNotice('info', payload.summary);
      this.#queueScopes(['friends', 'notifications', 'mail', 'overview', 'system']);
      return;
    }
    if (topic === 'friend_health') {
      this.#queueScopes(['friends', 'notifications', 'mail', 'deliveries', 'overview', 'system']);
      return;
    }
    if (topic === 'system_alert') {
      if (payload.summary) this.#emitNotice('info', payload.summary);
      this.#queueScopes(['notifications', 'mail', 'overview', 'system']);
      return;
    }
    if (topic === 'like_changed') {
      this.#queueScopes(['notifications', 'overview']);
      return;
    }
    if (topic === 'mail_delivery_updated') {
      // 本端刚执行的发件箱/批次写操作已完成局部更新，跳过自激回声
      if (this.#isRecentLocal('deliveries')) return;
      this.#queueScopes(['mail', 'deliveries', 'overview', 'system']);
      return;
    }
    if (topic === 'mail_notification_updated') {
      if (this.#isRecentLocal('notifications')) return;
      this.#queueScopes(['mail', 'notifications', 'overview', 'system']);
      return;
    }
    if (topic === 'subscriber_changed') {
      if (this.#isRecentLocal('subscriptions')) return;
      this.#queueScopes(['subscriptions', 'deliveries', 'mail', 'overview', 'system']);
      return;
    }
    if (topic === 'sync') {
      this.#queueScopes(['all']);
      return;
    }
    if (topic === 'content_changed' && scope) {
      // 本标签页自己刚刚提交的写操作已完成原地更新，跳过自激回声
      if (this.#isRecentLocal(scope)) return;
      if (scope === 'articles') {
        this.#queueScopes(['articles', 'series', 'categories', 'tags', 'deliveries', 'mail', 'overview', 'system']);
      } else if (scope === 'series') {
        this.#queueScopes(['series', 'articles', 'deliveries', 'mail', 'overview']);
      } else if (scope === 'dynamics') {
        this.#queueScopes(['dynamics', 'deliveries', 'mail', 'overview']);
      } else if (scope === 'comments') {
        this.#queueScopes(['comments', 'overview', 'system']);
      } else if (scope === 'media') {
        this.#queueScopes(['media', 'overview', 'system']);
      } else if (scope === 'notifications') {
        this.#queueScopes(['notifications', 'overview', 'system']);
      } else if (scope === 'mail') {
        this.#queueScopes(['mail']);
      } else if (scope === 'arcade') {
        this.#queueScopes(['arcade']);
      } else if (scope === 'system') {
        this.#queueScopes(['system']);
      } else {
        this.#queueScopes([scope, 'overview']);
      }
    }
  }

  #queueScopes(scopes) {
    for (const s of scopes) this.#pendingScopes.add(s);
    if (this.#flushTimer) return;
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = 0;
      const batch = new Set(this.#pendingScopes);
      this.#pendingScopes.clear();
      void this.#syncScopes(batch);
    }, EVENT_DEBOUNCE_MS);
  }

  async #syncScopes(scopes) {
    if (!this.admin || !scopes.size) return;
    this.#lastSyncAt = Date.now();
    if (scopes.has('all')) {
      try {
        await this.refreshAll();
      } catch {
        // 静默容错
      }
      return;
    }

    const tasks = [];
    const need = (k) => scopes.has(k);

    if (need('overview')) tasks.push(adminApi.overview().then((v) => { this.overview = v; }));
    if (need('articles')) {
      tasks.push(adminApi.listArticles().then((v) => {
        this.articles = v;
        this.articlesVersion += 1;
      }));
    }
    if (need('series')) tasks.push(adminApi.listSeries().then((v) => { this.series = v; }));
    if (need('dynamics')) tasks.push(adminApi.listDynamics().then((v) => { this.dynamics = v; }));
    if (need('categories')) tasks.push(adminApi.listCategories().then((v) => { this.categories = v; }));
    if (need('tags')) tasks.push(adminApi.listTags().then((v) => { this.tags = v; }));
    if (need('comments')) tasks.push(adminApi.listComments().then((v) => { this.comments = v; }));
    if (need('media')) tasks.push(adminApi.listMedia().then((v) => { this.media = v; }));
    if (need('friends')) tasks.push(adminApi.listFriends().then((v) => { this.friends = v; }));
    if (need('notifications')) {
      tasks.push(adminApi.listNotifications().then((v) => { this.notifications = v; }));
      tasks.push(adminApi.getNotificationSettings().then((v) => { this.notificationSettings = v; }));
    }
    if (need('subscriptions')) {
      tasks.push(adminApi.listSubscribers().then((v) => { this.subscribers = v; }));
    }
    if (need('settings')) {
      tasks.push(adminApi.getSettings().then((v) => { this.settings = v; }));
      tasks.push(this.loadPublicIdentity());
    }

    const hasSignalScope = need('deliveries') || need('system') || need('arcade') || need('mail');
    if (!tasks.length && !hasSignalScope) return;
    if (tasks.length) await Promise.allSettled(tasks);
    this.notify({ kind: 'sse-sync', scopes: [...scopes] });
  }

  // ===== 会话与全量加载 =====

  async loadPublicIdentity() {
    try {
      this.publicSite = await adminApi.publicSite();
      this.notify({ kind: 'identity' });
    } catch {
      // 忽略
    }
  }

  async refreshSeriesAndArticles() {
    this.#markLocal('series');
    this.#markLocal('articles');
    const [seriesRes, articlesRes] = await Promise.allSettled([
      adminApi.listSeries(),
      adminApi.listArticles(),
    ]);
    if (seriesRes.status === 'fulfilled') this.series = seriesRes.value;
    if (articlesRes.status === 'fulfilled') {
      this.articles = articlesRes.value;
      this.articlesVersion += 1;
    }
    this.notify({ kind: 'series-sync' });
    void this.refreshOverviewQuiet();
  }

  async refreshTaxonomyAndArticles(scope = 'categories') {
    this.#markLocal(scope);
    this.#markLocal('articles');
    const [taxRes, articlesRes] = await Promise.allSettled([
      scope === 'tags' ? adminApi.listTags() : adminApi.listCategories(),
      adminApi.listArticles(),
    ]);
    if (taxRes.status === 'fulfilled') {
      if (scope === 'tags') this.tags = taxRes.value;
      else this.categories = taxRes.value;
    }
    if (articlesRes.status === 'fulfilled') {
      this.articles = articlesRes.value;
      this.articlesVersion += 1;
    }
    this.notify({ kind: `${scope}-sync` });
    void this.refreshOverviewQuiet();
  }

  waitHydrated() {
    if (this.hydrated) return Promise.resolve();
    return this.#hydratePromise || Promise.resolve();
  }

  async restoreSession() {
    try {
      this.admin = await adminApi.session();
    } catch {
      this.admin = null;
      this.hydrated = false;
      this.#hydratePromise = null;
      this.disconnectEvents();
      this.notify({ kind: 'session' });
      return;
    }
    this.hydrated = false;
    this.#hydratePromise = this.refreshAll({ partialOk: true }).catch(() => {});
    this.connectEvents();
    this.notify({ kind: 'session' });
  }

  async login(username, password) {
    this.admin = await adminApi.login(username, password);
    this.hydrated = false;
    this.#hydratePromise = this.refreshAll({ partialOk: true }).catch(() => {});
    this.connectEvents();
    this.notify({ kind: 'session' });
  }

  async logout() {
    this.disconnectEvents();
    try {
      await adminApi.logout();
    } finally {
      this.admin = null;
      this.hydrated = false;
      this.#hydratePromise = null;
      this.notify({ kind: 'session' });
    }
  }

  async refreshAll({ partialOk = false } = {}) {
    const loaders = [
      ['overview', () => adminApi.overview()],
      ['articles', () => adminApi.listArticles()],
      ['series', () => adminApi.listSeries()],
      ['dynamics', () => adminApi.listDynamics()],
      ['categories', () => adminApi.listCategories()],
      ['tags', () => adminApi.listTags()],
      ['comments', () => adminApi.listComments()],
      ['media', () => adminApi.listMedia()],
      ['friends', () => adminApi.listFriends()],
      ['notifications', () => adminApi.listNotifications()],
      ['notificationSettings', () => adminApi.getNotificationSettings()],
      ['subscribers', () => adminApi.listSubscribers()],
      ['settings', () => adminApi.getSettings()],
    ];

    const settled = await Promise.allSettled(loaders.map(([, fn]) => fn()));
    let failedCount = 0;
    let firstFatal = null;

    settled.forEach((res, idx) => {
      const [key] = loaders[idx];
      if (res.status === 'fulfilled') {
        this[key] = res.value;
        if (key === 'articles') this.articlesVersion += 1;
      } else {
        failedCount += 1;
        if (res.reason?.status === 401 && !firstFatal) {
          firstFatal = res.reason;
        }
      }
    });

    if (firstFatal) {
      this.admin = null;
      this.hydrated = false;
      this.#hydratePromise = null;
      this.disconnectEvents();
      this.notify({ kind: 'session' });
      if (!partialOk) throw firstFatal;
      return;
    }

    if (failedCount > 0 && !partialOk) {
      const firstErr = settled.find((r) => r.status === 'rejected')?.reason;
      throw firstErr || new Error(COMMON_COPY.status.networkError);
    }

    this.hydrated = true;
    this.#lastSyncAt = Date.now();
    this.notify({ kind: 'full' });
  }
}

export const adminStore = new AdminStore();
