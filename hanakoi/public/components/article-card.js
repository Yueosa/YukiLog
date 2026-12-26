/** <yukilog-article-card>：独立轻白卡 + 奇偶交替 + 竖图限高 + 元信息底部贴齐 + 整卡联动 hover。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate } from '../../shared/core/format.js';
import { armCoverTransition, measureCoverOrigin } from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { publicApi } from '../api/client.js';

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
              ? html`<a class="cat" href="/articles?category=${encodeURIComponent(art.category.slug)}" data-spa>${art.category.name}</a>`
              : html`<span></span>`}
            <time>${formatDotDate(art.publishedAt)}</time>
          </div>
          <h3><a href="/articles/${art.slug}" data-spa>${art.title}</a></h3>
          ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
          <div class="foot">
            <div class="tags">
              ${(art.tags || []).map((t) => html`<a href="/articles?tag=${encodeURIComponent(t.slug)}" data-spa>#${t.name}</a>`)}
            </div>
            <div class="stats">
              <span class="stat-item"><yukilog-icon name="eye" size="13"></yukilog-icon>${art.views}</span>
              <span class="stat-item"><yukilog-icon name="heart" size="13"></yukilog-icon>${art.likes}</span>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  /** 供首页反向 Cover FLIP 查询当前卡片封面的视口位置。 */
  getCoverTarget() {
    const coverEl = this.$('.article-cover');
    if (!coverEl || !this.#article?.coverUrl) return null;
    const r = coverEl.getBoundingClientRect();
    if (r.width < 20 || r.height < 20 || r.bottom < 48 || r.top > window.innerHeight - 24) return null;
    return {
      el: coverEl,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      radius: getComputedStyle(coverEl).borderRadius || '12px',
    };
  }

  /** 供首页正向起飞 / 反向缩回时精细协调本卡文案，绝不移动整卡坐标以保证封面 0px 精准落位。 */
  playCoverLifted() {
    const cov = this.$('.article-cover');
    if (cov) cov.style.visibility = 'hidden';
    const card = this.$('.article');
    if (card && typeof card.animate === 'function') {
      card.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: 155, easing: 'ease-out', fill: 'forwards' },
      );
    }
  }

  playCopyReturn() {
    const copy = this.$('.article-copy');
    if (!copy || typeof copy.animate !== 'function') return;
    copy.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 420, delay: 110, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' },
    );
  }

  playLandedPulse() {
    const card = this.$('.article');
    if (!card || typeof card.animate !== 'function') return;
    card.animate(
      [
        { boxShadow: '0 18px 36px -16px color-mix(in srgb, var(--yk-color-primary) 42%, transparent)' },
        { boxShadow: '0 2px 10px rgb(28 39 51 / 4%)' },
      ],
      { duration: 420, easing: 'ease-out' },
    );
  }

  #armArticleCover() {
    const art = this.#article;
    if (!art?.coverUrl) return;
    const coverEl = this.$('.article-cover');
    if (!coverEl) return;
    armCoverTransition(
      measureCoverOrigin(coverEl, {
        kind: 'article',
        slug: art.slug,
        src: art.coverUrl,
      }),
    );
  }

  onRendered() {
    const artSlugPath = this.#article?.slug ? `/articles/${this.#article.slug}` : '';
    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        const href = a.getAttribute('href');
        if (artSlugPath && href === artSlugPath) {
          this.#armArticleCover();
        }
        navigatePath(href);
      }, { signal: this.signal });
    }

    const card = this.$('.article');
    if (card && this.#article?.slug) {
      const slug = this.#article.slug;
      const href = `/articles/${encodeURIComponent(slug)}`;
      let hoverTimer = 0;
      card.addEventListener('pointerenter', () => {
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => void publicApi.prefetchArticle(slug), 75);
      }, { passive: true, signal: this.signal });
      card.addEventListener('pointerleave', () => {
        clearTimeout(hoverTimer);
      }, { passive: true, signal: this.signal });
      card.addEventListener('pointerdown', () => {
        clearTimeout(hoverTimer);
        void publicApi.prefetchArticle(slug);
      }, { passive: true, signal: this.signal });
      card.addEventListener('click', (e) => {
        if (e.target.closest('a, button')) return;
        if (window.getSelection?.()?.toString().trim()) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          window.open(href, '_blank', 'noopener,noreferrer');
          return;
        }
        this.#armArticleCover();
        navigatePath(href);
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-article-card', YukilogArticleCard);
