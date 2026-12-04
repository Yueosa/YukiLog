/** 公开站文章归档页：<yukilog-page-articles>
 * 还原原版夜航按年份分组极简归档行 + 刊头背景图 + 筛选药丸 + 分页器。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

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
.page-head {
  margin-bottom: 52px;
  padding-bottom: 36px;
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
.page-head.has-bg > * {
  position: relative;
  z-index: 1;
}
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
  font-size: clamp(38px, 5vw, 54px);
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
.head-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 36px;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.filter-chip {
  padding: 6px 15px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  color: var(--yk-color-ink-muted);
  font-size: 12.5px;
  background: var(--yk-color-surface);
  transition: color 200ms ease, border-color 200ms ease;
}
.filter-chip.on {
  border-color: var(--yk-color-ink);
  background: var(--yk-color-ink);
  color: #ffffff;
}
.filter-clear {
  border: 0;
  background: none;
  color: var(--yk-color-primary-strong);
  font-size: 12.5px;
  padding: 6px 8px;
}
.sort-tabs {
  display: flex;
  gap: 6px;
  padding: 4px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  margin-left: auto;
}
.sort-tabs button {
  padding: 6px 16px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--yk-color-ink-muted);
  font-size: 12.5px;
  transition: color 250ms ease, background 250ms ease;
}
.sort-tabs button[aria-pressed='true'] {
  background: var(--yk-color-ink);
  color: #ffffff;
}

/* 按年份分组归档行 */
.archive-year {
  margin-bottom: 44px;
}
.archive-year > h2 {
  display: flex;
  align-items: baseline;
  gap: 14px;
  margin: 0 0 6px;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-serif);
  font-size: 26px;
}
.archive-year > h2 span {
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.2em;
}
.archive-row {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) auto;
  gap: 22px;
  align-items: baseline;
  padding: 19px 4px;
  border-bottom: 1px solid var(--yk-color-border);
  transition: translate 300ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
.archive-row:hover {
  translate: 8px 0;
}
.archive-row time {
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 12px;
}
.archive-row h3 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: 19.5px;
  font-weight: 700;
  line-height: 1.5;
}
.archive-row h3 span {
  background-image: linear-gradient(currentColor, currentColor);
  background-repeat: no-repeat;
  background-size: 0 1.5px;
  background-position: 0 97%;
  transition: background-size 400ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
.archive-row:hover h3 span {
  background-size: 100% 1.5px;
}
.archive-row .summary {
  margin: 4px 0 0;
  color: var(--yk-color-ink-muted);
  font-size: 13.5px;
  line-height: 1.7;
}
.archive-row .meta {
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--yk-color-ink-faint);
  font-size: 12px;
  white-space: nowrap;
}
.archive-row .cat {
  font-weight: 600;
}
.archive-row:nth-child(odd) .cat { color: var(--yk-color-primary-strong); }
.archive-row:nth-child(even) .cat { color: var(--yk-color-secondary-strong); }

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 52px;
}
.pager button {
  padding: 7px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: var(--yk-color-surface);
  color: var(--yk-color-ink-muted);
  font-size: 12.5px;
  transition: border-color 200ms ease, color 200ms ease;
}
.pager button:hover:not(:disabled) {
  border-color: var(--yk-color-primary);
  color: var(--yk-color-primary-strong);
}
.pager button.cur {
  border-color: var(--yk-color-ink);
  background: var(--yk-color-ink);
  color: #ffffff;
}
.pager button:disabled {
  opacity: 0.4;
  cursor: default;
}

