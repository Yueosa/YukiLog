/**
 * <yukilog-article-shelf layout="grid3|grid2" loading empty-text="..." summary="..." page="1" total-pages="1" scope="...">
 * 公开站高内聚文章展柜组件（文章列表与无章系列详情页共用）：
 * - 统一承载 3×2 画报竖卡 / 2×3 紧凑横卡网格、<yukilog-skeleton variant="grid"> 骨架屏与 <yukilog-empty> 空态；
 * - 持久化贴底统计分页栏（.showcase-foot + <yukilog-pager>，点击翻页原位冒泡 page-change 事件）；
 * - 完整封装共享封面变形（Morph Transition）与错落入场动效契约，供宿主页直接委托调用。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import {
  animateEntrance,
  animateExit,
  animateStagger,
  armCoverTransition,
  captureRects,
  isPageEntranceSuppressed,
  isReducedMotion,
  measureCoverOrigin,
  playFlip,
} from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./article-shelf.css', import.meta.url));

function normalizeLayout(raw) {
  return raw === 'grid2' || raw === 'grid-2' ? 'grid2' : 'grid3';
}

export class YukilogArticleShelf extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['layout', 'loading', 'empty-text', 'summary', 'page', 'total-pages', 'scope'];

  #shellMounted = false;
  #layout = 'grid3';
  #loading = false;
  #items = [];
  #emptyText = PUBLIC_COPY.articles.empty;
  #summary = '';
  #page = 1;
  #totalPages = 1;
  #scope = 'shelf';
  #pendingFlip = null;
  #cardsAbort = null;

  get layout() {
    return this.#layout;
  }
  set layout(val) {
    const next = normalizeLayout(val);
    if (next === this.#layout) return;
    if (this.#shellMounted && !this.#pendingFlip && this.$('.shelf .card')) {
      this.#pendingFlip = captureRects(this.root);
    }
    this.#layout = next;
    this.#syncShelf();
  }

  get loading() {
    return this.#loading;
  }
  set loading(val) {
    const next = Boolean(val);
    if (next === this.#loading) return;
    this.#loading = next;
    this.#syncAll();
  }

  get items() {
    return this.#items;
  }
  set items(list) {
    this.#items = Array.isArray(list) ? list : [];
    this.#syncAll();
  }

  get emptyText() {
    return this.#emptyText;
  }
  set emptyText(val) {
    this.#emptyText = String(val || PUBLIC_COPY.articles.empty);
    if (!this.#loading && !this.#items.length) this.#syncShelf();
  }

  get summary() {
    return this.#summary;
  }
  set summary(val) {
    this.#summary = String(val ?? '');
    this.#syncFooter();
  }

  get page() {
    return this.#page;
  }
  set page(val) {
    this.#page = Math.max(1, Number(val) || 1);
    this.#syncFooter();
  }

  get totalPages() {
    return this.#totalPages;
  }
  set totalPages(val) {
    this.#totalPages = Math.max(1, Number(val) || 1);
    this.#syncFooter();
  }

  get scope() {
    return this.#scope;
  }
  set scope(val) {
    this.#scope = String(val || 'shelf');
    this.#syncFooter();
  }

  /** 批量同步展柜属性，单次完成卡片 DOM 与贴底分页栏更新。 */
  set data(patch) {
    if (!patch || typeof patch !== 'object') return;
    if ('layout' in patch) {
      const nextLayout = normalizeLayout(patch.layout);
      if (nextLayout !== this.#layout && this.#shellMounted && !this.#pendingFlip && this.$('.shelf .card')) {
        this.#pendingFlip = captureRects(this.root);
      }
      this.#layout = nextLayout;
    }
    if ('loading' in patch) this.#loading = Boolean(patch.loading);
    if ('items' in patch) this.#items = Array.isArray(patch.items) ? patch.items : [];
    if ('emptyText' in patch && patch.emptyText) this.#emptyText = String(patch.emptyText);
    if ('summary' in patch) this.#summary = String(patch.summary ?? '');
    if ('page' in patch) this.#page = Math.max(1, Number(patch.page) || 1);
    if ('totalPages' in patch) this.#totalPages = Math.max(1, Number(patch.totalPages) || 1);
    if ('scope' in patch && patch.scope) this.#scope = String(patch.scope);
    this.#syncAll();
  }

  onConnect() {
    if (this.hasAttribute('layout')) this.#layout = normalizeLayout(this.getAttribute('layout'));
    if (this.hasAttribute('loading')) this.#loading = true;
    if (this.hasAttribute('empty-text')) {
      this.#emptyText = this.getAttribute('empty-text') || PUBLIC_COPY.articles.empty;
    }
    if (this.hasAttribute('summary')) this.#summary = this.getAttribute('summary') || '';
    if (this.hasAttribute('page')) this.#page = Math.max(1, Number(this.getAttribute('page')) || 1);
    if (this.hasAttribute('total-pages')) {
      this.#totalPages = Math.max(1, Number(this.getAttribute('total-pages')) || 1);
    }
    if (this.hasAttribute('scope')) this.#scope = this.getAttribute('scope') || 'shelf';
  }

  onDisconnect() {
    this.#cardsAbort?.abort();
    this.#cardsAbort = null;
  }

  attributeChangedCallback(name, oldVal, nextVal) {
    if (oldVal === nextVal) return;
    switch (name) {
      case 'layout':
        this.layout = nextVal;
        return;
      case 'loading':
        this.loading = this.hasAttribute('loading');
        return;
      case 'empty-text':
        this.emptyText = nextVal || PUBLIC_COPY.articles.empty;
        return;
      case 'summary':
        this.summary = nextVal ?? '';
        return;
      case 'page':
        this.page = nextVal;
        return;
      case 'total-pages':
        this.totalPages = nextVal;
        return;
      case 'scope':
        this.scope = nextVal || 'shelf';
        return;
      default:
        super.attributeChangedCallback(name, oldVal, nextVal);
    }
  }

  /** 捕获当前展柜卡片矩形快照，供下一次布局或排序重排执行 FLIP 丝滑变形。 */
  captureFlip() {
    if (!this.#shellMounted) return null;
    this.#pendingFlip = captureRects(this.root);
    return this.#pendingFlip;
  }

  /** 返回指定文章 slug 卡片封面的视口几何（不在视口内或未渲染则返回 null）。 */
  findArticleCoverTarget(slug) {
    if (!slug) return null;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(slug)}"]`);
    const coverEl = card?.querySelector('.card-cover');
    if (!coverEl) return null;
    const r = coverEl.getBoundingClientRect();
    if (r.width < 20 || r.height < 20 || r.bottom < 48 || r.top > window.innerHeight - 24) return null;
    return {
      el: coverEl,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      radius: getComputedStyle(coverEl).borderRadius || '12px',
    };
  }

  /** 正向 Cover FLIP 起飞前：底栏轻沉退让，目标卡片隐藏封面、兄弟卡片微缩散开。 */
  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    const cards = this.$$('.shelf .card');
    if (!cards.length) return false;
    const foot = this.$('#showcase-foot');
    if (foot && !foot.classList.contains('is-hidden')) {
      animateExit([foot], { dy: 16, scale: 0.98, duration: 165 });
    }
    const siblings = [];
    for (const card of cards) {
      if (card.dataset.flipId === activeSlug) {
        const cov = card.querySelector('.card-cover');
        if (cov) cov.style.visibility = 'hidden';
        animateExit([card.querySelector('.card-body')], { dy: 10, scale: 0.98, duration: 150 });
        animateExit([card], { scale: 1, duration: 165 });
      } else {
        siblings.push(card);
      }
    }
    if (siblings.length) {
      animateExit(siblings, { dy: 16, scale: 0.955, duration: 185, stagger: 16, maxStagger: 64 });
    }
    return true;
  }

  /** 反向 Cover FLIP 返回展柜：目标卡片保持 0px 静止承接封面缩回，兄弟卡片与底栏错落归位。 */
  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const foot = this.$('#showcase-foot');
    if (foot && !foot.classList.contains('is-hidden')) {
      animateEntrance([foot], { dx: 0, dy: 16, duration: 380, delayBase: 140, scale: 0.985 });
    }
    const siblings = [];
    for (const card of this.$$('.shelf .card')) {
      if (returnSlug && card.dataset.flipId === returnSlug) {
        const body = card.querySelector('.card-body');
        if (body) animateEntrance([body], { dx: 0, dy: 12, duration: 380, delayBase: 90, scale: 0.99 });
      } else {
        siblings.push(card);
      }
    }
    if (siblings.length) {
      animateEntrance(siblings, { dx: 0, dy: 24, stagger: 38, duration: 460, delayBase: 30, scale: 0.955 });
    }
  }

  /** 反向 Cover FLIP 落地瞬间轻脉动高光，零残留样式。 */
  playCoverReturnLanded(returnSlug) {
    if (!returnSlug || isReducedMotion()) return;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(returnSlug)}"]`);
    if (!card || typeof card.animate !== 'function') return;
    card.animate(
      [
        { boxShadow: '0 16px 34px -16px color-mix(in srgb, var(--yk-color-primary) 42%, transparent)' },
        { boxShadow: 'var(--yk-shadow-xs)' },
      ],
      { duration: 420, easing: 'ease-out' },
    );
  }

  /** 首进斜切揭示后的展柜斜角波浪入场与底栏浮现（内部由 animateEntrance 统一使用 fill: 'backwards'，绝不用 fill: 'both'）。 */
  playShelfEntrance(opts = {}) {
    if (isReducedMotion() || isPageEntranceSuppressed()) return;
    const cards = this.$$('.shelf .card');
    if (cards.length) {
      const cols = this.#layout === 'grid2' ? 2 : 3;
      animateEntrance(cards, {
        dx: -14,
        dy: 24,
        duration: opts.duration ?? 530,
        delayBase: opts.delayBase ?? 125,
        scale: 0.955,
        delayForIndex: (i) => Math.min((Math.floor(i / cols) + (i % cols)) * 55, 280),
      });
    }
    const foot = this.$('#showcase-foot');
    if (foot && !foot.classList.contains('is-hidden')) {
      animateEntrance([foot], {
        dx: 0,
        dy: 14,
        duration: 430,
        delayBase: opts.footDelayBase ?? 220,
        scale: 0.985,
      });
    }
  }

  /** 翻页时的方向性微错落滑入（fill: 'backwards'）。 */
  playShelfStagger(direction = 0) {
    if (isReducedMotion() || isPageEntranceSuppressed()) return;
    const cards = this.$$('.shelf .card');
    if (!cards.length) return;
    animateStagger(cards, { direction, stagger: 32, distance: 24 });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    return html`
      <div class="shelf-wrap" id="shelf-wrap"></div>
      <footer class="showcase-foot is-hidden" id="showcase-foot">
        <span class="foot-count" id="foot-count"></span>
        <yukilog-pager class="foot-pager" id="foot-pager" page="1" total-pages="1" scope="shelf"></yukilog-pager>
        <span class="foot-spacer" aria-hidden="true"></span>
      </footer>
    `;
  }

  onRendered() {
    this.#syncAll();
  }

  #syncAll() {
    if (!this.#shellMounted) return;
    this.#syncShelf();
    this.#syncFooter();
  }

  #syncShelf() {
    if (!this.#shellMounted) return;
    const wrap = this.$('#shelf-wrap');
    if (!wrap) return;

    this.#cardsAbort?.abort();
    this.#cardsAbort = new AbortController();
    const cardSignal = this.#cardsAbort.signal;
    const cols = this.#layout === 'grid2' ? 2 : 3;

    renderInto(
      wrap,
      this.#loading
        ? html`<yukilog-skeleton variant="grid" count="6" cols="${cols}"></yukilog-skeleton>`
        : this.#items.length
          ? html`
              <div class="shelf layout-${this.#layout}">
                ${this.#items.map((item) => {
                  const slug = item.slug || '';
                  const title = item.displayTitle || item.seriesTitle || item.title || '';
                  const badge = item.badge ?? item.category?.name ?? '';
                  const dateText = item.dateLabel ?? formatMonthDay(item.publishedAt);
                  const footerText =
                    item.footerLabel
                    ?? (Array.isArray(item.tags)
                      ? item.tags.slice(0, 3).map((t) => `#${t.name}`).join(' ')
                      : '');
                  return html`
                    <a class="card" href="/articles/${encodeURIComponent(slug)}" data-flip-id="${slug}" data-spa>
                      <div class="card-cover">
                        <yukilog-cover
                          class="cover-media"
                          src="${item.coverUrl || ''}"
                          alt="${title}"
                          seed="${slug}"
                          fit="cover"
                          fill
                        ></yukilog-cover>
                        ${badge ? html`<span class="cover-cat">${badge}</span>` : ''}
                        ${dateText ? html`<span class="cover-date">${dateText}</span>` : ''}
                      </div>
                      <div class="card-body">
                        ${badge || dateText
                          ? html`
                              <div class="card-mobile-meta">
                                ${badge ? html`<span class="card-mobile-cat">${badge}</span>` : ''}
                                ${dateText ? html`<span class="card-mobile-date">${dateText}</span>` : ''}
                              </div>
                            `
                          : ''}
                        <h2 class="card-title"><span>${title}</span></h2>
                        ${item.summary ? html`<p class="card-summary">${item.summary}</p>` : ''}
                        <div class="card-foot">
                          <span class="card-tags">${footerText}</span>
                          <span class="card-stats">
                            <span class="stat-item"><yukilog-icon name="eye" size="12"></yukilog-icon>${item.views ?? 0}</span>
                            <span class="stat-item"><yukilog-icon name="heart" size="12"></yukilog-icon>${item.likes ?? 0}</span>
                          </span>
                        </div>
                      </div>
                    </a>
                  `;
                })}
              </div>
            `
          : html`<div class="shelf-empty"><yukilog-empty text="${this.#emptyText}"></yukilog-empty></div>`,
    );

    for (const a of wrap.querySelectorAll('a[data-spa]')) {
      const slug = a.dataset.flipId || '';
      if (slug) {
        let hoverTimer = 0;
        const onEnter = () => {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => void publicApi.prefetchArticle(slug), 75);
        };
        const onLeave = () => clearTimeout(hoverTimer);
        const onDown = () => {
          clearTimeout(hoverTimer);
          void publicApi.prefetchArticle(slug);
        };
        a.addEventListener('pointerenter', onEnter, { passive: true, signal: cardSignal });
        a.addEventListener('pointerleave', onLeave, { passive: true, signal: cardSignal });
        a.addEventListener('pointerdown', onDown, { passive: true, signal: cardSignal });
      }
      a.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          const coverEl = a.querySelector('.card-cover');
          if (slug && coverEl) {
            const item = this.#items.find((it) => it.slug === slug);
            armCoverTransition(
              measureCoverOrigin(coverEl, {
                kind: 'article',
                slug,
                src: item?.coverUrl || '',
                bgStyle: item?.coverUrl ? '' : paletteFor(slug),
              }),
            );
          }
          navigatePath(a.getAttribute('href'));
        },
        { signal: cardSignal },
      );
    }

    if (this.#pendingFlip) {
      const rects = this.#pendingFlip;
      this.#pendingFlip = null;
      playFlip(this.root, rects);
    }
  }

  #syncFooter() {
    if (!this.#shellMounted) return;
    const foot = this.$('#showcase-foot');
    const countEl = this.$('#foot-count');
    const pager = this.$('#foot-pager');
    if (!foot) return;

    const showFoot = !this.#loading && this.#items.length > 0 && (Boolean(this.#summary) || this.#totalPages > 1);
    foot.classList.toggle('is-hidden', !showFoot);
    if (!showFoot) return;

    if (countEl) countEl.textContent = this.#summary;
    if (pager) {
      pager.setAttribute('scope', this.#scope);
      pager.setAttribute('page', String(this.#page));
      pager.setAttribute('total-pages', String(this.#totalPages));
      pager.classList.toggle('is-hidden', this.#totalPages <= 1);
    }
  }
}

defineElement('yukilog-article-shelf', YukilogArticleShelf);
