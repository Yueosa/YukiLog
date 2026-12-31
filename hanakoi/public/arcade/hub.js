/**
 * 夜航电玩厅大厅 + 全屏沉浸舞台宿主：<yukilog-arcade-hub>
 * - Mode 1（大厅模式）：沿用全站 `<yukilog-page-head compact>` 刊头画幅，委托 ./hub/game-card.js 渲染海报卡与分页器；
 * - Mode 2（真·全屏沉浸舞台）：委托 ./hub/cinema-stage.js 托管全屏 HUD、省电底色与游戏插件生命周期；
 * - 统一全站榜单与玩法说明抽屉分别委托 ./hub/leaderboard-drawer.js 与 ./hub/guide-drawer.js 托管。
 */

import '../widgets/page-head.js';
import './save-modal.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import {
  animateEntrance,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
} from '../../shared/core/motion.js';
import { parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/ui/toast.js';
import { publicApi } from '../api/client.js';
import { ARCADE_GAMES, findArcadeGame } from './registry.js';
import { listAllSavedSlots, setLastVariant } from './saves.js';
import { renderPlayableGrid } from './hub/game-card.js';
import { ArcadeCinemaController, renderCinemaStage } from './hub/cinema-stage.js';
import { ArcadeLeaderboardController, renderLeaderboardDrawer } from './hub/leaderboard-drawer.js';
import { ArcadeGuideController, renderGuideDrawer } from './hub/guide-drawer.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./hub.css', import.meta.url));
const PAGE_SIZE = 4;

