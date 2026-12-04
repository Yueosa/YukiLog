/** 公开站文章归档页：<yukilog-page-articles>（复用 <yukilog-page-head>，样式独立在 articles.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./articles.css', import.meta.url));

export class YukilogPageArticles extends YukilogElement {
  static styles = [sheet];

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
        <yukilog-page-head kicker="YukiLog — Archive" title="${c.title}" lead="${c.lead}" bg="${bg}"></yukilog-page-head>

        <div class="head-bar">
          ${this.#category || this.#tag
            ? html`
                <div class="filters">
                  ${this.#category ? html`<span class="filter-chip">${c.filterCategory(this.#category)}</span>` : ''}
                  ${this.#tag ? html`<span class="filter-chip">${c.filterTag(this.#tag)}</span>` : ''}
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
