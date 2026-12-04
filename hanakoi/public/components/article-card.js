/** <yukilog-article-card>：首页奇偶交替杂志式文章展示组件。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./article-card.css', import.meta.url));

export class YukilogArticleCard extends YukilogElement {
  static styles = [sheet];

  #article = null;
  #reversed = false;

  set data({ article, reversed = false }) {
    this.#article = article;
    this.#reversed = Boolean(reversed);
    this.requestRender();
  }

  template() {
    const art = this.#article;
    if (!art) return '';
    const artCopy = PUBLIC_COPY.articles;
    const cls = `article${this.#reversed ? ' is-reversed' : ''}${art.coverUrl ? '' : ' no-cover'}`;

    return html`
      <article class="${cls}">
        ${art.coverUrl
          ? html`
              <a class="article-cover" href="/articles/${art.slug}" data-spa aria-label="${art.title}">
                <yukilog-cover src="${art.coverUrl}" alt="${art.title}" seed="${art.slug}" adaptive-ratio></yukilog-cover>
              </a>
            `
          : ''}
        <div class="article-copy">
          <div class="meta">
            ${art.category
              ? html`<a class="cat" href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a>`
              : ''}
            <time>${formatDotDate(art.publishedAt)}</time>
          </div>
          <h3><a href="/articles/${art.slug}" data-spa>${art.title}</a></h3>
          ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
          <div class="foot">
            <div class="tags">
              ${(art.tags || []).map((t) => html`<a href="/articles?tag=${t.slug}" data-spa>#${t.name}</a>`)}
            </div>
            <span>${art.views} ${artCopy.viewsUnit}</span>
            <span>${art.likes} ${artCopy.likesUnit}</span>
          </div>
        </div>
      </article>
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

defineElement('yukilog-article-card', YukilogArticleCard);
