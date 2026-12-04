/** 公开站互动版入口外壳：<yukilog-app>（三胶囊全站常驻顶栏 + 开屏动画 + 进度环回顶）。 */

import '../shared/components/index.js';
import './components/prelude.js';
import './components/page-head.js';
import './components/hero.js';
import './components/series-spot.js';
import './components/article-card.js';
import './pages/home.js';
import './pages/articles.js';
import './pages/article-detail.js';
import './pages/series.js';
import './pages/dynamics.js';
import './pages/friends.js';
import './pages/search.js';

import { YukilogElement, defineElement, loadStyleSheet } from '../shared/core/element.js';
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

const sheet = await loadStyleSheet(new URL('./app.css', import.meta.url));

export class YukilogApp extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #route = matchRoute(window.location.pathname);
  #pastHero = false;
  #mobileOpen = false;

  onConnect() {
    this.#pastHero = this.#route.name !== 'home';
    const onRoute = () => {
      this.#route = matchRoute(window.location.pathname);
      this.#mobileOpen = false;
      window.scrollTo({ top: 0, behavior: 'instant' });
      this.#pastHero = this.#route.name !== 'home';
      this.requestRender();
    };
    window.addEventListener('popstate', onRoute, { signal: this.signal });
    window.addEventListener('yukilog:navigate', onRoute, { signal: this.signal });
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });

    void publicApi.site().then((data) => {
      this.#site = data;
      document.title = data.siteTitle || COMMON_COPY.brand;
      this.requestRender();
    });
  }

  #onScroll = () => {
    const past = this.#route.name !== 'home' || window.scrollY > window.innerHeight * 0.72;
    if (past !== this.#pastHero) {
      this.#pastHero = past;
      this.$('.nav-corners')?.classList.toggle('hidden', past);
      this.$('.nav-bar')?.classList.toggle('nav-sticky', past);
    }
    const toTop = this.$('.to-top');
    if (toTop) {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const pct = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      toTop.classList.toggle('show', window.scrollY > 360);
      const ring = this.$('.ring-fg');
      if (ring) ring.style.strokeDashoffset = String(125.66 * (1 - pct));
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
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const owner = this.#site?.ownerName || '恋';
    const avatar = this.#site?.avatarUrl || '';

    return html`
      ${this.#route.name === 'home' ? html`<yukilog-prelude></yukilog-prelude>` : ''}

      <div class="nav-corners ${this.#pastHero ? 'hidden' : ''}">
        <a class="brand" href="/" data-spa>${siteTitle}</a>
        <nav class="nav-links" aria-label="主导航">
          ${NAV.map(
            (item) => html`<a class="nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>${item.label}</a>`,
          )}
        </nav>
        <div class="nav-actions">
          <a class="nav-action" href="/search" data-spa data-tip="${PUBLIC_COPY.nav.search}" data-tip-pos="bottom" aria-label="${PUBLIC_COPY.nav.search}">
            <yukilog-icon name="search" size="18"></yukilog-icon>
          </a>
          <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="打开菜单">
            <yukilog-icon name="menu" size="20"></yukilog-icon>
          </button>
        </div>
      </div>

      <div class="nav-bar ${this.#pastHero ? 'nav-sticky' : ''}">
        <a
          class="nav-pill nav-pill-identity"
          href="/admin"
          data-tip="进入管理台"
          data-tip-pos="bottom"
          aria-label="进入管理台"
        >
          ${avatar
            ? html`<img class="pill-avatar" src="${avatar}" alt="${owner}">`
            : html`<span class="pill-avatar">${owner.slice(0, 1)}</span>`}
          <span class="pill-name">${owner}</span>
          <span class="pill-status-dot" aria-hidden="true"></span>
        </a>

        <nav class="nav-pill nav-pill-center" aria-label="主导航">
          <div class="nav-links">
            ${NAV.map(
              (item) => html`<a class="nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>${item.label}</a>`,
            )}
          </div>
          <a class="nav-search-text ${active === 'search' ? 'active' : ''}" href="/search" data-spa>${PUBLIC_COPY.nav.search}</a>
          <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="打开菜单">
            <yukilog-icon name="menu" size="18"></yukilog-icon>
          </button>
        </nav>

        <div class="nav-pill nav-pill-traits" aria-label="站点特质">
          <span class="traits-dot" aria-hidden="true"></span>
          <span>${PUBLIC_COPY.identity.traits}</span>
        </div>
      </div>

      ${this.#mobileOpen
        ? html`
            <div class="mobile-menu-overlay" data-act="close-menu">
              <section class="mobile-menu" data-stop>
                <header class="mobile-menu-header">
                  <strong>${siteTitle}</strong>
                  <button class="nav-action" type="button" data-act="close-menu" aria-label="关闭菜单">
                    <yukilog-icon name="close" size="18"></yukilog-icon>
                  </button>
                </header>
                <nav class="mobile-menu-nav">
                  ${NAV.map(
                    (item) => html`
                      <a class="mobile-nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>
                        <yukilog-icon name="${item.icon}" size="20"></yukilog-icon>
                        <span>${item.label}</span>
                      </a>
                    `,
                  )}
                  <a class="mobile-nav-item ${active === 'search' ? 'active' : ''}" href="/search" data-spa>
                    <yukilog-icon name="search" size="20"></yukilog-icon>
                    <span>${PUBLIC_COPY.nav.search}</span>
                  </a>
                </nav>
              </section>
            </div>
          `
        : ''}

      <div class="content">${this.#renderPage()}</div>

      <footer class="site-footer">
        <span>© ${owner ? `${owner} · ` : ''}${siteTitle}</span>
        <div class="footer-links">
          <a href="${this.#ssrHref()}">${PUBLIC_COPY.footer.switchToSsr}</a>
          <a href="/feed.xml">${PUBLIC_COPY.footer.rss}</a>
        </div>
      </footer>

      <button class="to-top" type="button" data-act="top" data-tip="回到顶部" aria-label="回到顶部">
        <svg class="ring" viewBox="0 0 46 46" aria-hidden="true">
          <circle class="ring-bg" cx="23" cy="23" r="20"></circle>
          <circle class="ring-fg" cx="23" cy="23" r="20"></circle>
        </svg>
        <yukilog-icon name="arrow-up" size="18"></yukilog-icon>
      </button>

      <yukilog-image-viewer></yukilog-image-viewer>
      <yukilog-toast-host></yukilog-toast-host>
    `;
  }

  onRendered() {
    const page = this.$('.content')?.firstElementChild;
    if (page && this.#site && 'site' in page) {
      page.site = this.#site;
    }
    this.#onScroll();

    for (const btn of this.$$('[data-act="menu"]')) {
      btn.addEventListener('click', () => {
        this.#mobileOpen = !this.#mobileOpen;
        this.requestRender();
      }, { signal: this.signal });
    }
    for (const el of this.$$('[data-act="close-menu"]')) {
      el.addEventListener('click', () => {
        this.#mobileOpen = false;
        this.requestRender();
      }, { signal: this.signal });
    }
    this.$('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });
    this.$('[data-act="top"]')?.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, { signal: this.signal });

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          this.#mobileOpen = false;
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-app', YukilogApp);
