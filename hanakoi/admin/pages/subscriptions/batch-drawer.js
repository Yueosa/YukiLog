/**
 * 订阅与推送管理 Tab 2：聚合批次收件人明细抽屉控制器（batch-drawer.js）。
 * - 负责按需加载 GET /api/admin/dispatches/deliveries、请求序列防竞态与静默刷新缓存；
 * - 支持单人原地重试（含 uncertain 强二次确认）与取消，操作后同步刷新父批次统计。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { hydrateEmailAvatars, renderEmailAvatar, splitEmail } from './subscribers-tab.js';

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

export function createBatchDrawerController({
  root,
  isConnected,
  findBatch,
  setSuppressDeliveryPatch,
  onAfterRecipientMutated,
}) {
  const expandedKeys = new Set();
  const recipientCache = new Map();
  let recipientSeq = 0;

  function findDrawerHost(batchKey) {
    const host = root.$('#del-list-host');
    if (!host) return null;
    for (const el of host.querySelectorAll('[data-drawer-body]')) {
      if (el.dataset.drawerBody === batchKey) return el;
    }
    return null;
  }

  function renderContent(batch) {
    const c = ADMIN_COPY.subscriptions;

    if (batch.in_reservoir) {
      return html`<p class="drawer-notice">${c.batchNoRecipientsYet}</p>`;
    }

    const entry = recipientCache.get(batch.batch_key);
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
              ${renderEmailAvatar(email, 'sm')}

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

  async function handleRetryRecipient(batchKey, del, btn) {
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
    setSuppressDeliveryPatch?.(true);
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.retryDelivery(del.id);
        adminStore.patchDelivery(updated);
      }, c.retriedToast);
      void loadRecipients(batchKey, { force: true, silent: true });
      onAfterRecipientMutated?.();
    } catch {
      btn.removeAttribute('loading');
    } finally {
      setSuppressDeliveryPatch?.(false);
    }
  }

  async function handleCancelRecipient(batchKey, del, btn) {
    const c = ADMIN_COPY.subscriptions;
    btn.setAttribute('loading', '');
    setSuppressDeliveryPatch?.(true);
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.cancelDelivery(del.id);
        adminStore.patchDelivery(updated);
      }, c.cancelledToast);
      void loadRecipients(batchKey, { force: true, silent: true });
      onAfterRecipientMutated?.();
    } catch {
      btn.removeAttribute('loading');
    } finally {
      setSuppressDeliveryPatch?.(false);
    }
  }

  function bindEvents(scope, batchKey) {
    const entry = recipientCache.get(batchKey);
    const itemsMap = new Map((entry?.items || []).map((d) => [d.id, d]));

    for (const btn of scope.querySelectorAll('[data-act="reload-drawer"]')) {
      btn.addEventListener('click', () => {
        void loadRecipients(batchKey, { force: true, silent: false });
      });
    }
    for (const btn of scope.querySelectorAll('[data-act="retry-recip"]')) {
      btn.addEventListener('click', () => {
        const del = itemsMap.get(btn.dataset.deliveryId);
        if (del) void handleRetryRecipient(batchKey, del, btn);
      });
    }
    for (const btn of scope.querySelectorAll('[data-act="cancel-recip"]')) {
      btn.addEventListener('click', () => {
        const del = itemsMap.get(btn.dataset.deliveryId);
        if (del) void handleCancelRecipient(batchKey, del, btn);
      });
    }
  }

  function renderSlot(batchKey) {
    const drawerHost = findDrawerHost(batchKey);
    const batch = findBatch(batchKey);
    if (!drawerHost || !batch) return;
    renderInto(drawerHost, renderContent(batch));
    hydrateEmailAvatars(drawerHost);
    bindEvents(drawerHost, batchKey);
  }

  async function loadRecipients(batchKey, { force = false, silent = false } = {}) {
    const existing = recipientCache.get(batchKey);
    if (!force && existing && existing.status === 'loaded' && !existing.stale) {
      return;
    }
    const seq = ++recipientSeq;
    const preserveLoaded = silent && existing?.status === 'loaded';
    recipientCache.set(batchKey, {
      status: preserveLoaded ? 'loaded' : 'loading',
      items: preserveLoaded ? existing.items : [],
      refreshing: true,
      stale: false,
      seq,
    });
    if (!preserveLoaded) renderSlot(batchKey);

    try {
      const items = await adminApi.listBatchDeliveries(batchKey);
      const cur = recipientCache.get(batchKey);
      if (!isConnected() || (cur && cur.seq !== seq)) return;
      recipientCache.set(batchKey, {
        status: 'loaded',
        items: Array.isArray(items) ? items : [],
        refreshing: false,
        stale: false,
        seq,
      });
      if (expandedKeys.has(batchKey)) renderSlot(batchKey);
    } catch (err) {
      const cur = recipientCache.get(batchKey);
      if (!isConnected() || (cur && cur.seq !== seq)) return;
      if (!preserveLoaded) {
        recipientCache.set(batchKey, {
          status: 'error',
          items: [],
          error: err?.message || COMMON_COPY.status.networkError,
          refreshing: false,
          stale: false,
          seq,
        });
        if (expandedKeys.has(batchKey)) renderSlot(batchKey);
      }
    }
  }

  function toggle(batchKey, btn) {
    const batch = findBatch(batchKey);
    if (!batch) return;
    const c = ADMIN_COPY.subscriptions;
    const card = btn.closest('.batch-card');
    const wrap = card?.querySelector('.batch-drawer-wrap');
    const willOpen = !expandedKeys.has(batchKey);

    if (willOpen) {
      expandedKeys.add(batchKey);
      card?.classList.add('is-expanded');
      wrap?.removeAttribute('inert');
      btn.classList.add('is-open');
      btn.setAttribute('tone', 'primary');
      btn.setAttribute('aria-expanded', 'true');
      const labelEl = btn.querySelector('.expand-label');
      if (labelEl) labelEl.textContent = c.batchCollapse;

      renderSlot(batchKey);
      if (!batch.in_reservoir) void loadRecipients(batchKey);
    } else {
      expandedKeys.delete(batchKey);
      card?.classList.remove('is-expanded');
      wrap?.setAttribute('inert', '');
      btn.classList.remove('is-open');
      btn.setAttribute('tone', 'ghost');
      btn.setAttribute('aria-expanded', 'false');
      const labelEl = btn.querySelector('.expand-label');
      if (labelEl) labelEl.textContent = c.batchExpand;
    }
  }

  return {
    isExpanded: (key) => expandedKeys.has(key),
    hasExpanded: () => expandedKeys.size > 0,
    clearExpanded: () => expandedKeys.clear(),
    clearCache: () => recipientCache.clear(),
    prepareInvalidate(invalidate) {
      if (!invalidate) return;
      for (const [key, entry] of [...recipientCache.entries()]) {
        if (expandedKeys.has(key) && entry?.status === 'loaded') {
          recipientCache.set(key, { ...entry, stale: true });
        } else {
          recipientCache.delete(key);
        }
      }
    },
    refreshStaleExpanded(batches) {
      for (const batch of batches) {
        if (expandedKeys.has(batch.batch_key) && !batch.in_reservoir) {
          const cached = recipientCache.get(batch.batch_key);
          if (!cached || cached.stale) {
            void loadRecipients(batch.batch_key, { force: true, silent: true });
          }
        }
      }
    },
    renderContent,
    toggle,
    bindAllExpanded(host) {
      for (const drawerHost of host.querySelectorAll('[data-drawer-body]')) {
        const key = drawerHost.dataset.drawerBody;
        if (key && expandedKeys.has(key)) bindEvents(drawerHost, key);
      }
    },
  };
}
