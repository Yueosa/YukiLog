/**
 * 夜航电玩厅统一全站榜单抽屉控制器与模板（arcade/hub/leaderboard-drawer.js）。
 * - 组合 L1 原语 <yukilog-drawer>、<yukilog-filter-bar compact>、<yukilog-section-head compact>、<yukilog-segmented>、<yukilog-badge>；
 * - 负责榜单多模式切换、成绩提交与本地昵称持久化、榜外成绩分隔行及刷新重试，严格零环状依赖。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { publicApi } from '../../api/client.js';
import { formatArcadeNumber } from '../catalog.js';
import { getArcadePrefs, getLastVariant, patchArcadePrefs, setLastVariant } from '../saves.js';

function rankBadgeTone(rank) {
  if (rank === 1) return 'warn';
  if (rank === 2) return 'primary';
  if (rank === 3) return 'secondary';
  return 'default';
}

function runKey(gameId, variant) {
  return `${gameId}:${variant || ''}`;
}

export function renderLeaderboardDrawer() {
  const c = PUBLIC_COPY.arcade;
  return html`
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
        <yukilog-filter-bar compact class="lb-variant-bar" id="lb-variant-bar" hidden>
          <yukilog-segmented
            id="lb-variant-seg"
            tone="ink"
            memory-key="arcade-lb-variant"
            aria-label="${c.leaderboardVariantAria}"
          ></yukilog-segmented>
        </yukilog-filter-bar>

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

        <yukilog-section-head compact class="lb-list-head" id="lb-list-head" icon="trophy" heading="${c.leaderboardBtn}">
          <yukilog-badge slot="meta" id="lb-variant-badge" size="xs" tone="primary" class="is-hidden"></yukilog-badge>
        </yukilog-section-head>

        <div class="leaderboard-host" id="lb-list-host"></div>
      </div>
    </yukilog-drawer>
  `;
}

export class ArcadeLeaderboardController {
  #getRoot;
  #isConnected;
  #getSignal;
  #getCatalogItem;
  #getCinemaContext;
  #onPauseSync;
  #onPlayGame;
  #onCatalogRefresh;

  #game = null;
  #variant = '';
  #loading = false;
  #error = false;
  #items = [];
  #totalEntries = 0;
  #reqSeq = 0;
  #nickname = '';
  #submitting = false;
  #submittedRuns = new Map();

  constructor({
    getRoot,
    isConnected,
    getSignal,
    getCatalogItem,
    getCinemaContext,
    onPauseSync,
    onPlayGame,
    onCatalogRefresh,
  }) {
    this.#getRoot = getRoot;
    this.#isConnected = isConnected;
    this.#getSignal = getSignal;
    this.#getCatalogItem = getCatalogItem;
    this.#getCinemaContext = getCinemaContext;
    this.#onPauseSync = onPauseSync;
    this.#onPlayGame = onPlayGame;
    this.#onCatalogRefresh = onCatalogRefresh;
  }

  initFromPrefs() {
    this.#nickname = getArcadePrefs().nickname || '';
  }

  get open() {
    return Boolean(this.#getRoot()?.querySelector('#arcade-lb-drawer')?.open);
  }

  close() {
    const drawer = this.#getRoot()?.querySelector('#arcade-lb-drawer');
    if (drawer?.open) drawer.close();
  }

  syncNicknameFromPrefs() {
    const savedNick = getArcadePrefs().nickname || '';
    if (savedNick && !this.#nickname) {
      this.#nickname = savedNick;
      const nickInput = this.#getRoot()?.querySelector('#lb-nick');
      if (nickInput) nickInput.value = savedNick;
    }
  }

  onCatalogUpdated() {
    if (this.open && this.#game) {
      this.syncVariants();
    }
  }

  onGameStateChanged(activeGameId) {
    if (this.open && this.#game && activeGameId === this.#game.id) {
      this.syncSubmitControls();
    }
  }

  openFor(game, { focusInput = false, initialVariant = '' } = {}) {
    if (!game) return;
    const root = this.#getRoot();
    const { cinemaActive, activeGame, activeState } = this.#getCinemaContext();
    const validVariant = (v) =>
      Boolean(v) && (game.variants?.some((item) => item.value === v) || v === game.defaultVariant);
    const activeVariant =
      cinemaActive && activeGame?.id === game.id
        ? activeState?.variant || game.defaultVariant
        : '';
    const lastVariant = getLastVariant(game.id, game.defaultVariant);
    const variant = validVariant(initialVariant)
      ? initialVariant
      : validVariant(activeVariant)
        ? activeVariant
        : validVariant(lastVariant)
          ? lastVariant
          : game.defaultVariant;

    this.#game = game;
    this.#variant = variant;

    const drawer = root?.querySelector('#arcade-lb-drawer');
    if (drawer) {
      drawer.heading = PUBLIC_COPY.arcade.leaderboardDrawerTitle(game.title);
      drawer.open = true;
    }

    const nickInput = root?.querySelector('#lb-nick');
    if (nickInput && this.#nickname && !nickInput.value) {
      nickInput.value = this.#nickname;
    }

    this.#onPauseSync?.();
    this.syncVariants();
    this.syncSubmitControls();
    void this.#load();

    if (focusInput && cinemaActive && activeGame?.id === game.id) {
      requestAnimationFrame(() => {
        root?.querySelector('#lb-nick')?.focus();
      });
    }
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };

    const drawer = root.querySelector('#arcade-lb-drawer');
    drawer?.addEventListener('close', () => this.#onPauseSync?.(), opts);

    root.querySelector('#btn-lb-refresh')?.addEventListener('click', () => void this.#load(), opts);
    root.querySelector('#lb-variant-seg')?.addEventListener(
      'change',
      (event) => {
        const next = String(event.detail?.value || '');
        if (!next || next === this.#variant) return;
        this.#variant = next;
        this.#syncListHead();
        this.syncSubmitControls();
        void this.#load();
      },
      opts,
    );
    root.querySelector('#btn-lb-play-now')?.addEventListener(
      'click',
      () => {
        const target = this.#game;
        const targetVariant = this.#variant;
        drawer?.close();
        if (target) {
          if (targetVariant && target.variants?.some((v) => v.value === targetVariant)) {
            setLastVariant(target.id, targetVariant);
          }
          this.#onPlayGame?.(target);
        }
      },
      opts,
    );

    const nickInput = root.querySelector('#lb-nick');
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

    root.querySelector('#lb-form')?.addEventListener('submit', (event) => void this.#submitScore(event), opts);
  }

  #syncListHead() {
    const root = this.#getRoot();
    const badge = root?.querySelector('#lb-variant-badge');
    if (!badge || !this.#game) return;
    const isMulti = (this.#game.variants?.length || 1) > 1;
    if (isMulti) {
      badge.textContent = this.#game.variantDisplayName?.(this.#variant) || this.#variant;
      badge.classList.remove('is-hidden');
    } else {
      badge.textContent = '';
      badge.classList.add('is-hidden');
    }
  }

  syncVariants() {
    const root = this.#getRoot();
    const bar = root?.querySelector('#lb-variant-bar');
    const seg = root?.querySelector('#lb-variant-seg');
    this.#syncListHead();
    if (!bar || !seg) return;

    const variants = this.#game?.variants || [];
    if (variants.length <= 1) {
      bar.hidden = true;
      return;
    }

    const catalog = this.#getCatalogItem?.(this.#game.id) || null;
    const statMap = new Map(
      (catalog?.variantStats || []).map((item) => [item.variant, item]),
    );
    seg.options = variants.map((v) => {
      const st = statMap.get(v.value);
      const count =
        v.value === this.#variant && !this.#loading && !this.#error
          ? this.#totalEntries
          : st
            ? Number(st.totalEntries || 0)
            : undefined;
      return {
        value: v.value,
        label: v.label,
        count,
      };
    });
    seg.value = this.#variant;
    bar.hidden = false;
  }

  syncSubmitControls() {
    const root = this.#getRoot();
    if (!root) return;
    const c = PUBLIC_COPY.arcade;
    const { cinemaActive, activeGame, activeState } = this.#getCinemaContext();
    const inActiveGame = Boolean(
      cinemaActive && activeGame && this.#game && activeGame.id === this.#game.id,
    );

    const form = root.querySelector('#lb-form');
    const playPrompt = root.querySelector('#lb-play-prompt');
    if (form) form.hidden = !inActiveGame;
    if (playPrompt) playPrompt.hidden = inActiveGame;

    if (!inActiveGame) return;

    const score = Number(activeState?.score || 0);
    const canSubmit = Boolean(activeState?.canSubmit ?? score > 0);
    const submitBtn = root.querySelector('#lb-submit');
    if (submitBtn) {
      submitBtn.loading = this.#submitting;
      submitBtn.disabled = this.#submitting || !canSubmit;
    }

    const helper = root.querySelector('#lb-helper');
    if (helper) {
      const activeVariant = activeState?.variant || this.#game.defaultVariant;
      const submitted = this.#submittedRuns.get(runKey(this.#game.id, activeVariant)) || null;
      const matchesCurrent =
        submitted &&
        submitted.submittedScore === score &&
        JSON.stringify(submitted.submittedMeta || {}) === JSON.stringify(activeState?.meta || {});
      helper.classList.toggle('is-success', Boolean(matchesCurrent && submitted.recordStatus !== 'kept_best'));
      if (matchesCurrent) {
        const unit = this.#game?.scoreUnit;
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
      } else if (activeVariant !== this.#variant && (this.#game.variants?.length || 1) > 1) {
        const modeLabel = this.#game.variantDisplayName?.(activeVariant) || activeVariant;
        helper.textContent = c.submitVariantNote(modeLabel);
      } else if (typeof this.#game.formatRunSummary === 'function') {
        helper.textContent = this.#game.formatRunSummary(activeState);
      } else {
        helper.textContent = c.runSummaryIdle;
      }
    }
  }

  async #load() {
    if (!this.#game) return;
    const reqId = ++this.#reqSeq;
    this.#loading = true;
    this.#error = false;
    this.#renderList();

    try {
      const res = await publicApi.arcadeScores(this.#game.id, this.#variant);
      if (reqId !== this.#reqSeq || !this.#isConnected()) return;
      this.#items = Array.isArray(res?.items) ? res.items : [];
      this.#totalEntries = Number(res?.totalEntries ?? this.#items.length) || 0;
    } catch {
      if (reqId !== this.#reqSeq || !this.#isConnected()) return;
      this.#error = true;
    } finally {
      if (reqId === this.#reqSeq && this.#isConnected()) {
        this.#loading = false;
        this.#syncBadge();
        this.syncVariants();
        this.#renderList();
      }
    }
  }

  #syncBadge() {
    const badge = this.#getRoot()?.querySelector('#lb-count-badge');
    if (badge) {
      badge.textContent = PUBLIC_COPY.arcade.leaderboardCount(this.#totalEntries);
    }
  }

  async #submitScore(event) {
    event.preventDefault();
    const { cinemaActive, activeGame, activeGameEl, activeState } = this.#getCinemaContext();
    if (this.#submitting || !this.#game || !cinemaActive) return;
    if (activeGame?.id !== this.#game.id) return;

    const c = PUBLIC_COPY.arcade;
    const nickInput = this.#getRoot()?.querySelector('#lb-nick');
    const rawNick = (nickInput ? nickInput.value : this.#nickname).trim();
    if (!rawNick) {
      toast.error(c.nicknameRequiredToast);
      nickInput?.focus();
      return;
    }

    const state = activeGameEl?.getState?.() || activeState;
    const score = Number(state?.score || 0);
    if (!state || score <= 0 || state.canSubmit === false) {
      toast.error(c.scoreZeroToast);
      return;
    }

    const payload = {
      nickname: rawNick,
      score,
      variant: state.variant || this.#game.defaultVariant,
      meta: state.meta || {},
    };
    if (Number.isInteger(state.durationMs) && state.durationMs >= 0) {
      payload.durationMs = state.durationMs;
    }

    this.#submitting = true;
    this.syncSubmitControls();
    try {
      const res = await publicApi.submitArcadeScore(this.#game.id, payload);
      this.#nickname = rawNick;
      patchArcadePrefs({ nickname: rawNick });
      const entry = res?.entry || null;
      const recordStatus = res?.recordStatus || 'created';
      const previousBestScore = res?.previousBestScore ?? null;
      this.#variant = payload.variant;
      if (entry) {
        this.#submittedRuns.set(runKey(this.#game.id, payload.variant), {
          entry,
          recordStatus,
          previousBestScore,
          submittedScore: score,
          submittedMeta: state.meta || {},
        });
      }
      if (Array.isArray(res?.leaderboard)) {
        this.#items = res.leaderboard;
      }
      if (Number.isFinite(Number(res?.totalEntries))) {
        this.#totalEntries = Number(res.totalEntries);
      } else {
        this.#totalEntries = Math.max(this.#totalEntries, this.#items.length);
      }
      this.#error = false;
      this.#syncBadge();
      this.syncVariants();
      this.syncSubmitControls();
      this.#renderList();
      this.#onCatalogRefresh?.();
      if (entry?.rank) {
        const unit = this.#game?.scoreUnit;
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
      this.syncSubmitControls();
    }
  }

  #renderRow(entry, isMine) {
    const c = PUBLIC_COPY.arcade;
    const rank = Number(entry?.rank) || 0;
    const tone = rankBadgeTone(rank);
    const variant = rank === 1 ? 'solid' : 'soft';
    const rowCls = `lb-row${rank === 1 ? ' is-top' : ''}${isMine ? ' is-mine' : ''}`;
    const formatted = this.#game?.formatMetrics
      ? this.#game.formatMetrics(entry)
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

  #renderList() {
    const host = this.#getRoot()?.querySelector('#lb-list-host');
    if (!host) return;
    const c = PUBLIC_COPY.arcade;

    if (this.#loading) {
      renderInto(host, html`<yukilog-skeleton lines="6" height="44"></yukilog-skeleton>`);
      return;
    }

    if (this.#error) {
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
      host.querySelector('#btn-lb-retry')?.addEventListener('click', () => void this.#load(), {
        signal: this.#getSignal?.(),
      });
      return;
    }

    if (!this.#items.length) {
      renderInto(host, html`<yukilog-empty text="${c.leaderboardEmpty}" variant="surface"></yukilog-empty>`);
      return;
    }

    const mineRecord = this.#game
      ? this.#submittedRuns.get(runKey(this.#game.id, this.#variant)) || null
      : null;
    const mineEntry = mineRecord?.entry || null;
    const mineId = mineEntry?.id || '';
    const mineInTop = mineId ? this.#items.some((item) => item.id === mineId) : false;

    renderInto(
      host,
      html`
        <ol class="lb-list">
          ${this.#items.map((entry) =>
            this.#renderRow(entry, Boolean(mineId && entry.id === mineId)),
          )}
        </ol>
        ${mineEntry && !mineInTop
          ? html`
              <div class="lb-outside-divider"><span>${c.myOutsideHint}</span></div>
              <ol class="lb-list">
                ${this.#renderRow(mineEntry, true)}
              </ol>
            `
          : ''}
      `,
    );
  }
}
