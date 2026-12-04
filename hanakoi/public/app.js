/** 公开站互动版入口外壳：<yukilog-app>（顶栏导航 + History 路由分发 + 页脚 + 全局灯箱与 Toast） */

import '../shared/components/index.js';
import './pages/home.js';
import './pages/articles.js';
import './pages/article-detail.js';
import './pages/series.js';
import './pages/dynamics.js';
import './pages/friends.js';
import './pages/search.js';

import { YukilogElement, defineElement } from '../shared/core/element.js';
import { html } from '../shared/core/html.js';
import { navigatePath } from '../shared/core/router.js';
import { PUBLIC_COPY } from '../shared/copy/public.js';
import { COMMON_COPY } from '../shared/copy/common.js';
import { publicApi } from './api/client.js';

const NAV = Object.freeze([
  { key: 'home', label: PUBLIC_COPY.nav.home, href: '/', icon: 'home' },
  { key: 'articles', label: PUBLIC_COPY.nav.articles, href: '/articles', icon: 'article' },
  { key: 'series', label: PUBLIC_COPY.nav.series, href: '/series', icon: 'series' },
  { key: 'dynamics', label: PUBLIC_COPY.nav.dynamics, href: '/dynamics', icon: 'dynamic' },
  { key: 'friends', label: PUBLIC_COPY.nav.friends, href: '/friends', icon: 'link' },
]);

function matchRoute(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { name: 'home' };
  if (path === '/articles') return { name: 'articles' };
  if (path.startsWith('/articles/')) return { name: 'article', slug: decodeURIComponent(path.slice('/articles/'.length)) };
  if (path === '/series') return { name: 'series' };
  if (path.startsWith('/series/')) return { name: 'series-detail', slug: decodeURIComponent(path.slice('/series/'.length)) };
  if (path === '/dynamics') return { name: 'dynamics' };
  if (path === '/friends') return { name: 'friends' };
  if (path === '/search') return { name: 'search' };
  return { name: 'home' };
}

const STYLES = `
:host {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
}
.nav {
  position: sticky;
  top: 0;
  z-index: var(--yk-z-nav);
  height: var(--yk-nav-height);
  border-bottom: 1px solid var(--yk-color-border);
  background: var(--yk-color-surface-glass);
  backdrop-filter: blur(14px);
}
.nav.is-home-overlay {
  position: fixed;
  left: 0;
  right: 0;
  border-bottom-color: transparent;
  background: linear-gradient(to bottom, rgb(16 24 34 / 42%), transparent);
  backdrop-filter: none;
  color: #ffffff;
}
.nav-inner {
  max-width: var(--yk-container-main);
  height: 100%;
  margin: 0 auto;
  padding: 0 var(--yk-space-5);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-4);
}
.brand {
  font-family: var(--yk-font-serif);
  font-size: var(--yk-text-lg);
  font-weight: 700;
  letter-spacing: 0.02em;
}
.links {
  display: flex;
  align-items: center;
  gap: var(--yk-space-1);
}
.links a {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: var(--yk-radius-pill);
  font-size: var(--yk-text-sm);
  font-weight: 500;
  transition: background var(--yk-dur-fast) var(--yk-ease-out), color var(--yk-dur-fast) var(--yk-ease-out);
}
.links a:hover { background: color-mix(in srgb, var(--yk-color-primary) 16%, transparent); }
.links a[aria-current='page'] {
  background: var(--yk-color-primary-soft);
  color: var(--yk-color-primary-strong);
  font-weight: 700;
}
.nav.is-home-overlay .links a[aria-current='page'] {
  background: rgb(255 255 255 / 20%);
  color: #ffffff;
}
.actions { display: flex; align-items: center; gap: var(--yk-space-2); }
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  transition: background var(--yk-dur-fast) var(--yk-ease-out);
}
.icon-btn:hover { background: color-mix(in srgb, var(--yk-color-primary) 18%, transparent); }
.content { flex: 1; }
.footer {
  border-top: 1px solid var(--yk-color-border);
  background: var(--yk-color-surface);
  padding: var(--yk-space-5);
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
}
.footer-inner {
  max-width: var(--yk-container-main);
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
}
.footer-links { display: flex; gap: var(--yk-space-4); }
.footer-links a:hover { color: var(--yk-color-primary-strong); }
@media (max-width: 680px) {
  .links a span { display: none; }
}
`;

