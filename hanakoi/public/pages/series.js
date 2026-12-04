/**
 * 公开站系列列表页（单屏书架展柜：横屏海报 span 2 + 竖屏精装书封 span 1，支持分页与错落淡入）与系列目录页。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { animateStagger } from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const SERIES_PER_PAGE = 4;
const sheet = await loadStyleSheet(new URL('./series.css', import.meta.url));

export class YukilogPageSeries extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #page = 1;
  #loading = true;
  #pendingDir = 0;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    void this.#load();
  }

  async #load() {
    try {
      const res = await publicApi.seriesList();
      this.#items = res.items || [];
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.series;
    const bg = this.#site?.mastheadUrl || '';
    const totalPages = Math.max(1, Math.ceil(this.#items.length / SERIES_PER_PAGE));
    const start = (this.#page - 1) * SERIES_PER_PAGE;
    const slice = this.#items.slice(start, start + SERIES_PER_PAGE);

    return html`
      <main class="inner-page is-shelf-mode ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Series" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">共 ${this.#items.length} 个系列</span>
        </yukilog-page-head>

        <div class="series-shelf-wrap">
          ${this.#loading
            ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
            : slice.length
              ? html`
                  <div class="series-shelf">
                    ${slice.map((ser) => html`<yukilog-series-spot data-slug="${ser.slug}"></yukilog-series-spot>`)}
                  </div>
                `
              : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
        </div>

        ${totalPages > 1
          ? html`
              <div class="pager-wrap">
                <yukilog-pager scope="series" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>
              </div>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    const spots = this.$$('yukilog-series-spot');
    const start = (this.#page - 1) * SERIES_PER_PAGE;
    const slice = this.#items.slice(start, start + SERIES_PER_PAGE);
    spots.forEach((spot, i) => {
      if (slice[i]) spot.data = { series: slice[i], chapters: null };
    });

    if (!this.#loading && spots.length) {
      animateStagger(spots, { direction: this.#pendingDir, stagger: 55, distance: 26 });
      this.#pendingDir = 0;
    }

    this.$('yukilog-pager')?.addEventListener('page-change', (e) => {
      const next = e.detail.page;
      this.#pendingDir = next > this.#page ? 1 : -1;
      this.#page = next;
      this.requestRender();
    }, { signal: this.signal });
  }
}

export class YukilogPageSeriesDetail extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['slug'];

  #series = null;
  #loading = true;

  onConnect() {
    void this.#load();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.requestRender();
    try {
      this.#series = await publicApi.seriesDetail(slug);
    } catch (err) {
      toast.error(err?.message || '系列不存在');
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.series;
    if (this.#loading) return html`<main class="inner-page"><yukilog-skeleton lines="6" height="28"></yukilog-skeleton></main>`;
    const s = this.#series;
    if (!s) return html`<main class="inner-page"><yukilog-empty text="${c.empty}"></yukilog-empty></main>`;

    const chapters = s.chapters || [];
    const groupNames = new Set(chapters.map((ch) => ch.chapterLabel).filter(Boolean));
    const hasGroups = groupNames.size > 0;
    const capText = hasGroups
      ? `共 ${groupNames.size} 章 · ${chapters.length} 篇`
      : `共 ${chapters.length} 篇`;
    let lastGroup = null;

    return html`
      <main class="inner-page no-head-bg">
        <a class="post-back" href="/series" data-spa>← 返回系列</a>
        <yukilog-page-head kicker="YukiLog — Series" title="${s.name}" lead="${s.description || ''}" compact>
          <span slot="top-right" class="head-stat">${capText}</span>
        </yukilog-page-head>

        <div style="margin-top:24px">
          ${chapters.length
            ? html`
                <ol class="series-toc">
                  ${chapters.map((ch, idx) => {
                    const group = ch.chapterLabel || c.unassignedGroup;
                    const groupHeader =
                      hasGroups && group !== lastGroup
                        ? ((lastGroup = group), html`<h2 class="group-title">${group}</h2>`)
                        : '';
                    const no = ch.sectionNumber
                      ? String(ch.sectionNumber).padStart(2, '0')
                      : String(idx + 1).padStart(2, '0');
                    return html`
                      ${groupHeader}
                      <li>
                        <a class="series-toc-row" href="/articles/${ch.slug}" data-spa>
                          <span class="no">${no}</span>
                          <span class="series-toc-main">
                            <span class="t">${ch.seriesTitle || ch.title}</span>
                            ${ch.summary ? html`<span class="series-toc-summary">${ch.summary}</span>` : ''}
                          </span>
                          <time>${formatMonthDay(ch.publishedAt)}</time>
                        </a>
                      </li>
                    `;
                  })}
                </ol>
              `
            : html`<yukilog-empty text="${c.emptyChapters}"></yukilog-empty>`}
        </div>
      </main>
    `;
  }

  onRendered() {
    if (!this.#loading) {
      animateStagger(this.$$('.series-toc-row'), { direction: 0, stagger: 26, distance: 14 });
    }
    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-series', YukilogPageSeries);
defineElement('yukilog-page-series-detail', YukilogPageSeriesDetail);
