/**
 * 《夜樱 1999》星图魔物扫雷（Mamono Sweeper）游戏插件：<yukilog-game-1999>
 * - 双规格星盘：标准星图 16×16（35 只星灵）与深渊星域 20×16（52 只星灵）；
 * - 首击 3×3 零星灵安全区 + 洪泛展开；
 * - 丝滑动态「剩余星灵等级之和」+ 收服自动递减跳变 + 安全洞察呼吸光晕 + 智能快捷连开（Chord）；
 * - 右键循环星印 / 悬停 1–5 速标 / 0 清除 / 右栏星印画笔与可点击五阶星灵图鉴；
 * - 接入游戏厅统一存档契约（`exportSave` / `importSave` / 双图独立自动续玩），不拦截 Escape 键。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getGameSaveSlot,
  getLastVariant,
  setGameMuted,
  setGameSaveSlot,
  setLastVariant,
  validateGameSlot,
} from '../../saves.js';
import { SynthAudio1999 } from './audio.js';
import { renderAstrolabeBadgeSvg, renderShieldHeartSvg, renderSpiritSvg } from './sprites.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-1999.css', import.meta.url));

const MAX_HP = 5;
const MAX_LEVEL = 5;
const EXP_BY_LEVEL = Object.freeze([0, 1, 2, 4, 8, 16]);

const MODE_CONFIGS = Object.freeze({
  classic: Object.freeze({
    variant: 'classic',
    cols: 16,
    rows: 16,
    counts: Object.freeze([0, 10, 9, 7, 5, 4]),
    thresholds: Object.freeze([0, 7, 22, 46, 82]),
    clearBonus: 8000,
    speedCap: 3000,
  }),
  expert: Object.freeze({
    variant: 'expert',
    cols: 20,
    rows: 16,
    counts: Object.freeze([0, 14, 12, 10, 9, 7]),
    thresholds: Object.freeze([0, 10, 30, 64, 120]),
    clearBonus: 12000,
    speedCap: 4000,
  }),
});

function formatNum(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function numTierClass(sum) {
  if (sum <= 2) return 'tier-1';
  if (sum <= 5) return 'tier-2';
  if (sum <= 9) return 'tier-3';
  return 'tier-4';
}

function getModeMeta(variant) {
  return ARCADE_1999_COPY.modes.find((m) => m.value === variant) || ARCADE_1999_COPY.modes[0];
}

function totalSpiritsOf(cfg) {
  let total = 0;
  for (let lv = 1; lv <= MAX_LEVEL; lv += 1) total += cfg.counts[lv];
  return total;
}

export class YukilogGame1999 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];
  static observedAttributes = ['fullscreen', 'paused'];

  #shellMounted = false;
  #listenersBound = false;
  #paused = false;
  #audio = new SynthAudio1999();
  #resizeObserver = null;

  #variant = 'classic';
  #cfg = MODE_CONFIGS.classic;
  #totalSpirits = totalSpiritsOf(MODE_CONFIGS.classic);
  #phase = 'ready'; // 'ready' | 'playing' | 'victory' | 'gameover'

  #cells = [];
  #cellEls = [];
  #cellSigs = [];

  #level = 1;
  #exp = 0;
  #hp = MAX_HP;
  #score = 0;
  #streak = 0;
  #defeated = 0;
  #mistakes = 0;
  #cleared = false;
  #clearBonusAwarded = 0;
  #remainByLv = [0, 10, 9, 7, 5, 4];

  #brush = 0; // 0 = explore, 1..5 = mark Lv.1..5
  #hoveredIdx = -1;
  #inspectingBoard = false;

  #accumulatedMs = 0;
  #runActiveSince = 0;

  #bannerTimer = 0;
  #shakeTimer = 0;
  #peekTimer = 0;
  #peekIndices = [];

  #renderedGridSig = '';
  #renderedHp = -1;

  set paused(val) {
    const next = Boolean(val);
    if (next === this.#paused) return;
    if (this.#phase === 'playing') {
      if (next && this.#runActiveSince > 0) {
        this.#accumulatedMs += Math.max(0, performance.now() - this.#runActiveSince);
        this.#runActiveSince = 0;
      } else if (!next && this.#runActiveSince === 0) {
        this.#runActiveSince = performance.now();
      }
    }
    this.#paused = next;
  }

  get paused() {
    return this.#paused;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'fullscreen' && this.isConnected) {
      requestAnimationFrame(() => this.#syncBoardGeometry());
    } else if (name === 'paused') {
      this.paused = next !== null;
    }
  }

  onDisconnect() {
    this.#persistSave();
    clearTimeout(this.#bannerTimer);
    clearTimeout(this.#shakeTimer);
    clearTimeout(this.#peekTimer);
    this.#bannerTimer = 0;
    this.#shakeTimer = 0;
    this.#peekTimer = 0;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#listenersBound = false;
    this.#shellMounted = false;
    this.#renderedGridSig = '';
    this.#renderedHp = -1;
    this.#audio.destroy();
  }

  #getDurationMs() {
    if (this.#phase === 'ready') return 0;
    let total = this.#accumulatedMs;
    if (this.#phase === 'playing' && this.#runActiveSince > 0) {
      total += Math.max(0, performance.now() - this.#runActiveSince);
    }
    return Math.max(0, Math.round(total));
  }

  #freezeClock() {
    if (this.#runActiveSince > 0) {
      this.#accumulatedMs += Math.max(0, performance.now() - this.#runActiveSince);
      this.#runActiveSince = 0;
    }
  }

  getState() {
    const c = ARCADE_1999_COPY;
    const modeMeta = getModeMeta(this.#variant);
    const remainTotal = Math.max(0, this.#totalSpirits - this.#defeated);
    return {
      score: this.#score,
      canSubmit: this.#score > 0,
      canUndo: false,
      variant: this.#variant,
      variantLabel: modeMeta.variantLabel,
      durationMs: this.#getDurationMs(),
      meta: {
        level: this.#level,
        defeated: this.#defeated,
        cleared: this.#cleared,
        hpLeft: this.#hp,
        mistakes: this.#mistakes,
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: formatNum(this.#score), tone: 'primary' },
        { key: 'level', label: c.levelLabel, value: c.levelUnit(this.#level), tone: 'secondary' },
        { key: 'remain', label: c.remainLabel, value: c.remainUnit(remainTotal), tone: 'default' },
      ],
    };
  }

  /** 公共插件接口：导出当前进行中星盘存档。 */
  exportSave() {
    if (this.#phase !== 'playing') return null;
    const total = this.#cells.length;
    if (total !== this.#cfg.cols * this.#cfg.rows) return null;
    const spirits = new Array(total);
    const states = new Array(total);
    const marks = new Array(total);
    for (let i = 0; i < total; i += 1) {
      const cell = this.#cells[i];
      spirits[i] = String(cell.spiritLv || 0);
      states[i] = cell.captured ? '2' : cell.exposed ? '3' : cell.revealed ? '1' : '0';
      marks[i] = String(cell.mark || 0);
    }
    return {
      variant: this.#variant,
      level: this.#level,
      exp: this.#exp,
      hp: this.#hp,
      score: this.#score,
      streak: this.#streak,
      defeated: this.#defeated,
      mistakes: this.#mistakes,
      brush: this.#brush,
      durationMs: this.#getDurationMs(),
      spirits: spirits.join(''),
      states: states.join(''),
      marks: marks.join(''),
    };
  }

  /** 公共插件接口：热加载并恢复一份已校验的星盘存档。 */
  importSave(rawSlot) {
    const slot = validateGameSlot('1999', rawSlot);
    if (!slot) return false;

    clearTimeout(this.#bannerTimer);
    clearTimeout(this.#shakeTimer);
    clearTimeout(this.#peekTimer);
    this.#clearPeek();

    this.#variant = slot.variant === 'expert' ? 'expert' : 'classic';
    this.#cfg = MODE_CONFIGS[this.#variant];
    this.#totalSpirits = totalSpiritsOf(this.#cfg);
    this.#phase = 'playing';

    this.#level = slot.level;
    this.#exp = slot.exp;
    this.#hp = slot.hp;
    this.#score = slot.score;
    this.#streak = slot.streak;
    this.#defeated = slot.defeated;
    this.#mistakes = slot.mistakes;
    this.#cleared = false;
    this.#clearBonusAwarded = 0;
    this.#brush = slot.brush || 0;
    this.#hoveredIdx = -1;
    this.#inspectingBoard = false;
    this.#accumulatedMs = slot.durationMs || 0;
    this.#runActiveSince = this.#paused ? 0 : performance.now();
    this.#renderedHp = -1;

    const totalCells = this.#cfg.cols * this.#cfg.rows;
    const remainByLv = [0, 0, 0, 0, 0, 0];
    this.#cells = new Array(totalCells);
    for (let i = 0; i < totalCells; i += 1) {
      const sp = slot.spirits.charCodeAt(i) - 48;
      const st = slot.states.charCodeAt(i) - 48;
      const mk = slot.marks.charCodeAt(i) - 48;
      const captured = st === 2;
      const exposed = st === 3;
      const revealed = st === 1 || captured;
      if (sp > 0 && !captured) remainByLv[sp] += 1;
      this.#cells[i] = {
        idx: i,
        r: Math.floor(i / this.#cfg.cols),
        c: i % this.#cfg.cols,
        spiritLv: sp,
        captured,
        wasCaptured: captured,
        revealed,
        exposed,
        finalReveal: false,
        mark: revealed || exposed ? 0 : mk,
        remSum: 0,
      };
    }
    this.#remainByLv = remainByLv;
    for (const cell of this.#cells) {
      cell.remSum = this.#computeCellRemainingSum(cell);
    }

    setLastVariant('1999', this.#variant);
    const seg = this.$('#seg-mode');
    if (seg && seg.value !== this.#variant) {
      seg.value = this.#variant;
    }

    this.$('#fx-layer')?.replaceChildren();
    const frame = this.$('#board-frame');
    frame?.classList.remove('is-shake', 'is-hurt-flash', 'is-levelup-flash');
    frame?.classList.toggle('is-brush-active', this.#brush > 0);
    this.#hideBanner();
    this.#renderResultOverlay(false);
    this.#mountBoardCells();
    this.#syncAllCells();
    this.#syncBoardGeometry();
    this.#syncRail();
    this.#syncStageFoot();
    this.#persistSave();
    this.emit('arcade-state', this.getState());
    return true;
  }

  #persistSave() {
    if (this.#phase === 'playing') {
      const snap = this.exportSave();
      if (snap) setGameSaveSlot('1999', this.#variant, snap);
      return;
    }
    if (this.#phase === 'victory' || this.#phase === 'gameover') {
      clearGameSaveSlot('1999', this.#variant);
    }
  }

  restart() {
    clearGameSaveSlot('1999', this.#variant);
    this.#initNewRun(this.#variant);
  }

  #switchMode(nextVariant) {
    const key = nextVariant === 'expert' ? 'expert' : 'classic';
    if (key === this.#variant && this.#phase === 'ready') return;
    this.#persistSave();
    setLastVariant('1999', key);
    const saved = getGameSaveSlot('1999', key);
    if (saved) {
      this.importSave(saved);
      return;
    }
    this.#initNewRun(key);
  }

  #initNewRun(variant) {
    clearTimeout(this.#bannerTimer);
    clearTimeout(this.#shakeTimer);
    clearTimeout(this.#peekTimer);
    this.#clearPeek();

    this.#variant = variant === 'expert' ? 'expert' : 'classic';
    this.#cfg = MODE_CONFIGS[this.#variant];
    this.#totalSpirits = totalSpiritsOf(this.#cfg);
    this.#phase = 'ready';

    this.#level = 1;
    this.#exp = 0;
    this.#hp = MAX_HP;
    this.#score = 0;
    this.#streak = 0;
    this.#defeated = 0;
    this.#mistakes = 0;
    this.#cleared = false;
    this.#clearBonusAwarded = 0;
    this.#remainByLv = [...this.#cfg.counts];
    this.#brush = 0;
    this.#hoveredIdx = -1;
    this.#inspectingBoard = false;
    this.#accumulatedMs = 0;
    this.#runActiveSince = 0;
    this.#renderedHp = -1;

    const totalCells = this.#cfg.cols * this.#cfg.rows;
    this.#cells = new Array(totalCells);
    for (let i = 0; i < totalCells; i += 1) {
      this.#cells[i] = {
        idx: i,
        r: Math.floor(i / this.#cfg.cols),
        c: i % this.#cfg.cols,
        spiritLv: 0,
        captured: false,
        wasCaptured: false,
        revealed: false,
        exposed: false,
        finalReveal: false,
        mark: 0,
        remSum: 0,
      };
    }

    const seg = this.$('#seg-mode');
    if (seg && seg.value !== this.#variant) {
      seg.value = this.#variant;
    }

    this.$('#fx-layer')?.replaceChildren();
    this.$('#board-frame')?.classList.remove(
      'is-brush-active',
      'is-shake',
      'is-hurt-flash',
      'is-levelup-flash',
    );
    this.#hideBanner();
    this.#renderResultOverlay(false);
    this.#mountBoardCells();
    this.#syncAllCells();
    this.#syncBoardGeometry();
    this.#syncRail();
    this.#syncStageFoot();
    this.emit('arcade-state', this.getState());
  }

  #neighborsOf(r, c) {
    const { rows, cols } = this.#cfg;
    const out = [];
    for (let dr = -1; dr <= 1; dr += 1) {
      const nr = r + dr;
      if (nr < 0 || nr >= rows) continue;
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const nc = c + dc;
        if (nc < 0 || nc >= cols) continue;
        out.push(this.#cells[nr * cols + nc]);
      }
    }
    return out;
  }

  #generateBoardSafe(firstIdx) {
    const { cols, rows, counts } = this.#cfg;
    const total = cols * rows;
    const first = this.#cells[firstIdx];
    const forbidden = new Set([firstIdx]);
    for (const n of this.#neighborsOf(first.r, first.c)) {
      forbidden.add(n.idx);
    }

    const baseCandidates = [];
    for (let i = 0; i < total; i += 1) {
      if (!forbidden.has(i)) baseCandidates.push(i);
    }

    const minOpen = this.#variant === 'expert' ? 18 : 16;
    const minOnes = 2;
    const maxAttempts = 24;
    let bestSpirits = null;
    let bestQuality = -1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidates = baseCandidates.slice();
      for (let i = candidates.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = candidates[i];
        candidates[i] = candidates[j];
        candidates[j] = tmp;
      }

      const spirits = new Uint8Array(total);
      let cursor = 0;
      for (let lv = 1; lv <= MAX_LEVEL; lv += 1) {
        for (let k = 0; k < counts[lv]; k += 1) {
          spirits[candidates[cursor]] = lv;
          cursor += 1;
        }
      }

      // 轻量化模拟首击 BFS：优先确保大片安全空域 + 至少 2 个数字 1 的零猜测开局线索
      const visited = new Uint8Array(total);
      const queue = [firstIdx];
      visited[firstIdx] = 1;
      let head = 0;
      let openedCount = 0;
      let onesCount = 0;

      while (head < queue.length) {
        const curIdx = queue[head];
        head += 1;
        if (spirits[curIdx] > 0) continue;
        openedCount += 1;

        const r = Math.floor(curIdx / cols);
        const c = curIdx % cols;
        let sum = 0;
        for (let dr = -1; dr <= 1; dr += 1) {
          const nr = r + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc += 1) {
            if (dr === 0 && dc === 0) continue;
            const nc = c + dc;
            if (nc < 0 || nc >= cols) continue;
            sum += spirits[nr * cols + nc];
          }
        }

        if (sum === 1) {
          onesCount += 1;
        } else if (sum === 0) {
          for (let dr = -1; dr <= 1; dr += 1) {
            const nr = r + dr;
            if (nr < 0 || nr >= rows) continue;
            for (let dc = -1; dc <= 1; dc += 1) {
              if (dr === 0 && dc === 0) continue;
              const nc = c + dc;
              if (nc < 0 || nc >= cols) continue;
              const nIdx = nr * cols + nc;
              if (!visited[nIdx] && spirits[nIdx] === 0) {
                visited[nIdx] = 1;
                queue.push(nIdx);
              }
            }
          }
        }
      }

      if (openedCount >= minOpen && onesCount >= minOnes) {
        bestSpirits = spirits;
        break;
      }

      const quality = (onesCount >= minOnes ? 1000 : onesCount * 300) + openedCount;
      if (quality > bestQuality) {
        bestQuality = quality;
        bestSpirits = spirits;
      }
    }

    if (bestSpirits) {
      for (let i = 0; i < total; i += 1) {
        this.#cells[i].spiritLv = bestSpirits[i];
      }
    }

    this.#recomputeAllRemainingSums();
  }

  #computeCellRemainingSum(cell) {
    let sum = 0;
    for (const n of this.#neighborsOf(cell.r, cell.c)) {
      if (n.spiritLv > 0 && !n.captured) {
        sum += n.spiritLv;
      }
    }
    return sum;
  }

  #recomputeAllRemainingSums() {
    for (let i = 0; i < this.#cells.length; i += 1) {
      this.#cells[i].remSum = this.#computeCellRemainingSum(this.#cells[i]);
    }
  }

  #recomputeLevel() {
    const thresholds = this.#cfg.thresholds;
    let next = 1;
    for (let lv = 2; lv <= MAX_LEVEL; lv += 1) {
      if (this.#exp >= thresholds[lv - 1]) {
        next = lv;
      }
    }
    return next;
  }

  #capScore(rawScore, cleared) {
    const maxAllowed =
      this.#defeated * 1400 +
      this.#level * 4000 +
      (cleared ? 22000 : 0) +
      this.#hp * 2000 +
      3000;
    return Math.min(Math.round(rawScore), maxAllowed);
  }

  /** 分析已翻开格是否可快捷连开，并统一返回模式与待开目标（保证亮圈与点击行为 100% 一致） */
  #analyzeChord(cell) {
    if (!cell || !cell.revealed) {
      return { mode: 'none', targets: [] };
    }

    const neighbors = this.#neighborsOf(cell.r, cell.c);
    const unopenedAll = neighbors.filter((n) => !n.revealed && !n.exposed);
    const exposedCapturable = neighbors.filter(
      (n) => n.exposed && !n.captured && n.spiritLv <= this.#level,
    );

    if (cell.remSum === 0) {
      return unopenedAll.length > 0
        ? { mode: 'zero', targets: unopenedAll }
        : { mode: 'none', targets: [] };
    }

    if (cell.remSum <= this.#level) {
      const targets = [...exposedCapturable, ...unopenedAll];
      return targets.length > 0
        ? { mode: 'safe', targets }
        : { mode: 'none', targets: [] };
    }

    const unopenedUnmarked = unopenedAll.filter((n) => n.mark === 0);
    let accounted = 0;
    for (const n of neighbors) {
      if (n.exposed && !n.captured) accounted += n.spiritLv;
      else if (!n.revealed && n.mark > 0) accounted += n.mark;
    }
    const residual = cell.remSum - accounted;
    if (accounted > 0 && residual >= 0 && residual <= this.#level) {
      const targets = [...exposedCapturable, ...unopenedUnmarked];
      if (targets.length > 0) {
        return { mode: 'deduced', targets };
      }
    }

    return { mode: 'none', targets: [] };
  }

  /** BFS 洪泛展开安全空域（数字 0 自动级联周围未标记安全格） */
  #cascadeRevealFrom(startIdx) {
    const queue = [startIdx];
    const visited = new Set([startIdx]);
    let opened = 0;

    while (queue.length > 0) {
      const idx = queue.shift();
      const cell = this.#cells[idx];
      if (!cell.revealed) {
        if (cell.spiritLv > 0 && !cell.captured) continue;
        cell.revealed = true;
        cell.mark = 0;
        opened += 1;
      }
      if (cell.remSum !== 0) continue;

      for (const n of this.#neighborsOf(cell.r, cell.c)) {
        if (visited.has(n.idx)) continue;
        if (n.revealed || n.exposed) continue;
        if (n.mark > 0) continue;
        if (n.spiritLv > 0 && !n.captured) continue;
        visited.add(n.idx);
        queue.push(n.idx);
      }
    }

    return opened;
  }

  #handleCellClick(idx) {
    if (this.#paused) return;
    if (this.#phase !== 'ready' && this.#phase !== 'playing') return;
    this.#audio.unlock();

    const cell = this.#cells[idx];
    if (!cell) return;

    // 首击保护：尚未开局时自动归零星印画笔，保证首次左键必开安全星域
    if (this.#phase === 'ready') {
      if (this.#brush !== 0) {
        this.#brush = 0;
        this.$('#board-frame')?.classList.remove('is-brush-active');
      }
      this.#generateBoardSafe(idx);
      this.#phase = 'playing';
      this.#accumulatedMs = 0;
      this.#runActiveSince = performance.now();
      const opened = this.#cascadeRevealFrom(idx);
      this.#audio.playReveal(opened);
      this.#syncAllCells();
      this.#syncRail();
      this.#syncStageFoot();
      this.#persistSave();
      this.emit('arcade-state', this.getState());
      return;
    }

    // 星印画笔模式下，点击未翻开未现形格直接切换对应星印
    if (this.#brush > 0 && !cell.revealed && !cell.exposed) {
      const nextMark = cell.mark === this.#brush ? 0 : this.#brush;
      this.#setCellMark(idx, nextMark);
      return;
    }

    // 点击已翻开格：尝试智能快捷展开（Chord）
    if (cell.revealed) {
      this.#handleChord(idx);
      return;
    }

    // 探索模式下保护高阶星印（防误触自爆；若已达标则允许一键直接收服）
    if (!cell.exposed && cell.mark > 0 && cell.mark > this.#level) {
      this.#audio.playBlocked();
      this.#pulseCellWiggle(idx);
      this.#showBanner('info', ARCADE_1999_COPY.markProtectedTip(cell.mark), '', 0);
      return;
    }

    const shiftedSet = new Set();
    const outcome = this.#resolveOpenCell(idx, shiftedSet);
    this.#afterBoardMutation(shiftedSet, outcome);
  }

  /** 解析单次探索 / 战斗逻辑，返回 { captured, hurt, opened, blocked } */
  #resolveOpenCell(idx, shiftedSet) {
    const cell = this.#cells[idx];
    if (!cell || cell.revealed) {
      return { captured: false, hurt: false, opened: 0, blocked: false };
    }

    // 情况 1：空格（无未收服星灵）
    if (cell.spiritLv === 0 || cell.captured) {
      const opened = this.#cascadeRevealFrom(idx);
      return { captured: false, hurt: false, opened, blocked: false };
    }

    // 情况 2：遇星灵且当前等级压制（spiritLv <= level）→ 瞬间收服！
    if (cell.spiritLv <= this.#level) {
      const spLv = cell.spiritLv;
      cell.captured = true;
      cell.wasCaptured = true;
      cell.revealed = true;
      cell.exposed = false;
      cell.mark = 0;

      this.#defeated += 1;
      this.#remainByLv[spLv] = Math.max(0, this.#remainByLv[spLv] - 1);
      this.#streak += 1;

      const expGain = EXP_BY_LEVEL[spLv];
      const rawGain = spLv * 280 + Math.min(this.#streak, 15) * 35;
      this.#exp += expGain;

      const prevLevel = this.#level;
      this.#level = this.#recomputeLevel();
      this.#score = this.#capScore(this.#score + rawGain, false);

      // 动态刷新自身与周围 8 格剩余等级之和，标记数字递减的格子触发微动效
      cell.remSum = this.#computeCellRemainingSum(cell);
      for (const n of this.#neighborsOf(cell.r, cell.c)) {
        const prevSum = n.remSum;
        n.remSum = this.#computeCellRemainingSum(n);
        if (n.revealed && n.remSum !== prevSum) {
          shiftedSet.add(n.idx);
        }
      }

      // 若收服格自身周围剩余等级之和为 0，顺势展开相邻空域
      if (cell.remSum === 0) {
        this.#cascadeRevealFrom(idx);
      }

      this.#spawnCaptureFx(idx, spLv, rawGain);

      if (this.#defeated < this.#totalSpirits) {
        if (this.#level > prevLevel) {
          const unlocked = ARCADE_1999_COPY.spirits[this.#level];
          this.#audio.playLevelUp(this.#level);
          this.#triggerLevelUpFx(this.#level, unlocked?.name || '');
        } else {
          this.#audio.playCapture(spLv, this.#streak);
        }
      }

      return { captured: true, hurt: false, opened: 1, blocked: false };
    }

    // 情况 3：遇高阶星灵（spiritLv > level）
    if (cell.exposed) {
      // 已现形星灵不重复扣血，轻触提示升级后再来收服
      const sp = ARCADE_1999_COPY.spirits[cell.spiritLv];
      this.#audio.playBlocked();
      this.#pulseCellWiggle(idx);
      this.#showBanner('hurt', ARCADE_1999_COPY.needLevelTitle(cell.spiritLv, sp?.name || ''), '', cell.spiritLv);
      return { captured: false, hurt: false, opened: 0, blocked: true };
    }

    const dmg = cell.spiritLv - this.#level;
    cell.exposed = true;
    cell.mark = 0;
    this.#hp = Math.max(0, this.#hp - dmg);
    this.#mistakes += 1;
    this.#streak = 0;

    const sp = ARCADE_1999_COPY.spirits[cell.spiritLv];
    this.#audio.playShieldBreak(dmg);
    this.#triggerHurtFx(cell.spiritLv, sp?.name || '', dmg);
    return { captured: false, hurt: true, opened: 0, blocked: false };
  }

  #handleChord(idx) {
    const cell = this.#cells[idx];
    if (!cell || !cell.revealed) return;

    const { mode, targets } = this.#analyzeChord(cell);
    if (mode === 'none' || targets.length === 0) {
      this.#flashPeekNeighbors(idx);
      return;
    }

    const shiftedSet = new Set();
    let anyCaptured = false;
    let anyHurt = false;
    let totalOpened = 0;

    for (const t of targets) {
      if (this.#phase !== 'playing') break;
      if (t.revealed) continue;
      if (mode === 'deduced' && !t.exposed && t.mark > 0) continue;
      const res = this.#resolveOpenCell(t.idx, shiftedSet);
      if (res.captured) anyCaptured = true;
      totalOpened += res.opened;
      if (res.hurt) {
        anyHurt = true;
        break; // 错标触发高阶遇敌时立即中止本批连开，避免单次连带扣血
      }
      if (this.#defeated >= this.#totalSpirits || this.#hp <= 0) break;
    }

    let sfxPlayed = false;
    if (!anyCaptured && !anyHurt && totalOpened > 0) {
      this.#audio.playChord();
      sfxPlayed = true;
    }

    this.#afterBoardMutation(shiftedSet, {
      captured: anyCaptured,
      hurt: anyHurt,
      opened: totalOpened,
      blocked: false,
      sfxPlayed,
    });
  }

  #afterBoardMutation(shiftedSet, outcome) {
    if (!outcome.sfxPlayed && !outcome.captured && !outcome.hurt && outcome.opened > 0 && !outcome.blocked) {
      this.#audio.playReveal(outcome.opened);
    }

    if (this.#defeated >= this.#totalSpirits && this.#phase === 'playing') {
      this.#completeVictory();
      return;
    }

    if (this.#hp <= 0 && this.#phase === 'playing') {
      this.#completeGameOver();
      return;
    }

    this.#syncAllCells(shiftedSet);
    this.#syncRail();
    this.#persistSave();
    this.emit('arcade-state', this.getState());
  }

  #completeVictory() {
    this.#freezeClock();
    const durationMs = this.#getDurationMs();

    // 自动揭开剩余空星格，让整张星盘澄明闪耀
    for (const cell of this.#cells) {
      if (!cell.revealed) {
        cell.revealed = true;
        cell.mark = 0;
      }
    }

    const baseBonus = this.#cfg.clearBonus;
    const hpBonus = this.#hp * 1200;
    const speedBonus = Math.max(0, Math.round(this.#cfg.speedCap - (durationMs / 1000) * 10));
    const rawTotal = this.#score + baseBonus + hpBonus + speedBonus;
    const cappedTotal = this.#capScore(rawTotal, true);
    this.#clearBonusAwarded = Math.max(0, cappedTotal - this.#score);
    this.#score = cappedTotal;
    this.#cleared = true;
    this.#phase = 'victory';
    this.#inspectingBoard = false;

    this.#audio.playVictory();
    this.#spawnCenterRing();
    this.#syncAllCells();
    this.#syncRail();
    this.#syncStageFoot();
    this.#renderResultOverlay(true);
    clearGameSaveSlot('1999', this.#variant);

    const finalState = this.getState();
    this.emit('arcade-state', finalState);
    this.emit('arcade-gameover', finalState);
  }

  #completeGameOver() {
    this.#freezeClock();
    this.#phase = 'gameover';
    this.#cleared = false;
    this.#inspectingBoard = false;

    // 战败后温柔现形剩余星灵供玩家复盘
    for (const cell of this.#cells) {
      if (cell.spiritLv > 0 && !cell.captured && !cell.exposed) {
        cell.exposed = true;
        cell.finalReveal = true;
        cell.mark = 0;
      }
    }

    this.#audio.playGameOver();
    this.#syncAllCells();
    this.#syncRail();
    this.#syncStageFoot();
    this.#renderResultOverlay(true);
    clearGameSaveSlot('1999', this.#variant);

    const finalState = this.getState();
    this.emit('arcade-state', finalState);
    this.emit('arcade-gameover', finalState);
  }

  #setCellMark(idx, nextMark) {
    if (this.#paused || this.#phase !== 'playing') return;
    const cell = this.#cells[idx];
    if (!cell || cell.revealed || cell.exposed) return;

    const clamped = Math.max(0, Math.min(MAX_LEVEL, Number(nextMark) || 0));
    if (cell.mark === clamped) return;

    this.#audio.unlock();
    cell.mark = clamped;
    this.#audio.playMark(clamped);
    this.#syncCell(idx, false);
    for (const n of this.#neighborsOf(cell.r, cell.c)) {
      if (n.revealed) this.#syncCell(n.idx, false);
    }
    this.#syncRail();
    this.#persistSave();
  }

  #handleCellRightClick(idx, backwards = false) {
    if (this.#paused || this.#phase !== 'playing') return;
    const cell = this.#cells[idx];
    if (!cell || cell.revealed || cell.exposed) return;

    let next = 0;
    if (this.#level < MAX_LEVEL) {
      const startLv = this.#level + 1;
      if (!backwards) {
        if (cell.mark === 0) next = startLv;
        else if (cell.mark < MAX_LEVEL) next = cell.mark + 1;
        else next = 0;
      } else {
        if (cell.mark === 0) next = MAX_LEVEL;
        else if (cell.mark > startLv) next = cell.mark - 1;
        else next = 0;
      }
    } else {
      next = backwards
        ? (cell.mark + MAX_LEVEL) % (MAX_LEVEL + 1)
        : (cell.mark + 1) % (MAX_LEVEL + 1);
    }
    this.#setCellMark(idx, next);
  }

  #setBrush(nextBrush) {
    const val = Math.max(0, Math.min(MAX_LEVEL, Number(nextBrush) || 0));
    this.#brush = val;
    this.#syncRail();
    const frame = this.$('#board-frame');
    frame?.classList.toggle('is-brush-active', this.#brush > 0);
    this.#syncStageFoot();
  }

  #toggleMute() {
    const nextMuted = !this.#audio.muted;
    this.#audio.setMuted(nextMuted);
    if (!nextMuted) this.#audio.unlock();
    setGameMuted('1999', nextMuted);
    this.#syncAudioButton();
  }

  #syncAudioButton() {
    const c = ARCADE_1999_COPY;
    const muted = this.#audio.muted;
    const btn = this.$('#btn-audio');
    if (btn) {
      btn.classList.toggle('is-muted', muted);
      btn.setAttribute('data-tip', muted ? c.audioOffTip : c.audioOnTip);
      btn.setAttribute('aria-label', muted ? c.audioOffTip : c.audioOnTip);
    }
  }

  #onKeyDown = (event) => {
    if (this.#paused || event.defaultPrevented) return;
    // 严格不拦截 Escape（由 hub.js 处理退出全屏）
    if (event.key === 'Escape') return;
    const tag = event.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      this.#toggleMute();
      return;
    }

    if (this.#phase !== 'playing') return;
    if (this.#hoveredIdx < 0) return;

    const cell = this.#cells[this.#hoveredIdx];
    if (!cell || cell.revealed || cell.exposed) return;

    if (event.key >= '1' && event.key <= '5') {
      event.preventDefault();
      const targetLv = Number(event.key);
      this.#setCellMark(this.#hoveredIdx, cell.mark === targetLv ? 0 : targetLv);
      return;
    }

    if (event.key === '0' || event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.#setCellMark(this.#hoveredIdx, 0);
    }
  };

  /* ===== 特效与微动效辅助 ===== */

  #pulseCellWiggle(idx) {
    const el = this.#cellEls[idx];
    if (!el) return;
    el.classList.remove('is-mark-wiggle');
    void el.offsetWidth;
    el.classList.add('is-mark-wiggle');
  }

  #clearPeek() {
    for (const idx of this.#peekIndices) {
      this.#cellEls[idx]?.classList.remove('is-peek');
    }
    this.#peekIndices = [];
  }

  #flashPeekNeighbors(idx) {
    clearTimeout(this.#peekTimer);
    this.#clearPeek();
    const cell = this.#cells[idx];
    if (!cell) return;
    for (const n of this.#neighborsOf(cell.r, cell.c)) {
      if (!n.revealed && !n.exposed) {
        this.#cellEls[n.idx]?.classList.add('is-peek');
        this.#peekIndices.push(n.idx);
      }
    }
    this.#peekTimer = setTimeout(() => this.#clearPeek(), 260);
  }

  #spawnCenterRing() {
    const fx = this.$('#fx-layer');
    if (!fx) return;
    const ring = document.createElement('span');
    ring.className = 'fx-ring';
    ring.addEventListener('animationend', () => ring.remove(), { once: true });
    fx.appendChild(ring);
  }

  #spawnCaptureFx(idx, spiritLv, scoreGain) {
    const fx = this.$('#fx-layer');
    const board = this.$('#star-board');
    const cellEl = this.#cellEls[idx];
    if (!fx || !board || !cellEl) return;

    const boardRect = board.getBoundingClientRect();
    const cellRect = cellEl.getBoundingClientRect();
    const cx = cellRect.left - boardRect.left + cellRect.width / 2;
    const cy = cellRect.top - boardRect.top + cellRect.height / 2;

    const floatEl = document.createElement('span');
    floatEl.className = 'fx-float-score';
    floatEl.textContent = `+${scoreGain}`;
    floatEl.style.setProperty('--fx-x', `${cx}px`);
    floatEl.style.setProperty('--fx-y', `${cy}px`);
    floatEl.addEventListener('animationend', () => floatEl.remove(), { once: true });
    fx.appendChild(floatEl);

    const sparkCount = 5 + spiritLv;
    for (let i = 0; i < sparkCount; i += 1) {
      const angle = (Math.PI * 2 * i) / sparkCount + Math.random() * 0.45;
      const dist = 20 + Math.random() * (16 + spiritLv * 4);
      const spark = document.createElement('span');
      spark.className = `fx-spark tone-${spiritLv}`;
      spark.style.setProperty('--fx-x', `${cx}px`);
      spark.style.setProperty('--fx-y', `${cy}px`);
      spark.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
      spark.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
      spark.addEventListener('animationend', () => spark.remove(), { once: true });
      fx.appendChild(spark);
    }
  }

  #triggerLevelUpFx(newLevel, spiritName) {
    const c = ARCADE_1999_COPY;
    const frame = this.$('#board-frame');
    if (frame) {
      clearTimeout(this.#shakeTimer);
      frame.classList.remove('is-hurt-flash', 'is-shake');
      frame.classList.add('is-levelup-flash');
      this.#shakeTimer = setTimeout(() => frame.classList.remove('is-levelup-flash'), 680);
    }
    this.#spawnCenterRing();
    this.#showBanner('levelup', c.levelUpTitle(newLevel), c.levelUpDesc(newLevel, spiritName), newLevel);
  }

  #triggerHurtFx(spiritLv, spiritName, dmg) {
    const c = ARCADE_1999_COPY;
    const frame = this.$('#board-frame');
    if (frame) {
      clearTimeout(this.#shakeTimer);
      frame.classList.remove('is-shake', 'is-hurt-flash', 'is-levelup-flash');
      void frame.offsetWidth;
      frame.classList.add('is-shake', 'is-hurt-flash');
      this.#shakeTimer = setTimeout(() => {
        frame.classList.remove('is-shake', 'is-hurt-flash');
      }, 420);
    }
    this.#showBanner('hurt', c.hurtTitle(spiritLv, spiritName, dmg), c.hurtDesc, spiritLv);
  }

  #showBanner(kind, title, desc, spiritLv = 0) {
    const host = this.$('#stage-banner');
    if (!host) return;
    clearTimeout(this.#bannerTimer);
    host.className = `stage-banner is-${kind}`;
    host.hidden = false;
    renderInto(
      host,
      html`
        ${spiritLv > 0 ? html`<span class="banner-icon">${renderSpiritSvg(spiritLv, { size: 26 })}</span>` : ''}
        <span class="banner-text">
          <strong class="banner-title">${title}</strong>
          ${desc ? html`<span class="banner-desc">${desc}</span>` : ''}
        </span>
      `,
    );
    const duration = kind === 'levelup' ? 2200 : 1800;
    this.#bannerTimer = setTimeout(() => this.#hideBanner(), duration);
  }

  #hideBanner() {
    clearTimeout(this.#bannerTimer);
    const host = this.$('#stage-banner');
    if (host) {
      host.hidden = true;
      host.replaceChildren();
    }
  }

  /* ===== 棋盘尺寸自适应与局部精准渲染 ===== */

  #syncBoardGeometry() {
    const viewport = this.$('#board-viewport');
    const board = this.$('#star-board');
    if (!viewport || !board) return;

    const rect = viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const { cols, rows } = this.#cfg;
    const compact = rect.width <= 520;
    const gap = compact ? 1.5 : cols >= 20 ? 2.5 : 3;
    const frameChrome = compact ? 14 : 24;
    const availW = Math.max(120, rect.width - frameChrome);
    const availH = Math.max(120, rect.height - frameChrome);

    const rawW = (availW - gap * (cols - 1)) / cols;
    const rawH = (availH - gap * (rows - 1)) / rows;
    const cellSize = Math.max(18, Math.min(44, Math.floor(Math.min(rawW, rawH))));

    board.style.setProperty('--cols', String(cols));
    board.style.setProperty('--cell-gap', `${gap}px`);
    board.style.setProperty('--cell-size', `${cellSize}px`);
  }

  #mountBoardCells() {
    const board = this.$('#star-board');
    if (!board) return;
    const sig = `${this.#cfg.cols}x${this.#cfg.rows}`;
    if (sig === this.#renderedGridSig && this.#cellEls.length === this.#cells.length) {
      this.#cellSigs.fill('');
      return;
    }
    this.#renderedGridSig = sig;
    this.#cellEls = [];
    this.#cellSigs = new Array(this.#cells.length).fill('');

    const frag = document.createDocumentFragment();
    for (let i = 0; i < this.#cells.length; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell is-covered';
      btn.dataset.idx = String(i);
      frag.appendChild(btn);
      this.#cellEls.push(btn);
    }
    board.replaceChildren(frag);
  }

  #syncAllCells(shiftedSet = null) {
    for (let i = 0; i < this.#cells.length; i += 1) {
      this.#syncCell(i, Boolean(shiftedSet && shiftedSet.has(i)));
    }
  }

  #syncCell(idx, animateShift = false) {
    const cell = this.#cells[idx];
    const el = this.#cellEls[idx];
    if (!cell || !el) return;

    const c = ARCADE_1999_COPY;
    const row1 = cell.r + 1;
    const col1 = cell.c + 1;

    if (cell.exposed && !cell.captured) {
      const canCapture = !cell.finalReveal && cell.spiritLv <= this.#level;
      const sig = `E:${cell.spiritLv}:${canCapture ? 1 : 0}:${cell.finalReveal ? 1 : 0}`;
      if (this.#cellSigs[idx] === sig) return;
      this.#cellSigs[idx] = sig;

      const sp = c.spirits[cell.spiritLv];
      el.className = `cell is-exposed${canCapture ? ' is-capturable' : ''}${cell.finalReveal ? ' is-final-reveal' : ''}`;
      el.setAttribute('aria-label', c.cellAriaExposed(row1, col1, cell.spiritLv, sp?.name || '', canCapture));
      renderInto(
        el,
        html`
          <span class="cell-exposed-wrap">
            ${renderSpiritSvg(cell.spiritLv, { className: 'cell-exposed-sprite' })}
            <span class="cell-lv-tag">${cell.spiritLv}</span>
          </span>
        `,
      );
      return;
    }

    if (cell.revealed) {
      const safeInsight = cell.remSum > 0 && cell.remSum <= this.#level;
      const chord = this.#analyzeChord(cell);
      const chordable = chord.mode !== 'none';
      const deducedChordable = chord.mode === 'deduced';
      const showZeroDot = cell.remSum === 0 && chord.mode === 'zero';
      const sig = `R:${cell.remSum}:${cell.wasCaptured ? 1 : 0}:${safeInsight ? 1 : 0}:${chordable ? 1 : 0}:${deducedChordable ? 1 : 0}:${showZeroDot ? 1 : 0}`;
      if (this.#cellSigs[idx] === sig && !animateShift) return;
      this.#cellSigs[idx] = sig;

      el.className =
        `cell is-revealed` +
        `${cell.wasCaptured ? ' is-captured-floor' : ''}` +
        `${safeInsight ? ' is-safe-insight' : ''}` +
        `${deducedChordable ? ' is-deduced-chordable' : ''}` +
        `${chordable ? ' is-chordable' : ''}`;
      el.setAttribute('aria-label', c.cellAriaRevealed(row1, col1, cell.remSum));

      if (cell.remSum > 0) {
        renderInto(
          el,
          html`<span class="cell-num ${numTierClass(cell.remSum)} ${animateShift ? 'is-num-shift' : ''}">${cell.remSum}</span>`,
        );
      } else if (showZeroDot) {
        renderInto(el, html`<span class="cell-zero-dot" aria-hidden="true">✦</span>`);
      } else {
        el.replaceChildren();
      }
      return;
    }

    // 未翻开星格（含星印标记态；升级达标后自动点亮）
    const markReady = cell.mark > 0 && cell.mark <= this.#level;
    const sig = cell.mark > 0 ? `M:${cell.mark}:${markReady ? 1 : 0}` : 'H';
    if (this.#cellSigs[idx] === sig) return;
    this.#cellSigs[idx] = sig;

    el.className =
      cell.mark > 0
        ? `cell is-covered is-marked mark-${cell.mark}${markReady ? ' is-mark-ready' : ''}`
        : 'cell is-covered';
    el.setAttribute('aria-label', c.cellAriaHidden(row1, col1, cell.mark));
    if (cell.mark > 0) {
      renderInto(
        el,
        html`
          <span class="cell-mark-wrap">
            ${renderSpiritSvg(cell.mark, { className: 'cell-mark-sprite' })}
            <span class="cell-mark-pip">${cell.mark}</span>
          </span>
        `,
      );
    } else {
      el.replaceChildren();
    }
  }

  /* ===== 右栏同步：英雄状态、星印画笔与五阶图鉴 ===== */

  #syncRail() {
    const c = ARCADE_1999_COPY;

    // 1. 英雄星阶 & 连收徽章
    const lvBadge = this.$('#hero-lv-badge');
    if (lvBadge) {
      lvBadge.textContent = c.levelUnit(this.#level);
      lvBadge.setAttribute('tone', this.#level >= MAX_LEVEL ? 'warn' : 'primary');
    }

    const streakBadge = this.$('#hero-streak-badge');
    if (streakBadge) {
      const showStreak = this.#streak >= 2 && this.#phase === 'playing';
      streakBadge.hidden = !showStreak;
      if (showStreak) streakBadge.textContent = c.streakBadge(this.#streak);
    }

    // 2. EXP 进度条
    const thresholds = this.#cfg.thresholds;
    const isMax = this.#level >= MAX_LEVEL;
    const curFloor = thresholds[this.#level - 1] || 0;
    const nextGoal = isMax ? curFloor : thresholds[this.#level];
    const expPct = isMax
      ? 100
      : Math.max(0, Math.min(100, ((this.#exp - curFloor) / Math.max(1, nextGoal - curFloor)) * 100));

    const expVal = this.$('#hero-exp-val');
    const expFill = this.$('#hero-exp-fill');
    if (expVal) {
      expVal.textContent = isMax ? c.heroExpMax(this.#exp) : c.heroExpProgress(this.#exp, nextGoal);
    }
    if (expFill) {
      expFill.style.width = `${expPct.toFixed(1)}%`;
      expFill.classList.toggle('is-max', isMax);
    }

    // 3. 5 颗发光星盾心（缓存 #renderedHp，仅血量变化时重绘）
    const hpRow = this.$('#hero-hp-row');
    const hpHost = this.$('#hero-hp-hearts');
    if (hpRow) {
      hpRow.setAttribute('data-tip', c.heroHpTip(this.#hp, MAX_HP));
    }
    if (hpHost && this.#hp !== this.#renderedHp) {
      this.#renderedHp = this.#hp;
      renderInto(
        hpHost,
        html`
          ${[1, 2, 3, 4, 5].map((i) => {
            const filled = i <= this.#hp;
            return html`
              <span class="hp-heart ${filled ? '' : 'is-lost'}">
                ${renderShieldHeartSvg({ filled, size: 19 })}
              </span>
            `;
          })}
        `,
      );
    }

    // 4. 星印画笔条高亮状态
    for (const btn of this.$$('[data-brush]')) {
      const lv = Number(btn.dataset.brush);
      const active = lv === this.#brush;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    // 5. 五阶星灵实时图鉴（含每阶已标星印计数）
    const markedByLv = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < this.#cells.length; i += 1) {
      const cell = this.#cells[i];
      if (!cell.revealed && !cell.exposed && cell.mark > 0) {
        markedByLv[cell.mark] += 1;
      }
    }

    const remainTotal = Math.max(0, this.#totalSpirits - this.#defeated);
    const remainBadge = this.$('#codex-remain-badge');
    if (remainBadge) {
      remainBadge.textContent = c.codexRemainSummary(remainTotal, this.#totalSpirits);
    }

    for (let lv = 1; lv <= MAX_LEVEL; lv += 1) {
      const row = this.$(`#codex-row-${lv}`);
      if (!row) continue;
      const remain = this.#remainByLv[lv] || 0;
      const marked = markedByLv[lv] || 0;
      const canCap = remain > 0 && lv <= this.#level;
      const sp = c.spirits[lv];

      row.classList.toggle('is-capturable', canCap);
      row.classList.toggle('is-empty', remain === 0);
      row.classList.toggle('is-brush-selected', this.#brush === lv);
      row.setAttribute('aria-pressed', this.#brush === lv ? 'true' : 'false');
      row.setAttribute('aria-label', c.codexRowAria(lv, sp.name, remain));

      const cntEl = row.querySelector('.codex-count');
      if (cntEl) cntEl.textContent = `×${remain}`;

      const markedEl = row.querySelector('.codex-marked');
      if (markedEl) {
        markedEl.hidden = marked === 0;
        markedEl.textContent = marked > 0 ? c.codexMarkedTag(marked) : '';
        markedEl.classList.toggle('is-over', marked > remain);
      }

      const statusBadge = row.querySelector('.codex-status-badge');
      if (statusBadge) {
        if (remain === 0) {
          statusBadge.textContent = c.codexCleared;
          statusBadge.setAttribute('tone', 'default');
        } else if (lv <= this.#level) {
          statusBadge.textContent = c.codexCanCapture;
          statusBadge.setAttribute('tone', 'primary');
        } else {
          statusBadge.textContent = c.codexNeedLevel(lv);
          statusBadge.setAttribute('tone', 'danger');
        }
      }
    }
  }

  #syncStageFoot() {
    const c = ARCADE_1999_COPY;
    const hint = this.$('#stage-foot-hint');
    const finished = this.#phase === 'victory' || this.#phase === 'gameover';
    if (hint) {
      hint.hidden = finished && this.#inspectingBoard;
      if (this.#brush > 0) {
        const sp = c.spirits[this.#brush];
        hint.textContent = c.brushActiveBanner(this.#brush, sp?.name || '');
      } else if (this.#phase === 'ready') {
        hint.textContent = c.firstClickHint;
      } else {
        hint.textContent = c.playingHint;
      }
    }

    const reopen = this.$('#inspect-reopen');
    if (reopen) {
      reopen.hidden = !(finished && this.#inspectingBoard);
    }
  }

  /* ===== 通关 / 战败玻璃结算卡 ===== */

  #renderResultOverlay(show) {
    const host = this.$('#result-overlay');
    if (!host) return;
    if (!show) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_1999_COPY;
    const isWin = this.#phase === 'victory';
    const modeMeta = getModeMeta(this.#variant);
    const otherMode = getModeMeta(this.#variant === 'classic' ? 'expert' : 'classic');
    const sec = Math.floor(this.#getDurationMs() / 1000);
    const scoreText = formatNum(this.#score);

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="result-card ${isWin ? 'is-victory' : ''}">
          <div class="result-emblem">
            ${isWin ? renderSpiritSvg(5, { size: 52 }) : renderAstrolabeBadgeSvg({ size: 42 })}
          </div>
          <yukilog-badge size="sm" tone="${isWin ? 'warn' : 'danger'}">
            ${isWin ? c.victoryBadge : c.gameOverBadge}
          </yukilog-badge>
          <h3 class="result-title">${isWin ? c.victoryTitle : c.gameOverTitle}</h3>
          <p class="result-desc">
            ${isWin
              ? c.victoryDesc(modeMeta.variantLabel, scoreText)
              : c.gameOverDesc(this.#defeated, this.#totalSpirits, scoreText)}
          </p>

          <div class="recap-grid">
            <div class="recap-pill is-highlight">
              <span class="recap-k">${c.recapScore}</span>
              <strong class="recap-v">${scoreText}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapLevel}</span>
              <strong class="recap-v">${c.levelUnit(this.#level)}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapDefeated}</span>
              <strong class="recap-v">${c.defeatedUnit(this.#defeated, this.#totalSpirits)}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapHp}</span>
              <strong class="recap-v">${c.hpUnit(this.#hp, MAX_HP)}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapTime}</span>
              <strong class="recap-v">${c.durationUnit(sec)}</strong>
            </div>
            <div class="recap-pill ${isWin ? 'is-bonus' : ''}">
              <span class="recap-k">${c.recapClearBonus}</span>
              <strong class="recap-v">${isWin ? `+${formatNum(this.#clearBonusAwarded)}` : '—'}</strong>
            </div>
          </div>

          <div class="result-actions">
            ${this.#score > 0
              ? html`
                  <yukilog-button id="btn-res-submit" tone="primary" size="md" pill>
                    <yukilog-icon name="trophy" size="14"></yukilog-icon>
                    <span>${c.overlaySubmitBtn}</span>
                  </yukilog-button>
                `
              : ''}
            <yukilog-button id="btn-res-retry" tone="ink" size="md" pill>
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span>${c.overlayRetryBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-res-switch" tone="secondary" size="md" pill>
              <yukilog-icon name="grid-3" size="14"></yukilog-icon>
              <span>${c.overlaySwitchModeBtn(otherMode.shortLabel)}</span>
            </yukilog-button>
            <yukilog-button id="btn-res-inspect" tone="ghost" size="sm" pill>
              <yukilog-icon name="eye" size="14"></yukilog-icon>
              <span>${c.overlayInspectBtn}</span>
            </yukilog-button>
          </div>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    host.querySelector('#btn-res-submit')?.addEventListener(
      'click',
      () => this.emit('arcade-open-leaderboard', { focusInput: true }),
      opts,
    );
    host.querySelector('#btn-res-retry')?.addEventListener('click', () => this.restart(), opts);
    host.querySelector('#btn-res-switch')?.addEventListener(
      'click',
      () => this.#switchMode(otherMode.value),
      opts,
    );
    host.querySelector('#btn-res-inspect')?.addEventListener(
      'click',
      () => {
        this.#inspectingBoard = true;
        this.#renderResultOverlay(false);
        this.#syncStageFoot();
      },
      opts,
    );
  }

  /* ===== 持久化外壳模板 ===== */

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_1999_COPY;

    return html`
      <div class="stage-split arcade-dark-scope">
        <section class="board-pane" aria-label="${c.boardAria}">
          <div class="board-stage">
            <div class="stage-astrolabe-bg" aria-hidden="true">
              <span class="astrolabe-ring is-outer"></span>
              <span class="astrolabe-ring is-inner"></span>
              <span class="stage-sparkle s1">✦</span>
              <span class="stage-sparkle s2">✧</span>
              <span class="stage-sparkle s3">✦</span>
              <span class="stage-sparkle s4">✧</span>
            </div>

            <div class="stage-banner" id="stage-banner" hidden aria-live="polite"></div>

            <div class="board-viewport" id="board-viewport">
              <div class="board-frame" id="board-frame">
                <div class="star-board" id="star-board" role="grid"></div>
                <div class="fx-layer" id="fx-layer" aria-hidden="true"></div>
              </div>
            </div>

            <p class="stage-foot-hint" id="stage-foot-hint">${c.firstClickHint}</p>
            <p class="mobile-viewport-hint">${c.mobileViewportHint}</p>

            <div class="inspect-reopen" id="inspect-reopen" hidden>
              <yukilog-button id="btn-inspect-reopen" tone="primary" size="sm" pill>
                <yukilog-icon name="trophy" size="13"></yukilog-icon>
                <span>${c.inspectReopenBtn}</span>
              </yukilog-button>
            </div>

            <div class="result-overlay" id="result-overlay" hidden></div>
          </div>
        </section>

        <aside class="codex-rail" aria-label="${c.railAria}">
          <div class="rail-controls">
            <yukilog-segmented
              id="seg-mode"
              tone="ink"
              value="classic"
              data-tip="${c.modeTip}"
              data-tip-pos="bottom"
            ></yukilog-segmented>
            <yukilog-button
              id="btn-audio"
              size="sm"
              tone="ghost"
              icon
              pill
              data-tip="${c.audioOnTip}"
              data-tip-pos="bottom"
              aria-label="${c.audioOnTip}"
            >
              <yukilog-icon name="music" size="15"></yukilog-icon>
            </yukilog-button>
          </div>

          <section class="hero-card">
            <div class="hero-head">
              <span class="hero-crest">${renderAstrolabeBadgeSvg({ size: 28 })}</span>
              <div class="hero-id">
                <span class="hero-name">${c.heroTitle}</span>
                <yukilog-badge id="hero-lv-badge" size="xs" tone="primary">
                  ${c.levelUnit(1)}
                </yukilog-badge>
                <yukilog-badge id="hero-streak-badge" size="xs" tone="secondary" hidden></yukilog-badge>
              </div>
            </div>

            <div class="exp-block">
              <div class="exp-head">
                <span class="exp-label">${c.heroExpLabel}</span>
                <span class="exp-val" id="hero-exp-val">${c.heroExpProgress(0, 7)}</span>
              </div>
              <div class="exp-track">
                <div class="exp-fill" id="hero-exp-fill"></div>
              </div>
            </div>

            <div class="hp-row" id="hero-hp-row" data-tip="${c.heroHpTip(MAX_HP, MAX_HP)}">
              <span class="hp-label">${c.heroHpLabel}</span>
              <span class="hp-hearts" id="hero-hp-hearts"></span>
            </div>
          </section>

          <section class="brush-section">
            <div class="brush-head">
              <span class="rail-sec-title">${c.brushHeading}</span>
            </div>
            <div class="brush-strip" role="group" aria-label="${c.brushHeading}">
              <button
                type="button"
                class="brush-btn is-active"
                data-brush="0"
                aria-pressed="true"
                data-tip="${c.brushExploreTip}"
              >
                ${c.brushExplore}
              </button>
              ${[1, 2, 3, 4, 5].map((lv) => {
                const sp = c.spirits[lv];
                return html`
                  <button
                    type="button"
                    class="brush-btn is-lv${lv}"
                    data-brush="${lv}"
                    aria-pressed="false"
                    data-tip="${c.brushMarkTip(lv, sp.name)}"
                  >
                    ${c.brushMarkLabel(lv)}
                  </button>
                `;
              })}
            </div>
          </section>

          <section class="codex-section">
            <div class="brush-head">
              <span class="rail-sec-title">${c.codexHeading}</span>
              <yukilog-badge id="codex-remain-badge" size="xs" tone="default">
                ${c.codexRemainSummary(35, 35)}
              </yukilog-badge>
            </div>

            <div class="codex-list">
              ${[1, 2, 3, 4, 5].map((lv) => {
                const sp = c.spirits[lv];
                return html`
                  <button
                    type="button"
                    class="codex-row is-lv${lv}"
                    id="codex-row-${lv}"
                    data-codex-lv="${lv}"
                    aria-pressed="false"
                    data-tip="${c.codexRowTip(lv, sp.name, sp.exp)}"
                  >
                    <span class="codex-portrait">${renderSpiritSvg(lv, { size: 32 })}</span>
                    <span class="codex-info">
                      <span class="codex-name-line">
                        <span class="codex-lv">${c.levelUnit(lv)}</span>
                        <span class="codex-name">${sp.name}</span>
                      </span>
                      <span class="codex-meta-line">
                        <span class="codex-exp">${c.codexExpTag(sp.exp)}</span>
                        <span class="codex-marked" hidden></span>
                      </span>
                    </span>
                    <span class="codex-right">
                      <span class="codex-count">×${MODE_CONFIGS.classic.counts[lv]}</span>
                      <yukilog-badge class="codex-status-badge" size="xs" tone="${lv === 1 ? 'primary' : 'danger'}">
                        ${lv === 1 ? c.codexCanCapture : c.codexNeedLevel(lv)}
                      </yukilog-badge>
                    </span>
                  </button>
                `;
              })}
            </div>
          </section>

          <footer class="rail-guide">
            <p>${c.guideLine1}</p>
            <p>${c.guideLine2}</p>
          </footer>
        </aside>
      </div>
    `;
  }

  onRendered() {
    if (this.#listenersBound) return;
    this.#listenersBound = true;

    const c = ARCADE_1999_COPY;
    const opts = { signal: this.signal };

    window.addEventListener('keydown', this.#onKeyDown, opts);

    const seg = this.$('#seg-mode');
    if (seg) {
      seg.options = c.modes.map((m) => ({ value: m.value, label: m.label }));
      seg.value = this.#variant;
      seg.addEventListener(
        'change',
        (event) => {
          const next = event.detail?.value;
          if (next) this.#switchMode(next);
        },
        opts,
      );
    }

    this.$('#btn-audio')?.addEventListener('click', () => this.#toggleMute(), opts);

    this.$('#btn-inspect-reopen')?.addEventListener(
      'click',
      () => {
        this.#inspectingBoard = false;
        this.#renderResultOverlay(true);
        this.#syncStageFoot();
      },
      opts,
    );

    for (const btn of this.$$('[data-brush]')) {
      btn.addEventListener('click', () => this.#setBrush(Number(btn.dataset.brush)), opts);
    }

    for (const row of this.$$('[data-codex-lv]')) {
      row.addEventListener(
        'click',
        () => {
          const lv = Number(row.dataset.codexLv);
          this.#setBrush(this.#brush === lv ? 0 : lv);
        },
        opts,
      );
    }

    const board = this.$('#star-board');
    if (board) {
      board.addEventListener(
        'click',
        (event) => {
          const cellEl = event.target?.closest?.('.cell');
          if (!cellEl) return;
          this.#handleCellClick(Number(cellEl.dataset.idx));
        },
        opts,
      );

      board.addEventListener(
        'contextmenu',
        (event) => {
          event.preventDefault();
          const cellEl = event.target?.closest?.('.cell');
          if (!cellEl) return;
          this.#handleCellRightClick(Number(cellEl.dataset.idx), event.shiftKey);
        },
        opts,
      );

      board.addEventListener(
        'pointerover',
        (event) => {
          const cellEl = event.target?.closest?.('.cell');
          if (cellEl) {
            this.#hoveredIdx = Number(cellEl.dataset.idx);
          }
        },
        opts,
      );

      board.addEventListener(
        'pointerleave',
        () => {
          this.#hoveredIdx = -1;
        },
        opts,
      );
    }

    const viewport = this.$('#board-viewport');
    if (viewport && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncBoardGeometry());
      this.#resizeObserver.observe(viewport);
    }

    this.#audio.setMuted(getGameMuted('1999'));
    this.#syncAudioButton();
    const initialVariant = getLastVariant('1999', 'classic');
    this.#variant = initialVariant === 'expert' ? 'expert' : 'classic';
    const saved = getGameSaveSlot('1999', this.#variant);
    if (saved) {
      this.importSave(saved);
    } else {
      this.#initNewRun(this.#variant);
    }
    requestAnimationFrame(() => this.#syncBoardGeometry());
  }
}

defineElement('yukilog-game-1999', YukilogGame1999);
