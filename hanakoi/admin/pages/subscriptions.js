/**
 * 管理端订阅与推送管理页：<yukilog-admin-subscriptions>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（订阅者 / 投递记录）+ 双 Tab 通用实时搜索；
 * - 订阅者 Tab：状态分段 + 频道筛选 + 视口自适应双列展柜（QQ 真头像 + 首字渐变兜底 + 变更待确认徽章 + 精准历史投递数直达过滤）+ 吸底 <yukilog-pager>；
 * - 投递记录 Tab（聚合推送管理器）：
 *   - 服务端真分页（GET /api/admin/dispatches）+ 请求序列防竞态 + 220ms 搜索防抖 + observePageFit 动态页容量；
 *   - 频道 × 性质双维统计与筛选面板（文章/系列/动态自带「首推 X · 更新 Y」子统计）+ 状态分段 + 推送性质下拉；
 *   - 聚合批次卡片：蓄水池 1 秒原地倒计时（到期静默单次刷新）、更新附言预览、多维进度徽章、立即发出 / 取消批次 / 重试失败（含 uncertain 强二次确认）；
 *   - 点击平滑展开收件人明细抽屉（GET /api/admin/dispatches/deliveries），支持单人原地重试（含 uncertain 强确认）/ 取消并同步刷新父批次统计；
 *   - 订阅 adminStore dispatches-changed / sse-sync / delivery-patch 实时增量同步。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { formatCountdown } from '../components/dispatch-modal.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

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
const VALID_SUB_STATUS = new Set(['all', 'active', 'pending', 'unsubscribed']);
const VALID_SUB_CHANNELS = new Set(['all', 'articles', 'series', 'dynamics']);
const VALID_DEL_STATUS = new Set(['all', 'sent', 'pending', 'problem', 'cancelled']);
const VALID_DEL_CHANNEL = new Set(['all', 'article', 'series', 'dynamic', 'confirm', 'reply']);
const VALID_DEL_ACTION = new Set(['all', 'created', 'updated']);
const SEARCH_DEBOUNCE_MS = 220;
const DUE_REFRESH_DELAY_MS = 1500;

const sheet = await loadStyleSheet(new URL('./subscriptions.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function normalizeDelChannel(raw) {
  const normalized = String(raw || '').trim().toLowerCase();
  if (normalized === 'confirmation') return 'confirm';
  return VALID_DEL_CHANNEL.has(normalized) ? normalized : 'all';
}

function isTransactionalChannel(channel) {
  return channel === 'confirm' || channel === 'reply';
}

function isContentBatch(batch) {
  return Boolean(batch?.dispatch_id || batch?.is_legacy || !batch?.delivery_id);
}

function resolveTargetHref(batch) {
  const href = String(batch?.target_href || '').trim();
  if (!href) return { href: '', external: false };
  return { href, external: !href.startsWith('#') };
}

function splitEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return { local: s || '?', domain: '' };
  return { local: s.slice(0, at), domain: s.slice(at) };
}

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

function channelBadgeMeta(channel) {
  const c = ADMIN_COPY.subscriptions;
  switch (channel) {
    case 'article':
      return { label: c.kindBadgeArticle, cls: 'is-sky' };
    case 'series':
      return { label: c.kindBadgeSeries, cls: 'is-indigo' };
    case 'dynamic':
      return { label: c.kindBadgeDynamic, cls: 'is-rose' };
    case 'reply':
      return { label: c.kindBadgeReply, cls: 'is-amber' };
    case 'confirm':
    default:
      return { label: c.kindBadgeConfirm, cls: 'is-muted' };
  }
}

function batchStatusMeta(batch) {
  const c = ADMIN_COPY.subscriptions;
  const status = typeof batch === 'string' ? batch : batch?.status;
  if (typeof batch === 'object' && batch?.in_reservoir) {
    return { label: c.reservoirStatusBadge, cls: 'is-sky' };
  }
  switch (status) {
    case 'sent':
      return { label: c.delStatusSent, cls: 'is-pub' };
    case 'pending':
      return { label: c.queuedStatusBadge, cls: 'is-sky' };
    case 'problem':
      return { label: c.delStatusProblem, cls: 'is-danger' };
    case 'cancelled':
      return { label: c.delStatusCancelled, cls: 'is-muted' };
    default:
      return { label: COMMON_COPY.status[status] || status, cls: 'is-muted' };
  }
}

function batchCountdownTarget(batch) {
  if (!batch) return null;
  if (batch.in_reservoir && batch.scheduled_at) {
    return { kind: 'reservoir', iso: batch.scheduled_at };
  }
  const counts = batch.counts || {};
  if (!batch.in_reservoir && batch.next_attempt_at && (counts.pending > 0 || counts.failed > 0)) {
    return { kind: counts.pending > 0 ? 'queued' : 'retry', iso: batch.next_attempt_at };
  }
  return null;
}

function subStatusLabel(status) {
  const c = ADMIN_COPY.subscriptions;
  if (status === 'active') return c.subStatusActive;
  if (status === 'pending') return c.subStatusPending;
  if (status === 'unsubscribed') return c.subStatusUnsub;
  return COMMON_COPY.status[status] || status;
}

function deliveryStatusMeta(status) {
  const c = ADMIN_COPY.subscriptions;
  const cls =
    status === 'sent'
      ? 'is-pub'
      : status === 'failed'
        ? 'is-danger'
        : status === 'cancelled'
          ? 'is-muted'
          : status === 'pending' || status === 'sending'
            ? 'is-sky'
            : 'is-warn';
  const label =
    status === 'pending'
      ? c.rowStatusPending
      : status === 'uncertain'
        ? c.rowStatusUncertain
        : COMMON_COPY.status[status] || status;
  return { label, cls };
}

export class YukilogAdminSubscriptions extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'subscribers'; // subscribers | deliveries

  // Tab 1: 订阅者状态
  #subStatus = 'all'; // all | active | pending | unsubscribed
  #subChannel = 'all'; // all | articles | series | dynamics
  #subQuery = '';
  #subPage = 1;
  #subPageSize = 8;
  #subFit = null;
  #subFitReady = false;
  #subTotalPages = 1;
  #pinnedSubPage = 0;

  // Tab 2: 聚合推送管理器状态
  #delStatus = 'all'; // all | sent | pending | problem | cancelled
  #delChannel = 'all'; // all | article | series | dynamic | confirm | reply
  #delAction = 'all'; // all | created | updated
  #delQuery = '';
  #delPage = 1;
  #delPageSize = 10;
  #delTotal = 0;
  #delTotalPages = 1;
  #delFit = null;
  #delFitReady = false;
  #pinnedDelPage = 0;
  #lastDelViewport = { w: 0, h: 0 };

  #dispatches = [];
  #dispatchStats = null;
  #dispatchesLoaded = false;
  #dispatchesLoading = false;
  #dispatchesError = '';
  #fetchSeq = 0;
  #statsSeq = 0;
  #searchTimer = 0;

  #expandedKeys = new Set();
  #recipientCache = new Map(); // batch_key -> { status: 'loading'|'loaded'|'error', items: [], error?: string, refreshing?: boolean, seq: number }
  #recipientSeq = 0;

  #countdownTimer = 0;
  #dueRefreshTimer = 0;
  #dueRefreshedKeys = new Set();
  #clockOffsetMs = 0;

  #switchingTab = false;
  #suppressDeliveryPatch = false;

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

    let nextSubStatus = this.#subStatus;
    let nextSubChannel = this.#subChannel;
    let nextSubQuery = this.#subQuery;
    let nextSubPage = this.#subPage;
    let nextDelStatus = this.#delStatus;
    let nextDelChannel = this.#delChannel;
    let nextDelAction = this.#delAction;
    let nextDelQuery = this.#delQuery;
    let nextDelPage = this.#delPage;

    if (nextTab === 'deliveries') {
      nextDelStatus = VALID_DEL_STATUS.has(rawDelStatus)
        ? rawDelStatus
        : VALID_DEL_STATUS.has(rawStatus)
          ? rawStatus
          : 'all';
      nextDelChannel = normalizeDelChannel(rawDelChannel);
      nextDelAction =
        !isTransactionalChannel(nextDelChannel) && VALID_DEL_ACTION.has(rawDelAction)
          ? rawDelAction
          : 'all';
      nextDelQuery = rawQ;
      nextDelPage = rawPage;
      nextSubStatus = rawDelStatus && VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all';
      nextSubChannel = VALID_SUB_CHANNELS.has(rawChannel) ? rawChannel : 'all';
      nextSubQuery = '';
      nextSubPage = 1;
    } else {
      nextSubStatus = VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all';
      nextSubChannel = VALID_SUB_CHANNELS.has(rawChannel) ? rawChannel : 'all';
      nextSubQuery = rawQ;
      nextSubPage = rawPage;
      nextDelStatus = VALID_DEL_STATUS.has(rawDelStatus) ? rawDelStatus : 'all';
      nextDelChannel = normalizeDelChannel(rawDelChannel);
      nextDelAction =
        !isTransactionalChannel(nextDelChannel) && VALID_DEL_ACTION.has(rawDelAction)
          ? rawDelAction
          : 'all';
      nextDelQuery = '';
      nextDelPage = 1;
    }

    const tabChanged = nextTab !== this.#tab;
    const subChanged =
      nextSubStatus !== this.#subStatus ||
      nextSubChannel !== this.#subChannel ||
      nextSubQuery !== this.#subQuery ||
      nextSubPage !== this.#subPage;
    const delChanged =
      nextDelStatus !== this.#delStatus ||
      nextDelChannel !== this.#delChannel ||
      nextDelAction !== this.#delAction ||
      nextDelQuery !== this.#delQuery ||
      nextDelPage !== this.#delPage;

    this.#tab = nextTab;
    this.#subStatus = nextSubStatus;
    this.#subChannel = nextSubChannel;
    this.#subQuery = nextSubQuery;
    this.#subPage = nextSubPage;
    this.#delStatus = nextDelStatus;
    this.#delChannel = nextDelChannel;
    this.#delAction = nextDelAction;
    this.#delQuery = nextDelQuery;
    this.#delPage = nextDelPage;
    this.#pinnedSubPage = pinPages && nextTab === 'subscribers' && nextSubPage > 1 ? nextSubPage : 0;
    this.#pinnedDelPage = pinPages && nextTab === 'deliveries' && nextDelPage > 1 ? nextDelPage : 0;

    return { tabChanged, subChanged, delChanged };
  }

  #syncHash() {
    if (this.#tab === 'deliveries') {
      writeHashParams(
        '#/subscriptions',
        {
          tab: 'deliveries',
          delStatus: this.#delStatus,
          delChannel: this.#delChannel,
          delAction: isTransactionalChannel(this.#delChannel) ? 'all' : this.#delAction,
          q: this.#delQuery,
          page: this.#delPage,
        },
        DEL_QUERY_DEFAULTS,
      );
    } else {
      writeHashParams(
        '#/subscriptions',
        {
          tab: 'subscribers',
          status: this.#subStatus,
          channel: this.#subChannel,
          q: this.#subQuery,
          page: this.#subPage,
        },
        SUB_QUERY_DEFAULTS,
      );
    }
  }

  onRouteQueryChange(params) {
    const diff = this.#applyParams(params);
    if (!this.#mounted) return;
    if (!diff.tabChanged && !diff.subChanged && !diff.delChanged) return;

    this.#clearSearchTimer();
    this.#syncTabs();
    this.#syncTabPanes();
    if (this.#tab === 'subscribers') {
      this.#stopCountdownTicker();
      this.#syncSubControls();
      this.#switchingTab = true;
      try {
        this.#subFit?.measure();
        this.#subFitReady = true;
      } finally {
        this.#switchingTab = false;
      }
      this.#renderSubscribers(0, true);
    } else {
      this.#expandedKeys.clear();
      this.#syncDelControls();
      this.#switchingTab = true;
      try {
        this.#delFit?.measure();
        this.#delFitReady = true;
      } finally {
        this.#switchingTab = false;
      }
      void this.#fetchDispatches({ animate: true });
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

        if (kind === 'dispatches-changed') {
          if (this.#tab === 'deliveries') {
            void this.#fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
          } else {
            this.#recipientCache.clear();
            void this.#fetchDispatchStatsOnly();
          }
          return;
        }

        if (kind === 'delivery-patch') {
          if (this.#suppressDeliveryPatch) return;
          if (this.#tab === 'deliveries') {
            void this.#fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
          } else {
            this.#recipientCache.clear();
            void this.#fetchDispatchStatsOnly();
          }
          return;
        }

        if (kind === 'subscriber-remove') {
          this.#syncTabs();
          if (this.#tab === 'subscribers') {
            this.#syncSubControls();
            this.#renderSubscribers(0, false);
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
            this.#syncSubControls();
            this.#renderSubscribers(0, false);
          }
          if (touchedDeliveries) {
            if (this.#tab === 'deliveries') {
              void this.#fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
            } else {
              this.#recipientCache.clear();
              void this.#fetchDispatchStatsOnly();
            }
          }
          return;
        }

        if (kind === 'full') {
          this.#syncTabs();
          if (this.#tab === 'subscribers') {
            this.#syncSubControls();
            this.#renderSubscribers(0, false);
            void this.#fetchDispatchStatsOnly();
          } else {
            void this.#fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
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
          if (e.key === 'ArrowLeft' && this.#subPage > 1) {
            e.preventDefault();
            this.#goSubPage(this.#subPage - 1);
          } else if (e.key === 'ArrowRight' && this.#subPage < this.#subTotalPages) {
            e.preventDefault();
            this.#goSubPage(this.#subPage + 1);
          }
        } else {
          if (e.key === 'ArrowLeft' && this.#delPage > 1) {
            e.preventDefault();
            this.#goDelPage(this.#delPage - 1);
          } else if (e.key === 'ArrowRight' && this.#delPage < this.#delTotalPages) {
            e.preventDefault();
            this.#goDelPage(this.#delPage + 1);
          }
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#clearSearchTimer();
    this.#stopCountdownTicker();
  }

  #clearSearchTimer() {
    if (this.#searchTimer) {
      clearTimeout(this.#searchTimer);
      this.#searchTimer = 0;
    }
  }

  #stopCountdownTicker() {
    if (this.#countdownTimer) {
      clearInterval(this.#countdownTimer);
      this.#countdownTimer = 0;
    }
    if (this.#dueRefreshTimer) {
      clearTimeout(this.#dueRefreshTimer);
      this.#dueRefreshTimer = 0;
    }
  }

  #syncCountdownTicker() {
    const serverNowMs = Date.now() + this.#clockOffsetMs;
    const activeKeys = new Set();
    let hasActiveTimer = false;
    if (this.#tab === 'deliveries') {
      for (const batch of this.#dispatches) {
        const target = batchCountdownTarget(batch);
        if (!target) continue;
        if (target.kind === 'reservoir') {
          activeKeys.add(batch.batch_key);
          hasActiveTimer = true;
        } else if (formatCountdown(target.iso, serverNowMs)) {
          activeKeys.add(batch.batch_key);
          hasActiveTimer = true;
        }
      }
    }

    for (const key of [...this.#dueRefreshedKeys]) {
      if (!activeKeys.has(key)) this.#dueRefreshedKeys.delete(key);
    }

    if (!hasActiveTimer) {
      this.#stopCountdownTicker();
      return;
    }
    if (!this.#countdownTimer) {
      this.#countdownTimer = setInterval(() => this.#tickCountdowns(), 1000);
    }
  }

  #tickCountdowns() {
    if (this.#tab !== 'deliveries' || !this.isConnected) {
      this.#stopCountdownTicker();
      return;
    }
    const c = ADMIN_COPY.subscriptions;
    const nowMs = Date.now() + this.#clockOffsetMs;
    const els = new Map();
    for (const el of this.$$('[data-countdown-for]')) {
      const key = el.dataset.countdownFor;
      if (key) els.set(key, el);
    }

    let anyJustHitDue = false;
    let stillTicking = false;
    for (const batch of this.#dispatches) {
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
      if (!mmss && !this.#dueRefreshedKeys.has(batch.batch_key)) {
        this.#dueRefreshedKeys.add(batch.batch_key);
        anyJustHitDue = true;
      }
    }

    if (!stillTicking && !this.#dispatches.some((b) => b.in_reservoir)) {
      clearInterval(this.#countdownTimer);
      this.#countdownTimer = 0;
    }

    if (anyJustHitDue && !this.#dueRefreshTimer) {
      this.#dueRefreshTimer = setTimeout(() => {
        this.#dueRefreshTimer = 0;
        if (this.isConnected && this.#tab === 'deliveries') {
          void this.#fetchDispatches({ silent: true, animate: false, invalidateRecipients: true });
        }
      }, DUE_REFRESH_DELAY_MS);
    }
  }

  #goSubPage(next) {
    this.#pinnedSubPage = 0;
    const clamped = Math.max(1, Math.min(this.#subTotalPages, next));
    if (clamped === this.#subPage) return;
    const dir = clamped > this.#subPage ? 1 : -1;
    this.#subPage = clamped;
    this.#syncHash();
    this.#renderSubscribers(dir, true);
  }

  #goDelPage(next) {
    this.#pinnedDelPage = 0;
    const clamped = Math.max(1, Math.min(this.#delTotalPages, next));
    if (clamped === this.#delPage) return;
    const dir = clamped > this.#delPage ? 1 : -1;
    this.#delPage = clamped;
    this.#expandedKeys.clear();
    this.#syncHash();
    void this.#fetchDispatches({ direction: dir, animate: true });
  }

  #renderEmailAvatar(email, size = 'md') {
    const { thumb, full } = avatarUrlsForEmail(email);
    const { local } = splitEmail(email);
    const initial = local.slice(0, 1).toUpperCase() || '?';
    const bg = paletteFor(email || 'sub');

    if (!thumb) {
      return html`<span class="email-avatar size-${size} is-fallback" style="background:${bg}">${initial}</span>`;
    }
    return html`
      <button
        class="email-avatar-btn size-${size}"
        type="button"
        data-zoom-src="${full}"
        data-zoom-alt="${email}"
        aria-label="${ADMIN_COPY.subscriptions.avatarZoomAria}"
      >
        <img
          class="email-avatar size-${size}"
          src="${thumb}"
          alt="${email}"
          referrerpolicy="no-referrer"
          loading="lazy"
          data-fb-initial="${initial}"
          data-fb-bg="${bg}"
          data-fb-size="${size}"
        >
      </button>
    `;
  }

  #bindAvatarEvents(scope) {
    for (const img of scope.querySelectorAll('img.email-avatar')) {
      img.addEventListener('error', () => {
        const btn = img.closest('.email-avatar-btn');
        const span = document.createElement('span');
        span.className = `email-avatar size-${img.dataset.fbSize || 'md'} is-fallback`;
        span.style.background = img.dataset.fbBg || paletteFor('sub');
        span.textContent = img.dataset.fbInitial || '?';
        if (btn) btn.replaceWith(span);
        else img.replaceWith(span);
      });
    }
    for (const btn of scope.querySelectorAll('[data-zoom-src]')) {
      btn.addEventListener('click', () => {
        openImageViewer([{ src: btn.dataset.zoomSrc, alt: btn.dataset.zoomAlt || '' }], 0);
      });
    }
  }

  #syncTabs() {
    const tabs = this.$('#subs-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.subscriptions;
    const delCount = this.#dispatchStats?.total_batches ?? adminStore.deliveries.length;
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
      search.value = isSub ? this.#subQuery : this.#delQuery;
    }
    this.$('#sub-pane')?.classList.toggle('is-hidden', !isSub);
    this.$('#del-pane')?.classList.toggle('is-hidden', isSub);
  }

  // ===== Tab 1: 订阅者 =====

  #syncSubControls() {
    const c = ADMIN_COPY.subscriptions;
    const all = adminStore.subscribers;

    const seg = this.$('#sub-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.subStatusAll, count: all.length },
        { value: 'active', label: c.subStatusActive, count: all.filter((s) => s.status === 'active').length },
        { value: 'pending', label: c.subStatusPending, count: all.filter((s) => s.status === 'pending').length },
        { value: 'unsubscribed', label: c.subStatusUnsub, count: all.filter((s) => s.status === 'unsubscribed').length },
      ];
      seg.value = this.#subStatus;
    }

    const chanSel = this.$('#sub-channel');
    if (chanSel) {
      chanSel.options = [
        { value: 'all', label: c.channelAll, meta: String(all.length) },
        { value: 'articles', label: c.channelArticles, meta: String(all.filter((s) => s.subscribe_articles).length) },
        { value: 'series', label: c.channelSeries, meta: String(all.filter((s) => s.subscribe_series).length) },
        { value: 'dynamics', label: c.channelDynamics, meta: String(all.filter((s) => s.subscribe_dynamics).length) },
      ];
      chanSel.value = this.#subChannel;
    }
  }

  #renderSubscribers(direction = 0, animate = true) {
    const host = this.$('#sub-grid-host');
    const footHost = this.$('#sub-foot-host');
    if (!host || !footHost) return;

    const c = ADMIN_COPY.subscriptions;
    const q = this.#subQuery.trim().toLowerCase();
    const filtered = adminStore.subscribers.filter((sub) => {
      if (this.#subStatus !== 'all' && sub.status !== this.#subStatus) return false;
      if (this.#subChannel === 'articles' && !sub.subscribe_articles) return false;
      if (this.#subChannel === 'series' && !sub.subscribe_series) return false;
      if (this.#subChannel === 'dynamics' && !sub.subscribe_dynamics) return false;
      if (q && !String(sub.email || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#subPageSize));
    this.#subTotalPages = totalPages;
    const prevPage = this.#subPage;
    if (this.#subPage > totalPages) this.#subPage = totalPages;
    if (this.#subFitReady && !this.#pinnedSubPage && this.#tab === 'subscribers' && this.#subPage !== prevPage) {
      this.#syncHash();
    }

    if (!total) {
      renderInto(
        host,
        html`<yukilog-empty class="stage-empty" variant="surface" text="${q || this.#subStatus !== 'all' || this.#subChannel !== 'all' ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.subSummary(0, 1, 1)}</span>`);
      return;
    }

    // 兜底计数（优先采用后端精准统计的 sub.delivery_count）
    const delCountBySub = new Map();
    for (const del of adminStore.deliveries) {
      if (del.subscriber_id) {
        delCountBySub.set(del.subscriber_id, (delCountBySub.get(del.subscriber_id) || 0) + 1);
      }
    }

    const start = (this.#subPage - 1) * this.#subPageSize;
    const pageItems = filtered.slice(start, start + this.#subPageSize);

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
                  ${this.#renderEmailAvatar(sub.email, 'md')}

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
                        ? html`<button class="chan-pill is-sky is-filter-btn ${this.#subChannel === 'articles' ? 'is-active' : ''}" type="button" data-pick-chan="articles">${c.channelArticles}</button>`
                        : ''}
                      ${sub.subscribe_series
                        ? html`<button class="chan-pill is-indigo is-filter-btn ${this.#subChannel === 'series' ? 'is-active' : ''}" type="button" data-pick-chan="series">${c.channelSeries}</button>`
                        : ''}
                      ${sub.subscribe_dynamics
                        ? html`<button class="chan-pill is-rose is-filter-btn ${this.#subChannel === 'dynamics' ? 'is-active' : ''}" type="button" data-pick-chan="dynamics">${c.channelDynamics}</button>`
                        : ''}
                    </div>
                  </div>

                  <button
                    class="icon-del-btn"
                    type="button"
                    data-del-sub="${sub.id}"
                    data-email="${sub.email}"
                    data-tip="${COMMON_COPY.actions.delete}"
                    aria-label="${COMMON_COPY.actions.delete}"
                  >
                    <yukilog-icon name="trash" size="14"></yukilog-icon>
                  </button>
                </div>

                <footer class="sub-foot">
                  <span class="sub-time">
                    ${sub.confirmed_at
                      ? c.confirmedAt(formatDate(sub.confirmed_at, { withTime: true }))
                      : c.joinedAt(formatDate(sub.created_at, { withTime: true }))}
                  </span>
                  ${delCount > 0
                    ? html`<button
                        class="sub-del-link"
                        type="button"
                        data-view-del-email="${sub.email}"
                        data-tip="${c.viewSubDeliveries}"
                      >
                        <span>${c.sentCount(delCount)}</span>
                        <yukilog-icon name="chevron-right" size="12"></yukilog-icon>
                      </button>`
                    : html`<span class="sub-del-none">${c.sentCount(0)}</span>`}
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.subSummary(total, this.#subPage, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-subs" page="${this.#subPage}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    this.#bindAvatarEvents(host);

    for (const btn of host.querySelectorAll('[data-pick-chan]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.pickChan || 'all';
        this.#pinnedSubPage = 0;
        this.#subChannel = this.#subChannel === next ? 'all' : next;
        this.#subPage = 1;
        this.#syncHash();
        this.#syncSubControls();
        this.#renderSubscribers(0, true);
      });
    }

    for (const btn of host.querySelectorAll('[data-view-del-email]')) {
      btn.addEventListener('click', () => {
        const email = btn.dataset.viewDelEmail || '';
        this.#clearSearchTimer();
        this.#pinnedDelPage = 0;
        this.#tab = 'deliveries';
        this.#delQuery = email;
        this.#delStatus = 'all';
        this.#delChannel = 'all';
        this.#delAction = 'all';
        this.#delPage = 1;
        this.#expandedKeys.clear();
        this.#syncHash();
        this.#syncTabs();
        this.#syncTabPanes();
        this.#syncDelControls();
        this.#switchingTab = true;
        try {
          this.#delFit?.measure();
          this.#delFitReady = true;
        } finally {
          this.#switchingTab = false;
        }
        void this.#fetchDispatches({ animate: true });
      });
    }

    for (const btn of host.querySelectorAll('[data-del-sub]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delSub || '';
        const email = btn.dataset.email || '';
        if (!id) return;
        void this.#confirmDeleteSubscriber(id, email);
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goSubPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.sub-card'), { direction, stagger: 20, distance: 10, duration: 220 });
    }
  }

  async #confirmDeleteSubscriber(id, email) {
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

  // ===== Tab 2: 投递记录（聚合推送管理器） =====

  async #fetchDispatchStatsOnly() {
    const seq = ++this.#statsSeq;
    const seenFetchSeq = this.#fetchSeq;
    try {
      const res = await adminApi.listDispatches({ page: 1, page_size: 1 });
      if (seq !== this.#statsSeq || seenFetchSeq !== this.#fetchSeq || !this.isConnected) return;
      if (res?.stats) {
        this.#dispatchStats = res.stats;
        this.#syncTabs();
        if (this.#tab === 'deliveries') this.#syncDelControls();
      }
    } catch {
      // 仅用于 Tab 徽章计数，静默忽略
    }
  }

  #prepareInvalidateRecipients(invalidate) {
    if (!invalidate) return;
    for (const [key, entry] of [...this.#recipientCache.entries()]) {
      if (this.#expandedKeys.has(key) && entry?.status === 'loaded') {
        this.#recipientCache.set(key, { ...entry, stale: true });
      } else {
        this.#recipientCache.delete(key);
      }
    }
  }

  async #fetchDispatches({
    direction = 0,
    animate = true,
    silent = false,
    invalidateRecipients = false,
  } = {}) {
    const seq = ++this.#fetchSeq;
    this.#prepareInvalidateRecipients(invalidateRecipients);

    if (!silent) {
      this.#dispatchesLoading = true;
      this.#dispatchesError = '';
      if (!this.#dispatchesLoaded) {
        this.#renderDeliveries(0, false);
      } else {
        this.$('#del-list-host')?.classList.add('is-fetching');
      }
    }

    try {
      const res = await adminApi.listDispatches({
        page: this.#delPage,
        page_size: this.#delPageSize,
        channel: this.#delChannel,
        action: isTransactionalChannel(this.#delChannel) ? 'all' : this.#delAction,
        status: this.#delStatus,
        q: this.#delQuery,
      });

      if (seq !== this.#fetchSeq || !this.isConnected) return;

      const total = Number(res?.total) || 0;
      const totalPages = Math.max(1, Number(res?.total_pages) || 1);

      // 若当前页码超出筛选后总页数，自动回落至有效末页并同步 hash
      if (total > 0 && this.#delPage > totalPages) {
        this.#delPage = totalPages;
        this.#delTotal = total;
        this.#delTotalPages = totalPages;
        if (res?.stats) this.#dispatchStats = res.stats;
        this.#syncHash();
        void this.#fetchDispatches({ direction: 0, animate: false, silent, invalidateRecipients: false });
        return;
      }

      const serverMs = res?.server_now ? Date.parse(res.server_now) : Number.NaN;
      if (!Number.isNaN(serverMs)) {
        this.#clockOffsetMs = serverMs - Date.now();
      }
      this.#dispatches = Array.isArray(res?.items) ? res.items : [];
      this.#delTotal = total;
      this.#delTotalPages = totalPages;
      this.#dispatchStats = res?.stats || this.#dispatchStats;
      this.#dispatchesLoaded = true;
      this.#dispatchesLoading = false;
      this.#dispatchesError = '';
      this.$('#del-list-host')?.classList.remove('is-fetching');

      this.#syncTabs();
      this.#syncDelControls();
      this.#renderDeliveries(direction, animate);
      this.#syncCountdownTicker();

      // 静默同步后自动刷新当前仍处于展开状态的非蓄水批次明细
      if (invalidateRecipients) {
        for (const batch of this.#dispatches) {
          if (this.#expandedKeys.has(batch.batch_key) && !batch.in_reservoir) {
            const cached = this.#recipientCache.get(batch.batch_key);
            if (!cached || cached.stale) {
              void this.#loadBatchRecipients(batch.batch_key, { force: true, silent: true });
            }
          }
        }
      }
    } catch (err) {
      if (seq !== this.#fetchSeq || !this.isConnected) return;
      this.#dispatchesLoading = false;
      this.$('#del-list-host')?.classList.remove('is-fetching');
      for (const b of this.$$('#del-list-host yukilog-button[loading]')) {
        b.removeAttribute('loading');
      }
      if (!silent) {
        this.#dispatchesError = err?.message || COMMON_COPY.status.networkError;
        this.#renderDeliveries(0, false);
      }
    }
  }

  #syncDelControls() {
    const c = ADMIN_COPY.subscriptions;
    const stats = this.#dispatchStats;
    const byCh = stats?.by_channel;
    const byCa = stats?.by_channel_action;
    const bySt = stats?.by_status;
    const byAct = stats?.by_action;

    // 事务型频道不支持创建/更新性质筛选，自动归零并隐藏下拉
    const transactional = isTransactionalChannel(this.#delChannel);
    if (transactional && this.#delAction !== 'all') {
      this.#delAction = 'all';
    }

    // Row 1: 频道 × 性质双维统计芯片条
    const stripHost = this.$('#del-channel-strip');
    if (stripHost) {
      const chips = [
        { key: 'all', label: c.delChannelAll, tone: 'is-neutral', total: byCh?.all, sub: null },
        {
          key: 'article',
          label: c.delChannelArticle,
          tone: 'is-sky',
          total: byCh?.article,
          sub: byCa ? [c.statCreatedShort(byCa.article_created ?? 0), c.statUpdatedShort(byCa.article_updated ?? 0)] : null,
        },
        {
          key: 'series',
          label: c.delChannelSeries,
          tone: 'is-indigo',
          total: byCh?.series,
          sub: byCa ? [c.statCreatedShort(byCa.series_created ?? 0), c.statUpdatedShort(byCa.series_updated ?? 0)] : null,
        },
        {
          key: 'dynamic',
          label: c.delChannelDynamic,
          tone: 'is-rose',
          total: byCh?.dynamic,
          sub: byCa ? [c.statCreatedShort(byCa.dynamic_created ?? 0), c.statUpdatedShort(byCa.dynamic_updated ?? 0)] : null,
        },
        { key: 'confirm', label: c.delChannelConfirm, tone: 'is-muted', total: byCh?.confirm, sub: null },
        { key: 'reply', label: c.delChannelReply, tone: 'is-amber', total: byCh?.reply, sub: null },
      ];

      renderInto(
        stripHost,
        html`
          <div class="channel-chips" role="group">
            ${chips.map((chip) => {
              const active = this.#delChannel === chip.key;
              return html`
                <button
                  class="ch-chip ${chip.tone} ${active ? 'is-active' : ''}"
                  type="button"
                  data-del-channel="${chip.key}"
                  aria-pressed="${active ? 'true' : 'false'}"
                >
                  <span class="ch-chip-top">
                    <span class="ch-dot" aria-hidden="true"></span>
                    <span class="ch-label">${chip.label}</span>
                    ${chip.total !== undefined && chip.total !== null
                      ? html`<span class="ch-count">${chip.total}</span>`
                      : ''}
                  </span>
                  ${chip.sub
                    ? html`<span class="ch-chip-sub">${chip.sub[0]} · ${chip.sub[1]}</span>`
                    : ''}
                </button>
              `;
            })}
          </div>
          ${stats
            ? html`<span class="dispatch-total-meta">${c.statTotalBatches(stats.total_batches ?? 0, stats.total_deliveries ?? 0)}</span>`
            : ''}
        `,
      );

      for (const btn of stripHost.querySelectorAll('[data-del-channel]')) {
        btn.addEventListener('click', () => {
          const next = btn.dataset.delChannel || 'all';
          if (next === this.#delChannel) return;
          this.#pinnedDelPage = 0;
          this.#delChannel = next;
          if (isTransactionalChannel(next)) this.#delAction = 'all';
          this.#delPage = 1;
          this.#expandedKeys.clear();
          this.#syncHash();
          this.#syncDelControls();
          void this.#fetchDispatches({ animate: true });
        });
      }
    }

    // Row 2: 状态分段 + 推送性质选择
    const seg = this.$('#del-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.delStatusAll, count: bySt ? bySt.all : undefined },
        { value: 'sent', label: c.delStatusSent, count: bySt ? bySt.sent : undefined },
        { value: 'pending', label: c.delStatusPending, count: bySt ? bySt.pending : undefined },
        { value: 'problem', label: c.delStatusProblem, count: bySt ? bySt.problem : undefined },
        { value: 'cancelled', label: c.delStatusCancelled, count: bySt ? bySt.cancelled : undefined },
      ];
      seg.value = this.#delStatus;
    }

    const actionSel = this.$('#del-action');
    if (actionSel) {
      actionSel.options = [
        { value: 'all', label: c.delActionAll, meta: byAct ? String(byAct.all ?? 0) : '' },
        { value: 'created', label: c.delActionCreated, meta: byAct ? String(byAct.created ?? 0) : '' },
        { value: 'updated', label: c.delActionUpdated, meta: byAct ? String(byAct.updated ?? 0) : '' },
      ];
      actionSel.value = this.#delAction;
      actionSel.toggleAttribute('disabled', transactional);
      actionSel.classList.toggle('is-hidden', transactional);
    }
  }

  #renderBatchProgress(batch) {
    const c = ADMIN_COPY.subscriptions;
    const counts = batch.counts || { total: 0, sent: 0, pending: 0, failed: 0, uncertain: 0, cancelled: 0 };
    const serverNowMs = Date.now() + this.#clockOffsetMs;

    if (batch.in_reservoir) {
      const mmss = formatCountdown(batch.scheduled_at, serverNowMs);
      const text = mmss ? c.reservoirBadge(mmss) : c.reservoirDueBadge;
      return html`
        <span
          class="prog-pill is-reservoir ${mmss ? '' : 'is-due'}"
          data-countdown-for="${batch.batch_key}"
        >${text}</span>
        <span class="prog-pill is-audience">${c.reservoirAudience(batch.estimated_recipients || 0)}</span>
      `;
    }

    if (!counts.total) {
      return html`<span class="prog-pill is-muted">${c.batchEmptyRecipients}</span>`;
    }

    const allSent = counts.sent === counts.total;
    const target = batchCountdownTarget(batch);
    let timingPill = '';
    if (target) {
      const mmss = formatCountdown(target.iso, serverNowMs);
      if (target.kind === 'queued') {
        timingPill = mmss
          ? html`<span class="prog-pill is-reservoir" data-countdown-for="${batch.batch_key}">${c.queueCountdownBadge(mmss)}</span>`
          : html`<span class="prog-pill is-warn" data-countdown-for="${batch.batch_key}" data-tip="${c.queueAwaitingWorkerTip}">${c.queueAwaitingWorkerBadge}</span>`;
      } else if (mmss) {
        timingPill = html`<span class="prog-pill is-warn" data-countdown-for="${batch.batch_key}">${c.queueRetryCountdownBadge(mmss)}</span>`;
      }
    }

    return html`
      <span class="prog-pill ${allSent ? 'is-success' : 'is-neutral'}">${c.batchProgress(counts.sent, counts.total)}</span>
      ${counts.pending > 0 ? html`<span class="prog-pill is-sky">${c.batchPendingCount(counts.pending)}</span>` : ''}
      ${timingPill}
      ${counts.failed > 0 ? html`<span class="prog-pill is-danger">${c.batchFailedCount(counts.failed)}</span>` : ''}
      ${counts.uncertain > 0 ? html`<span class="prog-pill is-warn">${c.batchUncertainCount(counts.uncertain)}</span>` : ''}
      ${counts.cancelled > 0 ? html`<span class="prog-pill is-muted">${c.batchCancelledCount(counts.cancelled)}</span>` : ''}
    `;
  }

  #renderBatchTimestamp(batch) {
    const c = ADMIN_COPY.subscriptions;
    if (batch.in_reservoir) {
      return html`
        ${batch.scheduled_at
          ? html`<span>${c.scheduledAt(formatDate(batch.scheduled_at, { withTime: true }))}</span><span aria-hidden="true">·</span>`
          : ''}
        <span>${c.createdAt(formatDate(batch.created_at, { withTime: true }))}</span>
      `;
    }
    if (batch.dispatched_at) {
      const label =
        batch.delivery_id && !batch.dispatch_id
          ? c.sentAt(formatDate(batch.dispatched_at, { withTime: true }))
          : c.dispatchedAt(formatDate(batch.dispatched_at, { withTime: true }));
      return html`<span>${label}</span>`;
    }
    return html`<span>${c.createdAt(formatDate(batch.created_at, { withTime: true }))}</span>`;
  }

  #renderBatchOps(batch) {
    const c = ADMIN_COPY.subscriptions;
    const counts = batch.counts || { total: 0, sent: 0, pending: 0, failed: 0, uncertain: 0, cancelled: 0 };
    const failedTotal = (counts.failed || 0) + (counts.uncertain || 0);

    // 1. 蓄水池待展开批次
    if (batch.in_reservoir && batch.dispatch_id) {
      return html`
        <yukilog-button
          size="xs"
          tone="primary"
          data-act="send-now"
          data-batch-key="${batch.batch_key}"
        >${c.batchSendNow}</yukilog-button>
        <yukilog-button
          size="xs"
          tone="danger"
          data-act="cancel-batch"
          data-batch-key="${batch.batch_key}"
        >${c.batchCancel}</yukilog-button>
      `;
    }

    // 2. 已展开正式批次
    if (!batch.in_reservoir && batch.dispatch_id) {
      return html`
        ${failedTotal > 0
          ? html`<yukilog-button
              size="xs"
              tone="secondary"
              data-act="retry-batch"
              data-batch-key="${batch.batch_key}"
            >${c.batchRetryFailed(failedTotal)}</yukilog-button>`
          : ''}
        ${counts.pending > 0
          ? html`<yukilog-button
              size="xs"
              tone="danger"
              data-act="cancel-batch"
              data-batch-key="${batch.batch_key}"
            >${c.batchCancel}</yukilog-button>`
          : ''}
      `;
    }

    // 3. 单条事务性投递（确认信 / 评论回复 / 孤儿单行）
    if (batch.delivery_id && !batch.dispatch_id) {
      return html`
        ${batch.status !== 'sent'
          ? html`<yukilog-button
              size="xs"
              tone="secondary"
              data-act="retry-single"
              data-batch-key="${batch.batch_key}"
            >${c.retry}</yukilog-button>`
          : ''}
        ${batch.status !== 'sent' && batch.status !== 'cancelled'
          ? html`<yukilog-button
              size="xs"
              tone="danger"
              data-act="cancel-single"
              data-batch-key="${batch.batch_key}"
            >${c.cancel}</yukilog-button>`
          : ''}
      `;
    }

    return '';
  }

  #renderDrawerContent(batch) {
    const c = ADMIN_COPY.subscriptions;

    if (batch.in_reservoir) {
      return html`<p class="drawer-notice">${c.batchNoRecipientsYet}</p>`;
    }

    const entry = this.#recipientCache.get(batch.batch_key);
    if (!entry || entry.status === 'loading') {
      return html`
        <div class="drawer-loading">
          <yukilog-skeleton lines="3" height="28"></yukilog-skeleton>
          <span>${c.batchLoadingRecipients}</span>
        </div>
      `;
    }

    if (entry.status === 'error') {
      return html`
        <div class="drawer-error">
          <span>${entry.error || COMMON_COPY.status.networkError}</span>
          <yukilog-button
            size="xs"
            tone="secondary"
            data-act="reload-drawer"
            data-batch-key="${batch.batch_key}"
          >${COMMON_COPY.actions.refresh}</yukilog-button>
        </div>
      `;
    }

    const items = entry.items || [];
    if (!items.length) {
      return html`<p class="drawer-notice">${c.batchNoRecipientsDispatched}</p>`;
    }

    return html`
      <div class="recip-list">
        ${items.map((del) => {
          const email = del.recipient_email || c.unknownRecipient;
          const { local, domain } = splitEmail(email);
          const st = deliveryStatusMeta(del.status);
          const canRetry = del.status !== 'sent' && del.status !== 'sending';
          const canCancel = del.status !== 'sent' && del.status !== 'cancelled';
          return html`
            <div class="recip-row" data-delivery-id="${del.id}">
              ${this.#renderEmailAvatar(email, 'sm')}

              <div class="recip-main">
                <div class="recip-top">
                  <span class="recip-email"><strong>${local}</strong><span class="sub-domain">${domain}</span></span>
                  <span class="recip-meta">
                    <span>${c.attempts(del.attempt_count)}</span>
                    <span aria-hidden="true">·</span>
                    <span>${del.sent_at
                      ? c.sentAt(formatDate(del.sent_at, { withTime: true }))
                      : c.createdAt(formatDate(del.created_at, { withTime: true }))}</span>
                  </span>
                </div>
                ${del.last_error ? html`<p class="recip-err">${del.last_error}</p>` : ''}
              </div>

              <div class="recip-right">
                <span class="s-badge ${st.cls}">${st.label}</span>
                <div class="recip-ops">
                  ${canRetry
                    ? html`<yukilog-button
                        size="xs"
                        tone="secondary"
                        data-act="retry-recip"
                        data-batch-key="${batch.batch_key}"
                        data-delivery-id="${del.id}"
                      >${c.retry}</yukilog-button>`
                    : ''}
                  ${canCancel
                    ? html`<yukilog-button
                        size="xs"
                        tone="danger"
                        data-act="cancel-recip"
                        data-batch-key="${batch.batch_key}"
                        data-delivery-id="${del.id}"
                      >${c.cancel}</yukilog-button>`
                    : ''}
                </div>
              </div>
            </div>
          `;
        })}
      </div>
    `;
  }

  #findBatch(batchKey) {
    return this.#dispatches.find((b) => b.batch_key === batchKey) || null;
  }

  #findDrawerHost(batchKey) {
    const host = this.$('#del-list-host');
    if (!host) return null;
    for (const el of host.querySelectorAll('[data-drawer-body]')) {
      if (el.dataset.drawerBody === batchKey) return el;
    }
    return null;
  }

  #renderDrawerSlot(batchKey) {
    const drawerHost = this.#findDrawerHost(batchKey);
    const batch = this.#findBatch(batchKey);
    if (!drawerHost || !batch) return;
    renderInto(drawerHost, this.#renderDrawerContent(batch));
    this.#bindAvatarEvents(drawerHost);
    this.#bindDrawerEvents(drawerHost, batchKey);
  }

  async #loadBatchRecipients(batchKey, { force = false, silent = false } = {}) {
    const existing = this.#recipientCache.get(batchKey);
    if (!force && existing && existing.status === 'loaded' && !existing.stale) {
      return;
    }
    const seq = ++this.#recipientSeq;
    const preserveLoaded = silent && existing?.status === 'loaded';
    this.#recipientCache.set(batchKey, {
      status: preserveLoaded ? 'loaded' : 'loading',
      items: preserveLoaded ? existing.items : [],
      refreshing: true,
      stale: false,
      seq,
    });
    if (!preserveLoaded) {
      this.#renderDrawerSlot(batchKey);
    }

    try {
      const items = await adminApi.listBatchDeliveries(batchKey);
      const cur = this.#recipientCache.get(batchKey);
      if (!this.isConnected || (cur && cur.seq !== seq)) return;
      this.#recipientCache.set(batchKey, {
        status: 'loaded',
        items: Array.isArray(items) ? items : [],
        refreshing: false,
        stale: false,
        seq,
      });
      if (this.#expandedKeys.has(batchKey)) {
        this.#renderDrawerSlot(batchKey);
      }
    } catch (err) {
      const cur = this.#recipientCache.get(batchKey);
      if (!this.isConnected || (cur && cur.seq !== seq)) return;
      if (!preserveLoaded) {
        this.#recipientCache.set(batchKey, {
          status: 'error',
          items: [],
          error: err?.message || COMMON_COPY.status.networkError,
          refreshing: false,
          stale: false,
          seq,
        });
        if (this.#expandedKeys.has(batchKey)) {
          this.#renderDrawerSlot(batchKey);
        }
      }
    }
  }

  #toggleBatchDrawer(batchKey, btn) {
    const batch = this.#findBatch(batchKey);
    if (!batch) return;
    const c = ADMIN_COPY.subscriptions;
    const card = btn.closest('.batch-card');
    const wrap = card?.querySelector('.batch-drawer-wrap');
    const willOpen = !this.#expandedKeys.has(batchKey);

    if (willOpen) {
      this.#expandedKeys.add(batchKey);
      if (card) card.classList.add('is-expanded');
      if (wrap) wrap.removeAttribute('inert');
      btn.classList.add('is-open');
      btn.setAttribute('aria-expanded', 'true');
      const labelEl = btn.querySelector('.expand-label');
      if (labelEl) labelEl.textContent = c.batchCollapse;

      this.#renderDrawerSlot(batchKey);
      if (!batch.in_reservoir) {
        void this.#loadBatchRecipients(batchKey);
      }
    } else {
      this.#expandedKeys.delete(batchKey);
      if (card) card.classList.remove('is-expanded');
      if (wrap) wrap.setAttribute('inert', '');
      btn.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      const labelEl = btn.querySelector('.expand-label');
      if (labelEl) labelEl.textContent = c.batchExpand;
    }
  }

  async #handleSendNow(batch, btn) {
    if (!batch?.dispatch_id) return;
    const c = ADMIN_COPY.subscriptions;
    const ok = await confirmModal({
      title: c.batchSendNowConfirmTitle,
      message: c.batchSendNowConfirmMsg(batch.target_title, batch.estimated_recipients || 0),
      confirmText: c.batchSendNow,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'primary',
    });
    if (!ok) return;

    btn.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.sendDispatchNow(batch.dispatch_id);
        adminStore.notifyDispatchesChanged(updated);
      }, c.batchSentNowToast);
    } catch {
      btn.removeAttribute('loading');
    }
  }

  async #handleCancelBatch(batch, btn) {
    if (!batch?.dispatch_id) return;
    const c = ADMIN_COPY.subscriptions;
    const ok = await confirmModal({
      title: c.batchCancelConfirmTitle,
      message: c.batchCancelConfirmMsg(Boolean(batch.in_reservoir)),
      confirmText: c.batchCancel,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!ok) return;

    btn.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.cancelDispatch(batch.dispatch_id);
        adminStore.notifyDispatchesChanged(updated);
      }, c.batchCancelledToast);
    } catch {
      btn.removeAttribute('loading');
    }
  }

  async #handleRetryBatch(batch, btn) {
    if (!batch?.dispatch_id) return;
    const c = ADMIN_COPY.subscriptions;
    const counts = batch.counts || {};
    const uncertain = Number(counts.uncertain) || 0;
    const failedTotal = (Number(counts.failed) || 0) + uncertain;

    if (uncertain > 0) {
      const ok = await confirmModal({
        title: c.batchRetryUncertainTitle,
        message: c.batchRetryUncertainMsg(uncertain, failedTotal),
        confirmText: c.batchRetryFailed(failedTotal),
        cancelText: COMMON_COPY.actions.cancel,
        tone: 'danger',
      });
      if (!ok) return;
    }

    btn.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const res = await adminApi.retryFailedDispatch(batch.dispatch_id);
        toast.success(c.batchRetryOkToast(Number(res?.retried_count) || 0));
        adminStore.notifyDispatchesChanged(res?.batch || null);
      });
    } catch {
      btn.removeAttribute('loading');
    }
  }

  async #handleRetrySingle(batch, btn) {
    if (!batch?.delivery_id) return;
    const c = ADMIN_COPY.subscriptions;
    const uncertain = Number(batch.counts?.uncertain) || 0;

    if (uncertain > 0) {
      const ok = await confirmModal({
        title: c.singleRetryUncertainTitle,
        message: c.singleRetryUncertainMsg,
        confirmText: c.retry,
        cancelText: COMMON_COPY.actions.cancel,
        tone: 'danger',
      });
      if (!ok) return;
    }

    btn.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.retryDelivery(batch.delivery_id);
        adminStore.patchDelivery(updated);
      }, c.retriedToast);
    } catch {
      btn.removeAttribute('loading');
    }
  }

  async #handleCancelSingle(batch, btn) {
    if (!batch?.delivery_id) return;
    const c = ADMIN_COPY.subscriptions;
    btn.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.cancelDelivery(batch.delivery_id);
        adminStore.patchDelivery(updated);
      }, c.cancelledToast);
    } catch {
      btn.removeAttribute('loading');
    }
  }

  async #handleRetryRecipient(batchKey, del, btn) {
    const c = ADMIN_COPY.subscriptions;
    if (del.status === 'uncertain') {
      const ok = await confirmModal({
        title: c.singleRetryUncertainTitle,
        message: c.singleRetryUncertainMsg,
        confirmText: c.retry,
        cancelText: COMMON_COPY.actions.cancel,
        tone: 'danger',
      });
      if (!ok) return;
    }

    btn.setAttribute('loading', '');
    this.#suppressDeliveryPatch = true;
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.retryDelivery(del.id);
        adminStore.patchDelivery(updated);
      }, c.retriedToast);
      void this.#loadBatchRecipients(batchKey, { force: true, silent: true });
      void this.#fetchDispatches({ silent: true, animate: false });
    } catch {
      btn.removeAttribute('loading');
    } finally {
      this.#suppressDeliveryPatch = false;
    }
  }

  async #handleCancelRecipient(batchKey, del, btn) {
    const c = ADMIN_COPY.subscriptions;
    btn.setAttribute('loading', '');
    this.#suppressDeliveryPatch = true;
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.cancelDelivery(del.id);
        adminStore.patchDelivery(updated);
      }, c.cancelledToast);
      void this.#loadBatchRecipients(batchKey, { force: true, silent: true });
      void this.#fetchDispatches({ silent: true, animate: false });
    } catch {
      btn.removeAttribute('loading');
    } finally {
      this.#suppressDeliveryPatch = false;
    }
  }

  #bindDrawerEvents(scope, batchKey) {
    const entry = this.#recipientCache.get(batchKey);
    const itemsMap = new Map((entry?.items || []).map((d) => [d.id, d]));

    for (const btn of scope.querySelectorAll('[data-act="reload-drawer"]')) {
      btn.addEventListener('click', () => {
        void this.#loadBatchRecipients(batchKey, { force: true, silent: false });
      });
    }
    for (const btn of scope.querySelectorAll('[data-act="retry-recip"]')) {
      btn.addEventListener('click', () => {
        const del = itemsMap.get(btn.dataset.deliveryId);
        if (del) void this.#handleRetryRecipient(batchKey, del, btn);
      });
    }
    for (const btn of scope.querySelectorAll('[data-act="cancel-recip"]')) {
      btn.addEventListener('click', () => {
        const del = itemsMap.get(btn.dataset.deliveryId);
        if (del) void this.#handleCancelRecipient(batchKey, del, btn);
      });
    }
  }

  #bindBatchEvents(host) {
    for (const btn of host.querySelectorAll('[data-act="send-now"]')) {
      btn.addEventListener('click', () => {
        const batch = this.#findBatch(btn.dataset.batchKey);
        if (batch) void this.#handleSendNow(batch, btn);
      });
    }
    for (const btn of host.querySelectorAll('[data-act="cancel-batch"]')) {
      btn.addEventListener('click', () => {
        const batch = this.#findBatch(btn.dataset.batchKey);
        if (batch) void this.#handleCancelBatch(batch, btn);
      });
    }
    for (const btn of host.querySelectorAll('[data-act="retry-batch"]')) {
      btn.addEventListener('click', () => {
        const batch = this.#findBatch(btn.dataset.batchKey);
        if (batch) void this.#handleRetryBatch(batch, btn);
      });
    }
    for (const btn of host.querySelectorAll('[data-act="retry-single"]')) {
      btn.addEventListener('click', () => {
        const batch = this.#findBatch(btn.dataset.batchKey);
        if (batch) void this.#handleRetrySingle(batch, btn);
      });
    }
    for (const btn of host.querySelectorAll('[data-act="cancel-single"]')) {
      btn.addEventListener('click', () => {
        const batch = this.#findBatch(btn.dataset.batchKey);
        if (batch) void this.#handleCancelSingle(batch, btn);
      });
    }
    for (const btn of host.querySelectorAll('[data-act="toggle-drawer"]')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.batchKey;
        if (key) this.#toggleBatchDrawer(key, btn);
      });
    }
    for (const head of host.querySelectorAll('.batch-card.is-expandable .batch-head')) {
      head.addEventListener('click', (e) => {
        if (e.target.closest('a, button, yukilog-button, .batch-ops')) return;
        if (window.getSelection?.()?.toString()) return;
        const btn = head.querySelector('[data-act="toggle-drawer"]');
        const key = btn?.dataset.batchKey;
        if (key && btn) this.#toggleBatchDrawer(key, btn);
      });
    }
    for (const drawerHost of host.querySelectorAll('[data-drawer-body]')) {
      const key = drawerHost.dataset.drawerBody;
      if (key && this.#expandedKeys.has(key)) {
        this.#bindDrawerEvents(drawerHost, key);
      }
    }
  }

  #renderDeliveries(direction = 0, animate = true) {
    const host = this.$('#del-list-host');
    const footHost = this.$('#del-foot-host');
    if (!host || !footHost) return;

    const c = ADMIN_COPY.subscriptions;

    if (this.#dispatchesLoading && !this.#dispatchesLoaded) {
      renderInto(
        host,
        html`<div class="del-loading"><yukilog-skeleton lines="5" height="76"></yukilog-skeleton></div>`,
      );
      renderInto(footHost, html`<span class="foot-count">${COMMON_COPY.status.loading}</span>`);
      return;
    }

    if (this.#dispatchesError && !this.#dispatches.length) {
      renderInto(
        host,
        html`
          <div class="del-error-stage">
            <yukilog-empty class="stage-empty" variant="surface" text="${this.#dispatchesError}"></yukilog-empty>
            <yukilog-button size="sm" tone="secondary" data-act="reload-dispatches">
              ${COMMON_COPY.actions.refresh}
            </yukilog-button>
          </div>
        `,
      );
      host.querySelector('[data-act="reload-dispatches"]')?.addEventListener('click', () => {
        void this.#fetchDispatches({ animate: true });
      });
      renderInto(footHost, html`<span class="foot-count">${c.delSummary(0, 1, 1)}</span>`);
      return;
    }

    const total = this.#delTotal;
    const totalPages = this.#delTotalPages;

    if (!total || !this.#dispatches.length) {
      const isFiltered = Boolean(
        this.#delQuery.trim() ||
          this.#delStatus !== 'all' ||
          this.#delChannel !== 'all' ||
          this.#delAction !== 'all',
      );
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
          ${this.#dispatches.map((batch) => {
            const chan = channelBadgeMeta(batch.channel);
            const st = batchStatusMeta(batch);
            const expandable = isContentBatch(batch);
            const isExpanded = expandable && this.#expandedKeys.has(batch.batch_key);
            const { href, external } = resolveTargetHref(batch);
            const cardState = batch.in_reservoir
              ? 'is-reservoir'
              : batch.status === 'problem'
                ? 'is-problem'
                : batch.status === 'cancelled'
                  ? 'is-cancelled'
                  : '';
            const showSeriesChip = Boolean(
              batch.channel === 'series' && batch.article_id && batch.series_name,
            );
            const showInlineEmail = Boolean(batch.recipient_email);
            const inlineEmailParts = showInlineEmail ? splitEmail(batch.recipient_email) : null;
            const errTip = batch.last_error && batch.last_error.length > 90
              ? batch.last_error.slice(0, 260)
              : '';

            return html`
              <article class="batch-card ${cardState} ${expandable ? 'is-expandable' : ''} ${isExpanded ? 'is-expanded' : ''}" data-batch-key="${batch.batch_key}">
                <div class="batch-head">
                  <div class="batch-main">
                    <div class="batch-title-row">
                      <span class="chan-pill ${chan.cls}">${chan.label}</span>
                      ${batch.action === 'created'
                        ? html`<span class="act-pill is-created">${c.actionBadgeCreated}</span>`
                        : batch.action === 'updated'
                          ? html`<span class="act-pill is-updated">${c.actionBadgeUpdated}</span>`
                          : ''}
                      ${batch.is_legacy
                        ? html`<span class="act-pill is-legacy">${c.legacyBadge}</span>`
                        : ''}
                      ${href
                        ? external
                          ? html`<a class="batch-title is-link" href="${href}" target="_blank" rel="noopener noreferrer">${batch.target_title}</a>`
                          : html`<a class="batch-title is-link" href="${href}">${batch.target_title}</a>`
                        : html`<span class="batch-title">${batch.target_title}</span>`}
                      ${showSeriesChip
                        ? html`
                            <span class="series-chip">
                              <yukilog-icon name="series" size="11"></yukilog-icon>
                              <span>${batch.series_name}</span>
                            </span>
                          `
                        : ''}
                      ${inlineEmailParts
                        ? html`
                            <span class="batch-inline-email">
                              <strong>${inlineEmailParts.local}</strong><span class="sub-domain">${inlineEmailParts.domain}</span>
                            </span>
                          `
                        : ''}
                    </div>

                    ${batch.update_note
                      ? html`<p class="batch-note"><span class="batch-note-prefix">${c.notePrefix}</span>${batch.update_note}</p>`
                      : ''}

                    <div class="batch-meta">
                      ${this.#renderBatchTimestamp(batch)}
                      <span aria-hidden="true">·</span>
                      ${this.#renderBatchProgress(batch)}
                    </div>

                    ${batch.last_error
                      ? errTip
                        ? html`<p class="batch-err" data-tip="${errTip}">${batch.last_error}</p>`
                        : html`<p class="batch-err">${batch.last_error}</p>`
                      : ''}
                  </div>

                  <div class="batch-right">
                    <span class="s-badge ${st.cls}">${st.label}</span>
                    <div class="batch-ops">${this.#renderBatchOps(batch)}</div>
                    ${expandable
                      ? html`
                          <button
                            class="batch-expand-btn ${isExpanded ? 'is-open' : ''}"
                            type="button"
                            data-act="toggle-drawer"
                            data-batch-key="${batch.batch_key}"
                            aria-expanded="${isExpanded ? 'true' : 'false'}"
                          >
                            <span class="expand-label">${isExpanded ? c.batchCollapse : c.batchExpand}</span>
                            <yukilog-icon class="expand-chevron" name="chevron-down" size="13"></yukilog-icon>
                          </button>
                        `
                      : ''}
                  </div>
                </div>

                ${expandable
                  ? html`
                      <div class="batch-drawer-wrap" ${isExpanded ? '' : 'inert'}>
                        <div class="batch-drawer-inner">
                          <div class="batch-drawer" data-drawer-body="${batch.batch_key}">
                            ${isExpanded ? this.#renderDrawerContent(batch) : ''}
                          </div>
                        </div>
                      </div>
                    `
                  : ''}
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.delSummary(total, this.#delPage, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-deliveries" page="${this.#delPage}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    this.#bindAvatarEvents(host);
    this.#bindBatchEvents(host);

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goDelPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.batch-card'), { direction, stagger: 18, distance: 10, duration: 220 });
    }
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

      <!-- Tab 1: 订阅者 -->
      <section class="tab-pane ${this.#tab === 'subscribers' ? '' : 'is-hidden'}" id="sub-pane">
        <div class="filter-bar">
          <yukilog-segmented id="sub-status" value="${this.#subStatus}" memory-key="admin:sub-status"></yukilog-segmented>
          <yukilog-select class="filter-sel" id="sub-channel" align="right" placeholder="${c.channelAll}"></yukilog-select>
        </div>
        <div class="pane-stage" id="sub-grid-host"></div>
        <footer class="showcase-foot" id="sub-foot-host"></footer>
      </section>

      <!-- Tab 2: 投递记录（聚合推送管理器） -->
      <section class="tab-pane ${this.#tab === 'deliveries' ? '' : 'is-hidden'}" id="del-pane">
        <div class="dispatch-filter-card">
          <div class="channel-strip" id="del-channel-strip"></div>
          <div class="filter-subrow">
            <yukilog-segmented id="del-status" value="${this.#delStatus}" memory-key="admin:del-status"></yukilog-segmented>
            <yukilog-select class="filter-sel" id="del-action" align="right" placeholder="${c.delActionAll}"></yukilog-select>
          </div>
        </div>
        <div class="pane-stage" id="del-list-host"></div>
        <footer class="showcase-foot" id="del-foot-host"></footer>
      </section>
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    this.#syncSubControls();
    this.#syncDelControls();

    this.#subFitReady = false;
    this.#delFitReady = false;
    this.#lastDelViewport = { w: window.innerWidth, h: window.innerHeight };

    this.#subFit = observePageFit(
      this.$('#sub-grid-host'),
      {
        getColumns: () => (window.innerWidth > 960 ? 2 : 1),
        rowHeight: 142,
        rowGap: 12,
        footReserve: 80,
        minRows: 2,
        min: 4,
        max: 24,
        fallback: 8,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#subPageSize) return;
        if (!this.#subFitReady || this.#switchingTab) {
          this.#subPageSize = nextSize;
          return;
        }
        if (this.#pinnedSubPage > 0) {
          this.#subPageSize = nextSize;
          this.#subPage = this.#pinnedSubPage;
          this.#pinnedSubPage = 0;
        } else {
          const anchor = (this.#subPage - 1) * this.#subPageSize;
          this.#subPageSize = nextSize;
          this.#subPage = Math.floor(anchor / nextSize) + 1;
          if (this.#tab === 'subscribers') this.#syncHash();
        }
        if (this.#tab === 'subscribers') {
          this.#renderSubscribers(0, false);
        }
      },
    );

    this.#delFit = observePageFit(
      this.$('#del-list-host'),
      {
        getColumns: () => 1,
        rowHeight: 88,
        rowGap: 10,
        footReserve: 80,
        minRows: 4,
        min: 5,
        max: 25,
        fallback: 10,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#delPageSize) return;
        if (!this.#delFitReady || this.#switchingTab) {
          this.#delPageSize = nextSize;
          return;
        }
        const viewportUnchanged =
          window.innerWidth === this.#lastDelViewport.w &&
          window.innerHeight === this.#lastDelViewport.h;
        this.#lastDelViewport = { w: window.innerWidth, h: window.innerHeight };
        // 抽屉展开期间若仅因高度变化触发 ResizeObserver，避免打断当前阅读重拉列表
        if (this.#expandedKeys.size > 0 && viewportUnchanged) return;

        if (this.#pinnedDelPage > 0) {
          this.#delPageSize = nextSize;
          this.#delPage = this.#pinnedDelPage;
          this.#pinnedDelPage = 0;
        } else {
          const anchor = (this.#delPage - 1) * this.#delPageSize;
          this.#delPageSize = nextSize;
          this.#delPage = Math.floor(anchor / nextSize) + 1;
          if (this.#tab === 'deliveries') this.#syncHash();
        }
        if (this.#tab === 'deliveries') {
          void this.#fetchDispatches({ silent: true, animate: false });
        }
      },
    );

    if (this.#tab === 'deliveries') {
      this.#delFit.measure();
      this.#delFitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedDelPage = 0;
      });
      void this.#fetchDispatches({ animate: true });
    } else {
      this.#subFit.measure();
      this.#subFitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedSubPage = 0;
      });
      this.#renderSubscribers(0, true);
      // 落入订阅者页时也静默拉一次批次统计，使 Tab 2 徽章即刻显示真实批次数
      void this.#fetchDispatchStatsOnly();
    }

    this.$('#subs-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'subscribers';
        if (next === this.#tab) return;
        this.#clearSearchTimer();
        this.#tab = next;
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'subscribers') {
          this.#stopCountdownTicker();
          this.#syncSubControls();
          this.#switchingTab = true;
          try {
            this.#subFit?.measure();
            this.#subFitReady = true;
          } finally {
            this.#switchingTab = false;
          }
          this.#renderSubscribers(0, true);
        } else {
          this.#syncDelControls();
          this.#switchingTab = true;
          try {
            this.#delFit?.measure();
            this.#delFitReady = true;
          } finally {
            this.#switchingTab = false;
          }
          void this.#fetchDispatches({ animate: true });
        }
      },
      { signal: this.signal },
    );

    this.$('#subs-search')?.addEventListener(
      'input',
      (e) => {
        const val = e.detail?.value ?? '';
        if (this.#tab === 'subscribers') {
          this.#pinnedSubPage = 0;
          this.#subQuery = val;
          this.#subPage = 1;
          this.#syncHash();
          this.#renderSubscribers(0, false);
        } else {
          this.#pinnedDelPage = 0;
          this.#delQuery = val;
          this.#delPage = 1;
          this.#expandedKeys.clear();
          this.#syncHash();
          this.#clearSearchTimer();
          this.#searchTimer = setTimeout(() => {
            this.#searchTimer = 0;
            if (this.isConnected && this.#tab === 'deliveries') {
              void this.#fetchDispatches({ animate: false });
            }
          }, SEARCH_DEBOUNCE_MS);
        }
      },
      { signal: this.signal },
    );

    this.$('#sub-status')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedSubPage = 0;
        this.#subStatus = e.detail?.value || 'all';
        this.#subPage = 1;
        this.#syncHash();
        this.#renderSubscribers(0, true);
      },
      { signal: this.signal },
    );

    this.$('#sub-channel')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedSubPage = 0;
        this.#subChannel = e.detail?.value || 'all';
        this.#subPage = 1;
        this.#syncHash();
        this.#renderSubscribers(0, true);
      },
      { signal: this.signal },
    );

    this.$('#del-status')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedDelPage = 0;
        this.#delStatus = e.detail?.value || 'all';
        this.#delPage = 1;
        this.#expandedKeys.clear();
        this.#syncHash();
        void this.#fetchDispatches({ animate: true });
      },
      { signal: this.signal },
    );

    this.$('#del-action')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedDelPage = 0;
        this.#delAction = e.detail?.value || 'all';
        this.#delPage = 1;
        this.#expandedKeys.clear();
        this.#syncHash();
        void this.#fetchDispatches({ animate: true });
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-subscriptions', YukilogAdminSubscriptions);
