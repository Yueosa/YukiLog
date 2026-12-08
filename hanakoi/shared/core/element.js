/**
 * 原生 Web Components 微型基类（零第三方框架、100% JS/CSS 分离）。
 *
 * 所有组件与页面通过 `await loadStyleSheet(new URL('./foo.css', import.meta.url))`
 * 加载独立 `.css` 文件并全局缓存为 `CSSStyleSheet`，零闪烁挂载至 Shadow DOM。
 */

import { renderInto } from './html.js';

const urlSheetCache = new Map();

/** 加载并缓存外部独立 .css 文件为 CSSStyleSheet（同 URL 全站仅请求和解析一次）。 */
export function loadStyleSheet(url) {
  const href = url instanceof URL ? url.href : String(url);
  if (!urlSheetCache.has(href)) {
    const promise = fetch(href)
      .then((res) => (res.ok ? res.text() : ''))
      .then((cssText) => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        return sheet;
      })
      .catch(() => new CSSStyleSheet());
    urlSheetCache.set(href, promise);
  }
  return urlSheetCache.get(href);
}

const SHADOW_RESET_SHEET = await loadStyleSheet(
  new URL('../tokens/shadow-reset.css', import.meta.url),
);

/**
 * 全站 Shadow DOM / Light DOM 共享的动态光标隐藏样式表：
 * CSS 规则来自独立外部文件 shared/tokens/cursor-hide.css（零 JS 内联 CSS 字符串），
 * 仅在公开沉浸版启用自定义 SVG 光标时注入，管理后台下保持完全空白零开销。
 */
const CURSOR_OVERRIDE_SHEET = new CSSStyleSheet();
const CURSOR_HIDE_CSS_URL = new URL('../tokens/cursor-hide.css', import.meta.url).href;
let cursorHideCssText = null;
let cursorHidePromise = null;

/** 仅由公开沉浸版 <yukilog-cursor> 顶层预加载，管理后台零网络开销。 */
export function preloadCursorHideCss() {
  if (cursorHideCssText !== null) return Promise.resolve(cursorHideCssText);
  cursorHidePromise ??= fetch(CURSOR_HIDE_CSS_URL)
    .then((res) => (res.ok ? res.text() : ''))
    .catch(() => '')
    .then((text) => {
      cursorHideCssText = text;
      return text;
    });
  return cursorHidePromise;
}

export function setGlobalCursorHidden(hidden) {
  if (hidden) {
    const apply = (cssText) => {
      CURSOR_OVERRIDE_SHEET.replaceSync(cssText);
      if ('adoptedStyleSheets' in document && !document.adoptedStyleSheets.includes(CURSOR_OVERRIDE_SHEET)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, CURSOR_OVERRIDE_SHEET];
      }
    };
    if (cursorHideCssText !== null) {
      apply(cursorHideCssText);
    } else {
      void preloadCursorHideCss().then(apply);
    }
  } else {
    CURSOR_OVERRIDE_SHEET.replaceSync('');
    if ('adoptedStyleSheets' in document && document.adoptedStyleSheets.includes(CURSOR_OVERRIDE_SHEET)) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== CURSOR_OVERRIDE_SHEET);
    }
  }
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
      root.adoptedStyleSheets = [
        SHADOW_RESET_SHEET,
        ...rawStyles.filter((item) => item instanceof CSSStyleSheet),
        CURSOR_OVERRIDE_SHEET,
      ];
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