export class YukilogArcadeHub extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];

  #shellMounted = false;
  #site = null;
  #revealed = isReducedMotion();

  #catalogLoading = true;
  #catalogLoaded = false;
  #catalogById = new Map();
  #catalogOrder = [];
  #page = 1;
  #pendingDeepLink = null;
  #mobileQuery = null;
  #isMobileDevice = false;

  #cinema = new ArcadeCinemaController({
    getRoot: () => this.root,
    isConnected: () => this.isConnected,
    getSignal: () => this.signal,
    hasGuideFor: (id) => Boolean(this.#catalogById.get(id)?.guideHtml),
    onDocumentTitleSync: () => this.#syncDocumentTitle(),
    onPauseSync: () => this.#syncPausedState(),
    onStateChanged: (gameId) => this.#leaderboard.onGameStateChanged(gameId),
    onOpenLeaderboard: (game, opts) => this.#leaderboard.openFor(game, opts),
    onOpenGuide: (game) => void this.#guide.openFor(game),
    onOpenSaves: () => this.#openSaveManager(),
    onCloseOverlays: () => {
      this.#leaderboard.close();
      this.#guide.close();
      const saveModal = this.$('#arcade-save-modal');
      if (saveModal?.open) saveModal.close();
    },
    onLobbyRestored: () => {
      this.#syncSaveManagerButton();
      this.#renderPlayableGrid();
      void this.#loadCatalog();
    },
  });

  #leaderboard = new ArcadeLeaderboardController({
    getRoot: () => this.root,
    isConnected: () => this.isConnected,
    getSignal: () => this.signal,
    getCatalogItem: (id) => this.#catalogById.get(id) || null,
    getCinemaContext: () => this.#cinema.getContext(),
    onPauseSync: () => this.#syncPausedState(),
    onPlayGame: (game) => void this.#cinema.enter(game),
    onCatalogRefresh: () => void this.#loadCatalog(),
  });

  #guide = new ArcadeGuideController({
    getRoot: () => this.root,
    isConnected: () => this.isConnected,
    getCatalogItem: (id) => this.#catalogById.get(id) || null,
    getActiveGameId: () => (this.#cinema.active ? this.#cinema.game?.id || '' : ''),
    onPauseSync: () => this.#syncPausedState(),
    onPlayGame: (game) => void this.#cinema.enter(game),
  });

  set site(val) {
    if (val === this.#site) return;
    this.#site = val || null;
    this.#syncDocumentTitle();
    this.#syncHead();
  }
  get site() {
    return this.#site;
  }

  onConnect() {
    this.#leaderboard.initFromPrefs();
    if (typeof window.matchMedia === 'function') {
      this.#mobileQuery = window.matchMedia('(max-width: 760px), (pointer: coarse)');
      this.#isMobileDevice = this.#mobileQuery.matches;
      this.#mobileQuery.addEventListener(
        'change',
        (event) => {
          this.#isMobileDevice = event.matches;
          this.#renderPlayableGrid();
        },
        { signal: this.signal },
      );
    }
    this.#syncDocumentTitle();
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    window.addEventListener('pagehide', this.#onPageHide, { signal: this.signal });
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    void this.#loadCatalog();
    notifyBootPageReady();
  }

  onDisconnect() {
    this.#cinema.disconnect();
  }

  #onPageHide = () => {
    this.#cinema.flushSave();
  };

  #syncPausedState() {
    const saveOpen = Boolean(this.$('#arcade-save-modal')?.open);
    this.#cinema.syncPausedState(this.#leaderboard.open || this.#guide.open || saveOpen);
  }

  #allEnabledGames() {
    if (!this.#catalogLoaded) return ARCADE_GAMES;
    const list = [];
    for (const id of this.#catalogOrder) {
      const spec = findArcadeGame(id);
      if (spec) list.push(spec);
    }
    return list;
  }

  #visibleGames() {
    const enabled = this.#allEnabledGames();
    if (!this.#isMobileDevice) return enabled;
    return enabled.filter((game) => game.mobileSupported !== false);
  }

  #syncSaveManagerButton() {
    const labelEl = this.$('#btn-open-saves-label');
    if (!labelEl) return;
    const count = listAllSavedSlots().length;
    const c = PUBLIC_COPY.arcade;
    labelEl.textContent = count > 0 ? c.saveManagerBtnWithCount(count) : c.saveManagerBtn;
  }

  #openSaveManager() {
    this.#cinema.flushSave();
    const modal = this.$('#arcade-save-modal');
    if (!modal) return;
    modal.openModal({ activeGameId: this.#cinema.active ? this.#cinema.game?.id || null : null });
    this.#syncPausedState();
  }

  #handleSaveChanged(detail) {
    this.#syncSaveManagerButton();
    this.#renderPlayableGrid();
    this.#leaderboard.syncNicknameFromPrefs();
    this.#cinema.handleSaveChanged(detail);
  }

  #handleSavePlay({ gameId, variant } = {}) {
    const game = findArcadeGame(gameId);
    if (!game) return;
    if (this.#catalogLoaded && !this.#catalogById.has(game.id)) {
      toast.info(PUBLIC_COPY.arcade.gameDisabledToast);
      return;
    }
    if (this.#isMobileDevice && game.mobileSupported === false) {
      toast.info(PUBLIC_COPY.arcade.mobileDesktopOnlyToast(game.title));
      return;
    }
    if (variant) setLastVariant(game.id, variant);
    if (this.#cinema.importSaveIfActive(game.id)) return;
    void this.#cinema.enter(game);
  }

  #syncDocumentTitle() {
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const base = PUBLIC_COPY.arcade.pageTitle;
    document.title = this.#cinema.active && this.#cinema.game
      ? `${this.#cinema.game.title} · ${base} · ${siteTitle}`
      : `${base} · ${siteTitle}`;
  }

  #syncHead() {
    const shell = this.$('.lobby-shell');
    const head = this.$('yukilog-page-head');
    const bg = this.#site?.mastheadUrl || '';
    if (shell) shell.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.lobby-shell')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance?.();
    if (this.#cinema.active) return;

    const cards = this.$$('#playable-grid > .arcade-card');
    if (cards.length) {
      animateEntrance(cards, {
        dx: 0,
        dy: 22,
        stagger: 80,
        duration: 480,
        delayBase: 70,
        scale: 0.985,
      });
    }
  }

  async #loadCatalog() {
    try {
      const res = await publicApi.arcadeGames();
      const map = new Map();
      const order = [];
      for (const item of res?.games || []) {
        if (item?.id) {
          map.set(item.id, item);
          order.push(item.id);
        }
      }
      this.#catalogById = map;
      this.#catalogOrder = order;
      this.#catalogLoaded = true;
    } catch {
      // 大厅卡片保留静态元数据兜底，不阻断游戏启动
    } finally {
      this.#catalogLoading = false;
      this.#renderPlayableGrid();
      this.#cinema.syncGuideButton();
      this.#leaderboard.onCatalogUpdated();

      if (this.#pendingDeepLink && !this.#cinema.active) {
        const { game, variant } = this.#pendingDeepLink;
        this.#pendingDeepLink = null;
        this.#launchDeepLink(game, variant);
      }
    }
  }

  #launchDeepLink(game, variant) {
    if (this.#catalogLoaded && !this.#catalogById.has(game.id)) {
      toast.info(PUBLIC_COPY.arcade.gameDisabledToast);
      return;
    }
    if (this.#isMobileDevice && game.mobileSupported === false) {
      toast.info(PUBLIC_COPY.arcade.mobileDesktopOnlyToast(game.title));
      return;
    }
    if (variant && game.variants?.some((v) => v.value === variant)) {
      setLastVariant(game.id, variant);
    }
    void this.#cinema.enter(game, { immediate: true });
  }

  #renderPlayableGrid() {
    const enabledGames = this.#allEnabledGames();
    const games = this.#visibleGames();
    const res = renderPlayableGrid({
      host: this.$('#playable-grid'),
      pagerHost: this.$('#arcade-pager-host'),
      headStat: this.$('#head-games-stat'),
      mobileNote: this.$('#arcade-mobile-note'),
      games,
      enabledCount: enabledGames.length,
      page: this.#page,
      pageSize: PAGE_SIZE,
      catalogById: this.#catalogById,
      catalogLoading: this.#catalogLoading,
      signal: this.signal,
      onOpenGuide: (game) => void this.#guide.openFor(game),
      onOpenLeaderboard: (game, opts) => this.#leaderboard.openFor(game, opts),
      onPlayGame: (game) => void this.#cinema.enter(game),
      onPageChange: (next) => {
        this.#page = next;
        this.#renderPlayableGrid();
      },
    });
    this.#page = res.page;
  }

  #onKeyDown = (event) => {
    if (event.defaultPrevented) return;

    const saveModal = this.$('#arcade-save-modal');
    if (event.key === 'Escape') {
      if (saveModal?.open) {
        event.preventDefault();
        saveModal.close();
        return;
      }
      if (this.#guide.open) {
        event.preventDefault();
        this.#guide.close();
        return;
      }
      if (this.#leaderboard.open) {
        event.preventDefault();
        this.#leaderboard.close();
        return;
      }
      if (this.#cinema.active) {
        event.preventDefault();
        this.#cinema.exit();
      }
      return;
    }

    // 大厅分页键盘左右翻页（仅大厅态、未开抽屉或存档弹窗、非输入框聚焦时响应）
    if (
      !this.#cinema.active &&
      !this.#leaderboard.open &&
      !this.#guide.open &&
      !saveModal?.open &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      const tag = event.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      const totalPages = Math.max(1, Math.ceil(this.#visibleGames().length / PAGE_SIZE));
      if (totalPages <= 1) return;
      const next = event.key === 'ArrowLeft' ? this.#page - 1 : this.#page + 1;
      if (next >= 1 && next <= totalPages) {
        event.preventDefault();
        this.#page = next;
        this.#renderPlayableGrid();
      }
    }
  };

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.arcade;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="lobby-shell ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head
          compact
          staged
          heading="${c.title}"
          lead="${c.subtitle}"
          bg="${bg}"
        >
          <div slot="bottom-right" class="head-right-group">
            <yukilog-button
              id="btn-open-saves"
              class="head-save-btn"
              size="sm"
              tone="secondary"
              pill
            >
              <yukilog-icon name="download" size="14"></yukilog-icon>
              <span id="btn-open-saves-label">${c.saveManagerBtn}</span>
            </yukilog-button>
            <span class="head-stat" id="head-games-stat">${c.totalGamesStat(ARCADE_GAMES.length)}</span>
          </div>
        </yukilog-page-head>

        <section class="arcade-stage">
          <div class="arcade-grid ${ARCADE_GAMES.length === 1 ? 'is-single' : ''}" id="playable-grid"></div>
          <p class="arcade-mobile-note" id="arcade-mobile-note" hidden></p>
          <div class="arcade-pager-host" id="arcade-pager-host"></div>
        </section>
      </main>

      ${renderCinemaStage()}
      ${renderLeaderboardDrawer()}
      ${renderGuideDrawer()}
      <yukilog-arcade-save-modal id="arcade-save-modal"></yukilog-arcade-save-modal>
    `;
  }

  onRendered() {
    this.#syncHead();
    this.#syncSaveManagerButton();
    this.#renderPlayableGrid();
    if (this.#revealed) {
      this.$('yukilog-page-head')?.playEntrance?.();
    }

    const opts = { signal: this.signal };
    this.$('#btn-open-saves')?.addEventListener('click', () => this.#openSaveManager(), opts);

    this.#cinema.bindRendered(this.signal);
    this.#leaderboard.bindRendered(this.signal);
    this.#guide.bindRendered(this.signal);

    const saveModal = this.$('#arcade-save-modal');
    saveModal?.addEventListener('close', () => this.#syncPausedState(), opts);
    saveModal?.addEventListener('arcade-save-changed', (event) => this.#handleSaveChanged(event.detail), opts);
    saveModal?.addEventListener('arcade-save-play', (event) => this.#handleSavePlay(event.detail), opts);

    // 若通过 /arcade?game=2048&variant=4x4 直达，等目录核验上架状态后再进入（防止打开已下架游戏）
    const query = parseQuery();
    const requestedGame = findArcadeGame(query.get('game') || '');
    const requestedVariant = query.get('variant') || '';
    if (requestedGame && !this.#cinema.active) {
      if (this.#catalogLoaded) {
        this.#launchDeepLink(requestedGame, requestedVariant);
      } else {
        this.#pendingDeepLink = { game: requestedGame, variant: requestedVariant };
      }
    }
  }
}

defineElement('yukilog-arcade-hub', YukilogArcadeHub);
