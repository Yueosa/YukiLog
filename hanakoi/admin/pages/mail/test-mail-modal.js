/**
 * 邮件模板工坊：测试邮件发送弹窗控制器（TestMailModal）。
 * - 独立维护测试收件邮箱、发送中状态与最近一次投递结果展示；
 * - 持久化挂载于模板工坊宿主节点，打开与重发时仅局部更新内容。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export class TestMailModal {
  #host;
  #signal;
  #getOverview;
  #getCurrentTemplate;
  #getDraft;
  #onTestSent;
  #onOpenOutbox;

  #mounted = false;
  #recipient = '';
  #sending = false;
  #lastResult = null;

  constructor({ host, signal, getOverview, getCurrentTemplate, getDraft, onTestSent, onOpenOutbox }) {
    this.#host = host;
    this.#signal = signal;
    this.#getOverview = getOverview;
    this.#getCurrentTemplate = getCurrentTemplate;
    this.#getDraft = getDraft;
    this.#onTestSent = onTestSent;
    this.#onOpenOutbox = onOpenOutbox;
  }

  mount() {
    if (this.#mounted || !this.#host) return;
    this.#mounted = true;
    const c = ADMIN_COPY.mail;

    renderInto(
      this.#host,
      html`
        <yukilog-modal id="tpl-test-modal" heading="${c.testModalTitle}" size="sm">
          <form class="test-modal-form" id="tpl-test-form">
            <div class="test-modal-meta">
              <span class="test-modal-label">${c.testTemplateLabel}</span>
              <strong id="tpl-test-name"></strong>
            </div>
            <p class="test-modal-hint">${c.testDraftHint}</p>
            <div class="test-modal-warn is-hidden" id="tpl-test-smtp-warn" role="status">
              <yukilog-icon name="bolt" size="14"></yukilog-icon>
              <span>${c.testSmtpWarn}</span>
            </div>
            <yukilog-input
              id="tpl-test-email"
              type="email"
              label="${c.testEmailLabel}"
              placeholder="${c.testEmailPlaceholder}"
              required
            ></yukilog-input>
            <div class="test-result-box is-hidden" id="tpl-test-result"></div>
          </form>

          <yukilog-button slot="footer" id="tpl-test-cancel" tone="secondary" pill>
            ${COMMON_COPY.actions.close}
          </yukilog-button>
          <yukilog-button slot="footer" id="tpl-test-submit" tone="ink" pill>
            <yukilog-icon name="mail" size="13"></yukilog-icon>
            <span>${c.testSubmitBtn}</span>
          </yukilog-button>
        </yukilog-modal>
      `,
    );

    const opts = { signal: this.#signal };
    const modal = this.#host.querySelector('#tpl-test-modal');
    const form = this.#host.querySelector('#tpl-test-form');
    const emailInput = this.#host.querySelector('#tpl-test-email');

    emailInput?.addEventListener(
      'input',
      (event) => {
        this.#recipient = event.detail?.value ?? emailInput.value ?? '';
      },
      opts,
    );
    form?.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        void this.#submit();
      },
      opts,
    );
    this.#host.querySelector('#tpl-test-cancel')?.addEventListener('click', () => modal?.close(), opts);
    this.#host.querySelector('#tpl-test-submit')?.addEventListener('click', () => void this.#submit(), opts);
  }

  open() {
    this.mount();
    const tpl = this.#getCurrentTemplate?.();
    const modal = this.#host?.querySelector('#tpl-test-modal');
    if (!tpl || !modal) return;

    if (!this.#recipient) {
      this.#recipient = adminStore.notificationSettings?.notification_email || '';
    }
    this.#lastResult = null;

    const nameEl = this.#host.querySelector('#tpl-test-name');
    if (nameEl) nameEl.textContent = tpl.name;

    const emailInput = this.#host.querySelector('#tpl-test-email');
    if (emailInput) emailInput.value = this.#recipient;

    const ov = this.#getOverview?.();
    const smtpWarn = this.#host.querySelector('#tpl-test-smtp-warn');
    if (smtpWarn) {
      smtpWarn.classList.toggle('is-hidden', Boolean(!ov || ov.smtp_configured));
    }

    this.#renderResult();
    modal.open = true;
    requestAnimationFrame(() => emailInput?.focus?.());
  }

  async #submit() {
    const tpl = this.#getCurrentTemplate?.();
    if (!tpl || this.#sending) return;
    const c = ADMIN_COPY.mail;

    const emailInput = this.#host.querySelector('#tpl-test-email');
    const recipient = String(emailInput?.value ?? this.#recipient ?? '').trim();
    if (!recipient || !recipient.includes('@')) {
      toast.error(c.testEmailRequired);
      emailInput?.focus?.();
      return;
    }
    this.#recipient = recipient;

    const submitBtn = this.#host.querySelector('#tpl-test-submit');
    this.#sending = true;
    if (submitBtn) submitBtn.loading = true;

    try {
      adminStore.markLocal('deliveries');
      const draft = this.#getDraft?.();
      const res = await adminStore.runQuiet(() =>
        adminApi.sendTestMail(tpl.template_key, {
          recipient_email: recipient,
          subject_template: draft?.subject_template,
          body_template: draft?.body_template,
        }),
      );
      this.#lastResult = res;
      this.#renderResult();
      if (res.sent) toast.success(c.testResultSent);
      else toast.error(res.detail || c.testResultFailed);
      if (res.delivery_id) this.#onTestSent?.(res);
    } catch {
      // 网络或校验错误由 runQuiet 自动提示
    } finally {
      this.#sending = false;
      if (submitBtn) submitBtn.loading = false;
    }
  }

  #renderResult() {
    const box = this.#host.querySelector('#tpl-test-result');
    if (!box) return;
    const res = this.#lastResult;
    if (!res) {
      box.classList.add('is-hidden');
      box.replaceChildren();
      return;
    }

    const c = ADMIN_COPY.mail;
    const tone = res.sent ? 'success' : res.status === 'unconfigured' ? 'warn' : 'danger';
    const title = res.sent
      ? c.testResultSent
      : res.status === 'unconfigured'
        ? c.testResultUnconfigured
        : c.testResultFailed;

    box.className = `test-result-box is-${tone}`;
    renderInto(
      box,
      html`
        <div class="test-result-head">
          <yukilog-badge size="xs" tone="${tone}">${title}</yukilog-badge>
          ${res.delivery_id
            ? html`<button class="inline-jump" type="button" id="btn-test-open-outbox">
                <span>${c.testViewOutboxBtn}</span>
                <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
              </button>`
            : ''}
        </div>
        <p class="test-result-detail">${res.detail}</p>
        ${res.subject ? html`<p class="test-result-subject">${c.testResultSubject(res.subject)}</p>` : ''}
      `,
    );

    box.querySelector('#btn-test-open-outbox')?.addEventListener(
      'click',
      () => {
        this.#host.querySelector('#tpl-test-modal')?.close();
        this.#onOpenOutbox?.('test_email');
      },
      { signal: this.#signal },
    );
  }
}
