/**
 * 公开站系列详情页：<yukilog-page-series-detail>
 * - 双形态自适应：无章扁平文章模式直接消费 <yukilog-article-shelf>（零刊头闪烁局部更新 + Cover FLIP 闭环）；
 * - 有章目录模式采用顶部快捷章节胶囊 + 横向章卷舞台（章节封面缩略图统一使用 <yukilog-cover> 兜底）。
 */

import '../components/page-head.js';
import '../components/article-shelf.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import {
  animateEntrance,
  animateExit,
  isPageEntranceSuppressed,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
import { publicApi } from '../api/client.js';

const [baseSheet, sheet] = await Promise.all([
  loadStyleSheet(new URL('./series.css', import.meta.url)),
  loadStyleSheet(new URL('./series-detail.css', import.meta.url)),
]);

const PAGE_SIZE = 6;

export class YukilogPageSeriesDetail extends YukilogElement {
  static styles = [baseSheet, sheet];
  static observedAttributes = ['slug'];

  #series = null;
  #loading = true;
  #revealed = isReducedMotion() || isPageEntranceSuppressed();
  #contentEntered = isPageEntranceSuppressed();
  #listReadyResolvers = [];
  #order = 'asc';
  #layout = 'grid3';
  #page = 1;
  #activeChapterIdx = 0;

