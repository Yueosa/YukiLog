/** 公开站首页：<yukilog-page-home>
 * - 首屏下方直入「左栏精选系列+奇偶文章卡 + 右栏全高粘性最近动态(含缩略图) & 站点脉搏(含头像)」；
 * - 独立样式在 home.css。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay, relTime, textFromHtml, truncate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const SORT_TITLES = Object.freeze({
  featured: '精选文章',
  popular: '最热文章',
  recent: '最近文章',
});

const sheet = await loadStyleSheet(new URL('./home.css', import.meta.url));

export class YukilogPageHome extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #sort = 'featured';
  #articles = [];
  #totalArticles = 0;
  #featuredSeries = null;
  #featuredChapters = null;
  #dynamics = [];
  #pulse = [];
  #loading = true;
  #subEmail = '';
  #subArticles = true;
  #subDynamics = false;

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    this.requestRender();
  }

  onConnect() {
    const sortParam = parseQuery().get('sort');
    if (sortParam && SORT_TITLES[sortParam]) this.#sort = sortParam;
    void this.#load();
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const pageSize = this.#sort === 'featured' ? 50 : 12;
      const [arts, sers, dyns, pls] = await Promise.all([
        publicApi.articles({ sort: this.#sort, pageSize }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 10 }),
        publicApi.pulse(),
      ]);
      this.#articles = arts.items || [];
      this.#totalArticles = arts.total || this.#articles.length;
      this.#featuredSeries = (sers.items || []).find((s) => s.featured) || null;
      this.#dynamics = dyns.items || [];
      this.#pulse = pls.items || [];

      if (this.#featuredSeries) {
        void publicApi.seriesDetail(this.#featuredSeries.slug).then((detail) => {
          this.#featuredChapters = detail.chapters || [];
          this.requestRender();
        }).catch(() => {});
      }
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  async #changeSort(nextSort) {
    if (nextSort === this.#sort) return;
    this.#sort = nextSort;
    window.history.replaceState(null, '', nextSort === 'featured' ? '/' : `/?sort=${nextSort}`);
    this.requestRender();
    try {
      const res = await publicApi.articles({ sort: this.#sort, pageSize: this.#sort === 'featured' ? 50 : 12 });
      this.#articles = res.items || [];
      this.#totalArticles = res.total || this.#articles.length;
      this.requestRender();
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    }
  }

  #visibleArticles() {
    let list = this.#articles;
    if (this.#sort === 'featured' && this.#featuredChapters?.length) {
      const slugSet = new Set(this.#featuredChapters.map((c) => c.slug));
      list = list.filter((a) => !slugSet.has(a.slug));
    }
    return list.slice(0, 8);
  }

  template() {
    const s = this.#site;
    const idCopy = PUBLIC_COPY.identity;
    const artCopy = PUBLIC_COPY.articles;
    const feedItems = this.#visibleArticles();
    const showSpot = this.#sort === 'featured' && Boolean(this.#featuredSeries);

    return html`
      <yukilog-hero></yukilog-hero>

      <div class="grid-feed-rail" id="home-main">
        <main>
          <header class="masthead-minimal">
            <p class="kicker">01</p>
            <h2>${SORT_TITLES[this.#sort] || SORT_TITLES.featured}</h2>
            <div class="sort-tabs" role="group" aria-label="文章排序">
              ${[
                ['featured', artCopy.sortFeatured],
                ['popular', artCopy.sortPopular],
                ['recent', artCopy.sortRecent],
              ].map(
                ([val, label]) => html`
                  <button type="button" data-sort="${val}" aria-pressed="${this.#sort === val ? 'true' : 'false'}">${label}</button>
                `,
              )}
            </div>
          </header>

          ${showSpot ? html`<div class="spot-wrap"><yukilog-series-spot></yukilog-series-spot></div>` : ''}

          ${this.#loading
            ? html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`
            : feedItems.length
              ? html`
                  <div class="feed-list">
                    ${feedItems.map((art) => html`<yukilog-article-card data-slug="${art.slug}"></yukilog-article-card>`)}
                  </div>
                  ${this.#totalArticles > feedItems.length
                    ? html`<a class="feed-more" href="/articles" data-spa>${idCopy.allArticles} →</a>`
                    : ''}
                `
              : html`<yukilog-empty text="${artCopy.empty}"></yukilog-empty>`}
        </main>

        <aside class="rail">
          <section class="rail-panel rail-panel-dynamics">
            <header class="rail-panel-head">
              <h3 class="panel-title"><span class="panel-dot" aria-hidden="true"></span>${idCopy.recentDynamicsKicker}</h3>
              <a class="strip-more" href="/dynamics" data-spa>${idCopy.allDynamics}</a>
            </header>
            <div class="rail-scroll">
              ${this.#dynamics.length
                ? this.#dynamics.map((dyn) => {
                    const thumbs = (dyn.mediaCardUrls?.length ? dyn.mediaCardUrls : dyn.mediaUrls) || [];
                    const shown = thumbs.slice(0, 3);
                    const overflow = thumbs.length - shown.length;
                    return html`
                      <a class="dyn-card" href="/dynamics#dynamic-${dyn.id}" data-spa>
                        <div class="dyn-head">
                          <time>${formatMonthDay(dyn.createdAt)}</time>
                          ${dyn.mood ? html`<span class="dyn-mood">${dyn.mood}</span>` : ''}
                        </div>
                        <p class="dyn-text">${truncate(textFromHtml(dyn.contentHtml), 76)}</p>
                        ${shown.length
                          ? html`
                              <div class="dyn-thumbs">
                                ${shown.map((url, idx) => html`
                                  <span class="dyn-thumb">
                                    <img src="${url}" alt="" loading="lazy">
                                    ${idx === shown.length - 1 && overflow > 0
                                      ? html`<span class="dyn-thumb-more">+${overflow}</span>`
                                      : ''}
                                  </span>
                                `)}
                              </div>
                            `
                          : ''}
                      </a>
                    `;
                  })
                : html`<yukilog-empty text="${PUBLIC_COPY.dynamics.empty}"></yukilog-empty>`}
            </div>
          </section>

          <section class="rail-panel rail-panel-pulse">
            <header class="rail-panel-head">
              <h3 class="panel-title"><span class="panel-dot" aria-hidden="true"></span>${idCopy.pulseKicker}</h3>
            </header>
            <div class="rail-scroll">
              ${this.#pulse.length
                ? this.#pulse.map(
                    (item) => html`
                      <a
                        class="pulse-row"
                        href="${item.targetUrl}"
                        ${/^https?:/.test(item.targetUrl) ? 'target="_blank" rel="noopener noreferrer"' : 'data-spa'}
                      >
                        <span class="pulse-avatar" style="background:${paletteFor(item.author)}">
                          ${item.author.slice(0, 1)}
                          ${item.avatarUrl ? html`<img src="${item.avatarUrl}" alt="" loading="lazy" data-fallback-img>` : ''}
                        </span>
                        <div class="pulse-body">
                          <div class="pulse-meta">
                            <span class="pulse-tag is-${item.kind}">${item.kind === 'comment' ? '评论' : '友链'}</span>
                            <time>${relTime(item.createdAt)}</time>
                          </div>
                          <span class="pulse-text">
                            ${item.kind === 'comment'
                              ? html`<strong>${item.author}</strong> 评论了${item.targetTitle ? html`《${item.targetTitle}》` : '一条动态'}`
                              : html`<strong>${item.author}</strong> 加入了友链`}
                          </span>
                        </div>
                      </a>
                    `,
                  )
                : html`<yukilog-empty text="还没有新动静。"></yukilog-empty>`}
            </div>
          </section>

          ${s?.mailEnabled
            ? html`
                <section class="rail-sub">
                  <form class="sub-form" id="sub-form">
                    <input type="email" placeholder="${PUBLIC_COPY.subscribe.emailPlaceholder}" value="${this.#subEmail}" required>
                    <div class="sub-row">
                      <div class="sub-checks">
                        <yukilog-checkbox label="${PUBLIC_COPY.subscribe.articles}" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                        <yukilog-checkbox label="${PUBLIC_COPY.subscribe.dynamics}" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
                      </div>
                      <button class="sub-submit" type="submit">${PUBLIC_COPY.subscribe.submit}</button>
                    </div>
                  </form>
                </section>
              `
            : ''}
        </aside>
      </div>
    `;
  }

  onRendered() {
    const hero = this.$('yukilog-hero');
    if (hero && this.#site) hero.site = this.#site;

    const spot = this.$('yukilog-series-spot');
    if (spot && this.#featuredSeries) {
      spot.data = { series: this.#featuredSeries, chapters: this.#featuredChapters };
    }

    const showSpot = this.#sort === 'featured' && Boolean(this.#featuredSeries);
    const feedItems = this.#visibleArticles();
    const cards = this.$$('yukilog-article-card');
    cards.forEach((card, index) => {
      const article = feedItems[index];
      if (article) {
        card.data = { article, reversed: showSpot ? index % 2 === 0 : index % 2 === 1 };
      }
    });

    for (const img of this.$$('img[data-fallback-img]')) {
      img.addEventListener('error', () => { img.remove(); }, { once: true, signal: this.signal });
    }

    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => void this.#changeSort(btn.dataset.sort), { signal: this.signal });
    }
    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }

    const subForm = this.$('#sub-form');
    if (subForm) {
      subForm.querySelector('input[type="email"]')?.addEventListener('input', (e) => { this.#subEmail = e.target.value; }, { signal: this.signal });
      subForm.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      subForm.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      subForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!this.#subArticles && !this.#subDynamics) return toast.error(PUBLIC_COPY.subscribe.selectOne);
        try {
          await publicApi.subscribe({
            email: this.#subEmail.trim(),
            subscribe_articles: this.#subArticles,
            subscribe_dynamics: this.#subDynamics,
          });
          this.#subEmail = '';
          toast.success(PUBLIC_COPY.subscribe.submitted);
          this.requestRender();
        } catch (err) {
          toast.error(err?.message || COMMON_COPY.status.unknownError);
        }
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-home', YukilogPageHome);
