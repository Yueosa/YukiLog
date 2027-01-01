/**
 * 公开站主外壳顶栏与浮件视图模块（.nav-corners / .nav-bar / .to-top / .mode-notice）。
 * - 直接操作宿主 <yukilog-app> Shadow DOM，保持 app.css 零冗余样式表与 preload 单链路；
 * - 封装主导航常量、站点身份同步、路由激活态同步以及左胶囊 650ms 长按蓄力直达管理台手势。
 */

import { html, renderInto } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';

export const PUBLIC_NAV = Object.freeze([
  { key: 'home', label: PUBLIC_COPY.nav.home, href: '/', icon: 'home' },
  { key: 'articles', label: PUBLIC_COPY.nav.articles, href: '/articles', icon: 'article' },
  { key: 'series', label: PUBLIC_COPY.nav.series, href: '/series', icon: 'series' },
  { key: 'dynamics', label: PUBLIC_COPY.nav.dynamics, href: '/dynamics', icon: 'dynamic' },
  { key: 'friends', label: PUBLIC_COPY.nav.friends, href: '/friends', icon: 'link' },
]);

export const NAV_ORDER = Object.freeze({
  home: 0,
  articles: 1,
  series: 2,
  dynamics: 3,
  friends: 4,
  search: 5,
});

export function getRouteDirection(prevKey, nextKey) {
  if (prevKey === nextKey) return 0;
  const a = NAV_ORDER[prevKey];
  const b = NAV_ORDER[nextKey];
  if (a === undefined || b === undefined) return 0;
  return b > a ? 1 : -1;
}

export function buildSsrHref() {
  const url = new URL(window.location.href);
  url.searchParams.delete('ssr');
  url.searchParams.delete('compat_fallback');
  url.searchParams.delete('noscript_fallback');
  url.searchParams.delete('boot_fallback');
  url.searchParams.set('render_preference', 'ssr');
  return `${url.pathname}?${url.searchParams}`;
}

export function renderCornerNav({ siteTitle, active, pastHero, waiting }) {
  const navCopy = PUBLIC_COPY.nav;
  return html`
    <div class="nav-corners ${pastHero ? 'hidden' : ''} ${waiting ? 'is-waiting' : ''}">
      <a class="brand" href="/" data-spa>${siteTitle}</a>
      <nav class="nav-links" aria-label="${navCopy.ariaMain}">
        ${PUBLIC_NAV.map(
          (item, idx) =>
            html`<a class="nav-item ${item.key === active ? 'active' : ''}" data-nav-key="${item.key}" href="${item.href}" data-spa style="--nav-index:${idx}">${item.label}</a>`,
        )}
      </nav>
      <div class="nav-actions">
        <a class="nav-action" href="/search" data-spa data-tip="${navCopy.search}" data-tip-pos="bottom" aria-label="${navCopy.search}">
          <yukilog-icon name="search" size="18"></yukilog-icon>
        </a>
        <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="${navCopy.openMenu}">
          <yukilog-icon name="menu" size="20"></yukilog-icon>
        </button>
      </div>
    </div>
  `;
}

export function renderFloatingNavBar({ owner, active, pastHero, ssrHref }) {
  const navCopy = PUBLIC_COPY.nav;
  return html`
    <div class="nav-bar ${pastHero ? 'nav-sticky' : ''}">
      <div class="nav-left-group">
        <a
          class="nav-pill nav-pill-identity"
          href="/"
          data-spa
          data-tip="${navCopy.backHome}"
          data-tip-pos="bottom"
          aria-label="${navCopy.backHome}"
        >
          <span class="pill-avatar-wrap">
            <span id="pill-avatar-slot"><span class="pill-avatar">${owner.slice(0, 1)}</span></span>
            <svg class="pill-charge-ring" viewBox="0 0 36 36" aria-hidden="true">
              <defs>
                <linearGradient id="pill-charge-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" class="pill-charge-stop-start"></stop>
                  <stop offset="100%" class="pill-charge-stop-end"></stop>
                </linearGradient>
              </defs>
              <circle class="pill-charge-track" cx="18" cy="18" r="16.5"></circle>
              <circle class="pill-charge-arc" cx="18" cy="18" r="16.5"></circle>
            </svg>
          </span>
          <span class="pill-name">${owner}</span>
        </a>

        <a
          class="nav-pill nav-pill-ssr"
          href="${ssrHref}"
          data-tip="${navCopy.switchSsr}"
          data-tip-pos="bottom"
          aria-label="${navCopy.switchSsr}"
        ><yukilog-icon name="book" size="18"></yukilog-icon></a>

        <button
          type="button"
          class="nav-pill nav-pill-sub"
          data-act="open-subscribe"
          data-tip="${navCopy.subscribeUpdates}"
          data-tip-pos="bottom"
          aria-label="${navCopy.subscribeUpdates}"
        ><yukilog-icon name="bell" size="18"></yukilog-icon></button>

        <a
          class="nav-pill nav-pill-arcade ${active === 'arcade' ? 'is-active' : ''}"
          href="/arcade"
          data-spa
          data-tip="${navCopy.arcade}"
          data-tip-pos="bottom"
          aria-label="${navCopy.arcade}"
        ><yukilog-icon name="gamepad" size="18"></yukilog-icon></a>
      </div>

      <nav class="nav-pill nav-pill-center" aria-label="${navCopy.ariaMain}">
        <span class="yk-pill-thumb" aria-hidden="true"></span>
        <div class="nav-links">
          ${PUBLIC_NAV.map(
            (item) => html`<a class="nav-item ${item.key === active ? 'active' : ''}" data-nav-key="${item.key}" href="${item.href}" data-spa>${item.label}</a>`,
          )}
        </div>
        <a class="nav-search-text ${active === 'search' ? 'active' : ''}" data-nav-key="search" href="/search" data-spa>${navCopy.search}</a>
        <button class="nav-action nav-hamburger" type="button" data-act="menu" aria-label="${navCopy.openMenu}">
          <yukilog-icon name="menu" size="18"></yukilog-icon>
        </button>
      </nav>

      <div class="nav-pill nav-pill-traits" aria-label="${navCopy.traitsAria}">
        <span>${PUBLIC_COPY.identity.traits}</span>
      </div>
    </div>
  `;
}

