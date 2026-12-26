/**
 * 管理端订阅与投递页：<yukilog-admin-subscriptions>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（订阅者 / 投递记录）+ 双 Tab 通用实时搜索；
 * - 订阅者 Tab：状态分段 + 频道（文章/系列/动态）筛选 + 视口自适应双列展柜（QQ 数字邮箱自动拉取真实头像 + 首字渐变兜底 + 点击投递数直达该邮箱记录）+ 吸底 <yukilog-pager>；
 * - 投递记录 Tab：状态分段 + 邮件类型筛选 + 清晰展示收件人/关联文章或动态/发送时间与错误 + 单行原地重试/取消 + 视口自适应列表与吸底 <yukilog-pager>（键盘 ←/→ 翻页）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { paletteFor } from '../../shared/components/cover.js';
import { adminApi } from '../api/client.js';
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
  delKind: 'all',
  q: '',
  page: 1,
});
const VALID_TABS = new Set(['subscribers', 'deliveries']);
const VALID_SUB_STATUS = new Set(['all', 'active', 'pending', 'unsubscribed']);
const VALID_CHANNELS = new Set(['all', 'articles', 'series', 'dynamics']);
const VALID_DEL_STATUS = new Set(['all', 'sent', 'pending', 'problem', 'cancelled']);
const VALID_DEL_KIND = new Set(['all', 'confirmation', 'reply', 'article', 'dynamic']);

const sheet = await loadStyleSheet(new URL('./subscriptions.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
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

function cleanSnippet(raw) {
  return String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, COMMON_COPY.mediaToken.imagePlaceholder)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 42);
}

function isConfirmDelivery(del) {
  return del?.kind === 'confirm_subscription' || del?.kind === 'confirmation';
}

function isReplyDelivery(del) {
  return del?.kind === 'comment_reply';
}

function isArticleDelivery(del) {
  if (isConfirmDelivery(del) || isReplyDelivery(del)) return false;
  return del?.kind === 'article_published' || Boolean(del?.article_id);
}

function isDynamicDelivery(del) {
  if (isConfirmDelivery(del) || isReplyDelivery(del)) return false;
  return del?.kind === 'dynamic_published' || Boolean(del?.dynamic_id);
}

export class YukilogAdminSubscriptions extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'subscribers'; // subscribers | deliveries

  #subStatus = 'all'; // all | active | pending | unsubscribed
  #subChannel = 'all'; // all | articles | series | dynamics
  #subQuery = '';
  #subPage = 1;
  #subPageSize = 8;
  #subFit = null;
  #subTotalPages = 1;

  #delStatus = 'all'; // all | sent | pending | problem | cancelled
  #delKind = 'all'; // all | confirmation | reply | article | dynamic
  #delQuery = '';
  #delPage = 1;
  #delPageSize = 10;
  #delFit = null;
  #delTotalPages = 1;
  #subFitReady = false;
  #delFitReady = false;
  #pinnedSubPage = 0;
  #pinnedDelPage = 0;
  #switchingTab = false;

  #pendingDeleteSub = null;

  #applyParams(params, { pinPages = false } = {}) {
    const rawTab = params.get('tab') || '';
    const nextTab = VALID_TABS.has(rawTab) ? rawTab : 'subscribers';
    const rawStatus = params.get('status') || '';
    const rawDelStatus = params.get('delStatus') || '';
    const rawChannel = params.get('channel') || '';
    const rawDelKind = params.get('delKind') || params.get('kind') || '';
    const rawQ = params.get('q') || '';
    const rawPage = parsePageParam(params.get('page'));

    let nextSubStatus = this.#subStatus;
    let nextSubChannel = this.#subChannel;
    let nextSubQuery = this.#subQuery;
    let nextSubPage = this.#subPage;
    let nextDelStatus = this.#delStatus;
    let nextDelKind = this.#delKind;
    let nextDelQuery = this.#delQuery;
    let nextDelPage = this.#delPage;

    if (nextTab === 'deliveries') {
      nextDelStatus = VALID_DEL_STATUS.has(rawDelStatus)
        ? rawDelStatus
        : VALID_DEL_STATUS.has(rawStatus)
          ? rawStatus
          : 'all';
      nextDelKind = VALID_DEL_KIND.has(rawDelKind) ? rawDelKind : 'all';
      nextDelQuery = rawQ;
      nextDelPage = rawPage;
      nextSubStatus = rawDelStatus && VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all';
      nextSubChannel = VALID_CHANNELS.has(rawChannel) ? rawChannel : 'all';
      nextSubQuery = '';
      nextSubPage = 1;
    } else {
      nextSubStatus = VALID_SUB_STATUS.has(rawStatus) ? rawStatus : 'all';
      nextSubChannel = VALID_CHANNELS.has(rawChannel) ? rawChannel : 'all';
      nextSubQuery = rawQ;
      nextSubPage = rawPage;
      nextDelStatus = VALID_DEL_STATUS.has(rawDelStatus) ? rawDelStatus : 'all';
      nextDelKind = VALID_DEL_KIND.has(rawDelKind) ? rawDelKind : 'all';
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
      nextDelKind !== this.#delKind ||
      nextDelQuery !== this.#delQuery ||
      nextDelPage !== this.#delPage;

    this.#tab = nextTab;
    this.#subStatus = nextSubStatus;
    this.#subChannel = nextSubChannel;
    this.#subQuery = nextSubQuery;
    this.#subPage = nextSubPage;
    this.#delStatus = nextDelStatus;
    this.#delKind = nextDelKind;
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
          delKind: this.#delKind,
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

    this.#syncTabs();
    this.#syncTabPanes();
    if (this.#tab === 'subscribers') {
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
      this.#renderDeliveries(0, true);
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
        this.#syncTabs();
        if (kind === 'delivery-patch') {
          this.#handleDeliveryPatch(event.detail.delivery);
          return;
        }
        if (this.#tab === 'subscribers') {
          this.#syncSubControls();
          this.#renderSubscribers(0, false);
        } else {
          this.#syncDelControls();
          this.#renderDeliveries(0, false);
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#sub-delete-modal')?.open) return;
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
    this.#syncHash();
    this.#renderDeliveries(dir, true);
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
    tabs.items = [
      { value: 'subscribers', label: c.tabSubscribers, count: adminStore.subscribers.length },
      { value: 'deliveries', label: c.tabDeliveries, count: adminStore.deliveries.length },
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

    // 统计每位订阅者的投递次数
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
            const delCount = delCountBySub.get(sub.id) || 0;
            return html`
              <article class="sub-card">
                <div class="sub-top">
                  ${this.#renderEmailAvatar(sub.email, 'md')}

                  <div class="sub-main">
                    <div class="sub-email-row">
                      <span class="sub-email">
                        <strong>${local}</strong><span class="sub-domain">${domain}</span>
                      </span>
                      <span class="s-badge ${statusTone}">${COMMON_COPY.status[sub.status] || sub.status}</span>
                    </div>

                    <div class="sub-channels">
                      ${sub.subscribe_articles
                        ? html`<button class="chan-pill is-sky ${this.#subChannel === 'articles' ? 'is-active' : ''}" type="button" data-pick-chan="articles">${c.channelArticles}</button>`
                        : ''}
                      ${sub.subscribe_series
                        ? html`<button class="chan-pill is-indigo ${this.#subChannel === 'series' ? 'is-active' : ''}" type="button" data-pick-chan="series">${c.channelSeries}</button>`
                        : ''}
                      ${sub.subscribe_dynamics
                        ? html`<button class="chan-pill is-rose ${this.#subChannel === 'dynamics' ? 'is-active' : ''}" type="button" data-pick-chan="dynamics">${c.channelDynamics}</button>`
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
        this.#pinnedDelPage = 0;
        this.#tab = 'deliveries';
        this.#delQuery = email;
        this.#delStatus = 'all';
        this.#delKind = 'all';
        this.#delPage = 1;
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
        this.#renderDeliveries(0, true);
      });
    }

    for (const btn of host.querySelectorAll('[data-del-sub]')) {
      btn.addEventListener('click', () => {
        this.#pendingDeleteSub = { id: btn.dataset.delSub, email: btn.dataset.email || '' };
        const msg = this.$('#sub-delete-msg');
        if (msg) msg.textContent = c.deleteSubscriberConfirm(this.#pendingDeleteSub.email);
        const modal = this.$('#sub-delete-modal');
        if (modal) modal.open = true;
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goSubPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.sub-card'), { direction, stagger: 20, distance: 10, duration: 220 });
    }
  }

  // ===== Tab 2: 投递记录 =====

  #deliveryContext(del, subMap, artMap, dynMap) {
    const c = ADMIN_COPY.subscriptions;
    const recipient = del.recipient_email || subMap.get(del.subscriber_id)?.email || c.unknownRecipient;
    if (isConfirmDelivery(del)) {
      return {
        recipient,
        kindLabel: c.kindBadgeConfirm,
        kindTone: 'is-muted',
        targetText: c.confirmMailDesc,
        targetHref: '',
      };
    }
    if (isReplyDelivery(del)) {
      const art = del.article_id ? artMap.get(del.article_id) : null;
      const dyn = del.dynamic_id ? dynMap.get(del.dynamic_id) : null;
      const targetText = art
        ? `${c.replyMailDesc} · 《${art.title}》`
        : dyn
          ? `${c.replyMailDesc} · ${cleanSnippet(dyn.content_markdown) || c.deletedDynamic}`
          : c.replyMailDesc;
      const targetHref = art ? `#/articles/${art.id}` : dyn ? `#/dynamics/${dyn.id}` : '#/comments';
      return {
        recipient,
        kindLabel: c.kindBadgeReply,
        kindTone: 'is-amber',
        targetText,
        targetHref,
      };
    }
    if (del.article_id) {
      const art = artMap.get(del.article_id);
      const isSeries = Boolean(art?.series_id);
      return {
        recipient,
        kindLabel: isSeries ? c.kindBadgeSeries : c.kindBadgeArticle,
        kindTone: isSeries ? 'is-indigo' : 'is-sky',
        targetText: art ? `《${art.title}》` : c.deletedArticle,
        targetHref: art ? `#/articles/${art.id}` : '',
      };
    }
    if (del.dynamic_id) {
      const dyn = dynMap.get(del.dynamic_id);
      return {
        recipient,
        kindLabel: c.kindBadgeDynamic,
        kindTone: 'is-rose',
        targetText: dyn ? cleanSnippet(dyn.content_markdown) : c.deletedDynamic,
        targetHref: dyn ? `#/dynamics/${dyn.id}` : '',
      };
    }
    return {
      recipient,
      kindLabel: del.kind,
      kindTone: 'is-muted',
      targetText: '',
      targetHref: '',
    };
  }

  #matchesDelFilters(del, ctx) {
    if (this.#delStatus === 'sent' && del.status !== 'sent') return false;
    if (this.#delStatus === 'pending' && !['pending', 'sending'].includes(del.status)) return false;
    if (this.#delStatus === 'problem' && !['failed', 'uncertain'].includes(del.status)) return false;
    if (this.#delStatus === 'cancelled' && del.status !== 'cancelled') return false;

    if (this.#delKind === 'confirmation' && !isConfirmDelivery(del)) return false;
    if (this.#delKind === 'reply' && !isReplyDelivery(del)) return false;
    if (this.#delKind === 'article' && !isArticleDelivery(del)) return false;
    if (this.#delKind === 'dynamic' && !isDynamicDelivery(del)) return false;

    const q = this.#delQuery.trim().toLowerCase();
    if (q) {
      const hay = `${ctx.recipient} ${ctx.targetText} ${del.last_error || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  #syncDelControls() {
    const c = ADMIN_COPY.subscriptions;
    const all = adminStore.deliveries;

    const seg = this.$('#del-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.delStatusAll, count: all.length },
        { value: 'sent', label: c.delStatusSent, count: all.filter((d) => d.status === 'sent').length },
        { value: 'pending', label: c.delStatusPending, count: all.filter((d) => ['pending', 'sending'].includes(d.status)).length },
        { value: 'problem', label: c.delStatusProblem, count: all.filter((d) => ['failed', 'uncertain'].includes(d.status)).length },
        { value: 'cancelled', label: c.delStatusCancelled, count: all.filter((d) => d.status === 'cancelled').length },
      ];
      seg.value = this.#delStatus;
    }

    const kindSel = this.$('#del-kind');
    if (kindSel) {
      kindSel.options = [
        { value: 'all', label: c.delKindAll, meta: String(all.length) },
        { value: 'article', label: c.delKindArticle, meta: String(all.filter(isArticleDelivery).length) },
        { value: 'dynamic', label: c.delKindDynamic, meta: String(all.filter(isDynamicDelivery).length) },
        { value: 'reply', label: c.delKindReply, meta: String(all.filter(isReplyDelivery).length) },
        { value: 'confirmation', label: c.delKindConfirm, meta: String(all.filter(isConfirmDelivery).length) },
      ];
      kindSel.value = this.#delKind;
    }
  }

  #renderDelStatusBadge(del) {
    const cls =
      del.status === 'sent'
        ? 'is-pub'
        : del.status === 'failed'
          ? 'is-danger'
          : del.status === 'cancelled'
            ? 'is-muted'
            : del.status === 'pending' || del.status === 'sending'
              ? 'is-sky'
              : 'is-warn';
    return html`<span class="s-badge ${cls}">${COMMON_COPY.status[del.status] || del.status}</span>`;
  }

  #renderDelOps(del) {
    const c = ADMIN_COPY.subscriptions;
    return html`
      ${del.status !== 'sent' && del.status !== 'sending'
        ? html`<yukilog-button size="sm" tone="secondary" data-retry="${del.id}">${c.retry}</yukilog-button>`
        : ''}
      ${del.status !== 'sent' && del.status !== 'cancelled'
        ? html`<yukilog-button size="sm" tone="danger" data-cancel="${del.id}">${c.cancel}</yukilog-button>`
        : ''}
    `;
  }

  #handleDeliveryPatch(del) {
    if (this.#tab !== 'deliveries') return;
    this.#syncDelControls();
    const row = this.$(`article.del-row[data-del-id="${del.id}"]`);
    const subMap = new Map(adminStore.subscribers.map((s) => [s.id, s]));
    const artMap = new Map(adminStore.articles.map((a) => [a.id, a]));
    const dynMap = new Map(adminStore.dynamics.map((d) => [d.id, d]));
    const ctx = this.#deliveryContext(del, subMap, artMap, dynMap);

    if (row && this.#matchesDelFilters(del, ctx)) {
      const statusSlot = row.querySelector('.del-status-slot');
      if (statusSlot) renderInto(statusSlot, this.#renderDelStatusBadge(del));
      const opsSlot = row.querySelector('.del-ops');
      if (opsSlot) {
        renderInto(opsSlot, this.#renderDelOps(del));
        this.#bindDelOps(opsSlot);
      }
      return;
    }
    this.#renderDeliveries(0, false);
  }

  #bindDelOps(scope) {
    const c = ADMIN_COPY.subscriptions;
    for (const btn of scope.querySelectorAll('[data-retry]')) {
      btn.addEventListener('click', () => {
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.retryDelivery(btn.dataset.retry);
            adminStore.patchDelivery(updated);
          }, c.retriedToast)
          .catch(() => btn.removeAttribute('loading'));
      });
    }
    for (const btn of scope.querySelectorAll('[data-cancel]')) {
      btn.addEventListener('click', () => {
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.cancelDelivery(btn.dataset.cancel);
            adminStore.patchDelivery(updated);
          }, c.cancelledToast)
          .catch(() => btn.removeAttribute('loading'));
      });
    }
  }

  #renderDeliveries(direction = 0, animate = true) {
    const host = this.$('#del-list-host');
    const footHost = this.$('#del-foot-host');
    if (!host || !footHost) return;

    const c = ADMIN_COPY.subscriptions;
    const subMap = new Map(adminStore.subscribers.map((s) => [s.id, s]));
    const artMap = new Map(adminStore.articles.map((a) => [a.id, a]));
    const dynMap = new Map(adminStore.dynamics.map((d) => [d.id, d]));

    const enriched = adminStore.deliveries
      .map((del) => ({ del, ctx: this.#deliveryContext(del, subMap, artMap, dynMap) }))
      .filter(({ del, ctx }) => this.#matchesDelFilters(del, ctx));

    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#delPageSize));
    this.#delTotalPages = totalPages;
    const prevPage = this.#delPage;
    if (this.#delPage > totalPages) this.#delPage = totalPages;
    if (this.#delFitReady && !this.#pinnedDelPage && this.#tab === 'deliveries' && this.#delPage !== prevPage) {
      this.#syncHash();
    }

    if (!total) {
      renderInto(
        host,
        html`<yukilog-empty class="stage-empty" variant="surface" text="${this.#delQuery || this.#delStatus !== 'all' || this.#delKind !== 'all' ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.delSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#delPage - 1) * this.#delPageSize;
    const pageItems = enriched.slice(start, start + this.#delPageSize);

    renderInto(
      host,
      html`
        <div class="del-list">
          ${pageItems.map(({ del, ctx }) => {
            const { local, domain } = splitEmail(ctx.recipient);
            return html`
              <article class="del-row" data-del-id="${del.id}">
                ${this.#renderEmailAvatar(ctx.recipient, 'sm')}

                <div class="del-main">
                  <div class="del-top">
                    <span class="chan-pill ${ctx.kindTone}">${ctx.kindLabel}</span>
                    <span class="del-recipient"><strong>${local}</strong><span class="sub-domain">${domain}</span></span>
                    ${ctx.targetText
                      ? ctx.targetHref
                        ? html`<a class="del-target" href="${ctx.targetHref}">${ctx.targetText}</a>`
                        : html`<span class="del-target is-plain">${ctx.targetText}</span>`
                      : ''}
                  </div>

                  <div class="del-meta">
                    <span>${c.attempts(del.attempt_count)}</span>
                    <span>·</span>
                    <span>${del.sent_at
                      ? c.sentAt(formatDate(del.sent_at, { withTime: true }))
                      : c.createdAt(formatDate(del.created_at, { withTime: true }))}</span>
                    ${del.last_error ? html`<span class="del-err">· ${del.last_error}</span>` : ''}
                  </div>
                </div>

                <div class="del-right">
                  <span class="del-status-slot">${this.#renderDelStatusBadge(del)}</span>
                  <div class="del-ops">${this.#renderDelOps(del)}</div>
                </div>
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
    for (const ops of host.querySelectorAll('.del-ops')) {
      this.#bindDelOps(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goDelPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(host.querySelectorAll('.del-row'), { direction, stagger: 18, distance: 10, duration: 220 });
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

      <!-- Tab 2: 投递记录 -->
      <section class="tab-pane ${this.#tab === 'deliveries' ? '' : 'is-hidden'}" id="del-pane">
        <div class="filter-bar">
          <yukilog-segmented id="del-status" value="${this.#delStatus}" memory-key="admin:del-status"></yukilog-segmented>
          <yukilog-select class="filter-sel" id="del-kind" align="right" placeholder="${c.delKindAll}"></yukilog-select>
        </div>
        <div class="pane-stage" id="del-list-host"></div>
        <footer class="showcase-foot" id="del-foot-host"></footer>
      </section>

      <yukilog-modal id="sub-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="sub-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    this.#syncSubControls();
    this.#syncDelControls();

    this.#subFitReady = false;
    this.#delFitReady = false;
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
        rowHeight: 68,
        rowGap: 8,
        footReserve: 80,
        minRows: 4,
        min: 5,
        max: 30,
        fallback: 10,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#delPageSize) return;
        if (!this.#delFitReady || this.#switchingTab) {
          this.#delPageSize = nextSize;
          return;
        }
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
          this.#renderDeliveries(0, false);
        }
      },
    );

    if (this.#tab === 'deliveries') {
      this.#delFit.measure();
      this.#delFitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedDelPage = 0;
      });
      this.#renderDeliveries(0, true);
    } else {
      this.#subFit.measure();
      this.#subFitReady = true;
      requestAnimationFrame(() => {
        this.#pinnedSubPage = 0;
      });
      this.#renderSubscribers(0, true);
    }

    this.$('#subs-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'subscribers';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'subscribers') {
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
          this.#renderDeliveries(0, true);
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
          this.#syncHash();
          this.#renderDeliveries(0, false);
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
        this.#syncHash();
        this.#renderDeliveries(0, true);
      },
      { signal: this.signal },
    );

    this.$('#del-kind')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedDelPage = 0;
        this.#delKind = e.detail?.value || 'all';
        this.#delPage = 1;
        this.#syncHash();
        this.#renderDeliveries(0, true);
      },
      { signal: this.signal },
    );

    const modal = this.$('#sub-delete-modal');
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDeleteSub = null;
        if (modal) modal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const target = this.#pendingDeleteSub;
        this.#pendingDeleteSub = null;
        if (modal) modal.open = false;
        if (!target) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteSubscriber(target.id);
          adminStore.removeSubscriber(target.id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-subscriptions', YukilogAdminSubscriptions);
