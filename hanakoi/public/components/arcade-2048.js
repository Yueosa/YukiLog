/**
 * 《夜樱 2048（8×8 扩展版）》+ 全站实时数据库排行榜组件：<yukilog-arcade-2048>
 * - 纯原生 8×8 滑动合并引擎 + Z 键单步撤回（严格最多连续撤回 1 步）；
 * - 支持方向键 / WASD / 触控与指针滑动（阈值 ≥ 26px），输入焦点位于表单内时绝不劫持按键；
 * - 排行榜 100% 实时来自后端数据库（GET/POST /api/public/arcade/2048/scores），零 localStorage。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./arcade-2048.css', import.meta.url));

const BOARD_SIZE = 8;
const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;
const SWIPE_THRESHOLD_PX = 26;

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function emptyGrid() {
  return Array(CELL_COUNT).fill(0);
}

function spawnRandomTile(grid) {
  const empties = [];
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i] === 0) empties.push(i);
  }
  if (!empties.length) return -1;
  const pick = empties[Math.floor(Math.random() * empties.length)];
  grid[pick] = Math.random() < 0.9 ? 2 : 4;
  return pick;
}

function slideLine(values) {
  const nonZero = [];
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] !== 0) nonZero.push(values[i]);
  }
  const line = [];
  const mergedPositions = [];
  let gained = 0;
  let i = 0;
  while (i < nonZero.length) {
    if (i + 1 < nonZero.length && nonZero[i] === nonZero[i + 1]) {
      const merged = nonZero[i] * 2;
      line.push(merged);
      mergedPositions.push(line.length - 1);
      gained += merged;
      i += 2;
    } else {
      line.push(nonZero[i]);
      i += 1;
    }
  }
  while (line.length < BOARD_SIZE) line.push(0);
  let changed = false;
  for (let idx = 0; idx < BOARD_SIZE; idx += 1) {
    if (line[idx] !== values[idx]) {
      changed = true;
      break;
    }
  }
  return { line, mergedPositions, gained, changed };
}

function computeMove(grid, direction) {
  const nextGrid = [...grid];
  const mergedIndices = new Set();
  let totalGained = 0;
  let anyChanged = false;

  for (let outer = 0; outer < BOARD_SIZE; outer += 1) {
    const indices = [];
    for (let inner = 0; inner < BOARD_SIZE; inner += 1) {
      if (direction === 'left') indices.push(outer * BOARD_SIZE + inner);
      else if (direction === 'right') indices.push(outer * BOARD_SIZE + (BOARD_SIZE - 1 - inner));
      else if (direction === 'up') indices.push(inner * BOARD_SIZE + outer);
      else indices.push((BOARD_SIZE - 1 - inner) * BOARD_SIZE + outer);
    }

    const lineValues = indices.map((idx) => grid[idx]);
    const { line, mergedPositions, gained, changed } = slideLine(lineValues);
    if (changed) anyChanged = true;
    totalGained += gained;

    for (let pos = 0; pos < BOARD_SIZE; pos += 1) {
      nextGrid[indices[pos]] = line[pos];
    }
    for (const pos of mergedPositions) {
      mergedIndices.add(indices[pos]);
    }
  }

  return { nextGrid, mergedIndices, gained: totalGained, changed: anyChanged };
}

function hasLegalMoves(grid) {
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      const val = grid[r * BOARD_SIZE + c];
      if (val === 0) return true;
      if (c + 1 < BOARD_SIZE && grid[r * BOARD_SIZE + c + 1] === val) return true;
      if (r + 1 < BOARD_SIZE && grid[(r + 1) * BOARD_SIZE + c] === val) return true;
    }
  }
  return false;
}

function maxOfGrid(grid) {
  let best = 0;
  for (let i = 0; i < grid.length; i += 1) {
    if (grid[i] > best) best = grid[i];
  }
  return best;
}

function tileVisualKey(val) {
  return val > 2048 ? 'super' : String(val);
}

function tileDigitBucket(val) {
  const len = String(val).length;
  return len >= 5 ? '5' : String(len);
}

function rankBadgeTone(rank) {
  if (rank === 1) return 'warn';
  if (rank === 2) return 'primary';
  if (rank === 3) return 'secondary';
  return 'default';
}

function maxTileBadgeTone(tile) {
  if (tile >= 2048) return 'warn';
  if (tile >= 256) return 'secondary';
  if (tile >= 32) return 'primary';
  return 'default';
}

function isTypingTarget(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!node || node.nodeType !== 1) continue;
    const tag = node.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      tag === 'YUKILOG-INPUT' ||
      tag === 'YUKILOG-TEXTAREA' ||
      node.isContentEditable
    ) {
      return true;
    }
  }
  return false;
}

export class YukilogArcade2048 extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #site = null;

  #grid = emptyGrid();
  #score = 0;
  #moves = 0;
  #maxTile = 0;
  #gameOver = false;
  #undoSnapshot = null;
  #newIndices = new Set();
  #mergedIndices = new Set();

  #nickname = '';
  #submitting = false;
  #submittedEntry = null;

  #loadingBoard = true;
  #loadError = false;
  #leaderboard = [];
  #totalEntries = 0;

  #swipeStart = null;
  #deltaTimers = new Set();

  set site(val) {
    this.#site = val || null;
  }
  get site() {
    return this.#site;
  }

  onConnect() {
    this.#initBoardState();

    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    void this.#loadLeaderboard();
  }

  onDisconnect() {
    window.removeEventListener('keydown', this.#onKeyDown);
    for (const timer of this.#deltaTimers) clearTimeout(timer);
    this.#deltaTimers.clear();
    this.#swipeStart = null;
  }

  #initBoardState() {
    const grid = emptyGrid();
    const first = spawnRandomTile(grid);
    const second = spawnRandomTile(grid);
    this.#grid = grid;
    this.#score = 0;
    this.#moves = 0;
    this.#maxTile = maxOfGrid(grid);
    this.#gameOver = false;
    this.#undoSnapshot = null;
    this.#newIndices = new Set([first, second].filter((idx) => idx >= 0));
    this.#mergedIndices = new Set();
  }

  #restartGame() {
    this.#initBoardState();
    this.#submittedEntry = null;
    this.#renderBoard();
    this.#syncHud();
    this.#syncControls();
    this.#renderLeaderboard();
  }

  #move(direction) {
    if (this.#gameOver) return;
    const { nextGrid, mergedIndices, gained, changed } = computeMove(this.#grid, direction);
    if (!changed) return;

    // 仅在棋盘确实发生变化时保存单步撤回快照（严格最多连续撤回 1 步）
    this.#undoSnapshot = {
      grid: [...this.#grid],
      score: this.#score,
      moves: this.#moves,
      maxTile: this.#maxTile,
    };

    const spawned = spawnRandomTile(nextGrid);
    this.#grid = nextGrid;
    this.#score += gained;
    this.#moves += 1;
    this.#maxTile = maxOfGrid(nextGrid);
    this.#newIndices = spawned >= 0 ? new Set([spawned]) : new Set();
    this.#mergedIndices = mergedIndices;
    this.#gameOver = !hasLegalMoves(nextGrid);

    this.#renderBoard();
    this.#syncHud();
    this.#syncControls();
    if (gained > 0) this.#spawnScoreDelta(gained);
  }

  #undo() {
    if (!this.#undoSnapshot) return;
    const snap = this.#undoSnapshot;
    this.#undoSnapshot = null;
    this.#grid = snap.grid;
    this.#score = snap.score;
    this.#moves = snap.moves;
    this.#maxTile = snap.maxTile;
    this.#gameOver = false;
    this.#newIndices = new Set();
    this.#mergedIndices = new Set();

    this.#renderBoard();
    this.#syncHud();
    this.#syncControls();
    toast.info(PUBLIC_COPY.arcade2048.undoDoneToast);
  }

  #onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event)) return;

    const key = event.key;
    if (key === 'z' || key === 'Z') {
      if (!event.repeat && this.#undoSnapshot) {
        event.preventDefault();
        this.#undo();
      }
      return;
    }

    if (this.#gameOver) return;

    let dir = '';
    if (key === 'ArrowUp' || key === 'w' || key === 'W') dir = 'up';
    else if (key === 'ArrowDown' || key === 's' || key === 'S') dir = 'down';
    else if (key === 'ArrowLeft' || key === 'a' || key === 'A') dir = 'left';
    else if (key === 'ArrowRight' || key === 'd' || key === 'D') dir = 'right';

    if (!dir) return;
    if (key.startsWith('Arrow')) event.preventDefault();
    this.#move(dir);
  };

  #spawnScoreDelta(delta) {
    const host = this.$('#score-delta-host');
    if (!host) return;
    const el = document.createElement('span');
    el.className = 'score-delta';
    el.textContent = `+${formatNumber(delta)}`;
    host.append(el);
    const cleanup = () => {
      el.remove();
      clearTimeout(timer);
      this.#deltaTimers.delete(timer);
    };
    const timer = setTimeout(cleanup, 900);
    this.#deltaTimers.add(timer);
    el.addEventListener('animationend', cleanup, { once: true });
  }

  async #loadLeaderboard() {
    this.#loadingBoard = true;
    this.#loadError = false;
    this.#renderLeaderboard();
    try {
      const res = await publicApi.arcade2048Scores();
      this.#leaderboard = Array.isArray(res?.items) ? res.items : [];
      this.#totalEntries = Number(res?.totalEntries ?? this.#leaderboard.length) || 0;
    } catch {
      this.#loadError = true;
    } finally {
      this.#loadingBoard = false;
      this.#syncLeaderboardBadge();
      this.#renderLeaderboard();
    }
  }

  async #submitScore(event) {
    event.preventDefault();
    if (this.#submitting) return;
    const c = PUBLIC_COPY.arcade2048;

    const nickInput = this.$('#arcade-nick');
    const rawNick = (nickInput ? nickInput.value : this.#nickname).trim();
    if (!rawNick) {
      toast.error(c.nicknameRequiredToast);
      nickInput?.focus();
      return;
    }
    if (this.#score <= 0) {
      toast.error(c.scoreZeroToast);
      return;
    }

    this.#submitting = true;
    this.#syncControls();
    try {
      const res = await publicApi.submitArcade2048Score({
        nickname: rawNick,
        score: this.#score,
        maxTile: this.#maxTile,
        moves: this.#moves,
        boardSize: BOARD_SIZE,
      });
      this.#submittedEntry = res?.entry || null;
      if (Array.isArray(res?.leaderboard)) {
        this.#leaderboard = res.leaderboard;
      }
      this.#totalEntries = Math.max(this.#totalEntries + 1, this.#leaderboard.length);
      this.#loadError = false;
      this.#syncLeaderboardBadge();
      this.#syncControls();
      this.#renderLeaderboard();
      if (this.#submittedEntry?.rank) {
        toast.success(c.submittedToast(this.#submittedEntry.rank));
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#syncControls();
    }
  }

  #renderBoard() {
    const gridEl = this.$('#board-grid');
    if (!gridEl) return;

    renderInto(
      gridEl,
      html`
        ${this.#grid.map((val, idx) => {
          if (!val) return html`<div class="cell"></div>`;
          const popCls = this.#newIndices.has(idx)
            ? ' is-new'
            : this.#mergedIndices.has(idx)
              ? ' is-merged'
              : '';
          return html`
            <div class="cell">
              <div
                class="tile${popCls}"
                data-tile="${tileVisualKey(val)}"
                data-digits="${tileDigitBucket(val)}"
              >${val}</div>
            </div>
          `;
        })}
      `,
    );

    const overlay = this.$('#board-overlay');
    const overlayDesc = this.$('#overlay-desc');
    if (overlay) {
      overlay.hidden = !this.#gameOver;
    }
    if (overlayDesc && this.#gameOver) {
      overlayDesc.textContent = PUBLIC_COPY.arcade2048.gameOverDesc(
        formatNumber(this.#score),
        this.#maxTile,
      );
    }
  }

  #syncHud() {
    const scoreEl = this.$('#hud-score');
    const maxEl = this.$('#hud-max');
    const movesEl = this.$('#hud-moves');
    if (scoreEl) scoreEl.textContent = formatNumber(this.#score);
    if (maxEl) maxEl.textContent = formatNumber(this.#maxTile);
    if (movesEl) movesEl.textContent = formatNumber(this.#moves);
  }

  #syncLeaderboardBadge() {
    const badge = this.$('#lb-count-badge');
    if (!badge) return;
    badge.textContent = PUBLIC_COPY.arcade2048.leaderboardCount(this.#totalEntries);
  }

  #syncControls() {
    const c = PUBLIC_COPY.arcade2048;
    const undoBtn = this.$('#btn-undo');
    if (undoBtn) {
      const canUndo = Boolean(this.#undoSnapshot);
      undoBtn.disabled = !canUndo;
      undoBtn.setAttribute('data-tip', canUndo ? c.undoTip : c.undoEmptyTip);
    }

    const submitBtn = this.$('#arcade-submit');
    if (submitBtn) {
      submitBtn.loading = this.#submitting;
      submitBtn.disabled = this.#submitting || this.#score <= 0;
    }

    const helper = this.$('#submit-helper');
    if (helper) {
      const showSubmitted =
        this.#submittedEntry &&
        this.#submittedEntry.score === this.#score &&
        this.#submittedEntry.moves === this.#moves;
      helper.classList.toggle('is-success', Boolean(showSubmitted));
      if (showSubmitted) {
        helper.textContent = c.submittedFeedback(
          this.#submittedEntry.rank,
          formatNumber(this.#submittedEntry.score),
        );
      } else if (this.#score > 0) {
        helper.textContent = c.runSummary(
          formatNumber(this.#score),
          this.#maxTile,
          this.#moves,
        );
      } else {
        helper.textContent = c.runSummaryIdle;
      }
    }
  }

  #renderLeaderboardRow(entry, isMine) {
    const c = PUBLIC_COPY.arcade2048;
    const rank = Number(entry.rank) || 0;
    const tone = rankBadgeTone(rank);
    const variant = rank === 1 ? 'solid' : 'soft';
    const rowCls = `lb-row${rank === 1 ? ' is-top' : ''}${isMine ? ' is-mine' : ''}`;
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
          <span class="lb-moves">${c.movesUnit(entry.moves)}</span>
        </div>
        <div class="lb-stats">
          <span class="lb-score">${c.scoreUnit(formatNumber(entry.score))}</span>
          <yukilog-badge size="xs" tone="${maxTileBadgeTone(entry.maxTile)}">${c.maxTileUnit(entry.maxTile)}</yukilog-badge>
        </div>
      </li>
    `;
  }

  #renderLeaderboard() {
    const host = this.$('#leaderboard-host');
    if (!host) return;
    const c = PUBLIC_COPY.arcade2048;

    if (this.#loadingBoard) {
      renderInto(host, html`<yukilog-skeleton lines="5" height="24"></yukilog-skeleton>`);
      return;
    }

    if (this.#loadError) {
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

    if (!this.#leaderboard.length) {
      renderInto(host, html`<yukilog-empty text="${c.leaderboardEmpty}" variant="surface"></yukilog-empty>`);
      return;
    }

    const mineId = this.#submittedEntry?.id || '';
    const mineInTop = mineId ? this.#leaderboard.some((item) => item.id === mineId) : false;

    renderInto(
      host,
      html`
        <ol class="lb-list">
          ${this.#leaderboard.map((entry) => this.#renderLeaderboardRow(entry, Boolean(mineId && entry.id === mineId)))}
        </ol>
        ${this.#submittedEntry && !mineInTop
          ? html`
              <div class="lb-outside-divider"><span>${c.myOutsideHint}</span></div>
              <ol class="lb-list">
                ${this.#renderLeaderboardRow(this.#submittedEntry, true)}
              </ol>
            `
          : ''}
      `,
    );
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.arcade2048;

    return html`
      <div class="arcade-grid">
        <yukilog-panel heading="${c.heading}" subtitle="${c.subtitle}" padding="md">
          <div slot="actions" class="panel-actions">
            <yukilog-button
              id="btn-undo"
              size="sm"
              tone="secondary"
              pill
              disabled
              data-tip="${c.undoEmptyTip}"
            >
              <span class="kbd-chip" aria-hidden="true">${c.undoKey}</span>
              <span>${c.undoLabel}</span>
            </yukilog-button>
            <yukilog-button
              id="btn-restart"
              size="sm"
              tone="ghost"
              pill
              data-tip="${c.restartTip}"
            >
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span>${c.restartLabel}</span>
            </yukilog-button>
          </div>

          <div class="hud-strip">
            <div class="metric-tile is-score">
              <span class="metric-label">${c.scoreLabel}</span>
              <span class="metric-value" id="hud-score">0</span>
              <span class="score-delta-host" id="score-delta-host" aria-hidden="true"></span>
            </div>
            <div class="metric-tile is-max">
              <span class="metric-label">${c.maxTileLabel}</span>
              <span class="metric-value" id="hud-max">2</span>
            </div>
            <div class="metric-tile is-moves">
              <span class="metric-label">${c.movesLabel}</span>
              <span class="metric-value" id="hud-moves">0</span>
            </div>
          </div>

          <div class="board-shell">
            <div class="board-grid" id="board-grid" role="application" aria-label="${c.boardAria}"></div>
            <div class="board-overlay" id="board-overlay" hidden>
              <div class="overlay-card">
                <h3 class="overlay-title">${c.gameOverTitle}</h3>
                <p class="overlay-desc" id="overlay-desc"></p>
                <div class="overlay-actions">
                  <yukilog-button id="btn-overlay-submit" tone="primary" size="md" pill>
                    <span>${c.gameOverSubmitBtn}</span>
                  </yukilog-button>
                  <yukilog-button id="btn-overlay-restart" tone="secondary" size="md" pill>
                    <yukilog-icon name="refresh" size="14"></yukilog-icon>
                    <span>${c.gameOverRestartBtn}</span>
                  </yukilog-button>
                </div>
              </div>
            </div>
          </div>

          <p class="board-legend">${c.controlsLegend}</p>
        </yukilog-panel>

        <yukilog-panel heading="${c.leaderboardHeading}" subtitle="${c.leaderboardSubtitle}" padding="md">
          <yukilog-badge id="lb-count-badge" slot="actions" tone="primary" size="sm">
            ${c.leaderboardCount(0)}
          </yukilog-badge>

          <div class="submit-box">
            <form class="submit-form" id="arcade-form">
              <div class="submit-row">
                <yukilog-input
                  id="arcade-nick"
                  placeholder="${c.nicknamePlaceholder}"
                  maxlength="24"
                  autocomplete="nickname"
                ></yukilog-input>
                <yukilog-button id="arcade-submit" type="submit" tone="primary" size="md" pill disabled>
                  <span>${c.submitBtn}</span>
                </yukilog-button>
              </div>
              <p class="submit-helper" id="submit-helper" aria-live="polite">${c.runSummaryIdle}</p>
            </form>
          </div>

          <div class="leaderboard-host" id="leaderboard-host"></div>
        </yukilog-panel>
      </div>
    `;
  }

  onRendered() {
    this.#renderBoard();
    this.#syncHud();
    this.#syncLeaderboardBadge();
    this.#syncControls();
    this.#renderLeaderboard();

    this.$('#btn-undo')?.addEventListener('click', () => this.#undo(), { signal: this.signal });
    this.$('#btn-restart')?.addEventListener('click', () => this.#restartGame(), { signal: this.signal });
    this.$('#btn-overlay-restart')?.addEventListener('click', () => this.#restartGame(), { signal: this.signal });
    this.$('#btn-overlay-submit')?.addEventListener(
      'click',
      () => {
        const nick = this.$('#arcade-nick');
        nick?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        nick?.focus();
      },
      { signal: this.signal },
    );

    const nickInput = this.$('#arcade-nick');
    nickInput?.addEventListener(
      'input',
      (event) => {
        this.#nickname = String(event.detail?.value ?? nickInput.value ?? '');
      },
      { signal: this.signal },
    );

    this.$('#arcade-form')?.addEventListener('submit', (event) => void this.#submitScore(event), {
      signal: this.signal,
    });

    const boardGrid = this.$('#board-grid');
    if (boardGrid) {
      boardGrid.addEventListener(
        'pointerdown',
        (event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          this.#swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
        },
        { signal: this.signal },
      );

      const onPointerEnd = (event) => {
        if (!this.#swipeStart || event.pointerId !== this.#swipeStart.id) return;
        const dx = event.clientX - this.#swipeStart.x;
        const dy = event.clientY - this.#swipeStart.y;
        this.#swipeStart = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) return;
        if (Math.abs(dx) >= Math.abs(dy)) {
          this.#move(dx > 0 ? 'right' : 'left');
        } else {
          this.#move(dy > 0 ? 'down' : 'up');
        }
      };

      window.addEventListener('pointerup', onPointerEnd, { signal: this.signal });
      window.addEventListener(
        'pointercancel',
        (event) => {
          if (this.#swipeStart && event.pointerId === this.#swipeStart.id) {
            this.#swipeStart = null;
          }
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-arcade-2048', YukilogArcade2048);