  #hasChapterGroups() {
    const chapters = this.#series?.chapters || [];
    return chapters.some((ch) => Boolean(ch.chapterLabel));
  }

  #readQueryState() {
    const params = new URLSearchParams(window.location.search);
    const rawPage = Number.parseInt(params.get('page') || '', 10);
    this.#page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const rawOrder = params.get('order');
    this.#order = rawOrder === 'desc' ? 'desc' : 'asc';
  }

  #syncQueryUrl() {
    if (this.#hasChapterGroups()) return;
    const params = new URLSearchParams(window.location.search);
    if (this.#page > 1) params.set('page', String(this.#page));
    else params.delete('page');
    if (this.#order === 'desc') params.set('order', 'desc');
    else params.delete('order');
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }

  onConnect() {
    this.#readQueryState();
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (!this.#series || this.#loading || this.#hasChapterGroups()) return;
        const tag = e.composedPath?.()[0]?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const chapters = this.#series.chapters || [];
        const totalPages = Math.max(1, Math.ceil(chapters.length / PAGE_SIZE));
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          this.#goFlatPage(this.#page - 1, -1);
        } else if (e.key === 'ArrowRight' && this.#page < totalPages) {
          this.#goFlatPage(this.#page + 1, 1);
        }
      },
      { signal: this.signal },
    );
    void this.#load();
  }

  onDisconnect() {
    this.#resolveListReady();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      this.#readQueryState();
      this.#activeChapterIdx = 0;
      void this.#load();
      return;
    }
    super.attributeChangedCallback(name, oldVal, newVal);
  }

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.#readQueryState();
    this.#activeChapterIdx = 0;
    this.#contentEntered = isPageEntranceSuppressed();
    this.requestRender();
    try {
      this.#series = await publicApi.seriesDetail(slug);
      document.title = `${this.#series.name} · ${COMMON_COPY.brand}`;
      const chapters = this.#series?.chapters || [];
      if (!this.#hasChapterGroups() && chapters.length) {
        const totalPages = Math.max(1, Math.ceil(chapters.length / PAGE_SIZE));
        if (this.#page > totalPages) {
          this.#page = totalPages;
          this.#syncQueryUrl();
        }
      }
    } catch (err) {
      toast.error(err?.message || PUBLIC_COPY.series.notFound);
    } finally {
      this.#loading = false;
      if (this.isConnected) this.updateNow();
      this.#resolveListReady();
      notifyBootPageReady();
    }
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();
    if (!this.#loading && this.#series) {
      this.#playDetailContentEntrance();
    }
  }

  #playDetailContentEntrance() {
    if (this.#contentEntered || isReducedMotion() || isPageEntranceSuppressed()) return;
    this.#contentEntered = true;
    const toolbar = this.$('.detail-toolbar');
    const jumpBar = this.$('.chapter-jump-bar');
    const shelf = this.$('#sd-shelf');
    const books = this.$$('.chapter-book');
    if (toolbar) animateEntrance([toolbar], { dx: 0, dy: -12, duration: 440, delayBase: 70, scale: 0.99 });
    if (jumpBar) animateEntrance([jumpBar], { dx: -16, dy: 0, duration: 440, delayBase: 75, scale: 0.99 });
    if (shelf) {
      shelf.playShelfEntrance();
    } else if (books.length) {
      animateEntrance(books.slice(0, 4), { dx: 28, dy: 10, stagger: 70, duration: 520, delayBase: 110, scale: 0.975 });
    }
  }

  /** 等待系列详情文章卡片就绪（供无章系列反向 Cover FLIP 定位使用）。 */
  whenListReady(timeoutMs = 550) {
    if (!this.#loading && this.#series) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(done, timeoutMs);
      this.#listReadyResolvers.push(done);
    });
  }

  #resolveListReady() {
    if (!this.#listReadyResolvers.length) return;
    const list = this.#listReadyResolvers.splice(0);
    for (const fn of list) fn();
  }

  /** 返回无章系列展柜中指定文章卡封面的视口几何（有章模式无大图返回 null）。 */
  findArticleCoverTarget(slug) {
    return this.$('#sd-shelf')?.findArticleCoverTarget(slug) || null;
  }

  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    const shelf = this.$('#sd-shelf');
    if (!shelf) return false;
    animateExit([this.$('yukilog-page-head')], { dy: -18, scale: 0.985, duration: 180 });
    animateExit([this.$('.detail-toolbar')], { dy: -12, scale: 0.99, duration: 170 });
    return shelf.playCoverExit(activeSlug);
  }

  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const head = this.$('yukilog-page-head');
    const toolbar = this.$('.detail-toolbar');
    if (head) animateEntrance([head], { dx: 0, dy: -18, duration: 420, delayBase: 0, scale: 0.99 });
    if (toolbar) animateEntrance([toolbar], { dx: 0, dy: -10, duration: 400, delayBase: 35, scale: 0.99 });
    this.$('#sd-shelf')?.playCoverReturnEnter(returnSlug);
  }

  playCoverReturnLanded(returnSlug) {
    this.$('#sd-shelf')?.playCoverReturnLanded(returnSlug);
  }

  #goFlatPage(nextPage, explicitDir = 0) {
    const chapters = this.#series?.chapters || [];
    const totalPages = Math.max(1, Math.ceil(chapters.length / PAGE_SIZE));
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    if (clamped === this.#page) return;
    const dir = explicitDir || (clamped > this.#page ? 1 : -1);
    this.#page = clamped;
    this.#syncQueryUrl();
    this.#syncFlatShelf();
    if (this.#revealed && !isPageEntranceSuppressed()) {
      this.$('#sd-shelf')?.playShelfStagger(dir);
    }
  }

  #syncFlatShelf() {
    const shelf = this.$('#sd-shelf');
    if (!shelf || !this.#series) return;
    const c = PUBLIC_COPY.series;
    const chapters = this.#series.chapters || [];
    const ordered = this.#order === 'desc' ? [...chapters].reverse() : chapters;
    const total = ordered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.min(this.#page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    const slice = ordered.slice(start, start + PAGE_SIZE);

    const shelfItems = slice.map((ch, idx) => {
      const ordNo = this.#order === 'desc' ? total - (start + idx) : start + idx + 1;
      return {
        ...ch,
        displayTitle: ch.seriesTitle || ch.title,
        badge: c.orderLabel(ordNo),
        footerLabel: this.#series.name,
      };
    });

    shelf.data = {
      loading: false,
      layout: this.#layout,
      items: shelfItems,
      page: safePage,
      totalPages,
      scope: 'series-detail',
      summary: totalPages > 1 ? c.statArticlesOnly(total) : '',
      emptyText: c.emptyChapters,
    };
  }

  #buildChapterGroups(chapters) {
    const groups = [];
    const byKey = new Map();
    for (const ch of chapters) {
      const key = ch.chapterLabel || PUBLIC_COPY.series.unassignedGroup;
      let bucket = byKey.get(key);
      if (!bucket) {
        bucket = { key, title: key, items: [], isUnassigned: !ch.chapterLabel };
        byKey.set(key, bucket);
        groups.push(bucket);
      }
      bucket.items.push(ch);
    }
    return groups;
  }

  /* 形态 A：无章纯篇，直接委托共享 <yukilog-article-shelf> 展柜组件 */
  #renderFlatArticlesMode(chapters) {
    const c = PUBLIC_COPY.series;
    const total = chapters.length;

    return html`
      <div class="detail-toolbar">
        <span class="detail-toolbar-stat">${c.statArticlesOnly(total)}</span>
        <div class="detail-toolbar-controls">
          <div class="view-switch" id="sd-view-switch" role="group" aria-label="${c.viewGrid3}">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
            <button
              type="button"
              data-layout="grid3"
              data-tip="${c.viewGrid3}"
              aria-label="${c.viewGrid3}"
              aria-pressed="${this.#layout === 'grid3' ? 'true' : 'false'}"
            ><yukilog-icon name="grid-3" size="15"></yukilog-icon></button>
            <button
              type="button"
              data-layout="grid2"
              data-tip="${c.viewGrid2}"
              aria-label="${c.viewGrid2}"
              aria-pressed="${this.#layout === 'grid2' ? 'true' : 'false'}"
            ><yukilog-icon name="grid-2" size="15"></yukilog-icon></button>
          </div>
          <yukilog-segmented id="sd-order-seg" tone="ink" memory-key="series-detail:order" value="${this.#order}"></yukilog-segmented>
        </div>
      </div>

      <yukilog-article-shelf
        id="sd-shelf"
        layout="${this.#layout}"
        scope="series-detail"
        empty-text="${c.emptyChapters}"
      ></yukilog-article-shelf>
    `;
  }

  /* 形态 B：有章—节，固定刊头 + 章节快捷胶囊 + 横向卷轴式章卷舞台（缩略图统一使用 <yukilog-cover> 兜底） */
  #renderChapteredMode(chapters) {
    const c = PUBLIC_COPY.series;
    const artCopy = PUBLIC_COPY.articles;
    const groups = this.#buildChapterGroups(chapters);

    return html`
      <nav class="chapter-jump-bar" id="chapter-jump-bar" aria-label="${c.chapterJumpAria}">
        ${groups.map(
          (g, idx) => html`
            <button
              type="button"
              class="chapter-jump-chip ${idx === this.#activeChapterIdx ? 'is-active' : ''}"
              data-jump-chapter="${idx}"
            >
              <span>${g.title}</span>
              <span class="chapter-jump-cnt">${g.items.length}</span>
            </button>
          `,
        )}
      </nav>

      <div class="chapter-reel-stage" id="chapter-reel-stage">
        <div class="chapter-reel-track" id="chapter-reel-track">
          ${groups.map(
            (g, gIdx) => html`
              <section class="chapter-book" id="chapter-book-${gIdx}" data-chapter-idx="${gIdx}">
                <header class="chapter-book-head">
                  <div class="chapter-book-title-wrap">
                    <span class="chapter-book-bar" aria-hidden="true"></span>
                    <h2 class="chapter-book-title">${g.title}</h2>
                  </div>
                  <span class="chapter-book-meta">${c.chapterSectionCount(g.items.length)}</span>
                </header>

                <div class="chapter-book-scroll">
                  <ol class="chapter-sections">
                    ${g.items.map((ch, idx) => {
                      const no = ch.sectionNumber
                        ? String(ch.sectionNumber).padStart(2, '0')
                        : String(idx + 1).padStart(2, '0');
                      const sectionTitle = ch.seriesTitle || ch.title;
                      return html`
                        <li class="chapter-section-item">
                          <a class="section-row" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
                            <span class="section-no">${no}</span>
                            <div class="section-main">
                              <h3 class="section-title">${sectionTitle}</h3>
                              ${ch.summary ? html`<p class="section-summary">${ch.summary}</p>` : ''}
                              <div class="section-meta">
                                <time>${formatMonthDay(ch.publishedAt)}</time>
                                <span>${ch.views} ${artCopy.viewsUnit} · ${ch.likes} ${artCopy.likesUnit}</span>
                              </div>
                            </div>
                            <yukilog-cover
                              class="section-thumb"
                              src="${ch.coverUrl || ''}"
                              alt="${sectionTitle}"
                              seed="${ch.slug}"
                              fit="cover"
                              fill
                            ></yukilog-cover>
                          </a>
                        </li>
                      `;
                    })}
                  </ol>
                </div>
              </section>
            `,
          )}
        </div>
      </div>
    `;
  }

  template() {
    const c = PUBLIC_COPY.series;
    if (this.#loading) {
      return html`
        <main class="inner-page detail-page no-head-bg ${this.#revealed ? '' : 'is-staging'}">
          <yukilog-article-shelf loading layout="${this.#layout}"></yukilog-article-shelf>
        </main>
      `;
    }
    const s = this.#series;
    if (!s) {
      return html`
        <main class="inner-page detail-page no-head-bg">
          <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}"></yukilog-back-pill>
          <div class="detail-empty"><yukilog-empty text="${c.notFound}"></yukilog-empty></div>
        </main>
      `;
    }

    const chapters = s.chapters || [];
    const groupNames = new Set(chapters.map((ch) => ch.chapterLabel).filter(Boolean));
    const hasGroups = groupNames.size > 0;
    const capText = hasGroups
      ? c.statChaptersAndArticles(groupNames.size, chapters.length)
      : c.statArticlesOnly(chapters.length);
    const firstSlug = chapters[0]?.slug || '';
    const bg = s.coverUrl || '';

    return html`
      <main class="inner-page detail-page is-locked-stage ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="${c.kicker}" heading="${s.name}" lead="${s.description || ''}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <div slot="top-right" class="head-top-group">
            <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}" tone="${bg ? 'on-media' : ''}"></yukilog-back-pill>
            <span class="head-stat">${capText}</span>
          </div>
          <div slot="bottom-right" class="head-actions">
            ${firstSlug
              ? html`
                  <yukilog-button
                    class="head-start-btn"
                    tone="primary"
                    size="sm"
                    pill
                    href="/articles/${encodeURIComponent(firstSlug)}"
                    data-first-slug="${firstSlug}"
                    data-spa
                  >
                    <span>${c.startReading}</span><span>→</span>
                  </yukilog-button>
                `
              : ''}
            <yukilog-button class="head-sub-btn" tone="${bg ? 'secondary' : 'ink'}" size="sm" pill data-act="sub-series">
              <yukilog-icon name="rss" size="14"></yukilog-icon>
              <span>${c.subscribeSeries}</span>
            </yukilog-button>
          </div>
        </yukilog-page-head>

        ${chapters.length
          ? (hasGroups ? this.#renderChapteredMode(chapters) : this.#renderFlatArticlesMode(chapters))
          : html`<div class="detail-empty"><yukilog-empty text="${c.emptyChapters}"></yukilog-empty></div>`}
      </main>
    `;
  }

  onRendered() {
    if (this.#loading || !this.#series) return;
    const c = PUBLIC_COPY.series;

    const shelf = this.$('#sd-shelf');
    if (shelf) {
      this.#syncFlatShelf();
      shelf.addEventListener('page-change', (e) => this.#goFlatPage(e.detail.page), { signal: this.signal });
    }

    const viewSwitch = this.$('#sd-view-switch');
    if (viewSwitch) {
      requestAnimationFrame(() => {
        syncPillThumb(viewSwitch, viewSwitch.querySelector('[aria-pressed="true"]'), 'series-detail:view');
      });
      for (const btn of viewSwitch.querySelectorAll('[data-layout]')) {
        btn.addEventListener(
          'click',
          () => {
            const nextLayout = btn.dataset.layout;
            if (!nextLayout || this.#layout === nextLayout) return;
            this.$('#sd-shelf')?.captureFlip();
            this.#layout = nextLayout;
            for (const item of viewSwitch.querySelectorAll('[data-layout]')) {
              item.setAttribute('aria-pressed', item.dataset.layout === this.#layout ? 'true' : 'false');
            }
            syncPillThumb(viewSwitch, btn, 'series-detail:view');
            this.#syncFlatShelf();
          },
          { signal: this.signal },
        );
      }
    }

    const orderSeg = this.$('#sd-order-seg');
    if (orderSeg) {
      orderSeg.options = [
        { value: 'asc', label: c.orderAsc },
        { value: 'desc', label: c.orderDesc },
      ];
      orderSeg.value = this.#order;
      orderSeg.addEventListener(
        'change',
        (e) => {
          this.$('#sd-shelf')?.captureFlip();
          this.#order = e.detail.value === 'desc' ? 'desc' : 'asc';
          this.#page = 1;
          this.#syncQueryUrl();
          this.#syncFlatShelf();
        },
        { signal: this.signal },
      );
    }

    if (this.#revealed && !this.#contentEntered && !isPageEntranceSuppressed()) {
      this.#playDetailContentEntrance();
    }

    const stage = this.$('#chapter-reel-stage');
    if (stage) {
      const syncActiveChip = () => {
        const books = [...stage.querySelectorAll('.chapter-book')];
        if (!books.length) return;
        const stageLeft = stage.getBoundingClientRect().left;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (const book of books) {
          const dist = Math.abs(book.getBoundingClientRect().left - stageLeft);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = Number(book.dataset.chapterIdx) || 0;
          }
        }
        if (bestIdx !== this.#activeChapterIdx) {
          this.#activeChapterIdx = bestIdx;
          for (const chip of this.$$('[data-jump-chapter]')) {
            chip.classList.toggle('is-active', Number(chip.dataset.jumpChapter) === bestIdx);
          }
        }
      };

      stage.addEventListener('scroll', syncActiveChip, { passive: true, signal: this.signal });

      const onStageWheel = (e) => {
        if (stage.scrollWidth <= stage.clientWidth + 2) return;
        if (!e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
        const scroller = e.target.closest?.('.chapter-book-scroll');
        if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
          const atTop = scroller.scrollTop <= 1 && e.deltaY < 0;
          const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && e.deltaY > 0;
          if (!atTop && !atBottom) return;
        }
        e.preventDefault();
        stage.scrollLeft += e.deltaY;
      };
      stage.addEventListener('wheel', onStageWheel, { passive: false, signal: this.signal });

      for (const btn of this.$$('[data-jump-chapter]')) {
        btn.addEventListener(
          'click',
          () => {
            const idx = Number(btn.dataset.jumpChapter) || 0;
            this.#activeChapterIdx = idx;
            for (const chip of this.$$('[data-jump-chapter]')) {
              chip.classList.toggle('is-active', Number(chip.dataset.jumpChapter) === idx);
            }
            const target = this.$(`#chapter-book-${idx}`);
            if (!target) return;
            target.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
            target.classList.remove('is-jump-flash');
            void target.offsetWidth;
            target.classList.add('is-jump-flash');
            setTimeout(() => target.classList.remove('is-jump-flash'), 1100);
          },
          { signal: this.signal },
        );
      }
    }

    this.$('[data-act="sub-series"]')?.addEventListener(
      'click',
      () => openSubscribeModal({ focusSeriesSlug: this.#series?.slug || '' }),
      { signal: this.signal },
    );

    const bindPrefetch = (el, slug) => {
      if (!el || !slug) return;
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
      el.addEventListener('pointerenter', onEnter, { passive: true, signal: this.signal });
      el.addEventListener('pointerleave', onLeave, { passive: true, signal: this.signal });
      el.addEventListener('pointerdown', onDown, { passive: true, signal: this.signal });
    };

    const startBtn = this.$('.head-start-btn');
    if (startBtn?.dataset.firstSlug) {
      bindPrefetch(startBtn, startBtn.dataset.firstSlug);
    }

    for (const a of this.$$('a[data-spa]')) {
      const href = a.getAttribute('href') || '';
      if (href.startsWith('/articles/')) {
        const slug = decodeURIComponent(href.slice('/articles/'.length).split(/[?#]/)[0]);
        bindPrefetch(a, slug);
      }
      a.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          navigatePath(href);
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-series-detail', YukilogPageSeriesDetail);
