/**
 * 公开站移动端底部弹出导航抽屉模块（.mobile-menu-overlay / .mobile-menu）。
 * - 直接渲染至宿主 <yukilog-app> 的 #mobile-drawer-host，复用 app.css 抽屉样式与安全区适配；
 * - 零新增静态包依赖，仅消费公共导航配置与路由工具。
 */

import { html, renderInto } from '../../shared/core/html.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { PUBLIC_NAV } from './nav-bar.js';

export function renderMobileDrawer({
  host,
  open,
  active,
  siteTitle,
  ssrHref,
  signal,
  onClose,
  onSubscribe,
}) {
  if (!host) return;
  if (!open) {
    host.replaceChildren();
    return;
  }

  const navCopy = PUBLIC_COPY.nav;
  const resolvedTitle = siteTitle || COMMON_COPY.brand;

  renderInto(
    host,
    html`
      <div class="mobile-menu-overlay" data-act="close-menu">
        <section class="mobile-menu" data-stop>
          <header class="mobile-menu-header">
            <strong>${resolvedTitle}</strong>
            <button class="nav-action" type="button" data-act="close-menu" aria-label="${navCopy.closeMenu}">
              <yukilog-icon name="close" size="18"></yukilog-icon>
            </button>
          </header>
          <nav class="mobile-menu-nav">
            ${PUBLIC_NAV.map(
              (item) => html`
                <a class="mobile-nav-item ${item.key === active ? 'active' : ''}" href="${item.href}" data-spa>
                  <yukilog-icon name="${item.icon}" size="20"></yukilog-icon>
                  <span>${item.label}</span>
                </a>
              `,
            )}
            <a class="mobile-nav-item ${active === 'search' ? 'active' : ''}" href="/search" data-spa>
              <yukilog-icon name="search" size="20"></yukilog-icon>
              <span>${navCopy.search}</span>
            </a>
            <a class="mobile-nav-item ${active === 'arcade' ? 'active' : ''}" href="/arcade" data-spa>
              <yukilog-icon name="gamepad" size="20"></yukilog-icon>
              <span>${navCopy.arcade}</span>
            </a>
            <a class="mobile-nav-item" href="${ssrHref}">
              <yukilog-icon name="article" size="20"></yukilog-icon>
              <span>${navCopy.ssrMode}</span>
            </a>
            <button class="mobile-nav-item" type="button" data-act="mobile-subscribe">
              <yukilog-icon name="bell" size="20"></yukilog-icon>
              <span>${navCopy.subscribeUpdates}</span>
            </button>
          </nav>
        </section>
      </div>
    `,
  );

  const opts = { signal };
  for (const el of host.querySelectorAll('[data-act="close-menu"]')) {
    el.addEventListener('click', () => onClose?.(), opts);
  }
  host.querySelector('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), opts);
  host.querySelector('[data-act="mobile-subscribe"]')?.addEventListener(
    'click',
    () => {
      onClose?.();
      onSubscribe?.();
    },
    opts,
  );
  for (const a of host.querySelectorAll('a[data-spa]')) {
    a.addEventListener(
      'click',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onClose?.();
        navigatePath(a.getAttribute('href'));
      },
      opts,
    );
  }
}
