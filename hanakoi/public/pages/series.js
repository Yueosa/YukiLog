/** 公开站系列列表与系列详情页：<yukilog-page-series> & <yukilog-page-series-detail> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; max-width: var(--yk-container-main); margin: 0 auto; padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16); }
.head { margin-bottom: var(--yk-space-6); }
.head h1 { margin: var(--yk-space-2) 0 6px; font-family: var(--yk-font-serif); font-size: var(--yk-text-2xl); }
.head p { margin: 0; color: var(--yk-color-ink-muted); font-size: var(--yk-text-sm); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: var(--yk-space-5); }
.cover { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--yk-radius-sm); display: block; margin-bottom: var(--yk-space-3); }
.name { margin: 0 0 6px; font-family: var(--yk-font-serif); font-size: var(--yk-text-lg); font-weight: 700; }
.desc { margin: 0 0 var(--yk-space-3); font-size: var(--yk-text-sm); color: var(--yk-color-ink-muted); }
.foot { display: flex; align-items: center; justify-content: space-between; font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.group-title { margin: var(--yk-space-6) 0 var(--yk-space-3); font-family: var(--yk-font-serif); font-size: var(--yk-text-lg); color: var(--yk-color-primary-strong); }
.chapter-list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.ch-row { display: flex; align-items: center; justify-content: space-between; gap: var(--yk-space-4); }
.ch-title { font-family: var(--yk-font-serif); font-weight: 700; font-size: var(--yk-text-base); }
.ch-summary { margin: 4px 0 0; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
`;

export class YukilogPageSeries extends YukilogElement {
  static styles = [STYLES];

  #items = [];
  #loading = true;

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
    return html`
      <header class="head">
        <h1>${c.title}</h1>
        <p>${c.lead}</p>
      </header>
      ${this.#loading
        ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
        : this.#items.length
          ? html`<div class="grid">
              ${this.#items.map(
                (item) => html`
                  <yukilog-card padding="md" interactive>
                    <a href="/series/${item.slug}" data-spa>
                      ${item.coverUrl ? html`<img class="cover" src="${item.coverUrl}" alt="${item.name}" loading="lazy">` : ''}
                      <h2 class="name">${item.name}</h2>
                      ${item.description ? html`<p class="desc">${item.description}</p>` : ''}
                      <div class="foot">
                        <yukilog-badge tone="${item.featured ? 'secondary' : 'primary'}">${item.chapterCount} ${c.chapterUnit}</yukilog-badge>
                        ${item.latestAt ? html`<time>${formatDotDate(item.latestAt)}</time>` : ''}
                      </div>
                    </a>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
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
    if (this.#loading) return html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`;
    const s = this.#series;
    if (!s) return html`<yukilog-empty text="${c.empty}"></yukilog-empty>`;

    const chapters = s.chapters || [];
    const hasGroups = chapters.some((ch) => ch.chapterLabel);

    let lastGroup = null;
    return html`
      <header class="head">
        <yukilog-button size="sm" tone="ghost" href="/series" data-spa>
          <yukilog-icon name="chevron-left" size="14"></yukilog-icon>${c.backToList}
        </yukilog-button>
        <h1>${s.name}</h1>
        ${s.description ? html`<p>${s.description}</p>` : ''}
      </header>

      ${chapters.length
        ? html`<div class="chapter-list">
            ${chapters.map((ch, idx) => {
              const group = ch.chapterLabel || c.unassignedGroup;
              const groupHeader =
                hasGroups && group !== lastGroup
                  ? ((lastGroup = group), html`<h2 class="group-title">${group}</h2>`)
                  : '';
              const badge = ch.sectionNumber ? c.sectionLabel(ch.sectionNumber) : c.orderLabel(idx + 1);
              return html`
                ${groupHeader}
                <yukilog-card padding="md" interactive>
                  <a class="ch-row" href="/articles/${ch.slug}" data-spa>
                    <div>
                      <div class="ch-title">${ch.seriesTitle || ch.title}</div>
                      ${ch.summary ? html`<p class="ch-summary">${ch.summary}</p>` : ''}
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;flex:none">
                      <yukilog-badge tone="primary">${badge}</yukilog-badge>
                      <time style="font-size:var(--yk-text-xs);color:var(--yk-color-ink-faint)">${formatDotDate(ch.publishedAt)}</time>
                    </div>
                  </a>
                </yukilog-card>
              `;
            })}
          </div>`
        : html`<yukilog-empty text="${c.emptyChapters}"></yukilog-empty>`}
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
