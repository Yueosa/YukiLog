/** 公开站搜索页：<yukilog-page-search>（复用 <yukilog-page-head>，样式独立在 search.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./search.css', import.meta.url));

export class YukilogPageSearch extends YukilogElement {
  static styles = [sheet];

  #q = '';
  #result = null;
  #loading = false;

  onConnect() {
    this.#q = parseQuery().get('q') || '';
    if (this.#q.trim()) void this.#runSearch();
  }

  async #runSearch() {
    const term = this.#q.trim();
    if (!term) {
      this.#result = null;
      this.requestRender();
      return;
    }
    this.#loading = true;
    this.requestRender();
    try {
      this.#result = await publicApi.search(term, 1);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.search;
    return html`
      <main class="inner-page">
        <yukilog-page-head kicker="YukiLog — Search" title="${c.title}" center></yukilog-page-head>

        <form class="search-box" id="search-form">
          <input type="search" placeholder="${c.placeholder}" value="${this.#q}">
          <button type="submit">${COMMON_COPY.actions.search}</button>
        </form>

        ${this.#loading
          ? html`<div class="results"><yukilog-skeleton lines="5" height="24"></yukilog-skeleton></div>`
          : !this.#q.trim()
            ? html`<p class="search-hint">${c.emptyPrompt}</p>`
            : this.#result && (this.#result.articles.total || this.#result.dynamics.total)
              ? html`
                  <div class="results">
                    ${this.#result.articles.items.length
                      ? html`
                          <p class="cap">${c.articlesHeading(this.#result.articles.total)}</p>
                          ${this.#result.articles.items.map(
                            (art) => html`
                              <a class="result" href="/articles/${art.slug}" data-spa>
                                <div class="meta">
                                  ${art.category ? html`<span class="cat">${art.category.name}</span>` : ''}
                                  <time>${formatDotDate(art.publishedAt)}</time>
                                </div>
                                <h3>${art.title}</h3>
                                ${art.summary ? html`<p>${art.summary}</p>` : ''}
                              </a>
                            `,
                          )}
                        `
                      : ''}
                    ${this.#result.dynamics.items.length
                      ? html`
                          <p class="cap">${c.dynamicsHeading(this.#result.dynamics.total)}</p>
                          ${this.#result.dynamics.items.map(
                            (dyn) => html`
                              <div class="result">
                                <div class="meta"><time>${formatDotDate(dyn.createdAt)}</time></div>
                                <yukilog-prose data-s-dyn="${dyn.id}"></yukilog-prose>
                              </div>
                            `,
                          )}
                        `
                      : ''}
                  </div>
                `
              : html`<p class="search-hint">${c.emptyResult}</p>`}
      </main>
    `;
  }

  onRendered() {
    const form = this.$('#search-form');
    form?.querySelector('input')?.addEventListener('input', (e) => { this.#q = e.target.value; }, { signal: this.signal });
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      navigatePath(`/search?q=${encodeURIComponent(this.#q.trim())}`, { replace: true });
      void this.#runSearch();
    }, { signal: this.signal });

    for (const dyn of this.#result?.dynamics?.items || []) {
      const prose = this.$(`yukilog-prose[data-s-dyn="${dyn.id}"]`);
      if (prose) prose.contentHtml = dyn.contentHtml;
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

defineElement('yukilog-page-search', YukilogPageSearch);
