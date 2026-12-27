/** 管理端概览页面：<yukilog-admin-dashboard>（工作室欢迎条 + 可交互 6 宫格 KPI + 2×2 黄金内容画布） */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminStore } from '../state/store.js';

const sheet = await loadStyleSheet(new URL('./dashboard.css', import.meta.url));

function greetingText() {
  const h = new Date().getHours();
  const c = ADMIN_COPY.dashboard;
  if (h < 5) return c.greetingLate;
  if (h < 11) return c.greetingMorning;
  if (h < 14) return c.greetingNoon;
  if (h < 18) return c.greetingAfternoon;
  return c.greetingEvening;
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('zh-CN');
}

export class YukilogAdminDashboard extends YukilogElement {
  static styles = [sheet];

  #rankMode = 'views';
  #animatedOnce = false;

  onConnect() {
    adminStore.addEventListener(
      'change',
      (e) => {
        const kind = e?.detail?.kind;
        if (kind === 'busy') return;
        if (kind === 'sse-sync') {
          const scopes = e?.detail?.scopes || [];
          if (!scopes.includes('overview')) return;
        }
        this.requestRender();
      },
      { signal: this.signal },
    );
  }

  #renderArticleRankList() {
    const host = this.$('#article-rank-list');
    const ov = adminStore.overview;
    if (!host || !ov) return;

