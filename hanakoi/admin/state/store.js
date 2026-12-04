/** 管理端共享响应式数据仓库（轻量 EventTarget，无巨型组件内临时状态堆积）。 */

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

  notify() {
    this.dispatchEvent(new Event('change'));
  }

  get unreadNotifications() {
    return this.notifications.filter((n) => !n.read_at).length;
  }

  async run(task, successMessage = '') {
    this.busy = true;
    this.notify();
    try {
      const result = await task();
      if (successMessage) toast.success(successMessage);
      return result;
    } catch (error) {
      toast.error(error?.message || '操作失败');
      throw error;
    } finally {
      this.busy = false;
      this.notify();
    }
  }

  async loadPublicIdentity() {
    try {
      this.publicSite = await adminApi.publicSite();
      this.notify();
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
    this.notify();
  }

  async login(username, password) {
    this.admin = await adminApi.login(username, password);
    await this.refreshAll();
    this.notify();
  }

  async logout() {
    try {
      await adminApi.logout();
    } finally {
      this.admin = null;
      this.notify();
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
    this.notify();
  }
}

export const adminStore = new AdminStore();
