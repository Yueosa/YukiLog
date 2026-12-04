/** 公开站搜索页：<yukilog-page-search> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; max-width: var(--yk-container-narrow); margin: 0 auto; padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16); }
.search-form { display: flex; gap: var(--yk-space-3); margin-bottom: var(--yk-space-6); }
.search-form yukilog-input { flex: 1; }
.section { margin-bottom: var(--yk-space-8); display: flex; flex-direction: column; gap: var(--yk-space-3); }
.title { margin: 0 0 4px; font-family: var(--yk-font-serif); font-size: var(--yk-text-base); font-weight: 700; }
.summary { margin: 0; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
`;

export class YukilogPageSearch extends YukilogElement {
  static styles = [STYLES];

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
      <h1 style="margin:0 0 var(--yk-space-4);font-family:var(--yk-font-serif)">${c.title}</h1>
      <form class="search-form" id="search-form">
        <yukilog-input type="search" placeholder="${c.placeholder}" value="${this.#q}"></yukilog-input>
        <yukilog-button tone="primary" type="submit">${COMMON_COPY.actions.search}</yukilog-button>
      </form>

      ${this.#loading
        ? html`<yukilog-skeleton lines="5" height="24"></yukilog-skeleton>`
        : !this.#q.trim()
          ? html`<yukilog-empty text="${c.emptyPrompt}"></yukilog-empty>`
          : this.#result && (this.#result.articles.total || this.#result.dynamics.total)
            ? html`
                ${this.#result.articles.items.length
                  ? html`<section class="section">
                      <yukilog-badge tone="primary">${c.articlesHeading(this.#result.articles.total)}</yukilog-badge>
                      ${this.#result.articles.items.map(
                        (art) => html`
                          <yukilog-card padding="md" interactive>
                            <a href="/articles/${art.slug}" data-spa>
                              <h3 class="title">${art.title}</h3>
                              <p class="summary">${art.summary || ''} · ${formatDotDate(art.publishedAt)}</p>
                            </a>
                          </yukilog-card>
                        `,
                      )}
                    </section>`
                  : ''}
                ${this.#result.dynamics.items.length
                  ? html`<section class="section">
                      <yukilog-badge tone="secondary">${c.dynamicsHeading(this.#result.dynamics.total)}</yukilog-badge>
                      ${this.#result.dynamics.items.map(
                        (dyn) => html`
                          <yukilog-card padding="md">
                            <yukilog-prose data-s-dyn="${dyn.id}"></yukilog-prose>
                          </yukilog-card>
                        `,
                      )}
                    </section>`
                  : ''}
              `
            : html`<yukilog-empty text="${c.emptyResult}"></yukilog-empty>`}
    `;
  }

  onRendered() {
    const form = this.$('#search-form');
    form?.querySelector('yukilog-input')?.addEventListener('input', (e) => { this.#q = e.detail.value; }, { signal: this.signal });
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
