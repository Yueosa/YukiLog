/** <yukilog-prose>：统一正文渲染容器，消费上游同步的 LianMarkup prose.css + prose-enhance.js。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { COMMON_COPY } from '../copy/common.js';
import { enhanceProse } from '../lianmarkup/prose-enhance.js';
import { openImageViewer } from '../ui/image-viewer.js';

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
  #hasMounted = false;
  #enhanceAbort = null;
  #stripLayouts = [];
  #copyTimers = new Map();

  get contentHtml() {
    return this.#html;
  }
  set contentHtml(value) {
    const next = String(value ?? '');
    if (this.#hasMounted && next === this.#html) return;
    this.#html = next;
    if (this.isConnected) void this.#mountContent();
  }

  onConnect() {
    if (this.#html && !this.#hasMounted) void this.#mountContent();
  }

  onDisconnect() {
    this.#enhanceAbort?.abort();
    this.#clearCopyTimers();
    this.#hasMounted = false;
  }

  #clearCopyTimers() {
    for (const timer of this.#copyTimers.values()) clearTimeout(timer);
    this.#copyTimers.clear();
  }

  /** 将指定标题分享按钮短暂切换为绿色对勾已复制态。 */
  markHeadingCopied(button) {
    if (!button || !this.root.contains(button)) return;
    const prevTimer = this.#copyTimers.get(button);
    if (prevTimer) clearTimeout(prevTimer);
    const icon = button.querySelector('yukilog-icon');
    button.classList.add('is-copied');
    button.dataset.tip = COMMON_COPY.actions.copied;
    icon?.setAttribute('name', 'check');
    const timer = setTimeout(() => {
      this.#copyTimers.delete(button);
      if (!button.isConnected) return;
      button.classList.remove('is-copied');
      button.dataset.tip = COMMON_COPY.share.copyHeadingLink;
      icon?.setAttribute('name', 'link');
    }, 1800);
    this.#copyTimers.set(button, timer);
  }

  template() {
    return null;
  }

  async #mountContent() {
    this.#enhanceAbort?.abort();
    this.#clearCopyTimers();
    const abort = new AbortController();
    this.#enhanceAbort = abort;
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

    // 开启 heading-anchors 时，为正文内所有具名标题挂载本节锚点分享按钮（不改上游 LianMarkup 文件）
    if (this.hasAttribute('heading-anchors')) {
      const tipText = COMMON_COPY.share.copyHeadingLink;
      for (const h of article.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')) {
        if (!h.id || h.querySelector('.h-share-btn')) continue;
        const level = Number(h.tagName.slice(1)) || 2;
        const iconSize = level <= 2 ? 14 : level <= 4 ? 13 : 12;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'h-share-btn';
        btn.dataset.headingId = h.id;
        btn.dataset.tip = tipText;
        btn.setAttribute('aria-label', tipText);
        const icon = document.createElement('yukilog-icon');
        icon.setAttribute('name', 'link');
        icon.setAttribute('size', String(iconSize));
        btn.append(icon);
        h.append(btn);
      }
    }

    this.root.replaceChildren(article);
    this.#hasMounted = true;

    if (article.querySelector('.lm-math')) {
      void adoptKatexStyleSheet(this.root).catch(() => {});
    }

    const { stripLayouts } = await enhanceProse(article, {
      vendorBase: '/static/vendor',
      signal: abort.signal,
      bindWheel: true,
    });
    if (abort.signal.aborted || !this.isConnected) return;
    this.#stripLayouts = stripLayouts;

    article.addEventListener(
      'click',
      (event) => {
        // 0. 标题旁本节链接分享按钮：抛出 heading-share 交由宿主拼装规范 URL 并复制，绝不改地址栏 hash
        const shareBtn = event.target.closest('.h-share-btn');
        if (shareBtn) {
          event.preventDefault();
          event.stopPropagation();
          const id = shareBtn.dataset.headingId || '';
          if (id) this.emit('heading-share', { id, button: shareBtn });
          return;
        }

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
      { signal: abort.signal },
    );

    if (abort.signal.aborted || !this.isConnected) return;
    this.emit('prose-ready', { root: article, stripLayouts: this.#stripLayouts });
  }

  relayout() {
    for (const fn of this.#stripLayouts) fn();
  }
}

defineElement('yukilog-prose', YukilogProse);
