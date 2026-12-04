/** 公开站搜索页：<yukilog-page-search>
 * 还原原版居中白色大胶囊搜索框 + 优雅结果列表。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; }
.inner-page {
  width: min(1180px, calc(100% - 64px));
  min-height: 100dvh;
  margin: 0 auto;
  padding: 120px 0 96px;
}
.page-head {
  text-align: center;
  margin-bottom: 44px;
}
.page-head .kicker {
  margin: 0 0 14px;
  color: var(--yk-color-secondary-strong);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-transform: uppercase;
}
.page-head h1 { margin: 0; font-family: var(--yk-font-serif); font-size: clamp(36px, 5vw, 52px); font-weight: 700; }

.search-box {
  display: flex;
  width: min(680px, 100%);
  align-items: center;
  gap: 12px;
  margin: 0 auto;
  padding: 6px 8px 6px 26px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: var(--yk-color-surface);
  transition: border-color 300ms ease, box-shadow 300ms ease;
}
.search-box:focus-within {
  border-color: var(--yk-color-primary);
  box-shadow: 0 12px 32px -12px rgb(74 147 194 / 40%);
}
.search-box input {
  min-width: 0;
  flex: 1;
  padding: 12px 0;
  border: 0;
  outline: 0;
  background: none;
  color: var(--yk-color-ink);
  font-family: var(--yk-font-serif);
  font-size: 17px;
}
.search-box input::placeholder { color: var(--yk-color-ink-faint); }
.search-box button {
  padding: 11px 22px;
  border: 0;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 13px;
  letter-spacing: 0.1em;
  transition: background 250ms ease;
}
.search-box button:hover { background: var(--yk-color-primary-strong); }
.search-hint {
  margin: 16px 0 0;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 11.5px;
  letter-spacing: 0.14em;
  text-align: center;
}

.results {
  max-width: 760px;
  margin: 52px auto 0;
}
.results .cap {
  margin: 28px 0 8px;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 12px;
  letter-spacing: 0.18em;
}
.result {
  display: block;
  padding: 22px 4px;
  border-bottom: 1px solid var(--yk-color-border);
  transition: translate 300ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
.result:hover { translate: 6px 0; }
.result .meta { display: flex; gap: 12px; margin-bottom: 6px; color: var(--yk-color-ink-faint); font-size: 12px; }
.result .meta .cat { color: var(--yk-color-primary-strong); font-weight: 600; }
.result h3 { margin: 0; font-family: var(--yk-font-serif); font-size: 20px; font-weight: 700; }
.result p { margin: 6px 0 0; color: var(--yk-color-ink-muted); font-size: 14px; line-height: 1.85; }

@media (max-width: 760px) {
  .inner-page { width: min(100% - 40px, 1180px); padding-top: 104px; }
}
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
      <main class="inner-page">
        <header class="page-head">
          <p class="kicker">YukiLog — Search</p>
          <h1>${c.title}</h1>
        </header>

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
