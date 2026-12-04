/** <yukilog-prose>：统一正文渲染容器，消费上游同步的 LianMarkup prose.css + prose-enhance.js。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { enhanceProse } from '../lianmarkup/prose-enhance.js';
import { openImageViewer } from './image-viewer.js';

let proseCssLoaded = null;
let katexCssLoaded = null;

function ensureProseStyleSheet() {
  proseCssLoaded ??= fetch('/static/shared/lianmarkup/prose.css')
    .then((res) => (res.ok ? res.text() : ''))
    .then((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      return sheet;
    });
  return proseCssLoaded;
}

function ensureKatexStyleSheet() {
  katexCssLoaded ??= fetch('/static/vendor/katex/katex.min.css')
    .then((res) => (res.ok ? res.text() : ''))
    .then((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css.replace(/url\(fonts\//g, 'url(/static/vendor/katex/fonts/'));
      return sheet;
    });
  return katexCssLoaded;
}

export class YukilogProse extends YukilogElement {
  static styles = [`:host { display: block; }`];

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
    void ensureProseStyleSheet().then((sheet) => {
      if (!this.isConnected) return;
      if (!this.root.adoptedStyleSheets.includes(sheet)) {
        this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, sheet];
      }
    });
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

    // h2 章节编号（01、02…）
    let h2Index = 0;
    for (const h2 of article.querySelectorAll('h2[id]')) {
      if (h2.querySelector('.h-no')) continue;
      const num = document.createElement('span');
      num.className = 'h-no';
      num.textContent = String(++h2Index).padStart(2, '0');
      h2.prepend(num);
    }

    this.root.replaceChildren(article);

    if (article.querySelector('.lm-math')) {
      void ensureKatexStyleSheet().then((sheet) => {
        if (!this.isConnected) return;
        if (!this.root.adoptedStyleSheets.includes(sheet)) {
          this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, sheet];
        }
      });
    }

    const { stripLayouts } = await enhanceProse(article, {
      vendorBase: '/static/vendor',
      signal: this.#enhanceAbort.signal,
    });
    this.#stripLayouts = stripLayouts;

    article.addEventListener(
      'click',
      (event) => {
        const img = event.target.closest('img[src]');
        if (img && !event.target.closest('a')) {
          const group = img.dataset.group;
          const imgs = group
            ? [...article.querySelectorAll(`img[src][data-group="${CSS.escape(group)}"]`)]
            : [img];
          const items = imgs.map((el) => ({ src: el.dataset.zoomSrc || el.src, alt: el.alt || '' }));
          openImageViewer(items, Math.max(0, imgs.indexOf(img)));
          return;
        }
        const noteLink = event.target.closest('.lm-noteref a');
        if (noteLink) {
          event.preventDefault();
          const anchor = noteLink.getAttribute('href')?.replace(/^#/, '') || '';
          this.emit('note-click', { anchor, rect: noteLink.getBoundingClientRect() });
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
