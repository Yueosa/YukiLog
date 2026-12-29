/**
 * 《夜樱 2048》暗夜星光琉璃双模升级版插件组件：<yukilog-game-2048>
 * - 暗夜星海舞台 + 飘落樱瓣 + 透亮发光水晶砖（16 阶色盘覆盖至 65536+，零撞衫）
 * - 双层持久化 Tile-ID 物理引擎（115ms GPU 滑行 + 果冻弹性合并 + 极速连按优雅 settle 绝不吞键）
 * - 高 DPI Canvas 2D 碰撞与合成粒子特效层（边缘撞击星光弧 + 回弹星屑 + 樱花粒子爆破 + 冲击波环 + 原地飘分 + 微震屏）
 * - 4×4 经典 / 8×8 巨盘实时切换（100% 保留 90%/10% 刷块与标准合并计分，完美对接后端双榜反作弊校验）
 * - 接入游戏厅统一存档契约（`exportSave` / `importSave` / 双模式独立自动续玩），不拦截 Escape 键。
 */

import '../../../shared/components/segmented.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../../shared/core/element.js';
import { html } from '../../../shared/core/html.js';
import { ARCADE_2048_COPY } from '../../../shared/copy/arcade-2048.js';
import { toast } from '../../../shared/components/toast.js';
import { formatArcadeNumber } from '../registry.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getGamePowerSave,
  getGameSaveSlot,
  getLastVariant,
  setGameMuted,
  setGamePowerSave,
  setGameSaveSlot,
  setLastVariant,
  validateGameSlot,
} from '../saves.js';
import { SynthAudio2048 } from './sakura-2048-audio.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../arcade-dark.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2048.css', import.meta.url));

const TAU = Math.PI * 2;
const SWIPE_THRESHOLD_PX = 24;
const MAX_DURATION_MS = 86_400_000;
const SLIDE_IMPACT_MS = 92;
const SPAWN_REVEAL_MS = 82;
const POWER_SAVE_SLIDE_MS = 65;
const DANGER_EMPTY_RATIO = 0.12;

const MILESTONE_TIERS = Object.freeze([128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]);

const MAX_PETALS = 180;
const MAX_SPARKS = 220;
const MAX_RINGS = 32;
const MAX_FLOATERS = 28;
const MAX_EDGE_ARCS = 12;
const AMBIENT_STAR_COUNT = 44;
const AMBIENT_PETAL_COUNT = 10;

const MOBILE_MAX_PETALS = 36;
const MOBILE_MAX_SPARKS = 44;
const MOBILE_MAX_RINGS = 10;
const MOBILE_MAX_FLOATERS = 8;
const MOBILE_MAX_EDGE_ARCS = 4;
const MOBILE_STAR_COUNT = 22;

function isCompactPerfViewport() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rand(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

function variantToSize(variant) {
  return variant === '4x4' ? 4 : 8;
}

function variantToLabel(variant) {
  return ARCADE_2048_COPY.variantLabels[variant] || '8×8';
}

function tileVisualKey(val) {
  if (val >= 65536) return '65536';
  return String(val);
}

function tileDigitBucket(val) {
  const len = String(val).length;
  return len >= 6 ? '6' : String(len);
}

function boardAuraTier(maxTile) {
  if (maxTile >= 4096) return 'astral';
  if (maxTile >= 1024) return 'gold';
  if (maxTile >= 256) return 'high';
  if (maxTile >= 64) return 'mid';
  return 'low';
}

function tierDisplayName(val) {
  const names = ARCADE_2048_COPY.tierNames;
  if (val >= 65536) return names[65536];
  return names[val] || names[2];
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

/* ==================== 纯数值 + Tile-ID 物理推演核心（100% 反作弊兼容） ==================== */

function createEmptyTiles(size) {
  return Array(size * size).fill(null);
}

function spawnRandomTile(tiles, size, allocId) {
  const empties = [];
  for (let i = 0; i < tiles.length; i += 1) {
    if (tiles[i] === null) empties.push(i);
  }
  if (!empties.length) return null;
  const pick = empties[Math.floor(Math.random() * empties.length)];
  // 严格保留 90% 出 2、10% 出 4 经典概率
  const value = Math.random() < 0.9 ? 2 : 4;
  const tile = {
    id: allocId(),
    value,
    row: Math.floor(pick / size),
    col: pick % size,
  };
  tiles[pick] = tile;
  return tile;
}

function lineIndexAt(size, direction, outer, inner) {
  if (direction === 'left') return outer * size + inner;
  if (direction === 'right') return outer * size + (size - 1 - inner);
  if (direction === 'up') return inner * size + outer;
  return (size - 1 - inner) * size + outer;
}

function computeTileMove(tiles, size, direction, allocId) {
  const nextTiles = createEmptyTiles(size);
  const retiring = [];
  const merges = [];
  const edgeHits = [];
  let gained = 0;
  let movedCount = 0;
  let changed = false;

  for (let outer = 0; outer < size; outer += 1) {
    const entries = [];
    for (let inner = 0; inner < size; inner += 1) {
      const idx = lineIndexAt(size, direction, outer, inner);
      const tile = tiles[idx];
      if (tile) {
        entries.push({ tile, origPos: inner });
      }
    }

    let writePos = 0;
    let i = 0;
    let leadingStationary = null;
    let secondSlidIntoFirst = false;

    while (i < entries.length) {
      const targetIdx = lineIndexAt(size, direction, outer, writePos);
      const dstRow = Math.floor(targetIdx / size);
      const dstCol = targetIdx % size;

      const cur = entries[i];
      const next = i + 1 < entries.length ? entries[i + 1] : null;

      if (next && cur.tile.value === next.tile.value) {
        const mergedVal = cur.tile.value * 2;
        const mergedTile = {
          id: allocId(),
          value: mergedVal,
          row: dstRow,
          col: dstCol,
        };
        nextTiles[targetIdx] = mergedTile;
        retiring.push(
          { id: cur.tile.id, toRow: dstRow, toCol: dstCol },
          { id: next.tile.id, toRow: dstRow, toCol: dstCol },
        );
        const maxDist = Math.max(Math.abs(cur.origPos - writePos), Math.abs(next.origPos - writePos));
        merges.push({ tile: mergedTile, row: dstRow, col: dstCol, value: mergedVal, dist: maxDist });
        gained += mergedVal;
        movedCount += 2;
        changed = true;

        if (writePos === 0 && maxDist > 0) {
          edgeHits.push({ row: dstRow, col: dstCol, value: mergedVal, dist: maxDist, direct: true });
        }
        writePos += 1;
        i += 2;
      } else {
        const dist = Math.abs(cur.origPos - writePos);
        const movedTile = {
          id: cur.tile.id,
          value: cur.tile.value,
          row: dstRow,
          col: dstCol,
        };
        nextTiles[targetIdx] = movedTile;
        if (dist > 0) {
          changed = true;
          movedCount += 1;
          if (writePos === 0) {
            edgeHits.push({ row: dstRow, col: dstCol, value: movedTile.value, dist, direct: true });
          } else if (writePos === 1 && leadingStationary) {
            secondSlidIntoFirst = true;
          }
        } else if (writePos === 0) {
          leadingStationary = movedTile;
        }
        writePos += 1;
        i += 1;
      }
    }

    // 若前排已靠墙且紧随方块高速撞上，传递轻微边缘波纹冲击
    if (leadingStationary && secondSlidIntoFirst) {
      edgeHits.push({
        row: leadingStationary.row,
        col: leadingStationary.col,
        value: leadingStationary.value,
        dist: 1,
        direct: false,
      });
    }
  }

  return { nextTiles, retiring, merges, edgeHits, gained, movedCount, changed };
}

function collectBlockedEdgeTiles(tiles, size, direction) {
  const hits = [];
  for (let outer = 0; outer < size; outer += 1) {
    const idx = lineIndexAt(size, direction, outer, 0);
    const tile = tiles[idx];
    if (tile) {
      hits.push({ row: tile.row, col: tile.col, value: tile.value, dist: 1, direct: false });
    }
  }
  return hits;
}

function hasLegalMoves(tiles, size) {
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const cur = tiles[r * size + c];
      if (!cur) return true;
      if (c + 1 < size) {
        const right = tiles[r * size + c + 1];
        if (!right || right.value === cur.value) return true;
      }
      if (r + 1 < size) {
        const down = tiles[(r + 1) * size + c];
        if (!down || down.value === cur.value) return true;
      }
    }
  }
  return false;
}

function measureBoardStats(tiles) {
  let maxTile = 0;
  let sumAll = 0;
  let emptyCount = 0;
  for (let i = 0; i < tiles.length; i += 1) {
    const t = tiles[i];
    if (!t) {
      emptyCount += 1;
    } else {
      sumAll += t.value;
      if (t.value > maxTile) maxTile = t.value;
    }
  }
  return { maxTile, sumAll, emptyCount };
}

function cloneTiles(tiles) {
  return tiles.map((t) => (t ? { id: t.id, value: t.value, row: t.row, col: t.col } : null));
}

/* ==================== 设计 Token 解析与 Canvas 2D 双层粒子特效引擎 ==================== */

