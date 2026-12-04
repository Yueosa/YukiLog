/** 管理端订阅与投递页：<yukilog-admin-subscriptions> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--yk-space-3); }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); }
.meta { font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); margin-top: 4px; font-family: var(--yk-font-mono); }
.ops { display: flex; gap: var(--yk-space-2); }
`;

export class YukilogAdminSubscriptions extends YukilogElement {
  static styles = [STYLES];

  #tab = 'subscribers';

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  template() {
    const c = ADMIN_COPY.subscriptions;
    return html`
      <yukilog-tabs value="${this.#tab}"></yukilog-tabs>

      ${this.#tab === 'subscribers'
        ? adminStore.subscribers.length
          ? html`<div class="list">
              ${adminStore.subscribers.map(
                (sub) => html`
                  <yukilog-card padding="md">
                    <div class="row">
                      <div>
                        <div class="line">
                          <strong>${sub.email}</strong>
                          <yukilog-badge tone="${sub.status === 'active' ? 'success' : sub.status === 'pending' ? 'warn' : 'default'}">
                            ${COMMON_COPY.status[sub.status] || sub.status}
                          </yukilog-badge>
                          ${sub.subscribe_articles ? html`<yukilog-badge tone="primary">文章</yukilog-badge>` : ''}
                          ${sub.subscribe_dynamics ? html`<yukilog-badge tone="secondary">动态</yukilog-badge>` : ''}
                        </div>
                        <div class="meta">加入于 ${formatDate(sub.created_at, { withTime: true })}</div>
                      </div>
                      <yukilog-button size="sm" tone="danger" data-del-sub="${sub.id}" data-email="${sub.email}">
                        ${COMMON_COPY.actions.delete}
                      </yukilog-button>
                    </div>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`
        : adminStore.deliveries.length
          ? html`<div class="list">
              ${adminStore.deliveries.map(
                (del) => html`
                  <yukilog-card padding="md">
                    <div class="row">
                      <div>
                        <div class="line">
                          <yukilog-badge tone="primary">${del.kind}</yukilog-badge>
                          <yukilog-badge tone="${del.status === 'sent' ? 'success' : del.status === 'failed' ? 'danger' : 'warn'}">
                            ${COMMON_COPY.status[del.status] || del.status}
                          </yukilog-badge>
                          <span class="meta">尝试 ${del.attempt_count} 次 · ${formatDate(del.created_at, { withTime: true })}</span>
                        </div>
                        ${del.last_error ? html`<div class="meta">${del.last_error}</div>` : ''}
                      </div>
                      <div class="ops">
                        ${del.status !== 'sent' && del.status !== 'sending'
                          ? html`<yukilog-button size="sm" data-retry="${del.id}">${c.retry}</yukilog-button>`
                          : ''}
                        ${del.status !== 'sent' && del.status !== 'cancelled'
                          ? html`<yukilog-button size="sm" tone="danger" data-cancel="${del.id}">${c.cancel}</yukilog-button>`
                          : ''}
                      </div>
                    </div>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.subscriptions;
    const tabs = this.$('yukilog-tabs');
    if (tabs) {
      tabs.items = [
        { value: 'subscribers', label: c.tabSubscribers, count: adminStore.subscribers.length },
        { value: 'deliveries', label: c.tabDeliveries, count: adminStore.deliveries.length },
      ];
      tabs.value = this.#tab;
      tabs.addEventListener('change', (e) => { this.#tab = e.detail.value; this.requestRender(); }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-del-sub]')) {
      btn.addEventListener('click', () => {
        if (!confirm(c.deleteSubscriberConfirm(btn.dataset.email))) return;
        void adminStore.run(async () => { await adminApi.deleteSubscriber(btn.dataset.delSub); await adminStore.refreshAll(); }, COMMON_COPY.status.deleted);
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-retry]')) {
      btn.addEventListener('click', () => void adminStore.run(async () => { await adminApi.retryDelivery(btn.dataset.retry); await adminStore.refreshAll(); }, '已重新排队'), { signal: this.signal });
    }
    for (const btn of this.$$('[data-cancel]')) {
      btn.addEventListener('click', () => void adminStore.run(async () => { await adminApi.cancelDelivery(btn.dataset.cancel); await adminStore.refreshAll(); }, '已取消投递'), { signal: this.signal });
    }
  }
}

defineElement('yukilog-admin-subscriptions', YukilogAdminSubscriptions);
