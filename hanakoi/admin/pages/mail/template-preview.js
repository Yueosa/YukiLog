/**
 * 邮件模板工坊：实时沙箱预览控制器（TemplatePreview）。
 * - 管理 HTML / 纯文本模式切换、防抖预览请求与 AbortController 防乱序；
 * - 严格保持 <iframe sandbox=""> 与纯文本容器持久复用，不触发节点重建。
 */

import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { adminApi } from '../../api/client.js';

const PREVIEW_DEBOUNCE_MS = 320;

export class TemplatePreview {
  #host;
  #signal;
  #getCurrentTemplate;
  #getDraft;

  #mode = 'html'; // 'html' | 'text'
  #timer = 0;
  #abort = null;
  #seq = 0;
  #data = null;

  constructor({ host, signal, getCurrentTemplate, getDraft }) {
    this.#host = host;
    this.#signal = signal;
    this.#getCurrentTemplate = getCurrentTemplate;
    this.#getDraft = getDraft;
  }

  get mode() {
    return this.#mode;
  }

  bind() {
    const c = ADMIN_COPY.mail;
    const seg = this.#host?.querySelector('#tpl-preview-mode');
    if (!seg) return;
    seg.options = [
      { value: 'html', label: c.previewModeHtml },
      { value: 'text', label: c.previewModeText },
    ];
    seg.value = this.#mode;
    seg.addEventListener(
      'change',
      (event) => {
        const next = event.detail?.value === 'text' ? 'text' : 'html';
        if (next === this.#mode) return;
        this.#mode = next;
        this.#syncModeUi();
      },
      { signal: this.#signal },
    );
  }

  resetData() {
    this.#data = null;
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#timer = 0;
    this.#abort?.abort();
    this.#abort = null;
  }

  schedule() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = 0;
      void this.fetchImmediate();
    }, PREVIEW_DEBOUNCE_MS);
  }

  async fetchImmediate() {
    const tpl = this.#getCurrentTemplate?.();
    const draft = this.#getDraft?.();
    if (!tpl || !draft || !this.#host) return;

    clearTimeout(this.#timer);
    this.#timer = 0;
    this.#abort?.abort();
    const controller = new AbortController();
    this.#abort = controller;
    const seq = ++this.#seq;

    const loadingEl = this.#host.querySelector('#tpl-preview-loading');
    const errEl = this.#host.querySelector('#tpl-preview-err');
    loadingEl?.classList.remove('is-hidden');

    try {
      const res = await adminApi.previewMailTemplate(
        tpl.template_key,
        {
          subject_template: draft.subject_template,
          body_template: draft.body_template,
        },
        controller.signal,
      );
      if (seq !== this.#seq) return;
      this.#data = res;
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }
      this.#syncContent();
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== this.#seq) return;
      if (errEl) {
        errEl.textContent = err?.message || ADMIN_COPY.mail.previewFailed;
        errEl.classList.remove('is-hidden');
      }
    } finally {
      if (seq === this.#seq) {
        loadingEl?.classList.add('is-hidden');
      }
    }
  }

  #syncContent() {
    const subjEl = this.#host.querySelector('#tpl-preview-subject');
    const iframe = this.#host.querySelector('#tpl-preview-iframe');
    const textEl = this.#host.querySelector('#tpl-preview-text');

    if (subjEl) subjEl.textContent = this.#data?.subject || '';
    if (iframe) iframe.srcdoc = this.#data?.html || '';
    if (textEl) textEl.textContent = this.#data?.text || '';
    this.#syncModeUi();
  }

  #syncModeUi() {
    const iframe = this.#host.querySelector('#tpl-preview-iframe');
    const textEl = this.#host.querySelector('#tpl-preview-text');
    const isHtml = this.#mode !== 'text';
    iframe?.classList.toggle('is-hidden', !isHtml);
    textEl?.classList.toggle('is-hidden', isHtml);
  }
}
