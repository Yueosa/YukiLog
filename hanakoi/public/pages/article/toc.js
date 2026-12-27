/**
 * 文章详情目录控制器：直接操作宿主 <yukilog-page-article> Shadow DOM（不另起子 ShadowRoot）。
 * - 提取编号化 H2/H3/H4 目录项、计算阅读进度百分比与滚动当前小节高亮；
 * - 统一驱动桌面左侧常驻轨道、正文内窄屏折叠目录与移动端右侧 <yukilog-drawer placement="right">；
 * - 平滑跳转配合宿主编程滚动锁，严禁修改或污染地址栏 URL hash。
 */

import { loadStyleSheet } from '../../../shared/core/element.js';
import { html } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';

export const tocSheet = await loadStyleSheet(new URL('./toc.css', import.meta.url));

/** 为文章标题列表附加二位数 H2 章节序号。 */
export function buildTocItems(headings) {
  let h2Counter = 0;
  return (headings || []).map((h) => ({
    ...h,
    no: h.level === 2 ? String(++h2Counter).padStart(2, '0') : '',
  }));
}

/** 渲染桌面端左侧固定目录轨。 */
export function renderDesktopToc(tocItems, readPct = 0) {
  if (tocItems.length <= 1) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <aside class="post-toc">
      <div class="post-toc-sticky">
        <p class="rail-kicker">${c.tocTitle}</p>
        <nav class="toc" aria-label="${c.tocTitle}">
          <span class="toc-progress" aria-hidden="true"></span>
          ${tocItems.map(
            (h) => html`
              <button type="button" class="post-toc-item level-${h.level}" data-target="${h.id}">
                ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                <span>${h.text}</span>
              </button>
            `,
          )}
        </nav>
        <p class="toc-foot">${c.tocReadLabel} <b>${readPct}%</b></p>
      </div>
    </aside>
  `;
}

/** 渲染窄屏正文顶部的可折叠目录摘要。 */
export function renderMobileInlineToc(tocItems) {
  if (tocItems.length <= 1) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <details class="post-toc-mobile">
      <summary>${c.tocTitle}（${tocItems.length}）</summary>
      <div class="toc-mobile-list">
        ${tocItems.map(
          (h) => html`
            <button type="button" class="post-toc-item level-${h.level}" data-target="${h.id}">
              ${h.no ? html`<span class="no">${h.no}</span>` : ''}
              <span>${h.text}</span>
            </button>
          `,
        )}
      </div>
    </details>
  `;
}

/** 渲染窄屏与移动端右侧滑入目录抽屉。 */
export function renderTocDrawer(tocItems, { readPct = 0, activeHeading = '' } = {}) {
  if (tocItems.length <= 1) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <yukilog-drawer id="toc-drawer" heading="${c.tocTitle}" placement="right" aria-label="${c.tocTitle}">
      <span slot="header-actions" class="toc-drawer-progress" id="toc-drawer-progress">
        ${c.tocReadLabel} <b>${readPct}%</b>
      </span>
      <nav class="toc-drawer-list" aria-label="${c.tocTitle}">
        ${tocItems.map(
          (h) => html`
            <button
              type="button"
              class="post-toc-item level-${h.level} ${activeHeading === h.id ? 'is-active' : ''}"
              data-target="${h.id}"
            >
              ${h.no ? html`<span class="no">${h.no}</span>` : ''}
              <span>${h.text}</span>
            </button>
          `,
        )}
      </nav>
    </yukilog-drawer>
  `;
}

export class ArticleTocController {
  #getRoot;
  #getProse;
  #beginProgrammaticScroll;
  #onOpenDrawer;

  #activeHeading = '';
  #readPct = 0;
  #headingArticle = null;
  #headingNodes = [];

  constructor({ getRoot, getProse, beginProgrammaticScroll, onOpenDrawer }) {
    this.#getRoot = getRoot;
    this.#getProse = getProse;
    this.#beginProgrammaticScroll = beginProgrammaticScroll;
    this.#onOpenDrawer = onOpenDrawer;
  }

  get readPct() {
    return this.#readPct;
  }

  get activeHeading() {
    return this.#activeHeading;
  }

  reset() {
    this.#activeHeading = '';
    this.#readPct = 0;
    this.#headingArticle = null;
    this.#headingNodes = [];
  }

  closeDrawer() {
    const root = this.#getRoot();
    const drawer = root?.querySelector('#toc-drawer');
    if (drawer?.open) drawer.close();
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };

    for (const btn of root.querySelectorAll('.post-toc-item')) {
      btn.addEventListener(
        'click',
        () => {
          const target = this.#getProse()?.root?.getElementById(btn.dataset.target);
          if (target) {
            this.#beginProgrammaticScroll?.();
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          const mobileToc = root.querySelector('.post-toc-mobile');
          if (mobileToc?.open) mobileToc.open = false;
          const tocDrawer = root.querySelector('#toc-drawer');
          if (tocDrawer?.open) tocDrawer.close();
        },
        opts,
      );
    }

    const tocDrawer = root.querySelector('#toc-drawer');
    const tocFab = root.querySelector('#toc-fab');
    if (tocFab && tocDrawer) {
      tocFab.addEventListener(
        'click',
        () => {
          const nextOpen = !tocDrawer.open;
          if (nextOpen) {
            this.#onOpenDrawer?.();
          }
          tocDrawer.open = nextOpen;
          tocFab.classList.toggle('is-active', nextOpen);
          if (nextOpen) {
            requestAnimationFrame(() => {
              tocDrawer.querySelector('.post-toc-item.is-active')?.scrollIntoView({ block: 'nearest' });
            });
          }
        },
        opts,
      );
      tocDrawer.addEventListener(
        'close',
        () => {
          tocFab.classList.remove('is-active');
        },
        opts,
      );
    }
  }

  updateOnScroll() {
    const root = this.#getRoot();
    if (!root) return;

    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const pct =
      scrollable > 0
        ? Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100)))
        : 0;
    const pctChanged = this.#readPct !== pct;
    this.#readPct = pct;

    const prose = this.#getProse();
    const article = prose?.root?.querySelector('article') || null;
    if (article !== this.#headingArticle) {
      this.#headingArticle = article;
      this.#headingNodes = [...(article?.querySelectorAll('h2[id], h3[id], h4[id]') || [])];
    }

    let current = '';
    for (const h of this.#headingNodes) {
      if (h.getBoundingClientRect().top <= 136) current = h.id;
    }
    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const link of root.querySelectorAll('.post-toc-item')) {
        link.classList.toggle('is-active', link.dataset.target === current);
      }
    }

    if (pctChanged) {
      const track = root.querySelector('.toc-progress');
      if (track) track.style.transform = `scaleY(${pct / 100})`;
      for (const pctEl of root.querySelectorAll('.toc-foot b, #toc-drawer-progress b')) {
        pctEl.textContent = `${pct}%`;
      }
    }
  }
}
