/**
 * 邮件中心 Tab 3：统一发件箱日志（MailOutboxTab）。
 * - 覆盖全部 16 种 DeliveryKind（友链、评论、订阅、推送批次与测试邮件）与 6 种状态；
 * - 持久化筛选外壳：<yukilog-filter-bar> + 搜索 <yukilog-input> + <yukilog-select>（类型/状态）绝不重建丢焦；
 * - 支持错误详情原地展开/收起、上下文内容快捷跳转、取消任务与安全重试；
 * - 对状态为 `uncertain`（待核对）的记录执行重试前强制弹出 confirmModal() 警告可能重复投递，确认后携带 `{ confirm_uncertain: true }` 提交。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { animateStagger } from '../../../shared/core/motion.js';
import { navigateHash } from '../../../shared/core/router.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 280;

const ALL_DELIVERY_KINDS = Object.freeze([
  'friend_approved',
  'friend_rejected',
  'friend_auto_hidden',
  'friend_auto_restored',
  'comment_approved',
  'comment_reply',
  'confirm_subscription',
  'article_created',
  'article_updated',
  'series_created',
  'series_updated',
  'dynamic_created',
  'dynamic_updated',
  'article_published',
  'dynamic_published',
  'test_email',
]);

const ALL_STATUSES = Object.freeze(['pending', 'sending', 'sent', 'failed', 'uncertain', 'cancelled']);

export const VALID_OUTBOX_KINDS = new Set(['all', ...ALL_DELIVERY_KINDS]);
export const VALID_OUTBOX_STATUSES = new Set(['all', ...ALL_STATUSES]);

function statusBadgeTone(status) {
  switch (status) {
    case 'sent':
      return 'success';
    case 'pending':
      return 'primary';
    case 'sending':
      return 'ink';
    case 'failed':
      return 'danger';
    case 'uncertain':
      return 'warn';
    default:
      return 'default';
  }
}

function kindBadgeTone(kind) {
  if (kind.startsWith('friend_')) return 'secondary';
  if (kind.startsWith('comment_')) return 'primary';
  if (kind === 'test_email') return 'ink';
  if (kind === 'confirm_subscription') return 'success';
  return 'default';
}

function resolveContextJump(item, c) {
  if (item.article_id) {
    return { href: `#/articles/${item.article_id}`, label: c.outboxJumpArticle };
  }
  if (item.series_id) {
    return { href: `#/series/${item.series_id}`, label: c.outboxJumpSeries };
  }
  if (item.dynamic_id) {
    return { href: `#/dynamics/${item.dynamic_id}`, label: c.outboxJumpDynamic };
  }
  if (item.comment_id) {
    return { href: '#/comments', label: c.outboxJumpComment };
  }
  if (item.friend_link_id) {
    return { href: '#/friends', label: c.outboxJumpFriend };
  }
  if (item.dispatch_id) {
    return { href: '#/subscriptions?tab=deliveries', label: c.outboxJumpDispatch };
  }
  return null;
}

export class MailOutboxTab {
  #host;
  #signal;
  #onParamsChange;
  #onMutated;

  #shellMounted = false;
  #loaded = false;
  #loading = false;
  #error = false;
  #data = null;

  #kind = 'all';
  #status = 'all';
  #query = '';
  #page = 1;

  #searchTimer = 0;
  #abort = null;
  #reqSeq = 0;
  #expandedErrors = new Set();

  constructor({ host, signal, onParamsChange, onMutated }) {
    this.#host = host;
    this.#signal = signal;
    this.#onParamsChange = onParamsChange;
    this.#onMutated = onMutated;
  }

  get loaded() {
    return this.#loaded;
  }

  get params() {
    return {
      kind: this.#kind,
      status: this.#status,
      q: this.#query,
      page: this.#page,
    };
  }

  dispose() {
    clearTimeout(this.#searchTimer);
    this.#searchTimer = 0;
    this.#abort?.abort();
    this.#abort = null;
  }

  applyParams({ kind = 'all', status = 'all', q = '', page = 1 } = {}) {
    const nextKind = VALID_OUTBOX_KINDS.has(kind) ? kind : 'all';
    const nextStatus = VALID_OUTBOX_STATUSES.has(status) ? status : 'all';
    const nextQ = String(q || '');
    const parsedPage = Number.parseInt(String(page || '1'), 10);
    const nextPage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    const changed =
      nextKind !== this.#kind ||
      nextStatus !== this.#status ||
      nextQ !== this.#query ||
      nextPage !== this.#page;

    this.#kind = nextKind;
    this.#status = nextStatus;
    this.#query = nextQ;
    this.#page = nextPage;
    if (this.#shellMounted) this.#syncControlsUi();
    return changed;
  }

  async ensureLoaded() {
    this.#mountShell();
    if (!this.#loaded) {
      await this.refresh({ animate: true });
    }
  }

  async refresh({ silent = false, animate = false } = {}) {
    this.#mountShell();
    this.#abort?.abort();
    const controller = new AbortController();
    this.#abort = controller;
    const seq = ++this.#reqSeq;

    if (!silent) {
      this.#loading = true;
      this.#error = false;
      this.#renderBody(0, false);
    }

    const refreshBtn = this.#host.querySelector('#outbox-refresh');
    if (!silent && refreshBtn) refreshBtn.loading = true;

    try {
      const res = await adminApi.listMailOutbox(
        {
          page: this.#page,
          page_size: PAGE_SIZE,
          kind: this.#kind,
          status: this.#status,
          q: this.#query,
        },
        controller.signal,
      );
      if (seq !== this.#reqSeq) return;
      this.#data = res;
      this.#loaded = true;
      this.#error = false;
      const totalPages = Math.max(1, Number(res.total_pages) || 1);
      if (this.#page > totalPages && res.total > 0) {
        this.#page = totalPages;
        this.#onParamsChange?.(this.params);
        void this.refresh({ silent: true, animate: false });
        return;
      }
      this.#syncControlsUi();
      this.#renderBody(0, animate);
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== this.#reqSeq) return;
      if (!silent) {
        this.#error = true;
        this.#renderBody(0, false);
      }
    } finally {
      if (seq === this.#reqSeq) {
        this.#loading = false;
        if (refreshBtn) refreshBtn.loading = false;
      }
    }
  }

  stepPage(delta) {
    const totalPages = Math.max(1, Number(this.#data?.total_pages) || 1);
    const next = Math.max(1, Math.min(totalPages, this.#page + delta));
    if (next === this.#page) return;
    this.#goPage(next);
  }

  #goPage(nextPage) {
    const totalPages = Math.max(1, Number(this.#data?.total_pages) || 1);
    const clamped = Math.max(1, Math.min(totalPages, Number(nextPage) || 1));
    if (clamped === this.#page) return;
    this.#page = clamped;
    this.#onParamsChange?.(this.params);
    void this.refresh({ animate: true });
  }

  #mountShell() {
    if (this.#shellMounted || !this.#host) return;
    this.#shellMounted = true;
    const c = ADMIN_COPY.mail;

    renderInto(
      this.#host,
      html`
        <div class="outbox-pane">
          <yukilog-filter-bar>
            <yukilog-input
              slot="start"
              class="outbox-search"
              id="outbox-search"
              placeholder="${c.outboxSearchPlaceholder}"
              value="${this.#query}"
            ></yukilog-input>

            <div class="outbox-selects">
              <yukilog-select
                class="outbox-select"
                id="outbox-kind"
                placeholder="${c.outboxFilterKindAll}"
              ></yukilog-select>
              <yukilog-select
                class="outbox-select"
                id="outbox-status"
                placeholder="${c.outboxFilterStatusAll}"
              ></yukilog-select>
            </div>

            <div class="outbox-bar-end" slot="end">
              <yukilog-button
                id="outbox-reset"
                class="is-hidden"
                size="sm"
                tone="ghost"
                pill
              >${c.outboxResetFilters}</yukilog-button>
              <yukilog-button
                id="outbox-refresh"
                size="sm"
                tone="secondary"
                pill
                data-tip="${c.refreshTip}"
              >
                <yukilog-icon name="refresh" size="13"></yukilog-icon>
                <span>${c.refreshBtn}</span>
              </yukilog-button>
            </div>
          </yukilog-filter-bar>

          <div class="outbox-body" id="outbox-list-host"></div>
          <footer class="showcase-foot" id="outbox-foot-host"></footer>
        </div>
      `,
    );

    this.#syncControlsUi();
    this.#bindControls();
  }

  #syncControlsUi() {
    const c = ADMIN_COPY.mail;
    const counts = this.#data?.counts || null;

    const searchEl = this.#host.querySelector('#outbox-search');
    if (searchEl && searchEl.value !== this.#query) {
      searchEl.value = this.#query;
    }

    const kindSel = this.#host.querySelector('#outbox-kind');
    if (kindSel) {
      kindSel.options = [
        { value: 'all', label: c.outboxFilterKindAll },
        ...ALL_DELIVERY_KINDS.map((k) => ({
          value: k,
          label: c.outboxKindLabels[k] || k,
        })),
      ];
      kindSel.value = this.#kind;
    }

    const statusSel = this.#host.querySelector('#outbox-status');
    if (statusSel) {
      const metaOf = (s) => {
        if (!counts) return '';
        if (s === 'all') return String(counts.total ?? 0);
        if (s === 'sent') return '';
        return counts[s] !== undefined ? String(counts[s]) : '';
      };
      statusSel.options = [
        { value: 'all', label: c.outboxFilterStatusAll, meta: metaOf('all') },
        ...ALL_STATUSES.map((s) => ({
          value: s,
          label: c.outboxStatusLabels[s] || s,
          meta: metaOf(s),
        })),
      ];
      statusSel.value = this.#status;
    }

    const hasFilters = this.#kind !== 'all' || this.#status !== 'all' || Boolean(this.#query.trim());
    this.#host.querySelector('#outbox-reset')?.classList.toggle('is-hidden', !hasFilters);
  }

  #bindControls() {
    const opts = { signal: this.#signal };

    this.#host.querySelector('#outbox-search')?.addEventListener(
      'input',
      (event) => {
        this.#query = event.detail?.value ?? '';
        this.#page = 1;
        this.#syncControlsUi();
        clearTimeout(this.#searchTimer);
        this.#searchTimer = setTimeout(() => {
          this.#searchTimer = 0;
          this.#onParamsChange?.(this.params);
          void this.refresh({ animate: false });
        }, SEARCH_DEBOUNCE_MS);
      },
      opts,
    );

    this.#host.querySelector('#outbox-kind')?.addEventListener(
      'change',
      (event) => {
        const next = event.detail?.value || 'all';
        if (next === this.#kind) return;
        this.#kind = VALID_OUTBOX_KINDS.has(next) ? next : 'all';
        this.#page = 1;
        this.#syncControlsUi();
        this.#onParamsChange?.(this.params);
        void this.refresh({ animate: true });
      },
      opts,
    );

    this.#host.querySelector('#outbox-status')?.addEventListener(
      'change',
      (event) => {
        const next = event.detail?.value || 'all';
        if (next === this.#status) return;
        this.#status = VALID_OUTBOX_STATUSES.has(next) ? next : 'all';
        this.#page = 1;
        this.#syncControlsUi();
        this.#onParamsChange?.(this.params);
        void this.refresh({ animate: true });
      },
      opts,
    );

    this.#host.querySelector('#outbox-reset')?.addEventListener(
      'click',
      () => {
        clearTimeout(this.#searchTimer);
        this.#searchTimer = 0;
        this.#kind = 'all';
        this.#status = 'all';
        this.#query = '';
        this.#page = 1;
        this.#syncControlsUi();
        this.#onParamsChange?.(this.params);
        void this.refresh({ animate: true });
      },
      opts,
    );

    this.#host.querySelector('#outbox-refresh')?.addEventListener(
      'click',
      () => void this.refresh({ animate: false }),
      opts,
    );
  }

  #renderBody(direction = 0, animate = false) {
    const listHost = this.#host.querySelector('#outbox-list-host');
    const footHost = this.#host.querySelector('#outbox-foot-host');
    if (!listHost || !footHost) return;
    const c = ADMIN_COPY.mail;

    if (this.#loading && !this.#data) {
      renderInto(
        listHost,
        html`
          <yukilog-card padding="md">
            <yukilog-skeleton lines="6" height="44"></yukilog-skeleton>
          </yukilog-card>
        `,
      );
      footHost.replaceChildren();
      return;
    }

    if (this.#error && !this.#data) {
      renderInto(
        listHost,
        html`
          <div class="mail-empty-box">
            <yukilog-empty text="${c.loadFailed}">
              <yukilog-button id="btn-outbox-retry-load" tone="secondary" size="sm" pill>
                <yukilog-icon name="refresh" size="14"></yukilog-icon>
                <span>${c.retryLoadBtn}</span>
              </yukilog-button>
            </yukilog-empty>
          </div>
        `,
      );
      footHost.replaceChildren();
      listHost
        .querySelector('#btn-outbox-retry-load')
        ?.addEventListener('click', () => void this.refresh({ animate: true }), { signal: this.#signal });
      return;
    }

    const items = Array.isArray(this.#data?.items) ? this.#data.items : [];
    const total = Number(this.#data?.total) || 0;
    const totalPages = Math.max(1, Number(this.#data?.total_pages) || 1);
    const hasFilters = this.#kind !== 'all' || this.#status !== 'all' || Boolean(this.#query.trim());

    if (!items.length) {
      renderInto(
        listHost,
        html`
          <div class="mail-empty-box">
            <yukilog-empty text="${hasFilters ? c.outboxEmptyFiltered : c.outboxEmpty}"></yukilog-empty>
          </div>
        `,
      );
      renderInto(
        footHost,
        html`
          <span class="foot-count">${c.outboxResultSummary(0, 1, 1)}</span>
          <span class="foot-spacer" aria-hidden="true"></span>
        `,
      );
      return;
    }

    renderInto(
      listHost,
      html`
        <div class="outbox-list">
          ${items.map((item) => this.#renderOutboxRow(item, c))}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.outboxResultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-mail-outbox" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : html`<span></span>`}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    this.#bindRowEvents(listHost);
    footHost.querySelector('yukilog-pager')?.addEventListener(
      'page-change',
      (event) => this.#goPage(Number(event.detail?.page) || 1),
      { signal: this.#signal },
    );

    if (animate) {
      animateStagger(listHost.querySelectorAll('.outbox-card'), {
        direction,
        stagger: 16,
        distance: 8,
        duration: 200,
      });
    }
  }

  #renderOutboxRow(item, c) {
    const kindLabel = c.outboxKindLabels[item.kind] || item.kind;
    const statusLabel = c.outboxStatusLabels[item.status] || item.status;
    const canRetry = ['failed', 'uncertain', 'cancelled'].includes(item.status);
    const canCancel = ['pending', 'sending', 'failed', 'uncertain'].includes(item.status);
    const expanded = this.#expandedErrors.has(item.id);
    const jump = resolveContextJump(item, c);

    return html`
      <article class="outbox-card status-${item.status}" data-outbox-id="${item.id}">
        <div class="outbox-main">
          <div class="outbox-head-row">
            <div class="outbox-badges">
              <yukilog-badge size="xs" tone="${kindBadgeTone(item.kind)}">${kindLabel}</yukilog-badge>
              <yukilog-badge
                size="xs"
                variant="${item.status === 'failed' || item.status === 'uncertain' ? 'solid' : 'soft'}"
                tone="${statusBadgeTone(item.status)}"
              >${statusLabel}</yukilog-badge>
              <span class="outbox-recipient">${item.recipient_email || c.outboxUnknownRecipient}</span>
            </div>
            <span class="outbox-time">${c.outboxCreatedAt(formatDate(item.created_at, { withTime: true }))}</span>
          </div>

          <p class="outbox-subject">${item.subject || c.outboxNoSubject}</p>

          <div class="outbox-meta-row">
            <span class="outbox-meta-chip">${c.outboxAttempts(item.attempt_count || 0)}</span>
            ${item.sent_at
              ? html`<span class="outbox-meta-chip is-sent">${c.outboxSentAt(formatDate(item.sent_at, { withTime: true }))}</span>`
              : ['pending', 'failed'].includes(item.status) && item.next_attempt_at
                ? html`<span class="outbox-meta-chip">${c.outboxNextAttemptAt(formatDate(item.next_attempt_at, { withTime: true }))}</span>`
                : ''}
            ${jump
              ? html`<button class="inline-jump" type="button" data-jump-hash="${jump.href}">
                  <span>${jump.label}</span>
                  <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                </button>`
              : ''}
          </div>

          ${item.last_error
            ? html`
                <div class="outbox-err-wrap" data-err-wrap="${item.id}">
                  <div class="outbox-err-bar">
                    <span class="outbox-err-label">${c.outboxErrorLabel}</span>
                    ${!expanded ? html`<span class="outbox-err-preview">${item.last_error}</span>` : ''}
                    <button
                      class="outbox-err-toggle"
                      type="button"
                      data-toggle-err="${item.id}"
                      aria-expanded="${expanded ? 'true' : 'false'}"
                    >${expanded ? c.outboxCollapseError : c.outboxExpandError}</button>
                  </div>
                  <pre class="outbox-err-full ${expanded ? '' : 'is-hidden'}">${item.last_error}</pre>
                </div>
              `
            : ''}
        </div>

        <div class="outbox-ops">
          ${canRetry
            ? html`<yukilog-button
                size="sm"
                tone="${item.status === 'uncertain' ? 'secondary' : 'ghost'}"
                pill
                data-retry-id="${item.id}"
              >
                <yukilog-icon name="refresh" size="12"></yukilog-icon>
                <span>${c.outboxRetryBtn}</span>
              </yukilog-button>`
            : ''}
          ${canCancel
            ? html`<yukilog-button
                size="sm"
                tone="danger"
                pill
                data-cancel-id="${item.id}"
              >
                <span>${c.outboxCancelBtn}</span>
              </yukilog-button>`
            : ''}
        </div>
      </article>
    `;
  }

  #bindRowEvents(scope) {
    const opts = { signal: this.#signal };

    for (const btn of scope.querySelectorAll('[data-jump-hash]')) {
      btn.addEventListener(
        'click',
        () => {
          const href = btn.dataset.jumpHash;
          if (href) navigateHash(href);
        },
        opts,
      );
    }

    for (const btn of scope.querySelectorAll('[data-toggle-err]')) {
      btn.addEventListener(
        'click',
        () => {
          const id = btn.dataset.toggleErr;
          if (!id) return;
          if (this.#expandedErrors.has(id)) this.#expandedErrors.delete(id);
          else this.#expandedErrors.add(id);
          this.#renderBody(0, false);
        },
        opts,
      );
    }

    for (const btn of scope.querySelectorAll('[data-retry-id]')) {
      btn.addEventListener(
        'click',
        () => {
          const id = btn.dataset.retryId;
          if (id) void this.#handleRetry(id, btn);
        },
        opts,
      );
    }

    for (const btn of scope.querySelectorAll('[data-cancel-id]')) {
      btn.addEventListener(
        'click',
        () => {
          const id = btn.dataset.cancelId;
          if (id) void this.#handleCancel(id, btn);
        },
        opts,
      );
    }
  }

  async #handleRetry(id, btn) {
    const item = this.#data?.items?.find((row) => row.id === id);
    if (!item) return;
    const c = ADMIN_COPY.mail;
    let confirmUncertain = false;

    if (item.status === 'uncertain') {
      const ok = await confirmModal({
        title: c.outboxRetryUncertainTitle,
        message: c.outboxRetryUncertainMsg,
        confirmText: c.outboxRetryUncertainConfirm,
        cancelText: COMMON_COPY.actions.cancel,
        tone: 'danger',
      });
      if (!ok) return;
      confirmUncertain = true;
    }

    btn.setAttribute('loading', '');
    try {
      adminStore.markLocal('deliveries');
      await adminStore.runQuiet(
        () => adminApi.retryMailOutbox(id, confirmUncertain),
        c.outboxRetriedToast,
      );
      this.#onMutated?.();
      await this.refresh({ silent: true, animate: false });
    } finally {
      btn.removeAttribute('loading');
    }
  }

  async #handleCancel(id, btn) {
    const c = ADMIN_COPY.mail;
    btn.setAttribute('loading', '');
    try {
      adminStore.markLocal('deliveries');
      await adminStore.runQuiet(() => adminApi.cancelMailOutbox(id), c.outboxCancelledToast);
      this.#onMutated?.();
      await this.refresh({ silent: true, animate: false });
    } finally {
      btn.removeAttribute('loading');
    }
  }
}
