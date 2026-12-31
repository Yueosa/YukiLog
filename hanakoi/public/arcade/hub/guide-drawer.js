/**
 * 夜航电玩厅玩法与制作说明抽屉控制器与模板（arcade/hub/guide-drawer.js）。
 * - 组合 L1 原语 <yukilog-drawer>、<yukilog-section-head compact>、<yukilog-badge>、<yukilog-button>；
 * - 按需动态注册 <yukilog-prose> 渲染后台编辑的 LianMarkup 正文，保持公开入口零 lianmarkup 静态依赖。
 */

import { html } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';

export function renderGuideDrawer() {
  const c = PUBLIC_COPY.arcade;
  return html`
    <yukilog-drawer id="arcade-guide-drawer" placement="right" heading="${c.guideBtn}">
      <div class="guide-drawer-content">
        <yukilog-section-head compact class="guide-section-head" id="guide-section-head" icon="book" heading="${c.guideTip}">
          <yukilog-badge slot="meta" id="guide-tag-badge" size="xs" tone="primary" class="is-hidden"></yukilog-badge>
          <yukilog-badge slot="meta" id="guide-variant-badge" size="xs" tone="default" class="is-hidden"></yukilog-badge>
        </yukilog-section-head>
        <div id="guide-prose-host"></div>
        <div class="guide-play-wrap" id="guide-play-wrap" hidden>
          <yukilog-button id="btn-guide-play-now" tone="primary" size="md" pill full>
            <yukilog-icon name="play" size="14"></yukilog-icon>
            <span>${c.guidePlayBtn}</span>
          </yukilog-button>
        </div>
      </div>
    </yukilog-drawer>
  `;
}

export class ArcadeGuideController {
  #getRoot;
  #isConnected;
  #getCatalogItem;
  #getActiveGameId;
  #onPauseSync;
  #onPlayGame;

  #game = null;

  constructor({
    getRoot,
    isConnected,
    getCatalogItem,
    getActiveGameId,
    onPauseSync,
    onPlayGame,
  }) {
    this.#getRoot = getRoot;
    this.#isConnected = isConnected;
    this.#getCatalogItem = getCatalogItem;
    this.#getActiveGameId = getActiveGameId;
    this.#onPauseSync = onPauseSync;
    this.#onPlayGame = onPlayGame;
  }

  get open() {
    return Boolean(this.#getRoot()?.querySelector('#arcade-guide-drawer')?.open);
  }

  close() {
    const drawer = this.#getRoot()?.querySelector('#arcade-guide-drawer');
    if (drawer?.open) drawer.close();
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };
    const drawer = root.querySelector('#arcade-guide-drawer');
    drawer?.addEventListener('close', () => this.#onPauseSync?.(), opts);
    root.querySelector('#btn-guide-play-now')?.addEventListener(
      'click',
      () => {
        const target = this.#game;
        drawer?.close();
        if (target) this.#onPlayGame?.(target);
      },
      opts,
    );
  }

  async openFor(game) {
    if (!game) return;
    const guideHtml = this.#getCatalogItem?.(game.id)?.guideHtml || '';
    if (!guideHtml) return;
    this.#game = game;

    const root = this.#getRoot();
    const drawer = root?.querySelector('#arcade-guide-drawer');
    const sectionHead = root?.querySelector('#guide-section-head');
    const tagBadge = root?.querySelector('#guide-tag-badge');
    const variantBadge = root?.querySelector('#guide-variant-badge');
    const host = root?.querySelector('#guide-prose-host');
    const playWrap = root?.querySelector('#guide-play-wrap');

    if (sectionHead) {
      sectionHead.setAttribute('icon', game.icon || 'book');
      sectionHead.setAttribute('heading', game.title || PUBLIC_COPY.arcade.guideTip);
      sectionHead.setAttribute('subtitle', game.subtitle || '');
    }
    if (tagBadge) {
      tagBadge.textContent = game.tag || '';
      tagBadge.classList.toggle('is-hidden', !game.tag);
    }
    if (variantBadge) {
      variantBadge.textContent = game.variantLabel || '';
      variantBadge.classList.toggle('is-hidden', !game.variantLabel);
    }
    if (playWrap) {
      playWrap.hidden = this.#getActiveGameId?.() === game.id;
    }
    if (drawer) {
      drawer.heading = PUBLIC_COPY.arcade.guideDrawerTitle(game.title);
      drawer.open = true;
    }
    this.#onPauseSync?.();

    // 按需注册 <yukilog-prose>（公开站公共入口未预加载，确保直达 /arcade 也能正常渲染 LianMarkup）
    if (!customElements.get('yukilog-prose')) {
      await import('../../../shared/widgets/prose.js');
    }
    if (!this.#isConnected() || this.#game?.id !== game.id) return;
    if (host) {
      const prose = document.createElement('yukilog-prose');
      prose.contentHtml = guideHtml;
      host.replaceChildren(prose);
    }
  }
}
