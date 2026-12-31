/**
 * 管理端消息与通知设置页：<yukilog-admin-notifications>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（收件箱 / 邮件提醒设置）+ 实时邮件提醒状态徽章 + 右侧搜索框；
 * - 支持 `#/notifications?tab=settings` 哈希参数直达邮件提醒设置页签；
 * - 收件箱页签：全宽筛选条（类型分段 + 仅看未读 + 全部已读）+ 支持 2 行截断与原地展开/收起的消息流 + 底部自适应贴底 <yukilog-pager>（键盘 ←/→ 翻页）；
 * - 点赞消息智能解析文章公开链接 `/articles/<slug>` 新标签打开（草稿或缺失时平滑回退后台编辑页）；
 * - 邮件提醒设置页签：居中结构化配置卡，总开关/收件邮箱/汇总频率/触发事件一目了然，即时保存同步顶栏状态。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const KIND_META = Object.freeze({
  comment: { icon: 'comment', tone: 'sky', labelKey: 'kindComment' },
  friend_link_application: { icon: 'link', tone: 'rose', labelKey: 'kindFriend' },
  article_like: { icon: 'heart', tone: 'warm', labelKey: 'kindLike' },
  system_alert: { icon: 'activity', tone: 'warn', labelKey: 'kindSystem' },
});

const QUERY_DEFAULTS = Object.freeze({
  tab: 'inbox',
  kind: 'all',
  unread: '',
  q: '',
  page: 1,
});
const VALID_TABS = new Set(['inbox', 'settings']);
const VALID_KINDS = new Set(['all', 'comment', 'friend_link_application', 'article_like', 'system_alert']);

const sheet = await loadStyleSheet(new URL('./notifications.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function snapshotSettings(s) {
  if (!s) return '';
  return JSON.stringify({
    notification_email: String(s.notification_email || '').trim(),
    email_notifications_enabled: Boolean(s.email_notifications_enabled),
    notify_on_comments: Boolean(s.notify_on_comments),
    notify_on_friend_links: Boolean(s.notify_on_friend_links),
    notify_on_likes: Boolean(s.notify_on_likes),
    notify_on_system_alerts: s.notify_on_system_alerts !== false,
    notification_frequency: s.notification_frequency || 'immediate',
  });
}

function resolveTarget(item) {
  const c = ADMIN_COPY.notifications;
  if (item.kind === 'comment') {
    const cm = item.comment_id ? adminStore.comments.find((x) => x.id === item.comment_id) : null;
    if (cm && cm.status !== 'pending') {
      if (cm.article_id) {
        return {
          external: false,
          href: `#/comments?target=${encodeURIComponent(`article:${cm.article_id}`)}`,
          label: c.goTarget,
        };
      }
      if (cm.dynamic_id) {
        return {
          external: false,
          href: `#/comments?target=${encodeURIComponent(`dynamic:${cm.dynamic_id}`)}`,
          label: c.goTarget,
        };
      }
      if (cm.status === 'hidden') {
        return { external: false, href: '#/comments?status=hidden', label: c.goTarget };
      }
    }
    return { external: false, href: '#/comments?status=pending', label: c.goTarget };
  }
  if (item.kind === 'friend_link_application') {
    const fr = item.friend_link_id ? adminStore.friends.find((x) => x.id === item.friend_link_id) : null;
    if (fr) {
      if (fr.auto_hidden || fr.consecutive_failures > 0) {
        return { external: false, href: '#/friends?status=abnormal', label: c.goTarget };
      }
      if (!fr.is_visible && !fr.auto_hidden && Boolean(fr.application_email)) {
        return { external: false, href: '#/friends?status=pending', label: c.goTarget };
      }
      return { external: false, href: '#/friends', label: c.goTarget };
    }
    return { external: false, href: '#/friends?status=pending', label: c.goTarget };
  }
  if (item.kind === 'system_alert') {
    if (item.target_url?.includes('#/comments')) {
      return { external: false, href: '#/comments?status=pending', label: c.goTarget };
    }
    if (item.target_url?.includes('#/subscriptions')) {
      return { external: false, href: '#/subscriptions?tab=deliveries&status=problem', label: c.goTarget };
    }
    return { external: false, href: '#/status', label: c.goTarget };
  }
  if (item.kind === 'article_like' && item.article_id) {
    const art = adminStore.articles.find((a) => a.id === item.article_id);
    if (art?.slug && art.status === 'published') {
      return {
        external: true,
        href: `/articles/${encodeURIComponent(art.slug)}`,
        label: c.goPublicArticle,
      };
    }
    return { external: false, href: `#/articles/${item.article_id}`, label: c.goTarget };
  }
  if (item.target_url?.includes('#')) {
    const hash = item.target_url.slice(item.target_url.indexOf('#'));
    return {
      external: false,
      href: hash.startsWith('#/') ? hash : `#/${hash.slice(1)}`,
      label: c.goTarget,
    };
  }
  return null;
}

export class YukilogAdminNotifications extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'inbox'; // inbox | settings
  #kind = 'all'; // all | comment | friend_link_application | article_like | system_alert
  #unreadOnly = false;
  #query = '';
  #page = 1;
  #pageSize = 8;
  #pageFit = null;
  #fitReady = false;
  #pinnedPage = 0;
  #totalPages = 1;
  #expandedIds = new Set();
  #settingsDraft = null;
  #savedSettingsSnapshot = '';
  #savingSettings = false;
  #resizeObserver = null;

  hasUnsavedChanges() {
    if (!this.#settingsDraft || !this.#savedSettingsSnapshot) return false;
    return snapshotSettings(this.#settingsDraft) !== this.#savedSettingsSnapshot;
  }

  #notifyDirty() {
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  #applyParams(params, { pinPage = false } = {}) {
    const rawTab = params.get('tab') || '';
    const nextTab = VALID_TABS.has(rawTab) ? rawTab : QUERY_DEFAULTS.tab;
    const rawKind = params.get('kind') || '';
    const nextKind = VALID_KINDS.has(rawKind) ? rawKind : QUERY_DEFAULTS.kind;
    const rawUnread = params.get('unread') || '';
    const nextUnread = rawUnread === '1' || rawUnread === 'true';
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const changed =
      nextTab !== this.#tab ||
      nextKind !== this.#kind ||
      nextUnread !== this.#unreadOnly ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;

    this.#tab = nextTab;
    this.#kind = nextKind;
    this.#unreadOnly = nextUnread;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#pinnedPage = pinPage && nextPage > 1 ? nextPage : 0;
    return changed;
  }

  #syncHash() {
    writeHashParams(
      '#/notifications',
      {
        tab: this.#tab,
        kind: this.#kind,
        unread: this.#unreadOnly ? '1' : '',
        q: this.#query,
        page: this.#page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevTab = this.#tab;
    const changed = this.#applyParams(params);
    if (!changed || !this.#mounted) return;
    this.#syncTabs();
    this.#syncTabPanes();
    this.#syncInboxControls();
    if (this.#tab === 'inbox') {
      this.#renderList(0, prevTab === 'inbox');
    }
  }

  onConnect() {
    this.#applyParams(readHashParams(), { pinPage: true });

    if (adminStore.notificationSettings) {
      this.#settingsDraft = structuredClone(adminStore.notificationSettings);
      this.#savedSettingsSnapshot = snapshotSettings(this.#settingsDraft);
    }

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.includes('notifications')) return;
        }
        if (adminStore.notificationSettings && (!this.#settingsDraft || !this.hasUnsavedChanges())) {
          this.#settingsDraft = structuredClone(adminStore.notificationSettings);
          this.#savedSettingsSnapshot = snapshotSettings(this.#settingsDraft);
          if (this.#mounted) this.#syncSettingsForm();
        }
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'notification-settings') {
          this.#syncSettingsHeader();
          return;
        }
        if (kind === 'notification-patch') {
          this.#handlePatch(event.detail.notification);
          return;
        }
        this.#syncTabs();
        this.#syncInboxControls();
        this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (this.#tab === 'settings' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void this.#saveSettings();
          return;
        }
        if (this.#tab !== 'inbox') return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          e.preventDefault();
          this.#goPage(this.#page - 1);
        } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
          e.preventDefault();
          this.#goPage(this.#page + 1);
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#pageFit = null;
  }

  #goPage(next) {
    this.#pinnedPage = 0;
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderList(dir, true);
  }

  #matchesFilters(item) {
    if (this.#unreadOnly && item.read_at) return false;
    if (this.#kind !== 'all' && item.kind !== this.#kind) return false;
    const q = this.#query.trim().toLowerCase();
    if (q) {
      const hay = `${item.title || ''} ${item.message || ''} ${item.email_last_error || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  #filtered() {
    return adminStore.notifications.filter((item) => this.#matchesFilters(item));
  }

  #markReadQuiet(id) {
    const item = adminStore.notifications.find((n) => n.id === id);
    if (!item || item.read_at) return;
    void adminApi
      .markNotificationRead(id)
      .then(() => {
        adminStore.patchNotification({ ...item, read_at: new Date().toISOString() });
      })
      .catch(() => {});
  }

  #handlePatch(item) {
    this.#syncTabs();
    this.#syncInboxControls();
    const card = this.$(`article.noti-card[data-noti-id="${item.id}"]`);
    if (card && this.#matchesFilters(item)) {
      this.#patchCardDom(card, item);
      return;
    }
    this.#renderList(0, false);
  }

  #syncTabs() {
    const tabs = this.$('#noti-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.notifications;
    tabs.items = [
      { value: 'inbox', label: c.tabInbox, count: adminStore.notifications.length },
      { value: 'settings', label: c.tabSettings },
    ];
    tabs.value = this.#tab;
  }

  #syncTabPanes() {
    const isInbox = this.#tab === 'inbox';
    this.$('#inbox-pane')?.classList.toggle('is-hidden', !isInbox);
    this.$('#settings-pane')?.classList.toggle('is-hidden', isInbox);
    this.$('#noti-search')?.classList.toggle('is-hidden', !isInbox);
    if (isInbox) {
      this.#pageFit?.measure();
      this.#fitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedPage = 0;
        this.#syncExpandableMessages();
      });
    }
  }

  #renderEmailBadge(item) {
    const c = ADMIN_COPY.notifications;
    const label = c.emailStatusLabel[item.email_status] ?? '';
    if (!label) return '';
    const tone =
      item.email_status === 'sent'
        ? 'success'
        : item.email_status === 'pending'
          ? 'primary'
          : item.email_status === 'failed'
            ? 'danger'
            : 'warn';
    return html`<yukilog-badge size="xs" tone="${tone}">${label}</yukilog-badge>`;
  }

  #renderCardOps(item) {
    const c = ADMIN_COPY.notifications;
    const target = resolveTarget(item);
    return html`
      ${target
        ? target.external
          ? html`<a
              class="go-btn"
              href="${target.href}"
              target="_blank"
              rel="noopener"
              data-go-external="${item.id}"
            >
              <span>${target.label}</span>
              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
            </a>`
          : html`<button
              class="go-btn"
              type="button"
              data-go-id="${item.id}"
              data-go-hash="${target.href}"
            >
              <span>${target.label}</span>
              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
            </button>`
        : ''}
      ${!item.read_at
        ? html`<yukilog-button size="sm" tone="secondary" data-read="${item.id}">${c.markRead}</yukilog-button>`
        : ''}
      ${['failed', 'cancelled', 'uncertain'].includes(item.email_status)
        ? html`<yukilog-button size="sm" tone="ghost" data-retry="${item.id}">${c.retryEmail}</yukilog-button>`
        : ''}
      ${['pending', 'failed'].includes(item.email_status)
        ? html`<yukilog-button size="sm" tone="danger" data-cancel="${item.id}">${c.cancelEmail}</yukilog-button>`
        : ''}
    `;
  }

  #patchCardDom(card, item) {
    const c = ADMIN_COPY.notifications;
    card.classList.toggle('is-unread', !item.read_at);

    const statusHost = card.querySelector('.n-status-slot');
    if (statusHost) {
      renderInto(
        statusHost,
        html`
          ${item.read_at
            ? html`<yukilog-badge size="xs" tone="default">${c.readTag}</yukilog-badge>`
            : html`<yukilog-badge size="xs" variant="solid" tone="secondary">${c.unreadTag}</yukilog-badge>`}
          ${this.#renderEmailBadge(item)}
        `,
      );
    }

    const opsHost = card.querySelector('.noti-ops');
    if (opsHost) {
      renderInto(opsHost, this.#renderCardOps(item));
      this.#bindOpsEvents(opsHost);
    }
  }

  #syncInboxControls() {
    const c = ADMIN_COPY.notifications;
    const all = adminStore.notifications;
    const unread = adminStore.unreadNotifications;

    const seg = this.$('#noti-kind');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.kindAll, count: all.length },
        { value: 'comment', label: c.kindComment, count: all.filter((n) => n.kind === 'comment').length },
        {
          value: 'friend_link_application',
          label: c.kindFriend,
          count: all.filter((n) => n.kind === 'friend_link_application').length,
        },
        { value: 'article_like', label: c.kindLike, count: all.filter((n) => n.kind === 'article_like').length },
        { value: 'system_alert', label: c.kindSystem, count: all.filter((n) => n.kind === 'system_alert').length },
      ];
      seg.value = this.#kind;
    }

    const unreadBtn = this.$('#btn-unread-only');
    if (unreadBtn) {
      unreadBtn.classList.toggle('is-active', this.#unreadOnly);
      const countSpan = unreadBtn.querySelector('.unread-pill-count');
      if (countSpan) {
        countSpan.textContent = String(unread);
        countSpan.classList.toggle('is-hidden', unread === 0);
      }
    }

    const search = this.$('#noti-search');
    if (search && search.value !== this.#query) {
      search.value = this.#query;
    }

    const readAllBtn = this.$('#btn-read-all');
    if (readAllBtn) {
      if (unread > 0) readAllBtn.removeAttribute('disabled');
      else readAllBtn.setAttribute('disabled', '');
    }
  }

  #bindOpsEvents(scope) {
    const c = ADMIN_COPY.notifications;

    for (const link of scope.querySelectorAll('[data-go-external]')) {
      link.addEventListener('click', () => {
        this.#markReadQuiet(link.dataset.goExternal);
      });
    }

    for (const btn of scope.querySelectorAll('[data-go-hash]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.goId;
        const target = btn.dataset.goHash;
        this.#markReadQuiet(id);
        if (target) navigateHash(target);
      });
    }

    for (const btn of scope.querySelectorAll('[data-read]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.read;
        const item = adminStore.notifications.find((n) => n.id === id);
        if (!item) return;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            await adminApi.markNotificationRead(id);
            adminStore.patchNotification({ ...item, read_at: new Date().toISOString() });
          })
          .finally(() => btn.removeAttribute('loading'));
      });
    }

    for (const btn of scope.querySelectorAll('[data-retry]')) {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.retry;
        const item = adminStore.notifications.find((n) => n.id === id);
        if (item?.email_status === 'uncertain') {
          const ok = await confirmModal({
            title: c.retryUncertainTitle,
            message: c.retryUncertainMsg,
            confirmText: c.retryUncertainConfirm,
            cancelText: COMMON_COPY.actions.cancel,
            tone: 'danger',
          });
          if (!ok) return;
        }
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            await adminApi.retryNotificationEmail(id);
            const list = await adminApi.listNotifications();
            adminStore.notifications = list;
            const latest = list.find((n) => n.id === id);
            if (latest) adminStore.patchNotification(latest);
            else adminStore.notify({ kind: 'notification-all-read' });
          }, c.retryToast)
          .finally(() => btn.removeAttribute('loading'));
      });
    }

    for (const btn of scope.querySelectorAll('[data-cancel]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.cancel;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            await adminApi.cancelNotificationEmail(id);
            const list = await adminApi.listNotifications();
            adminStore.notifications = list;
            const latest = list.find((n) => n.id === id);
            if (latest) adminStore.patchNotification(latest);
            else adminStore.notify({ kind: 'notification-all-read' });
          }, c.cancelToast)
          .finally(() => btn.removeAttribute('loading'));
      });
    }
  }

  #toggleExpandMessage(id, wrap) {
    const c = ADMIN_COPY.notifications;
    const msgEl = wrap?.querySelector('.noti-msg');
    const btn = wrap?.querySelector('.noti-expand-btn');
    if (!msgEl || !btn) return;

    const nextExpanded = !this.#expandedIds.has(id);
    if (nextExpanded) this.#expandedIds.add(id);
    else this.#expandedIds.delete(id);

    msgEl.classList.toggle('is-expanded', nextExpanded);
    btn.textContent = nextExpanded ? c.collapseMsg : c.expandMsg;
    btn.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false');

    if (!nextExpanded) {
      const overflows = msgEl.scrollHeight > msgEl.clientHeight + 2;
      msgEl.classList.toggle('is-expandable', overflows);
      btn.classList.toggle('is-hidden', !overflows);
    } else {
      msgEl.classList.add('is-expandable');
      btn.classList.remove('is-hidden');
    }
  }

  #bindMessageEvents(scope) {
    for (const wrap of scope.querySelectorAll('.noti-msg-wrap')) {
      const id = wrap.dataset.msgId;
      const msgEl = wrap.querySelector('.noti-msg');
      const btn = wrap.querySelector('.noti-expand-btn');
      if (!id || !msgEl || !btn) continue;

      btn.addEventListener('click', () => {
        this.#toggleExpandMessage(id, wrap);
      });

      msgEl.addEventListener('click', () => {
        if (!msgEl.classList.contains('is-expandable') && !this.#expandedIds.has(id)) return;
        if (window.getSelection?.()?.toString()) return;
        this.#toggleExpandMessage(id, wrap);
      });
    }
  }

  #syncExpandableMessages() {
    if (this.#tab !== 'inbox') return;
    const listHost = this.$('#noti-list-host');
    if (!listHost) return;

    for (const wrap of listHost.querySelectorAll('.noti-msg-wrap')) {
      const id = wrap.dataset.msgId;
      const msgEl = wrap.querySelector('.noti-msg');
      const btn = wrap.querySelector('.noti-expand-btn');
      if (!id || !msgEl || !btn) continue;

      const expanded = this.#expandedIds.has(id);
      if (expanded) {
        msgEl.classList.add('is-expanded', 'is-expandable');
        btn.classList.remove('is-hidden');
        continue;
      }

      const overflows = msgEl.scrollHeight > msgEl.clientHeight + 2;
      msgEl.classList.toggle('is-expandable', overflows);
      btn.classList.toggle('is-hidden', !overflows);
    }
  }

  #renderList(direction = 0, animate = true) {
    const listHost = this.$('#noti-list-host');
    const footHost = this.$('#noti-foot-host');
    if (!listHost || !footHost) return;

    const c = ADMIN_COPY.notifications;
    const filtered = this.#filtered();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#fitReady && !this.#pinnedPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    const hasFilters = Boolean(this.#kind !== 'all' || this.#unreadOnly || this.#query.trim());

    if (!total) {
      renderInto(
        listHost,
        html`
          <div class="empty-box">
            <yukilog-empty text="${hasFilters ? c.emptyFiltered : c.emptyInbox}"></yukilog-empty>
          </div>
        `,
      );
      renderInto(
        footHost,
        html`
          <span class="foot-count">${c.resultSummary(0, 1, 1)}</span>
          <span class="foot-spacer" aria-hidden="true"></span>
        `,
      );
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);

    renderInto(
      listHost,
      html`
        <div class="noti-list">
          ${pageItems.map((item) => {
            const meta = KIND_META[item.kind] || { icon: 'bell', tone: 'sky', labelKey: 'kindAll' };
            const expanded = this.#expandedIds.has(item.id);
            return html`
              <article class="noti-card ${item.read_at ? '' : 'is-unread'}" data-noti-id="${item.id}">
                <span class="noti-icon tone-${meta.tone}" aria-hidden="true">
                  <yukilog-icon name="${meta.icon}" size="17"></yukilog-icon>
                </span>

                <div class="noti-main">
                  <div class="noti-head">
                    <div class="noti-title-row">
                      <strong class="noti-title">${item.title}</strong>
                      ${item.event_count > 1 ? html`<span class="event-count">×${item.event_count}</span>` : ''}
                      <span class="n-status-slot">
                        ${item.read_at
                          ? html`<yukilog-badge size="xs" tone="default">${c.readTag}</yukilog-badge>`
                          : html`<yukilog-badge size="xs" variant="solid" tone="secondary">${c.unreadTag}</yukilog-badge>`}
                        ${this.#renderEmailBadge(item)}
                      </span>
                    </div>
                    <span class="noti-time">${formatDate(item.updated_at, { withTime: true })}</span>
                  </div>

                  <div class="noti-msg-wrap" data-msg-id="${item.id}">
                    <p class="noti-msg ${expanded ? 'is-expanded is-expandable' : ''}">${item.message}</p>
                    <button
                      class="noti-expand-btn ${expanded ? '' : 'is-hidden'}"
                      type="button"
                      aria-expanded="${expanded ? 'true' : 'false'}"
                    >${expanded ? c.collapseMsg : c.expandMsg}</button>
                  </div>

                  ${item.email_last_error
                    ? html`<p class="noti-err">${c.emailErrorPrefix(item.email_last_error)}</p>`
                    : ''}
                </div>

                <div class="noti-ops">${this.#renderCardOps(item)}</div>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-notifications" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : html`<span></span>`}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const ops of listHost.querySelectorAll('.noti-ops')) {
      this.#bindOpsEvents(ops);
    }
    this.#bindMessageEvents(listHost);
    requestAnimationFrame(() => this.#syncExpandableMessages());

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(listHost.querySelectorAll('.noti-card'), { direction, stagger: 20, distance: 10, duration: 220 });
    }
  }

  // ===== 邮件提醒设置页签 =====

  #syncSettingsHeader() {
    const s = this.#settingsDraft;
    if (!s) return;
    const c = ADMIN_COPY.notifications;
    const globalOff = s.mail_enabled === false;
    const enabled = Boolean(s.email_notifications_enabled);
    const tone = globalOff ? 'warn' : enabled ? 'success' : 'default';
    const label = globalOff ? c.emailEnabledGlobalOff : enabled ? c.emailEnabledOn : c.emailEnabledOff;

    const topBadge = this.$('#mail-state-badge');
    const topText = this.$('#mail-state-text');
    if (topBadge) {
      topBadge.setAttribute('tone', tone);
      topBadge.setAttribute('data-tip', globalOff ? c.emailGlobalOffTip : c.tabSettings);
    }
    if (topText) topText.textContent = label;

    const panelBadge = this.$('#mail-panel-badge');
    if (panelBadge) {
      panelBadge.setAttribute('tone', tone);
      panelBadge.textContent = label;
    }

    this.$('#mail-global-off-banner')?.classList.toggle('is-hidden', !globalOff);
    this.$('#mail-fields')?.classList.toggle('is-dimmed', !enabled);
  }

  #syncSettingsForm() {
    const s = this.#settingsDraft;
    const c = ADMIN_COPY.notifications;
    if (!s) return;

    const emailEl = this.$('[data-sf="email"]');
    if (emailEl) emailEl.value = s.notification_email || '';

    const enabledEl = this.$('[data-sf="enabled"]');
    if (enabledEl) {
      if (s.email_notifications_enabled) enabledEl.setAttribute('checked', '');
      else enabledEl.removeAttribute('checked');
    }

    const freqSel = this.$('[data-sf="frequency"]');
    if (freqSel) {
      freqSel.options = [
        { value: 'immediate', label: c.freqImmediate },
        { value: 'hourly', label: c.freqHourly },
        { value: 'daily', label: c.freqDaily },
      ];
      freqSel.value = s.notification_frequency || 'immediate';
    }

    const syncCheck = (selector, checked) => {
      const el = this.$(selector);
      if (!el) return;
      if (checked) el.setAttribute('checked', '');
      else el.removeAttribute('checked');
    };
    syncCheck('[data-sf="comments"]', s.notify_on_comments);
    syncCheck('[data-sf="friends"]', s.notify_on_friend_links);
    syncCheck('[data-sf="likes"]', s.notify_on_likes);
    syncCheck('[data-sf="systemAlerts"]', s.notify_on_system_alerts !== false);

    this.#syncSettingsHeader();
  }

  async #saveSettings() {
    if (this.#savingSettings || !this.#settingsDraft) return;
    const btn = this.$('#btn-save-settings');
    this.#savingSettings = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const payload = {
          notification_email: this.#settingsDraft.notification_email || null,
          email_notifications_enabled: Boolean(this.#settingsDraft.email_notifications_enabled),
          notify_on_comments: Boolean(this.#settingsDraft.notify_on_comments),
          notify_on_friend_links: Boolean(this.#settingsDraft.notify_on_friend_links),
          notify_on_likes: Boolean(this.#settingsDraft.notify_on_likes),
          notify_on_system_alerts: this.#settingsDraft.notify_on_system_alerts !== false,
          notification_frequency: this.#settingsDraft.notification_frequency || 'immediate',
        };
        const updated = await adminApi.putNotificationSettings(payload);
        this.#settingsDraft = structuredClone(updated);
        this.#savedSettingsSnapshot = snapshotSettings(this.#settingsDraft);
        adminStore.setNotificationSettings(updated);
        this.#syncSettingsForm();
        this.#notifyDirty();
      }, COMMON_COPY.status.saved);
    } finally {
      this.#savingSettings = false;
      btn?.removeAttribute('loading');
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.notifications;

    return html`
      <header class="noti-head-bar">
        <div class="head-left">
          <yukilog-tabs
            id="noti-tabs"
            value="${this.#tab}"
            memory-key="admin:noti-tabs"
          ></yukilog-tabs>

          <yukilog-badge
            id="mail-state-badge"
            tone="default"
            size="sm"
            clickable
            data-tip="${c.tabSettings}"
          >
            <yukilog-icon name="mail" size="12"></yukilog-icon>
            <span id="mail-state-text">${c.emailEnabledOff}</span>
          </yukilog-badge>
        </div>

        <yukilog-input
          class="noti-search ${this.#tab === 'inbox' ? '' : 'is-hidden'}"
          id="noti-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>
      </header>

      <!-- Tab 1：全宽站内消息收件箱（主体弹性撑满 + 翻页栏始终贴底） -->
      <section class="inbox-pane ${this.#tab === 'inbox' ? '' : 'is-hidden'}" id="inbox-pane">
        <yukilog-filter-bar>
          <yukilog-segmented
            id="noti-kind"
            value="${this.#kind}"
            memory-key="admin:noti-kind"
          ></yukilog-segmented>

          <div class="toolbar-right" slot="end">
            <button class="unread-toggle-pill" id="btn-unread-only" type="button">
              <span class="unread-dot" aria-hidden="true"></span>
              <span>${c.unreadOnly}</span>
              <span class="unread-pill-count is-hidden">0</span>
            </button>
            <yukilog-button id="btn-read-all" size="sm" tone="secondary" pill>
              <yukilog-icon name="check" size="13"></yukilog-icon>
              ${c.markAllRead}
            </yukilog-button>
          </div>
        </yukilog-filter-bar>

        <div class="noti-body" id="noti-list-host"></div>
        <footer class="showcase-foot" id="noti-foot-host"></footer>
      </section>

      <!-- Tab 2：邮件提醒设置面板（独立顶层页签，随时直达） -->
      <section class="settings-pane ${this.#tab === 'settings' ? '' : 'is-hidden'}" id="settings-pane">
        <div class="mail-panel">
          <header class="mail-head">
            <div class="mail-title-wrap">
              <span class="mail-icon" aria-hidden="true">
                <yukilog-icon name="mail" size="17"></yukilog-icon>
              </span>
              <h2>${c.tabSettings}</h2>
            </div>
            <yukilog-badge id="mail-panel-badge" tone="default" size="sm">${c.emailEnabledOff}</yukilog-badge>
          </header>

          <div class="mail-body">
            <div class="mail-global-banner is-hidden" id="mail-global-off-banner" role="status">
              <span class="mail-global-banner-icon" aria-hidden="true">
                <yukilog-icon name="bolt" size="15"></yukilog-icon>
              </span>
              <p class="mail-global-banner-text">${c.emailGlobalOffBanner}</p>
              <yukilog-button id="btn-go-mail-center" size="xs" tone="secondary" pill>
                <span>${c.emailGlobalOffLink}</span>
                <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
              </yukilog-button>
            </div>

            <div class="mail-master-row">
              <yukilog-toggle label="${c.fieldEnabled}" data-sf="enabled"></yukilog-toggle>
            </div>

            <div class="mail-fields" id="mail-fields">
              <div class="mail-fields-grid">
                <yukilog-input
                  label="${c.fieldEmail}"
                  type="email"
                  placeholder="${c.fieldEmailPlaceholder}"
                  data-sf="email"
                ></yukilog-input>

                <yukilog-select label="${c.fieldFrequency}" data-sf="frequency"></yukilog-select>
              </div>

              <div class="trigger-group">
                <span class="trigger-label">${c.fieldTriggers}</span>
                <div class="trigger-list">
                  <yukilog-checkbox label="${c.fieldOnComments}" data-sf="comments"></yukilog-checkbox>
                  <yukilog-checkbox label="${c.fieldOnFriends}" data-sf="friends"></yukilog-checkbox>
                  <yukilog-checkbox label="${c.fieldOnLikes}" data-sf="likes"></yukilog-checkbox>
                  <yukilog-checkbox label="${c.fieldOnSystemAlerts}" data-sf="systemAlerts"></yukilog-checkbox>
                </div>
              </div>
            </div>
          </div>

          <footer class="mail-foot">
            <yukilog-button id="btn-save-settings" tone="ink" pill>
              ${c.saveSettings}
            </yukilog-button>
          </footer>
        </div>
      </section>
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    this.#syncInboxControls();

    this.#fitReady = false;
    const listHost = this.$('#noti-list-host');
    this.#pageFit = observePageFit(
      listHost,
      {
        getColumns: () => 1,
        rowHeight: 98,
        rowGap: 10,
        footReserve: 80,
        minRows: 4,
        min: 5,
        max: 24,
        fallback: 8,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#pageSize) return;
        if (!this.#fitReady) {
          this.#pageSize = nextSize;
          return;
        }
        if (this.#pinnedPage > 0) {
          this.#pageSize = nextSize;
          this.#page = this.#pinnedPage;
          this.#pinnedPage = 0;
        } else {
          const anchor = (this.#page - 1) * this.#pageSize;
          this.#pageSize = nextSize;
          this.#page = Math.floor(anchor / nextSize) + 1;
          if (this.#tab === 'inbox') this.#syncHash();
        }
        if (this.#tab === 'inbox') this.#renderList(0, false);
      },
    );
    if (this.#tab === 'inbox') {
      this.#pageFit.measure();
      this.#fitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedPage = 0;
      });
    }
    this.#renderList(0, true);
    this.#syncSettingsForm();

    if (listHost && typeof ResizeObserver === 'function') {
      this.#resizeObserver?.disconnect();
      this.#resizeObserver = new ResizeObserver(() => this.#syncExpandableMessages());
      this.#resizeObserver.observe(listHost);
    }

    this.$('#noti-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'inbox';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'inbox') this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    this.$('#mail-state-badge')?.addEventListener(
      'click',
      () => {
        if (this.#tab !== 'settings') {
          this.#tab = 'settings';
          this.#syncTabs();
          this.#syncTabPanes();
          this.#syncHash();
        }
      },
      { signal: this.signal },
    );

    this.$('#noti-search')?.addEventListener(
      'input',
      (e) => {
        this.#pinnedPage = 0;
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    this.$('#noti-kind')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#kind = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#btn-unread-only')?.addEventListener(
      'click',
      () => {
        this.#pinnedPage = 0;
        this.#unreadOnly = !this.#unreadOnly;
        this.#page = 1;
        this.#syncHash();
        this.#syncInboxControls();
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#btn-read-all')?.addEventListener(
      'click',
      () => {
        const btn = this.$('#btn-read-all');
        btn?.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            await adminApi.markAllNotificationsRead();
            adminStore.markAllNotificationsReadLocal();
          }, ADMIN_COPY.notifications.allReadToast)
          .finally(() => btn?.removeAttribute('loading'));
      },
      { signal: this.signal },
    );

    // 邮件提醒设置表单绑定
    this.$('[data-sf="enabled"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.email_notifications_enabled = Boolean(e.detail?.checked);
        this.#syncSettingsHeader();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="email"]')?.addEventListener(
      'input',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notification_email = (e.detail?.value || '').trim() || null;
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="frequency"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notification_frequency = e.detail?.value || 'immediate';
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="comments"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notify_on_comments = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="friends"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notify_on_friend_links = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="likes"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notify_on_likes = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="systemAlerts"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notify_on_system_alerts = Boolean(e.detail?.checked);
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#btn-save-settings')?.addEventListener('click', () => void this.#saveSettings(), { signal: this.signal });
    this.$('#btn-go-mail-center')?.addEventListener('click', () => navigateHash('#/mail'), { signal: this.signal });
  }
}

defineElement('yukilog-admin-notifications', YukilogAdminNotifications);
