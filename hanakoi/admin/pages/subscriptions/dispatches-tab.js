/**
 * 订阅与推送管理 Tab 2：聚合推送管理器控制器（dispatches-tab.js）。
 * - 消费 L1 共享原语 <yukilog-section-head>、<yukilog-stat-card>、<yukilog-filter-bar>；
 * - 负责服务端真分页、1 秒原地蓄水池倒计时，以及卡片渲染（batch-card.js）与收件人抽屉（batch-drawer.js）联动。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { animateStagger } from '../../../shared/core/motion.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { adminApi } from '../../api/client.js';
import { formatCountdown } from '../../widgets/dispatch-modal.js';
import { observePageFit } from '../../widgets/page-fit.js';
import { createBatchDrawerController } from './batch-drawer.js';
import {
  batchCountdownTarget,
  isContentBatch,
  renderBatchCard,
  runCancelBatch,
  runCancelSingle,
  runRetryBatch,
  runRetrySingle,
  runSendNow,
} from './batch-card.js';

export const VALID_DEL_STATUS = new Set(['all', 'sent', 'pending', 'problem', 'cancelled']);
export const VALID_DEL_CHANNEL = new Set(['all', 'article', 'series', 'dynamic', 'confirm', 'reply']);
export const VALID_DEL_ACTION = new Set(['all', 'created', 'updated']);

const SEARCH_DEBOUNCE_MS = 220;
const DUE_REFRESH_DELAY_MS = 1500;

export function normalizeDelChannel(raw) {
  const normalized = String(raw || '').trim().toLowerCase();
  if (normalized === 'confirmation') return 'confirm';
  return VALID_DEL_CHANNEL.has(normalized) ? normalized : 'all';
}

export function isTransactionalChannel(channel) {
  return channel === 'confirm' || channel === 'reply';
}

export function renderDispatchesPane({ active, status }) {
  const c = ADMIN_COPY.subscriptions;
  return html`
    <section class="tab-pane ${active ? '' : 'is-hidden'}" id="del-pane">
      <div class="dispatch-overview-head">
        <yukilog-section-head compact heading="${c.tabDeliveries}">
          <span slot="meta" class="dispatch-total-meta" id="dispatch-total-meta"></span>
        </yukilog-section-head>
        <div class="channel-kpi-grid" id="del-channel-strip" role="group"></div>
      </div>

      <yukilog-filter-bar compact>
        <yukilog-segmented
          id="del-status"
          value="${status}"
          memory-key="admin:del-status"
        ></yukilog-segmented>
        <yukilog-select
          slot="end"
          class="filter-sel"
          id="del-action"
          align="right"
          placeholder="${c.delActionAll}"
        ></yukilog-select>
      </yukilog-filter-bar>

      <div class="pane-stage" id="del-list-host"></div>
      <footer class="showcase-foot" id="del-foot-host"></footer>
    </section>
  `;
}

export function createDispatchesTabController({
  root,
  isConnected,
  isActiveTab,
  isSwitchingTab,
  onSyncHash,
  onStatsUpdated,
}) {
  let status = 'all';
  let channel = 'all';
  let action = 'all';
  let query = '';
  let page = 1;
  let pageSize = 10;
  let total = 0;
  let totalPages = 1;
  let fit = null;
  let fitReady = false;
  let pinnedPage = 0;
  let lastViewport = { w: 0, h: 0 };

  let dispatches = [];
  let dispatchStats = null;
  let loaded = false;
  let loading = false;
  let errorMsg = '';
  let fetchSeq = 0;
  let statsSeq = 0;
  let searchTimer = 0;

  let countdownTimer = 0;
  let dueRefreshTimer = 0;
  const dueRefreshedKeys = new Set();
  let clockOffsetMs = 0;
  let suppressDeliveryPatch = false;

  const findBatch = (batchKey) => dispatches.find((b) => b.batch_key === batchKey) || null;

  const drawer = createBatchDrawerController({
    root,
    isConnected,
    findBatch,
    setSuppressDeliveryPatch: (val) => {
      suppressDeliveryPatch = Boolean(val);
    },
    onAfterRecipientMutated: () => {
      void fetchDispatches({ silent: true, animate: false });
    },
  });

  function clearSearchTimer() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = 0;
    }
  }

  function stopCountdownTicker() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = 0;
    }
    if (dueRefreshTimer) {
      clearTimeout(dueRefreshTimer);
      dueRefreshTimer = 0;
    }
  }

  function tickCountdowns() {
    if (!isActiveTab() || !isConnected()) {
      stopCountdownTicker();
      return;
    }
    const c = ADMIN_COPY.subscriptions;
    const nowMs = Date.now() + clockOffsetMs;
    const els = new Map();
    for (const el of root.$$('[data-countdown-for]')) {
      const key = el.dataset.countdownFor;
      if (key) els.set(key, el);
    }

    let anyJustHitDue = false;
    let stillTicking = false;
    for (const batch of dispatches) {
      const target = batchCountdownTarget(batch);
      if (!target) continue;
      const mmss = formatCountdown(target.iso, nowMs);
      if (mmss) stillTicking = true;
      const el = els.get(batch.batch_key);
      if (el) {
        let nextText = '';
        if (target.kind === 'reservoir') {
          nextText = mmss ? c.reservoirBadge(mmss) : c.reservoirDueBadge;
          el.classList.toggle('is-due', !mmss);
        } else if (target.kind === 'queued') {
          nextText = mmss ? c.queueCountdownBadge(mmss) : c.queueAwaitingWorkerBadge;
          if (!mmss) el.setAttribute('data-tip', c.queueAwaitingWorkerTip);
          else el.removeAttribute('data-tip');
        } else {
          nextText = mmss ? c.queueRetryCountdownBadge(mmss) : c.queueAwaitingWorkerBadge;
          if (!mmss) el.setAttribute('data-tip', c.queueAwaitingWorkerTip);
          else el.removeAttribute('data-tip');
        }
        if (el.textContent !== nextText) el.textContent = nextText;
      }
      if (!mmss && !dueRefreshedKeys.has(batch.batch_key)) {
        dueRefreshedKeys.add(batch.batch_key);
        anyJustHitDue = true;
      }
    }

    if (!stillTicking && !dispatches.some((b) => b.in_reservoir)) {
      clearInterval(countdownTimer);
      countdownTimer = 0;
    }

    if (anyJustHitDue && !dueRefreshTimer) {
      dueRefreshTimer = setTimeout(() => {
        dueRefreshTimer = 0;
        if (isConnected() && isActiveTab()) {
          void fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
        }
      }, DUE_REFRESH_DELAY_MS);
    }
  }

  function syncCountdownTicker() {
    const serverNowMs = Date.now() + clockOffsetMs;
    const activeKeys = new Set();
    let hasActiveTimer = false;
    if (isActiveTab()) {
      for (const batch of dispatches) {
        const target = batchCountdownTarget(batch);
        if (!target) continue;
        if (target.kind === 'reservoir' || formatCountdown(target.iso, serverNowMs)) {
          activeKeys.add(batch.batch_key);
          hasActiveTimer = true;
        }
      }
    }

    for (const key of [...dueRefreshedKeys]) {
      if (!activeKeys.has(key)) dueRefreshedKeys.delete(key);
    }

    if (!hasActiveTimer) {
      stopCountdownTicker();
      return;
    }
    if (!countdownTimer) {
      countdownTimer = setInterval(() => tickCountdowns(), 1000);
    }
  }

  async function fetchStatsOnly() {
    const seq = ++statsSeq;
    const seenFetchSeq = fetchSeq;
    try {
      const res = await adminApi.listDispatches({ page: 1, page_size: 1 });
      if (seq !== statsSeq || seenFetchSeq !== fetchSeq || !isConnected()) return;
      if (res?.stats) {
        dispatchStats = res.stats;
        onStatsUpdated?.();
        if (isActiveTab()) syncControls();
      }
    } catch {
      // 仅用于 Tab 徽章计数，静默忽略
    }
  }

  async function fetchDispatches({
    direction = 0,
    animate = true,
    silent = false,
    invalidateRecipients = false,
  } = {}) {
    const seq = ++fetchSeq;
    drawer.prepareInvalidate(invalidateRecipients);

    if (!silent) {
      loading = true;
      errorMsg = '';
      if (!loaded) renderDeliveries(0, false);
      else root.$('#del-list-host')?.classList.add('is-fetching');
    }

    try {
      const res = await adminApi.listDispatches({
        page,
        page_size: pageSize,
        channel,
        action: isTransactionalChannel(channel) ? 'all' : action,
        status,
        q: query,
      });

      if (seq !== fetchSeq || !isConnected()) return;

      const nextTotal = Number(res?.total) || 0;
      const nextTotalPages = Math.max(1, Number(res?.total_pages) || 1);

      if (nextTotal > 0 && page > nextTotalPages) {
        page = nextTotalPages;
        total = nextTotal;
        totalPages = nextTotalPages;
        if (res?.stats) dispatchStats = res.stats;
        onSyncHash?.();
        void fetchDispatches({ direction: 0, animate: false, silent, invalidateRecipients: false });
        return;
      }

      const serverMs = res?.server_now ? Date.parse(res.server_now) : Number.NaN;
      if (!Number.isNaN(serverMs)) clockOffsetMs = serverMs - Date.now();

      dispatches = Array.isArray(res?.items) ? res.items : [];
      total = nextTotal;
      totalPages = nextTotalPages;
      dispatchStats = res?.stats || dispatchStats;
      loaded = true;
      loading = false;
      errorMsg = '';
      root.$('#del-list-host')?.classList.remove('is-fetching');

      onStatsUpdated?.();
      syncControls();
      renderDeliveries(direction, animate);
      syncCountdownTicker();

      if (invalidateRecipients) drawer.refreshStaleExpanded(dispatches);
    } catch (err) {
      if (seq !== fetchSeq || !isConnected()) return;
      loading = false;
      root.$('#del-list-host')?.classList.remove('is-fetching');
      for (const b of root.$$('#del-list-host yukilog-button[loading]')) {
        b.removeAttribute('loading');
      }
      if (!silent) {
        errorMsg = err?.message || COMMON_COPY.status.networkError;
        renderDeliveries(0, false);
      }
    }
  }

  function syncControls() {
    const c = ADMIN_COPY.subscriptions;
    const stats = dispatchStats;
    const byCh = stats?.by_channel;
    const byCa = stats?.by_channel_action;
    const bySt = stats?.by_status;
    const byAct = stats?.by_action;

    const transactional = isTransactionalChannel(channel);
    if (transactional && action !== 'all') action = 'all';

    const metaEl = root.$('#dispatch-total-meta');
    if (metaEl) {
      metaEl.textContent = stats
        ? c.statTotalBatches(stats.total_batches ?? 0, stats.total_deliveries ?? 0)
        : '';
    }

    const stripHost = root.$('#del-channel-strip');
    if (stripHost) {
      const cards = [
        { key: 'all', label: c.delChannelAll, tone: 'default', icon: 'grid-2', total: byCh?.all, sub: '' },
        {
          key: 'article',
          label: c.delChannelArticle,
          tone: 'primary',
          icon: 'article',
          total: byCh?.article,
          sub: byCa ? `${c.statCreatedShort(byCa.article_created ?? 0)} · ${c.statUpdatedShort(byCa.article_updated ?? 0)}` : '',
        },
        {
          key: 'series',
          label: c.delChannelSeries,
          tone: 'primary',
          icon: 'series',
          total: byCh?.series,
          sub: byCa ? `${c.statCreatedShort(byCa.series_created ?? 0)} · ${c.statUpdatedShort(byCa.series_updated ?? 0)}` : '',
        },
        {
          key: 'dynamic',
          label: c.delChannelDynamic,
          tone: 'secondary',
          icon: 'dynamic',
          total: byCh?.dynamic,
          sub: byCa ? `${c.statCreatedShort(byCa.dynamic_created ?? 0)} · ${c.statUpdatedShort(byCa.dynamic_updated ?? 0)}` : '',
        },
        { key: 'confirm', label: c.delChannelConfirm, tone: 'muted', icon: 'mail', total: byCh?.confirm, sub: '' },
        { key: 'reply', label: c.delChannelReply, tone: 'warn', icon: 'comment', total: byCh?.reply, sub: '' },
      ];

      renderInto(
        stripHost,
        html`
          ${cards.map((card) => {
            const active = channel === card.key;
            const valText = card.total !== undefined && card.total !== null ? String(card.total) : '—';
            return html`
              <yukilog-stat-card
                class="channel-kpi-card"
                interactive
                ${active ? 'active' : ''}
                label="${card.label}"
                value="${valText}"
                sub="${card.sub}"
                icon="${card.icon}"
                tone="${card.tone}"
                data-del-channel="${card.key}"
              ></yukilog-stat-card>
            `;
          })}
        `,
      );

      for (const el of stripHost.querySelectorAll('[data-del-channel]')) {
        el.addEventListener('click', () => {
          const next = el.dataset.delChannel || 'all';
          if (next === channel) return;
          pinnedPage = 0;
          channel = next;
          if (isTransactionalChannel(next)) action = 'all';
          page = 1;
          drawer.clearExpanded();
          onSyncHash?.();
          syncControls();
          void fetchDispatches({ animate: true });
        });
      }
    }

    const seg = root.$('#del-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.delStatusAll, count: bySt ? bySt.all : undefined },
        { value: 'sent', label: c.delStatusSent, count: bySt ? bySt.sent : undefined },
        { value: 'pending', label: c.delStatusPending, count: bySt ? bySt.pending : undefined },
        { value: 'problem', label: c.delStatusProblem, count: bySt ? bySt.problem : undefined },
        { value: 'cancelled', label: c.delStatusCancelled, count: bySt ? bySt.cancelled : undefined },
      ];
      seg.value = status;
    }

    const actionSel = root.$('#del-action');
    if (actionSel) {
      actionSel.options = [
        { value: 'all', label: c.delActionAll, meta: byAct ? String(byAct.all ?? 0) : '' },
        { value: 'created', label: c.delActionCreated, meta: byAct ? String(byAct.created ?? 0) : '' },
        { value: 'updated', label: c.delActionUpdated, meta: byAct ? String(byAct.updated ?? 0) : '' },
      ];
      actionSel.value = action;
      actionSel.toggleAttribute('disabled', transactional);
      actionSel.classList.toggle('is-hidden', transactional);
    }
  }

  function bindBatchEvents(host) {
    const actions = [
      ['send-now', runSendNow],
      ['cancel-batch', runCancelBatch],
      ['retry-batch', runRetryBatch],
      ['retry-single', runRetrySingle],
      ['cancel-single', runCancelSingle],
    ];
    for (const [act, handler] of actions) {
      for (const btn of host.querySelectorAll(`[data-act="${act}"]`)) {
        btn.addEventListener('click', () => {
          const batch = findBatch(btn.dataset.batchKey);
          if (batch) void handler(batch, btn);
        });
      }
    }

    for (const btn of host.querySelectorAll('[data-act="toggle-drawer"]')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.batchKey;
        if (key) drawer.toggle(key, btn);
      });
    }

    for (const head of host.querySelectorAll('.batch-card.is-expandable .batch-head')) {
      head.addEventListener('click', (e) => {
        if (e.target.closest('a, button, yukilog-button, .batch-ops')) return;
        if (window.getSelection?.()?.toString()) return;
        const btn = head.querySelector('[data-act="toggle-drawer"]');
        const key = btn?.dataset.batchKey;
        if (key && btn) drawer.toggle(key, btn);
      });
    }

    drawer.bindAllExpanded(host);
  }

  function goPage(next) {
    pinnedPage = 0;
    const clamped = Math.max(1, Math.min(totalPages, next));
    if (clamped === page) return;
    const dir = clamped > page ? 1 : -1;
    page = clamped;
    drawer.clearExpanded();
    onSyncHash?.();
    void fetchDispatches({ direction: dir, animate: true });
  }

  function renderDeliveries(direction = 0, animate = true) {
    const host = root.$('#del-list-host');
    const footHost = root.$('#del-foot-host');
    if (!host || !footHost) return;

    const c = ADMIN_COPY.subscriptions;

    if (loading && !loaded) {
      renderInto(host, html`<div class="del-loading"><yukilog-skeleton lines="5" height="76"></yukilog-skeleton></div>`);
      renderInto(footHost, html`<span class="foot-count">${COMMON_COPY.status.loading}</span>`);
      return;
    }

    if (errorMsg && !dispatches.length) {
      renderInto(
        host,
        html`
          <div class="del-error-stage">
            <yukilog-empty class="stage-empty" variant="surface" text="${errorMsg}"></yukilog-empty>
            <yukilog-button size="sm" tone="secondary" data-act="reload-dispatches">
              ${COMMON_COPY.actions.refresh}
            </yukilog-button>
          </div>
        `,
      );
      host.querySelector('[data-act="reload-dispatches"]')?.addEventListener('click', () => {
        void fetchDispatches({ animate: true });
      });
      renderInto(footHost, html`<span class="foot-count">${c.delSummary(0, 1, 1)}</span>`);
      return;
    }

    if (!total || !dispatches.length) {
      const isFiltered = Boolean(query.trim() || status !== 'all' || channel !== 'all' || action !== 'all');
      renderInto(
        host,
        html`<yukilog-empty class="stage-empty" variant="surface" text="${isFiltered ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.delSummary(0, 1, 1)}</span>`);
      return;
    }

    renderInto(
      host,
      html`
        <div class="batch-list">
          ${dispatches.map((batch) =>
            renderBatchCard({
              batch,
              isExpanded: isContentBatch(batch) && drawer.isExpanded(batch.batch_key),
              clockOffsetMs,
              renderDrawerContent: (b) => drawer.renderContent(b),
            }),
          )}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.delSummary(total, page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-deliveries" page="${page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    bindBatchEvents(host);

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.batch-card'), { direction, stagger: 18, distance: 10, duration: 220 });
    }
  }

  function bind(signal) {
    const opts = { signal };
    fitReady = false;
    lastViewport = { w: window.innerWidth, h: window.innerHeight };

    fit = observePageFit(
      root.$('#del-list-host'),
      {
        getColumns: () => 1,
        rowHeight: 88,
        rowGap: 10,
        footReserve: 80,
        minRows: 4,
        min: 5,
        max: 25,
        fallback: 10,
        signal,
      },
      (nextSize) => {
        if (nextSize === pageSize) return;
        if (!fitReady || isSwitchingTab()) {
          pageSize = nextSize;
          return;
        }
        const viewportUnchanged = window.innerWidth === lastViewport.w && window.innerHeight === lastViewport.h;
        lastViewport = { w: window.innerWidth, h: window.innerHeight };
        if (drawer.hasExpanded() && viewportUnchanged) return;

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
        if (isActiveTab()) void fetchDispatches({ silent: true, animate: false });
      },
    );

    root.$('#del-status')?.addEventListener(
      'change',
      (e) => {
        pinnedPage = 0;
        status = e.detail?.value || 'all';
        page = 1;
        drawer.clearExpanded();
        onSyncHash?.();
        void fetchDispatches({ animate: true });
      },
      opts,
    );

    root.$('#del-action')?.addEventListener(
      'change',
      (e) => {
        pinnedPage = 0;
        action = e.detail?.value || 'all';
        page = 1;
        drawer.clearExpanded();
        onSyncHash?.();
        void fetchDispatches({ animate: true });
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
    get action() {
      return action;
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
    get totalBatchCount() {
      return dispatchStats?.total_batches;
    },
    get suppressDeliveryPatch() {
      return suppressDeliveryPatch;
    },
    applyState(next, { pinPage = false } = {}) {
      const changed =
        next.status !== status ||
        next.channel !== channel ||
        next.action !== action ||
        next.query !== query ||
        next.page !== page;
      status = next.status;
      channel = next.channel;
      action = next.action;
      query = next.query;
      page = next.page;
      pinnedPage = pinPage && next.page > 1 ? next.page : 0;
      return changed;
    },
    filterByEmail(email) {
      clearSearchTimer();
      pinnedPage = 0;
      query = email;
      status = 'all';
      channel = 'all';
      action = 'all';
      page = 1;
      drawer.clearExpanded();
    },
    setQueryDebounced(val) {
      pinnedPage = 0;
      query = val;
      page = 1;
      drawer.clearExpanded();
      onSyncHash?.();
      clearSearchTimer();
      searchTimer = setTimeout(() => {
        searchTimer = 0;
        if (isConnected() && isActiveTab()) void fetchDispatches({ animate: false });
      }, SEARCH_DEBOUNCE_MS);
    },
    clearSearchTimer,
    stopCountdownTicker,
    clearExpanded: () => drawer.clearExpanded(),
    clearRecipientCache: () => drawer.clearCache(),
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
    fetchStatsOnly,
    fetchDispatches,
    bind,
  };
}
