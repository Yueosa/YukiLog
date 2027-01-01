/**
 * <yukilog-empty text="..." variant="default|surface"> 与
 * <yukilog-skeleton variant="list|grid|cards|split|media|bento|form" lines="3" height="16" count="6" cols="3">
 * （样式独立在 empty.css，零业务依赖）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';

const sheet = await loadStyleSheet(new URL('./empty.css', import.meta.url));

export class YukilogEmpty extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['text', 'variant'];

  template() {
    const text = this.getAttribute('text') || COMMON_COPY.status.empty;
    const variant = this.getAttribute('variant') || 'default';
    return html`<div class="box variant-${variant}"><span>${text}</span><slot></slot></div>`;
  }
}

export class YukilogSkeleton extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['lines', 'height', 'variant', 'count', 'cols'];

  template() {
    const variant = this.getAttribute('variant') || 'list';
    if (variant === 'grid') {
      const count = Math.max(1, Math.min(24, Number(this.getAttribute('count')) || 6));
      const colsNum = Number(this.getAttribute('cols'));
      const hasCols = Number.isInteger(colsNum) && colsNum >= 1 && colsNum <= 6;
      const hasHeight = Boolean(this.getAttribute('height'));
      return html`
        <div class="sk-grid${hasCols ? ' has-cols' : ''}${hasHeight ? ' has-height' : ''}" aria-hidden="true">
          ${Array.from(
            { length: count },
            () => html`
              <div class="sk-card">
                <div class="sk-media"></div>
                <div class="sk-card-body">
                  <div class="bar sk-title"></div>
                  <div class="bar sk-meta"></div>
                </div>
              </div>
            `,
          )}
        </div>
      `;
    }

    if (variant === 'cards') {
      const count = Math.max(2, Math.min(12, Number(this.getAttribute('count')) || 6));
      return html`
        <div class="sk-page" aria-hidden="true">
          <div class="sk-toolbar">
            <div class="bar sk-pill-wide"></div>
            <div class="bar sk-pill-mid"></div>
            <div class="sk-toolbar-tail">
              <div class="bar sk-pill-sm"></div>
              <div class="bar sk-pill-sm"></div>
            </div>
          </div>
          <div class="sk-cards">
            ${Array.from(
              { length: count },
              () => html`
                <div class="sk-row-card">
                  <div class="sk-row-top">
                    <div class="sk-avatar"></div>
                    <div class="sk-row-copy">
                      <div class="bar sk-title"></div>
                      <div class="bar sk-sub"></div>
                      <div class="bar sk-meta"></div>
                    </div>
                  </div>
                  <div class="sk-row-foot">
                    <div class="bar sk-chip"></div>
                    <div class="bar sk-chip"></div>
                    <div class="bar sk-chip sk-chip-end"></div>
                  </div>
                </div>
              `,
            )}
          </div>
        </div>
      `;
    }

    if (variant === 'split') {
      const count = Math.max(2, Math.min(8, Number(this.getAttribute('count')) || 4));
      return html`
        <div class="sk-page" aria-hidden="true">
          <div class="sk-toolbar">
            <div class="bar sk-pill-wide"></div>
            <div class="bar sk-pill-mid"></div>
            <div class="sk-toolbar-tail">
              <div class="bar sk-pill-sm"></div>
            </div>
          </div>
          <div class="sk-split">
            <div class="sk-side-card">
              <div class="bar sk-side-head"></div>
              ${Array.from(
                { length: 6 },
                () => html`
                  <div class="sk-side-item">
                    <div class="bar sk-side-title"></div>
                    <div class="bar sk-side-sub"></div>
                  </div>
                `,
              )}
            </div>
            <div class="sk-main-stack">
              ${Array.from(
                { length: count },
                () => html`
                  <div class="sk-row-card">
                    <div class="sk-row-top">
                      <div class="sk-avatar sk-avatar-sm"></div>
                      <div class="sk-row-copy">
                        <div class="bar sk-title"></div>
                        <div class="bar sk-sub"></div>
                      </div>
                    </div>
                    <div class="bar sk-body-line"></div>
                    <div class="sk-row-foot">
                      <div class="bar sk-chip"></div>
                      <div class="bar sk-chip"></div>
                    </div>
                  </div>
                `,
              )}
            </div>
          </div>
        </div>
      `;
    }

    if (variant === 'media') {
      const count = Math.max(4, Math.min(16, Number(this.getAttribute('count')) || 8));
      return html`
        <div class="sk-page" aria-hidden="true">
          <div class="sk-toolbar">
            <div class="bar sk-pill-mid"></div>
            <div class="bar sk-pill-wide"></div>
            <div class="sk-toolbar-tail">
              <div class="bar sk-pill-sm"></div>
            </div>
          </div>
          <div class="sk-strip">
            <div class="bar sk-strip-block"></div>
            <div class="bar sk-strip-block"></div>
          </div>
          <div class="sk-media-grid">
            ${Array.from(
              { length: count },
              () => html`
                <div class="sk-card">
                  <div class="sk-media sk-media-4x3"></div>
                  <div class="sk-card-body">
                    <div class="bar sk-title"></div>
                    <div class="bar sk-meta"></div>
                  </div>
                </div>
              `,
            )}
          </div>
        </div>
      `;
    }

    if (variant === 'bento') {
      return html`
        <div class="sk-page" aria-hidden="true">
          <div class="sk-kpi-row">
            ${Array.from(
              { length: 4 },
              () => html`
                <div class="sk-kpi-card">
                  <div class="bar sk-kpi-label"></div>
                  <div class="bar sk-kpi-val"></div>
                  <div class="bar sk-meta"></div>
                </div>
              `,
            )}
          </div>
          <div class="sk-bento-grid">
            <div class="sk-panel-card sk-panel-tall">
              <div class="bar sk-panel-head"></div>
              <div class="bar sk-panel-chart"></div>
              <div class="bar sk-sub"></div>
            </div>
            <div class="sk-main-stack">
              <div class="sk-panel-card">
                <div class="bar sk-panel-head"></div>
                <div class="bar sk-sub"></div>
                <div class="bar sk-meta"></div>
                <div class="bar sk-sub"></div>
              </div>
              <div class="sk-panel-card">
                <div class="bar sk-panel-head"></div>
                <div class="bar sk-sub"></div>
                <div class="bar sk-meta"></div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    if (variant === 'form') {
      return html`
        <div class="sk-page" aria-hidden="true">
          <div class="sk-toolbar">
            <div class="bar sk-pill-mid"></div>
            <div class="sk-toolbar-tail">
              <div class="bar sk-pill-sm"></div>
              <div class="bar sk-pill-sm"></div>
            </div>
          </div>
          <div class="sk-panel-card sk-form-card">
            <div class="bar sk-form-title"></div>
            <div class="sk-form-pair">
              <div class="bar sk-input"></div>
              <div class="bar sk-input"></div>
            </div>
            <div class="bar sk-input"></div>
            <div class="bar sk-editor-area"></div>
          </div>
        </div>
      `;
    }

    const lines = Math.max(1, Math.min(12, Number(this.getAttribute('lines')) || 3));
    const height = this.getAttribute('height') || '16px';
    const cssH = /^\d+$/.test(height) ? `${height}px` : height;
    return html`<div class="sk-list" aria-hidden="true">${Array.from({ length: lines }, () => html`<div class="bar" style="--sk-h:${cssH}"></div>`)}</div>`;
  }

  onRendered() {
    const grid = this.$('.sk-grid');
    if (!grid) return;
    const colsNum = Number(this.getAttribute('cols'));
    if (Number.isInteger(colsNum) && colsNum >= 1 && colsNum <= 6) {
      grid.style.setProperty('--sk-cols', String(colsNum));
    }
    const height = this.getAttribute('height');
    if (height) {
      const cssH = /^\d+$/.test(height) ? `${height}px` : height;
      grid.style.setProperty('--sk-media-h', cssH);
    }
  }
}

defineElement('yukilog-empty', YukilogEmpty);
defineElement('yukilog-skeleton', YukilogSkeleton);
