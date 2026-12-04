/** 管理端入口外壳：<yukilog-admin>（登录页 + 左侧深色侧栏导航 + Hash 路由装配） */

import '../shared/components/index.js';
import './pages/dashboard.js';
import './pages/articles.js';
import './pages/article-edit.js';
import './pages/series.js';
import './pages/dynamics.js';
import './pages/taxonomy.js';
import './pages/comments.js';
import './pages/media.js';
import './pages/friends.js';
import './pages/notifications.js';
import './pages/subscriptions.js';
import './pages/settings.js';

import { YukilogElement, defineElement } from '../shared/core/element.js';
import { html } from '../shared/core/html.js';
import { ADMIN_COPY } from '../shared/copy/admin.js';
import { COMMON_COPY } from '../shared/copy/common.js';
import { adminStore } from './state/store.js';

const NAV_ITEMS = Object.freeze([
  { key: 'dashboard', label: ADMIN_COPY.nav.dashboard, href: '#/', icon: 'dashboard' },
  { key: 'articles', label: ADMIN_COPY.nav.articles, href: '#/articles', icon: 'article' },
  { key: 'series', label: ADMIN_COPY.nav.series, href: '#/series', icon: 'series' },
  { key: 'dynamics', label: ADMIN_COPY.nav.dynamics, href: '#/dynamics', icon: 'dynamic' },
  { key: 'taxonomy', label: ADMIN_COPY.nav.taxonomy, href: '#/taxonomy', icon: 'tag' },
  { key: 'comments', label: ADMIN_COPY.nav.comments, href: '#/comments', icon: 'comment' },
  { key: 'media', label: ADMIN_COPY.nav.media, href: '#/media', icon: 'media' },
  { key: 'friends', label: ADMIN_COPY.nav.friends, href: '#/friends', icon: 'link' },
  { key: 'notifications', label: ADMIN_COPY.nav.notifications, href: '#/notifications', icon: 'bell' },
  { key: 'subscriptions', label: ADMIN_COPY.nav.subscriptions, href: '#/subscriptions', icon: 'mail' },
  { key: 'settings', label: ADMIN_COPY.nav.settings, href: '#/settings', icon: 'settings' },
]);

