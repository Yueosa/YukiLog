/**
 * 管理端游戏厅管理双页签工作台：<yukilog-admin-arcade>
 * - 宿主负责顶部页签与总览徽章、SSE `arcade` 实时同步、路由查询同步与快捷键分发；
 * - 左侧游戏轨道拆至 ./arcade/games-tab.js，右侧配置与 LianMarkup 说明编辑器拆至 ./arcade/config-drawer.js，
 *   Tab 2 榜单记录工作台拆至 ./arcade/records-tab.js。
 */

import '../../shared/widgets/punctuation-modal.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { adminApi } from '../api/client.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import {
  moveArcadeGameOrder,
  patchGameInOverview,
  renderGamesList,
} from './arcade/games-tab.js';
import {
  createGameConfigController,
  renderGameConfigPanel,
} from './arcade/config-drawer.js';
import {
  createRecordsTabController,
  renderRecordsPane,
} from './arcade/records-tab.js';

const QUERY_DEFAULTS = Object.freeze({
  tab: 'games',
  game: 'all',
  variant: 'all',
  sort: 'newest',
  q: '',
  page: 1,
});
const VALID_TABS = new Set(['games', 'scores']);

const sheet = await loadStyleSheet(new URL('./arcade.css', import.meta.url));

export class YukilogAdminArcade extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #tab = 'games';
  #overviewLoading = true;
  #overviewError = false;
  #overview = null;

  #config = createGameConfigController({
    root: this,
    isConnected: () => this.isConnected,
    getOverview: () => this.#overview,
    onGamePatched: (updated) => {
      this.#overview = patchGameInOverview(this.#overview, updated);
      this.#syncHeaderChrome();
      this.#renderGamesList();
      this.#config.renderMeta(this.signal);
    },
    onSelectionChanged: () => {
      this.#renderGamesList();
      this.#config.renderMeta(this.signal);
    },
    onJumpScores: (gameId, variant) => this.#jumpToScores(gameId, variant),
    onAfterClearScores: async () => {
      await this.#loadOverview({ silent: true });
      if (this.#records.loaded) void this.#records.load({ silent: true });
    },
  });

  #records = createRecordsTabController({
    root: this,
    isConnected: () => this.isConnected,
    getSignal: () => this.signal,
    getOverview: () => this.#overview,
    onSyncHash: () => this.#syncHash(),
    onReloadOverview: () => this.#loadOverview({ silent: true }),
  });

  hasUnsavedChanges() {
    return this.#config.hasUnsavedChanges();
  }

  #hydrateFromQuery(params = readHashParams()) {
    const tab = params.get('tab') || QUERY_DEFAULTS.tab;
    this.#tab = VALID_TABS.has(tab) ? tab : QUERY_DEFAULTS.tab;
    this.#records.hydrateFromQuery(params, QUERY_DEFAULTS);
  }

  #syncHash() {
    const q = this.#records.getQueryFields();
    writeHashParams(
      '#/arcade',
      {
        tab: this.#tab,
        game: this.#tab === 'scores' ? q.game : QUERY_DEFAULTS.game,
        variant: this.#tab === 'scores' ? q.variant : QUERY_DEFAULTS.variant,
        sort: this.#tab === 'scores' ? q.sort : QUERY_DEFAULTS.sort,
        q: this.#tab === 'scores' ? q.q : QUERY_DEFAULTS.q,
        page: this.#tab === 'scores' ? q.page : QUERY_DEFAULTS.page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevTab = this.#tab;
    const prevSig = this.#records.getQuerySig();
    this.#hydrateFromQuery(params);
    this.#syncTabs();
    this.#records.syncFiltersUi();
    if (this.#tab === 'scores' && (prevTab !== 'scores' || prevSig !== this.#records.getQuerySig())) {
      this.#records.clearSelection();
      void this.#records.load();
    }
  }

  onConnect() {
    this.#hydrateFromQuery();
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    adminStore.addEventListener(
      'change',
      (event) => {
        const detail = event.detail || {};
        if (detail.kind === 'sse-sync') {
          const scopes = Array.isArray(detail.scopes) ? detail.scopes : [];
          if (!scopes.includes('arcade')) return;
          void this.#loadOverview({ silent: true });
          if (this.#tab === 'scores') void this.#records.load({ silent: true });
        }
      },
      { signal: this.signal },
    );
    void this.#loadOverview();
    if (this.#tab === 'scores') void this.#records.load();
  }

  onDisconnect() {
    this.#records.dispose();
  }

  #onKeyDown = (event) => {
    if (this.#tab === 'games' && (event.ctrlKey || event.metaKey)) {
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        if (this.hasUnsavedChanges() && !this.#config.saving) {
          void this.#config.saveCurrent();
        }
        return;
      }
      if (key === 'e') {
        event.preventDefault();
        this.#config.toggleEditorMode();
        return;
      }
    }

    if (this.#tab === 'scores') {
      this.#records.handleKeyDown(event);
    }
  };

  async #loadOverview({ silent = false } = {}) {
    if (!silent) {
      this.#overviewLoading = true;
      this.#overviewError = false;
      this.#renderGamesList();
    }
    try {
      const data = await adminApi.listArcadeGames();
      if (!this.isConnected) return;
      this.#overview = data;
      this.#overviewError = false;

      const games = data?.games || [];
      const currentExists = games.some((g) => g.id === this.#config.selectedGameId);
      if (!currentExists && games.length > 0) {
        void this.#config.selectGame(games[0].id, { skipConfirm: true });
      } else if (currentExists && !this.hasUnsavedChanges()) {
        const fresh = games.find((g) => g.id === this.#config.selectedGameId);
        if (fresh) this.#config.loadDraftFromGame(fresh);
      }
    } catch {
      if (!this.isConnected) return;
      if (!silent) this.#overviewError = true;
    } finally {
      if (this.isConnected) {
        this.#overviewLoading = false;
        this.#syncHeaderChrome();
        this.#renderGamesList();
        this.#config.renderMeta(this.signal);
        this.#records.syncFiltersUi();
      }
    }
  }

  #jumpToScores(gameId = 'all', variant = 'all') {
    this.#tab = 'scores';
    this.#records.applyJump(gameId, variant);
    this.#syncTabs();
    this.#syncHash();
    void this.#records.load();
  }

  #syncTabs() {
    const tabs = this.$('#arcade-tabs');
    if (tabs && tabs.value !== this.#tab) tabs.value = this.#tab;
    const gamesPane = this.$('#pane-games');
    const scoresPane = this.$('#pane-scores');
    if (gamesPane) gamesPane.hidden = this.#tab !== 'games';
    if (scoresPane) scoresPane.hidden = this.#tab !== 'scores';
  }

  #syncHeaderChrome() {
    const c = ADMIN_COPY.arcade;
    const ov = this.#overview;
    const tabs = this.$('#arcade-tabs');
    if (tabs) {
      tabs.items = [
        { value: 'games', label: c.tabGames, count: ov ? ov.totalGames : undefined },
        { value: 'scores', label: c.tabScores, count: ov ? ov.totalEntries : undefined },
      ];
      tabs.value = this.#tab;
    }
    const statGames = this.$('#stat-games');
    const statPlayers = this.$('#stat-players');
    if (statGames && ov) statGames.textContent = c.statGames(ov.enabledGames, ov.totalGames);
    if (statPlayers && ov) statPlayers.textContent = c.statPlayers(ov.uniquePlayers);
  }

  #renderGamesList() {
    renderGamesList({
      host: this.$('#games-list-host'),
      signal: this.signal,
      loading: this.#overviewLoading,
      error: this.#overviewError,
      overview: this.#overview,
      selectedGameId: this.#config.selectedGameId,
      onRetry: () => void this.#loadOverview(),
      onSelectGame: (id) => void this.#config.selectGame(id),
      onToggleEnabled: (id, next) => void this.#config.quickToggleEnabled(id, next),
      onMoveOrder: (id, delta) =>
        void moveArcadeGameOrder({
          overview: this.#overview,
          gameId: id,
          delta,
          selectedGameId: this.#config.selectedGameId,
          currentDraft: this.#config.draft,
          onReload: () => this.#loadOverview({ silent: true }),
        }),
      onJumpScores: (id, variant) => this.#jumpToScores(id, variant),
    });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ADMIN_COPY.arcade;

    return html`
      <header class="arcade-head-bar">
        <div class="head-left">
          <yukilog-tabs id="arcade-tabs" value="${this.#tab}" memory-key="admin:arcade-tabs"></yukilog-tabs>
          <yukilog-badge id="stat-games" size="sm" tone="primary">${c.statGames(0, 0)}</yukilog-badge>
          <yukilog-badge id="stat-players" size="sm" tone="secondary">${c.statPlayers(0)}</yukilog-badge>
        </div>

        <a class="visit-arcade-link" href="/arcade" target="_blank" rel="noopener">
          <yukilog-icon name="gamepad" size="14"></yukilog-icon>
          <span>${c.visitPublicBtn}</span>
          <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
        </a>
      </header>

      <section class="arcade-games-pane" id="pane-games" ${this.#tab !== 'games' ? 'hidden' : ''}>
        <aside class="games-rail" id="games-list-host"></aside>
        ${renderGameConfigPanel()}
      </section>

      ${renderRecordsPane(this.#tab !== 'scores')}

      <yukilog-punctuation-modal id="arcade-punct-modal"></yukilog-punctuation-modal>
    `;
  }

  onRendered() {
    this.#syncHeaderChrome();
    this.#syncTabs();

    this.$('#arcade-tabs')?.addEventListener(
      'change',
      (event) => {
        const next = String(event.detail?.value || 'games');
        if (!VALID_TABS.has(next) || next === this.#tab) return;
        this.#tab = next;
        this.#syncTabs();
        this.#syncHash();
        if (next === 'scores' && !this.#records.loaded) void this.#records.load();
      },
      { signal: this.signal },
    );

    this.#config.bind(this.signal);
    this.#records.bind(this.signal);

    if (this.#overview) {
      this.#renderGamesList();
      this.#config.renderMeta(this.signal);
    }
  }
}

defineElement('yukilog-admin-arcade', YukilogAdminArcade);
