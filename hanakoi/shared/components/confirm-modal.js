/**
 * <yukilog-confirm-modal> 与命令式 confirmModal(options)：
 * 基于 <yukilog-modal> 的统一确认对话框，支持单例命令式 Promise<boolean> 调用与声明式挂载。
 * - 支持 title、message、detail（次级提示文案）、links（可点击关联跳转列表，如媒体引用警告）、
 *   confirmText、cancelText、tone（默认 danger）、confirmDisabled、size（默认 sm）；
 * - 底部按钮直接置于 <yukilog-modal> 的 slot="footer"，无多余包裹层。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import { navigateHash, navigatePath } from '../core/router.js';
import { COMMON_COPY } from '../copy/common.js';
import './button.js';
import './icon.js';
import './modal.js';

const sheet = await loadStyleSheet(new URL('./confirm-modal.css', import.meta.url));

function normalizeLinks(links) {
  if (!Array.isArray(links)) return [];
  return links
    .map((item) => {
      if (typeof item === 'string') {
        const label = item.trim();
        return label ? { label, href: '' } : null;
      }
      if (!item || typeof item !== 'object') return null;
      const label = String(item.label ?? item.text ?? '').trim();
      const href = String(item.href ?? '').trim();
      if (!label && !href) return null;
      return { label: label || href, href };
    })
    .filter(Boolean);
}

function isExternalHref(href) {
  return /^(?:https?:|mailto:|tel:)/i.test(href);
}

export class YukilogConfirmModal extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = [
    'open',
    'heading',
    'title',
    'message',
    'detail',
    'confirm-text',
    'cancel-text',
    'tone',
    'confirm-disabled',
    'size',
  ];

  #mounted = false;
  #bound = false;
  #title = '';
  #message = '';
  #detail = '';
  #confirmText = '';
  #cancelText = '';
  #tone = 'danger';
  #confirmDisabled = false;
  #size = 'sm';
  #links = [];
  #resolver = null;
  #linksAbort = null;

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
  }

  get heading() {
    return this.#title;
  }
  set heading(val) {
    this.#title = String(val ?? '');
    this.#sync();
  }

  get message() {
    return this.#message;
  }
  set message(val) {
    this.#message = String(val ?? '');
    this.#sync();
  }

  get detail() {
    return this.#detail;
  }
  set detail(val) {
    this.#detail = String(val ?? '');
    this.#sync();
  }

  get confirmText() {
    return this.#confirmText;
  }
  set confirmText(val) {
    this.#confirmText = String(val ?? '');
    this.#sync();
  }

  get cancelText() {
    return this.#cancelText;
  }
  set cancelText(val) {
    this.#cancelText = String(val ?? '');
    this.#sync();
  }

  get tone() {
    return this.#tone;
  }
  set tone(val) {
    this.#tone = String(val || 'danger');
    this.#sync();
  }

  get confirmDisabled() {
    return this.#confirmDisabled;
  }
  set confirmDisabled(val) {
    this.#confirmDisabled = Boolean(val);
    this.#sync();
  }

  get size() {
    return this.#size;
  }
  set size(val) {
    this.#size = String(val || 'sm');
    this.#sync();
  }

  get links() {
    return this.#links;
  }
  set links(val) {
    this.#links = normalizeLinks(val);
    this.#sync();
  }

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      // 清除原生 title 属性，防止弹窗任意位置触发浏览器默认灰色提示条
      this.removeAttribute('title');
    }
    if (this.hasAttribute('message')) this.#message = this.getAttribute('message') || '';
    if (this.hasAttribute('detail')) this.#detail = this.getAttribute('detail') || '';
    if (this.hasAttribute('confirm-text')) this.#confirmText = this.getAttribute('confirm-text') || '';
    if (this.hasAttribute('cancel-text')) this.#cancelText = this.getAttribute('cancel-text') || '';
    if (this.hasAttribute('tone')) this.#tone = this.getAttribute('tone') || 'danger';
    if (this.hasAttribute('confirm-disabled')) this.#confirmDisabled = true;
    if (this.hasAttribute('size')) this.#size = this.getAttribute('size') || 'sm';
  }

  onDisconnect() {
    this.#linksAbort?.abort();
    this.#linksAbort = null;
    this.#bound = false;
    this.#resolvePending(false);
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    switch (name) {
      case 'title':
        if (nextVal !== null) {
          this.#title = nextVal;
          this.removeAttribute('title');
          this.#sync();
        }
        return;
      case 'heading':
        this.#title = nextVal ?? '';
        this.#sync();
        return;
      case 'message':
        this.#message = nextVal ?? '';
        this.#sync();
        return;
      case 'detail':
        this.#detail = nextVal ?? '';
        this.#sync();
        return;
      case 'confirm-text':
        this.#confirmText = nextVal ?? '';
        this.#sync();
        return;
      case 'cancel-text':
        this.#cancelText = nextVal ?? '';
        this.#sync();
        return;
      case 'tone':
        this.#tone = nextVal || 'danger';
        this.#sync();
        return;
      case 'confirm-disabled':
        this.#confirmDisabled = nextVal !== null;
        this.#sync();
        return;
      case 'size':
        this.#size = nextVal || 'sm';
        this.#sync();
        return;
      case 'open':
        if (!this.open) this.#resolvePending(false);
        this.#sync();
        return;
      default:
        super.attributeChangedCallback(name, _oldVal, nextVal);
    }
  }

  /** 命令式打开确认框，用户点击确认返回 true，取消/关闭返回 false。 */
  ask({
    title = COMMON_COPY.confirm.defaultTitle,
    message = '',
    detail = '',
    confirmText = COMMON_COPY.actions.confirm,
    cancelText = COMMON_COPY.actions.cancel,
    tone = 'danger',
    confirmDisabled = false,
    links = [],
    size = 'sm',
  } = {}) {
    this.#resolvePending(false);

    this.#title = String(title ?? COMMON_COPY.confirm.defaultTitle);
    this.#message = String(message ?? '');
    this.#detail = String(detail ?? '');
    this.#confirmText = String(confirmText || COMMON_COPY.actions.confirm);
    this.#cancelText = String(cancelText || COMMON_COPY.actions.cancel);
    this.#tone = String(tone || 'danger');
    this.#confirmDisabled = Boolean(confirmDisabled);
    this.#links = normalizeLinks(links);
    this.#size = String(size || 'sm');

    return new Promise((resolve) => {
      this.#resolver = resolve;
      const wasOpen = this.open;
      this.open = true;
      if (this.isConnected) {
        if (!this.#mounted) this.updateNow();
        else if (wasOpen) this.#sync();
      }
    });
  }

  #resolvePending(result) {
    if (!this.#resolver) return;
    const resolve = this.#resolver;
    this.#resolver = null;
    resolve(Boolean(result));
  }

  #finish(confirmed) {
    this.#resolvePending(confirmed);
    if (this.open) this.open = false;
    else this.#sync();
    this.emit(confirmed ? 'confirm' : 'cancel');
    if (!confirmed) this.emit('close');
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <yukilog-modal id="modal" size="${this.#size}">
        <div class="confirm-body">
          <div class="confirm-content" id="confirm-content"></div>
          <slot></slot>
        </div>
        <yukilog-button slot="footer" id="cancel-btn" tone="secondary"></yukilog-button>
        <yukilog-button slot="footer" id="confirm-btn" tone="${this.#tone}"></yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const modal = this.$('#modal');
      const cancelBtn = this.$('#cancel-btn');
      const confirmBtn = this.$('#confirm-btn');
      const opts = { signal: this.signal };

      modal?.addEventListener(
        'close',
        (event) => {
          event.stopPropagation();
          this.#finish(false);
        },
        opts,
      );
      cancelBtn?.addEventListener('click', () => this.#finish(false), opts);
      confirmBtn?.addEventListener(
        'click',
        () => {
          if (this.#confirmDisabled) return;
          this.#finish(true);
        },
        opts,
      );
    }
    this.#sync();
  }

  #sync() {
    if (!this.#mounted) return;
    const modal = this.$('#modal');
    const contentHost = this.$('#confirm-content');
    const cancelBtn = this.$('#cancel-btn');
    const confirmBtn = this.$('#confirm-btn');

    if (modal) {
      modal.heading = this.#title || COMMON_COPY.confirm.defaultTitle;
      modal.setAttribute('size', this.#size || 'sm');
    }

    if (cancelBtn) {
      cancelBtn.textContent = this.#cancelText || COMMON_COPY.actions.cancel;
    }

    if (confirmBtn) {
      confirmBtn.textContent = this.#confirmText || COMMON_COPY.actions.confirm;
      confirmBtn.setAttribute('tone', this.#tone || 'danger');
      confirmBtn.disabled = this.#confirmDisabled;
    }

    if (contentHost) {
      this.#linksAbort?.abort();
      this.#linksAbort = new AbortController();
      const { signal } = this.#linksAbort;

      const hasAny = Boolean(this.#message || this.#detail || this.#links.length);
      if (!hasAny) {
        contentHost.replaceChildren();
      } else {
        const isWarn = this.#tone === 'danger';
        renderInto(
          contentHost,
          html`
            ${this.#message ? html`<p class="confirm-msg">${this.#message}</p>` : ''}
            ${this.#detail ? html`<p class="confirm-detail">${this.#detail}</p>` : ''}
            ${this.#links.length
              ? html`
                  <div class="confirm-links-box ${isWarn ? 'is-warn' : ''}">
                    <ul class="confirm-links">
                      ${this.#links.map((item) => {
                        if (!item.href) {
                          return html`<li class="confirm-link-item"><span class="confirm-link-plain">${item.label}</span></li>`;
                        }
                        const external = isExternalHref(item.href);
                        return html`
                          <li class="confirm-link-item">
                            <a
                              class="confirm-link"
                              href="${item.href}"
                              data-confirm-link="1"
                              ${external ? html`target="_blank" rel="noopener noreferrer"` : ''}
                            >
                              <span class="confirm-link-label">${item.label}</span>
                              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                            </a>
                          </li>
                        `;
                      })}
                    </ul>
                  </div>
                `
              : ''}
          `,
        );

        for (const anchor of contentHost.querySelectorAll('a[data-confirm-link]')) {
          anchor.addEventListener(
            'click',
            (event) => {
              const href = anchor.getAttribute('href') || '';
              if (!href) return;
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                this.#finish(false);
                return;
              }
              if (href.startsWith('#')) {
                event.preventDefault();
                this.#finish(false);
                navigateHash(href);
              } else if (href.startsWith('/')) {
                event.preventDefault();
                this.#finish(false);
                navigatePath(href);
              } else {
                this.#finish(false);
              }
            },
            { signal },
          );
        }
      }
    }

    if (modal && modal.open !== this.open) {
      modal.open = this.open;
    }
  }
}

defineElement('yukilog-confirm-modal', YukilogConfirmModal);

let singletonModal = null;

function ensureSingletonModal() {
  if (singletonModal && singletonModal.isConnected) return singletonModal;
  const existing = document.querySelector('yukilog-confirm-modal[data-singleton]');
  if (existing) {
    singletonModal = existing;
    return singletonModal;
  }
  singletonModal = document.createElement('yukilog-confirm-modal');
  singletonModal.setAttribute('data-singleton', '');
  document.body.append(singletonModal);
  return singletonModal;
}

/** 命令式全局确认对话框，返回 Promise<boolean>（true 确认 / false 取消或关闭）。 */
export function confirmModal(options = {}) {
  return ensureSingletonModal().ask(options);
}
