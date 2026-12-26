/**
 * 《夜樱 2048（8×8 扩展版）》纯游戏插件组件：<yukilog-game-2048>
 * - 纯粹游戏核心，不包含任何排行榜面板或 localStorage；
 * - 标准 8×8 单步合并引擎、方向键 / WASD / 触控与指针滑动（≥ 26px）、严格单步 Z 撤回；
 * - 通过标准事件 `arcade-state` / `arcade-gameover` / `arcade-open-leaderboard` 与 `<yukilog-arcade-hub>` 通信。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../shared/core/element.js';
import { html, renderInto } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { toast } from '../../../shared/components/toast.js';
import { formatArcadeNumber } from '../registry.js';

const sheet = await loadStyleSheet(new URL('./sakura-2048.css', import.meta.url));

const BOARD_SIZE = 8;
const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;
const VARIANT_ID = '8x8';
const SWIPE_THRESHOLD_PX = 26;
const MAX_DURATION_MS = 86_400_000;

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

export class YukilogGame2048 extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['fullscreen', 'paused'];

  #shellMounted = false;
  #paused = false;

  #grid = emptyGrid();
  #score = 0;
  #moves = 0;
  #maxTile = 0;
  #gameOver = false;
  #undoSnapshot = null;
  #startedAt = 0;
  #newIndices = new Set();
  #mergedIndices = new Set();

  #swipeStart = null;
  #deltaTimers = new Set();

  get paused() {
    return this.#paused || this.hasAttribute('paused');
  }
  set paused(val) {
    this.#paused = Boolean(val);
    this.toggleAttribute('paused', this.#paused);
  }

  onConnect() {
    this.#initBoardState();
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
  }

  onDisconnect() {
    window.removeEventListener('keydown', this.#onKeyDown);
    for (const timer of this.#deltaTimers) clearTimeout(timer);
    this.#deltaTimers.clear();
    this.#swipeStart = null;
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    if (name === 'paused') {
      this.#paused = nextVal !== null;
      return;
    }
    if (name === 'fullscreen') return;
    super.attributeChangedCallback(name, _oldVal, nextVal);
  }

  /** 公共插件接口：获取当前状态快照。 */
  getState() {
    const c = PUBLIC_COPY.arcade.games.sakura2048;
    return {
      score: this.#score,
      canSubmit: this.#score > 0,
      canUndo: Boolean(this.#undoSnapshot),
      variant: VARIANT_ID,
      durationMs: this.#elapsedMs(),
      meta: {
        maxTile: this.#maxTile,
        moves: this.#moves,
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: formatArcadeNumber(this.#score), tone: 'primary' },
        { key: 'maxTile', label: c.maxTileLabel, value: formatArcadeNumber(this.#maxTile), tone: 'secondary' },
        { key: 'moves', label: c.movesLabel, value: formatArcadeNumber(this.#moves), tone: 'default' },
      ],
    };
  }

  /** 公共插件接口：重新开始一局。 */
  restart() {
    this.#initBoardState();
    this.#renderBoard();
    this.#emitState();
  }

  /** 公共插件接口：执行单步撤回。 */
  undo() {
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
    this.#emitState();
    toast.info(PUBLIC_COPY.arcade.games.sakura2048.undoDoneToast);
  }

  #elapsedMs() {
    if (!this.#startedAt) return 0;
    return Math.min(MAX_DURATION_MS, Math.max(0, Math.round(performance.now() - this.#startedAt)));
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
    this.#startedAt = 0;
    this.#newIndices = new Set([first, second].filter((idx) => idx >= 0));
    this.#mergedIndices = new Set();
  }

  #emitState() {
    this.emit('arcade-state', this.getState());
  }

  #move(direction) {
    if (this.#gameOver || this.paused) return;
    const { nextGrid, mergedIndices, gained, changed } = computeMove(this.#grid, direction);
    if (!changed) return;

    if (!this.#startedAt) {
      this.#startedAt = performance.now();
    }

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
    this.#emitState();
    if (gained > 0) this.#spawnScoreDelta(gained);

    if (this.#gameOver) {
      this.emit('arcade-gameover', {
        score: this.#score,
        variant: VARIANT_ID,
        durationMs: this.#elapsedMs(),
        meta: {
          maxTile: this.#maxTile,
          moves: this.#moves,
        },
      });
    }
  }

  #onKeyDown = (event) => {
    if (this.paused) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event)) return;

    const key = event.key;
    if (key === 'z' || key === 'Z') {
      if (!event.repeat && this.#undoSnapshot) {
        event.preventDefault();
        this.undo();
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
    el.textContent = `+${formatArcadeNumber(delta)}`;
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

  #renderBoard() {
    const gridEl = this.$('#board-grid');
    if (!gridEl) return;
    const c = PUBLIC_COPY.arcade.games.sakura2048;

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
      overlayDesc.textContent = c.gameOverDesc(formatArcadeNumber(this.#score), this.#maxTile);
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.arcade.games.sakura2048;

    return html`
      <div class="game-stage">
        <div class="board-shell">
          <span class="score-delta-host" id="score-delta-host" aria-hidden="true"></span>
          <div
            class="board-grid"
            id="board-grid"
            role="application"
            aria-label="${c.boardAria}"
          ></div>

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
      </div>
    `;
  }

  onRendered() {
    this.#renderBoard();
    this.#emitState();

    this.$('#btn-overlay-restart')?.addEventListener('click', () => this.restart(), {
      signal: this.signal,
    });
    this.$('#btn-overlay-submit')?.addEventListener(
      'click',
      () => this.emit('arcade-open-leaderboard', { focusInput: true }),
      { signal: this.signal },
    );

    const boardGrid = this.$('#board-grid');
    if (boardGrid) {
      boardGrid.addEventListener(
        'pointerdown',
        (event) => {
          if (this.paused) return;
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
        if (this.paused) return;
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

defineElement('yukilog-game-2048', YukilogGame2048);
