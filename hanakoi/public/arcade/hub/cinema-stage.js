/**
 * 夜航电玩厅全屏沉浸机台舞台控制器与模板（arcade/hub/cinema-stage.js）。
 * - 负责 100vw × 100dvh 全屏舞台（.cinema-stage）、顶部半透 HUD 指标栏、省电模式（data-power-save）、
 *   游戏插件懒加载挂载、撤回/重开二次确认、切出前自动落盘及退出恢复大厅；
 * - 零环状依赖（不导入 hub.js 或 registry.js）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import {
  animateEntrance,
  getHeroBackdrop,
  runSceneTransition,
} from '../../../shared/core/motion.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { toast } from '../../../shared/ui/toast.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { getPreferredGameSave, setGameSaveSlot } from '../saves.js';

export function renderCinemaStage() {
  const c = PUBLIC_COPY.arcade;
  return html`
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
  `;
}

export class ArcadeCinemaController {
  #getRoot;
  #isConnected;
  #getSignal;
  #hasGuideFor;
  #onDocumentTitleSync;
  #onPauseSync;
  #onStateChanged;
  #onOpenLeaderboard;
  #onOpenGuide;
  #onOpenSaves;
  #onCloseOverlays;
  #onLobbyRestored;

  #active = false;
  #seq = 0;
  #game = null;
  #gameEl = null;
  #state = null;
  #renderedMetricKeys = '';
  #restartConfirmOpen = false;

  constructor({
    getRoot,
    isConnected,
    getSignal,
    hasGuideFor,
    onDocumentTitleSync,
    onPauseSync,
    onStateChanged,
    onOpenLeaderboard,
    onOpenGuide,
    onOpenSaves,
    onCloseOverlays,
    onLobbyRestored,
  }) {
    this.#getRoot = getRoot;
    this.#isConnected = isConnected;
    this.#getSignal = getSignal;
    this.#hasGuideFor = hasGuideFor;
    this.#onDocumentTitleSync = onDocumentTitleSync;
    this.#onPauseSync = onPauseSync;
    this.#onStateChanged = onStateChanged;
    this.#onOpenLeaderboard = onOpenLeaderboard;
    this.#onOpenGuide = onOpenGuide;
    this.#onOpenSaves = onOpenSaves;
    this.#onCloseOverlays = onCloseOverlays;
    this.#onLobbyRestored = onLobbyRestored;
  }

  get active() {
    return this.#active;
  }

  get game() {
    return this.#game;
  }

  getContext() {
    return {
      cinemaActive: this.#active,
      activeGame: this.#game,
      activeGameEl: this.#gameEl,
      activeState: this.#state,
    };
  }

  disconnect() {
    this.flushSave();
    this.#seq += 1;
    this.#active = false;
    this.#game = null;
    this.#gameEl = null;
    this.#state = null;
    const lobby = this.#getRoot()?.querySelector('.lobby-shell');
    if (lobby) lobby.hidden = false;
    document.documentElement.style.overflow = '';
    window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: false } }));
  }

  flushSave() {
    if (!this.#active || !this.#game || !this.#gameEl) return;
    if (typeof this.#gameEl.exportSave !== 'function') return;
    const snap = this.#gameEl.exportSave();
    if (snap) {
      setGameSaveSlot(this.#game.id, snap.variant || this.#game.defaultVariant, snap);
    }
  }

  syncPausedState(overlayOpen) {
    if (!this.#gameEl || !('paused' in this.#gameEl)) return;
    this.#gameEl.paused = Boolean(overlayOpen) || this.#restartConfirmOpen;
  }

  syncGuideButton() {
    const btn = this.#getRoot()?.querySelector('#btn-open-guide');
    if (!btn) return;
    btn.hidden = !Boolean(this.#game && this.#hasGuideFor?.(this.#game.id));
  }

  handleSaveChanged(detail) {
    if (!this.#active || !this.#game || !this.#gameEl) return;
    const affected = Array.isArray(detail?.affectedGames) ? detail.affectedGames : [];
    if (!affected.includes(this.#game.id)) return;

    if (detail.action === 'import') {
      const saved = getPreferredGameSave(this.#game.id);
      if (saved && typeof this.#gameEl.importSave === 'function') {
        const ok = this.#gameEl.importSave(saved.data);
        if (ok) {
          toast.info(PUBLIC_COPY.arcade.saves.importReloadedCurrentToast(this.#game.title));
        }
      }
      return;
    }

    if (detail.action === 'clear-all') {
      this.#gameEl.restart?.();
      return;
    }

    if (detail.action === 'delete') {
      const curVariant = this.#state?.variant || this.#game.defaultVariant;
      if (!detail.deletedVariant || detail.deletedVariant === curVariant) {
        this.#gameEl.restart?.();
      }
    }
  }

  importSaveIfActive(gameId) {
    if (!this.#active || this.#game?.id !== gameId) return false;
    const saved = getPreferredGameSave(gameId);
    if (saved) this.#gameEl?.importSave?.(saved.data);
    return true;
  }

  #hasActiveRunProgress() {
    const st = this.#state;
    if (!st) return false;
    if (Number(st.score) > 0) return true;
    if (Number(st.meta?.moves || 0) > 0) return true;
    if (Number(st.meta?.steps || 0) > 0) return true;
    if (Number(st.meta?.wave || 0) > 1) return true;
    if (Number(st.meta?.defeated || 0) > 0) return true;
    return false;
  }

  async requestRestart() {
    if (!this.#active || !this.#game || !this.#gameEl || this.#restartConfirmOpen) return;

    const game = this.#game;
    if (!this.#hasActiveRunProgress()) {
      this.#gameEl.restart?.();
      return;
    }

    const c = PUBLIC_COPY.arcade;
    const summary =
      this.#state && typeof game.formatRunSummary === 'function'
        ? game.formatRunSummary(this.#state)
        : '';

    this.#restartConfirmOpen = true;
    this.#onPauseSync?.();
    try {
      const confirmed = await confirmModal({
        title: c.restartConfirmTitle,
        message: c.restartConfirmMessage(game.title, summary),
        detail: c.restartConfirmDetail,
        confirmText: c.restartConfirmBtn,
        tone: 'danger',
      });
      if (confirmed && this.#active && this.#game?.id === game.id) {
        this.#gameEl?.restart?.();
      }
    } finally {
      this.#restartConfirmOpen = false;
      this.#onPauseSync?.();
    }
  }

  async enter(game, { immediate = false } = {}) {
    if (!game) return;
    const seq = ++this.#seq;

    // 点击瞬间与 420ms 樱雪斜切合拢并行拉取游戏模块，转场拉开即刻可玩！
    const moduleReady = Promise.resolve()
      .then(() => game.loader())
      .then(() => ({ ok: true }))
      .catch(() => ({ ok: false }));

    const applyCinemaMount = async () => {
      if (seq !== this.#seq || !this.#isConnected()) return;
      const root = this.#getRoot();

      this.#active = true;
      this.#game = game;
      this.#gameEl = null;
      this.#state = null;
      this.#renderedMetricKeys = '';

      const lobby = root?.querySelector('.lobby-shell');
      if (lobby) lobby.hidden = true;

      document.documentElement.style.overflow = 'hidden';
      window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: true } }));
      this.#onDocumentTitleSync?.();

      const stage = root?.querySelector('#cinema-stage');
      const titleEl = root?.querySelector('#cinema-title');
      const variantEl = root?.querySelector('#cinema-variant');
      const undoBtn = root?.querySelector('#btn-game-undo');
      if (titleEl) titleEl.textContent = game.title;
      if (variantEl) variantEl.textContent = game.variantLabel;
      if (undoBtn) {
        undoBtn.hidden = !game.supportsUndo;
        undoBtn.disabled = true;
        undoBtn.setAttribute('data-tip', PUBLIC_COPY.arcade.undoEmptyTip);
      }

      root?.querySelector('#cinema-metrics')?.replaceChildren();

      if (stage) {
        stage.dataset.mobileDock = game.hasMobileThumbDock ? 'true' : 'false';
        stage.hidden = false;
      }
      this.syncGuideButton();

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
    const body = this.#getRoot()?.querySelector('#cinema-body');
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

    if (seq !== this.#seq || !this.#isConnected() || !this.#active) return;

    if (res.ok) {
      const savedBefore = getPreferredGameSave(game.id);
      const gameEl = document.createElement(game.elementTag);
      gameEl.setAttribute('fullscreen', '');
      body.replaceChildren(gameEl);
      this.#gameEl = gameEl;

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
      { signal: this.#getSignal?.() },
    );
  }

  exit() {
    if (!this.#active) return;
    const seq = ++this.#seq;

    this.#onCloseOverlays?.();

    // 退场前先落盘当前机台进度并暂停渲染循环，避免丢进度且不与樱雪斜切抢占 GPU
    this.flushSave();
    if (this.#gameEl && 'paused' in this.#gameEl) {
      this.#gameEl.paused = true;
    }

    const leavingGame = this.#game;
    const backdrop =
      getHeroBackdrop() ||
      (leavingGame?.coverUrl ? { url: leavingGame.coverUrl, position: 'center', size: 'cover' } : undefined);

    const restoreLobby = () => {
      if (seq !== this.#seq || !this.#isConnected()) return;
      const root = this.#getRoot();
      this.#active = false;
      this.#game = null;
      this.#gameEl = null;
      this.#state = null;
      this.#renderedMetricKeys = '';

      root?.querySelector('#cinema-body')?.replaceChildren();

      const stage = root?.querySelector('#cinema-stage');
      if (stage) {
        delete stage.dataset.powerSave;
        stage.hidden = true;
      }

      const lobby = root?.querySelector('.lobby-shell');
      if (lobby) {
        lobby.hidden = false;
        lobby.classList.remove('is-staging');
      }

      document.documentElement.style.overflow = '';
      window.dispatchEvent(new CustomEvent('yukilog:arcade-fullscreen', { detail: { active: false } }));
      this.#onDocumentTitleSync?.();
      this.#onLobbyRestored?.();
    };

    void runSceneTransition(restoreLobby, {
      backdrop,
      onRevealStart: () => {
        if (seq !== this.#seq || !this.#isConnected() || this.#active) return;
        const cards = [...(this.#getRoot()?.querySelectorAll('#playable-grid > .arcade-card') || [])];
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
    this.#state = state;
    this.#syncHud(state);
    this.#onStateChanged?.(this.#game?.id);
  }

  #syncHud(state) {
    const root = this.#getRoot();
    const c = PUBLIC_COPY.arcade;
    const stage = root?.querySelector('#cinema-stage');
    if (stage) {
      stage.dataset.powerSave = state.powerSave ? 'true' : 'false';
    }
    const undoBtn = root?.querySelector('#btn-game-undo');
    if (undoBtn && this.#game?.supportsUndo) {
      const canUndo = Boolean(state.canUndo);
      undoBtn.disabled = !canUndo;
      undoBtn.setAttribute('data-tip', canUndo ? c.undoTip : c.undoEmptyTip);
    }

    const variantEl = root?.querySelector('#cinema-variant');
    if (variantEl && state.variantLabel) {
      variantEl.textContent = state.variantLabel;
    }

    const host = root?.querySelector('#cinema-metrics');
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

  bindRendered(signal) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };

    root.querySelector('#btn-open-saves-cinema')?.addEventListener('click', () => this.#onOpenSaves?.(), opts);
    root.querySelector('#btn-exit-cinema')?.addEventListener('click', () => this.exit(), opts);
    root.querySelector('#btn-esc-cinema')?.addEventListener('click', () => this.exit(), opts);
    root.querySelector('#btn-game-undo')?.addEventListener('click', () => this.#gameEl?.undo?.(), opts);
    root.querySelector('#btn-game-restart')?.addEventListener('click', () => void this.requestRestart(), opts);
    root.querySelector('#btn-open-lb')?.addEventListener('click', () => {
      if (this.#game) this.#onOpenLeaderboard?.(this.#game);
    }, opts);
    root.querySelector('#btn-open-guide')?.addEventListener('click', () => {
      if (this.#game) this.#onOpenGuide?.(this.#game);
    }, opts);

    const cinemaBody = root.querySelector('#cinema-body');
    if (cinemaBody) {
      cinemaBody.addEventListener('arcade-state', (event) => this.#applyGameState(event.detail), opts);
      cinemaBody.addEventListener(
        'arcade-gameover',
        (event) => {
          if (this.#state && event.detail) {
            this.#state = {
              ...this.#state,
              score: event.detail.score ?? this.#state.score,
              meta: event.detail.meta ?? this.#state.meta,
              durationMs: event.detail.durationMs ?? this.#state.durationMs,
            };
          }
        },
        opts,
      );
      cinemaBody.addEventListener(
        'arcade-open-leaderboard',
        (event) => {
          if (this.#game) {
            this.#onOpenLeaderboard?.(this.#game, {
              focusInput: Boolean(event.detail?.focusInput ?? true),
            });
          }
        },
        opts,
      );
      cinemaBody.addEventListener(
        'arcade-request-restart',
        () => void this.requestRestart(),
        opts,
      );
    }
  }
}