function rgbaOf(rgb, alpha) {
  const a = clamp(alpha, 0, 1);
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${a.toFixed(3)})`;
}

function readTokenPalette() {
  const cs = getComputedStyle(document.documentElement);
  const pick = (name) => cs.getPropertyValue(name).trim();
  const probe = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (probe) {
    probe.width = 1;
    probe.height = 1;
  }
  const ctx = probe ? probe.getContext('2d', { willReadFrequently: true }) : null;
  const toRgb = (name) => {
    const cssColor = pick(name);
    if (!ctx || !cssColor) return [255, 255, 255];
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return [data[0], data[1], data[2]];
  };
  return {
    white: toRgb('--yk-color-white'),
    ink: toRgb('--yk-color-on-primary'),
    bgTop: toRgb('--yk-color-hero-bg-top'),
    bgBottom: toRgb('--yk-color-hero-bg-bottom'),
    primary: toRgb('--yk-color-primary'),
    primarySoft: toRgb('--yk-color-primary-soft'),
    primaryStrong: toRgb('--yk-color-primary-strong'),
    secondary: toRgb('--yk-color-secondary'),
    secondaryStrong: toRgb('--yk-color-secondary-strong'),
    glow: toRgb('--yk-color-hero-accent-glow'),
    accent: toRgb('--yk-color-accent'),
    warn: toRgb('--yk-color-warn'),
    highlight: toRgb('--yk-color-highlight'),
    success: toRgb('--yk-color-success'),
    danger: toRgb('--yk-color-danger'),
    fontMono: pick('--yk-font-mono') || 'ui-monospace, monospace',
  };
}

function paletteForTileValue(val, p) {
  if (val >= 65536) return [p.primary, p.accent, p.secondaryStrong, p.highlight, p.white];
  if (val >= 32768) return [p.danger, p.warn, p.highlight, p.white];
  if (val >= 16384) return [p.highlight, p.primarySoft, p.white, p.warn];
  if (val >= 8192) return [p.success, p.primary, p.primarySoft, p.white];
  if (val >= 4096) return [p.accent, p.secondary, p.glow, p.white];
  if (val >= 256) return [p.highlight, p.warn, p.secondaryStrong, p.white];
  if (val >= 32) return [p.glow, p.secondary, p.secondaryStrong, p.white];
  return [p.primary, p.primarySoft, p.white, p.glow];
}

function drawSakuraPetal(ctx, size) {
  const w = size * 0.62;
  const h = size;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.48);
  ctx.bezierCurveTo(-w * 1.15, h * 0.14, -w * 0.92, -h * 0.56, -w * 0.14, -h * 0.56);
  ctx.lineTo(0, -h * 0.3);
  ctx.lineTo(w * 0.14, -h * 0.56);
  ctx.bezierCurveTo(w * 0.92, -h * 0.56, w * 1.15, h * 0.14, 0, h * 0.48);
  ctx.closePath();
  ctx.fill();
}

function drawStar4(ctx, r) {
  const inner = r * 0.26;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(inner, -inner);
  ctx.lineTo(r, 0);
  ctx.lineTo(inner, inner);
  ctx.lineTo(0, r);
  ctx.lineTo(-inner, inner);
  ctx.lineTo(-r, 0);
  ctx.lineTo(-inner, -inner);
  ctx.closePath();
  ctx.fill();
}

class Sakura2048Vfx {
  #ambientCanvas;
  #ambientCtx;
  #vfxCanvas;
  #vfxCtx;
  #palette;
  #compact = isCompactPerfViewport();

  #w = 0;
  #h = 0;
  #dpr = 1;
  #rafId = 0;
  #lastTs = 0;
  #lastAmbientDrawTs = 0;
  #time = 0;
  #vfxDirty = false;
  #paused = false;
  #powerSave = false;
  #transitionPaused = false;
  #started = false;
  #destroyed = false;

  #stars = [];
  #ambientPetals = [];
  #shootingStar = null;
  #nextShootAt = 3.2;

  #petals = [];
  #sparks = [];
  #rings = [];
  #edgeArcs = [];
  #floaters = [];

  #onVisibility = () => {
    this.#syncLoopState();
  };

  #onTransition = (event) => {
    this.#transitionPaused = Boolean(event?.detail?.active);
    this.#syncLoopState();
  };

  constructor(ambientCanvas, vfxCanvas) {
    this.#ambientCanvas = ambientCanvas;
    this.#ambientCtx = ambientCanvas.getContext('2d');
    this.#vfxCanvas = vfxCanvas;
    this.#vfxCtx = vfxCanvas.getContext('2d');
    this.#palette = readTokenPalette();
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('yukilog:transition-state', this.#onTransition);
  }

  get compact() {
    return this.#compact;
  }

  setPaused(paused) {
    this.#paused = Boolean(paused);
    this.#syncLoopState();
  }

  /** 极简省电模式：彻底释放双画布显存与全部粒子并停帧，零 rAF、零 GPU 合成带宽。 */
  setPowerSave(enabled) {
    const next = Boolean(enabled);
    if (this.#powerSave === next) return;
    this.#powerSave = next;
    if (next) {
      if (this.#rafId) {
        cancelAnimationFrame(this.#rafId);
        this.#rafId = 0;
      }
      this.#petals.length = 0;
      this.#sparks.length = 0;
      this.#rings.length = 0;
      this.#edgeArcs.length = 0;
      this.#floaters.length = 0;
      this.#stars.length = 0;
      this.#ambientPetals.length = 0;
      this.#shootingStar = null;
      this.#vfxDirty = false;
      this.#w = 0;
      this.#h = 0;
      this.#ambientCanvas.width = 0;
      this.#ambientCanvas.height = 0;
      this.#vfxCanvas.width = 0;
      this.#vfxCanvas.height = 0;
    } else {
      this.#syncLoopState();
    }
  }

  #hasActiveVfx() {
    return (
      this.#vfxDirty ||
      this.#edgeArcs.length > 0 ||
      this.#rings.length > 0 ||
      this.#petals.length > 0 ||
      this.#sparks.length > 0 ||
      this.#floaters.length > 0
    );
  }

  #shouldRun() {
    if (
      this.#powerSave ||
      !this.#started ||
      this.#destroyed ||
      this.#paused ||
      this.#transitionPaused ||
      document.hidden
    ) {
      return false;
    }
    // 移动端静止态零 rAF：仅在存在碰撞/合并粒子时按需唤醒动画循环
    if (this.#compact) return this.#hasActiveVfx();
    return true;
  }

  #syncLoopState() {
    if (this.#shouldRun()) {
      this.#ensureRaf();
    } else if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
  }

  resize(width, height) {
    if (this.#powerSave || width <= 0 || height <= 0) return;
    this.#compact = isCompactPerfViewport();
    // 移动端 DPR 锁 1（GPU 填充直降 56%）；桌面端封顶 DPR 1.5
    const dpr = this.#compact ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    if (Math.abs(width - this.#w) < 1 && Math.abs(height - this.#h) < 1 && dpr === this.#dpr) {
      return;
    }
    this.#w = width;
    this.#h = height;
    this.#dpr = dpr;

    for (const canvas of [this.#ambientCanvas, this.#vfxCanvas]) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    this.#seedAmbient();
    this.#stepAndDrawAmbient(0.016);
    this.#syncLoopState();
  }

  #seedAmbient() {
    const p = this.#palette;
    const starTints = [p.white, p.primarySoft, p.glow, p.highlight, p.primary];
    const starCount = this.#compact ? MOBILE_STAR_COUNT : AMBIENT_STAR_COUNT;
    this.#stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * this.#w,
      y: Math.random() * this.#h,
      r: rand(0.65, 1.85),
      phase: rand(0, TAU),
      speed: rand(0.8, 2.3),
      baseAlpha: rand(0.18, 0.56),
      color: starTints[Math.floor(Math.random() * starTints.length)],
    }));

    this.#ambientPetals = this.#compact
      ? []
      : Array.from({ length: AMBIENT_PETAL_COUNT }, () => ({
          x: Math.random() * this.#w,
          y: Math.random() * this.#h,
          size: rand(5.2, 9.2),
          vx: rand(-14, -5),
          vy: rand(12, 24),
          rot: rand(0, TAU),
          vRot: rand(-0.9, 0.9),
          swayPhase: rand(0, TAU),
          swayFreq: rand(0.8, 1.6),
          tumblePhase: rand(0, TAU),
          alpha: rand(0.18, 0.36),
          color: Math.random() < 0.65 ? p.glow : p.secondary,
        }));
  }

  start() {
    this.#started = true;
    this.#syncLoopState();
  }

  #ensureRaf() {
    if (this.#rafId || !this.#shouldRun()) return;
    this.#lastTs = performance.now();
    this.#lastAmbientDrawTs = 0;
    const tick = (now) => {
      this.#rafId = 0;
      if (!this.#shouldRun()) return;

      const hasVfx = this.#hasActiveVfx();

      // 静止无粒子特效时远景星海自动降频至 ~24fps；移动端无粒子时直接停帧零功耗
      if (!hasVfx) {
        if (this.#compact) return;
        if (this.#lastAmbientDrawTs > 0 && now - this.#lastAmbientDrawTs < 40) {
          this.#rafId = requestAnimationFrame(tick);
          return;
        }
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - this.#lastTs) / 1000));
      this.#lastTs = now;
      this.#time += dt;

      if (!this.#compact && now - this.#lastAmbientDrawTs >= 36) {
        const ambDt = this.#lastAmbientDrawTs > 0 ? Math.min(0.08, (now - this.#lastAmbientDrawTs) / 1000) : dt;
        this.#lastAmbientDrawTs = now;
        this.#stepAndDrawAmbient(ambDt);
      }
      if (hasVfx) {
        this.#stepAndDrawVfx(dt);
      }
      if (this.#shouldRun()) {
        this.#rafId = requestAnimationFrame(tick);
      }
    };
    this.#rafId = requestAnimationFrame(tick);
  }

  clearCombatVfx() {
    this.#petals.length = 0;
    this.#sparks.length = 0;
    this.#rings.length = 0;
    this.#edgeArcs.length = 0;
    this.#floaters.length = 0;
    if (this.#vfxCtx && this.#w > 0 && this.#h > 0) {
      this.#vfxCtx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
      this.#vfxCtx.clearRect(0, 0, this.#w, this.#h);
    }
    this.#vfxDirty = false;
  }

  /** 边缘撞击：在撞击边界亮起流动星光冲击弧，并向内迸溅 6~10 颗回弹星屑火花。 */
  spawnEdgeImpact(direction, boardBox, hitPoints, isBlocked = false) {
    if (this.#powerSave || !boardBox || this.#w <= 0) return;
    const p = this.#palette;
    const isHorizontal = direction === 'left' || direction === 'right';
    const edgePos =
      direction === 'left'
        ? boardBox.x
        : direction === 'right'
          ? boardBox.x + boardBox.w
          : direction === 'up'
            ? boardBox.y
            : boardBox.y + boardBox.h;

    // 计算沿着该边界被撞击的中心与覆盖跨度
    let spanStart = isHorizontal ? boardBox.y + boardBox.h * 0.14 : boardBox.x + boardBox.w * 0.14;
    let spanEnd = isHorizontal ? boardBox.y + boardBox.h * 0.86 : boardBox.x + boardBox.w * 0.86;
    if (hitPoints.length > 0) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const pt of hitPoints) {
        const coord = isHorizontal ? pt.cy : pt.cx;
        if (coord < lo) lo = coord;
        if (coord > hi) hi = coord;
      }
      const pad = Math.max(boardBox.cellSize * 0.65, 28);
      spanStart = clamp(lo - pad, isHorizontal ? boardBox.y : boardBox.x, isHorizontal ? boardBox.y + boardBox.h : boardBox.x + boardBox.w);
      spanEnd = clamp(hi + pad, isHorizontal ? boardBox.y : boardBox.x, isHorizontal ? boardBox.y + boardBox.h : boardBox.x + boardBox.w);
    }

    const maxEdgeArcs = this.#compact ? MOBILE_MAX_EDGE_ARCS : MAX_EDGE_ARCS;
    if (this.#edgeArcs.length >= maxEdgeArcs) this.#edgeArcs.shift();
    this.#edgeArcs.push({
      direction,
      edgePos,
      spanStart,
      spanEnd,
      age: 0,
      life: isBlocked ? 0.28 : 0.32,
      color: isBlocked ? p.glow : p.primary,
      coreColor: isBlocked ? p.highlight : p.white,
    });

    // 向棋盘内部方向迸溅回弹星屑火花（移动端收紧预算防多消掉帧）
    const inwardAngle =
      direction === 'left'
        ? 0
        : direction === 'right'
          ? Math.PI
          : direction === 'up'
            ? Math.PI * 0.5
            : -Math.PI * 0.5;

    const maxSparks = this.#compact ? MOBILE_MAX_SPARKS : MAX_SPARKS;
    const totalSparks = this.#compact
      ? (isBlocked ? 4 : 3)
      : clamp(isBlocked ? 8 : 6 + Math.min(4, hitPoints.length * 2), 6, 12);
    const anchors =
      hitPoints.length > 0
        ? hitPoints
        : [{ cx: boardBox.x + boardBox.w * 0.5, cy: boardBox.y + boardBox.h * 0.5 }];

    for (let i = 0; i < totalSparks; i += 1) {
      if (this.#sparks.length >= maxSparks) this.#sparks.shift();
      const anchor = anchors[i % anchors.length];
      const sx =
        direction === 'left'
          ? boardBox.x + 2
          : direction === 'right'
            ? boardBox.x + boardBox.w - 2
            : anchor.cx + rand(-boardBox.cellSize * 0.28, boardBox.cellSize * 0.28);
      const sy =
        direction === 'up'
          ? boardBox.y + 2
          : direction === 'down'
            ? boardBox.y + boardBox.h - 2
            : anchor.cy + rand(-boardBox.cellSize * 0.28, boardBox.cellSize * 0.28);

      const angle = inwardAngle + rand(-1.05, 1.05);
      const speed = rand(82, 220);
      this.#sparks.push({
        x: sx,
        y: sy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(2.2, 4.4),
        age: 0,
        life: rand(0.28, 0.46),
        drag: 0.91,
        gravity: 34,
        star: !this.#compact && i % 2 === 0,
        color: i % 3 === 0 ? p.glow : i % 3 === 1 ? p.primary : p.white,
      });
    }
    this.#vfxDirty = true;
    this.#syncLoopState();
  }

  /** 方块合并碰撞爆破：樱花花瓣 + 星光火花 + 发光冲击波环 + 原地分级飘分。 */
  spawnMergeBurst(cx, cy, value, cellSize, comboStreak = 1, simultaneousMerges = 1) {
    if (this.#powerSave || this.#w <= 0) return;
    const p = this.#palette;
    const colors = paletteForTileValue(value, p);
    const tier = Math.max(1, Math.round(Math.log2(Math.max(4, value))) - 1);
    const isHigh = value >= 256;
    const isMythic = value >= 2048;
    const compact = this.#compact;
    const maxRings = compact ? MOBILE_MAX_RINGS : MAX_RINGS;
    const maxPetals = compact ? MOBILE_MAX_PETALS : MAX_PETALS;
    const maxSparks = compact ? MOBILE_MAX_SPARKS : MAX_SPARKS;
    const maxFloaters = compact ? MOBILE_MAX_FLOATERS : MAX_FLOATERS;
    // 8×8 单步多消时按并发合并数平摊单点粒子密度，避免移动端 GPU 峰值掉帧
    const densityScale = compact && simultaneousMerges > 2 ? Math.max(0.42, 2.2 / simultaneousMerges) : 1;

    // 1. 发光能量冲击波环（移动端跳过高耗径向渐变 bloom）
    if (this.#rings.length >= maxRings) this.#rings.shift();
    this.#rings.push({
      x: cx,
      y: cy,
      rStart: cellSize * 0.24,
      rEnd: cellSize * (isMythic ? 1.7 : isHigh ? 1.4 : 1.1),
      age: 0,
      life: isHigh ? 0.42 : 0.34,
      lineWidth: isMythic ? 3.8 : isHigh ? 3 : 2.2,
      color: colors[0],
      starburst: !compact && value >= 128,
      bloom: !compact && isHigh,
    });

    if (isHigh && !compact) {
      if (this.#rings.length >= maxRings) this.#rings.shift();
      this.#rings.push({
        x: cx,
        y: cy,
        rStart: cellSize * 0.14,
        rEnd: cellSize * (isMythic ? 1.35 : 1.05),
        age: -0.055,
        life: 0.42,
        lineWidth: 2.2,
        color: p.white,
        starburst: isMythic,
        bloom: false,
      });
    }

    // 2. 发光樱花花瓣粒子
    const rawPetals = compact
      ? (isMythic ? 8 : isHigh ? 5 : value >= 32 ? 4 : 2)
      : (isMythic ? 18 : isHigh ? 12 : value >= 32 ? 8 : 5);
    const petalCount = Math.max(1, Math.round(rawPetals * densityScale));
    for (let i = 0; i < petalCount; i += 1) {
      if (this.#petals.length >= maxPetals) this.#petals.shift();
      const angle = (TAU * i) / petalCount + rand(-0.34, 0.34);
      const speed = rand(64, isHigh ? 230 : 165) * (0.9 + Math.min(0.4, tier * 0.04));
      this.#petals.push({
        x: cx + rand(-4, 4),
        y: cy + rand(-4, 4),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - rand(14, 40),
        size: rand(isHigh ? 6 : 4.8, isHigh ? 10.5 : 8),
        rot: rand(0, TAU),
        vRot: rand(-5.4, 5.4),
        tumble: rand(0, TAU),
        vTumble: rand(3.5, 7.5),
        age: 0,
        life: rand(0.45, compact ? 0.68 : isHigh ? 1.05 : 0.8),
        drag: 0.935,
        gravity: 96,
        color: colors[i % colors.length],
      });
    }

    // 3. 星光火花粒子
    const rawSparks = compact
      ? (isMythic ? 9 : isHigh ? 6 : value >= 32 ? 4 : 3)
      : (isMythic ? 22 : isHigh ? 15 : value >= 32 ? 10 : 7);
    const sparkCount = Math.max(2, Math.round(rawSparks * densityScale));
    for (let i = 0; i < sparkCount; i += 1) {
      if (this.#sparks.length >= maxSparks) this.#sparks.shift();
      const angle = rand(0, TAU);
      const speed = rand(80, isHigh ? 270 : 195);
      this.#sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(2.2, isHigh ? 4.8 : 3.5),
        age: 0,
        life: rand(0.28, compact ? 0.48 : isHigh ? 0.68 : 0.5),
        drag: 0.915,
        gravity: 54,
        star: !compact && (i % 2 === 0 || isHigh),
        color: colors[i % colors.length],
      });
    }

    // 4. 原地分级飘分
    if (this.#floaters.length >= maxFloaters) this.#floaters.shift();
    const label = isMythic
      ? `+${formatArcadeNumber(value)}✦`
      : isHigh
        ? `+${formatArcadeNumber(value)}!`
        : `+${formatArcadeNumber(value)}`;
    const fontSize = clamp(
      Math.round(cellSize * (isMythic ? 0.34 : isHigh ? 0.3 : 0.26)),
      isHigh ? 14 : 11,
      isMythic ? 26 : isHigh ? 22 : 17,
    );
    this.#floaters.push({
      x: cx,
      y: cy - cellSize * 0.16,
      vy: isHigh ? -58 : -44,
      text: label,
      fontSize: fontSize + Math.min(3, Math.max(0, comboStreak - 2)),
      age: 0,
      life: compact ? 0.56 : isHigh ? 0.86 : 0.68,
      color: isHigh ? p.highlight : value >= 32 ? p.glow : p.primarySoft,
      isHigh,
    });

    this.#vfxDirty = true;
    this.#syncLoopState();
  }

  /** 首次突破里程碑：全盘樱花星辉庆贺喷涌。 */
  spawnMilestoneCelebration(boardBox, value) {
    if (this.#powerSave || !boardBox || this.#w <= 0) return;
    const p = this.#palette;
    const colors = paletteForTileValue(value, p);
    const cx = boardBox.x + boardBox.w * 0.5;
    const cy = boardBox.y + boardBox.h * 0.36;
    const compact = this.#compact;
    const maxPetals = compact ? MOBILE_MAX_PETALS : MAX_PETALS;
    const maxSparks = compact ? MOBILE_MAX_SPARKS : MAX_SPARKS;
    const pCount = compact ? 14 : 34;
    const sCount = compact ? 10 : 24;

    for (let i = 0; i < pCount; i += 1) {
      if (this.#petals.length >= maxPetals) this.#petals.shift();
      const angle = rand(-Math.PI * 0.92, -Math.PI * 0.08);
      const speed = rand(110, 290);
      this.#petals.push({
        x: cx + rand(-boardBox.w * 0.38, boardBox.w * 0.38),
        y: cy + rand(-boardBox.h * 0.18, boardBox.h * 0.18),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(7, 12),
        rot: rand(0, TAU),
        vRot: rand(-4.2, 4.2),
        tumble: rand(0, TAU),
        vTumble: rand(3.2, 6.2),
        age: 0,
        life: rand(0.85, compact ? 1.25 : 1.75),
        drag: 0.955,
        gravity: 112,
        color: colors[i % colors.length],
      });
    }

    for (let i = 0; i < sCount; i += 1) {
      if (this.#sparks.length >= maxSparks) this.#sparks.shift();
      const angle = rand(0, TAU);
      const speed = rand(90, 270);
      this.#sparks.push({
        x: cx + rand(-boardBox.w * 0.3, boardBox.w * 0.3),
        y: cy + rand(-boardBox.h * 0.25, boardBox.h * 0.25),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(2.8, 5.5),
        age: 0,
        life: rand(0.45, compact ? 0.72 : 1.0),
        drag: 0.94,
        gravity: 40,
        star: !compact,
        color: i % 2 === 0 ? p.highlight : colors[i % colors.length],
      });
    }
    this.#vfxDirty = true;
    this.#syncLoopState();
  }

  #stepAndDrawAmbient(dt) {
    const ctx = this.#ambientCtx;
    if (!ctx || this.#w <= 0 || this.#h <= 0) return;

    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, this.#w, this.#h);

    // 1. 轻柔闪烁星海
    for (const s of this.#stars) {
      const pulse = 0.55 + 0.45 * Math.sin(this.#time * s.speed + s.phase);
      ctx.fillStyle = rgbaOf(s.color, s.baseAlpha * pulse);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
    }

    // 2. 偶发掠过夜空的极轻流星（呼应 2048.webp 天际流星）
    if (!this.#shootingStar && this.#time >= this.#nextShootAt) {
      this.#shootingStar = {
        x: rand(this.#w * 0.14, this.#w * 0.72),
        y: rand(this.#h * 0.05, this.#h * 0.22),
        vx: rand(260, 380),
        vy: rand(95, 150),
        age: 0,
        life: rand(0.55, 0.82),
      };
      this.#nextShootAt = this.#time + rand(5.5, 10.5);
    }
    if (this.#shootingStar) {
      const st = this.#shootingStar;
      st.age += dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      const t = st.age / st.life;
      if (t >= 1) {
        this.#shootingStar = null;
      } else {
        const alpha = Math.sin(t * Math.PI) * 0.58;
        const tailX = st.x - st.vx * 0.16;
        const tailY = st.y - st.vy * 0.16;
        const grad = ctx.createLinearGradient(st.x, st.y, tailX, tailY);
        grad.addColorStop(0, rgbaOf(this.#palette.white, alpha));
        grad.addColorStop(0.45, rgbaOf(this.#palette.primary, alpha * 0.55));
        grad.addColorStop(1, rgbaOf(this.#palette.primary, 0));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(st.x, st.y);
        ctx.lineTo(tailX, tailY);
        ctx.stroke();
      }
    }

    // 3. 10 片极轻慢飘透明樱瓣，不干扰数字阅读
    for (const pt of this.#ambientPetals) {
      pt.x += (pt.vx + Math.sin(this.#time * pt.swayFreq + pt.swayPhase) * 11) * dt;
      pt.y += pt.vy * dt;
      pt.rot += pt.vRot * dt;
      pt.tumblePhase += dt * 1.4;
      if (pt.y > this.#h + 18) {
        pt.y = -16;
        pt.x = Math.random() * this.#w;
      }
      if (pt.x < -18) pt.x = this.#w + 16;
      if (pt.x > this.#w + 18) pt.x = -16;

      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.scale(1, 0.52 + 0.48 * Math.abs(Math.cos(pt.tumblePhase)));
      ctx.fillStyle = rgbaOf(pt.color, pt.alpha);
      drawSakuraPetal(ctx, pt.size);
      ctx.restore();
    }
  }

  #stepAndDrawVfx(dt) {
    const ctx = this.#vfxCtx;
    if (!ctx || this.#w <= 0 || this.#h <= 0) return;

    const hasAny =
      this.#edgeArcs.length > 0 ||
      this.#rings.length > 0 ||
      this.#petals.length > 0 ||
      this.#sparks.length > 0 ||
      this.#floaters.length > 0;

    if (!hasAny) {
      if (this.#vfxDirty) {
        ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
        ctx.clearRect(0, 0, this.#w, this.#h);
        this.#vfxDirty = false;
      }
      return;
    }

    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, this.#w, this.#h);

    const frameScale = dt * 60;

    // 1. 边缘撞击流动星光冲击弧（桌面端启用 lighter 叠加，移动端走普通混合零合成器回读）
    ctx.save();
    if (!this.#compact) {
      ctx.globalCompositeOperation = 'lighter';
    }
    for (let i = this.#edgeArcs.length - 1; i >= 0; i -= 1) {
      const arc = this.#edgeArcs[i];
      arc.age += dt;
      const t = arc.age / arc.life;
      if (t >= 1) {
        this.#edgeArcs.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const alpha = (1 - t) * (1 - t * 0.35);
      const grow = ease * 28;
      const a = arc.spanStart - grow;
      const b = arc.spanEnd + grow;
      const isHoriz = arc.direction === 'left' || arc.direction === 'right';
      const inwardSign = arc.direction === 'left' || arc.direction === 'up' ? 1 : -1;

      if (!this.#compact) {
        // 向棋盘内扩散的柔和琉璃冲击晕（移动端跳过额外线性渐变填充）
        const washDepth = 22 * (1 - t * 0.4);
        const washGrad = isHoriz
          ? ctx.createLinearGradient(arc.edgePos, 0, arc.edgePos + inwardSign * washDepth, 0)
          : ctx.createLinearGradient(0, arc.edgePos, 0, arc.edgePos + inwardSign * washDepth);
        washGrad.addColorStop(0, rgbaOf(arc.color, alpha * 0.42));
        washGrad.addColorStop(1, rgbaOf(arc.color, 0));
        ctx.fillStyle = washGrad;
        if (isHoriz) {
          const x0 = inwardSign > 0 ? arc.edgePos : arc.edgePos - washDepth;
          ctx.fillRect(x0, a, washDepth, b - a);
        } else {
          const y0 = inwardSign > 0 ? arc.edgePos : arc.edgePos - washDepth;
          ctx.fillRect(a, y0, b - a, washDepth);
        }
      }

      // 两端渐变消散的外层星辉光弧 + 内层高光细丝
      const beamGrad = isHoriz
        ? ctx.createLinearGradient(arc.edgePos, a, arc.edgePos, b)
        : ctx.createLinearGradient(a, arc.edgePos, b, arc.edgePos);
      beamGrad.addColorStop(0, rgbaOf(arc.color, 0));
      beamGrad.addColorStop(0.24, rgbaOf(arc.color, alpha * 0.85));
      beamGrad.addColorStop(0.5, rgbaOf(arc.coreColor, alpha));
      beamGrad.addColorStop(0.76, rgbaOf(arc.color, alpha * 0.85));
      beamGrad.addColorStop(1, rgbaOf(arc.color, 0));

      ctx.lineCap = 'round';
      ctx.strokeStyle = beamGrad;
      ctx.lineWidth = 10 * (1 - t * 0.65);
      ctx.beginPath();
      if (isHoriz) {
        ctx.moveTo(arc.edgePos, a);
        ctx.lineTo(arc.edgePos, b);
      } else {
        ctx.moveTo(a, arc.edgePos);
        ctx.lineTo(b, arc.edgePos);
      }
      ctx.stroke();

      ctx.strokeStyle = rgbaOf(arc.coreColor, alpha * 0.95);
      ctx.lineWidth = 2.6 * (1 - t * 0.6);
      ctx.beginPath();
      if (isHoriz) {
        ctx.moveTo(arc.edgePos, a + (b - a) * 0.14);
        ctx.lineTo(arc.edgePos, b - (b - a) * 0.14);
      } else {
        ctx.moveTo(a + (b - a) * 0.14, arc.edgePos);
        ctx.lineTo(b - (b - a) * 0.14, arc.edgePos);
      }
      ctx.stroke();
    }

    // 2. 合并能量冲击波环与星芒闪光
    for (let i = this.#rings.length - 1; i >= 0; i -= 1) {
      const ring = this.#rings[i];
      ring.age += dt;
      if (ring.age < 0) continue;
      const t = ring.age / ring.life;
      if (t >= 1) {
        this.#rings.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const radius = ring.rStart + (ring.rEnd - ring.rStart) * ease;
      const alpha = (1 - t) * (1 - t * 0.25);

      if (ring.bloom && t < 0.55) {
        const bloomAlpha = (1 - t / 0.55) * 0.36;
        const grad = ctx.createRadialGradient(ring.x, ring.y, 0, ring.x, ring.y, radius * 0.9);
        grad.addColorStop(0, rgbaOf(this.#palette.white, bloomAlpha));
        grad.addColorStop(0.45, rgbaOf(ring.color, bloomAlpha * 0.72));
        grad.addColorStop(1, rgbaOf(ring.color, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, radius * 0.9, 0, TAU);
        ctx.fill();
      }

      ctx.strokeStyle = rgbaOf(ring.color, alpha * 0.9);
      ctx.lineWidth = Math.max(0.8, ring.lineWidth * (1 - t * 0.72));
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, TAU);
      ctx.stroke();

      if (ring.starburst && t < 0.72) {
        const starAlpha = (1 - t / 0.72) * 0.78;
        ctx.save();
        ctx.translate(ring.x, ring.y);
        ctx.rotate(t * 0.9);
        ctx.fillStyle = rgbaOf(this.#palette.white, starAlpha);
        drawStar4(ctx, radius * 0.44);
        ctx.restore();
      }
    }

    // 3. 星光火花（合并星屑 + 边缘回弹火花）
    for (let i = this.#sparks.length - 1; i >= 0; i -= 1) {
      const sp = this.#sparks[i];
      sp.age += dt;
      const t = sp.age / sp.life;
      if (t >= 1) {
        this.#sparks.splice(i, 1);
        continue;
      }
      const dragPow = Math.pow(sp.drag, frameScale);
      sp.vx *= dragPow;
      sp.vy = sp.vy * dragPow + sp.gravity * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;

      const alpha = (1 - t) * (1 - t * 0.2);
      const r = sp.size * (1 - t * 0.45);
      if (sp.star) {
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate(t * 2.6);
        ctx.fillStyle = rgbaOf(sp.color, alpha);
        drawStar4(ctx, r * 1.5);
        ctx.restore();
      } else {
        ctx.strokeStyle = rgbaOf(sp.color, alpha);
        ctx.lineWidth = Math.max(1.2, r * 0.75);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(sp.x - sp.vx * 0.032, sp.y - sp.vy * 0.032);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 4. 发光樱花花瓣粒子（正常混合 + 细腻轮廓高光）
    for (let i = this.#petals.length - 1; i >= 0; i -= 1) {
      const pt = this.#petals[i];
      pt.age += dt;
      const t = pt.age / pt.life;
      if (t >= 1) {
        this.#petals.splice(i, 1);
        continue;
      }
      const dragPow = Math.pow(pt.drag, frameScale);
      pt.vx *= dragPow;
      pt.vy = pt.vy * dragPow + pt.gravity * dt;
      pt.x += pt.vx * dt + Math.sin(pt.age * 7 + pt.tumble) * 18 * dt;
      pt.y += pt.vy * dt;
      pt.rot += pt.vRot * dt;
      pt.tumble += pt.vTumble * dt;

      const alpha = t < 0.14 ? t / 0.14 : Math.pow(1 - (t - 0.14) / 0.86, 1.3);
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.scale(1, 0.42 + 0.58 * Math.abs(Math.cos(pt.tumble)));
      ctx.fillStyle = rgbaOf(pt.color, alpha * 0.94);
      drawSakuraPetal(ctx, pt.size * (1 - t * 0.24));
      ctx.restore();
    }

    // 5. 原地分级飘分
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = this.#floaters.length - 1; i >= 0; i -= 1) {
      const fl = this.#floaters[i];
      fl.age += dt;
      const t = fl.age / fl.life;
      if (t >= 1) {
        this.#floaters.splice(i, 1);
        continue;
      }
      fl.y += fl.vy * (1 - t * 0.65) * dt;
      const pop = t < 0.2 ? 0.72 + (t / 0.2) * 0.46 : t < 0.36 ? 1.18 - ((t - 0.2) / 0.16) * 0.18 : 1;
      const alpha = t < 0.15 ? t / 0.15 : Math.pow(1 - (t - 0.15) / 0.85, 1.45);

      ctx.save();
      ctx.translate(fl.x, fl.y);
      ctx.scale(pop, pop);
      ctx.font = `800 ${fl.fontSize}px ${this.#palette.fontMono}`;
      if (!this.#compact) {
        ctx.lineWidth = fl.isHigh ? 4.2 : 3.2;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = rgbaOf(this.#palette.bgBottom, alpha * 0.92);
        ctx.strokeText(fl.text, 0, 0);
      }
      ctx.fillStyle = rgbaOf(fl.color, alpha);
      ctx.fillText(fl.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  destroy() {
    this.#destroyed = true;
    this.#started = false;
    document.removeEventListener('visibilitychange', this.#onVisibility);
    window.removeEventListener('yukilog:transition-state', this.#onTransition);
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
    this.clearCombatVfx();
    this.#stars.length = 0;
    this.#ambientPetals.length = 0;
  }
}

/* ==================== 自定义元素：<yukilog-game-2048> ==================== */

export class YukilogGame2048 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];
  static observedAttributes = ['fullscreen', 'paused'];

  #shellMounted = false;
  #controlsBound = false;
  #paused = false;
  #powerSave = false;

  #variant = '8x8';
  #boardSize = 8;
  #nextTileId = 1;
  #tiles = createEmptyTiles(8);
  #score = 0;
  #moves = 0;
  #maxTile = 0;
  #comboStreak = 0;
  #maxCombo = 0;
  #unlockedMilestones = new Set();
  #gameOver = false;
  #undoSnapshot = null;
  #startedAt = 0;
  #elapsedBaseMs = 0;
  #restoredFromSave = false;

  // 持久化 Tile DOM 映射与在途动画收尾队列
  #tileDomMap = new Map();
  #retiringDomNodes = new Set();
  #pendingRevealNodes = new Set();
  #pendingFlushCallbacks = [];
  #animTimers = new Set();

  #milestoneTimer = 0;
  #calloutTimer = 0;
  #saveDebounceTimer = 0;
  #cachedBoardBox = null;
  #swipeStart = null;
  #resizeObserver = null;

  #audio = new SynthAudio2048();
  #vfx = null;

  #onVisibilityFlush = () => {
    if (document.hidden) this.#flushPersistSave();
  };

  #onPageHideFlush = () => {
    this.#flushPersistSave();
  };

  get paused() {
    return this.#paused || this.hasAttribute('paused');
  }
  set paused(val) {
    this.#paused = Boolean(val);
    this.toggleAttribute('paused', this.#paused);
    this.#vfx?.setPaused(this.#paused);
  }

  onConnect() {
    this.#powerSave = getGamePowerSave('2048', isCompactPerfViewport());
    this.#audio.setMuted(getGameMuted('2048'));
    this.#audio.setPowerSave(this.#powerSave);
    const savedVariant = getLastVariant('2048', '8x8');
    this.#variant = savedVariant === '4x4' ? '4x4' : '8x8';
    this.#boardSize = variantToSize(this.#variant);
    const saved = getGameSaveSlot('2048', this.#variant);
    if (saved) {
      this.#applySavedState(saved);
      this.#restoredFromSave = true;
    } else {
      this.#initBoardState();
      this.#restoredFromSave = false;
    }
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    window.addEventListener('pagehide', this.#onPageHideFlush, { signal: this.signal });
    document.addEventListener('visibilitychange', this.#onVisibilityFlush, { signal: this.signal });
  }

  onDisconnect() {
    this.#flushPersistSave();
    window.removeEventListener('keydown', this.#onKeyDown);
    window.removeEventListener('pagehide', this.#onPageHideFlush);
    document.removeEventListener('visibilitychange', this.#onVisibilityFlush);
    this.#clearAnimTimers();
    clearTimeout(this.#milestoneTimer);
    clearTimeout(this.#calloutTimer);
    clearTimeout(this.#saveDebounceTimer);
    this.#milestoneTimer = 0;
    this.#calloutTimer = 0;
    this.#saveDebounceTimer = 0;
    this.#cachedBoardBox = null;
    this.#swipeStart = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#vfx?.destroy();
    this.#vfx = null;
    this.#audio.destroy();
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    if (name === 'paused') {
      this.#paused = nextVal !== null;
      this.#vfx?.setPaused(this.#paused);
      return;
    }
    if (name === 'fullscreen') return;
    super.attributeChangedCallback(name, _oldVal, nextVal);
  }

  /** 公共插件接口：获取当前状态快照（完全对齐后端 4x4 / 8x8 双榜契约）。 */
  getState() {
    const c = ARCADE_2048_COPY;
    return {
      score: this.#score,
      canSubmit: this.#score > 0,
      canUndo: Boolean(this.#undoSnapshot),
      powerSave: this.#powerSave,
      variant: this.#variant,
      variantLabel: variantToLabel(this.#variant),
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

  /** 公共插件接口：导出当前进行中棋盘存档（供统一存档管理器持久化或跨设备导出）。 */
  exportSave() {
    if (this.#gameOver || (this.#moves === 0 && this.#score === 0)) return null;
    const packSlice = (tiles, score, moves, maxTile, comboStreak, maxCombo, milestones) => ({
      board: tiles.map((t) => (t ? t.value : 0)),
      score,
      moves,
      maxTile,
      comboStreak,
      maxCombo,
      unlockedMilestones: [...milestones],
    });
    const undo = this.#undoSnapshot
      ? packSlice(
          this.#undoSnapshot.tiles,
          this.#undoSnapshot.score,
          this.#undoSnapshot.moves,
          this.#undoSnapshot.maxTile,
          this.#undoSnapshot.comboStreak,
          this.#undoSnapshot.maxCombo,
          this.#undoSnapshot.unlockedMilestones,
        )
      : null;
    return {
      variant: this.#variant,
      ...packSlice(
        this.#tiles,
        this.#score,
        this.#moves,
        this.#maxTile,
        this.#comboStreak,
        this.#maxCombo,
        this.#unlockedMilestones,
      ),
      durationMs: this.#elapsedMs(),
      undo,
    };
  }

  /** 公共插件接口：热加载并恢复一份已校验的存档。 */
  importSave(rawSlot) {
    const slot = validateGameSlot('2048', rawSlot);
    if (!slot) return false;
    this.#settlePendingAnimations(false);
    this.#hideTransientBanners();
    this.#vfx?.clearCombatVfx();
    this.#applySavedState(slot);
    setLastVariant('2048', this.#variant);
    if (this.#shellMounted) {
      this.#applyVariantLayout();
      this.#rebuildTileLayer({ animateSpawn: false });
      this.#syncTelemetry();
      this.#syncGameOverOverlay();
      const seg = this.$('#seg-variant');
      if (seg) seg.value = this.#variant;
    }
    this.#persistSave();
    this.#emitState();
    return true;
  }

  #unpackBoardToTiles(board, size) {
    const tiles = createEmptyTiles(size);
    for (let i = 0; i < board.length; i += 1) {
      const val = board[i];
      if (val > 0) {
        tiles[i] = {
          id: this.#allocTileId(),
          value: val,
          row: Math.floor(i / size),
          col: i % size,
        };
      }
    }
    return tiles;
  }

  #applySavedState(slot) {
    this.#variant = slot.variant === '4x4' ? '4x4' : '8x8';
    this.#boardSize = variantToSize(this.#variant);
    this.#tiles = this.#unpackBoardToTiles(slot.board, this.#boardSize);
    this.#score = slot.score;
    this.#moves = slot.moves;
    this.#maxTile = slot.maxTile;
    this.#comboStreak = slot.comboStreak;
    this.#maxCombo = slot.maxCombo;
    this.#unlockedMilestones = new Set(slot.unlockedMilestones || []);
    this.#gameOver = !hasLegalMoves(this.#tiles, this.#boardSize);
    this.#elapsedBaseMs = slot.durationMs || 0;
    this.#startedAt = 0;
    this.#undoSnapshot = slot.undo
      ? {
          variant: this.#variant,
          tiles: this.#unpackBoardToTiles(slot.undo.board, this.#boardSize),
          score: slot.undo.score,
          moves: slot.undo.moves,
          maxTile: slot.undo.maxTile,
          comboStreak: slot.undo.comboStreak,
          maxCombo: slot.undo.maxCombo,
          unlockedMilestones: [...(slot.undo.unlockedMilestones || [])],
        }
      : null;
  }

  #persistSave() {
    this.#flushPersistSave();
  }

  #schedulePersistSave() {
    clearTimeout(this.#saveDebounceTimer);
    const delayMs = this.#powerSave ? 2000 : 450;
    this.#saveDebounceTimer = setTimeout(() => {
      this.#saveDebounceTimer = 0;
      this.#flushPersistSave();
    }, delayMs);
  }

  #flushPersistSave() {
    clearTimeout(this.#saveDebounceTimer);
    this.#saveDebounceTimer = 0;
    if (this.#gameOver || (this.#moves === 0 && this.#score === 0)) {
      clearGameSaveSlot('2048', this.#variant);
      return;
    }
    const snap = this.exportSave();
    if (snap) setGameSaveSlot('2048', this.#variant, snap);
  }

  /** 公共插件接口：重新开始一局。 */
  restart() {
    this.#settlePendingAnimations(false);
    this.#hideTransientBanners();
    this.#vfx?.clearCombatVfx();
    this.#initBoardState();
    clearGameSaveSlot('2048', this.#variant);
    this.#rebuildTileLayer({ animateSpawn: true });
    this.#syncTelemetry();
    this.#syncGameOverOverlay();
    this.#emitState();
  }

  /** 公共插件接口：执行单步撤回（持久化 Tile-ID 丝滑倒流回退）。 */
  undo() {
    if (!this.#undoSnapshot) return;
    this.#settlePendingAnimations(false);
    const snap = this.#undoSnapshot;
    this.#undoSnapshot = null;

    // 若模式意外变化则切回快照规格
    if (snap.variant !== this.#variant) {
      this.#variant = snap.variant;
      this.#boardSize = variantToSize(this.#variant);
      this.#applyVariantLayout();
    }

    this.#tiles = snap.tiles;
    this.#score = snap.score;
    this.#moves = snap.moves;
    this.#maxTile = snap.maxTile;
    this.#comboStreak = snap.comboStreak;
    this.#maxCombo = snap.maxCombo;
    this.#unlockedMilestones = new Set(snap.unlockedMilestones);
    this.#gameOver = false;

    this.#audio.playUndo();
    this.#syncTileLayerFromState();
    this.#syncTelemetry();
    this.#syncGameOverOverlay();
    this.#persistSave();
    this.#emitState();
    toast.info(ARCADE_2048_COPY.undoDoneToast);
  }

  #allocTileId = () => {
    const id = this.#nextTileId;
    this.#nextTileId += 1;
    return id;
  };

  #elapsedMs() {
    const running = this.#startedAt ? Math.max(0, Math.round(performance.now() - this.#startedAt)) : 0;
    return Math.min(MAX_DURATION_MS, Math.max(0, this.#elapsedBaseMs + running));
  }

  #initBoardState() {
    const tiles = createEmptyTiles(this.#boardSize);
    spawnRandomTile(tiles, this.#boardSize, this.#allocTileId);
    spawnRandomTile(tiles, this.#boardSize, this.#allocTileId);
    const stats = measureBoardStats(tiles);
    this.#tiles = tiles;
    this.#score = 0;
    this.#moves = 0;
    this.#maxTile = stats.maxTile;
    this.#comboStreak = 0;
    this.#maxCombo = 0;
    this.#unlockedMilestones = new Set();
    this.#gameOver = false;
    this.#undoSnapshot = null;
    this.#startedAt = 0;
    this.#elapsedBaseMs = 0;
  }

  #switchVariant(nextVariant) {
    if (nextVariant !== '4x4' && nextVariant !== '8x8') return;
    if (nextVariant === this.#variant) return;
    this.#audio.unlock();
    this.#audio.playSwitchMode();
    this.#settlePendingAnimations(false);
    this.#hideTransientBanners();
    this.#vfx?.clearCombatVfx();

    // 切换模式前自动保留原棋盘进度，再按目标模式尝试恢复已有存档
    this.#persistSave();
    this.#variant = nextVariant;
    this.#boardSize = variantToSize(nextVariant);
    setLastVariant('2048', nextVariant);

    const savedNext = getGameSaveSlot('2048', nextVariant);
    if (savedNext) {
      this.#applySavedState(savedNext);
    } else {
      this.#initBoardState();
    }
    this.#applyVariantLayout();
    this.#rebuildTileLayer({ animateSpawn: !savedNext });
    this.#syncTelemetry();
    this.#syncGameOverOverlay();
    this.#emitState();

    const seg = this.$('#seg-variant');
    if (seg) seg.value = this.#variant;
    toast.info(ARCADE_2048_COPY.variantSwitchedToast(variantToLabel(this.#variant)));
  }

  #emitState() {
    this.emit('arcade-state', this.getState());
  }

  /* ==================== 计时器与在途滑行动画收尾（极速连按零吞键） ==================== */

  #scheduleAnim(fn, delayMs) {
    const timer = setTimeout(() => {
      this.#animTimers.delete(timer);
      fn();
    }, delayMs);
    this.#animTimers.add(timer);
    return timer;
  }

  #clearAnimTimers() {
    for (const t of this.#animTimers) clearTimeout(t);
    this.#animTimers.clear();
  }

  #settlePendingAnimations(fireRemainingVfx = true) {
    const hadPending =
      this.#animTimers.size > 0 ||
      this.#retiringDomNodes.size > 0 ||
      this.#pendingRevealNodes.size > 0 ||
      this.#pendingFlushCallbacks.length > 0;
    if (!hadPending) return;

    this.#clearAnimTimers();

    for (const node of this.#retiringDomNodes) {
      node.remove();
    }
    this.#retiringDomNodes.clear();

    for (const node of this.#pendingRevealNodes) {
      node.classList.remove('is-pending-merge', 'is-pending-spawn', 'is-instant');
    }
    this.#pendingRevealNodes.clear();

    const callbacks = this.#pendingFlushCallbacks.splice(0);
    if (fireRemainingVfx) {
      for (const cb of callbacks) cb();
    }
  }

  /* ==================== 核心移动、碰撞检测与特效调度 ==================== */

  #move(direction) {
    if (this.#gameOver || this.paused) return;
    if (!this.#powerSave) this.#audio.unlock();

    // 优雅收尾上一步未播完的动画，绝不吞键、绝不残留幽灵方块
    this.#settlePendingAnimations(!this.#powerSave);

    const prevSnapshot = {
      variant: this.#variant,
      tiles: cloneTiles(this.#tiles),
      score: this.#score,
      moves: this.#moves,
      maxTile: this.#maxTile,
      comboStreak: this.#comboStreak,
      maxCombo: this.#maxCombo,
      unlockedMilestones: [...this.#unlockedMilestones],
    };

    const result = computeTileMove(this.#tiles, this.#boardSize, direction, this.#allocTileId);

    // 死墙方向无效滑动：省电模式下静默零功耗；普通模式触发光弧与回弹反馈
    if (!result.changed) {
      if (this.#powerSave) return;
      const blockedTiles = collectBlockedEdgeTiles(this.#tiles, this.#boardSize, direction);
      this.#bumpBoard(direction, 0.92);
      this.#audio.playEdgeBump(0.85, true);
      this.#fireEdgeImpactVfx(direction, blockedTiles, true);
      return;
    }

    if (!this.#startedAt) {
      this.#startedAt = performance.now();
    }

    // 严格单步撤回快照
    this.#undoSnapshot = prevSnapshot;

    const spawned = spawnRandomTile(result.nextTiles, this.#boardSize, this.#allocTileId);
    const stats = measureBoardStats(result.nextTiles);
    this.#tiles = result.nextTiles;
    this.#score += result.gained;
    this.#moves += 1;
    this.#maxTile = stats.maxTile;

    const mergeCount = result.merges.length;
    if (mergeCount > 0) {
      this.#comboStreak += 1;
      if (this.#comboStreak > this.#maxCombo) {
        this.#maxCombo = this.#comboStreak;
      }
    } else {
      this.#comboStreak = 0;
    }

    // 检查是否首次解锁高阶里程碑（128 / 256 / 512 / 1024 / 2048 / 4096+）
    let unlockedMilestone = 0;
    for (const m of result.merges) {
      if (
        (MILESTONE_TIERS.includes(m.value) || m.value > 65536) &&
        !this.#unlockedMilestones.has(m.value)
      ) {
        this.#unlockedMilestones.add(m.value);
        if (m.value > unlockedMilestone) unlockedMilestone = m.value;
      }
    }

    this.#gameOver = !hasLegalMoves(this.#tiles, this.#boardSize);

    // 1. 立即播放轻风滑动音；省电模式彻底跳过音频管线唤醒
    if (!this.#powerSave) {
      const compactPerf = Boolean(this.#vfx?.compact || isCompactPerfViewport());
      this.#audio.playSlide(result.movedCount);
      if (mergeCount > 0) {
        this.#audio.playMerges(
          result.merges.map((m) => m.value),
          this.#comboStreak,
          0.042,
          { compact: compactPerf },
        );
      }
    }

    // 2. 更新持久化 Tile DOM 坐标触发短时 GPU 滑行
    this.#animateMoveInDom(direction, result, spawned, unlockedMilestone);

    // 3. 同步遥测带、防抖自动落盘与 HUD 状态（终局立即落盘）
    this.#syncTelemetry();
    if (this.#gameOver) this.#flushPersistSave();
    else this.#schedulePersistSave();
    this.#emitState();

    if (mergeCount >= 3 && !this.#powerSave) {
      this.#showMultiMergeCallout(mergeCount);
    }

    if (this.#gameOver) {
      this.#scheduleAnim(() => {
        if (!this.isConnected || !this.#gameOver) return;
        this.#audio.playGameOver();
        this.#syncGameOverOverlay();
      }, 240);
      this.emit('arcade-gameover', {
        score: this.#score,
        variant: this.#variant,
        variantLabel: variantToLabel(this.#variant),
        durationMs: this.#elapsedMs(),
        meta: {
          maxTile: this.#maxTile,
          moves: this.#moves,
        },
      });
    }
  }

  #animateMoveInDom(direction, result, spawned, unlockedMilestone) {
    const layer = this.$('#tile-layer');
    if (!layer) return;

    // A. 将所有被合并消耗的旧方块滑向汇合目标格
    const retiringNodesThisMove = [];
    for (const r of result.retiring) {
      const el = this.#tileDomMap.get(r.id);
      if (!el) continue;
      this.#tileDomMap.delete(r.id);
      el.classList.remove('is-instant');
      el.classList.add('is-retiring');
      el.style.setProperty('--row', String(r.toRow));
      el.style.setProperty('--col', String(r.toCol));
      this.#retiringDomNodes.add(el);
      retiringNodesThisMove.push(el);
    }

    const mergedIdSet = new Set(result.merges.map((m) => m.tile.id));

    // B. 更新所有存续移动方块坐标（保持原 DOM 节点实现丝滑滑行）
    for (const tile of this.#tiles) {
      if (!tile) continue;
      if (spawned && tile.id === spawned.id) continue;
      if (mergedIdSet.has(tile.id)) continue;
      const existing = this.#tileDomMap.get(tile.id);
      if (existing) {
        existing.classList.remove('is-instant');
        existing.style.setProperty('--row', String(tile.row));
        existing.style.setProperty('--col', String(tile.col));
      } else {
        const el = this.#createTileDom(tile, { instant: true });
        layer.append(el);
        this.#tileDomMap.set(tile.id, el);
        requestAnimationFrame(() => el.classList.remove('is-instant'));
      }
    }

    // C. 预挂载新合成块（暂隐，碰撞瞬间果冻弹开 + 樱花粒子爆破）
    const pendingMerges = [];
    for (const m of result.merges) {
      const el = this.#createTileDom(m.tile, { instant: true, pendingClass: 'is-pending-merge' });
      el.classList.add('is-merged-wrap');
      layer.append(el);
      this.#tileDomMap.set(m.tile.id, el);
      this.#pendingRevealNodes.add(el);
      pendingMerges.push({ el, merge: m });
    }

    // D. 预挂载新随机块（2 / 4）
    let spawnedEl = null;
    if (spawned) {
      spawnedEl = this.#createTileDom(spawned, { instant: true, pendingClass: 'is-pending-spawn' });
      layer.append(spawnedEl);
      this.#tileDomMap.set(spawned.id, spawnedEl);
      this.#pendingRevealNodes.add(spawnedEl);
    }

    // E. 省电模式单定时极速收束：65ms 滑完即停零关键帧、零画布唤醒、让 LTPO 屏瞬间回落低刷
    if (this.#powerSave) {
      let settled = false;
      const settleLite = () => {
        if (settled) return;
        settled = true;
        for (const node of retiringNodesThisMove) {
          this.#retiringDomNodes.delete(node);
          node.remove();
        }
        for (const { el } of pendingMerges) {
          this.#pendingRevealNodes.delete(el);
          el.classList.remove('is-pending-merge', 'is-instant');
        }
        if (spawnedEl) {
          this.#pendingRevealNodes.delete(spawnedEl);
          spawnedEl.classList.remove('is-pending-spawn', 'is-instant');
        }
        if (unlockedMilestone > 0) {
          this.#showMilestoneBanner(unlockedMilestone);
        }
      };
      this.#pendingFlushCallbacks.push(settleLite);
      this.#scheduleAnim(settleLite, POWER_SAVE_SLIDE_MS);
      return;
    }

    // F. 普通模式碰撞瞬间特效与果冻弹出（支持快速连按提前 flush，严格闭包绑定 direction 防错向）
    let impactFired = false;
    const fireImpact = () => {
      if (impactFired) return;
      impactFired = true;

      // 碰撞瞬间移除汇合旧块，杜绝新块果冻缩放起始帧露边
      for (const node of retiringNodesThisMove) {
        this.#retiringDomNodes.delete(node);
        node.remove();
      }

      const boardBox = this.#measureBoardBox();

      // 合并块果冻绽放 + 樱花爆破 + 冲击波环 + 原地飘分
      let maxMergedVal = 0;
      const simultaneous = pendingMerges.length;
      for (const { el, merge } of pendingMerges) {
        this.#pendingRevealNodes.delete(el);
        el.classList.remove('is-pending-merge', 'is-instant');
        const face = el.firstElementChild;
        if (face) this.#playTransientFaceAnim(face, 'is-merged');
        if (merge.value > maxMergedVal) maxMergedVal = merge.value;

        if (boardBox && this.#vfx) {
          const center = this.#cellCenterInBoard(boardBox, merge.row, merge.col);
          this.#vfx.spawnMergeBurst(
            center.cx,
            center.cy,
            merge.value,
            boardBox.cellSize,
            this.#comboStreak,
            simultaneous,
          );
        }
      }

      const isBigMerge = maxMergedVal >= 256 || result.gained >= 256;

      // 边缘撞击波纹 + 回弹星屑 + 弹性微震 + 闷音
      if (result.edgeHits.length > 0) {
        const hasDirect = result.edgeHits.some((h) => h.direct);
        const strength = hasDirect ? Math.min(1.18, 0.72 + result.edgeHits.length * 0.14) : 0.56;
        if (!isBigMerge) {
          this.#bumpBoard(direction, strength);
        }
        this.#audio.playEdgeBump(strength, false);
        this.#fireEdgeImpactVfx(direction, result.edgeHits, false);
      }

      // 大额合并（≥256）细腻阻尼微震屏 + 暖金闪光
      if (isBigMerge) {
        this.#shakeBoard(maxMergedVal >= 2048 ? 1.35 : 1);
        this.#flashBoard();
      }

      // 首次突破里程碑横幅 + 全盘樱花庆贺粒子 + 和弦
      if (unlockedMilestone > 0) {
        this.#audio.playMilestone(unlockedMilestone);
        this.#showMilestoneBanner(unlockedMilestone);
        if (boardBox && this.#vfx) {
          this.#vfx.spawnMilestoneCelebration(boardBox, unlockedMilestone);
        }
      }
    };

    this.#pendingFlushCallbacks.push(fireImpact);
    this.#scheduleAnim(fireImpact, SLIDE_IMPACT_MS);

    if (spawnedEl) {
      this.#scheduleAnim(() => {
        this.#pendingRevealNodes.delete(spawnedEl);
        spawnedEl.classList.remove('is-pending-spawn', 'is-instant');
        const face = spawnedEl.firstElementChild;
        if (face) this.#playTransientFaceAnim(face, 'is-new');
      }, SPAWN_REVEAL_MS);
    }
  }

  /* ==================== 棋盘几何坐标测量与微震动效（严禁 fill: 'both'） ==================== */

  #refreshBoardBoxCache() {
    const stage = this.$('#game-stage');
    const inner = this.$('#board-inner');
    const cells = this.$('#board-cells');
    if (!stage || !inner || !cells) {
      this.#cachedBoardBox = null;
      return null;
    }

    const stageRect = stage.getBoundingClientRect();
    const innerRect = inner.getBoundingClientRect();
    if (innerRect.width <= 0 || innerRect.height <= 0) {
      this.#cachedBoardBox = null;
      return null;
    }

    const gap = parseFloat(getComputedStyle(cells).columnGap) || 8;
    const cellSize = (innerRect.width - (this.#boardSize - 1) * gap) / this.#boardSize;
    this.#cachedBoardBox = {
      x: innerRect.left - stageRect.left,
      y: innerRect.top - stageRect.top,
      w: innerRect.width,
      h: innerRect.height,
      gap,
      cellSize,
    };
    return this.#cachedBoardBox;
  }

  #measureBoardBox() {
    return this.#cachedBoardBox || this.#refreshBoardBoxCache();
  }

  #cellCenterInBoard(box, row, col) {
    return {
      cx: box.x + col * (box.cellSize + box.gap) + box.cellSize * 0.5,
      cy: box.y + row * (box.cellSize + box.gap) + box.cellSize * 0.5,
    };
  }

  #fireEdgeImpactVfx(direction, hits, isBlocked) {
    if (!this.#vfx) return;
    const box = this.#measureBoardBox();
    if (!box) return;
    const points = hits.map((h) => this.#cellCenterInBoard(box, h.row, h.col));
    this.#vfx.spawnEdgeImpact(direction, box, points, isBlocked);
  }

  #bumpBoard(direction, strength = 1) {
    // 移动端禁用整盘 64 格大阴影外壳动画，改由轻量边界光弧反馈防掉帧
    if (this.#vfx?.compact || isCompactPerfViewport()) return;
    const shell = this.$('#board-shell');
    if (!shell || typeof shell.animate !== 'function') return;
    const px = 4 * clamp(strength, 0.5, 1.3);
    const dx = direction === 'right' ? px : direction === 'left' ? -px : 0;
    const dy = direction === 'down' ? px : direction === 'up' ? -px : 0;
    shell.animate(
      [
        { transform: 'translate3d(0, 0, 0)' },
        { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`, offset: 0.32 },
        { transform: `translate3d(${(-dx * 0.28).toFixed(2)}px, ${(-dy * 0.28).toFixed(2)}px, 0)`, offset: 0.72 },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 175, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
    );
  }

  #shakeBoard(intensity = 1) {
    if (this.#vfx?.compact || isCompactPerfViewport()) return;
    const shell = this.$('#board-shell');
    if (!shell || typeof shell.animate !== 'function') return;
    const a = 2.5 * clamp(intensity, 0.8, 1.5);
    shell.animate(
      [
        { transform: 'translate3d(0, 0, 0)' },
        { transform: `translate3d(${a}px, ${-a * 0.65}px, 0)` },
        { transform: `translate3d(${-a * 0.85}px, ${a * 0.7}px, 0)` },
        { transform: `translate3d(${a * 0.55}px, ${a * 0.35}px, 0)` },
        { transform: `translate3d(${-a * 0.3}px, ${-a * 0.25}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 220, easing: 'ease-out', fill: 'none' },
    );
  }

  #flashBoard() {
    const flash = this.$('#board-flash');
    if (!flash || typeof flash.animate !== 'function') return;
    flash.animate(
      [{ opacity: 0 }, { opacity: 0.44, offset: 0.22 }, { opacity: 0 }],
      { duration: 290, easing: 'ease-out', fill: 'none' },
    );
  }

  /* ==================== 持久化 DOM 构建与同步（双层架构） ==================== */

  #applyVariantLayout() {
    const stage = this.$('#game-stage');
    const shell = this.$('#board-shell');
    const inner = this.$('#board-inner');
    const cellsEl = this.$('#board-cells');

    if (stage) stage.dataset.variant = this.#variant;
    if (shell) shell.dataset.variant = this.#variant;
    if (inner) {
      inner.setAttribute('aria-label', ARCADE_2048_COPY.boardAria(variantToLabel(this.#variant)));
    }
    if (cellsEl) {
      const frag = document.createDocumentFragment();
      const total = this.#boardSize * this.#boardSize;
      for (let i = 0; i < total; i += 1) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        frag.append(cell);
      }
      cellsEl.replaceChildren(frag);
    }
    this.#cachedBoardBox = null;
    requestAnimationFrame(() => this.#refreshBoardBoxCache());
  }

  #createTileDom(tile, { instant = false, pendingClass = '' } = {}) {
    const wrap = document.createElement('div');
    wrap.className = `tile-wrap${instant ? ' is-instant' : ''}${pendingClass ? ` ${pendingClass}` : ''}`;
    wrap.style.setProperty('--row', String(tile.row));
    wrap.style.setProperty('--col', String(tile.col));

    const face = document.createElement('div');
    face.className = 'tile-face';
    face.dataset.tile = tileVisualKey(tile.value);
    face.dataset.digits = tileDigitBucket(tile.value);
    face.textContent = String(tile.value);
    wrap.append(face);
    return wrap;
  }

  #playTransientFaceAnim(face, className) {
    if (this.#powerSave) return;
    face.classList.remove('is-new', 'is-merged');
    face.classList.add(className);
    const cleanup = () => face.classList.remove(className);
    face.addEventListener('animationend', cleanup, { once: true });
    this.#scheduleAnim(cleanup, 320);
  }

  #rebuildTileLayer({ animateSpawn = false } = {}) {
    const layer = this.$('#tile-layer');
    if (!layer) return;
    this.#tileDomMap.clear();
    this.#retiringDomNodes.clear();
    this.#pendingRevealNodes.clear();

    const frag = document.createDocumentFragment();
    for (const tile of this.#tiles) {
      if (!tile) continue;
      const el = this.#createTileDom(tile, { instant: true });
      if (animateSpawn && el.firstElementChild) {
        this.#playTransientFaceAnim(el.firstElementChild, 'is-new');
      }
      frag.append(el);
      this.#tileDomMap.set(tile.id, el);
    }
    layer.replaceChildren(frag);
    requestAnimationFrame(() => {
      for (const node of this.#tileDomMap.values()) {
        node.classList.remove('is-instant');
      }
    });
  }

  /** 撤回时按 Tile-ID 复原位置（存续块丝滑滑回原位，拆分块原地重现）。 */
  #syncTileLayerFromState() {
    const layer = this.$('#tile-layer');
    if (!layer) return;

    const liveIds = new Set();
    for (const tile of this.#tiles) {
      if (!tile) continue;
      liveIds.add(tile.id);
      const existing = this.#tileDomMap.get(tile.id);
      if (existing) {
        existing.classList.remove('is-instant', 'is-retiring', 'is-pending-merge', 'is-pending-spawn');
        existing.style.setProperty('--row', String(tile.row));
        existing.style.setProperty('--col', String(tile.col));
      } else {
        const el = this.#createTileDom(tile, { instant: true });
        if (el.firstElementChild) {
          this.#playTransientFaceAnim(el.firstElementChild, 'is-new');
        }
        layer.append(el);
        this.#tileDomMap.set(tile.id, el);
        requestAnimationFrame(() => el.classList.remove('is-instant'));
      }
    }

    for (const [id, node] of this.#tileDomMap.entries()) {
      if (!liveIds.has(id)) {
        node.remove();
        this.#tileDomMap.delete(id);
      }
    }
  }

  /* ==================== 顶部遥测带、里程碑横幅与终局战绩卡 ==================== */

  #syncTelemetry() {
    const c = ARCADE_2048_COPY;
    const stats = measureBoardStats(this.#tiles);
    const totalCells = this.#boardSize * this.#boardSize;
    const emptyRatio = stats.emptyCount / Math.max(1, totalCells);
    const isDanger = emptyRatio <= DANGER_EMPTY_RATIO && !this.#gameOver;

    const shell = this.$('#board-shell');
    if (shell) {
      shell.dataset.tier = boardAuraTier(this.#maxTile);
      shell.dataset.danger = isDanger ? 'true' : 'false';
    }
    const dangerPill = this.$('#danger-pill');
    if (dangerPill) {
      dangerPill.hidden = !isDanger;
    }

    // 下一阶夜樱目标进度条
    const curEl = this.$('#goal-cur');
    const nextEl = this.$('#goal-next');
    const fillEl = this.$('#goal-fill');
    const maxVal = Math.max(2, this.#maxTile);
    const isMaxed = maxVal >= 65536;
    const nextGoal = maxVal < 4 ? 8 : maxVal * 2;
    const pct = isMaxed
      ? 100
      : maxVal < 4
        ? clamp((stats.sumAll / 8) * 100, 10, 96)
        : clamp(((stats.sumAll - maxVal) / maxVal) * 100, 6, 98);

    if (curEl) curEl.textContent = c.goalCur(formatArcadeNumber(maxVal));
    if (nextEl) {
      nextEl.textContent = isMaxed
        ? c.goalMaxed
        : c.goalNext(formatArcadeNumber(nextGoal));
    }
    if (fillEl) {
      fillEl.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
    }

    const canUndo = Boolean(this.#undoSnapshot);
    const mobileUndoBtn = this.$('#btn-mobile-undo');
    const mobileUndoLabel = this.$('#btn-mobile-undo-label');
    if (mobileUndoBtn) {
      mobileUndoBtn.disabled = !canUndo;
      mobileUndoBtn.setAttribute('aria-label', canUndo ? c.mobileUndoBtn : c.mobileUndoEmpty);
    }
    if (mobileUndoLabel) {
      mobileUndoLabel.textContent = canUndo ? c.mobileUndoBtn : c.mobileUndoEmpty;
    }

    // 连绽热度徽章
    const comboEl = this.$('#combo-badge');
    if (comboEl) {
      const showCombo = this.#comboStreak >= 2;
      comboEl.hidden = !showCombo;
      if (showCombo) {
        comboEl.textContent = c.comboBadge(this.#comboStreak);
        comboEl.classList.toggle('is-hot', this.#comboStreak >= 4);
        if (!this.#powerSave) {
          comboEl.animate?.(
            [{ transform: 'scale(0.86)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
            { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
          );
        }
      }
    }
  }

  #showMilestoneBanner(value) {
    const banner = this.$('#milestone-banner');
    const textEl = this.$('#milestone-text');
    if (!banner || !textEl) return;
    clearTimeout(this.#milestoneTimer);
    textEl.textContent = ARCADE_2048_COPY.milestoneBanner(tierDisplayName(value), formatArcadeNumber(value));
    banner.classList.add('is-visible');
    this.#milestoneTimer = setTimeout(() => {
      banner.classList.remove('is-visible');
    }, 1850);
  }

  #showMultiMergeCallout(mergeCount) {
    const pill = this.$('#callout-pill');
    if (!pill) return;
    clearTimeout(this.#calloutTimer);
    pill.textContent = ARCADE_2048_COPY.multiMergeCallout(mergeCount);
    pill.classList.add('is-visible');
    this.#calloutTimer = setTimeout(() => {
      pill.classList.remove('is-visible');
    }, 1100);
  }

  #hideTransientBanners() {
    clearTimeout(this.#milestoneTimer);
    clearTimeout(this.#calloutTimer);
    this.$('#milestone-banner')?.classList.remove('is-visible');
    this.$('#callout-pill')?.classList.remove('is-visible');
  }

  #syncGameOverOverlay() {
    const overlay = this.$('#board-overlay');
    if (!overlay) return;
    overlay.hidden = !this.#gameOver;
    if (!this.#gameOver) return;

    const c = ARCADE_2048_COPY;
    const descEl = this.$('#overlay-desc');
    const rankEl = this.$('#overlay-rank-val');
    const maxTileEl = this.$('#overlay-max-tile');
    const maxComboEl = this.$('#overlay-max-combo');
    const movesEl = this.$('#overlay-moves');

    if (descEl) {
      descEl.textContent = c.gameOverSubtitle(variantToLabel(this.#variant), formatArcadeNumber(this.#score));
    }
    if (rankEl) rankEl.textContent = c.rankTitle(this.#maxTile);
    if (maxTileEl) maxTileEl.textContent = formatArcadeNumber(this.#maxTile);
    if (maxComboEl) maxComboEl.textContent = c.recapComboValue(this.#maxCombo);
    if (movesEl) movesEl.textContent = formatArcadeNumber(this.#moves);
  }

  #toggleMute() {
    if (this.#powerSave) {
      toast.info(ARCADE_2048_COPY.powerSaveAudioLockedToast);
      return;
    }
    const nextMuted = this.#audio.toggleMuted();
    setGameMuted('2048', nextMuted);
    this.#syncAudioButton();
  }

  #togglePowerSave() {
    this.#powerSave = !this.#powerSave;
    setGamePowerSave('2048', this.#powerSave);
    this.#applyPowerSaveState({ notify: true });
  }

  #applyPowerSaveState({ notify = false } = {}) {
    const c = ARCADE_2048_COPY;
    const stageEl = this.$('#game-stage');
    if (stageEl) {
      stageEl.dataset.powerSave = this.#powerSave ? 'true' : 'false';
    }
    this.#audio.setPowerSave(this.#powerSave);
    this.#vfx?.setPowerSave(this.#powerSave);

    if (!this.#powerSave && stageEl && this.#vfx) {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.#vfx.resize(rect.width, rect.height);
        this.#refreshBoardBoxCache();
      }
      this.#vfx.start();
    } else if (this.#powerSave) {
      this.#cachedBoardBox = null;
    }

    this.#syncPowerSaveButton();
    this.#syncAudioButton();
    this.#emitState();

    if (notify) {
      toast.info(this.#powerSave ? c.powerSaveEnabledToast : c.powerSaveDisabledToast);
    }
  }

  #syncPowerSaveButton() {
    const c = ARCADE_2048_COPY;
    const btn = this.$('#btn-power-save');
    const label = this.$('#btn-power-save-label');
    if (btn) {
      const on = this.#powerSave;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('data-tip', on ? c.powerSaveOnTip : c.powerSaveOffTip);
      btn.setAttribute('aria-label', on ? c.powerSaveOnTip : c.powerSaveOffTip);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (label) {
      label.textContent = this.#powerSave ? c.powerSaveOnLabel : c.powerSaveOffLabel;
    }
  }

  #syncAudioButton() {
    const c = ARCADE_2048_COPY;
    const muted = this.#audio.muted || this.#powerSave;
    const tip = this.#powerSave ? c.audioPowerSaveTip : this.#audio.muted ? c.audioOffTip : c.audioOnTip;
    for (const id of ['#btn-audio', '#btn-mobile-audio']) {
      const btn = this.$(id);
      if (!btn) continue;
      btn.classList.toggle('is-muted', muted);
      btn.setAttribute('data-tip', tip);
      btn.setAttribute('aria-label', tip);
      btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    }
  }

  /* ==================== 键盘与指针滑动操控（绝不拦截 Escape） ==================== */

  #onKeyDown = (event) => {
    if (this.paused) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event)) return;

    const key = event.key;
    if (key === 'm' || key === 'M') {
      if (!event.repeat) {
        event.preventDefault();
        this.#toggleMute();
      }
      return;
    }

    if (key === 'p' || key === 'P') {
      if (!event.repeat) {
        event.preventDefault();
        this.#togglePowerSave();
      }
      return;
    }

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

  /* ==================== 持久化外壳模板与挂载 ==================== */

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2048_COPY;

    return html`
      <div
        class="game-stage arcade-dark-scope"
        id="game-stage"
        data-variant="${this.#variant}"
        data-power-save="${this.#powerSave ? 'true' : 'false'}"
      >
        <canvas class="stage-ambient-canvas" id="ambient-canvas" aria-hidden="true"></canvas>

        <div class="milestone-banner" id="milestone-banner" role="status" aria-live="polite">
          <span class="milestone-kicker">${c.milestoneKicker}</span>
          <span class="milestone-text" id="milestone-text"></span>
        </div>
        <div class="callout-pill" id="callout-pill" aria-hidden="true"></div>

        <header class="telemetry-bar">
          <div class="telemetry-left">
            <yukilog-segmented
              id="seg-variant"
              tone="ink"
              memory-key="arcade-2048-variant"
              value="${this.#variant}"
              aria-label="${c.variantAria}"
            ></yukilog-segmented>
          </div>

          <div class="telemetry-center">
            <div class="goal-pill" role="region" aria-label="${c.goalAria}">
              <div class="goal-head">
                <span class="goal-cur" id="goal-cur"></span>
                <span class="goal-arrow" aria-hidden="true">${c.goalArrow}</span>
                <span class="goal-next" id="goal-next"></span>
              </div>
              <div class="goal-track">
                <div class="goal-fill" id="goal-fill"></div>
              </div>
            </div>
          </div>

          <div class="telemetry-right">
            <span class="combo-badge" id="combo-badge" hidden></span>
            <span
              class="danger-pill"
              id="danger-pill"
              hidden
              data-tip="${c.dangerTip}"
              data-tip-pos="bottom"
              aria-label="${c.dangerTip}"
            >!</span>
            <yukilog-button
              id="btn-power-save"
              class="power-save-btn"
              size="sm"
              tone="secondary"
              pill
              data-tip="${this.#powerSave ? c.powerSaveOnTip : c.powerSaveOffTip}"
              data-tip-pos="bottom"
              aria-label="${this.#powerSave ? c.powerSaveOnTip : c.powerSaveOffTip}"
              aria-pressed="${this.#powerSave ? 'true' : 'false'}"
            >
              <yukilog-icon name="bolt" size="14"></yukilog-icon>
              <span id="btn-power-save-label">${this.#powerSave ? c.powerSaveOnLabel : c.powerSaveOffLabel}</span>
            </yukilog-button>
            <yukilog-button
              id="btn-audio"
              size="sm"
              tone="secondary"
              icon
              pill
              data-tip="${c.audioOnTip}"
              data-tip-pos="bottom"
              aria-label="${c.audioOnTip}"
              aria-pressed="false"
            >
              <yukilog-icon name="music" size="15"></yukilog-icon>
            </yukilog-button>
          </div>
        </header>

        <div class="board-shell" id="board-shell" data-variant="${this.#variant}" data-tier="low">
          <div class="board-flash" id="board-flash" aria-hidden="true"></div>

          <div
            class="board-inner"
            id="board-inner"
            role="application"
            aria-label="${c.boardAria(variantToLabel(this.#variant))}"
          >
            <div class="board-cells" id="board-cells"></div>
            <div class="tile-layer" id="tile-layer"></div>
          </div>

          <div class="board-overlay" id="board-overlay" hidden>
            <div class="overlay-card">
              <div class="overlay-head">
                <h3 class="overlay-title">${c.gameOverTitle}</h3>
                <p class="overlay-desc" id="overlay-desc"></p>
              </div>

              <div class="overlay-rank-pill">
                <span class="overlay-rank-label">${c.recapRankLabel}</span>
                <span id="overlay-rank-val"></span>
              </div>

              <div class="overlay-stats">
                <div class="overlay-stat">
                  <span class="overlay-stat-k">${c.recapMaxTileLabel}</span>
                  <span class="overlay-stat-v" id="overlay-max-tile">0</span>
                </div>
                <div class="overlay-stat">
                  <span class="overlay-stat-k">${c.recapMaxComboLabel}</span>
                  <span class="overlay-stat-v" id="overlay-max-combo">—</span>
                </div>
                <div class="overlay-stat">
                  <span class="overlay-stat-k">${c.recapMovesLabel}</span>
                  <span class="overlay-stat-v" id="overlay-moves">0</span>
                </div>
              </div>

              <div class="overlay-actions">
                <yukilog-button id="btn-overlay-submit" tone="primary" size="md" pill>
                  <yukilog-icon name="trophy" size="14"></yukilog-icon>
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

        <div class="mobile-thumb-dock" id="mobile-thumb-dock" role="toolbar" aria-label="${c.mobileUndoBtn}">
          <yukilog-button
            id="btn-mobile-undo"
            class="thumb-undo-btn"
            tone="primary"
            size="md"
            pill
            full
            disabled
          >
            <yukilog-icon name="undo" size="16"></yukilog-icon>
            <span id="btn-mobile-undo-label">${c.mobileUndoEmpty}</span>
          </yukilog-button>

          <div class="thumb-side-group">
            <yukilog-button
              id="btn-mobile-audio"
              size="md"
              tone="secondary"
              icon
              pill
              aria-label="${c.audioOnTip}"
              aria-pressed="false"
            >
              <yukilog-icon name="music" size="16"></yukilog-icon>
            </yukilog-button>
            <yukilog-button
              id="btn-mobile-restart"
              size="md"
              tone="secondary"
              icon
              pill
              aria-label="${c.mobileRestartLabel}"
            >
              <yukilog-icon name="refresh" size="16"></yukilog-icon>
            </yukilog-button>
          </div>
        </div>

        <canvas class="vfx-canvas" id="vfx-canvas" aria-hidden="true"></canvas>
      </div>
    `;
  }

  onRendered() {
    if (this.#controlsBound) return;
    this.#controlsBound = true;
    const opts = { signal: this.signal };
    const c = ARCADE_2048_COPY;

    // 1. 初始化双层网格与首局/存档水晶方块
    this.#applyVariantLayout();
    this.#rebuildTileLayer({ animateSpawn: !this.#restoredFromSave && !this.#powerSave });
    this.#syncTelemetry();
    this.#syncGameOverOverlay();
    this.#syncPowerSaveButton();
    this.#syncAudioButton();
    this.#emitState();

    // 2. 初始化 Canvas 2D 远景星海 + 碰撞粒子特效引擎（省电模式下零显存分配、零 rAF）
    const stageEl = this.$('#game-stage');
    const ambientCanvas = this.$('#ambient-canvas');
    const vfxCanvas = this.$('#vfx-canvas');
    if (stageEl && ambientCanvas && vfxCanvas) {
      this.#vfx = new Sakura2048Vfx(ambientCanvas, vfxCanvas);
      this.#vfx.setPowerSave(this.#powerSave);
      const syncSize = () => {
        if (this.#powerSave) return;
        const rect = stageEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.#vfx?.resize(rect.width, rect.height);
          this.#refreshBoardBoxCache();
        }
      };
      syncSize();
      if (typeof ResizeObserver === 'function') {
        this.#resizeObserver = new ResizeObserver(syncSize);
        this.#resizeObserver.observe(stageEl);
      }
      if (!this.#powerSave) {
        this.#vfx.start();
      }
    }

    // 3. 绑定 4×4 / 8×8 模式切换胶囊
    const seg = this.$('#seg-variant');
    if (seg) {
      seg.options = c.variantOptions;
      seg.value = this.#variant;
      seg.addEventListener(
        'change',
        (event) => {
          event.stopPropagation();
          const next = event.detail?.value;
          if (next) this.#switchVariant(next);
          seg.blur?.();
        },
        opts,
      );
    }

    // 4. 绑定省电模式、静音按钮、移动端单手拇指栏与终局按钮
    const powerSaveBtn = this.$('#btn-power-save');
    powerSaveBtn?.addEventListener(
      'click',
      () => {
        this.#togglePowerSave();
        powerSaveBtn.blur();
      },
      opts,
    );

    const audioBtn = this.$('#btn-audio');
    audioBtn?.addEventListener(
      'click',
      () => {
        this.#toggleMute();
        audioBtn.blur();
      },
      opts,
    );

    const mobileAudioBtn = this.$('#btn-mobile-audio');
    mobileAudioBtn?.addEventListener(
      'click',
      () => {
        this.#toggleMute();
        mobileAudioBtn.blur();
      },
      opts,
    );

    this.$('#btn-mobile-undo')?.addEventListener('click', () => this.undo(), opts);
    this.$('#btn-mobile-restart')?.addEventListener(
      'click',
      () => this.emit('arcade-request-restart'),
      opts,
    );

    this.$('#btn-overlay-restart')?.addEventListener('click', () => this.restart(), opts);
    this.$('#btn-overlay-submit')?.addEventListener(
      'click',
      () => this.emit('arcade-open-leaderboard', { focusInput: true }),
      opts,
    );

    // 5. 绑定触控与指针滑动手势
    const boardInner = this.$('#board-inner');
    if (boardInner) {
      boardInner.addEventListener(
        'pointerdown',
        (event) => {
          if (this.paused || this.#gameOver) return;
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          this.#audio.unlock();
          this.#swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
        },
        opts,
      );

      const onPointerEnd = (event) => {
        if (!this.#swipeStart || event.pointerId !== this.#swipeStart.id) return;
        const dx = event.clientX - this.#swipeStart.x;
        const dy = event.clientY - this.#swipeStart.y;
        this.#swipeStart = null;
        if (this.paused || this.#gameOver) return;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) return;
        const dir =
          Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        this.#move(dir);
      };

      window.addEventListener('pointerup', onPointerEnd, opts);
      window.addEventListener(
        'pointercancel',
        (event) => {
          if (this.#swipeStart && event.pointerId === this.#swipeStart.id) {
            this.#swipeStart = null;
          }
        },
        opts,
      );
    }
  }
}

defineElement('yukilog-game-2048', YukilogGame2048);