export class YukilogApp extends YukilogElement {
  static styles = [STYLES];

  #site = null;
  #route = matchRoute(window.location.pathname);
  #atHeroTop = true;

  onConnect() {
    const onRoute = () => {
      this.#route = matchRoute(window.location.pathname);
      window.scrollTo({ top: 0, behavior: 'instant' });
      this.#syncScrollState();
      this.requestRender();
    };
    window.addEventListener('popstate', onRoute, { signal: this.signal });
    window.addEventListener('yukilog:navigate', onRoute, { signal: this.signal });
    window.addEventListener('scroll', this.#syncScrollState, { passive: true, signal: this.signal });

    void publicApi.site().then((data) => {
      this.#site = data;
      document.title = data.siteTitle || COMMON_COPY.brand;
      this.requestRender();
    });
  }

  #syncScrollState = () => {
    const next = this.#route.name === 'home' && window.scrollY < window.innerHeight * 0.65;
    if (next !== this.#atHeroTop) {
      this.#atHeroTop = next;
      this.$('.nav')?.classList.toggle('is-home-overlay', next);
    }
  };

  #activeNavKey() {
    if (this.#route.name === 'article') return 'articles';
    if (this.#route.name === 'series-detail') return 'series';
    return this.#route.name;
  }

  #ssrHref() {
    const url = new URL(window.location.href);
    url.searchParams.delete('ssr');
    url.searchParams.set('render_preference', 'ssr');
    return `${url.pathname}?${url.searchParams}`;
  }

  #renderPage() {
    switch (this.#route.name) {
      case 'home': return html`<yukilog-page-home></yukilog-page-home>`;
      case 'articles': return html`<yukilog-page-articles></yukilog-page-articles>`;
      case 'article': return html`<yukilog-page-article slug="${this.#route.slug}"></yukilog-page-article>`;
      case 'series': return html`<yukilog-page-series></yukilog-page-series>`;
      case 'series-detail': return html`<yukilog-page-series-detail slug="${this.#route.slug}"></yukilog-page-series-detail>`;
      case 'dynamics': return html`<yukilog-page-dynamics></yukilog-page-dynamics>`;
      case 'friends': return html`<yukilog-page-friends></yukilog-page-friends>`;
      case 'search': return html`<yukilog-page-search></yukilog-page-search>`;
      default: return html`<yukilog-page-home></yukilog-page-home>`;
    }
  }

  template() {
    const active = this.#activeNavKey();
    const isHeroOverlay = this.#route.name === 'home' && this.#atHeroTop;
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const owner = this.#site?.ownerName || '';

    return html`
      <header class="nav ${isHeroOverlay ? 'is-home-overlay' : ''}">
        <div class="nav-inner">
          <a class="brand" href="/" data-spa>${siteTitle}</a>
          <nav class="links" aria-label="主导航">
            ${NAV.map(
              (item) => html`
                <a href="${item.href}" data-spa aria-current="${item.key === active ? 'page' : 'false'}">
                  <yukilog-icon name="${item.icon}" size="15"></yukilog-icon>
                  <span>${item.label}</span>
                </a>
              `,
            )}
          </nav>
          <div class="actions">
            <a class="icon-btn" href="/search" data-spa aria-label="${PUBLIC_COPY.nav.search}" title="${PUBLIC_COPY.nav.search}">
              <yukilog-icon name="search" size="17"></yukilog-icon>
            </a>
          </div>
        </div>
      </header>

      <div class="content">${this.#renderPage()}</div>

      <footer class="footer">
        <div class="footer-inner">
          <span>© ${owner ? `${owner} · ` : ''}${siteTitle}</span>
          <div class="footer-links">
            <a href="${this.#ssrHref()}">${PUBLIC_COPY.footer.switchToSsr}</a>
            <a href="/feed.xml">${PUBLIC_COPY.footer.rss}</a>
          </div>
        </div>
      </footer>

      <yukilog-image-viewer></yukilog-image-viewer>
      <yukilog-toast-host></yukilog-toast-host>
    `;
  }

  onRendered() {
    const page = this.$('.content')?.firstElementChild;
    if (page && this.#site && 'site' in page) {
      page.site = this.#site;
    }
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
  }
}

defineElement('yukilog-app', YukilogApp);
