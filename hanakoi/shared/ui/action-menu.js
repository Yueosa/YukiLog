/** <yukilog-action-menu>：按钮触发的紧凑动作浮层菜单（公开站与管理端复用）。
 * 支持 variant="pill|ghost|icon|dock|button"、align="left|right"、自动检测底部边界向上翻转、互斥展开与键盘 ESC 关闭。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./action-menu.css', import.meta.url));
const OPEN_EVENT = 'yukilog:action-menu-open';

function findClipBounds(el) {
  let top = 0;
  let bottom = window.innerHeight;
  let cur = el.parentNode;
  while (cur) {
    if (cur instanceof ShadowRoot) {
      cur = cur.host;
      continue;
    }
    if (cur instanceof Element && cur !== document.documentElement && cur !== document.body) {
      const style = getComputedStyle(cur);
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
        const rect = cur.getBoundingClientRect();
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
    }
    cur = cur.parentNode;
  }
  return { top, bottom };
}

export class YukilogActionMenu extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'icon', 'variant', 'align', 'busy', 'disabled', 'aria-label'];

  #items = [];
  #open = false;
  #stashedTip = null;

  get items() {
    return this.#items;
  }

  set items(list) {
    this.#items = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get open() {
    return this.#open;
  }

  set open(next) {
    this.#setOpen(Boolean(next));
  }

  onConnect() {
    document.addEventListener(
      'click',
      (event) => {
        if (this.#open && !event.composedPath().includes(this)) {
          this.#setOpen(false);
        }
      },
      { signal: this.signal },
    );

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.#open) {
          event.stopPropagation();
          this.#setOpen(false);
          this.$('.trigger')?.focus();
        }
      },
      { signal: this.signal },
    );

    document.addEventListener(
      OPEN_EVENT,
      (event) => {
        if (this.#open && event.detail?.source !== this) {
          this.#setOpen(false);
        }
      },
      { signal: this.signal },
    );

    this.root.addEventListener(
      'click',
      (event) => {
        const trigger = event.target.closest?.('.trigger');
        if (trigger) {
          event.stopPropagation();
          if (this.hasAttribute('disabled') || this.hasAttribute('busy')) return;
          this.#setOpen(!this.#open);
          return;
        }
        const opt = event.target.closest?.('.opt');
        if (opt) {
          event.stopPropagation();
          if (opt.disabled) return;
          const id = opt.dataset.id || '';
          this.#setOpen(false);
          this.emit('select', { id });
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#restoreTip();
    this.#open = false;
    this.removeAttribute('open');
  }

  #stashTip() {
    if (this.hasAttribute('data-tip')) {
      this.#stashedTip = this.getAttribute('data-tip');
      this.removeAttribute('data-tip');
    }
  }

  #restoreTip() {
    if (this.#stashedTip !== null) {
      if (!this.hasAttribute('data-tip')) {
        this.setAttribute('data-tip', this.#stashedTip);
      }
      this.#stashedTip = null;
    }
  }

  #setOpen(next) {
    if (this.#open === next) return;
    this.#open = next;
    if (next) {
      this.#stashTip();
      document.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { source: this } }));
    } else {
      this.#restoreTip();
    }
    this.#syncOpenState();
  }

  #syncOpenState() {
    this.toggleAttribute('open', this.#open);
    const trigger = this.$('.trigger');
    const menu = this.$('.menu');
    if (trigger) {
      trigger.setAttribute('aria-expanded', String(this.#open));
    }
    if (!menu) return;
    if (this.#open) {
      const rect = this.getBoundingClientRect();
      const { top, bottom } = findClipBounds(this);
      const estimatedHeight = Math.max(110, this.#items.length * 40 + 20);
      const spaceBelow = bottom - rect.bottom;
      const spaceAbove = rect.top - top;
      menu.dataset.place = spaceBelow < estimatedHeight && spaceAbove > spaceBelow ? 'top' : 'bottom';
    }
    menu.hidden = !this.#open;
  }

  template() {
    const label = this.getAttribute('label') || '';
    const icon = this.getAttribute('icon') || '';
    const ariaLabel = this.getAttribute('aria-label') || label || this.getAttribute('data-tip') || this.#stashedTip || '';
    const busy = this.hasAttribute('busy');
    const disabled = this.hasAttribute('disabled') || busy;
    const variant = this.getAttribute('variant') || '';
    const iconSize =
      variant === 'dock' ? '18'
      : variant === 'icon' ? '14'
      : variant === 'ghost' ? '13'
      : '14';

    return html`
      <div class="wrap">
        <button
          class="trigger"
          type="button"
          aria-haspopup="menu"
          aria-expanded="${this.#open ? 'true' : 'false'}"
          aria-busy="${busy ? 'true' : 'false'}"
          aria-label="${ariaLabel}"
          ${disabled ? 'disabled' : ''}
        >
          ${icon ? html`<yukilog-icon name="${icon}" size="${iconSize}"></yukilog-icon>` : ''}
          ${label ? html`<span>${label}</span>` : ''}
        </button>
        <div class="menu" role="menu" ${this.#open ? '' : 'hidden'}>
          ${this.#items.map(
            (item) => html`
              <button
                class="opt"
                type="button"
                role="menuitem"
                data-id="${item.id}"
                ${item.disabled ? 'disabled' : ''}
              >
                ${item.icon ? html`<yukilog-icon name="${item.icon}" size="15"></yukilog-icon>` : ''}
                <span>${item.label}</span>
              </button>
            `,
          )}
        </div>
      </div>
    `;
  }

  onRendered() {
    this.#syncOpenState();
  }
}

defineElement('yukilog-action-menu', YukilogActionMenu);
