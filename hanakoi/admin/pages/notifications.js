/** 管理端消息与通知设置页：<yukilog-admin-notifications> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--yk-space-3); }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); align-items: center; }
.list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--yk-space-3); }
.msg { margin: 4px 0 0; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.form-stack { display: flex; flex-direction: column; gap: var(--yk-space-4); max-width: 560px; }
`;

export class YukilogAdminNotifications extends YukilogElement {
  static styles = [STYLES];

  #tab = 'inbox';
  #unreadOnly = false;
  #settingsDraft = null;

  onConnect() {
    adminStore.addEventListener('change', () => {
      if (!this.#settingsDraft && adminStore.notificationSettings) {
        this.#settingsDraft = structuredClone(adminStore.notificationSettings);
      }
      this.requestRender();
    }, { signal: this.signal });
    if (adminStore.notificationSettings) {
      this.#settingsDraft = structuredClone(adminStore.notificationSettings);
    }
  }

  template() {
    const c = ADMIN_COPY.notifications;
    const list = this.#unreadOnly
      ? adminStore.notifications.filter((n) => !n.read_at)
      : adminStore.notifications;
    const s = this.#settingsDraft || adminStore.notificationSettings;

    return html`
      <div class="bar">
        <yukilog-tabs value="${this.#tab}"></yukilog-tabs>
        ${this.#tab === 'inbox'
          ? html`<div class="ops">
              <yukilog-toggle label="${c.unreadOnly}" ${this.#unreadOnly ? 'checked' : ''} data-role="unread"></yukilog-toggle>
              <yukilog-button size="sm" data-act="read-all">${c.markAllRead}</yukilog-button>
            </div>`
          : ''}
      </div>

      ${this.#tab === 'inbox'
        ? list.length
          ? html`<div class="list">
              ${list.map(
                (item) => html`
                  <yukilog-card padding="md">
                    <div class="row">
                      <div>
                        <div class="ops">
                          <strong>${item.title}</strong>
                          ${item.read_at ? html`<yukilog-badge>已读</yukilog-badge>` : html`<yukilog-badge tone="primary">未读</yukilog-badge>`}
                          <yukilog-badge>${COMMON_COPY.status[item.email_status] || item.email_status}</yukilog-badge>
                          <span class="msg">${formatDate(item.updated_at, { withTime: true })}</span>
                        </div>
                        <p class="msg">${item.message}${item.email_last_error ? ` · 错误：${item.email_last_error}` : ''}</p>
                      </div>
                      <div class="ops">
                        ${!item.read_at ? html`<yukilog-button size="sm" data-read="${item.id}">${c.markRead}</yukilog-button>` : ''}
                        ${['failed', 'cancelled', 'uncertain'].includes(item.email_status)
                          ? html`<yukilog-button size="sm" data-retry="${item.id}">${c.retryEmail}</yukilog-button>`
                          : ''}
                        ${['pending', 'failed'].includes(item.email_status)
                          ? html`<yukilog-button size="sm" tone="danger" data-cancel="${item.id}">${c.cancelEmail}</yukilog-button>`
                          : ''}
                      </div>
                    </div>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`
        : s
          ? html`<yukilog-panel title="${c.tabSettings}">
              <div class="form-stack">
                <yukilog-input label="${c.fieldEmail}" type="email" data-sf="email" value="${s.notification_email || ''}"></yukilog-input>
                <yukilog-toggle label="${c.fieldEnabled}" data-sf="enabled" ${s.email_notifications_enabled ? 'checked' : ''}></yukilog-toggle>
                <yukilog-select label="${c.fieldFrequency}" data-sf="frequency"></yukilog-select>
                <yukilog-checkbox label="${c.fieldOnComments}" data-sf="comments" ${s.notify_on_comments ? 'checked' : ''}></yukilog-checkbox>
                <yukilog-checkbox label="${c.fieldOnFriends}" data-sf="friends" ${s.notify_on_friend_links ? 'checked' : ''}></yukilog-checkbox>
                <yukilog-checkbox label="${c.fieldOnLikes}" data-sf="likes" ${s.notify_on_likes ? 'checked' : ''}></yukilog-checkbox>
                <div><yukilog-button tone="primary" data-act="save-settings">${COMMON_COPY.actions.save}</yukilog-button></div>
              </div>
            </yukilog-panel>`
          : html`<yukilog-skeleton lines="4"></yukilog-skeleton>`}
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.notifications;
    const tabs = this.$('yukilog-tabs');
    if (tabs) {
      tabs.items = [
        { value: 'inbox', label: c.tabInbox, count: adminStore.unreadNotifications },
        { value: 'settings', label: c.tabSettings },
      ];
      tabs.value = this.#tab;
      tabs.addEventListener('change', (e) => { this.#tab = e.detail.value; this.requestRender(); }, { signal: this.signal });
    }
    this.$('[data-role="unread"]')?.addEventListener('change', (e) => { this.#unreadOnly = e.detail.checked; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="read-all"]')?.addEventListener('click', () => void adminStore.run(async () => { await adminApi.markAllNotificationsRead(); await adminStore.refreshAll(); }, '全部标为已读'), { signal: this.signal });

    for (const btn of this.$$('[data-read]')) {
      btn.addEventListener('click', () => void adminStore.run(async () => { await adminApi.markNotificationRead(btn.dataset.read); await adminStore.refreshAll(); }), { signal: this.signal });
    }
    for (const btn of this.$$('[data-retry]')) {
      btn.addEventListener('click', () => void adminStore.run(async () => { await adminApi.retryNotificationEmail(btn.dataset.retry); await adminStore.refreshAll(); }, '已重新排队发信'), { signal: this.signal });
    }
    for (const btn of this.$$('[data-cancel]')) {
      btn.addEventListener('click', () => void adminStore.run(async () => { await adminApi.cancelNotificationEmail(btn.dataset.cancel); await adminStore.refreshAll(); }, '已取消发信'), { signal: this.signal });
    }

    const s = this.#settingsDraft;
    if (s && this.#tab === 'settings') {
      const freqSel = this.$('[data-sf="frequency"]');
      if (freqSel) {
        freqSel.options = [
          { value: 'immediate', label: c.freqImmediate },
          { value: 'hourly', label: c.freqHourly },
          { value: 'daily', label: c.freqDaily },
        ];
        freqSel.value = s.notification_frequency;
        freqSel.addEventListener('change', (e) => { s.notification_frequency = e.detail.value; }, { signal: this.signal });
      }
      this.$('[data-sf="email"]')?.addEventListener('input', (e) => { s.notification_email = e.detail.value || null; }, { signal: this.signal });
      this.$('[data-sf="enabled"]')?.addEventListener('change', (e) => { s.email_notifications_enabled = e.detail.checked; }, { signal: this.signal });
      this.$('[data-sf="comments"]')?.addEventListener('change', (e) => { s.notify_on_comments = e.detail.checked; }, { signal: this.signal });
      this.$('[data-sf="friends"]')?.addEventListener('change', (e) => { s.notify_on_friend_links = e.detail.checked; }, { signal: this.signal });
      this.$('[data-sf="likes"]')?.addEventListener('change', (e) => { s.notify_on_likes = e.detail.checked; }, { signal: this.signal });
      this.$('[data-act="save-settings"]')?.addEventListener(
        'click',
        () => void adminStore.run(async () => {
          const updated = await adminApi.putNotificationSettings(s);
          this.#settingsDraft = structuredClone(updated);
          await adminStore.refreshAll();
        }, COMMON_COPY.status.saved),
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-notifications', YukilogAdminNotifications);
