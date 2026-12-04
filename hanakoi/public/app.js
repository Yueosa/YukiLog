/** 公开站互动版入口外壳：<yukilog-app>
 * 还原原版夜航双态导航（首屏角落极简透明导航 ↔ 滚动态居中悬浮白色胶囊）
 * + 移动端抽屉 + 右下角进度环回到顶部 + 极简页脚 + 全局灯箱与 Toast。 */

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
  background: var(--yk-color-page);
  color: var(--yk-color-ink);
  overflow-x: clip;
}

/* 首屏角落极简导航：左品牌 + 中轻字链接 + 右搜索，滚过首屏淡出 */
.nav-corners {
  position: fixed;
  z-index: 51;
  top: 0;
  right: 0;
  left: 0;
  display: grid;
  height: 84px;
  align-items: center;
  grid-template-columns: 1fr auto 1fr;
  padding: 0 52px;
  color: rgb(238 243 248 / 92%);
  text-shadow: 0 2px 12px rgb(0 0 0 / 28%);
  pointer-events: none;
  transition:
    opacity 380ms ease,
    translate 380ms cubic-bezier(0.22, 0.61, 0.36, 1),
    visibility 380ms;
}
.nav-corners.hidden {
  opacity: 0;
  visibility: hidden;
  translate: 0 -10px;
}
.nav-corners > * {
  pointer-events: auto;
}
.nav-corners.hidden > * {
  pointer-events: none;
}
.nav-corners .brand {
  justify-self: start;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  white-space: nowrap;
}
.nav-corners .nav-links {
  justify-self: center;
  display: flex;
  align-items: center;
  gap: 26px;
}
.nav-corners .nav-item {
  padding: 4px 0;
  color: rgb(238 243 248 / 80%);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.18em;
  transition: color 250ms ease;
}
.nav-corners .nav-item:hover,
.nav-corners .nav-item.active {
  color: #ffffff;
}
.nav-corners .nav-actions {
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 8px;
}
.nav-action {
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  transition: background 200ms ease, color 200ms ease;
}
.nav-corners .nav-action:hover {
  background: rgb(255 255 255 / 14%);
  color: #ffffff;
}
.nav-hamburger {
  display: none;
}

/* 居中悬浮白色毛玻璃胶囊顶栏：滚过首屏或内页时淡入 */
.nav-topbar {
  position: fixed;
  z-index: 50;
  top: 14px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: rgb(255 255 255 / 92%);
  box-shadow: 0 8px 28px rgb(28 39 51 / 10%);
  color: var(--yk-color-ink);
  opacity: 0;
  visibility: hidden;
  translate: -50% -12px;
  backdrop-filter: blur(12px);
  transition:
    opacity 380ms ease,
    translate 380ms cubic-bezier(0.22, 0.61, 0.36, 1),
    visibility 380ms;
}
.nav-topbar.nav-sticky {
  opacity: 1;
  visibility: visible;
  translate: -50% 0;
}
.nav-topbar .nav-links {
  display: flex;
  align-items: center;
  gap: 4px;
}
.nav-topbar .nav-item,
.nav-topbar .nav-search-text {
  display: inline-flex;
  align-items: center;
  padding: 8px 18px;
  border-radius: 999px;
  color: var(--yk-color-ink-muted);
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
  transition: color 250ms ease, background 250ms ease;
}
.nav-topbar .nav-item:hover,
.nav-topbar .nav-search-text:hover {
  color: var(--yk-color-ink);
}
.nav-topbar .nav-item.active,
.nav-topbar .nav-search-text.active {
  background: var(--yk-color-ink);
  color: #ffffff;
}
.nav-topbar .nav-hamburger {
  color: var(--yk-color-ink-muted);
}