@media (max-width: 760px) {
  .inner-page {
    width: min(100% - 40px, 1180px);
    padding-top: 104px;
  }
  .archive-row {
    grid-template-columns: 60px minmax(0, 1fr);
    gap: 12px;
  }
  .archive-row .meta {
    display: none;
  }
}
`;

export class YukilogPageArticles extends YukilogElement {
  static styles = [STYLES];

  #site = null;
  #items = [];
  #page = 1;
  #totalPages = 1;
  #sort = 'recent';
  #category = '';
  #tag = '';
  #loading = true;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    this.#readQueryAndLoad();
    window.addEventListener('yukilog:navigate', () => this.#readQueryAndLoad(), { signal: this.signal });
  }

  #readQueryAndLoad() {
    const q = parseQuery();
    this.#sort = q.get('sort') || 'recent';
    this.#category = q.get('category') || '';
    this.#tag = q.get('tag') || '';
    this.#page = Math.max(1, Number(q.get('page')) || 1);
    void this.#load();
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const res = await publicApi.articles({
        sort: this.#sort,
        category: this.#category,
        tag: this.#tag,
        page: this.#page,
        pageSize: 20,
      });
      this.#items = res.items || [];
      this.#totalPages = Math.max(1, res.totalPages || 1);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  #go(patch) {
    const q = new URLSearchParams();
    const sort = patch.sort ?? this.#sort;
    const category = patch.category !== undefined ? patch.category : this.#category;
    const tag = patch.tag !== undefined ? patch.tag : this.#tag;
    const page = patch.page ?? 1;
    if (sort && sort !== 'recent') q.set('sort', sort);
    if (category) q.set('category', category);
    if (tag) q.set('tag', tag);
    if (page > 1) q.set('page', String(page));
    const qs = q.toString();
    navigatePath(`/articles${qs ? `?${qs}` : ''}`);
  }

  #groupByYear(items) {
    if (this.#sort !== 'recent') return [[null, items]];
    const map = new Map();
    for (const item of items) {
      const year = item.publishedAt ? new Date(item.publishedAt).getFullYear() : '';
      const key = year || '其他';
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()];
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const bg = this.#site?.mastheadUrl || '';
    const groups = this.#groupByYear(this.#items);

    return html`
      <main class="inner-page">
        <header class="page-head ${bg ? 'has-bg' : ''}" style="${bg ? `background-image:url('${bg}')` : ''}">
          <p class="kicker">YukiLog — Archive</p>
          <h1>${c.title}</h1>
          <p class="inner-lede">${c.lead}</p>
        </header>

        <div class="head-bar">
          ${this.#category || this.#tag
            ? html`
                <div class="filters">
                  ${this.#category ? html`<span class="filter-chip on">${c.filterCategory(this.#category)}</span>` : ''}
                  ${this.#tag ? html`<span class="filter-chip on">${c.filterTag(this.#tag)}</span>` : ''}
                  <button class="filter-clear" type="button" data-act="clear">${c.clearFilter}</button>
                </div>
              `
            : ''}
          <div class="sort-tabs" role="group" aria-label="排序方式">
            ${[
              ['recent', c.sortRecent],
              ['featured', c.sortFeatured],
              ['popular', c.sortPopular],
            ].map(
              ([val, label]) => html`
                <button type="button" data-sort="${val}" aria-pressed="${this.#sort === val ? 'true' : 'false'}">${label}</button>
              `,
            )}
          </div>
        </div>

        ${this.#loading
          ? html`<yukilog-skeleton lines="8" height="28"></yukilog-skeleton>`
          : this.#items.length
            ? groups.map(
                ([year, rows]) => html`
                  <section class="archive-year">
                    ${year ? html`<h2>${year}<span>${rows.length} 篇</span></h2>` : ''}
                    ${rows.map(
                      (art) => html`
                        <a class="archive-row" href="/articles/${art.slug}" data-spa>
                          <time>${formatMonthDay(art.publishedAt)}</time>
                          <div>
                            <h3><span>${art.title}</span></h3>
                            ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
                          </div>
                          <div class="meta">
                            ${art.category ? html`<span class="cat">${art.category.name}</span>` : ''}
                            <span>${art.views} ${c.viewsUnit}</span>
                          </div>
                        </a>
                      `,
                    )}
                  </section>
                `,
              )
            : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

        ${this.#totalPages > 1
          ? html`
              <nav class="pager" aria-label="分页">
                <button type="button" data-page="${this.#page - 1}" ${this.#page <= 1 ? 'disabled' : ''}>← ${COMMON_COPY.actions.prev}</button>
                ${Array.from({ length: this.#totalPages }, (_, i) => i + 1).map(
                  (p) => html`<button type="button" class="${p === this.#page ? 'cur' : ''}" data-page="${p}">${p}</button>`,
                )}
                <button type="button" data-page="${this.#page + 1}" ${this.#page >= this.#totalPages ? 'disabled' : ''}>${COMMON_COPY.actions.next} →</button>
              </nav>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => this.#go({ sort: btn.dataset.sort, page: 1 }), { signal: this.signal });
    }
    this.$('[data-act="clear"]')?.addEventListener('click', () => this.#go({ category: '', tag: '', page: 1 }), { signal: this.signal });
    for (const btn of this.$$('[data-page]')) {
      btn.addEventListener('click', () => this.#go({ page: Number(btn.dataset.page) }), { signal: this.signal });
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

defineElement('yukilog-page-articles', YukilogPageArticles);
