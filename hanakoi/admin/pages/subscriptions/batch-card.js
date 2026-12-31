/**
 * 订阅与推送管理 Tab 2：推送批次卡片渲染与操作动作模块（batch-card.js）。
 * - 负责单张聚合推送批次卡片模板、蓄水池/队列进度徽标、时间戳与立即发出/取消/重试动作；
 * - 消费 L1 共享原语 <yukilog-button>。
 */

import { html } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { formatCountdown } from '../../widgets/dispatch-modal.js';
import { adminStore } from '../../state/store.js';
import { splitEmail } from './subscribers-tab.js';

export function isContentBatch(batch) {
  return Boolean(batch?.dispatch_id || batch?.is_legacy || !batch?.delivery_id);
}

export function resolveTargetHref(batch) {
  const href = String(batch?.target_href || '').trim();
  if (!href) return { href: '', external: false };
  return { href, external: !href.startsWith('#') };
}

export function channelBadgeMeta(channel) {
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

export function batchStatusMeta(batch) {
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

export function batchCountdownTarget(batch) {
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

function renderBatchProgress(batch, clockOffsetMs) {
  const c = ADMIN_COPY.subscriptions;
  const counts = batch.counts || { total: 0, sent: 0, pending: 0, failed: 0, uncertain: 0, cancelled: 0 };
  const serverNowMs = Date.now() + clockOffsetMs;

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

function renderBatchTimestamp(batch) {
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

function renderBatchOps(batch) {
  const c = ADMIN_COPY.subscriptions;
  const counts = batch.counts || { total: 0, sent: 0, pending: 0, failed: 0, uncertain: 0, cancelled: 0 };
  const failedTotal = (counts.failed || 0) + (counts.uncertain || 0);

  if (batch.in_reservoir && batch.dispatch_id) {
    return html`
      <yukilog-button size="xs" tone="primary" data-act="send-now" data-batch-key="${batch.batch_key}">${c.batchSendNow}</yukilog-button>
      <yukilog-button size="xs" tone="danger" data-act="cancel-batch" data-batch-key="${batch.batch_key}">${c.batchCancel}</yukilog-button>
    `;
  }

  if (!batch.in_reservoir && batch.dispatch_id) {
    return html`
      ${failedTotal > 0
        ? html`<yukilog-button size="xs" tone="secondary" data-act="retry-batch" data-batch-key="${batch.batch_key}">${c.batchRetryFailed(failedTotal)}</yukilog-button>`
        : ''}
      ${counts.pending > 0
        ? html`<yukilog-button size="xs" tone="danger" data-act="cancel-batch" data-batch-key="${batch.batch_key}">${c.batchCancel}</yukilog-button>`
        : ''}
    `;
  }

  if (batch.delivery_id && !batch.dispatch_id) {
    return html`
      ${batch.status !== 'sent'
        ? html`<yukilog-button size="xs" tone="secondary" data-act="retry-single" data-batch-key="${batch.batch_key}">${c.retry}</yukilog-button>`
        : ''}
      ${batch.status !== 'sent' && batch.status !== 'cancelled'
        ? html`<yukilog-button size="xs" tone="danger" data-act="cancel-single" data-batch-key="${batch.batch_key}">${c.cancel}</yukilog-button>`
        : ''}
    `;
  }

  return '';
}

export function renderBatchCard({ batch, isExpanded, clockOffsetMs, renderDrawerContent }) {
  const c = ADMIN_COPY.subscriptions;
  const chan = channelBadgeMeta(batch.channel);
  const st = batchStatusMeta(batch);
  const expandable = isContentBatch(batch);
  const { href, external } = resolveTargetHref(batch);
  const cardState = batch.in_reservoir
    ? 'is-reservoir'
    : batch.status === 'problem'
      ? 'is-problem'
      : batch.status === 'cancelled'
        ? 'is-cancelled'
        : '';
  const showSeriesChip = Boolean(batch.channel === 'series' && batch.article_id && batch.series_name);
  const inlineEmailParts = batch.recipient_email ? splitEmail(batch.recipient_email) : null;
  const errTip = batch.last_error && batch.last_error.length > 90 ? batch.last_error.slice(0, 260) : '';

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
            ${batch.is_legacy ? html`<span class="act-pill is-legacy">${c.legacyBadge}</span>` : ''}
            ${href
              ? external
                ? html`<a class="batch-title is-link" href="${href}" target="_blank" rel="noopener noreferrer">${batch.target_title}</a>`
                : html`<a class="batch-title is-link" href="${href}">${batch.target_title}</a>`
              : html`<span class="batch-title">${batch.target_title}</span>`}
            ${showSeriesChip
              ? html`<span class="series-chip"><yukilog-icon name="series" size="11"></yukilog-icon><span>${batch.series_name}</span></span>`
              : ''}
            ${inlineEmailParts
              ? html`<span class="batch-inline-email"><strong>${inlineEmailParts.local}</strong><span class="sub-domain">${inlineEmailParts.domain}</span></span>`
              : ''}
          </div>

          ${batch.update_note
            ? html`<p class="batch-note"><span class="batch-note-prefix">${c.notePrefix}</span>${batch.update_note}</p>`
            : ''}

          <div class="batch-meta">
            ${renderBatchTimestamp(batch)}
            <span aria-hidden="true">·</span>
            ${renderBatchProgress(batch, clockOffsetMs)}
          </div>

          ${batch.last_error
            ? errTip
              ? html`<p class="batch-err" data-tip="${errTip}">${batch.last_error}</p>`
              : html`<p class="batch-err">${batch.last_error}</p>`
            : ''}
        </div>

        <div class="batch-right">
          <span class="s-badge ${st.cls}">${st.label}</span>
          <div class="batch-ops">${renderBatchOps(batch)}</div>
          ${expandable
            ? html`
                <yukilog-button
                  class="batch-expand-btn ${isExpanded ? 'is-open' : ''}"
                  size="xs"
                  tone="${isExpanded ? 'primary' : 'ghost'}"
                  pill
                  data-act="toggle-drawer"
                  data-batch-key="${batch.batch_key}"
                  aria-expanded="${isExpanded ? 'true' : 'false'}"
                >
                  <span class="expand-label">${isExpanded ? c.batchCollapse : c.batchExpand}</span>
                  <yukilog-icon class="expand-chevron" name="chevron-down" size="13"></yukilog-icon>
                </yukilog-button>
              `
            : ''}
        </div>
      </div>

      ${expandable
        ? html`
            <div class="batch-drawer-wrap" ${isExpanded ? '' : 'inert'}>
              <div class="batch-drawer-inner">
                <div class="batch-drawer" data-drawer-body="${batch.batch_key}">
                  ${isExpanded ? renderDrawerContent(batch) : ''}
                </div>
              </div>
            </div>
          `
        : ''}
    </article>
  `;
}

export async function runSendNow(batch, btn) {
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

export async function runCancelBatch(batch, btn) {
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

export async function runRetryBatch(batch, btn) {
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

export async function runRetrySingle(batch, btn) {
  if (!batch?.delivery_id) return;
  const c = ADMIN_COPY.subscriptions;
  if ((Number(batch.counts?.uncertain) || 0) > 0) {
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

export async function runCancelSingle(batch, btn) {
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
