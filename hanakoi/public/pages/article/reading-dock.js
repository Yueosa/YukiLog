/**
 * 文章详情阅读工具与连载章节导航控制器（.reading-dock + .episodes-dock + .series-box）。
 * - 直接操作宿主 <yukilog-page-article> Shadow DOM（不另起子 ShadowRoot）；
 * - 4 档媒体预载滑块与视频卡顿气泡委托 ./cache-popover.js，分享菜单与链接复制委托 ./share-popover.js，
 *   连载卡片与选集列表渲染委托 ./episodes-dock.js；
 * - 统一管理阅读偏好应用与锚点无跳动补偿、三档布局/字号/代码显示切换，以及「前往评论区 / 回到正文位置」
 *   双向平滑跳转（配合编程滚动锁，绝不污染地址栏 URL hash）。
 */

import '../../../shared/ui/toggle.js';
import { loadStyleSheet } from '../../../shared/core/element.js';
import { html } from '../../../shared/core/html.js';
import { FONT_PRESETS, LAYOUT_PRESETS, readingPrefs } from '../../../shared/core/reading-prefs.js';
import { setCodeDisplay } from '../../../shared/lianmarkup/prose-enhance.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import {
  ArticleMediaCacheController,
  renderMediaPreloadSection,
  renderMediaStutterTip,
} from './cache-popover.js';
import {
  bindArticleShareControls,
  closeDockShareMenu,
  copyArticleHeadingUrl,
  copyCanonicalArticleUrl,
  renderDockShareMenu,
} from './share-popover.js';
import {
  renderEpisodesDock,
  renderEpisodesListInto,
  renderSeriesBox,
} from './episodes-dock.js';

export const readingDockSheet = await loadStyleSheet(new URL('./reading-dock.css', import.meta.url));
export { renderEpisodesDock, renderSeriesBox };

