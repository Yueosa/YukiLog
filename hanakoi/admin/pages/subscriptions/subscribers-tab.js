/**
 * 订阅与推送管理 Tab 1：订阅者展柜与筛选控制器（subscribers-tab.js）。
 * - 消费 L1 共享原语 <yukilog-filter-bar>、<yukilog-chip>、<yukilog-button>；
 * - 导出邮箱拆分与 QQ 头像渲染工具供批次收件人抽屉复用。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { resolveCommentAvatarCandidates } from '../../../shared/core/comment-avatar.js';
import { formatDate } from '../../../shared/core/format.js';
import { animateStagger } from '../../../shared/core/motion.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { adminApi } from '../../api/client.js';
import { observePageFit } from '../../widgets/page-fit.js';
import { adminStore } from '../../state/store.js';

export const VALID_SUB_STATUS = new Set(['all', 'active', 'pending', 'unsubscribed']);
export const VALID_SUB_CHANNELS = new Set(['all', 'articles', 'series', 'dynamics']);

export function splitEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return { local: s || '?', domain: '' };
  return { local: s.slice(0, at), domain: s.slice(at) };
}

const emailAvatarCache = new Map();

function qqNumberFromEmail(email) {
  const m = String(email || '').trim().match(/^([1-9]\d{4,10})@qq\.com$/i);
  return m ? m[1] : '';
}

function avatarUrlsForEmail(email) {
  const qq = qqNumberFromEmail(email);
  if (!qq) return { thumb: '', full: '' };
  return {
    thumb: `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100`,
    full: `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=640`,
  };
}

export function renderEmailAvatar(email, size = 'md') {
  const { thumb, full } = avatarUrlsForEmail(email);
  const { local } = splitEmail(email);
  const px = size === 'sm' ? '32' : '46';
  const cleanEmail = String(email || '').trim().toLowerCase();
  return html`
    <yukilog-avatar
      class="email-avatar"
      data-email-avatar="${cleanEmail}"
      name="${local || '?'}"
      src="${thumb}"
      size="${px}"
      zoomable
      zoom-src="${full}"
      alt="${email || ''}"
    ></yukilog-avatar>
  `;
}

export function hydrateEmailAvatars(scope) {
  if (!scope) return;
  for (const el of scope.querySelectorAll('yukilog-avatar[data-email-avatar]')) {
    const email = (el.dataset.emailAvatar || '').trim();
    if (!email || !email.includes('@')) continue;
    let promise = emailAvatarCache.get(email);
    if (!promise) {
      promise = resolveCommentAvatarCandidates({ email }).catch(() => []);
      emailAvatarCache.set(email, promise);
    }
    void promise.then((urls) => {
      if (!el.isConnected || el.dataset.emailAvatar !== email || !urls.length) return;
      el.urls = urls;
    });
  }
}

function subStatusLabel(status) {
  const c = ADMIN_COPY.subscriptions;
  if (status === 'active') return c.subStatusActive;
  if (status === 'pending') return c.subStatusPending;
  if (status === 'unsubscribed') return c.subStatusUnsub;
  return COMMON_COPY.status[status] || status;
}

export function renderSubscribersPane({ active, status }) {
  const c = ADMIN_COPY.subscriptions;
  return html`
    <section class="tab-pane ${active ? '' : 'is-hidden'}" id="sub-pane">
      <yukilog-filter-bar compact>
        <yukilog-segmented
          id="sub-status"
          value="${status}"
          memory-key="admin:sub-status"
        ></yukilog-segmented>
        <yukilog-select
          slot="end"
          class="filter-sel"
          id="sub-channel"
          align="right"
          placeholder="${c.channelAll}"
        ></yukilog-select>
      </yukilog-filter-bar>
      <div class="pane-stage" id="sub-grid-host"></div>
      <footer class="showcase-foot" id="sub-foot-host"></footer>
    </section>
  `;
}

export function createSubscribersTabController({
  root,
  isActiveTab,
  isSwitchingTab,
  onSyncHash,
  onViewDeliveries,
}) {
  let status = 'all';
  let channel = 'all';
  let query = '';
  let page = 1;
  let pageSize = 8;
  let fit = null;
  let fitReady = false;
  let totalPages = 1;
  let pinnedPage = 0;

  function applyState(next, { pinPage = false } = {}) {
    const changed =
      next.status !== status ||
      next.channel !== channel ||
      next.query !== query ||
      next.page !== page;
    status = next.status;
    channel = next.channel;
    query = next.query;
    page = next.page;
    pinnedPage = pinPage && next.page > 1 ? next.page : 0;
    return changed;
  }

  function syncControls() {
    const c = ADMIN_COPY.subscriptions;
    const all = adminStore.subscribers;

    const seg = root.$('#sub-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.subStatusAll, count: all.length },
        { value: 'active', label: c.subStatusActive, count: all.filter((s) => s.status === 'active').length },
        { value: 'pending', label: c.subStatusPending, count: all.filter((s) => s.status === 'pending').length },
        { value: 'unsubscribed', label: c.subStatusUnsub, count: all.filter((s) => s.status === 'unsubscribed').length },
      ];
      seg.value = status;
    }

    const chanSel = root.$('#sub-channel');
    if (chanSel) {
      chanSel.options = [
        { value: 'all', label: c.channelAll, meta: String(all.length) },
        { value: 'articles', label: c.channelArticles, meta: String(all.filter((s) => s.subscribe_articles).length) },
        { value: 'series', label: c.channelSeries, meta: String(all.filter((s) => s.subscribe_series).length) },
        { value: 'dynamics', label: c.channelDynamics, meta: String(all.filter((s) => s.subscribe_dynamics).length) },
      ];
      chanSel.value = channel;
    }
  }

  async function confirmDelete(id, email) {
    const c = ADMIN_COPY.subscriptions;
    const ok = await confirmModal({
      title: c.deleteTitle,
      message: c.deleteSubscriberConfirm(email),
      confirmText: COMMON_COPY.actions.delete,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!ok) return;
    void adminStore.runQuiet(async () => {
      await adminApi.deleteSubscriber(id);
      adminStore.removeSubscriber(id);
    }, COMMON_COPY.status.deleted);
  }

  function goPage(next) {
    pinnedPage = 0;
    const clamped = Math.max(1, Math.min(totalPages, next));
    if (clamped === page) return;
    const dir = clamped > page ? 1 : -1;
    page = clamped;
    onSyncHash?.();
    render(dir, true);
  }

  function render(direction = 0, animate = true) {
    const host = root.$('#sub-grid-host');
    const footHost = root.$('#sub-foot-host');
    if (!host || !footHost) return;

    const c = ADMIN_COPY.subscriptions;
    const q = query.trim().toLowerCase();
    const filtered = adminStore.subscribers.filter((sub) => {
      if (status !== 'all' && sub.status !== status) return false;
      if (channel === 'articles' && !sub.subscribe_articles) return false;
      if (channel === 'series' && !sub.subscribe_series) return false;
      if (channel === 'dynamics' && !sub.subscribe_dynamics) return false;
      if (q && !String(sub.email || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const total = filtered.length;
    totalPages = Math.max(1, Math.ceil(total / pageSize));
    const prevPage = page;
    if (page > totalPages) page = totalPages;
    if (fitReady && !pinnedPage && isActiveTab() && page !== prevPage) {
      onSyncHash?.();
    }

    if (!total) {
      renderInto(
        host,
        html`<yukilog-empty
          class="stage-empty"
          variant="surface"
          text="${q || status !== 'all' || channel !== 'all' ? c.emptyFiltered : COMMON_COPY.status.empty}"
        ></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.subSummary(0, 1, 1)}</span>`);
      return;
    }

    const delCountBySub = new Map();
    for (const del of adminStore.deliveries) {
      if (del.subscriber_id) {
        delCountBySub.set(del.subscriber_id, (delCountBySub.get(del.subscriber_id) || 0) + 1);
      }
    }

    const start = (page - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);

    renderInto(
      host,
      html`
        <div class="sub-grid">
          ${pageItems.map((sub) => {
            const { local, domain } = splitEmail(sub.email);
            const statusTone = sub.status === 'active' ? 'is-pub' : sub.status === 'pending' ? 'is-warn' : 'is-muted';
            const delCount = sub.delivery_count ?? (delCountBySub.get(sub.id) || 0);
            return html`
              <article class="sub-card">
                <div class="sub-top">
                  ${renderEmailAvatar(sub.email, 'md')}

                  <div class="sub-main">
                    <div class="sub-email-row">
                      <span class="sub-email">
                        <strong>${local}</strong><span class="sub-domain">${domain}</span>
                      </span>
                      <span class="s-badge ${statusTone}">${subStatusLabel(sub.status)}</span>
                      ${sub.has_pending_change
                        ? html`<yukilog-badge size="xs" tone="warn">${c.subPendingChangeBadge}</yukilog-badge>`
                        : ''}
                    </div>

                    <div class="sub-channels">
                      ${sub.subscribe_articles
                        ? html`<yukilog-chip
                            size="xs"
                            tone="primary"
                            ${channel === 'articles' ? 'active' : ''}
                            data-pick-chan="articles"
                          >${c.channelArticles}</yukilog-chip>`
                        : ''}
                      ${sub.subscribe_series
                        ? html`<yukilog-chip
                            size="xs"
                            tone="ink"
                            ${channel === 'series' ? 'active' : ''}
                            data-pick-chan="series"
                          >${c.channelSeries}</yukilog-chip>`
                        : ''}
                      ${sub.subscribe_dynamics
                        ? html`<yukilog-chip
                            size="xs"
                            tone="secondary"
                            ${channel === 'dynamics' ? 'active' : ''}
                            data-pick-chan="dynamics"
                          >${c.channelDynamics}</yukilog-chip>`
                        : ''}
                    </div>
                  </div>

                  <yukilog-button
                    icon
                    size="xs"
                    tone="ghost"
                    data-del-sub="${sub.id}"
                    data-email="${sub.email}"
                    data-tip="${COMMON_COPY.actions.delete}"
                    aria-label="${COMMON_COPY.actions.delete}"
                  >
                    <yukilog-icon name="trash" size="14"></yukilog-icon>
                  </yukilog-button>
                </div>

                <footer class="sub-foot">
                  <span class="sub-time">
                    ${sub.confirmed_at
                      ? c.confirmedAt(formatDate(sub.confirmed_at, { withTime: true }))
                      : c.joinedAt(formatDate(sub.created_at, { withTime: true }))}
                  </span>
                  ${delCount > 0
                    ? html`<yukilog-button
                        size="xs"
                        tone="ghost"
                        pill
                        data-view-del-email="${sub.email}"
                        data-tip="${c.viewSubDeliveries}"
                      >
                        <span>${c.sentCount(delCount)}</span>
                        <yukilog-icon name="chevron-right" size="12"></yukilog-icon>
                      </yukilog-button>`
                    : html`<span class="sub-del-none">${c.sentCount(0)}</span>`}
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    hydrateEmailAvatars(host);

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.subSummary(total, page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-subs" page="${page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const chip of host.querySelectorAll('[data-pick-chan]')) {
      chip.addEventListener('click', () => {
        const next = chip.dataset.pickChan || 'all';
        pinnedPage = 0;
        channel = channel === next ? 'all' : next;
        page = 1;
        onSyncHash?.();
        syncControls();
        render(0, true);
      });
    }

    for (const btn of host.querySelectorAll('[data-view-del-email]')) {
      btn.addEventListener('click', () => {
        onViewDeliveries?.(btn.dataset.viewDelEmail || '');
      });
    }

    for (const btn of host.querySelectorAll('[data-del-sub]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delSub || '';
        const email = btn.dataset.email || '';
        if (id) void confirmDelete(id, email);
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.sub-card'), { direction, stagger: 20, distance: 10, duration: 220 });
    }
  }

  function bind(signal) {
    const opts = { signal };
    fitReady = false;
    fit = observePageFit(
      root.$('#sub-grid-host'),
      {
        getColumns: () => (window.innerWidth > 960 ? 2 : 1),
        rowHeight: 142,
        rowGap: 12,
        footReserve: 80,
        minRows: 2,
        min: 4,
        max: 24,
        fallback: 8,
        signal,
      },
      (nextSize) => {
        if (nextSize === pageSize) return;
        if (!fitReady || isSwitchingTab()) {
          pageSize = nextSize;
          return;
        }
        if (pinnedPage > 0) {
          pageSize = nextSize;
          page = pinnedPage;
          pinnedPage = 0;
        } else {
          const anchor = (page - 1) * pageSize;
          pageSize = nextSize;
          page = Math.floor(anchor / nextSize) + 1;
          if (isActiveTab()) onSyncHash?.();
        }
        if (isActiveTab()) render(0, false);
      },
    );

    root.$('#sub-status')?.addEventListener(
      'change',
      (e) => {
        pinnedPage = 0;
        status = e.detail?.value || 'all';
        page = 1;
        onSyncHash?.();
        render(0, true);
      },
      opts,
    );

    root.$('#sub-channel')?.addEventListener(
      'change',
      (e) => {
        pinnedPage = 0;
        channel = e.detail?.value || 'all';
        page = 1;
        onSyncHash?.();
        render(0, true);
      },
      opts,
    );
  }

  return {
    get status() {
      return status;
    },
    get channel() {
      return channel;
    },
    get query() {
      return query;
    },
    get page() {
      return page;
    },
    get totalPages() {
      return totalPages;
    },
    applyState,
    setQuery(val) {
      pinnedPage = 0;
      query = val;
      page = 1;
      onSyncHash?.();
      render(0, false);
    },
    measureAndReady({ clearPinned = false } = {}) {
      fit?.measure();
      fitReady = true;
      if (clearPinned) {
        requestAnimationFrame(() => {
          pinnedPage = 0;
        });
      }
    },
    syncControls,
    goPage,
    render,
    bind,
  };
}
