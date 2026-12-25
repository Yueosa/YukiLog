/**
 * <yukilog-progress>：全站共享进度条组件（纯 tokens.css 驱动，支持精确百分比与服务端处理态光泽动画）。
 * - 属性：value (0–100)、tone (primary|secondary|success|warn|danger)、size (sm|md)、processing、indeterminate
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./progress.css', import.meta.url));

function clampPct(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

export class YukilogProgress extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['value', 'processing', 'indeterminate'];

  #mounted = false;

  get value() {
    return clampPct(this.getAttribute('value') ?? 0);
  }

  set value(next) {
    const clamped = clampPct(next);
    this.setAttribute('value', String(clamped));
  }

  attributeChangedCallback(name, _old, next) {
    if (!this.#mounted) {
      super.attributeChangedCallback(name, _old, next);
      return;
    }
    this.#sync();
  }

  #sync() {
    const pct = this.value;
    this.style.setProperty('--yk-progress-pct', `${pct}%`);
    const track = this.$('.track');
    if (!track) return;
    if (this.hasAttribute('indeterminate')) {
      track.removeAttribute('aria-valuenow');
    } else {
      track.setAttribute('aria-valuenow', String(Math.round(pct)));
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <div class="fill"></div>
      </div>
    `;
  }

  onRendered() {
    this.#sync();
  }
}

defineElement('yukilog-progress', YukilogProgress);