function parseHash() {
  let hash = location.hash.replace(/^#/, '');
  hash = hash.replace(/^\/?admin#?/, '/');
  const [head, second] = hash.split('/').filter(Boolean);
  switch (head) {
    case undefined:
      return { name: 'dashboard' };
    case 'articles':
      if (second === 'new') return { name: 'article-edit', id: '' };
      if (second) return { name: 'article-edit', id: second };
      return { name: 'articles' };
    case 'series':
      return { name: 'series' };
    case 'dynamics':
      return { name: 'dynamics' };
    case 'taxonomy':
      return { name: 'taxonomy' };
    case 'comments':
      return { name: 'comments' };
    case 'media':
      return { name: 'media' };
    case 'friends':
      return { name: 'friends' };
    case 'notifications':
      return { name: 'notifications' };
    case 'subscriptions':
      return { name: 'subscriptions' };
    case 'settings':
    case 'appearance': // 旧书签平滑落入精简站点设置页
      return { name: 'settings' };
    default:
      return { name: 'dashboard' };
  }
}

const STYLES = `
:host {
  display: block;
  height: 100dvh;
  background: var(--yk-color-page);
  color: var(--yk-color-ink);
}
.shell {
  display: grid;
  grid-template-columns: var(--yk-sidebar-width) minmax(0, 1fr);
  height: 100%;
}
.sidebar {
  display: flex;
  flex-direction: column;
  background: var(--yk-color-sidebar-bg);
  color: var(--yk-color-sidebar-ink);
  border-right: 1px solid var(--yk-color-sidebar-border);
  padding: var(--yk-space-5) var(--yk-space-3);
  gap: var(--yk-space-4);
  overflow-y: auto;
}
.brand {
  display: flex;
  align-items: baseline;
  gap: var(--yk-space-2);
  padding: 0 var(--yk-space-3);
  color: inherit;
  text-decoration: none;
}
.brand strong { font-size: var(--yk-text-lg); letter-spacing: -0.02em; }
.brand span { font-size: var(--yk-text-xs); color: var(--yk-color-sidebar-muted); font-family: var(--yk-font-mono); }
.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.nav a {
  display: flex;
  align-items: center;
  gap: var(--yk-space-3);
  padding: 9px var(--yk-space-3);
  border-radius: var(--yk-radius-sm);
  color: var(--yk-color-sidebar-muted);
  font-size: var(--yk-text-sm);
  font-weight: 500;
  text-decoration: none;
  transition: background var(--yk-dur-fast) var(--yk-ease-out), color var(--yk-dur-fast) var(--yk-ease-out);
}
.nav a:hover {
  background: var(--yk-color-sidebar-surface);
  color: var(--yk-color-sidebar-ink);
}
.nav a[aria-current='page'] {
  background: color-mix(in srgb, var(--yk-color-primary) 20%, transparent);
  color: #ffffff;
  font-weight: 600;
}
.unread {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: var(--yk-radius-pill);
  background: var(--yk-color-secondary-strong);
  color: #ffffff;
  font-size: 11px;
  font-family: var(--yk-font-mono);
}
.me {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-2);
  padding: var(--yk-space-3) var(--yk-space-3) 0;
  border-top: 1px solid var(--yk-color-sidebar-border);
  font-size: var(--yk-text-xs);
}
.me-name { font-weight: 700; color: var(--yk-color-sidebar-ink); }
.me-user { color: var(--yk-color-sidebar-muted); font-family: var(--yk-font-mono); }
.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: var(--yk-space-6) var(--yk-space-8);
}
.topline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  margin-bottom: var(--yk-space-5);
}
.topline h1 {
  margin: 0;
  font-size: var(--yk-text-xl);
  font-weight: 800;
}
.topline-ops {
  display: flex;
  align-items: center;
  gap: var(--yk-space-2);
}

/* 登录页双栏布局 */
.login-wrap {
  min-height: 100dvh;
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(320px, 460px);
  background: var(--yk-color-surface);
}
.login-art {
  position: relative;
  display: flex;
  align-items: flex-end;
  padding: var(--yk-space-10);
  background: var(--yk-color-sidebar-bg);
  color: #ffffff;
  overflow: hidden;
}
.login-art .backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.52;
}
.login-sig {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--yk-space-4);
}
.login-sig img {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  border: 2px solid rgb(255 255 255 / 70%);
  object-fit: cover;
}
.login-sig h2 { margin: 0; font-size: var(--yk-text-2xl); font-family: var(--yk-font-serif); }
.login-sig p { margin: 4px 0 0; font-size: var(--yk-text-sm); opacity: 0.85; }
.login-form-box {
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: var(--yk-space-10);
  gap: var(--yk-space-5);
}
.login-form {
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-4);
}
.login-err {
  margin: 0;
  padding: var(--yk-space-2) var(--yk-space-3);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-danger-soft);
  color: var(--yk-color-danger);
  font-size: var(--yk-text-xs);
}
@media (max-width: 900px) {
  .shell { grid-template-columns: 1fr; }
  .sidebar { flex-direction: row; align-items: center; overflow-x: auto; padding: var(--yk-space-3); }
  .nav { flex-direction: row; }
  .me { border-top: 0; padding: 0; }
  .main { padding: var(--yk-space-4); }
  .login-wrap { grid-template-columns: 1fr; }
  .login-art { display: none; }
}
`;

export class YukilogAdmin extends YukilogElement {
  static styles = [STYLES];

  #route = parseHash();
  #checking = true;
  #loginUser = '';
  #loginPass = '';
  #loginError = '';

  onConnect() {
    window.addEventListener(
      'hashchange',
      () => {
        this.#route = parseHash();
        this.requestRender();
      },
      { signal: this.signal },
    );
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
    void adminStore.loadPublicIdentity();
    void adminStore.restoreSession().finally(() => {
      this.#checking = false;
      this.requestRender();
    });
  }

  #activeNavKey() {
    return this.#route.name === 'article-edit' ? 'articles' : this.#route.name;
  }

  #viewTitle() {
    if (this.#route.name === 'article-edit') {
      return this.#route.id ? ADMIN_COPY.articles.editArticle : ADMIN_COPY.articles.newArticle;
    }
    return NAV_ITEMS.find((item) => item.key === this.#activeNavKey())?.label || '';
  }

  #renderView() {
    switch (this.#route.name) {
      case 'dashboard': return html`<yukilog-admin-dashboard></yukilog-admin-dashboard>`;
      case 'articles': return html`<yukilog-admin-articles></yukilog-admin-articles>`;
      case 'article-edit': return html`<yukilog-admin-article-edit article-id="${this.#route.id || ''}"></yukilog-admin-article-edit>`;
      case 'series': return html`<yukilog-admin-series></yukilog-admin-series>`;
      case 'dynamics': return html`<yukilog-admin-dynamics></yukilog-admin-dynamics>`;
      case 'taxonomy': return html`<yukilog-admin-taxonomy></yukilog-admin-taxonomy>`;
      case 'comments': return html`<yukilog-admin-comments></yukilog-admin-comments>`;
      case 'media': return html`<yukilog-admin-media></yukilog-admin-media>`;
      case 'friends': return html`<yukilog-admin-friends></yukilog-admin-friends>`;
      case 'notifications': return html`<yukilog-admin-notifications></yukilog-admin-notifications>`;
      case 'subscriptions': return html`<yukilog-admin-subscriptions></yukilog-admin-subscriptions>`;
      case 'settings': return html`<yukilog-admin-settings></yukilog-admin-settings>`;
      default: return html`<yukilog-admin-dashboard></yukilog-admin-dashboard>`;
    }
  }

  template() {
    if (this.#checking) {
      return html`
        <div style="padding:var(--yk-space-12);max-width:420px;margin:auto">
          <yukilog-empty text="${ADMIN_COPY.auth.checking}"></yukilog-empty>
        </div>
      `;
    }

    if (!adminStore.admin) {
      const site = adminStore.publicSite;
      const bg = site?.mastheadUrl || site?.heroBackgrounds?.[0]?.url || '';
      return html`
        <section class="login-wrap">
          <div class="login-art">
            ${bg ? html`<img class="backdrop" src="${bg}" alt="">` : ''}
            <div class="login-sig">
              ${site?.avatarUrl ? html`<img src="${site.avatarUrl}" alt="">` : ''}
              <div>
                <h2>${site?.siteTitle || ADMIN_COPY.brand}</h2>
                <p>${site?.siteDescription || ADMIN_COPY.auth.subtitle}</p>
              </div>
            </div>
          </div>
          <div class="login-form-box">
            <div>
              <h1 style="margin:0 0 6px;font-size:var(--yk-text-2xl)">${ADMIN_COPY.auth.title}</h1>
              <p style="margin:0;font-size:var(--yk-text-sm);color:var(--yk-color-ink-muted)">${ADMIN_COPY.auth.subtitle}</p>
            </div>
            <form class="login-form" id="login-form">
              <yukilog-input label="${ADMIN_COPY.auth.username}" name="username" autocomplete="username" required value="${this.#loginUser}"></yukilog-input>
              <yukilog-input label="${ADMIN_COPY.auth.password}" name="password" type="password" autocomplete="current-password" required value="${this.#loginPass}"></yukilog-input>
              ${this.#loginError ? html`<p class="login-err">${this.#loginError}</p>` : ''}
              <yukilog-button tone="primary" type="submit" full ${adminStore.busy ? 'loading' : ''}>${ADMIN_COPY.auth.login}</yukilog-button>
              <yukilog-button tone="ghost" size="sm" href="/">← 返回公开站</yukilog-button>
            </form>
          </div>
        </section>
        <yukilog-toast-host></yukilog-toast-host>
      `;
    }

    const active = this.#activeNavKey();
    const unread = adminStore.unreadNotifications;
    const isEditor = this.#route.name === 'article-edit';

    return html`
      <div class="shell">
        <aside class="sidebar">
          <a class="brand" href="#/">
            <strong>${ADMIN_COPY.brand}</strong>
            <span>${ADMIN_COPY.brandSub}</span>
          </a>
          <nav class="nav" aria-label="管理导航">
            ${NAV_ITEMS.map(
              (item) => html`
                <a href="${item.href}" aria-current="${item.key === active ? 'page' : 'false'}">
                  <yukilog-icon name="${item.icon}" size="17"></yukilog-icon>
                  <span>${item.label}</span>
                  ${item.key === 'notifications' && unread ? html`<span class="unread">${unread}</span>` : ''}
                </a>
              `,
            )}
          </nav>
          <div class="me">
            <div>
              <div class="me-name">${adminStore.admin.display_name}</div>
              <div class="me-user">@${adminStore.admin.username}</div>
            </div>
            <yukilog-button size="sm" tone="ghost" data-act="logout">${ADMIN_COPY.auth.logout}</yukilog-button>
          </div>
        </aside>

        <main class="main">
          ${isEditor
            ? ''
            : html`<header class="topline">
                <h1>${this.#viewTitle()}</h1>
                <div class="topline-ops">
                  <yukilog-button size="sm" tone="ghost" href="/">访问公开站</yukilog-button>
                  <yukilog-button size="sm" data-act="refresh" ${adminStore.busy ? 'loading' : ''}>
                    <yukilog-icon name="refresh" size="14"></yukilog-icon>
                    ${COMMON_COPY.actions.refresh}
                  </yukilog-button>
                </div>
              </header>`}
          ${this.#renderView()}
        </main>
      </div>
      <yukilog-image-viewer></yukilog-image-viewer>
      <yukilog-toast-host></yukilog-toast-host>
    `;
  }

  onRendered() {
    const form = this.$('#login-form');
    if (form) {
      this.$('yukilog-input[name="username"]')?.addEventListener('input', (e) => { this.#loginUser = e.detail.value; }, { signal: this.signal });
      this.$('yukilog-input[name="password"]')?.addEventListener('input', (e) => { this.#loginPass = e.detail.value; }, { signal: this.signal });
      form.addEventListener(
        'submit',
        (event) => {
          event.preventDefault();
          this.#loginError = '';
          void adminStore.run(async () => {
            try {
              await adminStore.login(this.#loginUser.trim(), this.#loginPass);
              this.#loginPass = '';
            } catch (err) {
              this.#loginError = err?.message || ADMIN_COPY.auth.loginFailed;
              this.requestRender();
              throw err;
            }
          });
        },
        { signal: this.signal },
      );
      return;
    }

    this.$('[data-act="logout"]')?.addEventListener('click', () => void adminStore.logout(), { signal: this.signal });
    this.$('[data-act="refresh"]')?.addEventListener(
      'click',
      () => void adminStore.run(() => adminStore.refreshAll(), '数据已刷新'),
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin', YukilogAdmin);
