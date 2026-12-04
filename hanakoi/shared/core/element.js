/**
 * 原生 Web Components 微型基类（~80 行，零第三方框架）。
 *
 * 约定：
 * - 子类通过 `static styles = [cssText, ...]` 声明组件样式，基类缓存 `CSSStyleSheet`
 *   并通过 Shadow DOM `adoptedStyleSheets` 零开销复用，避免到处写散装 CSS。
 * - 支持声明 `static useLightDom = true`（如需要与文档全局正文/表单联动时）。
 */

import { renderInto } from './html.js';

const sheetCache = new Map();

export function createStyleSheet(cssText) {
  if (sheetCache.has(cssText)) return sheetCache.get(cssText);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(cssText);
  sheetCache.set(cssText, sheet);
  return sheet;
}

export class YukilogElement extends HTMLElement {
  static styles = [];
  static useLightDom = false;

  #renderScheduled = false;
  #abortController = null;

  constructor() {
    super();
    const ctor = this.constructor;
    if (!ctor.useLightDom) {
      const root = this.attachShadow({ mode: 'open' });
      const rawStyles = Array.isArray(ctor.styles) ? ctor.styles : [ctor.styles];
      const sheets = rawStyles
        .filter(Boolean)
        .map((item) => (item instanceof CSSStyleSheet ? item : createStyleSheet(String(item))));
      if (sheets.length) root.adoptedStyleSheets = sheets;
    }
  }

  get root() {
    return this.shadowRoot ?? this;
  }

  get signal() {
    this.#abortController ??= new AbortController();
    return this.#abortController.signal;
  }

  connectedCallback() {
    this.#abortController = new AbortController();
    this.onConnect();
    this.updateNow();
  }

  disconnectedCallback() {
    this.#abortController?.abort();
    this.#abortController = null;
    this.onDisconnect();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.requestRender();
  }

  onConnect() {}
  onDisconnect() {}
  onRendered() {}

  template() {
    return '';
  }

  requestRender() {
    if (this.#renderScheduled || !this.isConnected) return;
    this.#renderScheduled = true;
    queueMicrotask(() => {
      this.#renderScheduled = false;
      if (this.isConnected) this.updateNow();
    });
  }

  updateNow() {
    const output = this.template();
    if (output !== null && output !== undefined) {
      renderInto(this.root, output);
    }
    this.onRendered();
  }

  $(selector) {
    return this.root.querySelector(selector);
  }

  $$(selector) {
    return [...this.root.querySelectorAll(selector)];
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }
}

export function defineElement(tagName, elementClass) {
  if (!customElements.get(tagName)) {
    customElements.define(tagName, elementClass);
  }
}
