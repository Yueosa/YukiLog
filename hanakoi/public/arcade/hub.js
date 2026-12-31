/**
 * 夜航电玩厅大厅 + 真·全屏沉浸舞台 + 全站统一榜单抽屉：<yukilog-arcade-hub>
 * - Mode 1（大厅模式）：沿用全站 `<yukilog-page-head compact>` 刊头画幅，直出高对比度视觉海报游戏卡
 *   （支持真实封面图或各游戏专属暗夜视觉封面预览），零「开发中/筹备中」占位冗余；
 * - Mode 2（真·全屏沉浸舞台 100vw × 100dvh）：派发 `yukilog:arcade-fullscreen` 隐去全站顶栏与回顶按钮，
 *   锁定页面滚动，顶部仅留细长半透 HUD 栏，中央懒加载挂载游戏插件且打开榜单抽屉时 100% 保持游戏存活；
 * - 统一全站榜单抽屉：<yukilog-drawer placement="right"> 位于全屏舞台之上，通过 `gameSpec.formatMetrics(entry)` 适配任意游戏。
 */

import '../components/page-head.js';
import './save-modal.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateEntrance,
  getHeroBackdrop,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
  runSceneTransition,
} from '../../shared/core/motion.js';
import { parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { publicApi } from '../api/client.js';
import { formatArcadeNumber } from './catalog.js';
import { ARCADE_GAMES, findArcadeGame } from './registry.js';
import {
  getArcadePrefs,
  getLastVariant,
  getPreferredGameSave,
  listAllSavedSlots,
  patchArcadePrefs,
  setGameSaveSlot,
  setLastVariant,
} from './saves.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./hub.css', import.meta.url));
const PAGE_SIZE = 4;

function rankBadgeTone(rank) {
  if (rank === 1) return 'warn';
  if (rank === 2) return 'primary';
  if (rank === 3) return 'secondary';
  return 'default';
}