    const c = ADMIN_COPY.dashboard;
    const isViews = this.#rankMode === 'views';
    const list = isViews ? ov.top_viewed : ov.top_liked_articles;
    if (!list.length) {
      renderInto(host, html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`);
      return;
    }

    const maxVal = Math.max(1, ...list.map((item) => Number(item.value) || 0));
    renderInto(
      host,
      html`
        <div class="rank-list">
          ${list.map((item, i) => {
            const pct = Math.max(4, Math.round(((Number(item.value) || 0) / maxVal) * 100));
            return html`
              <a
                class="rank-row ${isViews ? 'is-sky' : 'is-rose'}"
                href="#/articles/${item.id}"
                style="--bar: ${pct}%"
              >
                <span class="rank-no ${i < 3 ? 'is-top' : ''}">${String(i + 1).padStart(2, '0')}</span>
                <span class="rank-title">${item.title}</span>
                <span class="rank-hint">${c.editHint}</span>
                <span class="rank-val">${isViews ? `${fmtNum(item.value)} ${c.unitViews}` : `${fmtNum(item.value)} ♥`}</span>
                <span class="rank-meter" aria-hidden="true"></span>
              </a>
            `;
          })}
        </div>
      `,
    );
  }

  template() {
    const ov = adminStore.overview;
    if (!ov) {
      return html`
        <div class="dash-loading">
          <yukilog-skeleton lines="6" height="28"></yukilog-skeleton>
        </div>
      `;
    }

    const c = ADMIN_COPY.dashboard;
    const { counts, totals } = ov;
    const owner = adminStore.admin?.display_name || adminStore.publicSite?.ownerName || ADMIN_COPY.brand;
    const maxDynLikes = Math.max(1, ...ov.top_liked_dynamics.map((item) => Number(item.like_count) || 0));

    const kpis = [
      { label: c.statViews, val: fmtNum(totals.views), sub: c.statViewsSub, icon: 'eye', tone: 'sky', nav: '#/articles?sort=views_desc' },
      { label: c.statLikes, val: fmtNum(totals.likes), sub: c.statLikesSub, icon: 'heart', tone: 'rose', nav: '#/articles?sort=likes_desc' },
      { label: c.statArticles, val: fmtNum(counts.articles), sub: c.statArticlesSub(counts.articles_published), icon: 'article', tone: 'sky', nav: '#/articles' },
      { label: c.statDynamics, val: fmtNum(counts.dynamics), sub: c.statDynamicsSub, icon: 'dynamic', tone: 'rose', nav: '#/dynamics' },
      { label: c.statMedia, val: fmtNum(counts.media), sub: c.statMediaSub, icon: 'media', tone: 'neutral', nav: '#/media' },
      { label: c.statSubscribers, val: fmtNum(counts.subscribers_active), sub: c.statSubscribersSub, icon: 'mail', tone: 'neutral', nav: '#/subscriptions' },
    ];

    const pendingFriends =
      typeof counts.friends_pending === 'number'
        ? counts.friends_pending
        : typeof counts.pending_friends === 'number'
          ? counts.pending_friends
          : typeof ov.pending_friends === 'number'
            ? ov.pending_friends
            : (adminStore.friends || []).filter((f) => !f.is_visible && !f.auto_hidden && Boolean(f.application_email)).length;

    const hasAlerts = Boolean(
      counts.comments_pending ||
        pendingFriends ||
        counts.deliveries_failed ||
        counts.notifications_unread,
    );

    return html`
      <section class="studio-banner">
        <div class="studio-greet">
          <h1>${greetingText()}，<span>${owner}</span></h1>
          <p class="studio-summary">${c.summary(counts.articles, counts.articles_published, counts.dynamics, fmtNum(totals.views))}</p>
          ${hasAlerts
            ? html`<div class="studio-alerts">
                ${counts.comments_pending
                  ? html`<button class="alert-chip is-warn" type="button" data-nav="#/comments?status=pending">
                      <span class="alert-dot" aria-hidden="true"></span>
                      <span>${c.pendingComments(counts.comments_pending)}</span>
                      <yukilog-icon name="chevron-right" size="13"></yukilog-icon>
                    </button>`
                  : ''}
                ${pendingFriends
                  ? html`<button class="alert-chip is-warn" type="button" data-nav="#/friends?status=pending">
                      <span class="alert-dot" aria-hidden="true"></span>
                      <span>${c.pendingFriends(pendingFriends)}</span>
                      <yukilog-icon name="chevron-right" size="13"></yukilog-icon>
                    </button>`
                  : ''}
                ${counts.deliveries_failed
                  ? html`<button class="alert-chip is-danger" type="button" data-nav="#/subscriptions?tab=deliveries&status=problem">
                      <span class="alert-dot" aria-hidden="true"></span>
                      <span>${c.failedDeliveries(counts.deliveries_failed)}</span>
                      <yukilog-icon name="chevron-right" size="13"></yukilog-icon>
                    </button>`
                  : ''}
                ${counts.notifications_unread
                  ? html`<button class="alert-chip is-rose" type="button" data-nav="#/notifications?unread=1">
                      <span class="alert-dot" aria-hidden="true"></span>
                      <span>${c.unreadNotifications(counts.notifications_unread)}</span>
                      <yukilog-icon name="chevron-right" size="13"></yukilog-icon>
                    </button>`
                  : ''}
              </div>`
            : ''}
        </div>

        <div class="studio-actions">
          <yukilog-button tone="ink" pill data-nav="#/articles/new">
            <yukilog-icon name="plus" size="15"></yukilog-icon>
            ${c.quickNewArticle}
          </yukilog-button>
          <yukilog-button tone="secondary" pill data-nav="#/dynamics/new">
            <yukilog-icon name="dynamic" size="15"></yukilog-icon>
            ${c.quickNewDynamic}
          </yukilog-button>
        </div>
      </section>

      <section class="kpi-grid">
        ${kpis.map(
          (card) => html`
            <button class="kpi-card tone-${card.tone}" type="button" data-nav="${card.nav}">
              <div class="kpi-head">
                <span class="kpi-label">${card.label}</span>
                <span class="kpi-icon"><yukilog-icon name="${card.icon}" size="15"></yukilog-icon></span>
              </div>
              <div class="kpi-val">${card.val}</div>
              <div class="kpi-foot">
                <span class="kpi-sub">${card.sub}</span>
                <span class="kpi-arrow" aria-hidden="true"><yukilog-icon name="chevron-right" size="13"></yukilog-icon></span>
              </div>
            </button>
          `,
        )}
      </section>

      <section class="dash-grid">
        <article class="dash-card">
          <header class="card-head">
            <div class="card-title-wrap">
              <h2>${c.topArticles}</h2>
            </div>
            <yukilog-segmented id="article-rank-seg" value="${this.#rankMode}" memory-key="admin:dash-rank"></yukilog-segmented>
          </header>
          <div class="card-body" id="article-rank-list"></div>
        </article>

        <article class="dash-card">
          <header class="card-head">
            <div class="card-title-wrap">
              <h2>${c.recentNotifications}</h2>
              ${counts.notifications_unread ? html`<span class="head-count is-rose">${counts.notifications_unread}</span>` : ''}
            </div>
            <a class="card-more" href="#/notifications">
              <span>${c.viewAll}</span>
              <yukilog-icon name="chevron-right" size="14"></yukilog-icon>
            </a>
          </header>
          <div class="card-body">
            ${ov.recent_notifications.length
              ? html`<div class="feed-list">
                  ${ov.recent_notifications.map(
                    (item) => html`
                      <a class="feed-row ${item.read_at ? '' : 'is-unread'}" href="${item.read_at ? '#/notifications' : '#/notifications?unread=1'}">
                        <div class="feed-main">
                          <div class="feed-title">${item.title}</div>
                          <div class="feed-meta">${item.message} · ${formatDate(item.updated_at)}</div>
                        </div>
                        ${item.read_at
                          ? html`<yukilog-badge>${c.readTag}</yukilog-badge>`
                          : html`<yukilog-badge tone="secondary">${c.unreadTag}</yukilog-badge>`}
                      </a>
                    `,
                  )}
                </div>`
              : html`<yukilog-empty text="${c.emptyNotificationsHint}"></yukilog-empty>`}
          </div>
        </article>

        <article class="dash-card">
          <header class="card-head">
            <div class="card-title-wrap">
              <h2>${c.topLikedDynamics}</h2>
            </div>
            <a class="card-more" href="#/dynamics">
              <span>${c.manage}</span>
              <yukilog-icon name="chevron-right" size="14"></yukilog-icon>
            </a>
          </header>
          <div class="card-body">
            ${ov.top_liked_dynamics.length
              ? html`<div class="rank-list">
                  ${ov.top_liked_dynamics.map((item, i) => {
                    const pct = Math.max(4, Math.round(((Number(item.like_count) || 0) / maxDynLikes) * 100));
                    return html`
                      <a class="rank-row is-rose" href="#/dynamics/${item.id}" style="--bar: ${pct}%">
                        <span class="rank-no ${i < 3 ? 'is-top' : ''}">${String(i + 1).padStart(2, '0')}</span>
                        <span class="rank-title">${item.excerpt}</span>
                        <span class="rank-hint">${c.editHint}</span>
                        <span class="rank-val">${fmtNum(item.like_count)} ♥</span>
                        <span class="rank-meter" aria-hidden="true"></span>
                      </a>
                    `;
                  })}
                </div>`
              : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
          </div>
        </article>

        <article class="dash-card">
          <header class="card-head">
            <div class="card-title-wrap">
              <h2>${c.recentComments}</h2>
              ${counts.comments_pending ? html`<span class="head-count is-warn">${counts.comments_pending}</span>` : ''}
            </div>
            <a class="card-more" href="#/comments">
              <span>${c.manage}</span>
              <yukilog-icon name="chevron-right" size="14"></yukilog-icon>
            </a>
          </header>
          <div class="card-body">
            ${ov.recent_comments.length
              ? html`<div class="feed-list">
                  ${ov.recent_comments.map(
                    (item) => html`
                      <a class="feed-row" href="${item.status === 'pending' ? '#/comments?status=pending' : '#/comments'}">
                        <span class="comment-initial" aria-hidden="true">${String(item.display_name || '?').slice(0, 1)}</span>
                        <div class="feed-main">
                          <div class="feed-title"><strong>${item.display_name}</strong>：${item.excerpt}</div>
                          <div class="feed-meta">《${item.target_title}》 · ${formatDate(item.created_at)}</div>
                        </div>
                        <yukilog-badge tone="${item.status === 'visible' ? 'success' : item.status === 'pending' ? 'warn' : 'default'}">
                          ${COMMON_COPY.status[item.status] || item.status}
                        </yukilog-badge>
                      </a>
                    `,
                  )}
                </div>`
              : html`<yukilog-empty text="${c.emptyCommentsHint}"></yukilog-empty>`}
          </div>
        </article>
      </section>
    `;
  }

  onRendered() {
    for (const el of this.$$('[data-nav]')) {
      el.addEventListener('click', () => navigateHash(el.dataset.nav), { signal: this.signal });
    }

    const seg = this.$('#article-rank-seg');
    if (seg) {
      const c = ADMIN_COPY.dashboard;
      seg.options = [
        { value: 'views', label: c.tabMostViewed },
        { value: 'likes', label: c.tabMostLiked },
      ];
      seg.value = this.#rankMode;
      seg.addEventListener(
        'change',
        (event) => {
          const next = event.detail?.value;
          if (!next || next === this.#rankMode) return;
          this.#rankMode = next;
          this.#renderArticleRankList();
        },
        { signal: this.signal },
      );
      this.#renderArticleRankList();
    }

    if (!this.#animatedOnce && adminStore.overview) {
      this.#animatedOnce = true;
      animateStagger(this.$$('.kpi-card'), { stagger: 32, distance: 12, duration: 300 });
    }
  }
}

defineElement('yukilog-admin-dashboard', YukilogAdminDashboard);
