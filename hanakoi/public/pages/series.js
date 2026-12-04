/** 公开站系列列表页（复用 <yukilog-series-spot> 横/竖封面自适应专题卡）与系列目录页。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./series.css', import.meta.url));

export class YukilogPageSeries extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #chaptersBySlug = new Map();
  #loading = true;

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
      this.#loading = false;
      this.requestRender();
      for (const item of this.#items) {
        void publicApi.seriesDetail(item.slug).then((detail) => {
          this.#chaptersBySlug.set(item.slug, detail.chapters || []);
          const spot = this.$(`yukilog-series-spot[data-slug="${CSS.escape(item.slug)}"]`);
          if (spot) spot.data = { series: item, chapters: detail.chapters || [] };
        }).catch(() => {});
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
      this.#loading = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.series;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page">
        <yukilog-page-head kicker="YukiLog — Series" title="${c.title}" lead="${c.lead}" bg="${bg}"></yukilog-page-head>

        ${this.#loading
          ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
          : this.#items.length
            ? html`
                <div class="series-list">
                  ${this.#items.map((ser) => html`<yukilog-series-spot data-slug="${ser.slug}"></yukilog-series-spot>`)}
                </div>
              `
            : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
      </main>
    `;
  }

  onRendered() {
    for (const item of this.#items) {
      const spot = this.$(`yukilog-series-spot[data-slug="${CSS.escape(item.slug)}"]`);
      if (spot) spot.data = { series: item, chapters: this.#chaptersBySlug.get(item.slug) || null };
    }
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
      <main class="inner-page">
        <a class="post-back" href="/series" data-spa>← 返回系列</a>
        <yukilog-page-head kicker="YukiLog — Series" title="${s.name}" lead="${s.description || ''}"></yukilog-page-head>

        <p class="series-toc-cap">${capText}</p>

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
      </main>
    `;
  }

  onRendered() {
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
