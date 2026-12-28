/**
 * 管理端游戏厅管理双页签工作台：<yukilog-admin-arcade>
 * - Tab 1（游戏配置）：左侧 5 款游戏卡片（封面缩略图、一键上下架开关、排序上下移、榜首摘要与查看榜单直链）；
 *   右侧持久化配置与 LianMarkup 玩法/制作说明编辑器（<yukilog-editor> + Ctrl+E 实时预览 + 标点转换 + Ctrl+S 保存 + 未保存修改守卫）
 *   以及分模式榜单概况与清空榜单危险区；
 * - Tab 2（榜单记录）：共享 <yukilog-filter-bar> 按游戏/模式/排序/昵称检索全站上榜记录，展示结构化对局遥测与来源哈希，
 *   支持单条删除、勾选批量删除与贴底服务端分页 <yukilog-pager>；
 * - 全链路接入 `arcade` SSE 实时作用域：访客提交新成绩时静默刷新统计与榜单，绝不打断编辑中的说明草稿。
 */

import '../components/punctuation-modal.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { toast } from '../../shared/components/toast.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { adminApi } from '../api/client.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const QUERY_DEFAULTS = Object.freeze({
  tab: 'games',
  game: 'all',
  variant: 'all',
  sort: 'newest',
  q: '',
  page: 1,
});
const VALID_TABS = new Set(['games', 'scores']);
const VALID_SORTS = new Set(['newest', 'score_desc', 'oldest']);
const PAGE_SIZE = 15;

const COVER_MAP = Object.freeze({
  2048: '/static/public/arcade/art/2048.webp',
  2099: '/static/public/arcade/art/2099.webp',
  1999: '/static/public/arcade/art/1999.webp',
  2002: '/static/public/arcade/art/2002.webp',
  2067: '/static/public/arcade/art/2067.webp',
});

const sheet = await loadStyleSheet(new URL('./arcade.css', import.meta.url));

function fmtNumber(n) {
  return new Intl.NumberFormat('zh-CN').format(Number(n) || 0);
}

function fmtDuration(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return '';
  const totalSec = Math.round(num / 1000);
  const c = ADMIN_COPY.arcade;
  if (totalSec < 60) return c.durationSec(totalSec);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return c.durationMinSec(m, s);
}

function fmtScoreMeta(item) {
  const m = item?.meta && typeof item.meta === 'object' ? item.meta : {};
  const c = ADMIN_COPY.arcade;
  if (item.game === '2048') {
    const tile = Number(m.maxTile || 0);
    const moves = Number(m.moves || 0);
    return tile || moves ? c.meta2048(tile || '-', fmtNumber(moves)) : '';
  }
  if (item.game === '2099') {
    const wave = Number(m.wave || 0);
    const kills = Number(m.kills || 0);
    const wName = c.weapons2099[m.weapon] || '';
    return wave || kills ? c.meta2099(wave || 1, fmtNumber(kills), wName) : '';
  }
  if (item.game === '1999') {
    const lv = Number(m.level || 1);
    const killed = Number(m.killed || 0);
    return c.meta1999(lv, fmtNumber(killed), Boolean(m.cleared));
  }
  if (item.game === '2002') {
    const wpm = Number(m.wpm || 0);
    const acc = Number(m.accuracy || 0);
    const wave = Number(m.wave || 1);
    return c.meta2002(wpm, acc, wave);
  }
  if (item.game === '2067') {
    const dist = Number(m.maxDistance || 0);
    const six = Number(m.sixCount || 0);
    const seven = Number(m.sevenCount || 0);
    return c.meta2067(fmtNumber(dist), fmtNumber(six), fmtNumber(seven));
  }
  return '';
}

function rankTone(rank) {
  if (rank === 1) return 'warn';
  if (rank === 2) return 'primary';
  if (rank === 3) return 'secondary';
  return 'default';
}

