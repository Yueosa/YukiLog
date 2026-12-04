/** 公开站系列列表（B 书立式）与系列目录页（去除本地阅读追踪，统一「章 / 篇」层次语义）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./series.css', import.meta.url));

function formatSeriesMeta(ser, chapters) {
  const articles = chapters?.length ?? ser.articleCount ?? ser.chapterCount ?? 0;
  const groups = ser.chapterGroupCount ?? 0;
  const parts = [];
  if (groups > 0) parts.push(`${groups} 章`);
  parts.push(`共 ${articles} 篇`);
  if (ser.latestAt) parts.push(`更新于 ${formatMonthDay(ser.latestAt)}`);
  return parts.join(' · ');
}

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
          this.requestRender();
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
                <div class="series-b-list">
                  ${this.#items.map((ser) => {
                    const chapters = this.#chaptersBySlug.get(ser.slug) || [];
                    const preview = chapters.slice(0, 3);
                    const totalArticles = ser.articleCount ?? ser.chapterCount ?? chapters.length;
                    const sub = formatSeriesMeta(ser, chapters.length ? chapters : null);

                    return html`
                      <article class="series-b">
                        <a class="series-b-spine" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
                          ${ser.coverUrl
                            ? html`<img src="${ser.coverUrl}" alt="" loading="lazy">`
                            : html`<span class="series-b-spine-fallback" style="background:${paletteFor(ser.slug)}"></span>`}
                        </a>
                        <div class="series-b-body">
                          <span class="series-b-kicker">连载系列</span>
                          <h2><a href="/series/${ser.slug}" data-spa>${ser.name}</a></h2>
                          <p class="series-b-sub">${sub}</p>
                          ${preview.length
                            ? html`
                                <ul class="chapter-list">
                                  ${preview.map(
                                    (ch, idx) => html`
                                      <li>
                                        <span class="no">${String(idx + 1).padStart(2, '0')}</span>
                                        <a class="t" href="/articles/${ch.slug}" data-spa>${ch.seriesTitle || ch.title}</a>
                                      </li>
                                    `,
                                  )}
                                  ${totalArticles > preview.length
                                    ? html`<li class="chapter-more"><a href="/series/${ser.slug}" data-spa>… 查看全部 ${totalArticles} 篇</a></li>`
                                    : ''}
                                </ul>
                              `
                            : ''}
                          <div class="series-b-foot">
                            <span class="series-b-desc">${ser.description || ''}</span>
                            <a class="series-b-enter" href="/series/${ser.slug}" data-spa>去阅读 →</a>
                          </div>
                        </div>
                      </article>
                    `;
                  })}
                </div>
              `
            : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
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
