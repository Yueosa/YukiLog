/**
 * 管理端消息与通知设置页：<yukilog-admin-notifications>
 * - 左主栏（70%）：按消息类型（全部 / 评论 / 友链 / 点赞）弹簧分段 + 仅看未读 + 全部已读 + 分页消息流（<yukilog-pager> + 键盘 ←/→），
 *   每条带专属类型圆标、智能「前往查看」跳转（自动消未读）与单卡原地无闪烁已读/重发操作；
 * - 右侧常驻栏（30%）：一屏收纳邮件提醒总开关、收件邮箱、汇总频率与触发事件勾选，随时配置即时保存。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const PAGE_SIZE = 7;

const KIND_META = Object.freeze({
  comment: { icon: 'comment', tone: 'sky', labelKey: 'kindComment' },
  friend_link_application: { icon: 'link', tone: 'rose', labelKey: 'kindFriend' },
  article_like: { icon: 'heart', tone: 'warm', labelKey: 'kindLike' },
  system_alert: { icon: 'activity', tone: 'warn', labelKey: 'kindSystem' },
});

const sheet = await loadStyleSheet(new URL('./notifications.css', import.meta.url));

function resolveTargetHash(item) {
  if (item.kind === 'comment') return '#/comments';
  if (item.kind === 'friend_link_application') return '#/friends';
  if (item.kind === 'system_alert') return '#/status';
  if (item.kind === 'article_like' && item.article_id) return `#/articles/${item.article_id}`;
  if (item.target_url?.includes('#')) {
    const hash = item.target_url.slice(item.target_url.indexOf('#'));
    return hash.startsWith('#/') ? hash : `#/${hash.slice(1)}`;
  }
  return '';
}

export class YukilogAdminNotifications extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #kind = 'all'; // all | comment | friend_link_application | article_like
  #unreadOnly = false;
  #page = 1;
  #totalPages = 1;
  #settingsDraft = null;
  #savingSettings = false;

  onConnect() {
    if (adminStore.notificationSettings) {
      this.#settingsDraft = structuredClone(adminStore.notificationSettings);
    }

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (!this.#settingsDraft && adminStore.notificationSettings) {
          this.#settingsDraft = structuredClone(adminStore.notificationSettings);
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
        this.#syncInboxControls();
        this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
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

  #goPage(next) {
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#renderList(dir, true);
  }

  #matchesFilters(item) {
    if (this.#unreadOnly && item.read_at) return false;
    if (this.#kind !== 'all' && item.kind !== this.#kind) return false;
    return true;
  }

  #filtered() {
    return adminStore.notifications.filter((item) => this.#matchesFilters(item));
  }

  #handlePatch(item) {
    this.#syncInboxControls();
    const card = this.$(`article.noti-card[data-noti-id="${item.id}"]`);
    if (card && this.#matchesFilters(item)) {
      this.#patchCardDom(card, item);
      return;
    }
    this.#renderList(0, false);
  }

  #renderEmailBadge(item) {
    const c = ADMIN_COPY.notifications;
    const label = c.emailStatusLabel[item.email_status] ?? '';
    if (!label) return '';
    const tone =
      item.email_status === 'sent'
        ? 'is-ok'
        : item.email_status === 'pending'
          ? 'is-sky'
          : item.email_status === 'failed'
            ? 'is-danger'
            : 'is-warn';
    return html`<span class="n-badge ${tone}">${label}</span>`;
  }

  #renderCardOps(item) {
    const c = ADMIN_COPY.notifications;
    const targetHash = resolveTargetHash(item);
    return html`
      ${targetHash
        ? html`<button class="go-btn" type="button" data-go-id="${item.id}" data-go-hash="${targetHash}">
            <span>${c.goTarget}</span>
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
            ? html`<span class="n-badge is-muted">${c.readTag}</span>`
            : html`<span class="n-badge is-unread">${c.unreadTag}</span>`}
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

    const readAllBtn = this.$('#btn-read-all');
    if (readAllBtn) {
      if (unread > 0) readAllBtn.removeAttribute('disabled');
      else readAllBtn.setAttribute('disabled', '');
    }
  }

  #bindOpsEvents(scope) {
    const c = ADMIN_COPY.notifications;

    for (const btn of scope.querySelectorAll('[data-go-hash]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.goId;
        const target = btn.dataset.goHash;
        const item = adminStore.notifications.find((n) => n.id === id);
        if (item && !item.read_at) {
          void adminApi
            .markNotificationRead(id)
            .then(() => {
              adminStore.patchNotification({ ...item, read_at: new Date().toISOString() });
            })
            .catch(() => {});
        }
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
      btn.addEventListener('click', () => {
        const id = btn.dataset.retry;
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

  #renderList(direction = 0, animate = true) {
    const listHost = this.$('#noti-list-host');
    const footHost = this.$('#noti-foot-host');
    if (!listHost || !footHost) return;

    const c = ADMIN_COPY.notifications;
    const filtered = this.#filtered();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    this.#totalPages = totalPages;
    if (this.#page > totalPages) this.#page = totalPages;

    if (!total) {
      renderInto(
        listHost,
        html`
          <div class="empty-box">
            <yukilog-empty text="${this.#kind !== 'all' || this.#unreadOnly ? c.emptyFiltered : c.emptyInbox}"></yukilog-empty>
          </div>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#page - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    renderInto(
      listHost,
      html`
        <div class="noti-list">
          ${pageItems.map((item) => {
            const meta = KIND_META[item.kind] || { icon: 'bell', tone: 'sky', labelKey: 'kindAll' };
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
                          ? html`<span class="n-badge is-muted">${c.readTag}</span>`
                          : html`<span class="n-badge is-unread">${c.unreadTag}</span>`}
                        ${this.#renderEmailBadge(item)}
                      </span>
                    </div>
                    <span class="noti-time">${formatDate(item.updated_at, { withTime: true })}</span>
                  </div>

                  <p class="noti-msg">${item.message}</p>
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
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const ops of listHost.querySelectorAll('.noti-ops')) {
      this.#bindOpsEvents(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(listHost.querySelectorAll('.noti-card'), { direction, stagger: 20, distance: 10, duration: 220 });
    }
  }

  // ===== 右侧邮件提醒设置侧栏 =====

  #syncSettingsHeader() {
    const badge = this.$('#mail-state-badge');
    const fields = this.$('#mail-fields');
    const s = this.#settingsDraft;
    if (!badge || !s) return;
    const c = ADMIN_COPY.notifications;
    const enabled = Boolean(s.email_notifications_enabled);
    badge.textContent = enabled ? c.emailEnabledOn : c.emailEnabledOff;
    badge.classList.toggle('is-on', enabled);
    fields?.classList.toggle('is-dimmed', !enabled);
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
        const updated = await adminApi.putNotificationSettings(this.#settingsDraft);
        this.#settingsDraft = structuredClone(updated);
        adminStore.setNotificationSettings(updated);
        this.#syncSettingsForm();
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
      <div class="noti-layout">
        <!-- 左主栏（70%）：按类型分段的站内消息中心 -->
        <section class="inbox-col">
          <div class="toolbar-row">
            <yukilog-segmented
              id="noti-kind"
              value="${this.#kind}"
              memory-key="admin:noti-kind"
            ></yukilog-segmented>

            <div class="toolbar-right">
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
          </div>

          <div class="noti-scroll" id="noti-list-host"></div>
          <footer class="showcase-foot" id="noti-foot-host"></footer>
        </section>

        <!-- 右侧常驻栏（30%）：邮件提醒配置卡 -->
        <aside class="mail-panel">
          <header class="mail-head">
            <div class="mail-title-wrap">
              <span class="mail-icon"><yukilog-icon name="mail" size="16"></yukilog-icon></span>
              <h2>${c.tabSettings}</h2>
            </div>
            <span class="mail-state-badge" id="mail-state-badge">${c.emailEnabledOff}</span>
          </header>

          <div class="mail-body">
            <yukilog-toggle label="${c.fieldEnabled}" data-sf="enabled"></yukilog-toggle>

            <div class="mail-fields" id="mail-fields">
              <yukilog-input
                label="${c.fieldEmail}"
                type="email"
                placeholder="${c.fieldEmailPlaceholder}"
                data-sf="email"
              ></yukilog-input>

              <yukilog-select label="${c.fieldFrequency}" data-sf="frequency"></yukilog-select>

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
            <yukilog-button id="btn-save-settings" tone="ink" pill full>
              ${c.saveSettings}
            </yukilog-button>
          </footer>
        </aside>
      </div>
    `;
  }

  onRendered() {
    this.#syncInboxControls();
    this.#renderList(0, true);
    this.#syncSettingsForm();

    this.$('#noti-kind')?.addEventListener(
      'change',
      (e) => {
        this.#kind = e.detail?.value || 'all';
        this.#page = 1;
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#btn-unread-only')?.addEventListener(
      'click',
      () => {
        this.#unreadOnly = !this.#unreadOnly;
        this.#page = 1;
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

    // 邮件设置侧栏绑定
    this.$('[data-sf="enabled"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.email_notifications_enabled = Boolean(e.detail?.checked);
        this.#syncSettingsHeader();
      },
      { signal: this.signal },
    );

    this.$('[data-sf="email"]')?.addEventListener(
      'input',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notification_email = (e.detail?.value || '').trim() || null;
      },
      { signal: this.signal },
    );

    this.$('[data-sf="frequency"]')?.addEventListener(
      'change',
      (e) => {
        if (!this.#settingsDraft) return;
        this.#settingsDraft.notification_frequency = e.detail?.value || 'immediate';
      },
      { signal: this.signal },
    );

    this.$('[data-sf="comments"]')?.addEventListener(
      'change',
      (e) => {
        if (this.#settingsDraft) this.#settingsDraft.notify_on_comments = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    this.$('[data-sf="friends"]')?.addEventListener(
      'change',
      (e) => {
        if (this.#settingsDraft) this.#settingsDraft.notify_on_friend_links = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    this.$('[data-sf="likes"]')?.addEventListener(
      'change',
      (e) => {
        if (this.#settingsDraft) this.#settingsDraft.notify_on_likes = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    this.$('[data-sf="systemAlerts"]')?.addEventListener(
      'change',
      (e) => {
        if (this.#settingsDraft) this.#settingsDraft.notify_on_system_alerts = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    this.$('#btn-save-settings')?.addEventListener('click', () => void this.#saveSettings(), { signal: this.signal });
  }
}

defineElement('yukilog-admin-notifications', YukilogAdminNotifications);