/** 渲染右下角阅读悬浮工具组（桌面分置浮钮；移动端自动聚合为底部居中一体磨砂药丸停靠条）。 */
export function renderReadingDock({
  hasToc = false,
  commentCount = 0,
  hasSeries = false,
  seriesPosText = '',
} = {}) {
  const c = PUBLIC_COPY.articles;
  return html`
    <div class="reading-dock" id="reading-dock">
      ${renderMediaStutterTip()}

      ${hasSeries
        ? html`
            <button
              type="button"
              class="dock-btn dock-mobile-only dock-episodes-slot"
              id="mobile-episodes-btn"
              aria-label="${c.episodesTitle}"
            >
              <yukilog-icon name="series" size="17"></yukilog-icon>
              ${seriesPosText ? html`<span class="dock-slot-pos">${seriesPosText}</span>` : ''}
            </button>
          `
        : ''}

      ${hasToc
        ? html`
            <button
              type="button"
              class="dock-btn toc-fab"
              id="toc-fab"
              data-tip="${c.tocTitle}"
              aria-label="${c.tocTitle}"
            >
              <yukilog-icon name="menu" size="18"></yukilog-icon>
            </button>
          `
        : ''}

      <button
        type="button"
        class="dock-btn"
        id="jump-comments-btn"
        data-tip="${c.jumpComments}"
        aria-label="${c.jumpComments}"
      >
        <yukilog-icon name="comment" size="18"></yukilog-icon>
        <span class="dock-count" id="dock-comments-count" ${commentCount ? '' : 'hidden'}>${commentCount}</span>
      </button>

      ${renderDockShareMenu()}

      <button
        type="button"
        class="dock-btn"
        id="tools-fab"
        data-tip="${c.toolsAria}"
        aria-label="${c.toolsAria}"
      >
        <yukilog-icon name="sliders" size="18"></yukilog-icon>
      </button>

      <span class="dock-divider dock-mobile-only" aria-hidden="true"></span>

      <button
        type="button"
        class="dock-btn dock-mobile-only"
        id="mobile-top-btn"
        aria-label="${PUBLIC_COPY.nav.backToTop}"
      >
        <yukilog-icon name="arrow-up" size="18"></yukilog-icon>
      </button>

      <div class="tools-popover" id="tools-popover" role="group" aria-label="${c.toolsAria}">
        <div class="tools-section is-layout-section">
          <p class="tools-kicker">${c.toolsLayoutHeading}</p>
          <div class="preset-grid">
            ${LAYOUT_PRESETS.map(
              (p) => html`
                <button
                  type="button"
                  class="preset-btn ${readingPrefs.layout === p.id ? 'is-active' : ''}"
                  data-layout-opt="${p.id}"
                >
                  <span>${p.label}</span>
                  <small>${p.hint}</small>
                </button>
              `,
            )}
          </div>
        </div>

        <div class="tools-section">
          <p class="tools-kicker">${c.toolsFontHeading}</p>
          <div class="preset-grid">
            ${FONT_PRESETS.map(
              (p) => html`
                <button
                  type="button"
                  class="preset-btn ${readingPrefs.font === p.id ? 'is-active' : ''}"
                  data-font-opt="${p.id}"
                >
                  <span>${p.label}</span>
                  <small>${p.hint}</small>
                </button>
              `,
            )}
          </div>
        </div>

        <div class="tools-section">
          <p class="tools-kicker">${c.toolsCodeHeading}</p>
          <div class="tools-code-options">
            <yukilog-toggle
              id="code-numbers-toggle"
              label="${c.toolsCodeLineNumbers}"
              ${readingPrefs.codeDisplay.lineNumbers ? 'checked' : ''}
            ></yukilog-toggle>
            <yukilog-toggle
              id="code-wrap-toggle"
              label="${c.toolsCodeWrap}"
              ${readingPrefs.codeDisplay.wrap ? 'checked' : ''}
            ></yukilog-toggle>
          </div>
        </div>

        ${renderMediaPreloadSection()}

        <yukilog-button class="tools-copy-btn" tone="secondary" size="sm" full data-act="copy-link">
          <yukilog-icon name="copy" size="14"></yukilog-icon>
          <span>${c.copyLink}</span>
        </yukilog-button>
      </div>
    </div>
  `;
}

export class ArticleReadingDockController {
  #getRoot;
  #getProse;
  #beginProgrammaticScroll;
  #closeTocDrawer;
  #onRelayout;

  #toolsOpen = false;
  #episodesOpen = false;
  #savedScrollBeforeComments = null;
  #inCommentsZone = false;
  #jumpingComments = false;
  #jumpDirection = '';
  #calibratedCommentJump = false;
  #commentCount = 0;

  #mediaCache;

