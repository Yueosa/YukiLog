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
import { FONT_PRESETS, LAYOUT_PRESETS, readingPrefs } from '../../../shared/core/reading-prefs.js';
import { navigatePath } from '../../../shared/core/router.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../../shared/core/yukilog-share.js';
import { setCodeDisplay } from '../../../shared/lianmarkup/prose-enhance.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';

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

/** 渲染右下角阅读悬浮工具组（目录触发器 + 跳评论区/回正文 + 分享菜单 + 阅读偏好面板）。 */
export function renderReadingDock({ hasToc = false, commentCount = 0 } = {}) {
  const c = PUBLIC_COPY.articles;
  return html`
    <div class="reading-dock" id="reading-dock">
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
  #commentCount = 0;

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
        if (this.#episodesOpen && epDock && !path.includes(epDock)) {
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
      },
      { signal },
    );

    document.addEventListener(
      'yukilog:action-menu-open',
      () => {
        if (this.#toolsOpen || this.#episodesOpen) {
          this.#toolsOpen = false;
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
        this.#closeTocDrawer?.();
      },
      { signal },
    );
  }

  reset() {
    this.#toolsOpen = false;
    this.#episodesOpen = false;
    this.#savedScrollBeforeComments = null;
    this.#inCommentsZone = false;
    this.#commentCount = 0;
  }

  hasOpenPopover() {
    return this.#toolsOpen || this.#episodesOpen;
  }

  closePopovers({ closeShare = false } = {}) {
    if (this.#toolsOpen || this.#episodesOpen) {
      this.#toolsOpen = false;
      this.#episodesOpen = false;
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
  }

  updateCommentCount(count) {
    this.#commentCount = Number(count) || 0;
    const badge = this.#getRoot()?.querySelector('#dock-comments-count');
    if (badge) {
      badge.textContent = String(this.#commentCount);
    }
    this.#syncCommentJumpButton();
  }

  updateOnActiveScroll() {
    const root = this.#getRoot();
    const cmSection = root?.querySelector('#comments');
    if (!cmSection) return;
    const commentsTop = cmSection.getBoundingClientRect().top;
    const inZone = commentsTop <= window.innerHeight * 0.65;
    if (inZone !== this.#inCommentsZone) {
      this.#inCommentsZone = inZone;
      if (!inZone) {
        this.#savedScrollBeforeComments = null;
      }
      this.#syncCommentJumpButton();
    }
  }

  #syncCommentJumpButton() {
    const root = this.#getRoot();
    const btn = root?.querySelector('#jump-comments-btn');
    if (!btn) return;
    const c = PUBLIC_COPY.articles;
    const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
    btn.classList.toggle('is-return-mode', returnMode);
    btn.setAttribute('data-tip', returnMode ? c.jumpBackReading : c.jumpComments);
    btn.setAttribute('aria-label', returnMode ? c.jumpBackReading : c.jumpComments);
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
    if (this.#toolsOpen || this.#episodesOpen) {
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
        const cmSection = root.querySelector('#comments');
        if (!cmSection) return;
        if (this.#toolsOpen) {
          this.#toolsOpen = false;
          this.#syncPopovers();
        }
        const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
        if (returnMode) {
          const targetY = this.#savedScrollBeforeComments;
          this.#savedScrollBeforeComments = null;
          this.#inCommentsZone = false;
          this.#syncCommentJumpButton();
          this.#beginProgrammaticScroll?.();
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        } else {
          this.#savedScrollBeforeComments = window.scrollY;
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

    root.querySelector('#episodes-fab')?.addEventListener(
      'click',
      () => {
        this.#episodesOpen = !this.#episodesOpen;
        this.#toolsOpen = false;
        this.#syncPopovers();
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
