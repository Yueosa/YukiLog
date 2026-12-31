/**
 * <yukilog-stat-card label="..." value="..." sub="..." icon="..." tone="default|primary|secondary|success|warn|danger|muted" active interactive>：
 * L1 原子统计指标晶卡。
 * - 插槽：默认插槽（可选自定义数值/趋势/进度条）、slot="extra"（右上角徽标）、slot="footer"（底部分割线附加区）；
 * - 持久化外壳架构：实时刷新数值或切换激活态时原位更新，零 DOM 闪烁与槽位重建。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const sheet = await loadStyleSheet(new URL('./stat-card.css', import.meta.url));

const VALID_TONES = new Set(['default', 'primary', 'secondary', 'success', 'warn', 'danger', 'muted']);

function hasAssignedContent(slot) {
  if (!slot) return false;
  return slot.assignedNodes({ flatten: true }).some(
    (node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0),
  );
}

export class YukilogStatCard extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'value', 'sub', 'icon', 'tone', 'active', 'interactive'];

  #mounted = false;
  #bound = false;

  get active() {
    return this.hasAttribute('active');
  }
  set active(val) {
    this.toggleAttribute('active', Boolean(val));
  }

  get interactive() {
    return this.hasAttribute('interactive');
  }
  set interactive(val) {
    this.toggleAttribute('interactive', Boolean(val));
  }

  onDisconnect() {
    this.#bound = false;
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="stat-card tone-default" id="card">
        <header class="head is-hidden" id="head">
          <span class="head-main">
            <span class="icon-chip is-hidden" id="icon-wrap" aria-hidden="true">
              <yukilog-icon id="icon" size="15"></yukilog-icon>
            </span>
            <span class="label" id="label"></span>
          </span>
          <span class="extra is-empty" id="extra"><slot name="extra"></slot></span>
        </header>
        <div class="body" id="body">
          <div class="value is-hidden" id="value"></div>
          <div class="custom is-empty" id="custom"><slot id="default-slot"></slot></div>
        </div>
        <p class="sub is-hidden" id="sub"></p>
        <footer class="foot is-empty" id="foot"><slot name="footer"></slot></footer>
      </div>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      const opts = { signal: this.signal };
      this.$('slot[name="extra"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('#default-slot')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('slot[name="footer"]')?.addEventListener('slotchange', () => this.#syncSlots(), opts);
      this.$('#card')?.addEventListener(
        'keydown',
        (event) => {
          if (!this.interactive || event.target !== this.$('#card')) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            this.$('#card')?.click();
          }
        },
        opts,
      );
    }
    this.#sync();
    this.#syncSlots();
  }

  #sync() {
    if (!this.#mounted) return;
    const card = this.$('#card');
    if (!card) return;

    const rawTone = this.getAttribute('tone') || 'default';
    const tone = VALID_TONES.has(rawTone) ? rawTone : 'default';
    const active = this.active;
    const interactive = this.interactive;

    card.className = `stat-card tone-${tone}${active ? ' is-active' : ''}${interactive ? ' is-interactive' : ''}`;
    if (interactive) {
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    } else {
      card.removeAttribute('role');
      card.removeAttribute('tabindex');
      card.removeAttribute('aria-pressed');
    }

    const icon = this.getAttribute('icon') || '';
    const iconWrap = this.$('#icon-wrap');
    const iconEl = this.$('#icon');
    if (iconWrap && iconEl) {
      iconWrap.classList.toggle('is-hidden', !icon);
      if (icon && iconEl.getAttribute('name') !== icon) {
        iconEl.setAttribute('name', icon);
      }
    }

    const label = this.getAttribute('label') || '';
    const labelEl = this.$('#label');
    if (labelEl) {
      labelEl.textContent = label;
      labelEl.classList.toggle('is-hidden', !label);
    }

    const value = this.getAttribute('value');
    const hasValue = value !== null && value !== '';
    const valueEl = this.$('#value');
    if (valueEl) {
      valueEl.textContent = hasValue ? value : '';
      valueEl.classList.toggle('is-hidden', !hasValue);
    }

    const sub = this.getAttribute('sub') || '';
    const subEl = this.$('#sub');
    if (subEl) {
      subEl.textContent = sub;
      subEl.classList.toggle('is-hidden', !sub);
    }

    this.#syncHeadVisibility();
  }

  #syncHeadVisibility() {
    const head = this.$('#head');
    if (!head) return;
    const hasLabel = Boolean(this.getAttribute('label'));
    const hasIcon = Boolean(this.getAttribute('icon'));
    const hasExtra = !this.$('#extra')?.classList.contains('is-empty');
    head.classList.toggle('is-hidden', !hasLabel && !hasIcon && !hasExtra);
  }

  #syncSlots() {
    if (!this.#mounted) return;
    this.$('#extra')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="extra"]')));
    this.$('#custom')?.classList.toggle('is-empty', !hasAssignedContent(this.$('#default-slot')));
    this.$('#foot')?.classList.toggle('is-empty', !hasAssignedContent(this.$('slot[name="footer"]')));
    this.#syncHeadVisibility();
  }
}

defineElement('yukilog-stat-card', YukilogStatCard);
