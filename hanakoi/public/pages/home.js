/** 公开站首页：<yukilog-page-home>
 * 沉浸式全屏首屏（背景轮换 + 焦点 + 逐字高亮 heroTitle + heroQuote + 静态 SVG 社交图标 + ENTER 引导）
 * → 个人信息带 → 左栏文章流（精选/最热/最近）+ 右栏侧边信息卡片。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate, relTime } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; }

/* 沉浸式首屏 */
.hero {
  position: relative;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--yk-space-12) var(--yk-space-5);
  overflow: hidden;
  background: var(--yk-color-sidebar-bg);
  color: var(--yk-color-ink-inverse);
}
.hero-bg {
  position: absolute;
  inset: 0;
  background-repeat: no-repeat;
  background-position: center;
  background-size: cover;
  transition: opacity 900ms var(--yk-ease-out);
}
.hero-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    rgb(16 24 34 / 36%) 0%,
    rgb(16 24 34 / 44%) 58%,
    rgb(247 248 247 / 94%) 100%
  );
}
.hero-inner {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: var(--yk-space-6);
  max-width: 780px;
}
.hero-title {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: var(--yk-text-hero);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-shadow: var(--yk-shadow-hero-text);
}
.hero-char.is-accent {
  color: var(--yk-color-secondary);
}
.quote-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--yk-space-4);
  padding: var(--yk-space-4) var(--yk-space-6);
  border: 1px solid rgb(255 255 255 / 26%);
  border-radius: var(--yk-radius-lg);
  background: rgb(16 24 34 / 38%);
  backdrop-filter: blur(12px);
}
.quote-text {
  margin: 0;
  font-size: var(--yk-text-md);
  color: rgb(244 247 250 / 95%);
}
.socials {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--yk-space-2);
}
.social-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: rgb(255 255 255 / 14%);
  color: #ffffff;
  transition: transform var(--yk-dur-fast) var(--yk-ease-out), background var(--yk-dur-fast) var(--yk-ease-out);
}
.social-link:hover {
  background: var(--yk-color-primary-strong);
  transform: translateY(-2px);
}
.enter {
  position: absolute;
  bottom: var(--yk-space-6);
  z-index: 2;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: var(--yk-color-ink-muted);
  font-family: var(--yk-font-mono);
  font-size: var(--yk-text-xs);
  letter-spacing: 0.2em;
  cursor: pointer;
}
.enter:hover { color: var(--yk-color-primary-strong); }

/* 主内容区 */
.container {
  max-width: var(--yk-container-main);
  margin: 0 auto;
  padding: var(--yk-space-10) var(--yk-space-5) var(--yk-space-16);
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-8);
}

/* 个人信息带 */
.identity {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--yk-space-5);
}
.avatar {
  width: 78px;
  height: 78px;
  border-radius: 50%;
  object-fit: cover;
  border: 2px solid var(--yk-color-surface);
  box-shadow: var(--yk-shadow-sm);
  background: var(--yk-color-surface-muted);
}
.owner-name {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: var(--yk-text-xl);
  font-weight: 700;
}
.owner-bio { margin: 4px 0 6px; color: var(--yk-color-ink-muted); font-size: var(--yk-text-sm); }
.owner-traits { font-family: var(--yk-font-mono); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); letter-spacing: 0.08em; }

/* 主舞台：文章流 + 侧栏 */
.stage {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: var(--yk-space-6);
  align-items: start;
}
.feed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  margin-bottom: var(--yk-space-4);
}
.feed-head h2 { margin: 0; font-family: var(--yk-font-serif); font-size: var(--yk-text-xl); }
.feed-list { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.art-grid {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: var(--yk-space-5);
  align-items: stretch;
}
.art-grid.no-cover { grid-template-columns: 1fr; }
.art-cover {
  width: 100%;
  height: 100%;
  min-height: 148px;
  object-fit: cover;
  border-radius: var(--yk-radius-sm);
  display: block;
}
.art-copy { display: flex; flex-direction: column; gap: var(--yk-space-2); }
.art-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.art-title { margin: 0; font-family: var(--yk-font-serif); font-size: var(--yk-text-lg); font-weight: 700; line-height: 1.45; }
.art-title a:hover { color: var(--yk-color-primary-strong); }
.art-summary { margin: 0; font-size: var(--yk-text-sm); color: var(--yk-color-ink-muted); line-height: 1.75; }
.art-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--yk-space-2); margin-top: auto; padding-top: var(--yk-space-2); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.tags { display: flex; flex-wrap: wrap; gap: 6px; }
.tag-link { color: var(--yk-color-primary-strong); }

