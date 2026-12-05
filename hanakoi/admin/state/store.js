/** 管理端共享响应式数据仓库（轻量 EventTarget，支持单条原地局部同步避免整页重绘）。 */

import { adminApi } from '../api/client.js';
import { toast } from '../../shared/components/toast.js';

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
  articlesVersion = 0;

  notify(detail = { kind: 'full' }) {
    this.dispatchEvent(new CustomEvent('change', { detail }));
  }

  get unreadNotifications() {
    return this.notifications.filter((n) => !n.read_at).length;
  }

  async run(task, successMessage = '') {
    this.busy = true;
    this.notify({ kind: 'busy' });
    try {
      const result = await task();
      if (successMessage) toast.success(successMessage);
      return result;
    } catch (error) {
      toast.error(error?.message || '操作失败');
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
      if (successMessage) toast.success(successMessage);
      return result;
    } catch (error) {
      toast.error(error?.message || '操作失败');
      throw error;
    }
  }

  /** 原地更新或插入单篇文章，并后台静默同步概览统计（不触发全量重拉与卡片重建）。 */
  patchArticle(updated) {
    if (!updated?.id) return;
    const idx = this.articles.findIndex((a) => a.id === updated.id);
    if (idx >= 0) {
      this.articles = [
        ...this.articles.slice(0, idx),
        updated,
        ...this.articles.slice(idx + 1),
      ];
    } else {
      this.articles = [updated, ...this.articles];
    }
    this.articlesVersion += 1;
    this.notify({ kind: 'article-patch', article: updated });
    void this.refreshOverviewQuiet();
  }

  /** 原地移除单篇文章，并后台静默同步概览统计。 */
  removeArticle(id) {
    this.articles = this.articles.filter((a) => a.id !== id);
    this.articlesVersion += 1;
    this.notify({ kind: 'article-remove', id });
    void this.refreshOverviewQuiet();
  }

  /** 原地新增或置顶单条媒体，并后台静默同步概览统计。 */
  addMedia(item) {
    if (!item?.id) return;
    const exists = this.media.some((m) => m.id === item.id);
    this.media = exists
      ? this.media.map((m) => (m.id === item.id ? item : m))
      : [item, ...this.media];
    this.notify({ kind: 'media-patch', media: item });
    void this.refreshOverviewQuiet();
  }

  /** 原地移除单条媒体，并后台静默同步概览统计。 */
  removeMedia(id) {
    this.media = this.media.filter((m) => m.id !== id);
    this.notify({ kind: 'media-remove', id });
    void this.refreshOverviewQuiet();
  }

  /** 原地更新或新增单个系列。 */
  patchSeries(updated) {
    if (!updated?.id) return;
    const idx = this.series.findIndex((s) => s.id === updated.id);
    if (idx >= 0) {
      this.series = [
        ...this.series.slice(0, idx),
        updated,
        ...this.series.slice(idx + 1),
      ];
    } else {
      this.series = [updated, ...this.series];
    }
    this.notify({ kind: 'series-patch', series: updated });
  }

  /** 原地移除单个系列，并同步清空本地缓存文章中对应的 series_id。 */
  removeSeries(id) {
    this.series = this.series.filter((s) => s.id !== id);
    this.articles = this.articles.map((a) =>
      a.series_id === id
        ? { ...a, series_id: null, series_order: null, series_title: null, chapter_id: null, section_number: null }
        : a,
    );
    this.articlesVersion += 1;
    this.notify({ kind: 'series-remove', id });
  }

  /** 原地更新或插入单条动态，并后台静默刷新概览。 */
  patchDynamic(updated) {
    if (!updated?.id) return;
    const idx = this.dynamics.findIndex((d) => d.id === updated.id);
    if (idx >= 0) {
      this.dynamics = [
        ...this.dynamics.slice(0, idx),
        updated,
        ...this.dynamics.slice(idx + 1),
      ];
    } else {
      this.dynamics = [updated, ...this.dynamics];
    }
    this.notify({ kind: 'dynamic-patch', dynamic: updated });
    void this.refreshOverviewQuiet();
  }

  /** 原地移除单条动态，并后台静默刷新概览。 */
  removeDynamic(id) {
    this.dynamics = this.dynamics.filter((d) => d.id !== id);
    this.notify({ kind: 'dynamic-remove', id });
    void this.refreshOverviewQuiet();
  }

  /** 原地更新或插入单条友链。 */
  patchFriend(updated) {
    if (!updated?.id) return;
    const idx = this.friends.findIndex((f) => f.id === updated.id);
    if (idx >= 0) {
      this.friends = [
        ...this.friends.slice(0, idx),
        updated,
        ...this.friends.slice(idx + 1),
      ];
    } else {
      this.friends = [...this.friends, updated];
    }
    this.notify({ kind: 'friend-patch', friend: updated });
  }

  /** 原地移除单条友链。 */
  removeFriend(id) {
    this.friends = this.friends.filter((f) => f.id !== id);
    this.notify({ kind: 'friend-remove', id });
  }

  /** 原地更新单条评论状态并静默刷新概览。 */
  patchComment(updated) {
    if (!updated?.id) return;
    this.comments = this.comments.map((c) => (c.id === updated.id ? updated : c));
    this.notify({ kind: 'comment-patch', comment: updated });
    void this.refreshOverviewQuiet();
  }

  /** 原地移除单条评论（含其子回复）并静默刷新概览。 */
  removeComment(id) {
    this.comments = this.comments.filter((c) => c.id !== id && c.parent_id !== id);
    this.notify({ kind: 'comment-remove', id });
    void this.refreshOverviewQuiet();
  }

  /** 原地更新单条通知（已读/邮件重发/取消发信）并静默同步概览。 */
  patchNotification(updated) {
    if (!updated?.id) return;
    this.notifications = this.notifications.map((n) => (n.id === updated.id ? updated : n));
    this.notify({ kind: 'notification-patch', notification: updated });
    void this.refreshOverviewQuiet();
  }

  /** 原地将全部通知标记为已读并静默同步概览。 */
  markAllNotificationsReadLocal() {
    const now = new Date().toISOString();
    this.notifications = this.notifications.map((n) => (n.read_at ? n : { ...n, read_at: now }));
    this.notify({ kind: 'notification-all-read' });
    void this.refreshOverviewQuiet();
  }

  /** 静默更新通知邮件设置。 */
  setNotificationSettings(updated) {
    this.notificationSettings = updated;
    this.notify({ kind: 'notification-settings', settings: updated });
  }

  /** 原地移除单个订阅者并静默刷新概览。 */
  removeSubscriber(id) {
    this.subscribers = this.subscribers.filter((s) => s.id !== id);
    this.notify({ kind: 'subscriber-remove', id });
    void this.refreshOverviewQuiet();
  }

  /** 原地更新单条邮件投递记录并静默刷新概览。 */
  patchDelivery(updated) {
    if (!updated?.id) return;
    this.deliveries = this.deliveries.map((d) => (d.id === updated.id ? updated : d));
    this.notify({ kind: 'delivery-patch', delivery: updated });
    void this.refreshOverviewQuiet();
  }

  /** 原地更新或新增单个分类。 */
  patchCategory(updated) {
    if (!updated?.id) return;
    const idx = this.categories.findIndex((c) => c.id === updated.id);
    if (idx >= 0) {
      this.categories = [
        ...this.categories.slice(0, idx),
        updated,
        ...this.categories.slice(idx + 1),
      ];
    } else {
      this.categories = [...this.categories, updated];
    }
    this.notify({ kind: 'category-patch', category: updated });
  }

  /** 原地移除单个分类。 */
  removeCategory(id) {
    this.categories = this.categories.filter((c) => c.id !== id);
    this.notify({ kind: 'category-remove', id });
  }

  /** 原地更新或新增单个标签。 */
  patchTag(updated) {
    if (!updated?.id) return;
    const idx = this.tags.findIndex((t) => t.id === updated.id);
    if (idx >= 0) {
      this.tags = [
        ...this.tags.slice(0, idx),
        updated,
        ...this.tags.slice(idx + 1),
      ];
    } else {
      this.tags = [...this.tags, updated];
    }
    this.notify({ kind: 'tag-patch', tag: updated });
  }

  /** 原地移除一个或多个标签。 */
  removeTags(ids) {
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

  async loadPublicIdentity() {
    try {
      this.publicSite = await adminApi.publicSite();
      this.notify({ kind: 'identity' });
    } catch {
      // 忽略
    }
  }

  async restoreSession() {
    try {
      this.admin = await adminApi.session();
      await this.refreshAll();
    } catch {
      this.admin = null;
    }
    this.notify({ kind: 'session' });
  }

  async login(username, password) {
    this.admin = await adminApi.login(username, password);
    await this.refreshAll();
    this.notify({ kind: 'session' });
  }

  async logout() {
    try {
      await adminApi.logout();
    } finally {
      this.admin = null;
      this.notify({ kind: 'session' });
    }
  }

  async refreshAll() {
    const [
      overview,
      articles,
      series,
      dynamics,
      categories,
      tags,
      comments,
      media,
      friends,
      notifications,
      notificationSettings,
      subscribers,
      deliveries,
      settings,
    ] = await Promise.all([
      adminApi.overview(),
      adminApi.listArticles(),
      adminApi.listSeries(),
      adminApi.listDynamics(),
      adminApi.listCategories(),
      adminApi.listTags(),
      adminApi.listComments(),
      adminApi.listMedia(),
      adminApi.listFriends(),
      adminApi.listNotifications(),
      adminApi.getNotificationSettings(),
      adminApi.listSubscribers(),
      adminApi.listDeliveries(),
      adminApi.getSettings(),
    ]);

    this.overview = overview;
    this.articles = articles;
    this.series = series;
    this.dynamics = dynamics;
    this.categories = categories;
    this.tags = tags;
    this.comments = comments;
    this.media = media;
    this.friends = friends;
    this.notifications = notifications;
    this.notificationSettings = notificationSettings;
    this.subscribers = subscribers;
    this.deliveries = deliveries;
    this.settings = settings;
    this.articlesVersion += 1;
    this.notify({ kind: 'full' });
  }
}

export const adminStore = new AdminStore();
