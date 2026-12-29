/**
 * 文章详情阅读工具与连载章节导航控制器（.reading-dock + .episodes-dock + .series-box）。
 * - 直接操作宿主 <yukilog-page-article> Shadow DOM（不另起子 ShadowRoot）；
 * - 统一管理阅读偏好应用与锚点无跳动补偿、三档布局/字号/代码显示切换、本文链接与小节锚点复制、
 *   分享菜单（#dock-share-menu / #article-share-menu）、系列选集浮窗与文末连载导航卡；
 * - 统一管理「前往评论区 / 回到正文位置」双向平滑跳转（配合编程滚动锁，绝不污染地址栏 URL hash）。
 */

import '../../../shared/components/toggle.js';
import { paletteFor } from '../../../shared/components/cover.js';
import { toast } from '../../../shared/components/toast.js';
import { loadStyleSheet } from '../../../shared/core/element.js';
import { html, renderInto } from '../../../shared/core/html.js';
import { armBookFlip } from '../../../shared/core/motion.js';
import {
  FONT_PRESETS,
  LAYOUT_PRESETS,
  MEDIA_PRELOAD_PRESETS,
  readingPrefs,
} from '../../../shared/core/reading-prefs.js';
import { navigatePath } from '../../../shared/core/router.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../../shared/core/yukilog-share.js';
import { setCodeDisplay } from '../../../shared/lianmarkup/prose-enhance.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { ArticleMediaPreloader, formatMediaBytes } from './media-preloader.js';

export const readingDockSheet = await loadStyleSheet(new URL('./reading-dock.css', import.meta.url));

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 渲染文末连载系列沉浸卡片。 */
export function renderSeriesBox(art, currentPos) {
  if (!art?.series) return '';
  const c = PUBLIC_COPY.articles;
  const progressPct =
    currentPos && art.series.total
      ? Math.min(100, Math.max(4, Math.round((currentPos / art.series.total) * 100)))
      : 0;
  return html`
    <section class="series-box">
      <a class="series-box-head" href="/series/${encodeURIComponent(art.series.slug)}" data-spa>
        <span
          class="series-box-bg"
          ${art.series.coverUrl
            ? html`data-bg-src="${art.series.coverUrl}"`
            : html`style="${`background:${paletteFor(art.series.slug)}`}"`}
          aria-hidden="true"
        ></span>
        ${art.series.coverUrl
          ? html`<img class="series-box-thumb" src="${art.series.coverUrl}" alt="${art.series.name}" loading="lazy">`
          : html`<span class="series-box-thumb-fallback" style="${`background:${paletteFor(art.series.slug)}`}">${art.series.name.slice(0, 1)}</span>`}
        <div class="series-box-info">
          <div class="series-box-kicker-row">
            <span class="series-box-kicker">SERIES</span>
            <span class="series-box-pos">${c.seriesPosition(currentPos, art.series.total)}</span>
          </div>
          <span class="series-box-name">${art.series.name}</span>
        </div>
        <span class="series-box-all">${c.episodesTitle} ↗</span>
      </a>
      ${progressPct
        ? html`<div class="series-box-progress"><div class="series-box-progress-fill" style="${`width:${progressPct}%`}"></div></div>`
        : ''}
      <div class="series-box-nav">
        ${art.series.prev
          ? html`<a class="series-box-item prev" data-book-dir="-1" href="/articles/${encodeURIComponent(art.series.prev.slug)}" data-spa><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a>`
          : html`<div class="series-box-item is-empty"><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${c.seriesStartEmpty}</span></div>`}
        ${art.series.next
          ? html`<a class="series-box-item next" data-book-dir="1" href="/articles/${encodeURIComponent(art.series.next.slug)}" data-spa><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${art.series.next.seriesTitle || art.series.next.title}</span></a>`
          : html`<div class="series-box-item is-empty next"><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${c.seriesEndEmpty}</span></div>`}
      </div>
    </section>
  `;
}

