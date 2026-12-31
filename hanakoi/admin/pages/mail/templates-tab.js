/**
 * 邮件中心 Tab 2：邮件模板工坊（MailTemplatesTab）。
 * - 持久化外壳架构：主题 <yukilog-input>、正文 <yukilog-textarea>、实时沙箱 <iframe sandbox=""> 与测试发信弹窗绝不在局部更新时重建，防止输入丢焦；
 * - 左侧按「访客通知 / 订阅推送 / 站长通知」分组展示全站模板及「已自定义」徽章；
 * - 点击变量 <yukilog-chip> 在当前输入框光标位置精准插入 `{{key}}`；
 * - 防抖调用后端实时渲染预览接口（带 AbortController 防乱序），支持 HTML 邮件（严格空 sandbox=""）与纯文本切换；
 * - 支持保存模板（含 Ctrl+S）、恢复默认（confirmModal 二次确认）与即时发送测试邮件（<yukilog-modal>）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { confirmModal } from '../../../shared/components/confirm-modal.js';
import { toast } from '../../../shared/components/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

const PREVIEW_DEBOUNCE_MS = 320;

function draftSnapshot(draft) {
  if (!draft) return '';
  return JSON.stringify({
    subject_template: String(draft.subject_template ?? ''),
    body_template: String(draft.body_template ?? ''),
  });
}

function getInnerControl(el) {
  if (!el) return null;
  return el.shadowRoot?.querySelector('textarea, input') || null;
}

export class MailTemplatesTab {
  #host;
  #signal;
  #getOverview;
  #onDirtyChange;
  #onSelectChange;
  #onTemplateSaved;
  #onTestSent;
  #onOpenOutbox;

  #shellMounted = false;
  #loading = false;
  #loaded = false;
  #error = false;
  #templates = [];
  #selectedKey = '';
  #pendingSelectKey = '';

  #draft = null;
  #baselineSnap = '';
  #saving = false;
  #resetting = false;

  #previewMode = 'html'; // 'html' | 'text'
  #previewTimer = 0;
  #previewAbort = null;
  #previewSeq = 0;
  #previewData = null;

  #activeField = 'body'; // 'subject' | 'body'
  #selectionMap = {
    subject: null,
    body: null,
  };

  #testRecipient = '';
  #sendingTest = false;
  #lastTestResult = null;

  constructor({
    host,
    signal,
    getOverview,
    onDirtyChange,
    onSelectChange,
    onTemplateSaved,
    onTestSent,
    onOpenOutbox,
  }) {
    this.#host = host;
    this.#signal = signal;
    this.#getOverview = getOverview;
    this.#onDirtyChange = onDirtyChange;
    this.#onSelectChange = onSelectChange;
    this.#onTemplateSaved = onTemplateSaved;
    this.#onTestSent = onTestSent;
    this.#onOpenOutbox = onOpenOutbox;
  }

  get selectedKey() {
    return this.#selectedKey;
  }

  get loaded() {
    return this.#loaded;
  }

  hasUnsavedChanges() {
    if (!this.#draft || !this.#baselineSnap) return false;
    return draftSnapshot(this.#draft) !== this.#baselineSnap;
  }

  dispose() {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    this.#previewAbort?.abort();
    this.#previewAbort = null;
  }

  async ensureLoaded(initialKey = '') {
    if (initialKey) this.#pendingSelectKey = initialKey;
    this.#mountShell();
    if (this.#loaded) {
      if (this.#pendingSelectKey && this.#pendingSelectKey !== this.#selectedKey) {
        const key = this.#pendingSelectKey;
        this.#pendingSelectKey = '';
        await this.selectTemplate(key);
      }
      return;
    }
    await this.loadTemplates();
  }

  async loadTemplates({ silent = false } = {}) {
    this.#mountShell();
    if (this.#loading) return;
    this.#loading = true;
    this.#error = false;
    if (!silent) this.#syncVisibility();

    try {
      const list = await adminApi.listMailTemplates();
      this.#templates = Array.isArray(list) ? list : [];
      this.#loaded = true;
      this.#error = false;

      const wanted = this.#pendingSelectKey || this.#selectedKey;
      this.#pendingSelectKey = '';
      const matched = this.#templates.find((t) => t.template_key === wanted) || this.#templates[0];

      if (matched && (!this.#selectedKey || !this.hasUnsavedChanges())) {
        this.#applySelectedTemplate(matched);
        this.#onSelectChange?.(matched.template_key);
      } else {
        this.#renderSidebar();
        this.#renderHeader();
      }
    } catch {
      this.#error = !this.#templates.length;
    } finally {
      this.#loading = false;
      this.#syncVisibility();
    }
  }

  async selectTemplate(key, { skipConfirm = false, notifyHash = true } = {}) {
    if (!key) return;
    if (!this.#loaded) {
      this.#pendingSelectKey = key;
      await this.loadTemplates();
      return;
    }
    const target = this.#templates.find((t) => t.template_key === key);
    if (!target) return;
    if (target.template_key === this.#selectedKey && this.#draft) return;

    if (!skipConfirm && this.hasUnsavedChanges()) {
      const current = this.#currentTemplate();
      const c = ADMIN_COPY.mail;
      const discard = await confirmModal({
        title: c.tplSwitchUnsavedTitle,
        message: c.tplSwitchUnsavedMsg(current?.name || this.#selectedKey),
        confirmText: c.tplSwitchDiscardBtn,
        cancelText: c.tplSwitchStayBtn,
        tone: 'danger',
      });
      if (!discard) return;
    }

    this.#applySelectedTemplate(target);
    if (notifyHash) this.#onSelectChange?.(target.template_key);
  }

  async saveCurrent() {
    const tpl = this.#currentTemplate();
    if (!tpl || !this.#draft || this.#saving) return;
    const c = ADMIN_COPY.mail;

    const subject = String(this.#draft.subject_template || '').trim();
    const body = String(this.#draft.body_template || '').trim();
    if (!subject) {
      toast.error(c.tplSubjectRequired);
      this.#host.querySelector('#tpl-subject')?.focus?.();
      return;
    }
    if (!body) {
      toast.error(c.tplBodyRequired);
      return;
    }

    this.#saving = true;
    this.#syncActionButtons();
    try {
      const saved = await adminStore.runQuiet(
        () =>
          adminApi.saveMailTemplate(tpl.template_key, {
            subject_template: subject,
            body_template: body,
          }),
        c.tplSavedToast(tpl.name),
      );
      this.#replaceTemplate(saved);
      this.#draft = {
        subject_template: saved.subject_template,
        body_template: saved.body_template,
      };
      this.#baselineSnap = draftSnapshot(this.#draft);
      this.#syncEditorInputs();
      this.#renderSidebar();
      this.#renderHeader();
      this.#onDirtyChange?.();
      this.#onTemplateSaved?.(saved);
      void this.#fetchPreviewImmediate();
    } catch {
      // 错误提示由 runQuiet 自动弹出
    } finally {
      this.#saving = false;
      this.#syncActionButtons();
    }
  }

  #currentTemplate() {
    return this.#templates.find((t) => t.template_key === this.#selectedKey) || null;
  }

  #replaceTemplate(updated) {
    if (!updated?.template_key) return;
    this.#templates = this.#templates.map((t) =>
      t.template_key === updated.template_key ? updated : t,
    );
  }

  #applySelectedTemplate(tpl) {
    this.#selectedKey = tpl.template_key;
    this.#draft = {
      subject_template: tpl.subject_template ?? '',
      body_template: tpl.body_template ?? '',
    };
    this.#baselineSnap = draftSnapshot(this.#draft);
    this.#activeField = 'body';
    this.#selectionMap = { subject: null, body: null };
    this.#previewData = null;

    this.#syncEditorInputs();
    this.#renderSidebar();
    this.#renderHeader();
    this.#renderVariableChips(tpl);
    this.#onDirtyChange?.();
    void this.#fetchPreviewImmediate();
  }

  #mountShell() {
    if (this.#shellMounted || !this.#host) return;
    this.#shellMounted = true;
    const c = ADMIN_COPY.mail;

    renderInto(
      this.#host,
      html`
        <div class="tpl-status-host" id="tpl-status-host"></div>

        <div class="tpl-layout is-hidden" id="tpl-layout">
          <aside class="tpl-sidebar" id="tpl-sidebar-host"></aside>

          <section class="tpl-main">
            <header class="tpl-header" id="tpl-header-host"></header>

            <div class="tpl-workbench">
              <!-- 编辑区（持久化表单控件，输入绝不丢焦） -->
              <div class="tpl-editor-col">
                <yukilog-input
                  id="tpl-subject"
                  label="${c.tplSubjectLabel}"
                  placeholder="${c.tplSubjectPlaceholder}"
                ></yukilog-input>

                <div class="tpl-vars-box" id="tpl-vars-host"></div>

                <yukilog-textarea
                  id="tpl-body"
                  label="${c.tplBodyLabel}"
                  placeholder="${c.tplBodyPlaceholder}"
                  hint="${c.tplBodyHint}"
                  rows="12"
                ></yukilog-textarea>
              </div>

              <!-- 实时预览区（严格空 sandbox="" 隔离渲染） -->
              <div class="tpl-preview-col">
                <div class="tpl-preview-head">
                  <div class="tpl-preview-title-wrap">
                    <yukilog-icon name="eye" size="14"></yukilog-icon>
                    <strong>${c.previewHeading}</strong>
                    <span class="tpl-preview-loading is-hidden" id="tpl-preview-loading">${c.previewLoading}</span>
                  </div>
                  <yukilog-segmented
                    id="tpl-preview-mode"
                    value="${this.#previewMode}"
                    memory-key="admin:mail-preview-mode"
                  ></yukilog-segmented>
                </div>

                <div class="tpl-preview-subject-bar">
                  <span class="tpl-preview-subject-label">${c.previewSubjectLabel}</span>
                  <strong class="tpl-preview-subject-text" id="tpl-preview-subject"></strong>
                </div>

                <div class="tpl-preview-stage">
                  <div class="tpl-preview-err is-hidden" id="tpl-preview-err"></div>
                  <iframe
                    class="tpl-preview-frame"
                    id="tpl-preview-iframe"
                    sandbox=""
                    referrerpolicy="no-referrer"
                    aria-label="${c.previewIframeTitle}"
                  ></iframe>
                  <pre class="tpl-preview-text is-hidden" id="tpl-preview-text"></pre>
                </div>

                <p class="tpl-preview-foot">${c.previewSandboxHint}</p>
              </div>
            </div>
          </section>
        </div>

        <!-- 发送测试邮件弹窗 -->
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

    this.#bindShellEvents();
  }

  #bindShellEvents() {
    const opts = { signal: this.#signal };
    const c = ADMIN_COPY.mail;

    const previewSeg = this.#host.querySelector('#tpl-preview-mode');
    if (previewSeg) {
      previewSeg.options = [
        { value: 'html', label: c.previewModeHtml },
        { value: 'text', label: c.previewModeText },
      ];
      previewSeg.value = this.#previewMode;
      previewSeg.addEventListener(
        'change',
        (event) => {
          const next = event.detail?.value === 'text' ? 'text' : 'html';
          if (next === this.#previewMode) return;
          this.#previewMode = next;
          this.#syncPreviewModeUi();
        },
        opts,
      );
    }

    const subjectEl = this.#host.querySelector('#tpl-subject');
    const bodyEl = this.#host.querySelector('#tpl-body');

    subjectEl?.addEventListener(
      'focusin',
      () => {
        this.#activeField = 'subject';
        this.#captureSelection('subject', subjectEl);
      },
      opts,
    );
    bodyEl?.addEventListener(
      'focusin',
      () => {
        this.#activeField = 'body';
        this.#captureSelection('body', bodyEl);
      },
      opts,
    );

    subjectEl?.addEventListener(
      'input',
      (event) => {
        if (!this.#draft) return;
        this.#activeField = 'subject';
        this.#draft.subject_template = event.detail?.value ?? subjectEl.value ?? '';
        this.#captureSelection('subject', subjectEl);
        this.#onDraftEdited();
      },
      opts,
    );
    bodyEl?.addEventListener(
      'input',
      (event) => {
        if (!this.#draft) return;
        this.#activeField = 'body';
        this.#draft.body_template = event.detail?.value ?? bodyEl.value ?? '';
        this.#captureSelection('body', bodyEl);
        this.#onDraftEdited();
      },
      opts,
    );

    // 监听光标选区变化，确保点击变量芯片时总能插入到精确光标处
    const bindInnerSelection = (fieldKey, hostEl) => {
      const attach = () => {
        const inner = getInnerControl(hostEl);
        if (!inner) return;
        const record = () => {
          this.#activeField = fieldKey;
          this.#captureSelection(fieldKey, hostEl);
        };
        inner.addEventListener('keyup', record, opts);
        inner.addEventListener('mouseup', record, opts);
        inner.addEventListener('select', record, opts);
        inner.addEventListener('blur', () => this.#captureSelection(fieldKey, hostEl), opts);
      };
      requestAnimationFrame(attach);
    };
    bindInnerSelection('subject', subjectEl);
    bindInnerSelection('body', bodyEl);

    // 测试发信弹窗事件
    const modal = this.#host.querySelector('#tpl-test-modal');
    const testForm = this.#host.querySelector('#tpl-test-form');
    const testEmailInput = this.#host.querySelector('#tpl-test-email');

    testEmailInput?.addEventListener(
      'input',
      (event) => {
        this.#testRecipient = event.detail?.value ?? testEmailInput.value ?? '';
      },
      opts,
    );

    testForm?.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        void this.#submitTestEmail();
      },
      opts,
    );

    this.#host.querySelector('#tpl-test-cancel')?.addEventListener('click', () => modal?.close(), opts);
    this.#host.querySelector('#tpl-test-submit')?.addEventListener('click', () => void this.#submitTestEmail(), opts);
  }

  #captureSelection(fieldKey, hostEl) {
    const inner = getInnerControl(hostEl);
    if (!inner) return;
    const start = typeof inner.selectionStart === 'number' ? inner.selectionStart : inner.value.length;
    const end = typeof inner.selectionEnd === 'number' ? inner.selectionEnd : start;
    this.#selectionMap[fieldKey] = { start, end };
  }

  #insertVariableToken(varKey) {
    if (!this.#draft || !varKey) return;
    const token = `{{${varKey}}}`;
    const fieldKey = this.#activeField === 'subject' ? 'subject' : 'body';
    const hostEl = this.#host.querySelector(fieldKey === 'subject' ? '#tpl-subject' : '#tpl-body');
    const inner = getInnerControl(hostEl);
    const currentText = String(
      fieldKey === 'subject' ? this.#draft.subject_template ?? '' : this.#draft.body_template ?? '',
    );

    const saved = this.#selectionMap[fieldKey];
    let start = typeof inner?.selectionStart === 'number' ? inner.selectionStart : (saved?.start ?? currentText.length);
    let end = typeof inner?.selectionEnd === 'number' ? inner.selectionEnd : (saved?.end ?? start);
    start = Math.max(0, Math.min(currentText.length, start));
    end = Math.max(start, Math.min(currentText.length, end));

    const nextText = `${currentText.slice(0, start)}${token}${currentText.slice(end)}`;
    const nextCaret = start + token.length;

    if (fieldKey === 'subject') {
      this.#draft.subject_template = nextText;
    } else {
      this.#draft.body_template = nextText;
    }
    if (hostEl) hostEl.value = nextText;
    this.#selectionMap[fieldKey] = { start: nextCaret, end: nextCaret };

    if (inner) {
      inner.focus();
      try {
        inner.setSelectionRange(nextCaret, nextCaret);
      } catch {
        // 某些输入类型忽略选区设置
      }
    }

    this.#onDraftEdited();
  }

  #onDraftEdited() {
    this.#syncActionButtons();
    this.#syncDirtyIndicators();
    this.#onDirtyChange?.();
    this.#schedulePreview();
  }

  #syncVisibility() {
    const statusHost = this.#host.querySelector('#tpl-status-host');
    const layout = this.#host.querySelector('#tpl-layout');
    if (!statusHost || !layout) return;
    const c = ADMIN_COPY.mail;

    if (this.#loading && !this.#loaded) {
      layout.classList.add('is-hidden');
      statusHost.classList.remove('is-hidden');
      renderInto(
        statusHost,
        html`
          <yukilog-card padding="md">
            <yukilog-skeleton lines="8" height="36"></yukilog-skeleton>
          </yukilog-card>
        `,
      );
      return;
    }

    if (this.#error && !this.#templates.length) {
      layout.classList.add('is-hidden');
      statusHost.classList.remove('is-hidden');
      renderInto(
        statusHost,
        html`
          <div class="mail-empty-box">
            <yukilog-empty text="${c.loadFailed}">
              <yukilog-button id="btn-retry-tpl" tone="secondary" size="sm" pill>
                <yukilog-icon name="refresh" size="14"></yukilog-icon>
                <span>${c.retryLoadBtn}</span>
              </yukilog-button>
            </yukilog-empty>
          </div>
        `,
      );
      statusHost
        .querySelector('#btn-retry-tpl')
        ?.addEventListener('click', () => void this.loadTemplates(), { signal: this.#signal });
      return;
    }

    statusHost.classList.add('is-hidden');
    statusHost.replaceChildren();
    layout.classList.remove('is-hidden');
  }

  #syncEditorInputs() {
    const subjectEl = this.#host.querySelector('#tpl-subject');
    const bodyEl = this.#host.querySelector('#tpl-body');
    if (subjectEl) subjectEl.value = this.#draft?.subject_template ?? '';
    if (bodyEl) bodyEl.value = this.#draft?.body_template ?? '';
    this.#syncActionButtons();
  }

  #renderSidebar() {
    const sidebar = this.#host.querySelector('#tpl-sidebar-host');
    if (!sidebar) return;
    const c = ADMIN_COPY.mail;
    const dirty = this.hasUnsavedChanges();

    const groups = c.tplCategoryOrder
      .map((cat) => ({
        cat,
        label: c.tplCategories[cat] || cat,
        items: this.#templates.filter((t) => t.category === cat),
      }))
      .filter((g) => g.items.length > 0);

    renderInto(
      sidebar,
      html`
        <div class="tpl-sidebar-head">
          <strong>${c.tplSidebarTitle}</strong>
          <span class="tpl-sidebar-count">${this.#templates.length}</span>
        </div>

        <div class="tpl-groups">
          ${groups.map(
            (group) => html`
              <div class="tpl-group">
                <div class="tpl-group-head">
                  <span>${group.label}</span>
                  <span class="tpl-group-count">${group.items.length}</span>
                </div>
                <div class="tpl-group-list">
                  ${group.items.map((tpl) => {
                    const active = tpl.template_key === this.#selectedKey;
                    return html`
                      <button
                        class="tpl-item ${active ? 'is-active' : ''}"
                        type="button"
                        data-tpl-key="${tpl.template_key}"
                      >
                        <span class="tpl-item-top">
                          <span class="tpl-item-name">${tpl.name}</span>
                          ${active && dirty
                            ? html`<span class="tpl-dirty-dot" data-tip="${c.tplUnsavedBadge}" aria-hidden="true"></span>`
                            : ''}
                        </span>
                        <span class="tpl-item-meta">
                          <span class="tpl-item-kicker">${tpl.kicker}</span>
                          ${tpl.customized
                            ? html`<yukilog-badge size="xs" tone="primary">${c.tplCustomizedBadge}</yukilog-badge>`
                            : ''}
                        </span>
                      </button>
                    `;
                  })}
                </div>
              </div>
            `,
          )}
        </div>
      `,
    );

    for (const btn of sidebar.querySelectorAll('[data-tpl-key]')) {
      btn.addEventListener(
        'click',
        () => {
          const key = btn.dataset.tplKey;
          if (key) void this.selectTemplate(key);
        },
        { signal: this.#signal },
      );
    }
  }

  #renderHeader() {
    const header = this.#host.querySelector('#tpl-header-host');
    if (!header) return;
    const tpl = this.#currentTemplate();
    const c = ADMIN_COPY.mail;

    if (!tpl) {
      renderInto(header, html`<p class="tpl-empty-msg">${c.tplEmptySelect}</p>`);
      return;
    }

    const dirty = this.hasUnsavedChanges();
    const catLabel = c.tplCategories[tpl.category] || tpl.category;

    renderInto(
      header,
      html`
        <div class="tpl-header-copy">
          <div class="tpl-header-title-row">
            <h2 class="tpl-title">${tpl.name}</h2>
            <yukilog-badge size="xs" tone="default">${catLabel}</yukilog-badge>
            <yukilog-badge size="xs" tone="${tpl.customized ? 'primary' : 'default'}">
              ${tpl.customized ? c.tplCustomizedBadge : c.tplDefaultBadge}
            </yukilog-badge>
            <yukilog-badge
              id="tpl-unsaved-badge"
              size="xs"
              tone="warn"
              class="${dirty ? '' : 'is-hidden'}"
            >${c.tplUnsavedBadge}</yukilog-badge>
          </div>
          <p class="tpl-desc">
            <span>${tpl.description}</span>
            ${tpl.updated_at
              ? html`<span class="tpl-updated-at"> · ${c.tplUpdatedAt(formatDate(tpl.updated_at, { withTime: true }))}</span>`
              : ''}
          </p>
        </div>

        <div class="tpl-header-ops">
          <yukilog-button
            id="btn-tpl-test"
            size="sm"
            tone="secondary"
            pill
            data-tip="${c.testBtnTip}"
          >
            <yukilog-icon name="mail" size="13"></yukilog-icon>
            <span>${c.testBtn}</span>
          </yukilog-button>

          <yukilog-button
            id="btn-tpl-reset"
            size="sm"
            tone="ghost"
            pill
            data-tip="${c.tplResetTip}"
            ${!tpl.customized && !dirty ? 'disabled' : ''}
          >
            <yukilog-icon name="undo" size="13"></yukilog-icon>
            <span>${c.tplResetBtn}</span>
          </yukilog-button>

          <yukilog-button
            id="btn-tpl-save"
            size="sm"
            tone="ink"
            pill
            data-tip="${c.tplSaveShortcutTip}"
            ${!dirty || this.#saving ? 'disabled' : ''}
            ${this.#saving ? 'loading' : ''}
          >
            <yukilog-icon name="check" size="13"></yukilog-icon>
            <span>${c.tplSaveBtn}</span>
          </yukilog-button>
        </div>
      `,
    );

    const opts = { signal: this.#signal };
    header.querySelector('#btn-tpl-test')?.addEventListener('click', () => this.#openTestModal(), opts);
    header.querySelector('#btn-tpl-reset')?.addEventListener('click', () => void this.#resetCurrent(), opts);
    header.querySelector('#btn-tpl-save')?.addEventListener('click', () => void this.saveCurrent(), opts);
  }

  #syncDirtyIndicators() {
    const dirty = this.hasUnsavedChanges();
    this.#host.querySelector('#tpl-unsaved-badge')?.classList.toggle('is-hidden', !dirty);
    const activeItem = this.#host.querySelector(`.tpl-item[data-tpl-key="${this.#selectedKey}"]`);
    if (activeItem) {
      const existingDot = activeItem.querySelector('.tpl-dirty-dot');
      if (dirty && !existingDot) {
        this.#renderSidebar();
      } else if (!dirty && existingDot) {
        existingDot.remove();
      }
    }
  }

  #syncActionButtons() {
    const tpl = this.#currentTemplate();
    const dirty = this.hasUnsavedChanges();
    const saveBtn = this.#host.querySelector('#btn-tpl-save');
    const resetBtn = this.#host.querySelector('#btn-tpl-reset');
    if (saveBtn) {
      saveBtn.disabled = !dirty || this.#saving;
      saveBtn.loading = this.#saving;
    }
    if (resetBtn) {
      resetBtn.disabled = this.#resetting || (!tpl?.customized && !dirty);
      resetBtn.loading = this.#resetting;
    }
  }

  #renderVariableChips(tpl) {
    const host = this.#host.querySelector('#tpl-vars-host');
    if (!host) return;
    const c = ADMIN_COPY.mail;
    const vars = Array.isArray(tpl.variables) ? tpl.variables : [];
    const layoutVars = [];
    if (String(tpl.default_body || '').includes('{{extra_block}}')) {
      layoutVars.push({
        key: 'extra_block',
        label: c.tplLayoutBlockLabel,
        tip: c.tplLayoutBlockTip,
      });
    }
    if (String(tpl.default_body || '').includes('{{cta_button}}')) {
      layoutVars.push({
        key: 'cta_button',
        label: c.tplLayoutCtaLabel,
        tip: c.tplLayoutCtaTip,
      });
    }

    renderInto(
      host,
      html`
        <span class="tpl-vars-label">${c.tplVariablesLabel}</span>
        <div class="tpl-vars-list">
          ${vars.map(
            (v) => html`
              <yukilog-chip
                size="sm"
                tone="default"
                data-var-key="${v.key}"
                data-tip="${c.tplVariableTip(v.key, v.sample)}"
              >
                <span class="var-chip-label">${v.label}</span>
                <code class="var-chip-key">{{${v.key}}}</code>
              </yukilog-chip>
            `,
          )}
          ${layoutVars.map(
            (lv) => html`
              <yukilog-chip
                size="sm"
                tone="primary"
                data-var-key="${lv.key}"
                data-tip="${lv.tip}"
              >
                <span class="var-chip-label">${lv.label}</span>
                <code class="var-chip-key">{{${lv.key}}}</code>
              </yukilog-chip>
            `,
          )}
        </div>
      `,
    );

    for (const chip of host.querySelectorAll('[data-var-key]')) {
      chip.addEventListener(
        'mousedown',
        (event) => {
          event.preventDefault();
        },
        { signal: this.#signal },
      );
      chip.addEventListener(
        'click',
        () => {
          const key = chip.dataset.varKey;
          if (key) this.#insertVariableToken(key);
        },
        { signal: this.#signal },
      );
    }
  }

  #schedulePreview() {
    clearTimeout(this.#previewTimer);
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      void this.#fetchPreviewImmediate();
    }, PREVIEW_DEBOUNCE_MS);
  }

  async #fetchPreviewImmediate() {
    const tpl = this.#currentTemplate();
    if (!tpl || !this.#draft) return;

    clearTimeout(this.#previewTimer);
    this.#previewTimer = 0;
    this.#previewAbort?.abort();
    const controller = new AbortController();
    this.#previewAbort = controller;
    const seq = ++this.#previewSeq;

    const loadingEl = this.#host.querySelector('#tpl-preview-loading');
    const errEl = this.#host.querySelector('#tpl-preview-err');
    loadingEl?.classList.remove('is-hidden');

    try {
      const res = await adminApi.previewMailTemplate(
        tpl.template_key,
        {
          subject_template: this.#draft.subject_template,
          body_template: this.#draft.body_template,
        },
        controller.signal,
      );
      if (seq !== this.#previewSeq) return;
      this.#previewData = res;
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }
      this.#syncPreviewContent();
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== this.#previewSeq) return;
      if (errEl) {
        errEl.textContent = err?.message || ADMIN_COPY.mail.previewFailed;
        errEl.classList.remove('is-hidden');
      }
    } finally {
      if (seq === this.#previewSeq) {
        loadingEl?.classList.add('is-hidden');
      }
    }
  }

  #syncPreviewContent() {
    const subjEl = this.#host.querySelector('#tpl-preview-subject');
    const iframe = this.#host.querySelector('#tpl-preview-iframe');
    const textEl = this.#host.querySelector('#tpl-preview-text');

    if (subjEl) subjEl.textContent = this.#previewData?.subject || '';
    if (iframe) iframe.srcdoc = this.#previewData?.html || '';
    if (textEl) textEl.textContent = this.#previewData?.text || '';
    this.#syncPreviewModeUi();
  }

  #syncPreviewModeUi() {
    const iframe = this.#host.querySelector('#tpl-preview-iframe');
    const textEl = this.#host.querySelector('#tpl-preview-text');
    const isHtml = this.#previewMode !== 'text';
    iframe?.classList.toggle('is-hidden', !isHtml);
    textEl?.classList.toggle('is-hidden', isHtml);
  }

  async #resetCurrent() {
    const tpl = this.#currentTemplate();
    if (!tpl || this.#resetting) return;
    const c = ADMIN_COPY.mail;

    const ok = await confirmModal({
      title: c.tplResetConfirmTitle(tpl.name),
      message: c.tplResetConfirmMsg,
      confirmText: c.tplResetConfirmBtn,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!ok) return;

    if (!tpl.customized) {
      this.#draft = {
        subject_template: tpl.default_subject,
        body_template: tpl.default_body,
      };
      this.#baselineSnap = draftSnapshot(this.#draft);
      this.#syncEditorInputs();
      this.#renderSidebar();
      this.#renderHeader();
      this.#onDirtyChange?.();
      toast.success(c.tplResetToast(tpl.name));
      void this.#fetchPreviewImmediate();
      return;
    }

    this.#resetting = true;
    this.#syncActionButtons();
    try {
      const reset = await adminStore.runQuiet(
        () => adminApi.resetMailTemplate(tpl.template_key),
        c.tplResetToast(tpl.name),
      );
      this.#replaceTemplate(reset);
      this.#draft = {
        subject_template: reset.subject_template,
        body_template: reset.body_template,
      };
      this.#baselineSnap = draftSnapshot(this.#draft);
      this.#syncEditorInputs();
      this.#renderSidebar();
      this.#renderHeader();
      this.#onDirtyChange?.();
      this.#onTemplateSaved?.(reset);
      void this.#fetchPreviewImmediate();
    } catch {
      // 错误提示由 runQuiet 自动弹出
    } finally {
      this.#resetting = false;
      this.#syncActionButtons();
    }
  }

  #openTestModal() {
    const tpl = this.#currentTemplate();
    const modal = this.#host.querySelector('#tpl-test-modal');
    if (!tpl || !modal) return;

    if (!this.#testRecipient) {
      this.#testRecipient = adminStore.notificationSettings?.notification_email || '';
    }
    this.#lastTestResult = null;

    const nameEl = this.#host.querySelector('#tpl-test-name');
    if (nameEl) nameEl.textContent = tpl.name;

    const emailInput = this.#host.querySelector('#tpl-test-email');
    if (emailInput) emailInput.value = this.#testRecipient;

    const ov = this.#getOverview?.();
    const smtpWarn = this.#host.querySelector('#tpl-test-smtp-warn');
    if (smtpWarn) {
      smtpWarn.classList.toggle('is-hidden', Boolean(!ov || ov.smtp_configured));
    }

    this.#renderTestResult();
    modal.open = true;
    requestAnimationFrame(() => emailInput?.focus?.());
  }

  async #submitTestEmail() {
    const tpl = this.#currentTemplate();
    if (!tpl || this.#sendingTest) return;
    const c = ADMIN_COPY.mail;

    const emailInput = this.#host.querySelector('#tpl-test-email');
    const recipient = String(emailInput?.value ?? this.#testRecipient ?? '').trim();
    if (!recipient || !recipient.includes('@')) {
      toast.error(c.testEmailRequired);
      emailInput?.focus?.();
      return;
    }
    this.#testRecipient = recipient;

    const submitBtn = this.#host.querySelector('#tpl-test-submit');
    this.#sendingTest = true;
    if (submitBtn) submitBtn.loading = true;

    try {
      const res = await adminStore.runQuiet(() =>
        adminApi.sendTestMail(tpl.template_key, {
          recipient_email: recipient,
          subject_template: this.#draft?.subject_template,
          body_template: this.#draft?.body_template,
        }),
      );
      this.#lastTestResult = res;
      this.#renderTestResult();
      if (res.sent) {
        toast.success(c.testResultSent);
      } else {
        toast.error(res.detail || c.testResultFailed);
      }
      if (res.delivery_id) {
        this.#onTestSent?.(res);
      }
    } catch {
      // 网络或校验错误由 runQuiet 自动提示
    } finally {
      this.#sendingTest = false;
      if (submitBtn) submitBtn.loading = false;
    }
  }

  #renderTestResult() {
    const box = this.#host.querySelector('#tpl-test-result');
    if (!box) return;
    const res = this.#lastTestResult;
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
