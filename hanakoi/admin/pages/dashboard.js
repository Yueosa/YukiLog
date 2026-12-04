/** 管理端概览页面：<yukilog-admin-dashboard> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-5); }
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(168px, 1fr));
  gap: var(--yk-space-4);
}
.stat-label { font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); font-weight: 600; }
.stat-val { font-size: var(--yk-text-2xl); font-weight: 800; margin: 6px 0 2px; font-family: var(--yk-font-mono); }
.stat-sub { font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.alerts { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); }
.grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--yk-space-4);
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--yk-space-4);
}
.rank-list { display: flex; flex-direction: column; gap: var(--yk-space-2); }
.rank-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  padding: 6px 0;
  border-bottom: 1px dashed var(--yk-color-border);
  font-size: var(--yk-text-sm);
}
.rank-row:last-child { border-bottom: 0; }
.rank-no {
  font-family: var(--yk-font-mono);
  font-size: var(--yk-text-xs);
  color: var(--yk-color-secondary-strong);
  font-weight: 700;
  margin-right: 6px;
}
.rank-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rank-val { font-family: var(--yk-font-mono); font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); flex: none; }
.item-meta { font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); margin-top: 2px; }
@media (max-width: 1080px) {
  .grid-3, .grid-2 { grid-template-columns: 1fr; }
}
`;

export class YukilogAdminDashboard extends YukilogElement {
  static styles = [STYLES];

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  template() {
    const ov = adminStore.overview;
    if (!ov) return html`<yukilog-skeleton lines="5" height="28"></yukilog-skeleton>`;
    const c = ADMIN_COPY.dashboard;
    const { counts, totals } = ov;

    const cards = [
      { label: c.statViews, val: totals.views, sub: '全部文章累计' },
      { label: c.statLikes, val: totals.likes, sub: '文章 + 动态' },
      { label: c.statArticles, val: counts.articles, sub: `${counts.articles_published} 篇已发布` },
      { label: c.statDynamics, val: counts.dynamics, sub: '时间线动态' },
      { label: c.statMedia, val: counts.media, sub: '本地媒体资产' },
      { label: c.statSubscribers, val: counts.subscribers_active, sub: '活跃订阅者' },
    ];

    return html`
      <div class="stats">
        ${cards.map(
          (card) => html`
            <yukilog-card padding="md">
              <div class="stat-label">${card.label}</div>
              <div class="stat-val">${card.val}</div>
              <div class="stat-sub">${card.sub}</div>
            </yukilog-card>
          `,
        )}
      </div>

      ${counts.comments_pending || counts.deliveries_failed || counts.notifications_unread
        ? html`<div class="alerts">
            ${counts.comments_pending
              ? html`<yukilog-button size="sm" pill data-nav="#/comments">${c.pendingComments(counts.comments_pending)} →</yukilog-button>`
              : ''}
            ${counts.deliveries_failed
              ? html`<yukilog-button size="sm" pill data-nav="#/subscriptions">${c.failedDeliveries(counts.deliveries_failed)} →</yukilog-button>`
              : ''}
            ${counts.notifications_unread
              ? html`<yukilog-button size="sm" pill data-nav="#/notifications">${c.unreadNotifications(counts.notifications_unread)} →</yukilog-button>`
              : ''}
          </div>`
        : ''}

      <div class="grid-3">
        <yukilog-panel title="${c.topViewed}">
          ${ov.top_viewed.length
            ? html`<div class="rank-list">
                ${ov.top_viewed.map(
                  (item, i) => html`
                    <div class="rank-row">
                      <span class="rank-title"><span class="rank-no">${String(i + 1).padStart(2, '0')}</span>${item.title}</span>
                      <span class="rank-val">${item.value} 次</span>
                    </div>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
        </yukilog-panel>

        <yukilog-panel title="${c.topLikedArticles}">
          ${ov.top_liked_articles.length
            ? html`<div class="rank-list">
                ${ov.top_liked_articles.map(
                  (item, i) => html`
                    <div class="rank-row">
                      <span class="rank-title"><span class="rank-no">${String(i + 1).padStart(2, '0')}</span>${item.title}</span>
                      <span class="rank-val">${item.value} ♥</span>
                    </div>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
        </yukilog-panel>

        <yukilog-panel title="${c.topLikedDynamics}">
          ${ov.top_liked_dynamics.length
            ? html`<div class="rank-list">
                ${ov.top_liked_dynamics.map(
                  (item, i) => html`
                    <div class="rank-row">
                      <span class="rank-title"><span class="rank-no">${String(i + 1).padStart(2, '0')}</span>${item.excerpt}</span>
                      <span class="rank-val">${item.like_count} ♥</span>
                    </div>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
        </yukilog-panel>
      </div>

      <div class="grid-2">
        <yukilog-panel title="${c.recentComments}">
          ${ov.recent_comments.length
            ? html`<div class="rank-list">
                ${ov.recent_comments.map(
                  (item) => html`
                    <div class="rank-row">
                      <div style="min-width:0">
                        <div class="rank-title"><strong>${item.display_name}</strong>：${item.excerpt}</div>
                        <div class="item-meta">《${item.target_title}》 · ${formatDate(item.created_at)}</div>
                      </div>
                      <yukilog-badge tone="${item.status === 'visible' ? 'success' : item.status === 'pending' ? 'warn' : 'default'}">
                        ${COMMON_COPY.status[item.status] || item.status}
                      </yukilog-badge>
                    </div>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
        </yukilog-panel>

        <yukilog-panel title="${c.recentNotifications}">
          ${ov.recent_notifications.length
            ? html`<div class="rank-list">
                ${ov.recent_notifications.map(
                  (item) => html`
                    <div class="rank-row">
                      <div style="min-width:0">
                        <div class="rank-title">${item.title}</div>
                        <div class="item-meta">${item.message} · ${formatDate(item.updated_at)}</div>
                      </div>
                      ${item.read_at
                        ? html`<yukilog-badge>已读</yukilog-badge>`
                        : html`<yukilog-badge tone="primary">未读</yukilog-badge>`}
                    </div>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
        </yukilog-panel>
      </div>
    `;
  }

  onRendered() {
    for (const btn of this.$$('[data-nav]')) {
      btn.addEventListener('click', () => navigateHash(btn.dataset.nav), { signal: this.signal });
    }
  }
}

defineElement('yukilog-admin-dashboard', YukilogAdminDashboard);