function previewTileClass(val) {
  if (!val) return 'preview-tile is-empty';
  if (val >= 2048) return 'preview-tile t-2048';
  if (val >= 1024) return 'preview-tile t-1024';
  if (val >= 512) return 'preview-tile t-512';
  if (val >= 256) return 'preview-tile t-256';
  if (val >= 128) return 'preview-tile t-128';
  if (val >= 64) return 'preview-tile t-64';
  if (val >= 16) return 'preview-tile t-mid';
  return 'preview-tile t-low';
}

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
  #guideGame = null;

  #cinemaActive = false;
  #cinemaSeq = 0;
  #cinemaTimer = 0;
  #activeGame = null;
  #activeGameEl = null;
  #activeState = null;
  #renderedMetricKeys = '';
  #restartConfirmOpen = false;
  #mobileQuery = null;
  #isMobileDevice = false;

  #lbGame = null;
  #lbVariant = '';
  #lbLoading = false;
  #lbError = false;
  #lbItems = [];
  #lbTotalEntries = 0;
  #lbReqSeq = 0;
  #nickname = '';
  #submitting = false;
  #submittedRuns = new Map();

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
    this.#nickname = getArcadePrefs().nickname || '';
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
    this.#flushActiveGameSave();
    clearTimeout(this.#cinemaTimer);
    this.#cinemaTimer = 0;
    this.#cinemaSeq += 1;
    this.#cinemaActive = false;
    this.#activeGame = null;
    this.#activeGameEl = null;
    this.#activeState = null;
    const lobby = this.$('.lobby-shell');
    if (lobby) lobby.hidden = false;
    document.documentElement.style.overflow = '';
    window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: false } }));
  }

  #onPageHide = () => {
    this.#flushActiveGameSave();
  };

  #flushActiveGameSave() {
    if (!this.#cinemaActive || !this.#activeGame || !this.#activeGameEl) return;
    if (typeof this.#activeGameEl.exportSave !== 'function') return;
    const snap = this.#activeGameEl.exportSave();
    if (snap) {
      setGameSaveSlot(this.#activeGame.id, snap.variant || this.#activeGame.defaultVariant, snap);
    }
  }

  #syncPausedState() {
    if (!this.#activeGameEl || !('paused' in this.#activeGameEl)) return;
    const drawerOpen = Boolean(this.$('#arcade-lb-drawer')?.open);
    const guideOpen = Boolean(this.$('#arcade-guide-drawer')?.open);
    const saveOpen = Boolean(this.$('#arcade-save-modal')?.open);
    this.#activeGameEl.paused = drawerOpen || guideOpen || saveOpen || this.#restartConfirmOpen;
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

  #hasActiveRunProgress() {
    const st = this.#activeState;
    if (!st) return false;
    if (Number(st.score) > 0) return true;
    if (Number(st.meta?.moves || 0) > 0) return true;
    if (Number(st.meta?.steps || 0) > 0) return true;
    if (Number(st.meta?.wave || 0) > 1) return true;
    if (Number(st.meta?.defeated || 0) > 0) return true;
    return false;
  }

  async #requestRestartGame() {
    if (!this.#cinemaActive || !this.#activeGame || !this.#activeGameEl) return;
    if (this.#restartConfirmOpen) return;

    const game = this.#activeGame;
    const hasProgress = this.#hasActiveRunProgress();
    if (!hasProgress) {
      this.#activeGameEl.restart?.();
      return;
    }

    const c = PUBLIC_COPY.arcade;
    const summary =
      this.#activeState && typeof game.formatRunSummary === 'function'
        ? game.formatRunSummary(this.#activeState)
        : '';

    this.#restartConfirmOpen = true;
    this.#syncPausedState();
    try {
      const confirmed = await confirmModal({
        title: c.restartConfirmTitle,
        message: c.restartConfirmMessage(game.title, summary),
        detail: c.restartConfirmDetail,
        confirmText: c.restartConfirmBtn,
        tone: 'danger',
      });
      if (confirmed && this.#cinemaActive && this.#activeGame?.id === game.id) {
        this.#activeGameEl?.restart?.();
      }
    } finally {
      this.#restartConfirmOpen = false;
      this.#syncPausedState();
    }
  }

  #syncCinemaGuideButton() {
    const btn = this.$('#btn-open-guide');
    if (!btn) return;
    const hasGuide = Boolean(this.#activeGame && this.#catalogById.get(this.#activeGame.id)?.guideHtml);
    btn.hidden = !hasGuide;
  }

  async #openGuide(game) {
    if (!game) return;
    const guideHtml = this.#catalogById.get(game.id)?.guideHtml || '';
    if (!guideHtml) return;
    this.#guideGame = game;

    const drawer = this.$('#arcade-guide-drawer');
    const host = this.$('#guide-prose-host');
    const playWrap = this.$('#guide-play-wrap');
    if (playWrap) {
      playWrap.hidden = Boolean(this.#cinemaActive && this.#activeGame?.id === game.id);
    }
    if (drawer) {
      drawer.heading = PUBLIC_COPY.arcade.guideDrawerTitle(game.title);
      drawer.open = true;
    }
    this.#syncPausedState();

    // 按需注册 <yukilog-prose>（公开站公共入口未预加载，确保直达 /arcade 也能正常渲染 LianMarkup）
    if (!customElements.get('yukilog-prose')) {
      await import('../../shared/components/prose.js');
    }
    if (!this.isConnected || this.#guideGame?.id !== game.id) return;
    if (host) {
      const prose = document.createElement('yukilog-prose');
      prose.contentHtml = guideHtml;
      host.replaceChildren(prose);
    }
  }

  #syncSaveManagerButton() {
    const labelEl = this.$('#btn-open-saves-label');
    if (!labelEl) return;
    const count = listAllSavedSlots().length;
    const c = PUBLIC_COPY.arcade;
    labelEl.textContent = count > 0 ? c.saveManagerBtnWithCount(count) : c.saveManagerBtn;
  }

  #openSaveManager() {
    this.#flushActiveGameSave();
    const modal = this.$('#arcade-save-modal');
    if (!modal) return;
    modal.openModal({ activeGameId: this.#cinemaActive ? this.#activeGame?.id || null : null });
    this.#syncPausedState();
  }

  #handleSaveChanged(detail) {
    this.#syncSaveManagerButton();
    this.#renderPlayableGrid();

    const savedNick = getArcadePrefs().nickname || '';
    if (savedNick && !this.#nickname) {
      this.#nickname = savedNick;
      const nickInput = this.$('#lb-nick');
      if (nickInput) nickInput.value = savedNick;
    }

    if (!this.#cinemaActive || !this.#activeGame || !this.#activeGameEl) return;
    const affected = Array.isArray(detail?.affectedGames) ? detail.affectedGames : [];
    if (!affected.includes(this.#activeGame.id)) return;

    if (detail.action === 'import') {
      const saved = getPreferredGameSave(this.#activeGame.id);
      if (saved && typeof this.#activeGameEl.importSave === 'function') {
        const ok = this.#activeGameEl.importSave(saved.data);
        if (ok) {
          toast.info(PUBLIC_COPY.arcade.saves.importReloadedCurrentToast(this.#activeGame.title));
        }
      }
      return;
    }

    if (detail.action === 'clear-all') {
      this.#activeGameEl.restart?.();
      return;
    }

    if (detail.action === 'delete') {
      const curVariant = this.#activeState?.variant || this.#activeGame.defaultVariant;
      if (!detail.deletedVariant || detail.deletedVariant === curVariant) {
        this.#activeGameEl.restart?.();
      }
    }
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
    if (this.#cinemaActive && this.#activeGame?.id === game.id) {
      const saved = getPreferredGameSave(game.id);
      if (saved) this.#activeGameEl?.importSave?.(saved.data);
      return;
    }
    void this.#enterCinema(game);
  }

  #syncDocumentTitle() {
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const base = PUBLIC_COPY.arcade.pageTitle;
    document.title = this.#cinemaActive && this.#activeGame
      ? `${this.#activeGame.title} · ${base} · ${siteTitle}`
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
    const shell = this.$('.lobby-shell');
    shell?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance?.();
    if (this.#cinemaActive) return;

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
      this.#syncCinemaGuideButton();
      if (this.$('#arcade-lb-drawer')?.open && this.#lbGame) {
        this.#syncLeaderboardVariants();
      }
      // 处理 URL 直达深链（避免下架游戏或移动端不支持的桌面游戏被强制打开）
      if (this.#pendingDeepLink && !this.#cinemaActive) {
        const { game, variant } = this.#pendingDeepLink;
        this.#pendingDeepLink = null;
        if (this.#catalogLoaded && !this.#catalogById.has(game.id)) {
          toast.info(PUBLIC_COPY.arcade.gameDisabledToast);
        } else if (this.#isMobileDevice && game.mobileSupported === false) {
          toast.info(PUBLIC_COPY.arcade.mobileDesktopOnlyToast(game.title));
        } else {
          if (variant && game.variants?.some((v) => v.value === variant)) {
            setLastVariant(game.id, variant);
          }
          void this.#enterCinema(game, { immediate: true });
        }
      }
    }
  }

  #renderCoverArtwork(game) {
    if (game.coverUrl) {
      return html`
        <img class="cover-photo" src="${game.coverUrl}" alt="${game.title}" loading="eager" decoding="async">
        <span class="cover-scrim" aria-hidden="true"></span>
      `;
    }

    if (game.coverKind === 'sakura-2048') {
      const tiles = game.coverTiles || [];
      return html`
        <span class="cover-aurora" aria-hidden="true"></span>
        <span class="cover-stars" aria-hidden="true">
          <span class="cover-star s1">✦</span>
          <span class="cover-star s2">♡</span>
          <span class="cover-star s3">✧</span>
          <span class="cover-star s4">✦</span>
        </span>
        <div class="cover-2048-stage" aria-hidden="true">
          <div class="cover-2048-board">
            ${tiles.map(
              (val) => html`<span class="${previewTileClass(val)}">${val || ''}</span>`,
            )}
          </div>
        </div>
        <span class="cover-scrim" aria-hidden="true"></span>
      `;
    }

    if (game.coverKind === 'sakura-2099') {
      return html`
        <span class="cover-aurora is-2099" aria-hidden="true"></span>
        <div class="cover-2099-stage" aria-hidden="true">
          <svg class="cover-2099-svg" viewBox="0 0 420 260" fill="none">
            <path class="c99-shield-arc" d="M 38 222 Q 210 194 382 222" />
            <path class="c99-wave-arc" d="M 116 184 A 118 118 0 0 1 304 184" />
            <path class="c99-wave-arc is-outer" d="M 82 152 A 164 164 0 0 1 338 152" />

            <line class="c99-laser-glow" x1="210" y1="214" x2="268" y2="82" />
            <line class="c99-laser-core" x1="210" y1="214" x2="268" y2="82" />
            <line class="c99-laser-fork" x1="268" y1="82" x2="334" y2="112" />
            <line class="c99-laser-fork" x1="268" y1="82" x2="220" y2="48" />

            <line class="c99-arrow" x1="202" y1="212" x2="114" y2="92" />
            <line class="c99-arrow is-sub" x1="206" y1="212" x2="154" y2="62" />
            <polyline class="c99-arc" points="218,214 176,154 148,136 116,96" />

            <polygon class="c99-boss" points="268,54 288,68 292,90 274,106 252,102 242,82 250,62" />
            <circle class="c99-boss-core" cx="268" cy="82" r="10" />
            <polygon class="c99-enemy is-sky" points="114,80 126,92 114,104 102,92" />
            <polygon class="c99-enemy is-accent" points="334,100 345,108 345,120 334,126 323,120 323,108" />
            <polygon class="c99-enemy is-warn" points="154,50 163,68 145,68" />
            <circle class="c99-fireball" cx="318" cy="64" r="14" />
            <circle class="c99-fireball-core" cx="318" cy="64" r="6" />

            <circle class="c99-turret-halo" cx="210" cy="222" r="28" />
            <circle class="c99-drone" cx="164" cy="216" r="6" />
            <circle class="c99-drone is-sakura" cx="256" cy="216" r="6" />
            <circle class="c99-turret-core" cx="210" cy="222" r="14" />
          </svg>
        </div>
        <span class="cover-scrim" aria-hidden="true"></span>
      `;
    }

    return html`
      <span class="cover-aurora" aria-hidden="true"></span>
      <span class="cover-fallback-emblem" aria-hidden="true">
        <yukilog-icon name="${game.icon}" size="44"></yukilog-icon>
      </span>
      <span class="cover-scrim" aria-hidden="true"></span>
    `;
  }

  #resolveCardRecord(game, stats) {
    const isMulti = (game.variants?.length || 1) > 1;
    const preferred = getLastVariant(game.id, game.defaultVariant);
    const variantStats = Array.isArray(stats?.variantStats) ? stats.variantStats : [];

    let picked = null;
    if (variantStats.length) {
      picked =
        variantStats.find((s) => s.variant === preferred && s.topScore != null && s.topNickname) ||
        variantStats.find((s) => s.variant === game.defaultVariant && s.topScore != null && s.topNickname) ||
        variantStats
          .filter((s) => s.topScore != null && s.topNickname)
          .sort((a, b) => Date.parse(b.topCreatedAt || 0) - Date.parse(a.topCreatedAt || 0))[0] ||
        null;
    }

    if (picked) {
      return {
        hasTop: true,
        topScore: picked.topScore,
        topNickname: picked.topNickname,
        topVariant: picked.variant,
        topVariantLabel: isMulti
          ? picked.label || game.variantShortName?.(picked.variant) || ''
          : '',
      };
    }

    const fallbackHas = stats?.topScore !== null && stats?.topScore !== undefined && Boolean(stats?.topNickname);
    const fallbackVariant = stats?.topVariant || preferred || game.defaultVariant;
    return {
      hasTop: fallbackHas,
      topScore: stats?.topScore ?? null,
      topNickname: stats?.topNickname || '',
      topVariant: fallbackVariant,
      topVariantLabel:
        fallbackHas && isMulti ? game.variantShortName?.(fallbackVariant) || '' : '',
    };
  }

  #renderPlayableGrid() {
    const host = this.$('#playable-grid');
    if (!host) return;
    const c = PUBLIC_COPY.arcade;
    const enabledGames = this.#allEnabledGames();
    const games = this.#visibleGames();
    const hiddenDesktopCount = Math.max(0, enabledGames.length - games.length);
    const headStat = this.$('#head-games-stat');
    if (headStat) headStat.textContent = c.totalGamesStat(games.length);
    const mobileNote = this.$('#arcade-mobile-note');
    if (mobileNote) {
      mobileNote.hidden = hiddenDesktopCount === 0;
      if (hiddenDesktopCount > 0) {
        mobileNote.textContent = c.mobileDesktopOnlyNote(hiddenDesktopCount);
      }
    }

    if (games.length === 0) {
      host.classList.add('is-single');
      renderInto(host, html`<yukilog-empty text="${c.lobbyEmpty}" variant="surface"></yukilog-empty>`);
      const pagerHost = this.$('#arcade-pager-host');
      pagerHost?.replaceChildren();
      return;
    }

    const totalPages = Math.max(1, Math.ceil(games.length / PAGE_SIZE));
    this.#page = Math.max(1, Math.min(this.#page, totalPages));
    const start = (this.#page - 1) * PAGE_SIZE;
    const pageGames = games.slice(start, start + PAGE_SIZE);
    host.classList.toggle('is-single', pageGames.length === 1 && totalPages === 1);

    renderInto(
      host,
      html`
        ${pageGames.map((game) => {
          const stats = this.#catalogById.get(game.id) || null;
          const totalEntries = Number(stats?.totalEntries || 0);
          const hasGuide = Boolean(stats?.guideHtml);
          const rec = this.#resolveCardRecord(game, stats);
          const hasTop = rec.hasTop;
          const savedSlot = getPreferredGameSave(game.id);
          const saveSummary = savedSlot && game.formatSaveSlot ? game.formatSaveSlot(savedSlot.data) : '';
          return html`
            <article class="arcade-card" data-theme="${game.theme || 'sakura'}">
              <div class="arcade-poster" data-play-game="${game.id}">
                ${this.#renderCoverArtwork(game)}

                <div class="poster-top">
                  <span class="cover-chips">
                    <span class="cover-chip">${game.tag}</span>
                    <span class="cover-chip is-mono">${game.variantLabel}</span>
                    ${savedSlot
                      ? html`
                          <span
                            class="cover-chip is-save"
                            data-tip="${c.resumeCardTip(saveSummary)}"
                            data-tip-pos="bottom"
                          >
                            ${c.resumeCardBadge}
                          </span>
                        `
                      : ''}
                  </span>

                  <div class="poster-record ${hasTop ? 'has-top' : ''}">
                    ${this.#catalogLoading && !stats
                      ? html`<span class="record-loading">…</span>`
                      : html`
                          <span class="record-trophy" aria-hidden="true">
                            <yukilog-icon name="trophy" size="13"></yukilog-icon>
                          </span>
                          <span class="record-main">
                            ${hasTop
                              ? rec.topVariantLabel
                                ? c.topRecordWithVariant(
                                    rec.topVariantLabel,
                                    rec.topNickname,
                                    formatArcadeNumber(rec.topScore),
                                    game.scoreUnit,
                                  )
                                : c.topRecord(
                                    rec.topNickname,
                                    formatArcadeNumber(rec.topScore),
                                    game.scoreUnit,
                                  )
                              : c.topRecordEmpty}
                          </span>
                          ${totalEntries > 0
                            ? html`<span class="record-count">${c.entriesStat(totalEntries)}</span>`
                            : ''}
                        `}
                  </div>
                </div>

                <div class="poster-bottom">
                  <div class="poster-meta">
                    <div class="arcade-title-row">
                      <span class="game-icon-chip" aria-hidden="true">
                        <yukilog-icon name="${game.icon}" size="18"></yukilog-icon>
                      </span>
                      <h2 class="game-title"><span>${game.title}</span></h2>
                    </div>
                    <p class="game-subtitle">${game.subtitle}</p>
                  </div>

                  <div class="arcade-actions">
                    ${hasGuide
                      ? html`
                          <yukilog-button
                            tone="secondary"
                            size="md"
                            icon
                            pill
                            class="poster-btn-guide"
                            data-guide-game="${game.id}"
                            data-tip="${c.guideTip}"
                            aria-label="${c.guideTip}"
                          >
                            <yukilog-icon name="book" size="14"></yukilog-icon>
                          </yukilog-button>
                        `
                      : ''}
                    <yukilog-button
                      tone="secondary"
                      size="md"
                      pill
                      class="poster-btn-lb"
                      data-lb-game="${game.id}"
                    >
                      <yukilog-icon name="trophy" size="14"></yukilog-icon>
                      <span>${c.leaderboardBtn}</span>
                    </yukilog-button>
                    <yukilog-button
                      tone="primary"
                      size="md"
                      pill
                      class="poster-btn-play"
                      data-play-game="${game.id}"
                    >
                      <yukilog-icon name="play" size="14"></yukilog-icon>
                      <span>${c.playBtn}</span>
                    </yukilog-button>
                  </div>
                </div>
              </div>
            </article>
          `;
        })}
      `,
    );

    for (const btn of host.querySelectorAll('[data-guide-game]')) {
      btn.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          const game = findArcadeGame(btn.dataset.guideGame);
          if (game) void this.#openGuide(game);
        },
        { signal: this.signal },
      );
    }

    for (const btn of host.querySelectorAll('[data-lb-game]')) {
      btn.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          const game = findArcadeGame(btn.dataset.lbGame);
          if (!game) return;
          const stats = this.#catalogById.get(game.id) || null;
          const rec = this.#resolveCardRecord(game, stats);
          this.#openLeaderboard(game, {
            initialVariant: rec.hasTop ? rec.topVariant : getLastVariant(game.id, game.defaultVariant),
          });
        },
        { signal: this.signal },
      );
    }

    for (const el of host.querySelectorAll('[data-play-game]')) {
      el.addEventListener(
        'click',
        (event) => {
          if (event.target?.closest?.('[data-lb-game], [data-guide-game]')) return;
          event.stopPropagation();
          const game = findArcadeGame(el.dataset.playGame);
          if (game) void this.#enterCinema(game);
        },
        { signal: this.signal },
      );
    }

    const pagerHost = this.$('#arcade-pager-host');
    if (pagerHost) {
      if (totalPages > 1) {
        renderInto(
          pagerHost,
          html`<yukilog-pager page="${this.#page}" total-pages="${totalPages}" scope="arcade-lobby"></yukilog-pager>`,
        );
        pagerHost.querySelector('yukilog-pager')?.addEventListener(
          'page-change',
          (event) => {
            const next = Number(event.detail?.page);
            if (next && next !== this.#page) {
              this.#page = next;
              this.#renderPlayableGrid();
            }
          },
          { signal: this.signal },
        );
      } else {
        pagerHost.replaceChildren();
      }
    }
  }

  async #enterCinema(game, { immediate = false } = {}) {
    if (!game) return;
    const seq = ++this.#cinemaSeq;
    clearTimeout(this.#cinemaTimer);

    // 点击瞬间与 420ms 樱雪斜切合拢并行拉取游戏模块，转场拉开即刻可玩！
    const moduleReady = Promise.resolve()
      .then(() => game.loader())
      .then(() => ({ ok: true }))
      .catch(() => ({ ok: false }));

    const applyCinemaMount = async () => {
      if (seq !== this.#cinemaSeq || !this.isConnected) return;

      this.#cinemaActive = true;
      this.#activeGame = game;
      this.#activeGameEl = null;
      this.#activeState = null;
      this.#renderedMetricKeys = '';

      const lobby = this.$('.lobby-shell');
      if (lobby) lobby.hidden = true;

      document.documentElement.style.overflow = 'hidden';
      window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: true } }));
      this.#syncDocumentTitle();

      const stage = this.$('#cinema-stage');
      const titleEl = this.$('#cinema-title');
      const variantEl = this.$('#cinema-variant');
      const undoBtn = this.$('#btn-game-undo');
      if (titleEl) titleEl.textContent = game.title;
      if (variantEl) variantEl.textContent = game.variantLabel;
      if (undoBtn) {
        undoBtn.hidden = !game.supportsUndo;
        undoBtn.disabled = true;
        undoBtn.setAttribute('data-tip', PUBLIC_COPY.arcade.undoEmptyTip);
      }

      const metricsHost = this.$('#cinema-metrics');
      metricsHost?.replaceChildren();

      if (stage) {
        stage.dataset.mobileDock = game.hasMobileThumbDock ? 'true' : 'false';
        stage.hidden = false;
      }
      this.#syncCinemaGuideButton();

      await this.#mountGamePlugin(game, seq, moduleReady);
    };

    if (immediate) {
      await applyCinemaMount();
      return;
    }

    const backdrop =
      getHeroBackdrop() ||
      (game.coverUrl ? { url: game.coverUrl, position: 'center', size: 'cover' } : undefined);

    await runSceneTransition(applyCinemaMount, { backdrop });
  }

  async #mountGamePlugin(game, seq, preloaded = null) {
    const body = this.$('#cinema-body');
    if (!body) return;

    if (!preloaded) {
      renderInto(
        body,
        html`
          <div class="cinema-loading">
            <yukilog-skeleton lines="4" height="24"></yukilog-skeleton>
          </div>
        `,
      );
    }

    const res = preloaded
      ? await preloaded
      : await Promise.resolve()
          .then(() => game.loader())
          .then(() => ({ ok: true }))
          .catch(() => ({ ok: false }));

    if (seq !== this.#cinemaSeq || !this.isConnected || !this.#cinemaActive) return;

    if (res.ok) {
      const savedBefore = getPreferredGameSave(game.id);
      const gameEl = document.createElement(game.elementTag);
      gameEl.setAttribute('fullscreen', '');
      body.replaceChildren(gameEl);
      this.#activeGameEl = gameEl;

      const initial = typeof gameEl.getState === 'function' ? gameEl.getState() : null;
      if (initial) {
        this.#applyGameState(initial);
      }
      if (savedBefore && game.formatSaveSlot) {
        const summary = game.formatSaveSlot(savedBefore.data);
        if (summary) {
          toast.info(PUBLIC_COPY.arcade.saveRestoredToast(game.title, summary));
        }
      }
      return;
    }

    renderInto(
      body,
      html`
        <div class="cinema-error">
          <yukilog-empty text="${PUBLIC_COPY.arcade.gameLoadFailed}" variant="surface">
            <div class="retry-slot">
              <yukilog-button id="btn-plugin-retry" tone="primary" size="sm" pill>
                <yukilog-icon name="refresh" size="14"></yukilog-icon>
                <span>${PUBLIC_COPY.arcade.leaderboardRetry}</span>
              </yukilog-button>
            </div>
          </yukilog-empty>
        </div>
      `,
    );
    body.querySelector('#btn-plugin-retry')?.addEventListener(
      'click',
      () => void this.#mountGamePlugin(game, seq),
      { signal: this.signal },
    );
  }

  #exitCinema() {
    if (!this.#cinemaActive) return;
    const seq = ++this.#cinemaSeq;
    clearTimeout(this.#cinemaTimer);

    const drawer = this.$('#arcade-lb-drawer');
    if (drawer?.open) drawer.close();
    const guideDrawer = this.$('#arcade-guide-drawer');
    if (guideDrawer?.open) guideDrawer.close();
    const saveModal = this.$('#arcade-save-modal');
    if (saveModal?.open) saveModal.close();

    // 退场前先落盘当前机台进度并暂停渲染循环，避免丢进度且不与樱雪斜切抢占 GPU
    this.#flushActiveGameSave();
    if (this.#activeGameEl && 'paused' in this.#activeGameEl) {
      this.#activeGameEl.paused = true;
    }

    const leavingGame = this.#activeGame;
    const backdrop =
      getHeroBackdrop() ||
      (leavingGame?.coverUrl ? { url: leavingGame.coverUrl, position: 'center', size: 'cover' } : undefined);

    const restoreLobby = () => {
      if (seq !== this.#cinemaSeq || !this.isConnected) return;
      this.#cinemaActive = false;
      this.#activeGame = null;
      this.#activeGameEl = null;
      this.#activeState = null;
      this.#renderedMetricKeys = '';

      const body = this.$('#cinema-body');
      body?.replaceChildren();

      const stage = this.$('#cinema-stage');
      if (stage) {
        delete stage.dataset.powerSave;
        stage.hidden = true;
      }

      const lobby = this.$('.lobby-shell');
      if (lobby) {
        lobby.hidden = false;
        lobby.classList.remove('is-staging');
      }

      document.documentElement.style.overflow = '';
      window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: false } }));
      this.#syncDocumentTitle();
      this.#syncSaveManagerButton();
      this.#renderPlayableGrid();
      void this.#loadCatalog();
    };

    void runSceneTransition(restoreLobby, {
      backdrop,
      onRevealStart: () => {
        if (seq !== this.#cinemaSeq || !this.isConnected || this.#cinemaActive) return;
        const cards = this.$$('#playable-grid > .arcade-card');
        if (cards.length) {
          animateEntrance(cards, {
            dx: 0,
            dy: 14,
            stagger: 50,
            duration: 340,
            delayBase: 40,
            scale: 0.99,
          });
        }
      },
    });
  }

  #applyGameState(state) {
    if (!state) return;
    this.#activeState = state;
    this.#syncCinemaHud(state);

    const drawer = this.$('#arcade-lb-drawer');
    if (drawer?.open && this.#lbGame && this.#activeGame?.id === this.#lbGame.id) {
      this.#syncSubmitControls();
    }
  }

  #syncCinemaHud(state) {
    const c = PUBLIC_COPY.arcade;
    const stage = this.$('#cinema-stage');
    if (stage) {
      stage.dataset.powerSave = state.powerSave ? 'true' : 'false';
    }
    const undoBtn = this.$('#btn-game-undo');
    if (undoBtn && this.#activeGame?.supportsUndo) {
      const canUndo = Boolean(state.canUndo);
      undoBtn.disabled = !canUndo;
      undoBtn.setAttribute('data-tip', canUndo ? c.undoTip : c.undoEmptyTip);
    }

    const variantEl = this.$('#cinema-variant');
    if (variantEl && state.variantLabel) {
      variantEl.textContent = state.variantLabel;
    }

    const host = this.$('#cinema-metrics');
    if (!host || !Array.isArray(state.metrics)) return;

    const keySig = state.metrics.map((m) => `${m.key}:${m.tone || 'default'}`).join('|');
    if (keySig !== this.#renderedMetricKeys) {
      this.#renderedMetricKeys = keySig;
      renderInto(
        host,
        html`
          ${state.metrics.map(
            (metric) => html`
              <div class="hud-metric tone-${metric.tone || 'default'}" data-metric-key="${metric.key}">
                <span class="hud-metric-label">${metric.label}</span>
                <span class="hud-metric-value">${metric.value}</span>
              </div>
            `,
          )}
        `,
      );
      return;
    }

    for (const metric of state.metrics) {
      const valEl = host.querySelector(`[data-metric-key="${metric.key}"] .hud-metric-value`);
      if (valEl) valEl.textContent = String(metric.value ?? '');
    }
  }

  #runKey(gameId, variant) {
    return `${gameId}:${variant || ''}`;
  }

  #syncLeaderboardVariants() {
    const bar = this.$('#lb-variant-bar');
    const seg = this.$('#lb-variant-seg');
    if (!bar || !seg) return;

    const variants = this.#lbGame?.variants || [];
    if (variants.length <= 1) {
      bar.hidden = true;
      return;
    }

    const catalog = this.#catalogById.get(this.#lbGame.id) || null;
    const statMap = new Map(
      (catalog?.variantStats || []).map((item) => [item.variant, item]),
    );
    seg.options = variants.map((v) => {
      const st = statMap.get(v.value);
      const count =
        v.value === this.#lbVariant && !this.#lbLoading && !this.#lbError
          ? this.#lbTotalEntries
          : st
            ? Number(st.totalEntries || 0)
            : undefined;
      return {
        value: v.value,
        label: v.label,
        count,
      };
    });
    seg.value = this.#lbVariant;
    bar.hidden = false;
  }

  #openLeaderboard(game, { focusInput = false, initialVariant = '' } = {}) {
    if (!game) return;
    const validVariant = (v) =>
      Boolean(v) && (game.variants?.some((item) => item.value === v) || v === game.defaultVariant);
    const activeVariant =
      this.#cinemaActive && this.#activeGame?.id === game.id
        ? this.#activeState?.variant || game.defaultVariant
        : '';
    const variant = validVariant(initialVariant)
      ? initialVariant
      : validVariant(activeVariant)
        ? activeVariant
        : validVariant(getLastVariant(game.id, game.defaultVariant))
          ? getLastVariant(game.id, game.defaultVariant)
          : game.defaultVariant;

    this.#lbGame = game;
    this.#lbVariant = variant;

    const drawer = this.$('#arcade-lb-drawer');
    if (drawer) {
      drawer.heading = PUBLIC_COPY.arcade.leaderboardDrawerTitle(game.title);
      drawer.open = true;
    }

    const nickInput = this.$('#lb-nick');
    if (nickInput && this.#nickname && !nickInput.value) {
      nickInput.value = this.#nickname;
    }

    this.#syncPausedState();
    this.#syncLeaderboardVariants();
    this.#syncSubmitControls();
    void this.#loadLeaderboard();

    if (focusInput && this.#cinemaActive && this.#activeGame?.id === game.id) {
      requestAnimationFrame(() => {
        this.$('#lb-nick')?.focus();
      });
    }
  }

  async #loadLeaderboard() {
    if (!this.#lbGame) return;
    const reqId = ++this.#lbReqSeq;
    this.#lbLoading = true;
    this.#lbError = false;
    this.#renderLeaderboardList();

    try {
      const res = await publicApi.arcadeScores(this.#lbGame.id, this.#lbVariant);
      if (reqId !== this.#lbReqSeq || !this.isConnected) return;
      this.#lbItems = Array.isArray(res?.items) ? res.items : [];
      this.#lbTotalEntries = Number(res?.totalEntries ?? this.#lbItems.length) || 0;
    } catch {
      if (reqId !== this.#lbReqSeq || !this.isConnected) return;
      this.#lbError = true;
    } finally {
      if (reqId === this.#lbReqSeq && this.isConnected) {
        this.#lbLoading = false;
        this.#syncLeaderboardBadge();
        this.#syncLeaderboardVariants();
        this.#renderLeaderboardList();
      }
    }
  }

  #syncLeaderboardBadge() {
    const badge = this.$('#lb-count-badge');
    if (badge) {
      badge.textContent = PUBLIC_COPY.arcade.leaderboardCount(this.#lbTotalEntries);
    }
  }

  #syncSubmitControls() {
    const c = PUBLIC_COPY.arcade;
    const inActiveGame = Boolean(
      this.#cinemaActive && this.#activeGame && this.#lbGame && this.#activeGame.id === this.#lbGame.id,
    );

    const form = this.$('#lb-form');
    const playPrompt = this.$('#lb-play-prompt');
    if (form) form.hidden = !inActiveGame;
    if (playPrompt) playPrompt.hidden = inActiveGame;

    if (!inActiveGame) return;

    const state = this.#activeState;
    const score = Number(state?.score || 0);
    const canSubmit = Boolean(state?.canSubmit ?? score > 0);
    const submitBtn = this.$('#lb-submit');
    if (submitBtn) {
      submitBtn.loading = this.#submitting;
      submitBtn.disabled = this.#submitting || !canSubmit;
    }

    const helper = this.$('#lb-helper');
    if (helper) {
      const activeVariant = state?.variant || this.#lbGame.defaultVariant;
      const submitted = this.#submittedRuns.get(this.#runKey(this.#lbGame.id, activeVariant)) || null;
      const matchesCurrent =
        submitted &&
        submitted.submittedScore === score &&
        JSON.stringify(submitted.submittedMeta || {}) === JSON.stringify(state?.meta || {});
      helper.classList.toggle('is-success', Boolean(matchesCurrent && submitted.recordStatus !== 'kept_best'));
      if (matchesCurrent) {
        const unit = this.#lbGame?.scoreUnit;
        if (submitted.recordStatus === 'improved' && submitted.previousBestScore != null) {
          helper.textContent = c.submittedImprovedFeedback(
            submitted.entry.rank,
            formatArcadeNumber(submitted.entry.score),
            formatArcadeNumber(submitted.previousBestScore),
            unit,
          );
        } else if (submitted.recordStatus === 'kept_best') {
          helper.textContent = c.submittedKeptBestFeedback(
            submitted.entry.rank,
            formatArcadeNumber(submitted.entry.score),
            unit,
          );
        } else {
          helper.textContent = c.submittedFeedback(
            submitted.entry.rank,
            formatArcadeNumber(submitted.entry.score),
            unit,
          );
        }
      } else if (activeVariant !== this.#lbVariant && (this.#lbGame.variants?.length || 1) > 1) {
        const modeLabel = this.#lbGame.variantDisplayName?.(activeVariant) || activeVariant;
        helper.textContent = c.submitVariantNote(modeLabel);
      } else if (typeof this.#lbGame.formatRunSummary === 'function') {
        helper.textContent = this.#lbGame.formatRunSummary(state);
      } else {
        helper.textContent = c.runSummaryIdle;
      }
    }
  }

  async #submitScore(event) {
    event.preventDefault();
    if (this.#submitting || !this.#lbGame || !this.#cinemaActive) return;
    if (this.#activeGame?.id !== this.#lbGame.id) return;

    const c = PUBLIC_COPY.arcade;
    const nickInput = this.$('#lb-nick');
    const rawNick = (nickInput ? nickInput.value : this.#nickname).trim();
    if (!rawNick) {
      toast.error(c.nicknameRequiredToast);
      nickInput?.focus();
      return;
    }

    const state = this.#activeGameEl?.getState?.() || this.#activeState;
    const score = Number(state?.score || 0);
    if (!state || score <= 0 || state.canSubmit === false) {
      toast.error(c.scoreZeroToast);
      return;
    }

    const payload = {
      nickname: rawNick,
      score,
      variant: state.variant || this.#lbGame.defaultVariant,
      meta: state.meta || {},
    };
    if (Number.isInteger(state.durationMs) && state.durationMs >= 0) {
      payload.durationMs = state.durationMs;
    }

    this.#submitting = true;
    this.#syncSubmitControls();
    try {
      const res = await publicApi.submitArcadeScore(this.#lbGame.id, payload);
      this.#nickname = rawNick;
      patchArcadePrefs({ nickname: rawNick });
      const entry = res?.entry || null;
      const recordStatus = res?.recordStatus || 'created';
      const previousBestScore = res?.previousBestScore ?? null;
      this.#lbVariant = payload.variant;
      if (entry) {
        this.#submittedRuns.set(this.#runKey(this.#lbGame.id, payload.variant), {
          entry,
          recordStatus,
          previousBestScore,
          submittedScore: score,
          submittedMeta: state.meta || {},
        });
      }
      if (Array.isArray(res?.leaderboard)) {
        this.#lbItems = res.leaderboard;
      }
      if (Number.isFinite(Number(res?.totalEntries))) {
        this.#lbTotalEntries = Number(res.totalEntries);
      } else {
        this.#lbTotalEntries = Math.max(this.#lbTotalEntries, this.#lbItems.length);
      }
      this.#lbError = false;
      this.#syncLeaderboardBadge();
      this.#syncLeaderboardVariants();
      this.#syncSubmitControls();
      this.#renderLeaderboardList();
      void this.#loadCatalog();
      if (entry?.rank) {
        const unit = this.#lbGame?.scoreUnit;
        if (recordStatus === 'improved' && previousBestScore != null) {
          toast.success(c.submittedImprovedToast(entry.rank, formatArcadeNumber(previousBestScore), unit));
        } else if (recordStatus === 'kept_best') {
          toast.info(c.submittedKeptBestToast(entry.rank, formatArcadeNumber(entry.score), unit));
        } else {
          toast.success(c.submittedToast(entry.rank));
        }
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#syncSubmitControls();
    }
  }

  #renderLeaderboardRow(entry, isMine) {
    const c = PUBLIC_COPY.arcade;
    const rank = Number(entry?.rank) || 0;
    const tone = rankBadgeTone(rank);
    const variant = rank === 1 ? 'solid' : 'soft';
    const rowCls = `lb-row${rank === 1 ? ' is-top' : ''}${isMine ? ' is-mine' : ''}`;
    const formatted = this.#lbGame?.formatMetrics
      ? this.#lbGame.formatMetrics(entry)
      : {
          scoreText: formatArcadeNumber(entry?.score),
          badgeText: '',
          badgeTone: 'default',
          detailText: '',
        };

    return html`
      <li class="${rowCls}">
        <span class="lb-rank">
          <yukilog-badge size="sm" tone="${tone}" variant="${variant}">${c.rankLabel(rank)}</yukilog-badge>
        </span>
        <div class="lb-player">
          <div class="lb-nick-line">
            <span class="lb-nick">${entry.nickname}</span>
            ${isMine ? html`<yukilog-badge size="xs" tone="secondary">${c.mineBadge}</yukilog-badge>` : ''}
          </div>
          ${formatted.detailText ? html`<span class="lb-detail">${formatted.detailText}</span>` : ''}
        </div>
        <div class="lb-stats">
          <span class="lb-score">${formatted.scoreText}</span>
          ${formatted.badgeText
            ? html`<yukilog-badge size="xs" tone="${formatted.badgeTone || 'default'}">${formatted.badgeText}</yukilog-badge>`
            : ''}
        </div>
      </li>
    `;
  }

  #renderLeaderboardList() {
    const host = this.$('#lb-list-host');
    if (!host) return;
    const c = PUBLIC_COPY.arcade;

    if (this.#lbLoading) {
      renderInto(host, html`<yukilog-skeleton lines="6" height="44"></yukilog-skeleton>`);
      return;
    }

    if (this.#lbError) {
      renderInto(
        host,
        html`
          <yukilog-empty text="${c.leaderboardLoadFailed}" variant="surface">
            <div class="retry-slot">
              <yukilog-button id="btn-lb-retry" size="sm" tone="secondary" pill>
                <yukilog-icon name="refresh" size="13"></yukilog-icon>
                <span>${c.leaderboardRetry}</span>
              </yukilog-button>
            </div>
          </yukilog-empty>
        `,
      );
      host.querySelector('#btn-lb-retry')?.addEventListener('click', () => void this.#loadLeaderboard(), {
        signal: this.signal,
      });
      return;
    }

    if (!this.#lbItems.length) {
      renderInto(host, html`<yukilog-empty text="${c.leaderboardEmpty}" variant="surface"></yukilog-empty>`);
      return;
    }

    const mineRecord = this.#lbGame
      ? this.#submittedRuns.get(this.#runKey(this.#lbGame.id, this.#lbVariant)) || null
      : null;
    const mineEntry = mineRecord?.entry || null;
    const mineId = mineEntry?.id || '';
    const mineInTop = mineId ? this.#lbItems.some((item) => item.id === mineId) : false;

    renderInto(
      host,
      html`
        <ol class="lb-list">
          ${this.#lbItems.map((entry) =>
            this.#renderLeaderboardRow(entry, Boolean(mineId && entry.id === mineId)),
          )}
        </ol>
        ${mineEntry && !mineInTop
          ? html`
              <div class="lb-outside-divider"><span>${c.myOutsideHint}</span></div>
              <ol class="lb-list">
                ${this.#renderLeaderboardRow(mineEntry, true)}
              </ol>
            `
          : ''}
      `,
    );
  }

  #onKeyDown = (event) => {
    if (event.defaultPrevented) return;

    const saveModal = this.$('#arcade-save-modal');
    const drawer = this.$('#arcade-lb-drawer');
    const guideDrawer = this.$('#arcade-guide-drawer');
    if (event.key === 'Escape') {
      if (saveModal?.open) {
        event.preventDefault();
        saveModal.close();
        return;
      }
      if (guideDrawer?.open) {
        event.preventDefault();
        guideDrawer.close();
        return;
      }
      if (drawer?.open) {
        event.preventDefault();
        drawer.close();
        return;
      }

      if (this.#cinemaActive) {
        event.preventDefault();
        this.#exitCinema();
      }
      return;
    }

    // 大厅分页键盘左右翻页（仅大厅态、未开抽屉或存档弹窗、非输入框聚焦时响应）
    if (
      !this.#cinemaActive &&
      !drawer?.open &&
      !guideDrawer?.open &&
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

      <section class="cinema-stage" id="cinema-stage" hidden aria-label="${c.title}">
        <header class="cinema-bar arcade-dark-scope">
          <div class="cinema-left">
            <yukilog-button size="sm" tone="ghost" pill id="btn-exit-cinema">
              <yukilog-icon name="chevron-left" size="14"></yukilog-icon>
              <span>${c.exitLobbyBtn}</span>
            </yukilog-button>
            <span class="cinema-divider" aria-hidden="true"></span>
            <h2 class="cinema-title" id="cinema-title"></h2>
            <yukilog-badge size="xs" tone="primary" id="cinema-variant"></yukilog-badge>
          </div>

          <div class="cinema-metrics" id="cinema-metrics" aria-live="polite"></div>

          <div class="cinema-right">
            <yukilog-button
              size="sm"
              tone="secondary"
              pill
              id="btn-game-undo"
              disabled
              data-tip="${c.undoEmptyTip}"
              data-tip-pos="bottom"
            >
              <span class="kbd-chip" aria-hidden="true">${c.undoKey}</span>
              <span class="btn-text">${c.undoLabel}</span>
            </yukilog-button>
            <yukilog-button
              size="sm"
              tone="ghost"
              pill
              id="btn-game-restart"
              data-tip="${c.restartTip}"
              data-tip-pos="bottom"
            >
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span class="btn-text">${c.restartLabel}</span>
            </yukilog-button>
            <yukilog-button
              size="sm"
              tone="ghost"
              pill
              id="btn-open-guide"
              hidden
              data-tip="${c.guideTip}"
              data-tip-pos="bottom"
            >
              <yukilog-icon name="book" size="14"></yukilog-icon>
              <span class="btn-text">${c.guideBtn}</span>
            </yukilog-button>
            <yukilog-button
              size="sm"
              tone="ghost"
              pill
              id="btn-open-saves-cinema"
              data-tip="${c.saveCinemaTip}"
              data-tip-pos="bottom"
            >
              <yukilog-icon name="download" size="14"></yukilog-icon>
              <span class="btn-text">${c.saveCinemaBtn}</span>
            </yukilog-button>
            <yukilog-button size="sm" tone="primary" pill id="btn-open-lb">
              <yukilog-icon name="trophy" size="14"></yukilog-icon>
              <span class="btn-text">${c.leaderboardOpenLabel}</span>
            </yukilog-button>
            <yukilog-button
              size="sm"
              tone="ghost"
              pill
              id="btn-esc-cinema"
              data-tip="${c.exitFullscreenTip}"
              data-tip-pos="bottom"
              aria-label="${c.exitFullscreenTip}"
            >
              <span class="kbd-chip">${c.escKey}</span>
            </yukilog-button>
          </div>
        </header>

        <div class="cinema-body" id="cinema-body"></div>
      </section>

      <yukilog-drawer id="arcade-lb-drawer" placement="right" heading="${c.leaderboardBtn}">
        <div slot="header-actions" class="drawer-head-actions">
          <yukilog-badge id="lb-count-badge" tone="primary" size="sm">
            ${c.leaderboardCount(0)}
          </yukilog-badge>
          <yukilog-button
            id="btn-lb-refresh"
            size="xs"
            tone="ghost"
            icon
            pill
            data-tip="${c.leaderboardRefreshTip}"
            data-tip-pos="bottom"
            aria-label="${c.leaderboardRefreshTip}"
          >
            <yukilog-icon name="refresh" size="14"></yukilog-icon>
          </yukilog-button>
        </div>

        <div class="lb-drawer-content">
          <div class="lb-variant-bar" id="lb-variant-bar" hidden>
            <yukilog-segmented
              id="lb-variant-seg"
              tone="ink"
              memory-key="arcade-lb-variant"
              aria-label="${c.leaderboardVariantAria}"
            ></yukilog-segmented>
          </div>

          <div class="submit-box" id="lb-submit-card">
            <form class="submit-form" id="lb-form" hidden>
              <div class="submit-row">
                <yukilog-input
                  id="lb-nick"
                  placeholder="${c.nicknamePlaceholder}"
                  maxlength="24"
                  autocomplete="nickname"
                ></yukilog-input>
                <yukilog-button id="lb-submit" type="submit" tone="primary" size="md" pill disabled>
                  <span>${c.submitBtn}</span>
                </yukilog-button>
              </div>
              <p class="submit-helper" id="lb-helper" aria-live="polite">${c.runSummaryIdle}</p>
            </form>

            <div class="submit-play-prompt" id="lb-play-prompt">
              <p class="submit-helper">${c.submitPlayFirstHint}</p>
              <yukilog-button id="btn-lb-play-now" size="sm" tone="ink" pill>
                <yukilog-icon name="play" size="13"></yukilog-icon>
                <span>${c.submitPlayNowBtn}</span>
              </yukilog-button>
            </div>
          </div>

          <div class="leaderboard-host" id="lb-list-host"></div>
        </div>
      </yukilog-drawer>

      <yukilog-drawer id="arcade-guide-drawer" placement="right" heading="${c.guideBtn}">
        <div class="guide-drawer-content">
          <div id="guide-prose-host"></div>
          <div class="guide-play-wrap" id="guide-play-wrap" hidden>
            <yukilog-button id="btn-guide-play-now" tone="primary" size="md" pill full>
              <yukilog-icon name="play" size="14"></yukilog-icon>
              <span>${c.guidePlayBtn}</span>
            </yukilog-button>
          </div>
        </div>
      </yukilog-drawer>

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
    this.$('#btn-open-saves-cinema')?.addEventListener('click', () => this.#openSaveManager(), opts);
    this.$('#btn-exit-cinema')?.addEventListener('click', () => this.#exitCinema(), opts);
    this.$('#btn-esc-cinema')?.addEventListener('click', () => this.#exitCinema(), opts);
    this.$('#btn-game-undo')?.addEventListener('click', () => this.#activeGameEl?.undo?.(), opts);
    this.$('#btn-game-restart')?.addEventListener('click', () => void this.#requestRestartGame(), opts);
    this.$('#btn-open-lb')?.addEventListener('click', () => {
      if (this.#activeGame) this.#openLeaderboard(this.#activeGame);
    }, opts);
    this.$('#btn-open-guide')?.addEventListener('click', () => {
      if (this.#activeGame) void this.#openGuide(this.#activeGame);
    }, opts);

    const cinemaBody = this.$('#cinema-body');
    if (cinemaBody) {
      cinemaBody.addEventListener(
        'arcade-state',
        (event) => this.#applyGameState(event.detail),
        opts,
      );
      cinemaBody.addEventListener(
        'arcade-gameover',
        (event) => {
          if (this.#activeState && event.detail) {
            this.#activeState = {
              ...this.#activeState,
              score: event.detail.score ?? this.#activeState.score,
              meta: event.detail.meta ?? this.#activeState.meta,
              durationMs: event.detail.durationMs ?? this.#activeState.durationMs,
            };
          }
        },
        opts,
      );
      cinemaBody.addEventListener(
        'arcade-open-leaderboard',
        (event) => {
          if (this.#activeGame) {
            this.#openLeaderboard(this.#activeGame, {
              focusInput: Boolean(event.detail?.focusInput ?? true),
            });
          }
        },
        opts,
      );
      cinemaBody.addEventListener(
        'arcade-request-restart',
        () => void this.#requestRestartGame(),
        opts,
      );
    }

    const drawer = this.$('#arcade-lb-drawer');
    drawer?.addEventListener('close', () => this.#syncPausedState(), opts);

    const guideDrawer = this.$('#arcade-guide-drawer');
    guideDrawer?.addEventListener('close', () => this.#syncPausedState(), opts);
    this.$('#btn-guide-play-now')?.addEventListener(
      'click',
      () => {
        const target = this.#guideGame;
        guideDrawer?.close();
        if (target) void this.#enterCinema(target);
      },
      opts,
    );

    const saveModal = this.$('#arcade-save-modal');
    saveModal?.addEventListener('close', () => this.#syncPausedState(), opts);
    saveModal?.addEventListener(
      'arcade-save-changed',
      (event) => this.#handleSaveChanged(event.detail),
      opts,
    );
    saveModal?.addEventListener(
      'arcade-save-play',
      (event) => this.#handleSavePlay(event.detail),
      opts,
    );

    this.$('#btn-lb-refresh')?.addEventListener('click', () => void this.#loadLeaderboard(), opts);
    this.$('#lb-variant-seg')?.addEventListener(
      'change',
      (event) => {
        const next = String(event.detail?.value || '');
        if (!next || next === this.#lbVariant) return;
        this.#lbVariant = next;
        this.#syncSubmitControls();
        void this.#loadLeaderboard();
      },
      opts,
    );
    this.$('#btn-lb-play-now')?.addEventListener(
      'click',
      () => {
        const target = this.#lbGame;
        const targetVariant = this.#lbVariant;
        drawer?.close();
        if (target) {
          if (targetVariant && target.variants?.some((v) => v.value === targetVariant)) {
            setLastVariant(target.id, targetVariant);
          }
          void this.#enterCinema(target);
        }
      },
      opts,
    );

    const nickInput = this.$('#lb-nick');
    if (nickInput && this.#nickname) {
      nickInput.value = this.#nickname;
    }
    nickInput?.addEventListener(
      'input',
      (event) => {
        this.#nickname = String(event.detail?.value ?? nickInput.value ?? '');
      },
      opts,
    );

    this.$('#lb-form')?.addEventListener('submit', (event) => void this.#submitScore(event), opts);

    // 若通过 /arcade?game=2048&variant=4x4 直达，等目录核验上架状态后再进入（防止打开已下架游戏）
    const query = parseQuery();
    const requestedGame = findArcadeGame(query.get('game') || '');
    const requestedVariant = query.get('variant') || '';
    if (requestedGame && !this.#cinemaActive) {
      if (this.#catalogLoaded) {
        if (!this.#catalogById.has(requestedGame.id)) {
          toast.info(PUBLIC_COPY.arcade.gameDisabledToast);
        } else if (this.#isMobileDevice && requestedGame.mobileSupported === false) {
          toast.info(PUBLIC_COPY.arcade.mobileDesktopOnlyToast(requestedGame.title));
        } else {
          if (requestedVariant && requestedGame.variants?.some((v) => v.value === requestedVariant)) {
            setLastVariant(requestedGame.id, requestedVariant);
          }
          void this.#enterCinema(requestedGame, { immediate: true });
        }
      } else {
        this.#pendingDeepLink = { game: requestedGame, variant: requestedVariant };
      }
    }
  }
}

defineElement('yukilog-arcade-hub', YukilogArcadeHub);