export function renderToTopButton() {
  const navCopy = PUBLIC_COPY.nav;
  return html`
    <button class="to-top" type="button" data-act="top" data-tip="${navCopy.backToTop}" aria-label="${navCopy.backToTop}">
      <svg class="ring" viewBox="0 0 46 46" aria-hidden="true">
        <circle class="ring-bg" cx="23" cy="23" r="20"></circle>
        <circle class="ring-fg" cx="23" cy="23" r="20"></circle>
      </svg>
      <yukilog-icon name="arrow-up" size="18"></yukilog-icon>
    </button>
  `;
}

export function renderModeNotice() {
  const navCopy = PUBLIC_COPY.nav;
  return html`
    <aside class="mode-notice" role="status" aria-live="polite" hidden>
      <span class="mode-notice-icon" aria-hidden="true">
        <yukilog-icon name="book" size="15"></yukilog-icon>
      </span>
      <span class="mode-notice-text">
        ${navCopy.immersiveNoticePrefix}
        <a class="mode-notice-link" href="${navCopy.immersiveNoticeHref}" data-spa data-act="mode-notice-link">
          <span>${navCopy.immersiveNoticeLink}</span>
          <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
        </a>
      </span>
      <button
        class="mode-notice-close"
        type="button"
        data-act="dismiss-mode-notice"
        aria-label="${navCopy.dismissNotice}"
      >
        <yukilog-icon name="close" size="14"></yukilog-icon>
      </button>
    </aside>
  `;
}

export function syncSiteIdentityDom(root, site) {
  if (!root) return;
  const siteTitle = site?.siteTitle || COMMON_COPY.brand;
  const owner = site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
  const avatar = site?.avatarUrl || '';

  const brand = root.querySelector('.nav-corners .brand');
  if (brand) brand.textContent = siteTitle;

  const pillName = root.querySelector('.pill-name');
  if (pillName) pillName.textContent = owner;

  const avatarSlot = root.querySelector('#pill-avatar-slot');
  if (avatarSlot) {
    renderInto(
      avatarSlot,
      avatar
        ? html`<img class="pill-avatar" src="${avatar}" alt="${owner}">`
        : html`<span class="pill-avatar">${owner.slice(0, 1)}</span>`,
    );
  }
}

export function syncNavActiveState(root, { active, pastHero, ssrHref, isArticleRoute }) {
  if (!root) return;
  for (const el of root.querySelectorAll('[data-nav-key]')) {
    el.classList.toggle('active', el.dataset.navKey === active);
  }
  const ssrBtn = root.querySelector('.nav-pill-ssr');
  if (ssrBtn) ssrBtn.setAttribute('href', ssrHref);
  root.querySelector('.nav-pill-arcade')?.classList.toggle('is-active', active === 'arcade');
  root.querySelector('.nav-corners')?.classList.toggle('hidden', pastHero);
  root.querySelector('.nav-bar')?.classList.toggle('nav-sticky', pastHero);
  root.querySelector('.to-top')?.classList.toggle('is-article-route', isArticleRoute);
}