function parsePage(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function draftSnapshot(draft) {
  if (!draft) return '';
  return JSON.stringify({
    enabled: Boolean(draft.enabled),
    sortOrder: Number.isFinite(Number(draft.sortOrder)) ? Number(draft.sortOrder) : 0,
    guideSource: String(draft.guideSource || ''),
  });
}

export class YukilogAdminArcade extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #tab = 'games';

  // Tab 1: 游戏配置
  #overviewLoading = true;
  #overviewError = false;
  #overview = null;
  #selectedGameId = '';
  #draft = null;
  #baselineSnap = '';
  #editorMode = 'write'; // 'write' | 'preview'
  #previewSeq = 0;
  #saving = false;

  // Tab 2: 榜单记录
  #filterGame = 'all';
  #filterVariant = 'all';
  #filterSort = 'newest';
  #filterQ = '';
  #page = 1;
  #scoresLoading = false;
  #scoresError = false;
  #scoresData = null;
  #scoresReqSeq = 0;
  #selectedIds = new Set();
  #searchTimer = 0;

  hasUnsavedChanges() {
    if (!this.#draft) return false;
    return draftSnapshot(this.#draft) !== this.#baselineSnap;
  }

  #emitDirty() {
    window.dispatchEvent(new CustomEvent('yukilog:dirty-change'));
    const saveBtn = this.$('#btn-save-game');
    if (saveBtn) {
      saveBtn.disabled = this.#saving || !this.hasUnsavedChanges();
      saveBtn.loading = this.#saving;
    }
  }

  #hydrateFromQuery(params = readHashParams()) {
    const tab = params.get('tab') || QUERY_DEFAULTS.tab;
    this.#tab = VALID_TABS.has(tab) ? tab : QUERY_DEFAULTS.tab;
    this.#filterGame = params.get('game') || QUERY_DEFAULTS.game;
    this.#filterVariant = params.get('variant') || QUERY_DEFAULTS.variant;
    const sort = params.get('sort') || QUERY_DEFAULTS.sort;
    this.#filterSort = VALID_SORTS.has(sort) ? sort : QUERY_DEFAULTS.sort;
    this.#filterQ = params.get('q') || QUERY_DEFAULTS.q;
    this.#page = parsePage(params.get('page'));
  }

  #syncHash() {
    writeHashParams(
      '#/arcade',
      {
        tab: this.#tab,
        game: this.#tab === 'scores' ? this.#filterGame : QUERY_DEFAULTS.game,
        variant: this.#tab === 'scores' ? this.#filterVariant : QUERY_DEFAULTS.variant,
        sort: this.#tab === 'scores' ? this.#filterSort : QUERY_DEFAULTS.sort,
        q: this.#tab === 'scores' ? this.#filterQ : QUERY_DEFAULTS.q,
        page: this.#tab === 'scores' ? this.#page : QUERY_DEFAULTS.page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevTab = this.#tab;
    const prevScoreSig = `${this.#filterGame}|${this.#filterVariant}|${this.#filterSort}|${this.#filterQ}|${this.#page}`;
    this.#hydrateFromQuery(params);
    this.#syncTabs();
    this.#syncScoreFiltersUi();
    const nextScoreSig = `${this.#filterGame}|${this.#filterVariant}|${this.#filterSort}|${this.#filterQ}|${this.#page}`;
    if (this.#tab === 'scores' && (prevTab !== 'scores' || prevScoreSig !== nextScoreSig)) {
      this.#selectedIds.clear();
      void this.#loadScores();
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
          if (this.#tab === 'scores') void this.#loadScores({ silent: true });
        }
      },
      { signal: this.signal },
    );
    void this.#loadOverview();
    if (this.#tab === 'scores') {
      void this.#loadScores();
    }
  }

  onDisconnect() {
    clearTimeout(this.#searchTimer);
    this.#searchTimer = 0;
  }

  #onKeyDown = (event) => {
    if (this.#tab === 'games' && (event.ctrlKey || event.metaKey)) {
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        if (this.hasUnsavedChanges() && !this.#saving) {
          void this.#saveCurrentGame();
        }
        return;
      }
      if (key === 'e') {
        event.preventDefault();
        this.#setEditorMode(this.#editorMode === 'write' ? 'preview' : 'write');
        return;
      }
    }

    if (this.#tab === 'scores' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      for (const n of path) {
        const tag = n?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'YUKILOG-INPUT' || n?.isContentEditable) return;
      }
      const totalPages = this.#scoresData?.totalPages || 1;
      if (totalPages <= 1) return;
      const next = event.key === 'ArrowLeft' ? this.#page - 1 : this.#page + 1;
      if (next >= 1 && next <= totalPages) {
        event.preventDefault();
        this.#page = next;
        this.#selectedIds.clear();
        this.#syncHash();
        void this.#loadScores();
      }
    }
  };

  /* ==================== 数据加载 ==================== */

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
      const currentExists = games.some((g) => g.id === this.#selectedGameId);
      if (!currentExists && games.length > 0) {
        this.#selectGame(games[0].id, { skipConfirm: true });
      } else if (currentExists && !this.hasUnsavedChanges()) {
        const fresh = games.find((g) => g.id === this.#selectedGameId);
        if (fresh) this.#loadDraftFromGame(fresh);
      }
    } catch {
      if (!this.isConnected) return;
      if (!silent) this.#overviewError = true;
    } finally {
      if (this.isConnected) {
        this.#overviewLoading = false;
        this.#syncHeaderChrome();
        this.#renderGamesList();
        this.#renderEditorMeta();
        this.#syncScoreFiltersUi();
      }
    }
  }

  async #loadScores({ silent = false } = {}) {
    const seq = ++this.#scoresReqSeq;
    if (!silent) {
      this.#scoresLoading = true;
      this.#scoresError = false;
      this.#renderScoresTable();
    }
    try {
      const data = await adminApi.listArcadeScores({
        game: this.#filterGame,
        variant: this.#filterVariant,
        q: this.#filterQ,
        sort: this.#filterSort,
        page: this.#page,
        pageSize: PAGE_SIZE,
      });
      if (seq !== this.#scoresReqSeq || !this.isConnected) return;
      this.#scoresData = data;
      this.#scoresError = false;
      if (data.page && data.page !== this.#page) {
        this.#page = data.page;
      }
      const validIds = new Set((data.items || []).map((i) => i.id));
      for (const id of [...this.#selectedIds]) {
        if (!validIds.has(id)) this.#selectedIds.delete(id);
      }
    } catch {
      if (seq !== this.#scoresReqSeq || !this.isConnected) return;
      if (!silent) this.#scoresError = true;
    } finally {
      if (seq === this.#scoresReqSeq && this.isConnected) {
        this.#scoresLoading = false;
        this.#renderScoresTable();
        this.#syncBatchBar();
      }
    }
  }

  /* ==================== Tab 1：游戏选择、编辑、上下架与排序 ==================== */

  #selectedGame() {
    return (this.#overview?.games || []).find((g) => g.id === this.#selectedGameId) || null;
  }

  #loadDraftFromGame(game) {
    if (!game) return;
    this.#selectedGameId = game.id;
    this.#draft = {
      enabled: Boolean(game.enabled),
      sortOrder: Number.isFinite(Number(game.sortOrder)) ? Number(game.sortOrder) : 0,
      guideSource: String(game.guideSource || ''),
    };
    this.#baselineSnap = draftSnapshot(this.#draft);

    const enabledToggle = this.$('#cfg-enabled');
    if (enabledToggle) enabledToggle.checked = this.#draft.enabled;
    const sortInput = this.$('#cfg-sort');
    if (sortInput) sortInput.value = String(this.#draft.sortOrder);
    const editor = this.$('#cfg-editor');
    if (editor && editor.value !== this.#draft.guideSource) {
      editor.value = this.#draft.guideSource;
    }
    this.#emitDirty();
    if (this.#editorMode === 'preview') {
      void this.#refreshPreview();
    }
  }

  async #selectGame(gameId, { skipConfirm = false } = {}) {
    if (!gameId || gameId === this.#selectedGameId) return;
    if (!skipConfirm && this.hasUnsavedChanges()) {
      const s = ADMIN_COPY.shell;
      const ok = await confirmModal({
        title: s.unsavedTitle,
        message: s.unsavedConfirm,
        confirmText: s.unsavedLeave,
        cancelText: s.unsavedStay,
        tone: 'danger',
      });
      if (!ok) return;
    }
    const target = (this.#overview?.games || []).find((g) => g.id === gameId);
    if (!target) return;
    this.#loadDraftFromGame(target);
    this.#renderGamesList();
    this.#renderEditorMeta();
  }

  #patchGameInOverview(updated) {
    if (!this.#overview || !updated?.id) return;
    const nextGames = (this.#overview.games || []).map((g) => (g.id === updated.id ? updated : g));
    nextGames.sort((a, b) => a.sortOrder - b.sortOrder);
    this.#overview = {
      ...this.#overview,
      enabledGames: nextGames.filter((g) => g.enabled).length,
      totalEntries: nextGames.reduce((sum, g) => sum + Number(g.totalEntries || 0), 0),
      games: nextGames,
    };
  }

  async #saveCurrentGame() {
    const game = this.#selectedGame();
    if (!game || !this.#draft || this.#saving) return;
    const parsedOrder = Number.parseInt(String(this.#draft.sortOrder ?? '0'), 10);
    const sortOrder = Number.isFinite(parsedOrder) ? Math.max(-999, Math.min(999, parsedOrder)) : 0;

    this.#saving = true;
    this.#emitDirty();
    adminStore.markLocal('arcade');
    try {
      const updated = await adminApi.updateArcadeGame(game.id, {
        enabled: Boolean(this.#draft.enabled),
        sortOrder,
        guideSource: String(this.#draft.guideSource || ''),
      });
      this.#patchGameInOverview(updated);
      this.#loadDraftFromGame(updated);
      this.#syncHeaderChrome();
      this.#renderGamesList();
      this.#renderEditorMeta();
      toast.success(ADMIN_COPY.arcade.savedToast(updated.name));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
    } finally {
      this.#saving = false;
      this.#emitDirty();
    }
  }

  async #quickToggleEnabled(gameId, nextEnabled) {
    const game = (this.#overview?.games || []).find((g) => g.id === gameId);
    if (!game) return;
    const isCurrent = game.id === this.#selectedGameId;
    const payload = {
      enabled: Boolean(nextEnabled),
      sortOrder: isCurrent && this.#draft ? Number(this.#draft.sortOrder) || 0 : game.sortOrder,
      guideSource: isCurrent && this.#draft ? String(this.#draft.guideSource || '') : game.guideSource,
    };
    adminStore.markLocal('arcade');
    try {
      const updated = await adminApi.updateArcadeGame(game.id, payload);
      this.#patchGameInOverview(updated);
      if (isCurrent && this.#draft) {
        this.#draft.enabled = updated.enabled;
        this.#baselineSnap = draftSnapshot({
          enabled: updated.enabled,
          sortOrder: updated.sortOrder,
          guideSource: updated.guideSource,
        });
        const enabledToggle = this.$('#cfg-enabled');
        if (enabledToggle) enabledToggle.checked = updated.enabled;
        this.#emitDirty();
      }
      this.#syncHeaderChrome();
      this.#renderGamesList();
      this.#renderEditorMeta();
      toast.success(ADMIN_COPY.arcade.toggledToast(updated.name, updated.enabled));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
      this.#renderGamesList();
    }
  }

  async #moveGameOrder(gameId, delta) {
    const games = this.#overview?.games || [];
    const idx = games.findIndex((g) => g.id === gameId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= games.length) return;

    const reordered = [...games];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    adminStore.markLocal('arcade');
    try {
      await Promise.all(
        reordered.map((g, order) => {
          if (g.sortOrder === order) return Promise.resolve();
          const isCurrent = g.id === this.#selectedGameId;
          return adminApi.updateArcadeGame(g.id, {
            enabled: g.enabled,
            sortOrder: order,
            guideSource: isCurrent && this.#draft ? this.#draft.guideSource : g.guideSource,
          });
        }),
      );
      await this.#loadOverview({ silent: true });
      toast.success(ADMIN_COPY.arcade.reorderedToast);
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
    }
  }

  async #clearSelectedGameScores() {
    const game = this.#selectedGame();
    if (!game || !game.totalEntries) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.clearGameConfirmTitle(game.name),
      message: c.clearGameConfirmMsg(game.name, game.totalEntries),
      confirmText: c.clearGameConfirmBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      const res = await adminApi.clearArcadeGameScores(game.id);
      toast.success(c.clearedToast(game.name, res?.deleted ?? game.totalEntries));
      await this.#loadOverview({ silent: true });
      if (this.#scoresData) void this.#loadScores({ silent: true });
    } catch (error) {
      toast.error(error?.message || c.loadFailed);
    }
  }

  #setEditorMode(mode) {
    const next = mode === 'preview' ? 'preview' : 'write';
    this.#editorMode = next;
    const seg = this.$('#cfg-mode-seg');
    if (seg && seg.value !== next) seg.value = next;

    const editorWrap = this.$('#cfg-editor-wrap');
    const previewBox = this.$('#cfg-preview-box');
    const punctBtn = this.$('#btn-guide-punct');
    if (editorWrap) editorWrap.hidden = next !== 'write';
    if (previewBox) previewBox.hidden = next !== 'preview';
    if (punctBtn) punctBtn.hidden = next !== 'write';

    if (next === 'preview') {
      void this.#refreshPreview();
    }
  }

  async #refreshPreview() {
    const host = this.$('#cfg-preview-host');
    if (!host) return;
    const c = ADMIN_COPY.arcade;
    const src = String(this.#draft?.guideSource || '').trim();
    if (!src) {
      renderInto(host, html`<yukilog-empty text="${c.previewEmpty}"></yukilog-empty>`);
      return;
    }

    const seq = ++this.#previewSeq;
    renderInto(host, html`<p class="preview-status">${c.previewLoading}</p>`);
    try {
      const res = await adminApi.previewMarkup(this.#draft.guideSource);
      if (seq !== this.#previewSeq || !this.isConnected) return;
      const prose = document.createElement('yukilog-prose');
      prose.contentHtml = res?.html || '';
      host.replaceChildren(prose);
    } catch {
      if (seq !== this.#previewSeq || !this.isConnected) return;
      renderInto(host, html`<p class="preview-status is-error">${c.previewFailed}</p>`);
    }
  }

  /* ==================== Tab 2：榜单筛选与删除 ==================== */

  #jumpToScores(gameId = 'all', variant = 'all') {
    this.#tab = 'scores';
    this.#filterGame = gameId || 'all';
    this.#filterVariant = variant || 'all';
    this.#page = 1;
    this.#selectedIds.clear();
    this.#syncTabs();
    this.#syncScoreFiltersUi();
    this.#syncHash();
    void this.#loadScores();
  }

  async #deleteSingleScore(item) {
    if (!item?.id) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.deleteOneTitle,
      message: c.deleteOneMsg(item.nickname, item.gameName, fmtNumber(item.score), item.scoreUnit),
      confirmText: c.deleteBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      await adminApi.deleteArcadeScore(item.id);
      this.#selectedIds.delete(item.id);
      toast.success(c.deletedOneToast);
      await Promise.allSettled([this.#loadScores({ silent: true }), this.#loadOverview({ silent: true })]);
    } catch (error) {
      toast.error(error?.message || c.loadFailed);
    }
  }

  async #batchDeleteSelected() {
    const ids = [...this.#selectedIds];
    if (!ids.length) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.batchDeleteTitle(ids.length),
      message: c.batchDeleteMsg,
      confirmText: c.batchDeleteBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      const res = await adminApi.batchDeleteArcadeScores(ids);
      this.#selectedIds.clear();
      toast.success(c.batchDeletedToast(res?.deleted ?? ids.length));
      await Promise.allSettled([this.#loadScores({ silent: true }), this.#loadOverview({ silent: true })]);
    } catch (error) {
      toast.error(error?.message || c.loadFailed);
    }
  }

  /* ==================== 局部 DOM 渲染 ==================== */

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
    const host = this.$('#games-list-host');
    if (!host) return;
    const c = ADMIN_COPY.arcade;

    if (this.#overviewLoading && !this.#overview) {
      renderInto(host, html`<yukilog-skeleton lines="5" height="64"></yukilog-skeleton>`);
      return;
    }
    if (this.#overviewError && !this.#overview) {
      renderInto(
        host,
        html`
          <yukilog-empty text="${c.loadFailed}" variant="surface">
            <yukilog-button id="btn-retry-ov" size="sm" tone="primary" pill>
              <span>${c.retryBtn}</span>
            </yukilog-button>
          </yukilog-empty>
        `,
      );
      host.querySelector('#btn-retry-ov')?.addEventListener('click', () => void this.#loadOverview(), {
        signal: this.signal,
      });
      return;
    }

    const games = this.#overview?.games || [];
    renderInto(
      host,
      html`
        <div class="game-list">
          ${games.map((g, idx) => {
            const active = g.id === this.#selectedGameId;
            const hasGuide = Boolean(g.guideSource?.trim());
            const topText =
              g.topScore != null && g.topNickname
                ? c.topSummary(g.topNickname, fmtNumber(g.topScore), g.scoreUnit)
                : c.noRecordYet;
            return html`
              <article class="game-item ${active ? 'is-active' : ''} ${g.enabled ? '' : 'is-disabled'}" data-select-game="${g.id}">
                <div class="game-thumb-wrap">
                  <yukilog-cover src="${COVER_MAP[g.id] || ''}" alt="${g.name}" aspect="16/10"></yukilog-cover>
                </div>

                <div class="game-item-main">
                  <div class="game-item-head">
                    <strong class="game-item-title">${g.name}</strong>
                    <yukilog-badge size="xs" tone="${g.enabled ? 'success' : 'default'}">
                      ${g.enabled ? c.statusEnabled : c.statusDisabled}
                    </yukilog-badge>
                  </div>

                  <div class="game-item-meta">
                    <yukilog-badge size="xs" tone="${hasGuide ? 'primary' : 'default'}">
                      ${hasGuide ? c.hasGuideBadge : c.noGuideBadge}
                    </yukilog-badge>
                    <span class="game-item-stat">${c.entriesCount(g.totalEntries)}</span>
                  </div>

                  <p class="game-item-top">${topText}</p>

                  <div class="game-item-foot" data-stop-select>
                    <yukilog-toggle
                      size="sm"
                      ${g.enabled ? 'checked' : ''}
                      data-toggle-game="${g.id}"
                      aria-label="${g.name} ${c.fieldEnabled}"
                    ></yukilog-toggle>

                    <div class="game-item-btns">
                      <yukilog-button
                        size="xs"
                        tone="ghost"
                        icon
                        pill
                        data-move-up="${g.id}"
                        data-tip="${c.moveUpTip}"
                        ${idx === 0 ? 'disabled' : ''}
                      >
                        <yukilog-icon name="arrow-up" size="13"></yukilog-icon>
                      </yukilog-button>
                      <yukilog-button
                        size="xs"
                        tone="ghost"
                        icon
                        pill
                        data-move-down="${g.id}"
                        data-tip="${c.moveDownTip}"
                        ${idx === games.length - 1 ? 'disabled' : ''}
                      >
                        <yukilog-icon name="chevron-down" size="13"></yukilog-icon>
                      </yukilog-button>
                      <yukilog-button size="xs" tone="secondary" pill data-jump-scores="${g.id}">
                        <yukilog-icon name="trophy" size="12"></yukilog-icon>
                        <span>${c.viewScoresBtn}</span>
                      </yukilog-button>
                    </div>
                  </div>
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const card of host.querySelectorAll('[data-select-game]')) {
      card.addEventListener(
        'click',
        (event) => {
          if (event.target?.closest?.('[data-stop-select]')) return;
          void this.#selectGame(card.dataset.selectGame);
        },
        opts,
      );
    }
    for (const tog of host.querySelectorAll('[data-toggle-game]')) {
      tog.checked = Boolean(games.find((g) => g.id === tog.dataset.toggleGame)?.enabled);
      tog.addEventListener(
        'change',
        (event) => {
          event.stopPropagation();
          void this.#quickToggleEnabled(tog.dataset.toggleGame, Boolean(event.detail?.checked ?? tog.checked));
        },
        opts,
      );
    }
    for (const btn of host.querySelectorAll('[data-move-up]')) {
      btn.addEventListener('click', () => void this.#moveGameOrder(btn.dataset.moveUp, -1), opts);
    }
    for (const btn of host.querySelectorAll('[data-move-down]')) {
      btn.addEventListener('click', () => void this.#moveGameOrder(btn.dataset.moveDown, 1), opts);
    }
    for (const btn of host.querySelectorAll('[data-jump-scores]')) {
      btn.addEventListener('click', () => this.#jumpToScores(btn.dataset.jumpScores, 'all'), opts);
    }
  }

  #renderEditorMeta() {
    const game = this.#selectedGame();
    const c = ADMIN_COPY.arcade;
    const titleEl = this.$('#cfg-game-title');
    const subEl = this.$('#cfg-game-sub');
    const tagEl = this.$('#cfg-game-tag');
    const playLink = this.$('#cfg-play-link');
    const clearBtn = this.$('#btn-clear-scores');
    const variantHost = this.$('#cfg-variants-host');

    if (!game) return;
    if (titleEl) titleEl.textContent = game.name;
    if (subEl) subEl.textContent = game.subtitle;
    if (tagEl) tagEl.textContent = game.tag;
    if (playLink) {
      playLink.setAttribute('href', `/arcade?game=${encodeURIComponent(game.id)}`);
      playLink.classList.toggle('is-hidden', !game.enabled);
    }
    if (clearBtn) {
      clearBtn.disabled = !game.totalEntries;
    }

    if (variantHost) {
      const stats = game.variantStats || [];
      renderInto(
        variantHost,
        html`
          <div class="variant-grid">
            ${stats.map((st) => {
              const label = st.label || st.variant;
              const topText =
                st.topScore != null && st.topNickname
                  ? c.topSummary(st.topNickname, fmtNumber(st.topScore), game.scoreUnit)
                  : c.noRecordYet;
              return html`
                <div class="variant-card">
                  <div class="variant-card-head">
                    <strong>${label}</strong>
                    <yukilog-badge size="xs" tone="primary">${c.entriesCount(st.totalEntries)}</yukilog-badge>
                  </div>
                  <p class="variant-card-top">${topText}</p>
                  <yukilog-button
                    size="xs"
                    tone="ghost"
                    pill
                    data-jump-variant="${st.variant}"
                  >
                    <span>${c.variantFilterBtn}</span>
                    <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                </div>
              `;
            })}
          </div>
        `,
      );
      for (const btn of variantHost.querySelectorAll('[data-jump-variant]')) {
        btn.addEventListener(
          'click',
          () => this.#jumpToScores(game.id, btn.dataset.jumpVariant),
          { signal: this.signal },
        );
      }
    }
  }

  #syncScoreFiltersUi() {
    const c = ADMIN_COPY.arcade;
    const games = this.#overview?.games || [];
    const gameSel = this.$('#sc-game');
    if (gameSel) {
      gameSel.options = [
        { value: 'all', label: c.filterAllGames },
        ...games.map((g) => ({ value: g.id, label: g.name })),
      ];
      gameSel.value = this.#filterGame;
    }

    const varSel = this.$('#sc-variant');
    if (varSel) {
      const targetGame = games.find((g) => g.id === this.#filterGame) || null;
      const opts = [{ value: 'all', label: c.filterAllVariants }];
      if (targetGame) {
        for (const v of targetGame.variants || []) {
          opts.push({ value: v.id, label: v.label || v.id });
        }
      }
      varSel.options = opts;
      if (!opts.some((o) => o.value === this.#filterVariant)) {
        this.#filterVariant = 'all';
      }
      varSel.value = this.#filterVariant;
      if (opts.length <= 1) varSel.setAttribute('disabled', '');
      else varSel.removeAttribute('disabled');
    }

    const sortSel = this.$('#sc-sort');
    if (sortSel) sortSel.value = this.#filterSort;

    const searchInp = this.$('#sc-search');
    if (searchInp && searchInp.value !== this.#filterQ) {
      searchInp.value = this.#filterQ;
    }
  }

  #syncBatchBar() {
    const bar = this.$('#sc-batch-bar');
    const countEl = this.$('#sc-selected-count');
    const selectAll = this.$('#sc-select-all');
    const items = this.#scoresData?.items || [];
    const selected = this.#selectedIds.size;

    if (bar) bar.hidden = selected === 0;
    if (countEl) countEl.textContent = ADMIN_COPY.arcade.selectedCount(selected);
    if (selectAll) {
      selectAll.checked = items.length > 0 && items.every((i) => this.#selectedIds.has(i.id));
    }
  }

  #renderScoresTable() {
    const host = this.$('#scores-list-host');
    const footHost = this.$('#scores-pager-host');
    const infoEl = this.$('#scores-pager-info');
    if (!host) return;
    const c = ADMIN_COPY.arcade;

    if (this.#scoresLoading && !this.#scoresData) {
      renderInto(host, html`<yukilog-skeleton lines="6" height="52"></yukilog-skeleton>`);
      return;
    }
    if (this.#scoresError) {
      renderInto(
        host,
        html`
          <yukilog-empty text="${c.loadFailed}" variant="surface">
            <yukilog-button id="btn-retry-scores" size="sm" tone="primary" pill>
              <span>${c.retryBtn}</span>
            </yukilog-button>
          </yukilog-empty>
        `,
      );
      host.querySelector('#btn-retry-scores')?.addEventListener('click', () => void this.#loadScores(), {
        signal: this.signal,
      });
      return;
    }

    const items = this.#scoresData?.items || [];
    const total = Number(this.#scoresData?.total || 0);
    const totalPages = Math.max(1, Number(this.#scoresData?.totalPages || 1));

    if (infoEl) {
      infoEl.textContent = c.totalPagerInfo(fmtNumber(total), this.#page, totalPages);
    }

    if (!items.length) {
      renderInto(host, html`<yukilog-empty text="${c.emptyScores}" variant="surface"></yukilog-empty>`);
      footHost?.replaceChildren();
      return;
    }

    renderInto(
      host,
      html`
        <div class="score-list">
          ${items.map((item) => {
            const checked = this.#selectedIds.has(item.id);
            const metaText = fmtScoreMeta(item);
            const durText = fmtDuration(item.durationMs);
            return html`
              <article class="score-row ${checked ? 'is-selected' : ''}">
                <div class="score-row-check">
                  <yukilog-checkbox
                    data-check-id="${item.id}"
                    ${checked ? 'checked' : ''}
                    aria-label="${item.nickname}"
                  ></yukilog-checkbox>
                </div>

                <div class="score-row-rank">
                  <yukilog-badge size="xs" tone="${rankTone(item.rank)}">#${item.rank}</yukilog-badge>
                </div>

                <div class="score-row-main">
                  <div class="score-row-top">
                    <strong class="score-nick">${item.nickname}</strong>
                    <yukilog-badge size="xs" tone="primary">${item.gameName}</yukilog-badge>
                    <yukilog-badge size="xs" tone="default">${item.variantLabel}</yukilog-badge>
                    ${item.ipHashShort ? html`<span class="score-ip">#${item.ipHashShort}</span>` : ''}
                  </div>
                  <div class="score-row-sub">
                    ${metaText ? html`<span>${metaText}</span>` : ''}
                    ${durText ? html`<span>${durText}</span>` : ''}
                    <span>${formatDate(item.createdAt, true)}</span>
                  </div>
                </div>

                <div class="score-row-value">
                  <strong class="score-num">${fmtNumber(item.score)}</strong>
                  <span class="score-unit">${item.scoreUnit}</span>
                </div>

                <div class="score-row-actions">
                  <yukilog-button
                    size="xs"
                    tone="ghost"
                    icon
                    pill
                    data-del-score="${item.id}"
                    data-tip="${c.deleteBtn}"
                    aria-label="${c.deleteBtn}"
                  >
                    <yukilog-icon name="trash" size="14"></yukilog-icon>
                  </yukilog-button>
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const cb of host.querySelectorAll('[data-check-id]')) {
      cb.checked = this.#selectedIds.has(cb.dataset.checkId);
      cb.addEventListener(
        'change',
        (event) => {
          const id = cb.dataset.checkId;
          const isChecked = Boolean(event.detail?.checked ?? cb.checked);
          if (isChecked) this.#selectedIds.add(id);
          else this.#selectedIds.delete(id);
          cb.closest('.score-row')?.classList.toggle('is-selected', isChecked);
          this.#syncBatchBar();
        },
        opts,
      );
    }
    for (const btn of host.querySelectorAll('[data-del-score]')) {
      btn.addEventListener(
        'click',
        () => {
          const target = items.find((i) => i.id === btn.dataset.delScore);
          if (target) void this.#deleteSingleScore(target);
        },
        opts,
      );
    }

    if (footHost) {
      if (totalPages > 1) {
        renderInto(
          footHost,
          html`<yukilog-pager page="${this.#page}" total-pages="${totalPages}" scope="admin-arcade-scores"></yukilog-pager>`,
        );
        footHost.querySelector('yukilog-pager')?.addEventListener(
          'page-change',
          (event) => {
            const next = Number(event.detail?.page);
            if (next && next !== this.#page) {
              this.#page = next;
              this.#selectedIds.clear();
              this.#syncHash();
              void this.#loadScores();
            }
          },
          opts,
        );
      } else {
        footHost.replaceChildren();
      }
    }
  }

  /* ==================== 持久化模板与事件绑定 ==================== */

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ADMIN_COPY.arcade;
    const p = ADMIN_COPY.punctuation;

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

      <!-- Tab 1：游戏上下架、排序与 LianMarkup 玩法说明编辑器 -->
      <section class="arcade-games-pane" id="pane-games" ${this.#tab !== 'games' ? 'hidden' : ''}>
        <aside class="games-rail" id="games-list-host"></aside>

        <section class="game-editor-panel">
          <div class="editor-head">
            <div class="editor-head-meta">
              <div class="editor-title-row">
                <h2 class="editor-title" id="cfg-game-title">${c.editorHeading}</h2>
                <yukilog-badge id="cfg-game-tag" size="xs" tone="primary"></yukilog-badge>
              </div>
              <p class="editor-sub" id="cfg-game-sub"></p>
            </div>

            <div class="editor-head-actions">
              <a
                class="play-game-link"
                id="cfg-play-link"
                href="/arcade"
                target="_blank"
                rel="noopener"
                data-tip="${c.openPublicGameTip}"
              >
                <span>${c.openPublicGameBtn}</span>
                <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
              </a>
              <yukilog-button
                id="btn-save-game"
                size="sm"
                tone="primary"
                pill
                disabled
                data-tip="${c.saveShortcutTip}"
              >
                <yukilog-icon name="check" size="14"></yukilog-icon>
                <span>${c.saveBtn}</span>
              </yukilog-button>
            </div>
          </div>

          <div class="editor-config-bar">
            <div class="cfg-controls-left">
              <label class="cfg-toggle-wrap">
                <yukilog-toggle id="cfg-enabled"></yukilog-toggle>
                <span>${c.fieldEnabled}</span>
              </label>

              <div class="cfg-sort-wrap">
                <span class="cfg-label" data-tip="${c.sortOrderTip}">${c.fieldSortOrder}</span>
                <yukilog-input class="cfg-sort-input" id="cfg-sort" type="number" size="sm"></yukilog-input>
              </div>
            </div>

            <div class="cfg-controls-right">
              <yukilog-button
                id="btn-guide-punct"
                size="xs"
                tone="secondary"
                pill
                data-tip="${p.btnTip}"
              >
                <yukilog-icon name="sliders" size="13"></yukilog-icon>
                <span>${p.btnLabel}</span>
              </yukilog-button>
              <yukilog-segmented
                id="cfg-mode-seg"
                value="write"
                memory-key="admin:arcade-guide-mode"
                data-tip="${c.modeToggleTip}"
              ></yukilog-segmented>
            </div>
          </div>

          <div class="editor-stage">
            <div class="guide-editor-wrap" id="cfg-editor-wrap">
              <yukilog-editor id="cfg-editor" placeholder="${c.guidePlaceholder}"></yukilog-editor>
            </div>
            <div class="guide-preview-box" id="cfg-preview-box" hidden>
              <div id="cfg-preview-host"></div>
            </div>
          </div>

          <div class="editor-foot-section">
            <div class="editor-foot-head">
              <span class="foot-title">${c.variantBreakdownTitle}</span>
              <yukilog-button id="btn-clear-scores" size="xs" tone="danger" pill disabled>
                <yukilog-icon name="trash" size="12"></yukilog-icon>
                <span>${c.clearGameScoresBtn}</span>
              </yukilog-button>
            </div>
            <div id="cfg-variants-host"></div>
          </div>
        </section>
      </section>

      <!-- Tab 2：榜单与游玩记录 -->
      <section class="arcade-scores-pane" id="pane-scores" ${this.#tab !== 'scores' ? 'hidden' : ''}>
        <yukilog-filter-bar>
          <yukilog-input
            slot="start"
            class="scores-search"
            id="sc-search"
            size="sm"
            placeholder="${c.searchPlaceholder}"
          ></yukilog-input>
          <div class="scores-filters-left">
            <yukilog-select class="filter-select" id="sc-game" value="all"></yukilog-select>
            <yukilog-select class="filter-select" id="sc-variant" value="all"></yukilog-select>
            <yukilog-select class="filter-select" id="sc-sort" value="newest"></yukilog-select>
          </div>
          <div class="scores-filters-right" slot="end">
            <yukilog-button
              id="btn-sc-refresh"
              size="sm"
              tone="secondary"
              icon
              pill
              data-tip="${c.refreshBtn}"
              aria-label="${c.refreshBtn}"
            >
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
            </yukilog-button>
            <yukilog-button
              id="btn-sc-reset"
              size="sm"
              tone="ghost"
              icon
              pill
              data-tip="${c.resetFilterTip}"
              aria-label="${c.resetFilterTip}"
            >
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </yukilog-button>
          </div>
        </yukilog-filter-bar>

        <div class="scores-batch-bar" id="sc-batch-bar" hidden>
          <label class="batch-select-all">
            <yukilog-checkbox id="sc-select-all"></yukilog-checkbox>
            <span>${c.selectAllLabel}</span>
          </label>
          <span class="batch-count" id="sc-selected-count"></span>
          <yukilog-button id="btn-sc-batch-del" size="xs" tone="danger" pill>
            <yukilog-icon name="trash" size="12"></yukilog-icon>
            <span>${c.batchDeleteBtn}</span>
          </yukilog-button>
        </div>

        <div class="scores-body" id="scores-list-host"></div>

        <footer class="scores-foot">
          <span class="scores-pager-info" id="scores-pager-info"></span>
          <div id="scores-pager-host"></div>
        </footer>
      </section>

      <yukilog-punctuation-modal id="arcade-punct-modal"></yukilog-punctuation-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.arcade;
    const opts = { signal: this.signal };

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
        if (next === 'scores' && !this.#scoresData) {
          void this.#loadScores();
        }
      },
      opts,
    );

    const modeSeg = this.$('#cfg-mode-seg');
    if (modeSeg) {
      modeSeg.options = [
        { value: 'write', label: c.modeWrite },
        { value: 'preview', label: c.modePreview },
      ];
      modeSeg.value = this.#editorMode;
      modeSeg.addEventListener(
        'change',
        (event) => this.#setEditorMode(String(event.detail?.value || 'write')),
        opts,
      );
    }

    const enabledToggle = this.$('#cfg-enabled');
    enabledToggle?.addEventListener(
      'change',
      (event) => {
        if (!this.#draft) return;
        this.#draft.enabled = Boolean(event.detail?.checked ?? enabledToggle.checked);
        this.#emitDirty();
      },
      opts,
    );

    const sortInput = this.$('#cfg-sort');
    sortInput?.addEventListener(
      'input',
      (event) => {
        if (!this.#draft) return;
        const raw = String(event.detail?.value ?? sortInput.value ?? '0');
        const parsed = Number.parseInt(raw, 10);
        this.#draft.sortOrder = Number.isFinite(parsed) ? parsed : 0;
        this.#emitDirty();
      },
      opts,
    );

    const editor = this.$('#cfg-editor');
    editor?.addEventListener(
      'input',
      (event) => {
        if (!this.#draft) return;
        this.#draft.guideSource = String(event.detail?.value ?? editor.value ?? '');
        this.#emitDirty();
      },
      opts,
    );

    this.$('#btn-guide-punct')?.addEventListener(
      'click',
      () => {
        const modal = this.$('#arcade-punct-modal');
        if (modal && editor) modal.openForEditor(editor);
      },
      opts,
    );

    this.$('#btn-save-game')?.addEventListener('click', () => void this.#saveCurrentGame(), opts);
    this.$('#btn-clear-scores')?.addEventListener('click', () => void this.#clearSelectedGameScores(), opts);

    // Tab 2 筛选控件
    const sortSel = this.$('#sc-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'newest', label: c.sortNewest },
        { value: 'score_desc', label: c.sortScoreDesc },
        { value: 'oldest', label: c.sortOldest },
      ];
      sortSel.value = this.#filterSort;
    }
    this.#syncScoreFiltersUi();

    this.$('#sc-game')?.addEventListener(
      'change',
      (event) => {
        this.#filterGame = String(event.detail?.value || 'all');
        this.#filterVariant = 'all';
        this.#page = 1;
        this.#selectedIds.clear();
        this.#syncScoreFiltersUi();
        this.#syncHash();
        void this.#loadScores();
      },
      opts,
    );

    this.$('#sc-variant')?.addEventListener(
      'change',
      (event) => {
        this.#filterVariant = String(event.detail?.value || 'all');
        this.#page = 1;
        this.#selectedIds.clear();
        this.#syncHash();
        void this.#loadScores();
      },
      opts,
    );

    this.$('#sc-sort')?.addEventListener(
      'change',
      (event) => {
        const val = String(event.detail?.value || 'newest');
        this.#filterSort = VALID_SORTS.has(val) ? val : 'newest';
        this.#page = 1;
        this.#selectedIds.clear();
        this.#syncHash();
        void this.#loadScores();
      },
      opts,
    );

    const searchInp = this.$('#sc-search');
    searchInp?.addEventListener(
      'input',
      (event) => {
        this.#filterQ = String(event.detail?.value ?? searchInp.value ?? '');
        clearTimeout(this.#searchTimer);
        this.#searchTimer = setTimeout(() => {
          this.#page = 1;
          this.#selectedIds.clear();
          this.#syncHash();
          void this.#loadScores();
        }, 240);
      },
      opts,
    );

    this.$('#btn-sc-refresh')?.addEventListener('click', () => void this.#loadScores(), opts);
    this.$('#btn-sc-reset')?.addEventListener(
      'click',
      () => {
        this.#filterGame = 'all';
        this.#filterVariant = 'all';
        this.#filterSort = 'newest';
        this.#filterQ = '';
        this.#page = 1;
        this.#selectedIds.clear();
        this.#syncScoreFiltersUi();
        this.#syncHash();
        void this.#loadScores();
      },
      opts,
    );

    const selectAll = this.$('#sc-select-all');
    selectAll?.addEventListener(
      'change',
      (event) => {
        const checked = Boolean(event.detail?.checked ?? selectAll.checked);
        const items = this.#scoresData?.items || [];
        if (checked) {
          for (const item of items) this.#selectedIds.add(item.id);
        } else {
          this.#selectedIds.clear();
        }
        this.#renderScoresTable();
        this.#syncBatchBar();
      },
      opts,
    );

    this.$('#btn-sc-batch-del')?.addEventListener('click', () => void this.#batchDeleteSelected(), opts);

    if (this.#overview) {
      this.#renderGamesList();
      this.#renderEditorMeta();
    }
    if (this.#scoresData) {
      this.#renderScoresTable();
      this.#syncBatchBar();
    }
  }
}

defineElement('yukilog-admin-arcade', YukilogAdminArcade);
