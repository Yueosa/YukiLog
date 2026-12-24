/** <yukilog-prose>：统一正文渲染容器，消费上游同步的 LianMarkup prose.css + prose-enhance.js。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { enhanceProse } from '../lianmarkup/prose-enhance.js';
import { openImageViewer } from './image-viewer.js';

const [hostSheet, proseSheet] = await Promise.all([
  loadStyleSheet(new URL('./prose.css', import.meta.url)),
  loadStyleSheet(new URL('../lianmarkup/prose.css', import.meta.url)),
]);

let katexCssLoaded = null;

export function ensureKatexStyleSheet() {
  katexCssLoaded ??= fetch('/static/vendor/katex/katex.min.css')
    .then((res) => (res.ok ? res.text() : ''))
    .then((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css.replace(/url\(fonts\//g, 'url(/static/vendor/katex/fonts/'));
      return sheet;
    });
  return katexCssLoaded;
}

/** 将共享 KaTeX 构造样式表注入目标 ShadowRoot（幂等，跨组件共用单次网络请求）。 */
export async function adoptKatexStyleSheet(shadowRoot) {
  if (!shadowRoot) return;
  const sheet = await ensureKatexStyleSheet();
  if (!shadowRoot.adoptedStyleSheets.includes(sheet)) {
    shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, sheet];
  }
}

export class YukilogProse extends YukilogElement {
  static styles = [hostSheet, proseSheet];

  #html = '';
  #enhanceAbort = null;
  #stripLayouts = [];

  get contentHtml() {
    return this.#html;
  }
  set contentHtml(value) {
    this.#html = String(value ?? '');
    if (this.isConnected) void this.#mountContent();
  }

  onConnect() {
    if (this.#html) void this.#mountContent();
  }

  onDisconnect() {
    this.#enhanceAbort?.abort();
  }

  template() {
    return null;
  }

  async #mountContent() {
    this.#enhanceAbort?.abort();
    this.#enhanceAbort = new AbortController();
    const article = document.createElement('article');
    article.className = 'prose lm-prose';
    article.innerHTML = this.#html;

    // 仅给正文顶层 h2[id] 注入序号，跳过容器块内标题以与服务端 TOC 100% 对齐
    let h2Index = 0;
    for (const h2 of article.querySelectorAll('h2[id]')) {
      if (h2.closest('.lm-cols, .lm-fold, .lm-callout, .lm-card, blockquote')) continue;
      if (h2.querySelector('.h-no')) continue;
      const num = document.createElement('span');
      num.className = 'h-no';
      num.textContent = String(++h2Index).padStart(2, '0');
      h2.prepend(num);
    }

    this.root.replaceChildren(article);

    if (article.querySelector('.lm-math')) {
      void adoptKatexStyleSheet(this.root).catch(() => {});
    }

    const { stripLayouts } = await enhanceProse(article, {
      vendorBase: '/static/vendor',
      signal: this.#enhanceAbort.signal,
      bindWheel: true,
    });
    this.#stripLayouts = stripLayouts;

    article.addEventListener(
      'click',
      (event) => {
        // 1. 旁注上标点击：拦掉默认跳转绝不改地址栏 URL，把锚点与点击坐标抛给宿主弹出多级旁注卡
        const noteLink = event.target.closest('.lm-noteref a');
        if (noteLink) {
          event.preventDefault();
          event.stopPropagation();
          const anchor = noteLink.getAttribute('href')?.replace(/^#/, '') || '';
          this.emit('note-click', {
            anchor,
            rect: noteLink.getBoundingClientRect(),
            link: noteLink,
          });
          return;
        }

        // 2. 文内任意 #anchor 跳转：平滑滚到目标元素且绝不污染地址栏 URL
        const hashLink = event.target.closest('a[href^="#"]');
        if (hashLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          let id = hashLink.getAttribute('href')?.slice(1) || '';
          try { id = decodeURIComponent(id); } catch { /* 保持原字面量 */ }
          const target = id ? this.root.getElementById(id) : null;
          if (target) {
            event.preventDefault();
            event.stopPropagation();
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
          }
        }

        // 3. 图片与 Mermaid 流程图灯箱
        const img = event.target.closest('img[src]');
        if (img && !event.target.closest('a')) {
          const group = img.dataset.group;
          const imgs = group
            ? [...article.querySelectorAll(`img[src][data-group="${CSS.escape(group)}"]`)]
            : [img];
          const items = imgs.map((el) => ({ src: el.dataset.zoomSrc || el.src, alt: el.alt || '' }));
          openImageViewer(items, Math.max(0, imgs.indexOf(img)));
        }
      },
      { signal: this.#enhanceAbort.signal },
    );

    this.emit('prose-ready', { root: article, stripLayouts: this.#stripLayouts });
  }

  relayout() {
    for (const fn of this.#stripLayouts) fn();
  }
}

defineElement('yukilog-prose', YukilogProse);
