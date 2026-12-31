/**
 * 管理端订阅与推送管理页：<yukilog-admin-subscriptions>
 * - 瘦宿主负责顶栏 <yukilog-tabs> 与双 Tab 共用搜索、Hash 路由同步、SSE 实时分发与键盘翻页；
 * - 订阅者展柜拆至 ./subscriptions/subscribers-tab.js，聚合推送管理器与明细抽屉拆至
 *   ./subscriptions/dispatches-tab.js 与 ./subscriptions/batch-drawer.js。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import {
  VALID_SUB_CHANNELS,
  VALID_SUB_STATUS,
  createSubscribersTabController,
  renderSubscribersPane,
} from './subscriptions/subscribers-tab.js';
import {
  VALID_DEL_ACTION,
  VALID_DEL_STATUS,
  createDispatchesTabController,
  isTransactionalChannel,
  normalizeDelChannel,
  renderDispatchesPane,
} from './subscriptions/dispatches-tab.js';

const SUB_QUERY_DEFAULTS = Object.freeze({
  tab: 'subscribers',
  status: 'all',
  channel: 'all',
  q: '',
  page: 1,
});
const DEL_QUERY_DEFAULTS = Object.freeze({
  tab: 'subscribers',
  delStatus: 'all',
  delChannel: 'all',
  delAction: 'all',
  q: '',
  page: 1,
});
const VALID_TABS = new Set(['subscribers', 'deliveries']);

const sheet = await loadStyleSheet(new URL('./subscriptions.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export class YukilogAdminSubscriptions extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'subscribers';
  #switchingTab = false;

  #subscribers = createSubscribersTabController({
    root: this,
    isActiveTab: () => this.#tab === 'subscribers',
    isSwitchingTab: () => this.#switchingTab,
    onSyncHash: () => this.#syncHash(),
    onViewDeliveries: (email) => this.#openDeliveriesForEmail(email),
  });

  #dispatches = createDispatchesTabController({
    root: this,
    isConnected: () => this.isConnected,
    isActiveTab: () => this.#tab === 'deliveries',
    isSwitchingTab: () => this.#switchingTab,
    onSyncHash: () => this.#syncHash(),
    onStatsUpdated: () => this.#syncTabs(),
  });

  #applyParams(params, { pinPages = false } = {}) {
    const rawTab = params.get('tab') || '';
    const nextTab = VALID_TABS.has(rawTab) ? rawTab : 'subscribers';
    const rawStatus = params.get('status') || '';
    const rawDelStatus = params.get('delStatus') || '';
    const rawChannel = params.get('channel') || '';
    const rawDelChannel = params.get('delChannel') || params.get('delKind') || params.get('kind') || '';
    const rawDelAction = params.get('delAction') || params.get('action') || '';
    const rawQ = params.get('q') || '';
    const rawPage = parsePageParam(params.get('page'));

    const delChannel = normalizeDelChannel(rawDelChannel);
    const delAction =
      !isTransactionalChannel(delChannel) && VALID_DEL_ACTION.has(rawDelAction)
        ? rawDelAction
        : 'all';

    let nextSub;
    let nextDel;
    if (nextTab === 'deliveries') {
      nextDel = {
        status: VALID_DEL_STATUS.has(rawDelStatus)
          ? rawDelStatus
          : VALID_DEL_STATUS.has(rawStatus)
            ? rawStatus
            : 'all',
        channel: delChannel,
        action: delAction,
        query: rawQ,
        page: rawPage,
      };
      nextSub = {
        status: rawDelStatus && VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all',
        channel: VALID_SUB_CHANNELS.has(rawChannel) ? rawChannel : 'all',
        query: '',
        page: 1,
      };
    } else {
      nextSub = {
        status: VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all',
        channel: VALID_SUB_CHANNELS.has(rawChannel) ? rawChannel : 'all',
        query: rawQ,
        page: rawPage,
      };
      nextDel = {
        status: VALID_DEL_STATUS.has(rawDelStatus) ? rawDelStatus : 'all',
        channel: delChannel,
        action: delAction,
        query: '',
        page: 1,
      };
    }

    const tabChanged = nextTab !== this.#tab;
    this.#tab = nextTab;
    const subChanged = this.#subscribers.applyState(nextSub, { pinPage: pinPages && nextTab === 'subscribers' });
    const delChanged = this.#dispatches.applyState(nextDel, { pinPage: pinPages && nextTab === 'deliveries' });
    return { tabChanged, subChanged, delChanged };
  }

  #syncHash() {
    if (this.#tab === 'deliveries') {
      writeHashParams(
        '#/subscriptions',
        {
          tab: 'deliveries',
          delStatus: this.#dispatches.status,
          delChannel: this.#dispatches.channel,
          delAction: isTransactionalChannel(this.#dispatches.channel) ? 'all' : this.#dispatches.action,
          q: this.#dispatches.query,
          page: this.#dispatches.page,
        },
        DEL_QUERY_DEFAULTS,
      );
    } else {
      writeHashParams(
        '#/subscriptions',
        {
          tab: 'subscribers',
          status: this.#subscribers.status,
          channel: this.#subscribers.channel,
          q: this.#subscribers.query,
          page: this.#subscribers.page,
        },
        SUB_QUERY_DEFAULTS,
      );
    }
  }

  #measureTab(target) {
    this.#switchingTab = true;
    try {
      if (target === 'subscribers') this.#subscribers.measureAndReady();
      else this.#dispatches.measureAndReady();
    } finally {
      this.#switchingTab = false;
    }
  }

  #openDeliveriesForEmail(email) {
    this.#tab = 'deliveries';
    this.#dispatches.filterByEmail(email);
    this.#syncHash();
    this.#syncTabs();
    this.#syncTabPanes();
    this.#dispatches.syncControls();
    this.#measureTab('deliveries');
    void this.#dispatches.fetchDispatches({ animate: true });
  }

  onRouteQueryChange(params) {
    const diff = this.#applyParams(params);
    if (!this.#mounted) return;
    if (!diff.tabChanged && !diff.subChanged && !diff.delChanged) return;

    this.#dispatches.clearSearchTimer();
    this.#syncTabs();
    this.#syncTabPanes();
    if (this.#tab === 'subscribers') {
      this.#dispatches.stopCountdownTicker();
      this.#subscribers.syncControls();
      this.#measureTab('subscribers');
      this.#subscribers.render(0, true);
    } else {
      this.#dispatches.clearExpanded();
      this.#dispatches.syncControls();
      this.#measureTab('deliveries');
      void this.#dispatches.fetchDispatches({ animate: true });
    }
  }

  onConnect() {
    this.#applyParams(readHashParams(), { pinPages: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (!this.#mounted) {
          this.requestRender();
          return;
        }

        if (kind === 'dispatches-changed' || kind === 'delivery-patch') {
          if (kind === 'delivery-patch' && this.#dispatches.suppressDeliveryPatch) return;
          if (this.#tab === 'deliveries') {
            void this.#dispatches.fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
          } else {
            this.#dispatches.clearRecipientCache();
            void this.#dispatches.fetchStatsOnly();
          }
          return;
        }

        if (kind === 'subscriber-remove') {
          this.#syncTabs();
          if (this.#tab === 'subscribers') {
            this.#subscribers.syncControls();
            this.#subscribers.render(0, false);
          }
          return;
        }

        if (kind === 'sse-sync') {
          const scopes = Array.isArray(event?.detail?.scopes) ? event.detail.scopes : [];
          const touchedSubs = scopes.includes('subscriptions');
          const touchedDeliveries = touchedSubs || scopes.includes('deliveries');
          if (!touchedSubs && !touchedDeliveries) return;

          this.#syncTabs();
          if (touchedSubs && this.#tab === 'subscribers') {
            this.#subscribers.syncControls();
            this.#subscribers.render(0, false);
          }
          if (touchedDeliveries) {
            if (this.#tab === 'deliveries') {
              void this.#dispatches.fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
            } else {
              this.#dispatches.clearRecipientCache();
              void this.#dispatches.fetchStatsOnly();
            }
          }
          return;
        }

        if (kind === 'full') {
          this.#syncTabs();
          if (this.#tab === 'subscribers') {
            this.#subscribers.syncControls();
            this.#subscribers.render(0, false);
            void this.#dispatches.fetchStatsOnly();
          } else {
            void this.#dispatches.fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
          }
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (document.querySelector('yukilog-confirm-modal[open]')) return;
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;

        if (this.#tab === 'subscribers') {
          if (e.key === 'ArrowLeft' && this.#subscribers.page > 1) {
            e.preventDefault();
            this.#subscribers.goPage(this.#subscribers.page - 1);
          } else if (e.key === 'ArrowRight' && this.#subscribers.page < this.#subscribers.totalPages) {
            e.preventDefault();
            this.#subscribers.goPage(this.#subscribers.page + 1);
          }
        } else {
          if (e.key === 'ArrowLeft' && this.#dispatches.page > 1) {
            e.preventDefault();
            this.#dispatches.goPage(this.#dispatches.page - 1);
          } else if (e.key === 'ArrowRight' && this.#dispatches.page < this.#dispatches.totalPages) {
            e.preventDefault();
            this.#dispatches.goPage(this.#dispatches.page + 1);
          }
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#dispatches.clearSearchTimer();
    this.#dispatches.stopCountdownTicker();
  }

  #syncTabs() {
    const tabs = this.$('#subs-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.subscriptions;
    const delCount = this.#dispatches.totalBatchCount ?? adminStore.deliveries.length;
    tabs.items = [
      { value: 'subscribers', label: c.tabSubscribers, count: adminStore.subscribers.length },
      { value: 'deliveries', label: c.tabDeliveries, count: delCount },
    ];
    tabs.value = this.#tab;
  }

  #syncTabPanes() {
    const isSub = this.#tab === 'subscribers';
    const c = ADMIN_COPY.subscriptions;
    const search = this.$('#subs-search');
    if (search) {
      search.setAttribute('placeholder', isSub ? c.subSearchPlaceholder : c.delSearchPlaceholder);
      search.value = isSub ? this.#subscribers.query : this.#dispatches.query;
    }
    this.$('#sub-pane')?.classList.toggle('is-hidden', !isSub);
    this.$('#del-pane')?.classList.toggle('is-hidden', isSub);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.subscriptions;

    return html`
      <header class="subs-head">
        <yukilog-tabs id="subs-tabs" value="${this.#tab}" memory-key="admin:subs-tabs"></yukilog-tabs>
        <yukilog-input
          class="subs-search"
          id="subs-search"
          placeholder="${c.subSearchPlaceholder}"
        ></yukilog-input>
      </header>

      ${renderSubscribersPane({ active: this.#tab === 'subscribers', status: this.#subscribers.status })}
      ${renderDispatchesPane({ active: this.#tab === 'deliveries', status: this.#dispatches.status })}
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    this.#subscribers.syncControls();
    this.#dispatches.syncControls();

    this.#subscribers.bind(this.signal);
    this.#dispatches.bind(this.signal);

    if (this.#tab === 'deliveries') {
      this.#dispatches.measureAndReady({ clearPinned: true });
      void this.#dispatches.fetchDispatches({ animate: true });
    } else {
      this.#subscribers.measureAndReady({ clearPinned: true });
      this.#subscribers.render(0, true);
      void this.#dispatches.fetchStatsOnly();
    }

    this.$('#subs-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'subscribers';
        if (next === this.#tab) return;
        this.#dispatches.clearSearchTimer();
        this.#tab = next;
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'subscribers') {
          this.#dispatches.stopCountdownTicker();
          this.#subscribers.syncControls();
          this.#measureTab('subscribers');
          this.#subscribers.render(0, true);
        } else {
          this.#dispatches.syncControls();
          this.#measureTab('deliveries');
          void this.#dispatches.fetchDispatches({ animate: true });
        }
      },
      { signal: this.signal },
    );

    this.$('#subs-search')?.addEventListener(
      'input',
      (e) => {
        const val = e.detail?.value ?? '';
        if (this.#tab === 'subscribers') this.#subscribers.setQuery(val);
        else this.#dispatches.setQueryDebounced(val);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-subscriptions', YukilogAdminSubscriptions);