  constructor({ getRoot, getProse, beginProgrammaticScroll, closeTocDrawer, onRelayout }) {
    this.#getRoot = getRoot;
    this.#getProse = getProse;
    this.#beginProgrammaticScroll = beginProgrammaticScroll;
    this.#closeTocDrawer = closeTocDrawer;
    this.#onRelayout = onRelayout;
    this.#mediaCache = new ArticleMediaCacheController({
      getRoot,
      isToolsOpen: () => this.#toolsOpen,
      onOpenTools: () => {
        this.#toolsOpen = true;
        this.#episodesOpen = false;
        this.#syncPopovers();
      },
      onVisibilityChange: () => this.#syncPopovers(),
    });
  }

  connect(signal) {
    document.addEventListener(
      'click',
      (e) => {
        const root = this.#getRoot();
        if (!root) return;
        const path = e.composedPath?.() || [];
        const toolsDock = root.querySelector('#reading-dock');
        if (this.#toolsOpen && toolsDock && !path.includes(toolsDock)) {
          this.#toolsOpen = false;
          this.#syncPopovers();
        }
        const epDock = root.querySelector('#episodes-dock');
        if (this.#episodesOpen && epDock && !path.includes(epDock) && !path.includes(toolsDock)) {
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
      },
      { signal },
    );

    document.addEventListener(
      'yukilog:action-menu-open',
      () => {
        if (this.#toolsOpen || this.#episodesOpen || this.#mediaCache.stutterTipOpen) {
          this.#toolsOpen = false;
          this.#episodesOpen = false;
          this.#mediaCache.dismissStutterTip();
          this.#syncPopovers();
        }
        this.#closeTocDrawer?.();
      },
      { signal },
    );
  }

  disconnect() {
    this.#mediaCache.disconnect();
    this.#jumpingComments = false;
    this.#jumpDirection = '';
    this.#calibratedCommentJump = false;
  }

  reset() {
    this.#mediaCache.reset();
    this.#toolsOpen = false;
    this.#episodesOpen = false;
    this.#savedScrollBeforeComments = null;
    this.#inCommentsZone = false;
    this.#jumpingComments = false;
    this.#jumpDirection = '';
    this.#calibratedCommentJump = false;
    this.#commentCount = 0;
  }

  onProseReady(proseRoot) {
    this.#mediaCache.onProseReady(proseRoot);
    this.syncReadingPrefsControls();
  }

  hasOpenPopover() {
    return this.#toolsOpen || this.#episodesOpen || this.#mediaCache.stutterTipOpen;
  }

  closePopovers({ closeShare = false } = {}) {
    if (this.#toolsOpen || this.#episodesOpen || this.#mediaCache.stutterTipOpen) {
      this.#toolsOpen = false;
      this.#episodesOpen = false;
      this.#mediaCache.dismissStutterTip();
      this.#syncPopovers();
    }
    if (closeShare) {
      closeDockShareMenu(this.#getRoot());
    }
  }

  #captureReadingAnchor() {
    const artEl = this.#getProse()?.root?.querySelector('article');
    if (!artEl) return null;
    const blocks = artEl.querySelectorAll(
      'h2, h3, p, pre, .lm-cols, .lm-callout, .lm-fold, blockquote, table',
    );
    for (const el of blocks) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 96 && rect.top < window.innerHeight) {
        return { el, top: rect.top };
      }
    }
    return null;
  }

  applyReadingPrefs() {
    const root = this.#getRoot();
    if (!root) return;
    const anchor = this.#captureReadingAnchor();
    const inner = root.querySelector('.inner-page');
    const page = root.querySelector('.article-page');
    const prose = this.#getProse();
    if (inner) {
      inner.classList.toggle('is-full-compact', readingPrefs.layout === 'full-compact');
      inner.dataset.layout = readingPrefs.layout;
    }
    if (page) page.dataset.layout = readingPrefs.layout;
    if (prose) {
      prose.style.setProperty('--lm-prose-scale', String(readingPrefs.fontScale));
      setCodeDisplay(prose, readingPrefs.codeDisplay);
    }
    this.syncReadingPrefsControls();
    this.#mediaCache.applyPrefChange();

    if (anchor && anchor.el.isConnected) {
      const afterTop = anchor.el.getBoundingClientRect().top;
      const delta = afterTop - anchor.top;
      if (Math.abs(delta) > 1) {
        window.scrollBy({ top: delta, behavior: 'instant' });
      }
    }
    requestAnimationFrame(() => {
      prose?.relayout?.();
      this.#onRelayout?.();
    });
  }

  syncReadingPrefsControls() {
    const root = this.#getRoot();
    if (!root) return;
    const codeDisplay = readingPrefs.codeDisplay;
    const numbersToggle = root.querySelector('#code-numbers-toggle');
    const wrapToggle = root.querySelector('#code-wrap-toggle');
    if (numbersToggle && numbersToggle.checked !== codeDisplay.lineNumbers) {
      numbersToggle.checked = codeDisplay.lineNumbers;
    }
    if (wrapToggle && wrapToggle.checked !== codeDisplay.wrap) {
      wrapToggle.checked = codeDisplay.wrap;
    }
    for (const btn of root.querySelectorAll('[data-layout-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.layoutOpt === readingPrefs.layout);
    }
    for (const btn of root.querySelectorAll('[data-font-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.fontOpt === readingPrefs.font);
    }
    this.#mediaCache.syncControls();
  }

  updateCommentCount(count) {
    this.#commentCount = Number(count) || 0;
    const badge = this.#getRoot()?.querySelector('#dock-comments-count');
    if (badge) {
      badge.textContent = String(this.#commentCount);
    }
    this.#syncCommentJumpButton();
  }

  #isInCommentsZone(cmSection) {
    if (!cmSection) return false;
    const rect = cmSection.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.72) return true;
    const nearBottom =
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 48;
    return nearBottom && rect.top < window.innerHeight - 60;
  }

  updateOnActiveScroll() {
    if (this.#jumpingComments) return;
    const cmSection = this.#getRoot()?.querySelector('#comments');
    if (!cmSection) return;
    const inZone = this.#isInCommentsZone(cmSection);
    if (inZone !== this.#inCommentsZone) {
      this.#inCommentsZone = inZone;
      if (!inZone) {
        this.#savedScrollBeforeComments = null;
      }
      this.#syncCommentJumpButton();
    }
  }

  onProgrammaticScrollEnd({ interrupted = false } = {}) {
    if (!this.#jumpingComments) return;
    const cmSection = this.#getRoot()?.querySelector('#comments');
    // 长文首次跳评论区若途中懒加载图片撑高了页面，补跑一次轻柔校准确保准确落位评论区
    if (
      !interrupted &&
      this.#jumpDirection === 'to-comments' &&
      !this.#calibratedCommentJump &&
      cmSection &&
      !this.#isInCommentsZone(cmSection)
    ) {
      this.#calibratedCommentJump = true;
      this.#beginProgrammaticScroll?.();
      cmSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    this.#jumpingComments = false;
    this.#jumpDirection = '';
    this.#calibratedCommentJump = false;
    if (cmSection) {
      const inZone = this.#isInCommentsZone(cmSection);
      this.#inCommentsZone = inZone;
      if (!inZone) {
        this.#savedScrollBeforeComments = null;
      }
    }
    this.#syncCommentJumpButton();
  }

  #syncCommentJumpButton() {
    const root = this.#getRoot();
    const btn = root?.querySelector('#jump-comments-btn');
    if (!btn) return;
    const c = PUBLIC_COPY.articles;
    const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
    btn.disabled = this.#jumpingComments;
    btn.classList.toggle('is-jumping', this.#jumpingComments);
    btn.classList.toggle('is-return-mode', returnMode);
    btn.setAttribute('aria-busy', this.#jumpingComments ? 'true' : 'false');
    const tip = this.#jumpingComments
      ? c.jumpCommentsBusy
      : returnMode
        ? c.jumpBackReading
        : c.jumpComments;
    btn.setAttribute('data-tip', tip);
    btn.setAttribute('aria-label', tip);
    const icon = btn.querySelector('yukilog-icon');
    if (icon) icon.setAttribute('name', returnMode ? 'book' : 'comment');
    const badge = root?.querySelector('#dock-comments-count');
    if (badge) badge.hidden = returnMode || this.#commentCount === 0;
  }

  #syncPopovers() {
    const root = this.#getRoot();
    if (!root) return;
    root.querySelector('#tools-popover')?.classList.toggle('is-open', this.#toolsOpen);
    root.querySelector('#tools-fab')?.classList.toggle('is-active', this.#toolsOpen);
    root.querySelector('#episodes-popover')?.classList.toggle('is-open', this.#episodesOpen);
    root.querySelector('#episodes-fab')?.classList.toggle('is-open', this.#episodesOpen);
    root.querySelector('#mobile-episodes-btn')?.classList.toggle('is-active', this.#episodesOpen);
    this.#mediaCache.syncVisibility();
    if (this.#toolsOpen || this.#episodesOpen) {
      this.#mediaCache.dismissStutterTip();
      closeDockShareMenu(root);
      this.#closeTocDrawer?.();
    }
    if (this.#episodesOpen) {
      requestAnimationFrame(() => {
        root.querySelector('.ep-item.is-now')?.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  copyCanonicalUrl(slug) {
    return copyCanonicalArticleUrl(slug);
  }

  copyHeadingUrl(slug, anchorId, button) {
    return copyArticleHeadingUrl(slug, anchorId, button, this.#getProse?.());
  }

  bindRendered(signal, { getArticle, getMetrics, getSite } = {}) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };

    root.querySelector('#jump-comments-btn')?.addEventListener(
      'click',
      () => {
        if (this.#jumpingComments) return;
        const cmSection = root.querySelector('#comments');
        if (!cmSection) return;
        if (this.#toolsOpen || this.#mediaCache.stutterTipOpen) {
          this.#toolsOpen = false;
          this.#mediaCache.dismissStutterTip();
          this.#syncPopovers();
        }
        const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
        this.#jumpingComments = true;
        this.#calibratedCommentJump = false;
        if (returnMode) {
          const targetY = this.#savedScrollBeforeComments;
          this.#jumpDirection = 'to-reading';
          this.#savedScrollBeforeComments = null;
          this.#inCommentsZone = false;
          this.#syncCommentJumpButton();
          this.#beginProgrammaticScroll?.();
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        } else {
          const alreadyInComments = this.#isInCommentsZone(cmSection);
          this.#jumpDirection = 'to-comments';
          this.#savedScrollBeforeComments = alreadyInComments ? null : window.scrollY;
          this.#inCommentsZone = true;
          this.#syncCommentJumpButton();
          this.#beginProgrammaticScroll?.();
          cmSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      },
      opts,
    );

    root.querySelector('#tools-fab')?.addEventListener(
      'click',
      () => {
        this.#toolsOpen = !this.#toolsOpen;
        this.#episodesOpen = false;
        this.#mediaCache.dismissStutterTip();
        this.#syncPopovers();
      },
      opts,
    );

    for (const btn of root.querySelectorAll('[data-layout-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setLayout(btn.dataset.layoutOpt), opts);
    }
    for (const btn of root.querySelectorAll('[data-font-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setFont(btn.dataset.fontOpt), opts);
    }

    root.querySelector('#code-numbers-toggle')?.addEventListener(
      'change',
      (event) => readingPrefs.setCodeLineNumbers(event.detail.checked),
      opts,
    );
    root.querySelector('#code-wrap-toggle')?.addEventListener(
      'change',
      (event) => readingPrefs.setCodeWrap(event.detail.checked),
      opts,
    );

    this.#mediaCache.bindRendered(signal);

    const toggleEpisodes = () => {
      this.#episodesOpen = !this.#episodesOpen;
      this.#toolsOpen = false;
      this.#mediaCache.dismissStutterTip();
      this.#syncPopovers();
    };
    root.querySelector('#episodes-fab')?.addEventListener('click', toggleEpisodes, opts);
    root.querySelector('#mobile-episodes-btn')?.addEventListener('click', toggleEpisodes, opts);

    root.querySelector('#mobile-top-btn')?.addEventListener(
      'click',
      () => {
        this.closePopovers({ closeShare: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      opts,
    );

    bindArticleShareControls(root, signal, {
      getArticle,
      getMetrics,
      getSite,
      getProse: this.#getProse,
    });
  }

  renderEpisodesList(article, chapters) {
    const host = this.#getRoot()?.querySelector('#episodes-list');
    renderEpisodesListInto(host, article, chapters, {
      onNavigate: () => {
        this.#episodesOpen = false;
        this.#syncPopovers();
      },
    });
  }
}