/** 绑定身份胶囊 650ms 长按蓄力环手势（单击回首页，长按蓄满直达管理台）。 */
export function bindIdentityLongPress(pill, signal) {
  if (!pill) return;

  let chargeTimer = 0;
  let fireTimer = 0;
  let pulseTimer = 0;
  let flagTimer = 0;
  let activePointerId = null;
  let activePointerType = '';
  let startX = 0;
  let startY = 0;
  let charging = false;
  let triggeredLongPress = false;

  const cancelCharge = () => {
    clearTimeout(chargeTimer);
    clearTimeout(fireTimer);
    chargeTimer = 0;
    fireTimer = 0;
    activePointerId = null;
    activePointerType = '';
    charging = false;
    pill.classList.remove('is-charging');
  };

  signal?.addEventListener(
    'abort',
    () => {
      cancelCharge();
      clearTimeout(pulseTimer);
      clearTimeout(flagTimer);
    },
    { once: true },
  );

  pill.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      cancelCharge();
      triggeredLongPress = false;
      clearTimeout(flagTimer);
      activePointerId = e.pointerId;
      activePointerType = e.pointerType || '';
      startX = e.clientX;
      startY = e.clientY;

      chargeTimer = setTimeout(() => {
        if (activePointerId === null) return;
        charging = true;
        pill.classList.add('is-charging');
      }, 120);

      fireTimer = setTimeout(() => {
        if (activePointerId === null) return;
        cancelCharge();
        triggeredLongPress = true;
        clearTimeout(flagTimer);
        flagTimer = setTimeout(() => {
          triggeredLongPress = false;
        }, 600);
        pill.classList.add('is-charged');
        clearTimeout(pulseTimer);
        pulseTimer = setTimeout(() => {
          pill.classList.remove('is-charged');
        }, 420);
        window.location.assign('/admin');
      }, 650);
    },
    { signal },
  );

  pill.addEventListener(
    'pointermove',
    (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        cancelCharge();
      }
    },
    { passive: true, signal },
  );

  const onRelease = (e) => {
    if (activePointerId === null) return;
    if (e.pointerId !== undefined && e.pointerId !== activePointerId) return;
    cancelCharge();
  };
  pill.addEventListener('pointerup', onRelease, { signal });
  pill.addEventListener('pointercancel', onRelease, { signal });
  pill.addEventListener('pointerleave', onRelease, { signal });

  pill.addEventListener(
    'contextmenu',
    (e) => {
      if (charging && activePointerType === 'touch') {
        e.preventDefault();
        return;
      }
      cancelCharge();
    },
    { signal },
  );

  pill.addEventListener(
    'click',
    (e) => {
      if (triggeredLongPress) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        triggeredLongPress = false;
        clearTimeout(flagTimer);
      }
    },
    { signal },
  );
}

/** 托管切换沉浸版后的可关闭指引胶囊（消费 URL render_preference=spa/ssr=0 标记并在启幕后延迟展示）。 */
export class ImmersiveNoticeController {
  #getRoot;
  #isConnected;
  #pending = false;
  #dismissTimer = 0;
  #showTimer = 0;
  #hideTimer = 0;

  constructor({ getRoot, isConnected }) {
    this.#getRoot = getRoot;
    this.#isConnected = isConnected;
  }

  consumeFromLocation(route) {
    const url = new URL(window.location.href);
    const fromRenderPref = url.searchParams.get('render_preference') === 'spa';
    const fromSsrSwitch = fromRenderPref || url.searchParams.get('ssr') === '0';
    if (fromRenderPref) {
      url.searchParams.delete('render_preference');
      const clean = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', clean);
    }
    this.#pending =
      fromSsrSwitch &&
      !(route.name === 'article' && route.slug === 'browsing-issues');
  }

  disconnect() {
    clearTimeout(this.#dismissTimer);
    clearTimeout(this.#showTimer);
    clearTimeout(this.#hideTimer);
  }

  #armDismiss() {
    clearTimeout(this.#dismissTimer);
    this.#dismissTimer = setTimeout(() => this.dismiss(), 12000);
  }

  #reveal() {
    const el = this.#getRoot()?.querySelector('.mode-notice');
    if (!el || !this.#isConnected()) return;
    clearTimeout(this.#hideTimer);
    el.hidden = false;
    requestAnimationFrame(() => {
      if (!this.#isConnected() || el.hidden) return;
      el.classList.add('show');
    });
    this.#armDismiss();
  }

  dismiss() {
    const el = this.#getRoot()?.querySelector('.mode-notice');
    clearTimeout(this.#dismissTimer);
    clearTimeout(this.#showTimer);
    clearTimeout(this.#hideTimer);
    if (!el || el.hidden) return;
    el.classList.remove('show');
    this.#hideTimer = setTimeout(() => {
      if (this.#isConnected()) el.hidden = true;
    }, 280);
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    const modeNotice = root?.querySelector('.mode-notice');
    if (modeNotice) {
      modeNotice.addEventListener('pointerenter', () => clearTimeout(this.#dismissTimer), {
        passive: true,
        signal,
      });
      modeNotice.addEventListener('pointerleave', () => {
        if (modeNotice.classList.contains('show')) this.#armDismiss();
      }, { passive: true, signal });
      root.querySelector('[data-act="dismiss-mode-notice"]')?.addEventListener('click', () => {
        this.dismiss();
      }, { signal });
      root.querySelector('[data-act="mode-notice-link"]')?.addEventListener('click', () => {
        this.dismiss();
      }, { signal });
    }
    if (this.#pending) {
      this.#pending = false;
      const scheduleReveal = (delay) => {
        clearTimeout(this.#showTimer);
        this.#showTimer = setTimeout(() => this.#reveal(), delay);
      };
      if (window.__yukilogPreludeState === 'done') {
        scheduleReveal(280);
      } else {
        window.addEventListener('yukilog:prelude-done', () => scheduleReveal(780), {
          once: true,
          signal,
        });
      }
    }
  }
}