/* 移动端底部弹出抽屉 */
.mobile-menu-overlay {
  position: fixed;
  z-index: 220;
  inset: 0;
  display: flex;
  align-items: flex-end;
  background: rgb(0 0 0 / 45%);
  backdrop-filter: blur(6px);
}
.mobile-menu {
  width: 100%;
  padding: 24px 28px calc(40px + env(safe-area-inset-bottom));
  border-radius: 28px 28px 0 0;
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  box-shadow: 0 -8px 32px rgb(0 0 0 / 16%);
  animation: mobile-menu-up 260ms cubic-bezier(0.22, 0.61, 0.36, 1) both;
}
@keyframes mobile-menu-up {
  from { transform: translateY(48px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
.mobile-menu-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--yk-color-border);
  font-family: var(--yk-font-serif);
  font-size: 19px;
}
.mobile-menu-nav {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.mobile-nav-item {
  display: flex;
  min-height: 78px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--yk-color-border);
  border-radius: 18px;
  background: var(--yk-color-page);
  color: var(--yk-color-ink);
  font-size: 14px;
  font-weight: 500;
}
.mobile-nav-item.active {
  border-color: var(--yk-color-secondary);
  background: var(--yk-color-surface);
  color: var(--yk-color-secondary-strong);
}

.content {
  flex: 1;
}

/* 极简纸面页脚 */
.site-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 40px 44px;
  border-top: 1px solid var(--yk-color-border);
  color: var(--yk-color-ink-faint);
  font-size: 12px;
  letter-spacing: 0.14em;
}
.footer-links {
  display: flex;
  gap: 20px;
}
.footer-links a {
  transition: color 220ms ease;
}
.footer-links a:hover {
  color: var(--yk-color-primary-strong);
}

/* 回到顶部（SVG 滚动进度环） */
.to-top {
  position: fixed;
  z-index: 60;
  right: 22px;
  bottom: 22px;
  display: grid;
  width: 46px;
  height: 46px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: var(--yk-color-surface);
  box-shadow: 0 8px 24px rgb(28 39 51 / 16%);
  color: var(--yk-color-ink);
  opacity: 0;
  visibility: hidden;
  translate: 0 10px;
  transition:
    opacity 320ms ease,
    translate 320ms cubic-bezier(0.22, 0.61, 0.36, 1),
    visibility 320ms,
    color 200ms ease;
}
.to-top.show {
  opacity: 1;
  visibility: visible;
  translate: 0 0;
}
.to-top:hover {
  color: var(--yk-color-primary-strong);
}
.to-top svg.ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
  fill: none;
}
.to-top .ring-bg {
  stroke: var(--yk-color-border);
  stroke-width: 2.5;
}
.to-top .ring-fg {
  stroke: var(--yk-color-primary-strong);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-dasharray: 125.66;
  stroke-dashoffset: 125.66;
}

@media (max-width: 968px) {
  .nav-corners {
    padding: 0 24px;
    grid-template-columns: auto 1fr;
  }
  .nav-corners .nav-links {
    display: none;
  }
  .nav-corners .nav-hamburger {
    display: grid;
  }
}
@media (max-width: 640px) {
  .nav-topbar .nav-links {
    display: none;
  }
  .nav-topbar .nav-hamburger {
    display: grid;
  }
  .site-footer {
    flex-direction: column;
    padding: 32px 20px;
    text-align: center;
  }
}
`;

export class YukilogApp extends YukilogElement {
  static styles = [STYLES];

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
      this.$('.nav-topbar')?.classList.toggle('nav-sticky', past);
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
    const owner = this.#site?.ownerName || '';

    return html`
      <div class="nav-corners ${this.#pastHero ? 'hidden' : ''}">
        <a class="brand" href="/" data-spa>${siteTitle}</a>
        <nav class="nav-links" aria-label="主导航">
          ${NAV.map(
            (item) => html`<a class="nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>${item.label}</a>`,
          )}
        </nav>
        <div class="nav-actions">
          <a class="nav-action" href="/search" data-spa aria-label="${PUBLIC_COPY.nav.search}" title="${PUBLIC_COPY.nav.search}">
            <yukilog-icon name="search" size="18"></yukilog-icon>
          </a>
          <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="打开菜单">
            <yukilog-icon name="menu" size="20"></yukilog-icon>
          </button>
        </div>
      </div>

      <nav class="nav-topbar ${this.#pastHero ? 'nav-sticky' : ''}" aria-label="主导航">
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

      <button class="to-top" type="button" data-act="top" aria-label="回到顶部" title="回到顶部">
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
