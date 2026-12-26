/**
 * <yukilog-dispatch-modal> 与命令式 openDispatchModal(options)：
 * 统一「推送更新通知」弹窗（文章 / 系列 / 动态复用）：
 * - 拉取 `/api/admin/dispatches/preview`，展示动态裁决后的归属频道、预计触达人数与蓄水池状态；
 * - 若目标已在 10 分钟合并窗口中，实时倒计时并预填回显既有 `update_note` 供编辑覆盖（绝不拼接）；
 * - 支持在弹窗内直接「立即发出」或「取消本次推送」，并同步广播 `adminStore.notifyDispatchesChanged()`。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const sheet = await loadStyleSheet(new URL('./dispatch-modal.css', import.meta.url));

export function formatCountdown(scheduledAtIso, nowMs = Date.now()) {
  if (!scheduledAtIso) return '';
  const targetMs = Date.parse(scheduledAtIso);
  if (Number.isNaN(targetMs)) return '';
  const remainSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (remainSec <= 0) return '';
  const mins = Math.floor(remainSec / 60);
  const secs = remainSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class YukilogDispatchModal extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #targetType = '';
  #targetId = '';
  #onSubmitted = null;
  #loading = false;
  #submitting = false;
  #acting = false;
  #error = '';
  #preview = null;
  #clockOffsetMs = 0;
  #note = '';
  #timer = 0;

  onDisconnect() {
    this.#stopTimer();
  }

  #stopTimer() {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = 0;
    }
  }

  #startTimer() {
    this.#stopTimer();
    if (!this.#preview?.pending_dispatch?.scheduled_at) return;
    this.#timer = setInterval(() => {
      this.#syncCountdownText();
    }, 1000);
  }

  #syncCountdownText() {
    const badge = this.$('#dispatch-countdown');
    const scheduledAt = this.#preview?.pending_dispatch?.scheduled_at;
    if (!badge || !scheduledAt) return;
    const c = ADMIN_COPY.dispatch;
    const mmss = formatCountdown(scheduledAt, Date.now() + this.#clockOffsetMs);
    badge.textContent = mmss ? c.reservoirCountdown(mmss) : c.reservoirDueNow;
  }

  async openFor({ targetType, targetId, onSubmitted = null }) {
    this.#targetType = targetType;
    this.#targetId = targetId;
    this.#onSubmitted = typeof onSubmitted === 'function' ? onSubmitted : null;
    this.#loading = true;
    this.#submitting = false;
    this.#acting = false;
    this.#error = '';
    this.#preview = null;
    this.#note = '';
    this.#stopTimer();

    const modal = this.$('#dispatch-modal');
    if (modal) modal.open = true;
    this.#renderBody();
    this.#renderFooter();

    try {
      const data = await adminApi.previewDispatch(targetType, targetId);
      if (this.#targetType !== targetType || this.#targetId !== targetId) return;
      const serverMs = data?.server_now ? Date.parse(data.server_now) : Number.NaN;
      this.#clockOffsetMs = Number.isNaN(serverMs) ? 0 : serverMs - Date.now();
      this.#preview = data;
      this.#note = data.pending_dispatch?.update_note || '';
      this.#loading = false;
      this.#renderBody();
      this.#renderFooter();
      this.#startTimer();
    } catch (err) {
      if (this.#targetType !== targetType || this.#targetId !== targetId) return;
      this.#loading = false;
      this.#error = err?.message || ADMIN_COPY.dispatch.loadFailed;
      this.#renderBody();
      this.#renderFooter();
    }
  }

  close() {
    this.#stopTimer();
    const modal = this.$('#dispatch-modal');
    if (modal?.open) modal.open = false;
  }

  #channelBadgeInfo(preview) {
    const c = ADMIN_COPY.dispatch;
    if (preview.channel === 'series') {
      return {
        cls: 'is-series',
        icon: 'series',
        label: c.channelSeriesNamed(preview.series_name),
      };
    }
    if (preview.channel === 'dynamic') {
      return {
        cls: 'is-dynamic',
        icon: 'dynamic',
        label: c.channelDynamic,
      };
    }
    return {
      cls: 'is-article',
      icon: 'article',
      label: c.channelArticle,
    };
  }

  async #handleSubmit() {
    if (this.#submitting || this.#acting || !this.#preview || !this.#preview.mail_enabled) return;
    const c = ADMIN_COPY.dispatch;
    const hadPending = Boolean(this.#preview.pending_dispatch);
    this.#submitting = true;
    this.#renderFooter();
    try {
      const trimmed = this.#note.trim();
      const batch = await adminApi.createDispatch({
        target_type: this.#targetType,
        target_id: this.#targetId,
        update_note: trimmed ? trimmed : null,
      });
      toast.success(hadPending ? c.updatedNoteToast : c.enqueuedToast);
      adminStore.notifyDispatchesChanged(batch);
      this.#onSubmitted?.(batch);
      this.close();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#renderFooter();
    }
  }

  async #handleSendNow() {
    const pending = this.#preview?.pending_dispatch;
    if (!pending || this.#acting || this.#submitting) return;
    const c = ADMIN_COPY.dispatch;
    const ok = await confirmModal({
      title: c.sendNowConfirmTitle,
      message: c.sendNowConfirmMsg(this.#preview.estimated_recipients || 0),
      confirmText: c.sendNow,
      tone: 'primary',
    });
    if (!ok) return;
    this.#acting = true;
    this.#renderBody();
    this.#renderFooter();
    try {
      const batch = await adminApi.sendDispatchNow(pending.id);
      toast.success(c.sentNowToast);
      adminStore.notifyDispatchesChanged(batch);
      this.#onSubmitted?.(batch);
      this.close();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#acting = false;
      if (this.$('#dispatch-modal')?.open) {
        this.#renderBody();
        this.#renderFooter();
      }
    }
  }

  async #handleCancelPending() {
    const pending = this.#preview?.pending_dispatch;
    if (!pending || this.#acting || this.#submitting) return;
    const c = ADMIN_COPY.dispatch;
    const ok = await confirmModal({
      title: c.cancelConfirmTitle,
      message: c.cancelConfirmMsg,
      confirmText: c.cancelPending,
      tone: 'danger',
    });
    if (!ok) return;
    this.#acting = true;
    this.#renderBody();
    this.#renderFooter();
    try {
      const batch = await adminApi.cancelDispatch(pending.id);
      toast.success(c.cancelledToast);
      adminStore.notifyDispatchesChanged(batch);
      this.#onSubmitted?.(batch);
      this.close();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#acting = false;
      if (this.$('#dispatch-modal')?.open) {
        this.#renderBody();
        this.#renderFooter();
      }
    }
  }

  #renderBody() {
    const host = this.$('#dispatch-body');
    if (!host) return;
    const c = ADMIN_COPY.dispatch;

    if (this.#loading) {
      renderInto(
        host,
        html`
          <div class="dispatch-loading">
            <yukilog-skeleton rows="3"></yukilog-skeleton>
            <span>${c.loadingPreview}</span>
          </div>
        `,
      );
      return;
    }

    if (this.#error || !this.#preview) {
      renderInto(host, html`<p class="dispatch-err">${this.#error || c.loadFailed}</p>`);
      return;
    }

    const preview = this.#preview;
    const chan = this.#channelBadgeInfo(preview);
    const pending = preview.pending_dispatch;
    const actionText = preview.action === 'created' ? c.actionCreated : c.actionUpdated;
    const mmss = pending ? formatCountdown(pending.scheduled_at, Date.now() + this.#clockOffsetMs) : '';
    const mins = Math.max(1, Math.round((preview.window_seconds || 600) / 60));

    renderInto(
      host,
      html`
        <div class="dispatch-summary">
          <p class="summary-title">${preview.target_title}</p>
          <div class="summary-grid">
            <span class="meta-pill ${chan.cls}">
              <yukilog-icon name="${chan.icon}" size="13"></yukilog-icon>
              <span>${chan.label}</span>
            </span>
            <span class="meta-pill is-action">${actionText}</span>
            <span class="meta-pill ${preview.estimated_recipients > 0 ? 'is-audience' : 'is-audience-zero'}">
              <yukilog-icon name="mail" size="13"></yukilog-icon>
              <span>${c.audienceCount(preview.estimated_recipients || 0)}</span>
            </span>
          </div>
          ${preview.estimated_recipients === 0
            ? html`<p class="audience-note">${c.audienceZeroHint}</p>`
            : ''}
        </div>

        ${!preview.mail_enabled
          ? html`<div class="dispatch-banner is-warn">${c.mailDisabledNotice}</div>`
          : ''}

        ${pending
          ? html`
              <div class="dispatch-banner is-reservoir">
                <div class="reservoir-top">
                  <span class="reservoir-title">${c.reservoirActiveTitle}</span>
                  <span class="reservoir-countdown" id="dispatch-countdown">
                    ${mmss ? c.reservoirCountdown(mmss) : c.reservoirDueNow}
                  </span>
                </div>
                <p class="reservoir-desc">${c.reservoirReuseHint}</p>
                <div class="reservoir-ops">
                  <yukilog-button
                    size="xs"
                    tone="primary"
                    data-act="send-now"
                    ${this.#acting ? 'loading' : ''}
                  >
                    ${c.sendNow}
                  </yukilog-button>
                  <yukilog-button
                    size="xs"
                    tone="danger"
                    data-act="cancel-pending"
                    ${this.#acting ? 'disabled' : ''}
                  >
                    ${c.cancelPending}
                  </yukilog-button>
                  <a class="reservoir-link" href="#/subscriptions?tab=deliveries" data-act="go-dispatches">
                    ${c.openDispatches}
                  </a>
                </div>
              </div>
            `
          : html`
              <div class="dispatch-banner is-info">
                ${c.reservoirFreshHint(mins)}
              </div>
            `}

        <yukilog-textarea
          id="dispatch-note-input"
          label="${c.noteLabel}"
          placeholder="${c.notePlaceholder}"
          hint="${c.noteHint}"
          rows="4"
          maxlength="500"
          ${!preview.mail_enabled || this.#acting ? 'disabled' : ''}
        ></yukilog-textarea>
      `,
    );

    const ta = host.querySelector('#dispatch-note-input');
    if (ta) {
      ta.value = this.#note;
      ta.addEventListener('input', (e) => {
        this.#note = e.detail?.value ?? '';
      });
    }

    host.querySelector('[data-act="send-now"]')?.addEventListener('click', () => {
      void this.#handleSendNow();
    });
    host.querySelector('[data-act="cancel-pending"]')?.addEventListener('click', () => {
      void this.#handleCancelPending();
    });
    host.querySelector('[data-act="go-dispatches"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.close();
      navigateHash('#/subscriptions?tab=deliveries');
    });
  }

  #renderFooter() {
    const cancelBtn = this.$('#dispatch-cancel-btn');
    const submitBtn = this.$('#dispatch-submit-btn');
    const c = ADMIN_COPY.dispatch;
    if (cancelBtn) {
      cancelBtn.toggleAttribute('disabled', this.#submitting || this.#acting);
    }
    if (submitBtn) {
      const canSubmit = Boolean(this.#preview && this.#preview.mail_enabled && !this.#loading && !this.#acting);
      submitBtn.toggleAttribute('disabled', !canSubmit);
      submitBtn.toggleAttribute('loading', this.#submitting);
      submitBtn.textContent = this.#preview?.pending_dispatch ? c.submitUpdate : c.submitNew;
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.dispatch;
    return html`
      <yukilog-modal id="dispatch-modal" size="md" heading="${c.modalTitle}">
        <div class="dispatch-body" id="dispatch-body"></div>
        <yukilog-button slot="footer" id="dispatch-cancel-btn" tone="ghost">
          ${COMMON_COPY.actions.cancel}
        </yukilog-button>
        <yukilog-button slot="footer" id="dispatch-submit-btn" tone="primary" disabled>
          ${c.submitNew}
        </yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.$('#dispatch-modal')?.addEventListener(
      'close',
      () => {
        this.#stopTimer();
      },
      { signal: this.signal },
    );
    this.$('#dispatch-cancel-btn')?.addEventListener(
      'click',
      () => this.close(),
      { signal: this.signal },
    );
    this.$('#dispatch-submit-btn')?.addEventListener(
      'click',
      () => void this.#handleSubmit(),
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-dispatch-modal', YukilogDispatchModal);

let singleton = null;

/** 命令式打开全局共享「推送更新通知」弹窗（适用于已发布文章 / 系列 / 动态）。 */
export function openDispatchModal(options) {
  if (!singleton || !singleton.isConnected) {
    singleton = document.createElement('yukilog-dispatch-modal');
    document.body.appendChild(singleton);
  }
  void singleton.openFor(options);
  return singleton;
}
