/** 公开站系列列表（B 书立式）与系列目录页：<yukilog-page-series> & <yukilog-page-series-detail> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';
import { countReadChapters, loadSeriesRead } from '../state/series-read.js';

const STYLES = `
:host {
  display: block;
}
.inner-page {
  width: min(1180px, calc(100% - 64px));
  min-height: 100dvh;
  margin: 0 auto;
  padding: 120px 0 96px;
}
.post-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 30px;
  color: var(--yk-color-ink-muted);
  font-size: 13px;
  transition: color 250ms ease, transform 250ms ease;
}
.post-back:hover {
  color: var(--yk-color-primary-strong);
  transform: translateX(-3px);
}
.page-head {
  margin-bottom: 48px;
  padding-bottom: 32px;
  border-bottom: 1px solid var(--yk-color-border);
}
.page-head.has-bg {
  position: relative;
  overflow: hidden;
  padding: 40px 36px 36px;
  border-bottom: 0;
  border-radius: 20px;
  background-position: center;
  background-size: cover;
}
.page-head.has-bg::after {
  position: absolute;
  inset: 0;
  content: '';
  background: linear-gradient(180deg, rgb(10 14 20 / 12%) 0%, rgb(10 14 20 / 56%) 100%);
}
.page-head.has-bg > * { position: relative; z-index: 1; }
.page-head .kicker {
  margin: 0 0 14px;
  color: var(--yk-color-secondary-strong);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-transform: uppercase;
}
.page-head h1 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: clamp(36px, 5vw, 52px);
  font-weight: 700;
  line-height: 1.15;
}
.page-head .inner-lede {
  max-width: 560px;
  margin: 12px 0 0;
  color: var(--yk-color-ink-muted);
  font-size: 15px;
  line-height: 1.8;
}
.page-head.has-bg h1,
.page-head.has-bg .kicker,
.page-head.has-bg .inner-lede {
  color: #ffffff;
  text-shadow: 0 2px 0 rgb(9 13 20 / 55%), 0 6px 20px rgb(9 13 20 / 35%);
}

/* 书立式系列列表 */
.series-b-list {
  display: grid;
  gap: 20px;
}
.series-b {
  display: flex;
  overflow: hidden;
  border: 1px solid var(--yk-color-border);
  border-radius: 18px;
  background: var(--yk-color-surface);
  box-shadow: 0 2px 14px rgb(28 39 51 / 5%);
  transition: box-shadow 300ms ease, transform 300ms ease;
}
.series-b:hover {
  box-shadow: 0 8px 28px rgb(28 39 51 / 10%);
  transform: translateY(-2px);
}
.series-b-spine {
  width: 190px;
  flex-shrink: 0;
}
.series-b-spine img,
.series-b-spine-fallback {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.series-b-body {
  flex: 1;
  min-width: 0;
  padding: 22px 26px;
}
.series-b-kicker {
  color: var(--yk-color-secondary-strong);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.22em;
}
.series-b h2 {
  margin: 6px 0 4px;
  font-family: var(--yk-font-serif);
  font-size: 21px;
}
.series-b h2 a:hover { color: var(--yk-color-primary-strong); }
.series-b-sub {
  margin: 0 0 12px;
  color: var(--yk-color-ink-faint);
  font-size: 13px;
}
.chapter-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.chapter-list li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--yk-color-border);
  font-size: 14px;
}
.chapter-list li:last-child { border-bottom: 0; }
.chapter-list .no {
  min-width: 28px;
  color: var(--yk-color-primary-strong);
  font-family: var(--yk-font-mono);
  font-size: 11px;
  font-weight: 700;
}
.chapter-list .t:hover { color: var(--yk-color-primary-strong); }
.chapter-list li.read .t {
  color: var(--yk-color-ink-faint);
  text-decoration: line-through;
  text-decoration-color: var(--yk-color-border);
}
.chapter-list li.read .no::after {
  content: ' ✓';
  color: var(--yk-color-secondary-strong);
}
.chapter-list .chapter-more a {
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
}
.chapter-list .chapter-more a:hover { color: var(--yk-color-primary-strong); }
.series-b-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 14px;
}
.series-b-desc {
  min-width: 0;
  overflow: hidden;
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.series-b-enter {
  flex-shrink: 0;
  padding: 7px 16px;
  border: 1px solid var(--yk-color-primary);
  border-radius: 999px;
  color: var(--yk-color-primary-strong);
  font-size: 12.5px;
  font-weight: 600;
  transition: background 250ms ease, color 250ms ease;
}
.series-b-enter:hover {
  background: var(--yk-color-primary);
  color: #ffffff;
}

/* 系列目录页 */
.series-toc-cap {
  margin: 0 0 18px;
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
  letter-spacing: 0.14em;
}
.group-title {
  margin: 28px 0 12px;
  font-family: var(--yk-font-serif);
  font-size: 18px;
  color: var(--yk-color-primary-strong);
}
.series-toc {
  margin: 0;
  padding: 0;
  list-style: none;
}
.series-toc li + li { margin-top: 10px; }
.series-toc-row {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 15px 20px;
  border: 1px solid var(--yk-color-border);
  border-radius: 14px;
  background: var(--yk-color-surface);
  transition: border-color 250ms ease, box-shadow 250ms ease, transform 250ms ease;
}
.series-toc-row:hover {
  border-color: var(--yk-color-primary);
  box-shadow: 0 6px 20px rgb(28 39 51 / 8%);
  transform: translateY(-1px);
}
.series-toc-row .no {
  flex-shrink: 0;
  color: var(--yk-color-primary-strong);
  font-family: var(--yk-font-mono);
  font-size: 12px;
  font-weight: 700;
}
.series-toc-row.read .no::after {
  content: ' ✓';
  color: var(--yk-color-secondary-strong);
}
.series-toc-row.read .t { color: var(--yk-color-ink-faint); }
.series-toc-main { flex: 1; min-width: 0; }
.series-toc-main .t { font-size: 15.5px; font-weight: 600; font-family: var(--yk-font-serif); }
.series-toc-summary {
  display: block;
  margin-top: 3px;
  overflow: hidden;
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.series-toc-row time {
  flex-shrink: 0;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 12px;
}

@media (max-width: 720px) {
  .inner-page { width: min(100% - 40px, 1180px); padding-top: 104px; }
  .series-b { flex-direction: column; }
  .series-b-spine { width: 100%; height: 150px; }
}
`;

export class YukilogPageSeries extends YukilogElement {
  static styles = [STYLES];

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
    const readMap = loadSeriesRead();

    return html`
      <main class="inner-page">
        <header class="page-head ${bg ? 'has-bg' : ''}" style="${bg ? `background-image:url('${bg}')` : ''}">
          <p class="kicker">YukiLog — Series</p>
          <h1>${c.title}</h1>
          <p class="inner-lede">${c.lead}</p>
        </header>

        ${this.#loading
          ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
          : this.#items.length
            ? html`
                <div class="series-b-list">
                  ${this.#items.map((ser) => {
                    const chapters = this.#chaptersBySlug.get(ser.slug) || [];
                    const preview = chapters.slice(0, 3);
                    const readSlugs = readMap[ser.slug] || [];
                    const readCount = countReadChapters(readMap, ser.slug, chapters.map((ch) => ch.slug));
                    const sub = [
                      `已发布 ${ser.chapterCount} 章`,
                      readCount > 0 ? `你已读 ${readCount} 章` : '',
                      ser.latestAt ? `更新于 ${formatMonthDay(ser.latestAt)}` : '',
                    ].filter(Boolean).join(' · ');

                    return html`
                      <article class="series-b">
                        <a class="series-b-spine" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
                          ${ser.coverUrl
                            ? html`<img src="${ser.coverUrl}" alt="" loading="lazy">`
                            : html`<span class="series-b-spine-fallback" style="background:${paletteFor(ser.slug)}"></span>`}
                        </a>
                        <div class="series-b-body">
                          <span class="series-b-kicker">系列</span>
                          <h2><a href="/series/${ser.slug}" data-spa>${ser.name}</a></h2>
                          <p class="series-b-sub">${sub}</p>
                          ${preview.length
                            ? html`
                                <ul class="chapter-list">
                                  ${preview.map(
                                    (ch, idx) => html`
                                      <li class="${readSlugs.includes(ch.slug) ? 'read' : ''}">
                                        <span class="no">${String(idx + 1).padStart(2, '0')}</span>
                                        <a class="t" href="/articles/${ch.slug}" data-spa>${ch.seriesTitle || ch.title}</a>
                                      </li>
                                    `,
                                  )}
                                  ${ser.chapterCount > preview.length
                                    ? html`<li class="chapter-more"><a href="/series/${ser.slug}" data-spa>… 查看全部 ${ser.chapterCount} 章</a></li>`
                                    : ''}
                                </ul>
                              `
                            : ''}
                          <div class="series-b-foot">
                            <span class="series-b-desc">${ser.description || ''}</span>
                            <a class="series-b-enter" href="/series/${ser.slug}" data-spa>进入系列 →</a>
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
  static styles = [STYLES];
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
    const hasGroups = chapters.some((ch) => ch.chapterLabel);
    const readMap = loadSeriesRead();
    const readSlugs = readMap[s.slug] || [];
    const readCount = countReadChapters(readMap, s.slug, chapters.map((ch) => ch.slug));
    let lastGroup = null;

    return html`
      <main class="inner-page">
        <a class="post-back" href="/series" data-spa>← 返回系列</a>
        <header class="page-head">
          <p class="kicker">YukiLog — Series</p>
          <h1>${s.name}</h1>
          ${s.description ? html`<p class="inner-lede">${s.description}</p>` : ''}
        </header>

        <p class="series-toc-cap">
          共 ${chapters.length} 章${readCount > 0 ? ` · 你已读 ${readCount} 章` : ''}
        </p>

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
                      <a class="series-toc-row ${readSlugs.includes(ch.slug) ? 'read' : ''}" href="/articles/${ch.slug}" data-spa>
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