/** 渲染左下角系列章节选集浮窗。 */
export function renderEpisodesDock(article, currentPos) {
  if (!article?.series) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <div class="episodes-dock" id="episodes-dock">
      <div class="episodes-popover" id="episodes-popover" role="dialog" aria-label="${c.episodesTitle}">
        <div class="episodes-head">
          <h3>${article.series.name}</h3>
          <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${article.series.total}</span>
        </div>
        <div class="episodes-list" id="episodes-list"></div>
        <div class="episodes-foot">
          <a class="episodes-all-link" href="/series/${encodeURIComponent(article.series.slug)}" data-spa>${c.seriesViewAll} →</a>
        </div>
      </div>
      <button
        type="button"
        class="episodes-fab"
        id="episodes-fab"
        data-tip="${article.series.name}"
        aria-label="${c.episodesTitle}"
      >
        <yukilog-icon name="series" size="17"></yukilog-icon>
        <span class="episodes-fab-text">${c.episodesButton}</span>
        <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${article.series.total}</span>
      </button>
    </div>
  `;
}

/** 渲染右下角阅读悬浮工具组（桌面分置浮钮；移动端自动聚合为底部居中一体磨砂药丸停靠条）。 */
export function renderReadingDock({
  hasToc = false,
  commentCount = 0,
  hasSeries = false,
  seriesPosText = '',
} = {}) {
  const c = PUBLIC_COPY.articles;
  const mediaPreset = readingPrefs.mediaPreloadPreset;
  return html`
    <div class="reading-dock" id="reading-dock">
      <div class="media-stutter-tip" id="media-stutter-tip" role="status" aria-live="polite">
        <div class="media-stutter-head">
          <span class="media-stutter-title">${c.mediaStutterTitle}</span>
          <button
            type="button"
            class="media-stutter-close"
            data-act="stutter-dismiss"
            aria-label="${c.mediaStutterDismissAria}"
          >
            <yukilog-icon name="x" size="13"></yukilog-icon>
          </button>
        </div>
        <p class="media-stutter-body">${c.mediaStutterBody}</p>
        <div class="media-stutter-actions">
          <yukilog-button size="xs" tone="primary" data-act="stutter-preset-50">${c.mediaStutterPreset50}</yukilog-button>
          <yukilog-button size="xs" tone="ghost" data-act="stutter-open-tools">${c.mediaStutterOpenTools}</yukilog-button>
        </div>
      </div>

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

      <yukilog-action-menu
        id="dock-share-menu"
        variant="dock"
        align="right"
        icon="share"
        data-tip="${COMMON_COPY.share.articleAriaLabel}"
        aria-label="${COMMON_COPY.share.articleAriaLabel}"
      ></yukilog-action-menu>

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

        <div class="tools-section">
          <div class="tools-heading-row">
            <p class="tools-kicker">${c.toolsMediaHeading}</p>
            <span class="tools-media-badge" id="media-preload-badge">${mediaPreset.label}</span>
          </div>
          <div class="media-slider-wrap" id="media-slider-wrap" data-level="${mediaPreset.index}">
            <div class="media-slider-rail" aria-hidden="true">
              <div class="media-slider-fill"></div>
              <span class="media-slider-dot" data-stop="0"></span>
              <span class="media-slider-dot" data-stop="1"></span>
              <span class="media-slider-dot" data-stop="2"></span>
              <span class="media-slider-dot" data-stop="3"></span>
            </div>
            <input
              class="media-slider-input"
              id="media-preload-slider"
              type="range"
              min="0"
              max="3"
              step="1"
              value="${mediaPreset.index}"
              aria-label="${c.toolsMediaSliderAria}"
              aria-valuetext="${mediaPreset.label}"
            >
          </div>
          <div class="media-slider-stops" role="group" aria-label="${c.toolsMediaSliderAria}">
            ${MEDIA_PRELOAD_PRESETS.map(
              (p) => html`
                <button
                  type="button"
                  class="media-stop-btn ${readingPrefs.mediaPreload === p.id ? 'is-active' : ''}"
                  data-media-opt="${p.id}"
                >${p.label}</button>
              `,
            )}
          </div>
          <p class="media-preload-status" id="media-preload-status">${c.mediaStatusAuto}</p>
        </div>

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
  #stutterTipOpen = false;
  #stutterTipShown = false;
  #savedScrollBeforeComments = null;
  #inCommentsZone = false;
  #jumpingComments = false;
  #jumpDirection = '';
  #calibratedCommentJump = false;
  #commentCount = 0;
  #appliedMediaLevel = null;
  #mediaStatus = null;

  #preloader = new ArticleMediaPreloader({
    onStateChange: (state) => {
      this.#mediaStatus = state;
      this.#syncMediaStatusText();
    },
    onVideoStutter: () => {
      if (this.#stutterTipShown || this.#toolsOpen || readingPrefs.mediaPreload !== 'auto') return;
      this.#stutterTipShown = true;
      this.#stutterTipOpen = true;
      this.#syncPopovers();
    },
  });

  constructor({ getRoot, getProse, beginProgrammaticScroll, closeTocDrawer, onRelayout }) {
    this.#getRoot = getRoot;
    this.#getProse = getProse;
    this.#beginProgrammaticScroll = beginProgrammaticScroll;
    this.#closeTocDrawer = closeTocDrawer;
    this.#onRelayout = onRelayout;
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
        if (this.#toolsOpen || this.#episodesOpen || this.#stutterTipOpen) {
          this.#toolsOpen = false;
          this.#episodesOpen = false;
          this.#stutterTipOpen = false;
          this.#syncPopovers();
        }
        this.#closeTocDrawer?.();
      },
      { signal },
    );
  }

  disconnect() {
    this.#preloader.detach();
    this.#appliedMediaLevel = null;
    this.#mediaStatus = null;
    this.#jumpingComments = false;
    this.#jumpDirection = '';
    this.#calibratedCommentJump = false;
    this.#stutterTipOpen = false;
  }

  reset() {
    this.#preloader.detach();
    this.#toolsOpen = false;
    this.#episodesOpen = false;
    this.#stutterTipOpen = false;
    this.#stutterTipShown = false;
    this.#savedScrollBeforeComments = null;
    this.#inCommentsZone = false;
    this.#jumpingComments = false;
    this.#jumpDirection = '';
    this.#calibratedCommentJump = false;
    this.#commentCount = 0;
    this.#appliedMediaLevel = null;
    this.#mediaStatus = null;
  }

  onProseReady(proseRoot) {
    const level = readingPrefs.mediaPreload;
    this.#appliedMediaLevel = level;
    this.#preloader.attach(proseRoot, level);
    this.syncReadingPrefsControls();
  }

  hasOpenPopover() {
    return this.#toolsOpen || this.#episodesOpen || this.#stutterTipOpen;
  }

  closePopovers({ closeShare = false } = {}) {
    if (this.#toolsOpen || this.#episodesOpen || this.#stutterTipOpen) {
      this.#toolsOpen = false;
      this.#episodesOpen = false;
      this.#stutterTipOpen = false;
      this.#syncPopovers();
    }
    if (closeShare) {
      const dockShare = this.#getRoot()?.querySelector('#dock-share-menu');
      if (dockShare) dockShare.open = false;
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

    const nextMediaLevel = readingPrefs.mediaPreload;
    if (this.#appliedMediaLevel !== null && nextMediaLevel !== this.#appliedMediaLevel) {
      this.#appliedMediaLevel = nextMediaLevel;
      if (nextMediaLevel !== 'auto' && this.#stutterTipOpen) {
        this.#stutterTipOpen = false;
        this.#syncPopovers();
      }
      this.#preloader.applyLevel(nextMediaLevel, { userTriggered: true });
    }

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
    const mediaPreset = readingPrefs.mediaPreloadPreset;
    const sliderWrap = root.querySelector('#media-slider-wrap');
    const sliderInput = root.querySelector('#media-preload-slider');
    const badge = root.querySelector('#media-preload-badge');
    if (sliderWrap) sliderWrap.dataset.level = String(mediaPreset.index);
    if (sliderInput) {
      if (Number(sliderInput.value) !== mediaPreset.index) {
        sliderInput.value = String(mediaPreset.index);
      }
      sliderInput.setAttribute('aria-valuetext', mediaPreset.label);
    }
    if (badge) badge.textContent = mediaPreset.label;
    for (const btn of root.querySelectorAll('[data-media-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.mediaOpt === readingPrefs.mediaPreload);
    }
    this.#syncMediaStatusText();
  }

  #syncMediaStatusText() {
    const el = this.#getRoot()?.querySelector('#media-preload-status');
    if (!el) return;
    const c = PUBLIC_COPY.articles;
    const st = this.#mediaStatus;
    if (!st || st.status === 'auto') {
      el.textContent = c.mediaStatusAuto;
      el.dataset.state = 'auto';
      return;
    }
    if (st.status === 'save-data') {
      el.textContent = c.mediaStatusSaveData;
      el.dataset.state = 'muted';
      return;
    }
    if (st.status === 'no-media') {
      el.textContent = c.mediaStatusNoMedia;
      el.dataset.state = 'muted';
      return;
    }
    if (st.status === 'images-only') {
      el.textContent = c.mediaStatusImagesOnly(st.imageCount || 0);
      el.dataset.state = 'done';
      return;
    }
    if (st.status === 'probing') {
      el.textContent = c.mediaStatusProbing;
      el.dataset.state = 'loading';
      return;
    }
    if (st.status === 'loading') {
      el.textContent = c.mediaStatusProgress(
        formatMediaBytes(st.loadedBytes),
        formatMediaBytes(st.targetBytes),
        st.pct || 0,
      );
      el.dataset.state = 'loading';
      return;
    }
    if (st.status === 'done') {
      const ratioPct = Math.round((st.ratio || 0) * 100);
      el.textContent = c.mediaStatusDone(formatMediaBytes(st.loadedBytes || st.targetBytes), ratioPct);
      el.dataset.state = 'done';
    }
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
    const root = this.#getRoot();
    const cmSection = root?.querySelector('#comments');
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
    root.querySelector('#media-stutter-tip')?.classList.toggle('is-open', this.#stutterTipOpen);
    if (this.#toolsOpen || this.#episodesOpen) {
      if (this.#stutterTipOpen) {
        this.#stutterTipOpen = false;
        root.querySelector('#media-stutter-tip')?.classList.remove('is-open');
      }
      const dockShare = root.querySelector('#dock-share-menu');
      if (dockShare) dockShare.open = false;
      this.#closeTocDrawer?.();
    }
    if (this.#episodesOpen) {
      requestAnimationFrame(() => {
        root.querySelector('.ep-item.is-now')?.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  async copyCanonicalUrl(slug) {
    const c = PUBLIC_COPY.articles;
    const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(slug || '')}`;
    if (await copyTextToClipboard(cleanUrl)) {
      toast.success(c.linkCopied);
    } else {
      toast.error(c.copyFailed);
    }
  }

  async copyHeadingUrl(slug, anchorId, button) {
    if (!slug || !anchorId) return;
    const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(slug)}#${encodeURIComponent(anchorId)}`;
    if (await copyTextToClipboard(cleanUrl)) {
      this.#getProse()?.markHeadingCopied?.(button);
      toast.success(COMMON_COPY.share.headingLinkCopied);
    } else {
      toast.error(PUBLIC_COPY.articles.copyFailed);
    }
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
        if (this.#toolsOpen || this.#stutterTipOpen) {
          this.#toolsOpen = false;
          this.#stutterTipOpen = false;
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
        this.#stutterTipOpen = false;
        this.#syncPopovers();
      },
      opts,
    );

    root.querySelector('[data-act="stutter-dismiss"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#syncPopovers();
      },
      opts,
    );

    root.querySelector('[data-act="stutter-preset-50"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#syncPopovers();
        readingPrefs.setMediaPreload('50');
        toast.success(PUBLIC_COPY.articles.mediaStutterEnabledToast);
      },
      opts,
    );

    root.querySelector('[data-act="stutter-open-tools"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#toolsOpen = true;
        this.#episodesOpen = false;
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

    const mediaSlider = root.querySelector('#media-preload-slider');
    if (mediaSlider) {
      const syncFromSlider = () => {
        const idx = Math.max(0, Math.min(MEDIA_PRELOAD_PRESETS.length - 1, Number(mediaSlider.value) || 0));
        const preset = MEDIA_PRELOAD_PRESETS[idx];
        if (preset) readingPrefs.setMediaPreload(preset.id);
      };
      mediaSlider.addEventListener('input', syncFromSlider, opts);
      mediaSlider.addEventListener('change', syncFromSlider, opts);
    }
    for (const btn of root.querySelectorAll('[data-media-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setMediaPreload(btn.dataset.mediaOpt), opts);
    }

    const toggleEpisodes = () => {
      this.#episodesOpen = !this.#episodesOpen;
      this.#toolsOpen = false;
      this.#stutterTipOpen = false;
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

    for (const btn of root.querySelectorAll('[data-act="copy-link"]')) {
      btn.addEventListener(
        'click',
        () => void this.copyCanonicalUrl(getArticle?.()?.slug),
        opts,
      );
    }

    this.#getProse()?.addEventListener(
      'heading-share',
      (e) => void this.copyHeadingUrl(getArticle?.()?.slug, e.detail?.id, e.detail?.button),
      opts,
    );

    const menus = [
      root.querySelector('#article-share-menu'),
      root.querySelector('#dock-share-menu'),
    ].filter(Boolean);
    for (const shareMenu of menus) {
      shareMenu.items = ARTICLE_SHARE_ITEMS;
      shareMenu.addEventListener(
        'select',
        async (e) => {
          const art = getArticle?.();
          if (!art) return;
          const metrics = getMetrics?.();
          shareMenu.toggleAttribute('busy', true);
          try {
            await handleArticleShareAction(e.detail?.id, {
              article: {
                ...art,
                bodyHtml: art.bodyHtml || art.html || '',
                views: metrics?.view_count ?? art.views,
              },
              site: getSite?.() || {},
              onToast: showShareToast,
            });
          } finally {
            shareMenu.removeAttribute('busy');
          }
        },
        opts,
      );
    }
  }

  renderEpisodesList(article, chapters) {
    const root = this.#getRoot();
    const host = root?.querySelector('#episodes-list');
    if (!host || !article) return;

    const list = Array.isArray(chapters) ? chapters : [];
    const hasGroups = list.some((ch) => Boolean(ch.chapterLabel));

    if (!hasGroups) {
      renderInto(
        host,
        html`${list.map((ch, idx) => {
          const no = String(idx + 1).padStart(2, '0');
          return html`
            <a class="ep-item ${ch.slug === article.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
              <span class="ep-no">${no}</span>
              <span>${ch.seriesTitle || ch.title}</span>
            </a>
          `;
        })}`,
      );
    } else {
      const grouped = [];
      const byTitle = new Map();
      for (const ch of list) {
        const key = ch.chapterLabel || PUBLIC_COPY.series.unassignedGroup;
        let bucket = byTitle.get(key);
        if (!bucket) {
          bucket = { title: key, items: [], hasCurrent: false };
          byTitle.set(key, bucket);
          grouped.push(bucket);
        }
        if (ch.slug === article.slug) bucket.hasCurrent = true;
        bucket.items.push(ch);
      }
      const anyCurrent = grouped.some((g) => g.hasCurrent);
      renderInto(
        host,
        html`${grouped.map((g, gIdx) => {
          const openByDefault = g.hasCurrent || (!anyCurrent && gIdx === 0);
          return html`
            <section class="ep-group ${openByDefault ? 'is-open' : ''} ${g.hasCurrent ? 'is-current-group' : ''}">
              <button type="button" class="ep-group-btn" data-toggle-ep-group>
                <span>${g.title}</span>
                <span class="ep-group-meta">
                  <span>${g.items.length} ${PUBLIC_COPY.series.sectionUnit}</span>
                  <span class="ep-group-chevron"><yukilog-icon name="chevron-down" size="13"></yukilog-icon></span>
                </span>
              </button>
              <div class="ep-group-body">
                ${g.items.map((ch, idx) => {
                  const no = ch.sectionNumber
                    ? String(ch.sectionNumber).padStart(2, '0')
                    : String(idx + 1).padStart(2, '0');
                  return html`
                    <a class="ep-item ${ch.slug === article.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
                      <span class="ep-no">${no}</span>
                      <span>${ch.seriesTitle || ch.title}</span>
                    </a>
                  `;
                })}
              </div>
            </section>
          `;
        })}`,
      );
      for (const btn of host.querySelectorAll('[data-toggle-ep-group]')) {
        btn.addEventListener('click', () => {
          btn.closest('.ep-group')?.classList.toggle('is-open');
        });
      }
    }

    for (const a of host.querySelectorAll('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const targetSlug = decodeURIComponent((a.getAttribute('href') || '').replace(/^\/articles\//, ''));
        const curIdx = list.findIndex((ch) => ch.slug === article.slug);
        const nextIdx = list.findIndex((ch) => ch.slug === targetSlug);
        armBookFlip(curIdx >= 0 && nextIdx >= 0 && nextIdx < curIdx ? -1 : 1);
        this.#episodesOpen = false;
        this.#syncPopovers();
        navigatePath(a.getAttribute('href'));
      });
    }
  }
}
