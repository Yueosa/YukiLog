/** 公开站文章归档列表页：<yukilog-page-articles> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; max-width: var(--yk-container-main); margin: 0 auto; padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16); }
.head {
  position: relative;
  overflow: hidden;
  padding: var(--yk-space-8) var(--yk-space-6);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-lg);
  background: var(--yk-color-surface);
  margin-bottom: var(--yk-space-6);
}
.head.has-bg { color: #ffffff; background: var(--yk-color-sidebar-bg); border-color: transparent; }
.head-bg { position: absolute; inset: 0; background-size: cover; background-position: center; opacity: 0.42; }
.head-inner { position: relative; z-index: 1; display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--yk-space-4); }
.head h1 { margin: 0 0 6px; font-family: var(--yk-font-serif); font-size: var(--yk-text-2xl); }
.head p { margin: 0; font-size: var(--yk-text-sm); opacity: 0.85; }
.filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); margin-bottom: var(--yk-space-4); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.art-row { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: var(--yk-space-5); }
.art-row.no-cover { grid-template-columns: 1fr; }
.cover { width: 100%; height: 140px; object-fit: cover; border-radius: var(--yk-radius-sm); display: block; }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.title { margin: 6px 0; font-family: var(--yk-font-serif); font-size: var(--yk-text-lg); font-weight: 700; }
.title a:hover { color: var(--yk-color-primary-strong); }
.summary { margin: 0 0 8px; font-size: var(--yk-text-sm); color: var(--yk-color-ink-muted); }
.pager { display: flex; align-items: center; justify-content: center; gap: var(--yk-space-3); margin-top: var(--yk-space-8); }
@media (max-width: 640px) { .art-row { grid-template-columns: 1fr; } }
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
        pageSize: 12,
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
    if (sort) q.set('sort', sort);
    if (category) q.set('category', category);
    if (tag) q.set('tag', tag);
    if (page > 1) q.set('page', String(page));
    navigatePath(`/articles?${q}`);
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <header class="head ${bg ? 'has-bg' : ''}">
        ${bg ? html`<div class="head-bg" style="background-image:url('${bg}')"></div>` : ''}
        <div class="head-inner">
          <div>
            <h1>${c.title}</h1>
            <p>${c.lead}</p>
          </div>
          <yukilog-segmented value="${this.#sort}"></yukilog-segmented>
        </div>
      </header>

      ${this.#category || this.#tag
        ? html`<div class="filters">
            ${this.#category ? html`<yukilog-badge tone="primary">${c.filterCategory(this.#category)}</yukilog-badge>` : ''}
            ${this.#tag ? html`<yukilog-badge tone="secondary">${c.filterTag(this.#tag)}</yukilog-badge>` : ''}
            <yukilog-button size="sm" tone="ghost" data-act="clear">${c.clearFilter}</yukilog-button>
          </div>`
        : ''}

      ${this.#loading
        ? html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`
        : this.#items.length
          ? html`<div class="list">
              ${this.#items.map(
                (art) => html`
                  <yukilog-card padding="md" interactive>
                    <div class="art-row ${art.coverUrl ? '' : 'no-cover'}">
                      ${art.coverUrl
                        ? html`<a href="/articles/${art.slug}" data-spa><img class="cover" src="${art.coverUrl}" alt="${art.title}" loading="lazy"></a>`
                        : ''}
                      <div>
                        <div class="meta">
                          ${art.category ? html`<yukilog-badge tone="primary"><a href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a></yukilog-badge>` : ''}
                          <time>${formatDotDate(art.publishedAt)}</time>
                          <span>${art.views} ${c.viewsUnit} · ${art.likes} ${c.likesUnit}</span>
                        </div>
                        <h2 class="title"><a href="/articles/${art.slug}" data-spa>${art.title}</a></h2>
                        ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
                      </div>
                    </div>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

      ${this.#totalPages > 1
        ? html`<div class="pager">
            <yukilog-button size="sm" data-page="${this.#page - 1}" ${this.#page <= 1 ? 'disabled' : ''}>${COMMON_COPY.actions.prev}</yukilog-button>
            <yukilog-badge>${this.#page} / ${this.#totalPages}</yukilog-badge>
            <yukilog-button size="sm" data-page="${this.#page + 1}" ${this.#page >= this.#totalPages ? 'disabled' : ''}>${COMMON_COPY.actions.next}</yukilog-button>
          </div>`
        : ''}
    `;
  }

  onRendered() {
    const c = PUBLIC_COPY.articles;
    const seg = this.$('yukilog-segmented');
    if (seg) {
      seg.options = [
        { value: 'recent', label: c.sortRecent },
        { value: 'featured', label: c.sortFeatured },
        { value: 'popular', label: c.sortPopular },
      ];
      seg.value = this.#sort;
      seg.addEventListener('change', (e) => this.#go({ sort: e.detail.value, page: 1 }), { signal: this.signal });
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