/* 侧栏 */
.rail { display: flex; flex-direction: column; gap: var(--yk-space-4); position: sticky; top: calc(var(--yk-nav-height) + var(--yk-space-4)); }
.stats-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--yk-space-3); }
.stat-cell { padding: var(--yk-space-3); border-radius: var(--yk-radius-sm); background: var(--yk-color-surface-subtle); text-align: center; }
.stat-cell strong { display: block; font-family: var(--yk-font-mono); font-size: var(--yk-text-lg); }
.stat-cell span { font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.rail-list { display: flex; flex-direction: column; gap: var(--yk-space-2); }
.rail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--yk-color-border);
  font-size: var(--yk-text-xs);
}
.rail-item:last-child { border-bottom: 0; }
.rail-time { font-family: var(--yk-font-mono); color: var(--yk-color-ink-faint); }
.sub-form { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.sub-checks { display: flex; gap: var(--yk-space-4); }

@media (max-width: 960px) {
  .stage { grid-template-columns: 1fr; }
  .rail { position: static; }
}
@media (max-width: 640px) {
  .art-grid { grid-template-columns: 1fr; }
  .art-cover { max-height: 200px; }
}
`;

export class YukilogPageHome extends YukilogElement {
  static styles = [STYLES];

  #site = null;
  #sort = 'featured';
  #articles = [];
  #series = [];
  #dynamics = [];
  #pulse = [];
  #bgIndex = 0;
  #bgTimer = 0;
  #loading = true;
  #subEmail = '';
  #subArticles = true;
  #subDynamics = false;

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    if (value?.heroBackgrounds?.length) {
      this.#bgIndex = Math.floor(Math.random() * value.heroBackgrounds.length);
      this.#startRotation();
    }
    this.requestRender();
  }

  onConnect() {
    void this.#load();
  }

  onDisconnect() {
    clearInterval(this.#bgTimer);
  }

  #startRotation() {
    clearInterval(this.#bgTimer);
    if ((this.#site?.heroBackgrounds?.length || 0) <= 1) return;
    this.#bgTimer = setInterval(() => {
      const len = this.#site?.heroBackgrounds?.length || 1;
      this.#bgIndex = (this.#bgIndex + 1) % len;
      this.requestRender();
    }, 8000);
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const [arts, sers, dyns, pls] = await Promise.all([
        publicApi.articles({ sort: this.#sort, pageSize: 12 }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 4 }),
        publicApi.pulse(),
      ]);
      this.#articles = arts.items || [];
      this.#series = (sers.items || []).filter((s) => s.featured).slice(0, 3);
      this.#dynamics = dyns.items || [];
      this.#pulse = pls.items || [];
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  async #changeSort(nextSort) {
    this.#sort = nextSort;
    this.requestRender();
    try {
      const res = await publicApi.articles({ sort: this.#sort, pageSize: 12 });
      this.#articles = res.items || [];
      this.requestRender();
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    }
  }

  template() {
    const s = this.#site;
    const h = PUBLIC_COPY.hero;
    const idCopy = PUBLIC_COPY.identity;
    const artCopy = PUBLIC_COPY.articles;

    const heroTitle = s?.heroTitle || h.defaultTitle;
    const accentSet = new Set([...(s?.heroTitleAccent ?? h.defaultAccent)]);
    const quote = s?.heroQuote || s?.siteDescription || h.defaultQuote;
    const bg = s?.heroBackgrounds?.[this.#bgIndex] || null;
    const bgStyle = bg
      ? `background-image:url('${bg.url}');background-position:${bg.position || 'center'};background-size:${bg.size || 'cover'};`
      : '';

    return html`
      <section class="hero">
        ${bg ? html`<div class="hero-bg" style="${bgStyle}"></div>` : ''}
        <div class="hero-scrim" aria-hidden="true"></div>
        <div class="hero-inner">
          <h1 class="hero-title">
            ${[...heroTitle].map(
              (ch) => html`<span class="hero-char ${accentSet.has(ch) ? 'is-accent' : ''}">${ch}</span>`,
            )}
          </h1>
          <div class="quote-card">
            <p class="quote-text">${quote}</p>
            <nav class="socials" aria-label="社交链接">
              ${(s?.socialLinks || []).map(
                (link) => html`
                  <a class="social-link" href="${link.url}" target="${link.url.startsWith('http') ? '_blank' : '_self'}" rel="me noopener" title="${link.label}" aria-label="${link.label}">
                    <yukilog-icon name="${resolveSocialIcon(link.label)}" size="17"></yukilog-icon>
                  </a>
                `,
              )}
              <a class="social-link" href="/feed.xml" title="RSS" aria-label="RSS">
                <yukilog-icon name="rss" size="17"></yukilog-icon>
              </a>
            </nav>
          </div>
        </div>
        <a class="enter" href="#home-main" aria-label="${h.enterAria}">
          <span>${h.enter}</span>
          <yukilog-icon name="chevron-down" size="18"></yukilog-icon>
        </a>
      </section>

      <div class="container" id="home-main">
        ${s
          ? html`<yukilog-card padding="md">
              <div class="identity">
                ${s.avatarUrl ? html`<img class="avatar" src="${s.avatarUrl}" alt="${s.ownerName}">` : ''}
                <div>
                  <h2 class="owner-name">${s.ownerName}</h2>
                  <p class="owner-bio">${s.ownerBio}</p>
                  <div class="owner-traits">${idCopy.traits}</div>
                </div>
              </div>
            </yukilog-card>`
          : ''}

        <div class="stage">
          <section>
            <div class="feed-head">
              <h2>${artCopy.title}</h2>
              <yukilog-segmented value="${this.#sort}"></yukilog-segmented>
            </div>

            ${this.#loading
              ? html`<yukilog-skeleton lines="5" height="32"></yukilog-skeleton>`
              : this.#articles.length
                ? html`<div class="feed-list">
                    ${this.#articles.map(
                      (art) => html`
                        <yukilog-card padding="md" interactive>
                          <div class="art-grid ${art.coverUrl ? '' : 'no-cover'}">
                            ${art.coverUrl
                              ? html`<a href="/articles/${art.slug}" data-spa><img class="art-cover" src="${art.coverUrl}" alt="${art.title}" loading="lazy"></a>`
                              : ''}
                            <div class="art-copy">
                              <div class="art-meta">
                                ${art.category
                                  ? html`<yukilog-badge tone="primary"><a href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a></yukilog-badge>`
                                  : ''}
                                ${art.featured ? html`<yukilog-badge tone="secondary">${artCopy.featuredBadge}</yukilog-badge>` : ''}
                                <time>${formatDotDate(art.publishedAt)}</time>
                              </div>
                              <h3 class="art-title"><a href="/articles/${art.slug}" data-spa>${art.title}</a></h3>
                              ${art.summary ? html`<p class="art-summary">${art.summary}</p>` : ''}
                              <div class="art-foot">
                                <div class="tags">
                                  ${(art.tags || []).map(
                                    (t) => html`<a class="tag-link" href="/articles?tag=${t.slug}" data-spa>#${t.name}</a>`,
                                  )}
                                </div>
                                <span>${art.views} ${artCopy.viewsUnit} · ${art.likes} ${artCopy.likesUnit}</span>
                              </div>
                            </div>
                          </div>
                        </yukilog-card>
                      `,
                    )}
                  </div>`
                : html`<yukilog-empty text="${artCopy.empty}"></yukilog-empty>`}
          </section>

          <aside class="rail">
            ${s
              ? html`<yukilog-panel title="${idCopy.statsKicker}">
                  <div class="stats-grid">
                    <div class="stat-cell"><strong>${s.articleCount}</strong><span>${idCopy.statArticles}</span></div>
                    <div class="stat-cell"><strong>${s.dynamicCount}</strong><span>${idCopy.statDynamics}</span></div>
                    <div class="stat-cell"><strong>${s.friendCount}</strong><span>${idCopy.statFriends}</span></div>
                    <div class="stat-cell"><strong>${s.totalViews}</strong><span>${idCopy.statViews}</span></div>
                  </div>
                </yukilog-panel>`
              : ''}

            ${this.#series.length
              ? html`<yukilog-panel title="精选系列">
                  <yukilog-button slot="actions" size="sm" tone="ghost" href="/series" data-spa>全部</yukilog-button>
                  <div class="rail-list">
                    ${this.#series.map(
                      (ser) => html`
                        <a class="rail-item" href="/series/${ser.slug}" data-spa>
                          <strong>${ser.name}</strong>
                          <span class="rail-time">${ser.chapterCount} ${PUBLIC_COPY.series.chapterUnit}</span>
                        </a>
                      `,
                    )}
                  </div>
                </yukilog-panel>`
              : ''}

            ${this.#pulse.length
              ? html`<yukilog-panel title="${idCopy.pulseKicker}">
                  <div class="rail-list">
                    ${this.#pulse.map(
                      (item) => html`
                        <a class="rail-item" href="${item.targetUrl}" ${item.targetUrl.startsWith('http') ? 'target="_blank" rel="noopener"' : 'data-spa'}>
                          <span>${item.kind === 'friend'
                            ? idCopy.pulseFriend(item.author)
                            : item.targetTitle
                              ? idCopy.pulseCommentArticle(item.author, item.targetTitle)
                              : idCopy.pulseCommentDynamic(item.author)}</span>
                          <span class="rail-time">${relTime(item.createdAt)}</span>
                        </a>
                      `,
                    )}
                  </div>
                </yukilog-panel>`
              : ''}

            ${s?.mailEnabled
              ? html`<yukilog-panel title="${PUBLIC_COPY.subscribe.title}">
                  <form class="sub-form" id="sub-form">
                    <yukilog-input type="email" placeholder="${PUBLIC_COPY.subscribe.emailPlaceholder}" value="${this.#subEmail}" required></yukilog-input>
                    <div class="sub-checks">
                      <yukilog-checkbox label="${PUBLIC_COPY.subscribe.articles}" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                      <yukilog-checkbox label="${PUBLIC_COPY.subscribe.dynamics}" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
                    </div>
                    <yukilog-button tone="primary" size="sm" type="submit" full>${PUBLIC_COPY.subscribe.submit}</yukilog-button>
                  </form>
                </yukilog-panel>`
              : ''}
          </aside>
        </div>
      </div>
    `;
  }

  onRendered() {
    const artCopy = PUBLIC_COPY.articles;
    const seg = this.$('yukilog-segmented');
    if (seg) {
      seg.options = [
        { value: 'featured', label: artCopy.sortFeatured },
        { value: 'popular', label: artCopy.sortPopular },
        { value: 'recent', label: artCopy.sortRecent },
      ];
      seg.value = this.#sort;
      seg.addEventListener('change', (e) => void this.#changeSort(e.detail.value), { signal: this.signal });
    }

    this.$('.enter')?.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        this.$('#home-main')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      { signal: this.signal },
    );

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }

    const subForm = this.$('#sub-form');
    if (subForm) {
      subForm.querySelector('yukilog-input')?.addEventListener('input', (e) => { this.#subEmail = e.detail.value; }, { signal: this.signal });
      subForm.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      subForm.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      subForm.addEventListener(
        'submit',
        async (event) => {
          event.preventDefault();
          if (!this.#subArticles && !this.#subDynamics) {
            toast.error(PUBLIC_COPY.subscribe.selectOne);
            return;
          }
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
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-home', YukilogPageHome);
