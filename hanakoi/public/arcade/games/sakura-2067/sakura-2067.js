/**
 * 《夜樱 2067》星空时钟 · 流星雨 · 青春活力 Pose/舞蹈（书记摇/萝莉摇/比耶/叉腰/耍帅）· 真图灵机插件：<yukilog-game-2067>
 * - 纯无限纸带单模式：支持官方计榜《6/7 漫游》与「图灵工坊」可视化多状态图灵机；
 * - 移动采用「动态残影拖尾 + 速度线瞬移 + 落点果冻弹跳切新 Pose/舞蹈」，告别僵硬跑步；
 * - 背景支持随机流星与概率触发浪漫夜樱流星雨；
 * - 零 AI 描述性废话，工坊弹窗挂载在 `.stage-wrap` 外层彻底解决裁剪溢出，底部输出栏自适应永不截断。
 */

import { toast } from '../../../../shared/components/toast.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2067_COPY } from '../../copy/arcade-2067.js';
import { formatArcadeNumber } from '../../catalog.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getGameSaveSlot,
  setGameMuted,
  setGameSaveSlot,
  validateGameSlot,
} from '../../saves.js';
import { readSakura2067Palette, withAlpha } from '../../theme-tokens.js';
import { LyaSpriteActor2067 } from './lya-sprites.js';
import { SynthAudio2067 } from './sakura-2067-audio.js';
import {
  ALLOWED_SYMBOLS,
  HALT_STATE,
  cloneProgram,
  evaluateTapeOutput,
  getOfficialProgram,
  hashCoordDigit,
  lookupTransition,
  randomSeed32,
  validateTuringProgram,
} from './turing-engine.js';
import './workshop-modal.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2067.css', import.meta.url));

const TAU = Math.PI * 2;
const MANUAL_STEP_MS = 400;       // 手打上限：2.5 步/秒（长按空格锁此匀速，绝不抽风闪烁）
const AUTOPLAY_NORMAL_MS = 800;   // Autoplay 0.5×（1.25 步/秒）
const AUTOPLAY_FAST_MS = 200;     // 沙盒 4× 快进（5 步/秒）
const MAX_DURATION_MS = 86_400_000;
const MILESTONES = Object.freeze([67, 206, 670, 2067, 6700]);
const DPR_CAP = 1.5;
const PROGRAM_STORAGE_KEY = 'yukilog.arcade.2067.program.v1';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutQuart(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u * u;
}

function pad2(n) {
  return String(n).padStart(2, '0');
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

function loadSavedProgram() {
  try {
    const raw = globalThis.localStorage?.getItem(PROGRAM_STORAGE_KEY);
    if (!raw) return null;
    return validateTuringProgram(JSON.parse(raw));
  } catch {
    return null;
  }
}

function persistProgram(program) {
  try {
    if (!program || program.isOfficial) {
      globalThis.localStorage?.removeItem(PROGRAM_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(program));
    }
  } catch {
    // 忽略无痕限制
  }
}

function tileStyleForSymbol(sym, isActive, p) {
  const { tape, whiteCh } = p;
  if (sym === '6') {
    const s = tape.s6;
    return {
      side: withAlpha(isActive ? s.sideA : s.sideI, isActive ? 0.78 : 0.48),
      topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.94 : 0.58),
      topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.86 : 0.48),
      edge: withAlpha(isActive ? whiteCh : s.edgeI, isActive ? 0.92 : 0.58),
      refl: withAlpha(s.refl, isActive ? 0.24 : 0.1),
      text: isActive ? tape.ink : withAlpha(tape.textLightCh, 0.95),
    };
  }
  if (sym === '7') {
    const s = tape.s7;
    return {
      side: withAlpha(isActive ? s.sideA : s.sideI, isActive ? 0.78 : 0.48),
      topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.94 : 0.56),
      topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.86 : 0.46),
      edge: withAlpha(isActive ? whiteCh : s.edgeI, isActive ? 0.92 : 0.56),
      refl: withAlpha(s.refl, isActive ? 0.24 : 0.1),
      text: isActive ? tape.ink : withAlpha(tape.textLightCh, 0.95),
    };
  }
  if (sym === '*') {
    const s = tape.star;
    return {
      side: withAlpha(s.side, 0.6),
      topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.94 : 0.64),
      topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.86 : 0.5),
      edge: withAlpha(s.edge, 0.78),
      refl: withAlpha(s.refl, 0.16),
      text: tape.inkWarm,
    };
  }
  if (sym === '#') {
    const s = tape.hash;
    return {
      side: withAlpha(s.side, 0.56),
      topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.92 : 0.58),
      topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.84 : 0.46),
      edge: withAlpha(s.edge, 0.7),
      refl: withAlpha(s.topI, 0.15),
      text: isActive ? tape.ink : s.text,
    };
  }
  if (sym === 'X') {
    const s = tape.x;
    return {
      side: withAlpha(s.side, 0.56),
      topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.92 : 0.58),
      topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.84 : 0.46),
      edge: withAlpha(s.edge, 0.7),
      refl: withAlpha(s.topI, 0.15),
      text: isActive ? tape.inkTeal : s.text,
    };
  }
  const s = tape.blank;
  return {
    side: withAlpha(isActive ? s.sideA : s.sideI, isActive ? 0.52 : 0.42),
    topA: withAlpha(isActive ? s.topA : s.topI, isActive ? 0.42 : 0.28),
    topB: withAlpha(isActive ? s.botA : s.botI, isActive ? 0.34 : 0.22),
    edge: withAlpha(isActive ? s.edgeA : s.edgeI, isActive ? 0.72 : 0.24),
    refl: withAlpha(s.refl, 0.06),
    text: withAlpha(s.text, 0.42),
  };
}

export class YukilogGame2067 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];

  #shellMounted = false;
  #palette = null;
  #paused = false;
  #transitionPaused = false;
  #workshopOpen = false;
  #docHidden = false;

  // 图灵机状态
  #program = getOfficialProgram();
  #seed = randomSeed32();
  #cells = new Map();
  #pos = 0;
  #facing = 1;
  #tmState = 'q0';
  #halted = false;
  #haltReason = '';
  #steps = 0;
  #maxDistance = 0;
  #sixCount = 0;
  #sevenCount = 0;
  #autoSteps = 0;
  #durationMs = 0;
  #lastActivityAt = 0;
  #unlockedMilestones = new Set();

  // 手打限速、长按、Autoplay 与 4× 快进
  #spaceHeld = false;
  #lastManualStepAt = 0;
  #manualBufferUntil = 0;
  #autoplay = false;
  #fastForward = false;
  #autoAccumMs = 0;

  // 地图编辑开关
  #editMap = false;
  #hoverCoord = null;

  // 角色残影冲刺 + 活力 Pose/舞蹈 + 哈基米跟随
  #actor = new LyaSpriteActor2067();
  #audio = new SynthAudio2067();
  #dash = null; // { fromPos, toPos, dir, elapsed, duration, switchedPose }
  #visualPos = 0;
  #cameraPos = 0;
  #catPos = -1.25;
  #catFacing = 1;
  #catIsMoving = false;

  // 翻砖、粒子、流星与流星雨
  #tileFlips = new Map();
  #sparks = [];
  #petals = [];
  #twinkleStars = [];
  #meteors = [];
  #nextMeteorIn = 1.6;
  #showerRemaining = 0;
  #showerSpawnTimer = 0;
  #nextShowerCheck = 16;

  // 固定轻语与天空时钟
  #whisperText = '';
  #whisperRemaining = 0;
  #whisperHighlight = false;
  #petLyaIdx = 0;
  #petCatIdx = 0;
  #sleepyWhisperShown = false;
  #lastClockSec = -1;

  // 画布与循环
  #canvas = null;
  #ctx = null;
  #bgCanvas = null;
  #width = 0;
  #height = 0;
  #dpr = 1;
  #rafId = 0;
  #lastFrameAt = 0;
  #resizeObserver = null;
  #saveTimer = 0;
  #keycapTimer = 0;
  #lastLayout = null;

  get paused() {
    return this.#paused;
  }

  set paused(val) {
    const next = Boolean(val);
    if (next === this.#paused) return;
    this.#paused = next;
    if (next) this.#spaceHeld = false;
    this.#syncLoopState();
  }

  onConnect() {
    this.#audio.setMuted(getGameMuted('2067'));
    this.#docHidden = Boolean(document.hidden);

    const savedCustom = loadSavedProgram();
    if (savedCustom && !savedCustom.isOfficial) {
      this.#program = savedCustom;
      this.#resetRunState({ clearSave: false, announce: false });
    } else {
      this.#program = getOfficialProgram();
      const saved = getGameSaveSlot('2067', 'infinite');
      if (saved) {
        this.#hydrateOfficialSlot(saved);
      } else {
        this.#resetRunState({ clearSave: false, announce: true });
      }
    }

    this.#initAmbientPools();

    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    window.addEventListener('keyup', this.#onKeyUp, { signal: this.signal });
    window.addEventListener('blur', this.#onWindowBlur, { signal: this.signal });
    document.addEventListener('visibilitychange', this.#onVisibilityChange, { signal: this.signal });
    window.addEventListener('yukilog:transition-state', this.#onTransitionState, { signal: this.signal });
  }

  onDisconnect() {
    this.#flushSaveNow();
    clearTimeout(this.#saveTimer);
    clearTimeout(this.#keycapTimer);
    this.#saveTimer = 0;
    this.#keycapTimer = 0;
    this.#spaceHeld = false;
    this.#stopLoop();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
  }

  /* ==================== 插件标准契约 ==================== */

  restart() {
    this.#setAutoplay(false, { silent: true });
    this.#resetRunState({ clearSave: this.#program.isOfficial, announce: true });
    this.#emitState();
    this.#syncAllChrome();
  }

  getState() {
    const c = ARCADE_2067_COPY;
    const isOfficial = this.#program.isOfficial;
    const metrics = isOfficial
      ? [
          { key: 'steps', label: c.hudSteps, value: formatArcadeNumber(this.#steps), tone: 'primary' },
          { key: 'maxDist', label: c.hudMaxDist, value: formatArcadeNumber(this.#maxDistance), tone: 'secondary' },
          { key: 'coord', label: c.hudCoord, value: this.#pos >= 0 ? `+${this.#pos}` : `${this.#pos}`, tone: 'default' },
        ]
      : [
          { key: 'steps', label: c.hudSteps, value: formatArcadeNumber(this.#steps), tone: 'primary' },
          { key: 'state', label: c.hudState, value: this.#halted ? HALT_STATE : this.#tmState, tone: this.#halted ? 'warn' : 'secondary' },
          { key: 'coord', label: c.hudCoord, value: this.#pos >= 0 ? `+${this.#pos}` : `${this.#pos}`, tone: 'default' },
        ];

    return {
      score: isOfficial ? this.#steps : 0,
      canSubmit: isOfficial && this.#steps > 0,
      canUndo: false,
      variant: 'infinite',
      variantLabel: isOfficial ? c.variantLabel : c.workshop.sandboxTag,
      durationMs: Math.min(MAX_DURATION_MS, Math.round(this.#durationMs)),
      meta: {
        flips: this.#steps,
        maxDistance: this.#maxDistance,
        sixCount: this.#sixCount,
        sevenCount: this.#sevenCount,
        autoSteps: this.#autoSteps,
        sandbox: !isOfficial,
      },
      metrics,
    };
  }

  exportSave() {
    if (!this.#program.isOfficial || this.#steps <= 0) return null;
    const overrides = {};
    for (const [k, v] of this.#cells.entries()) {
      const num = v === '6' ? 6 : v === '7' ? 7 : 0;
      if (num) overrides[String(k)] = num;
    }
    return {
      variant: 'infinite',
      steps: this.#steps,
      pos: this.#pos,
      facing: this.#facing,
      maxDistance: this.#maxDistance,
      sixCount: this.#sixCount,
      sevenCount: this.#sevenCount,
      autoSteps: this.#autoSteps,
      durationMs: Math.min(MAX_DURATION_MS, Math.round(this.#durationMs)),
      seed: this.#seed,
      overrides,
      milestones: [...this.#unlockedMilestones],
    };
  }

  importSave(rawSlot) {
    const clean = validateGameSlot('2067', rawSlot);
    if (!clean) return false;
    this.#setAutoplay(false, { silent: true });
    this.#program = getOfficialProgram();
    persistProgram(this.#program);
    this.#editMap = false;
    this.#fastForward = false;
    this.#hydrateOfficialSlot(clean);
    setGameSaveSlot('2067', 'infinite', clean);
    this.#emitState();
    this.#syncAllChrome();
    return true;
  }

  /* ==================== 纸带与图灵机步进 ==================== */

  #getCellSymbol(coord) {
    if (this.#cells.has(coord)) return this.#cells.get(coord);
    if (this.#program.tapeMode === 'random67') return hashCoordDigit(this.#seed, coord);
    return this.#program.defaultBlank || '_';
  }

  #setCellSymbol(coord, sym) {
    if (this.#program.tapeMode === 'random67') {
      if (sym === hashCoordDigit(this.#seed, coord)) this.#cells.delete(coord);
      else this.#cells.set(coord, sym);
      return;
    }
    const blank = this.#program.defaultBlank || '_';
    if (sym === blank) this.#cells.delete(coord);
    else this.#cells.set(coord, sym);
  }

  #resetRunState({ clearSave = false, announce = false } = {}) {
    if (clearSave && this.#program.isOfficial) {
      clearGameSaveSlot('2067', 'infinite');
    }
    this.#seed = randomSeed32();
    this.#cells.clear();
    if (this.#program.tapeMode === 'custom' && this.#program.inputTape) {
      for (let i = 0; i < this.#program.inputTape.length; i += 1) {
        this.#setCellSymbol(i, this.#program.inputTape[i]);
      }
    }
    this.#pos = this.#program.startPos || 0;
    this.#facing = 1;
    this.#tmState = this.#program.initialState || 'q0';
    this.#halted = false;
    this.#haltReason = '';
    this.#steps = 0;
    this.#maxDistance = Math.abs(this.#pos);
    this.#sixCount = 0;
    this.#sevenCount = 0;
    this.#autoSteps = 0;
    this.#durationMs = 0;
    this.#lastActivityAt = 0;
    this.#unlockedMilestones.clear();
    this.#dash = null;
    this.#visualPos = this.#pos;
    this.#cameraPos = this.#pos;
    this.#catPos = this.#pos - 1.25;
    this.#catFacing = 1;
    this.#catIsMoving = false;
    this.#tileFlips.clear();
    this.#sparks.length = 0;
    this.#sleepyWhisperShown = false;
    this.#actor.setFacing(1);
    this.#actor.wakeUp();
    if (announce) {
      this.#showWhisper(ARCADE_2067_COPY.bubbles.greet, 3.8);
    } else {
      this.#hideWhisper();
    }
  }

  #hydrateOfficialSlot(slot) {
    this.#program = getOfficialProgram();
    this.#seed = slot.seed >>> 0;
    this.#cells.clear();
    if (slot.overrides && typeof slot.overrides === 'object') {
      for (const [k, v] of Object.entries(slot.overrides)) {
        const coord = Number(k);
        if (Number.isInteger(coord) && (v === 6 || v === 7)) {
          this.#cells.set(coord, String(v));
        }
      }
    }
    this.#pos = slot.pos;
    this.#facing = slot.facing === -1 ? -1 : 1;
    this.#tmState = 'q0';
    this.#halted = false;
    this.#haltReason = '';
    this.#steps = slot.steps;
    this.#maxDistance = slot.maxDistance;
    this.#sixCount = slot.sixCount;
    this.#sevenCount = slot.sevenCount;
    this.#autoSteps = slot.autoSteps || 0;
    this.#durationMs = slot.durationMs || 0;
    this.#lastActivityAt = 0;
    this.#unlockedMilestones = new Set(slot.milestones || []);
    this.#dash = null;
    this.#visualPos = this.#pos;
    this.#cameraPos = this.#pos;
    this.#catPos = this.#pos - this.#facing * 1.25;
    this.#catFacing = this.#facing;
    this.#tileFlips.clear();
    this.#sparks.length = 0;
    this.#actor.setFacing(this.#facing);
    this.#actor.wakeUp();
    this.#hideWhisper();
  }

  #applyProgram(nextProgram) {
    const clean = validateTuringProgram(nextProgram);
    if (!clean) return;
    this.#flushSaveNow();
    this.#setAutoplay(false, { silent: true });
    this.#program = clean;
    persistProgram(clean);
    if (clean.isOfficial) {
      this.#fastForward = false;
      this.#editMap = false;
      const saved = getGameSaveSlot('2067', 'infinite');
      if (saved) this.#hydrateOfficialSlot(saved);
      else this.#resetRunState({ clearSave: false, announce: false });
      toast.info(ARCADE_2067_COPY.workshop.appliedOfficialToast);
    } else {
      this.#resetRunState({ clearSave: false, announce: false });
      toast.success(ARCADE_2067_COPY.workshop.appliedSandboxToast(clean.name));
    }
    this.#emitState();
    this.#syncAllChrome();
  }

  #ensureEditableSandbox() {
    if (!this.#program.isOfficial) return;
    this.#flushSaveNow();
    const copy = cloneProgram(this.#program);
    copy.id = 'custom';
    copy.isOfficial = false;
    copy.name = `${copy.name} · 编辑`;
    copy.outputMode = 'tape';
    this.#program = copy;
    persistProgram(copy);
    toast.info(ARCADE_2067_COPY.editMapSwitchedToast);
    this.#emitState();
  }

  #toggleEditMap() {
    if (!this.#editMap) {
      this.#setAutoplay(false, { silent: true });
      this.#ensureEditableSandbox();
      this.#editMap = true;
    } else {
      this.#editMap = false;
    }
    this.#audio.playToggle(this.#editMap);
    this.#syncAllChrome();
  }

  #cycleTileAt(coord) {
    const cur = this.#getCellSymbol(coord);
    const nextSym = ALLOWED_SYMBOLS[(ALLOWED_SYMBOLS.indexOf(cur) + 1) % ALLOWED_SYMBOLS.length];
    this.#setCellSymbol(coord, nextSym);
    this.#tileFlips.set(coord, { progress: 0, oldSym: cur, newSym: nextSym });
    this.#audio.playTileEdit();
    this.#spawnStepSparks(coord, nextSym === '6' ? 'sakura' : nextSym === '7' ? 'ice' : 'gold', 5);
    if (this.#halted) {
      this.#halted = false;
      this.#haltReason = '';
      this.#tmState = this.#program.initialState || 'q0';
    }
    this.#emitState();
    this.#syncAllChrome();
  }

  #setAutoplay(next, { silent = false } = {}) {
    const enabled = Boolean(next);
    if (enabled === this.#autoplay) return;
    if (enabled) {
      this.#editMap = false;
      if (this.#halted) this.#resetRunState({ clearSave: false, announce: false });
    }
    this.#autoplay = enabled;
    this.#autoAccumMs = enabled ? this.#currentAutoIntervalMs() * 0.72 : 0;
    if (!silent) {
      this.#audio.playToggle(enabled);
      this.#showWhisper(
        enabled ? ARCADE_2067_COPY.bubbles.autoplayOn : ARCADE_2067_COPY.bubbles.autoplayOff,
        3.2,
      );
    }
    this.#syncAllChrome();
  }

  #toggleFastForward() {
    if (this.#program.isOfficial) return;
    this.#fastForward = !this.#fastForward;
    this.#audio.playToggle(this.#fastForward);
    if (this.#fastForward && !this.#autoplay) {
      this.#setAutoplay(true, { silent: true });
    }
    this.#syncAllChrome();
  }

  #toggleMute() {
    const muted = this.#audio.toggleMuted();
    setGameMuted('2067', muted);
    this.#syncToolbar();
  }

  #currentAutoIntervalMs() {
    return !this.#program.isOfficial && this.#fastForward ? AUTOPLAY_FAST_MS : AUTOPLAY_NORMAL_MS;
  }

  #canStepNow() {
    return !this.#paused && !this.#transitionPaused && !this.#workshopOpen && !this.#editMap;
  }

  #tryManualStep(now = performance.now()) {
    if (!this.#canStepNow()) return false;
    if (this.#halted) {
      this.#resetRunState({ clearSave: false, announce: false });
      this.#emitState();
      this.#syncAllChrome();
      this.#lastManualStepAt = now;
      return true;
    }
    if (now - this.#lastManualStepAt < MANUAL_STEP_MS) {
      if (MANUAL_STEP_MS - (now - this.#lastManualStepAt) <= 110) {
        this.#manualBufferUntil = now + 130;
      }
      return false;
    }
    this.#lastManualStepAt = now;
    this.#manualBufferUntil = 0;
    if (this.#autoplay) this.#autoAccumMs = 0;
    this.#performStep({ isAuto: false });
    return true;
  }

  #performStep({ isAuto = false } = {}) {
    if (this.#halted || !this.#canStepNow()) return;

    if (this.#dash) {
      this.#visualPos = this.#dash.toPos;
      if (!this.#dash.switchedPose) this.#actor.switchToNextPose();
      this.#dash = null;
    }

    if (this.#actor.mood === 'sleepy') {
      this.#sleepyWhisperShown = false;
      this.#actor.wakeUp();
      this.#showWhisper(ARCADE_2067_COPY.bubbles.wake, 2.8);
    }

    const fromPos = this.#pos;
    const sym = this.#getCellSymbol(fromPos);
    const rule = lookupTransition(this.#program, this.#tmState, sym);

    if (!rule) {
      this.#halted = true;
      this.#haltReason = 'no_rule';
      this.#setAutoplay(false, { silent: true });
      this.#actor.triggerCelebrate('shy');
      this.#showWhisper(ARCADE_2067_COPY.bubbles.haltedNoRule(this.#tmState, sym), 5.0);
      this.#emitState();
      this.#syncAllChrome();
      return;
    }

    const now = performance.now();
    if (this.#lastActivityAt > 0) {
      const gap = Math.min(2500, Math.max(40, now - this.#lastActivityAt));
      this.#durationMs = Math.min(MAX_DURATION_MS, this.#durationMs + gap);
    } else {
      this.#durationMs = Math.min(MAX_DURATION_MS, this.#durationMs + MANUAL_STEP_MS);
    }
    this.#lastActivityAt = now;

    if (rule.write !== sym) {
      this.#setCellSymbol(fromPos, rule.write);
      this.#tileFlips.set(fromPos, { progress: 0, oldSym: sym, newSym: rule.write });
    }

    const delta = rule.dir === 'R' ? rule.stride : rule.dir === 'L' ? -rule.stride : 0;
    const dir = delta > 0 ? 1 : delta < 0 ? -1 : this.#facing;
    const stride = Math.abs(delta);
    const toPos = fromPos + delta;

    this.#pos = toPos;
    this.#facing = dir;
    this.#tmState = rule.nextState;
    this.#steps += 1;
    this.#maxDistance = Math.max(this.#maxDistance, Math.abs(toPos));
    if (sym === '6') this.#sixCount += 1;
    else if (sym === '7') this.#sevenCount += 1;
    if (isAuto) this.#autoSteps += 1;

    // 启动残影速度线瞬移，落地瞬间切新活力 Pose / 舞蹈！
    const fast = isAuto && !this.#program.isOfficial && this.#fastForward;
    if (stride > 0) {
      this.#dash = {
        fromPos,
        toPos,
        dir,
        elapsed: 0,
        duration: fast ? 110 : 185,
        switchedPose: false,
      };
      this.#actor.setFacing(dir);
    } else {
      this.#actor.switchToNextPose();
    }

    this.#audio.playStep(sym, { isAuto, fast });
    this.#spawnStepSparks(fromPos, sym === '6' ? 'sakura' : sym === '7' ? 'ice' : 'gold', fast ? 4 : 8);
    this.#pulseKeycap();

    if (this.#tmState === HALT_STATE) {
      this.#halted = true;
      this.#haltReason = 'halt';
      this.#setAutoplay(false, { silent: true });
      const out = evaluateTapeOutput(this.#program, this.#cells);
      const mapped = out.matchedMapping;
      this.#audio.playMilestone();
      this.#actor.triggerCelebrate(mapped?.expr || 'happy');
      this.#spawnStepSparks(toPos, 'gold', 16);
      this.#triggerMeteorShower({ quiet: true });
      this.#showWhisper(
        mapped?.text || ARCADE_2067_COPY.bubbles.haltedDefault(this.#steps),
        0,
        { highlight: true },
      );
    } else if (
      this.#program.isOfficial &&
      MILESTONES.includes(this.#steps) &&
      !this.#unlockedMilestones.has(this.#steps)
    ) {
      this.#unlockedMilestones.add(this.#steps);
      this.#audio.playMilestone();
      this.#actor.triggerCelebrate('happy');
      this.#spawnStepSparks(toPos, 'gold', 16);
      this.#triggerMeteorShower({ quiet: true });
      this.#showWhisper(ARCADE_2067_COPY.bubbles.milestones[this.#steps], 5.2, { highlight: true });
    }

    this.#emitState();
    this.#syncAllChrome();
    if (this.#program.isOfficial) this.#scheduleSave();
  }

  #showWhisper(text, duration = 4.2, { highlight = false } = {}) {
    if (!text) return;
    this.#whisperText = text;
    this.#whisperRemaining = duration;
    this.#whisperHighlight = highlight;
    const el = this.$('#fixed-whisper');
    if (el) {
      el.textContent = text;
      el.classList.add('is-visible');
      el.classList.toggle('is-highlight', highlight);
    }
  }

  #hideWhisper() {
    this.#whisperRemaining = 0;
    const el = this.$('#fixed-whisper');
    if (el) el.classList.remove('is-visible', 'is-highlight');
  }

  #pulseKeycap() {
    const keycap = this.$('#btn-space-key');
    if (!keycap) return;
    keycap.classList.add('is-pressed');
    clearTimeout(this.#keycapTimer);
    this.#keycapTimer = setTimeout(() => {
      if (!this.#spaceHeld) keycap.classList.remove('is-pressed');
    }, 130);
  }

  #scheduleSave() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = 0;
      this.#flushSaveNow();
    }, 300);
  }

  #flushSaveNow() {
    const snap = this.exportSave();
    if (snap) setGameSaveSlot('2067', 'infinite', snap);
  }

  #emitState() {
    this.emit('arcade-state', this.getState());
  }

  /* ==================== 流星 & 概率流星雨系统 ==================== */

  #spawnMeteor(isShower = false) {
    if (!this.#width || !this.#height || this.#meteors.length >= 22) return;
    const horizonY = this.#height * 0.62;
    const fromRight = Math.random() < 0.72;
    const startX = fromRight
      ? this.#width * (0.28 + Math.random() * 0.76)
      : this.#width * (0.04 + Math.random() * 0.62);
    const startY = this.#height * (0.02 + Math.random() * 0.3);
    const angle = fromRight
      ? Math.PI * (0.68 + Math.random() * 0.14) // 右上向左下优雅斜划
      : Math.PI * (0.18 + Math.random() * 0.14);
    const speed = (isShower ? 480 : 420) + Math.random() * 340;
    const tones = this.#getPalette().meteorTones;
    this.#meteors.push({
      x: startX,
      y: startY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      length: (isShower ? 95 : 85) + Math.random() * 95,
      width: isShower ? 1.5 + Math.random() * 1.4 : 1.7 + Math.random() * 1.1,
      life: 0,
      maxLife: 0.65 + Math.random() * 0.55,
      maxY: horizonY - 6,
      color: tones[Math.floor(Math.random() * tones.length)],
    });
  }

  #triggerMeteorShower({ quiet = false } = {}) {
    this.#showerRemaining = 6.5;
    this.#showerSpawnTimer = 0.05;
    for (let i = 0; i < 4; i += 1) this.#spawnMeteor(true);
    if (!quiet && this.#whisperRemaining <= 0) {
      this.#showWhisper(ARCADE_2067_COPY.bubbles.meteorShower, 3.8, { highlight: true });
    }
  }

  /* ==================== 输入与弹窗事件 ==================== */

  #openWorkshop() {
    this.#spaceHeld = false;
    this.#setAutoplay(false, { silent: true });
    const modal = this.$('#workshop-modal');
    if (!modal) return;
    this.#workshopOpen = true;
    modal.openWithProgram(this.#program);
    this.#syncLoopState();
  }

  #onKeyDown = (event) => {
    if (!this.isConnected || this.#paused || this.#transitionPaused || this.#workshopOpen) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event)) return;

    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      this.#spaceHeld = true;
      this.$('#btn-space-key')?.classList.add('is-pressed');
      this.#tryManualStep(performance.now());
      return;
    }

    if (event.repeat) return;
    const lower = event.key.toLowerCase();
    if (lower === 'a') {
      event.preventDefault();
      this.#setAutoplay(!this.#autoplay);
    } else if (lower === 'm') {
      event.preventDefault();
      this.#toggleMute();
    }
  };

  #onKeyUp = (event) => {
    if (event.code === 'Space' || event.key === ' ') {
      this.#spaceHeld = false;
      this.$('#btn-space-key')?.classList.remove('is-pressed');
    }
  };

  #onWindowBlur = () => {
    this.#spaceHeld = false;
    this.$('#btn-space-key')?.classList.remove('is-pressed');
  };

  #onVisibilityChange = () => {
    this.#docHidden = Boolean(document.hidden);
    if (this.#docHidden) {
      this.#spaceHeld = false;
      this.#flushSaveNow();
    }
    this.#syncLoopState();
  };

  #onTransitionState = (event) => {
    this.#transitionPaused = Boolean(event.detail?.active);
    this.#syncLoopState();
  };

  #onStagePointerMove = (event) => {
    if (!this.#canvas || !this.#lastLayout) return;
    if (!this.#editMap) {
      this.#hoverCoord = null;
      return;
    }
    const rect = this.#canvas.getBoundingClientRect();
    const cx = event.clientX - rect.left;
    const cy = event.clientY - rect.top;
    const { tapeY, tileH, tileStep, centerX } = this.#lastLayout;
    if (Math.abs(cy - tapeY) <= tileH * 1.15) {
      this.#hoverCoord = Math.round(this.#cameraPos + (cx - centerX) / tileStep);
    } else {
      this.#hoverCoord = null;
    }
  };

  #onStagePointerLeave = () => {
    this.#hoverCoord = null;
  };

  #onStageClick = (event) => {
    if (this.#paused || this.#transitionPaused || this.#workshopOpen || !this.#canvas) return;
    const rect = this.#canvas.getBoundingClientRect();
    const cx = event.clientX - rect.left;
    const cy = event.clientY - rect.top;

    if (this.#editMap && this.#lastLayout) {
      const { tapeY, tileH, tileStep, centerX } = this.#lastLayout;
      if (Math.abs(cy - tapeY) <= tileH * 1.25) {
        this.#cycleTileAt(Math.round(this.#cameraPos + (cx - centerX) / tileStep));
      }
      return;
    }

    if (this.#lastLayout) {
      const { lyaX, lyaY, lyaSize, catX, catY, catSize } = this.#lastLayout;
      const catHit = this.#actor.getCatHitBounds(catX, catY, catSize);
      if (cx >= catHit.left && cx <= catHit.right && cy >= catHit.top && cy <= catHit.bottom) {
        const { superPet } = this.#actor.triggerCatPet();
        this.#audio.playCatMeow(superPet);
        this.#spawnPointSparks(catX, catY - catSize * 0.5, superPet ? 'gold' : 'sakura', superPet ? 14 : 8);
        if (superPet) {
          this.#showWhisper(ARCADE_2067_COPY.bubbles.petCatSuper, 4.0, { highlight: true });
        } else {
          const lines = ARCADE_2067_COPY.bubbles.petCatLines;
          this.#showWhisper(lines[this.#petCatIdx % lines.length], 3.4);
          this.#petCatIdx += 1;
        }
        return;
      }

      const lyaHit = this.#actor.getLyaHitBounds(lyaX, lyaY, lyaSize);
      if (cx >= lyaHit.left && cx <= lyaHit.right && cy >= lyaHit.top && cy <= lyaHit.bottom) {
        this.#actor.triggerLyaPet();
        this.#audio.playPet();
        const lines = ARCADE_2067_COPY.bubbles.petLyaLines;
        this.#showWhisper(lines[this.#petLyaIdx % lines.length], 3.6);
        this.#petLyaIdx += 1;
        this.#spawnPointSparks(lyaX, lyaY - lyaSize * 0.72, 'sakura', 10);
        return;
      }
    }

    this.#tryManualStep(performance.now());
  };

  /* ==================== 渲染循环与离屏夜空 ==================== */

  #syncLoopState() {
    const shouldRun =
      this.isConnected && !this.#paused && !this.#transitionPaused && !this.#workshopOpen && !this.#docHidden;
    if (shouldRun) {
      if (!this.#rafId) {
        this.#lastFrameAt = performance.now();
        this.#rafId = requestAnimationFrame(this.#tick);
      }
    } else {
      this.#stopLoop();
    }
  }

  #stopLoop() {
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
  }

  #updateSkyClock() {
    const now = new Date();
    const sec = now.getSeconds();
    if (sec === this.#lastClockSec) return;
    this.#lastClockSec = sec;

    const hmEl = this.$('#clock-hm');
    const secEl = this.$('#clock-sec');
    const dateEl = this.$('#clock-date');
    if (hmEl) hmEl.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    if (secEl) secEl.textContent = `:${pad2(sec)}`;
    if (dateEl) {
      const wd = ARCADE_2067_COPY.weekdays[now.getDay()] || '';
      dateEl.textContent = `${now.getFullYear()}.${pad2(now.getMonth() + 1)}.${pad2(now.getDate())} · ${wd}`;
    }
  }

  #getPalette() {
    if (!this.#palette) {
      this.#palette = readSakura2067Palette(this.#canvas || this);
    }
    return this.#palette;
  }

  #initAmbientPools() {
    const tones = this.#getPalette().twinkleTones;
    this.#twinkleStars = Array.from({ length: 36 }, () => ({
      nx: Math.random(),
      ny: 0.04 + Math.random() * 0.56,
      r: 0.9 + Math.random() * 1.6,
      phase: Math.random() * TAU,
      speed: 1.0 + Math.random() * 1.8,
      tint: Math.random() < 0.35 ? tones[0] : Math.random() < 0.65 ? tones[1] : tones[2],
    }));

    this.#petals = Array.from({ length: 14 }, () => ({
      nx: Math.random(),
      ny: Math.random() * 0.85,
      vx: -0.008 - Math.random() * 0.011,
      vy: 0.013 + Math.random() * 0.016,
      rot: Math.random() * TAU,
      vrot: (Math.random() - 0.5) * 1.5,
      size: 4.5 + Math.random() * 4.2,
      alpha: 0.32 + Math.random() * 0.38,
    }));
  }

  #resizeCanvas() {
    if (!this.#canvas) return;
    const rect = this.#canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    if (w === this.#width && h === this.#height && dpr === this.#dpr) return;

    this.#width = w;
    this.#height = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#bakeNightSkyBackdrop(w, h, dpr);

    // 仅在窗口尺寸变化时更新小恋头顶对话框与纸带下方指针的静态定位基准（零逐帧 DOM 写入，绝不抖动）
    const layout = this.#computeLayout();
    const wrap = this.$('.stage-wrap');
    if (wrap) {
      const lyaFootY = layout.tapeY - layout.tileH * 0.5 + 2;
      const bubbleBottom = Math.round(layout.h - (lyaFootY - layout.lyaSize * 0.92 - 14));
      const headPtrTop = Math.round(layout.tapeY + layout.tileH * 0.5 + 32);
      wrap.style.setProperty('--yk-2067-bubble-bottom', `${bubbleBottom}px`);
      wrap.style.setProperty('--yk-2067-head-top', `${headPtrTop}px`);
    }
  }

  #bakeNightSkyBackdrop(w, h, dpr) {
    this.#palette = readSakura2067Palette(this.#canvas || this);
    const p = this.#palette;
    const off = document.createElement('canvas');
    off.width = Math.round(w * dpr);
    off.height = Math.round(h * dpr);
    const g = off.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);

    const horizonY = Math.round(h * 0.58);

    const skyGrad = g.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, p.sky[0]);
    skyGrad.addColorStop(0.5, p.sky[1]);
    skyGrad.addColorStop(0.86, p.sky[2]);
    skyGrad.addColorStop(1, p.sky[3]);
    g.fillStyle = skyGrad;
    g.fillRect(0, 0, w, horizonY);

    g.save();
    g.translate(w * 0.5, horizonY * 0.45);
    g.rotate(-0.32);
    const milky = g.createRadialGradient(0, 0, 12, 0, 0, Math.max(w, h) * 0.48);
    milky.addColorStop(0, withAlpha(p.milkyCoreCh, 0.22));
    milky.addColorStop(0.45, withAlpha(p.milkyMidCh, 0.14));
    milky.addColorStop(1, withAlpha(p.milkyEdgeCh, 0));
    g.fillStyle = milky;
    g.scale(1.85, 0.42);
    g.beginPath();
    g.arc(0, 0, Math.max(w, h) * 0.42, 0, TAU);
    g.fill();
    g.restore();

    const sakuraMist = g.createRadialGradient(w * 0.74, horizonY * 0.34, 10, w * 0.74, horizonY * 0.34, w * 0.32);
    sakuraMist.addColorStop(0, withAlpha(p.sakuraMistCh, 0.14));
    sakuraMist.addColorStop(1, withAlpha(p.sakuraMistCh, 0));
    g.fillStyle = sakuraMist;
    g.fillRect(0, 0, w, horizonY);

    let rng = 20671337;
    const nextRand = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };
    for (let i = 0; i < 120; i += 1) {
      const sx = nextRand() * w;
      const sy = nextRand() * (horizonY - 18);
      const sr = 0.5 + nextRand() * 1.15;
      const sa = 0.2 + nextRand() * 0.55;
      g.fillStyle = withAlpha(i % 5 === 0 ? p.starPinkCh : p.starBlueCh, sa);
      g.beginPath();
      g.arc(sx, sy, sr, 0, TAU);
      g.fill();
    }

    g.fillStyle = withAlpha(p.cloudCh, 0.11);
    for (const [cx, rx, ry] of [
      [0.12, 130, 32],
      [0.24, 96, 24],
      [0.78, 145, 34],
      [0.9, 110, 26],
    ]) {
      g.beginPath();
      g.ellipse(w * cx, horizonY - 4, rx, ry, 0, Math.PI, TAU);
      g.fill();
    }

    const seaGrad = g.createLinearGradient(0, horizonY, 0, h);
    seaGrad.addColorStop(0, p.sea[0]);
    seaGrad.addColorStop(0.24, p.sea[1]);
    seaGrad.addColorStop(0.75, p.sea[2]);
    seaGrad.addColorStop(1, p.sea[3]);
    g.fillStyle = seaGrad;
    g.fillRect(0, horizonY, w, h - horizonY);

    const hGlow = g.createRadialGradient(w * 0.5, horizonY, 10, w * 0.5, horizonY, w * 0.44);
    hGlow.addColorStop(0, withAlpha(p.horizonCoreCh, 0.34));
    hGlow.addColorStop(0.5, withAlpha(p.horizonGlowCh, 0.11));
    hGlow.addColorStop(1, withAlpha(p.horizonGlowCh, 0));
    g.fillStyle = hGlow;
    g.fillRect(0, horizonY - 24, w, 54);

    g.strokeStyle = withAlpha(p.horizonLineCh, 0.22);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, horizonY + 0.5);
    g.lineTo(w, horizonY + 0.5);
    g.stroke();

    this.#bgCanvas = off;
  }

  #spawnStepSparks(coord, tone, count) {
    if (!this.#lastLayout) return;
    const x = this.#coordToScreenX(coord, this.#lastLayout);
    const y = this.#lastLayout.tapeY - this.#lastLayout.tileH * 0.3;
    this.#spawnPointSparks(x, y, tone, count);
  }

  #spawnPointSparks(x, y, tone, count) {
    const sp = this.#getPalette().sparks;
    const colors = tone === 'sakura' ? sp.sakura : tone === 'ice' ? sp.ice : sp.gold;

    for (let i = 0; i < count; i += 1) {
      if (this.#sparks.length >= 90) this.#sparks.shift();
      const ang = -Math.PI * 0.12 - Math.random() * Math.PI * 0.76;
      const spd = 38 + Math.random() * 98;
      this.#sparks.push({
        x: x + (Math.random() - 0.5) * 20,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        life: 0,
        maxLife: 0.4 + Math.random() * 0.32,
        size: 2.2 + Math.random() * 3.0,
        color: colors[i % colors.length],
        star: i % 3 === 0,
      });
    }
  }

  #computeLayout() {
    const w = this.#width || 960;
    const h = this.#height || 540;
    const tapeY = Math.round(h * 0.62);
    const tileStep = clamp(w / 14.2, 54, 76);
    const tileW = Math.round(tileStep * 0.86);
    const tileH = Math.round(clamp(tileStep * 0.48, 26, 36));
    const lyaSize = Math.round(clamp(Math.min(tileStep * 2.15, h * 0.25), 108, 168));
    const catSize = Math.round(lyaSize * 0.45);
    return { w, h, tapeY, tileStep, tileW, tileH, lyaSize, catSize, centerX: w * 0.5 };
  }

  #coordToScreenX(coord, layout) {
    return layout.centerX + (coord - this.#cameraPos) * layout.tileStep;
  }

  #tick = (now) => {
    this.#rafId = 0;
    if (!this.isConnected || this.#paused || this.#transitionPaused || this.#workshopOpen || this.#docHidden) {
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.#lastFrameAt) / 1000));
    this.#lastFrameAt = now;

    this.#resizeCanvas();
    this.#updateSkyClock();
    this.#updateSimulation(dt, now);
    this.#renderFrame(now / 1000);

    this.#rafId = requestAnimationFrame(this.#tick);
  };

  #updateSimulation(dt, now) {
    // 1. 长按空格匀速触发（400ms）与轻触缓冲
    if (this.#canStepNow() && !this.#halted) {
      if (this.#spaceHeld && now - this.#lastManualStepAt >= MANUAL_STEP_MS) {
        this.#tryManualStep(now);
      } else if (this.#manualBufferUntil > 0 && now <= this.#manualBufferUntil && now - this.#lastManualStepAt >= MANUAL_STEP_MS) {
        this.#tryManualStep(now);
      } else if (now > this.#manualBufferUntil) {
        this.#manualBufferUntil = 0;
      }
    }

    // 2. Autoplay 节拍（0.5× = 800ms，沙盒 4× = 200ms）
    if (this.#autoplay && this.#canStepNow() && !this.#halted) {
      this.#autoAccumMs += dt * 1000;
      const interval = this.#currentAutoIntervalMs();
      if (this.#autoAccumMs >= interval) {
        this.#autoAccumMs -= interval;
        this.#performStep({ isAuto: true });
      }
    }

    // 3. 残影速度线瞬移（到位切新 Pose / 舞蹈）
    let isDashing = false;
    if (this.#dash) {
      const d = this.#dash;
      d.elapsed += dt * 1000;
      const p = clamp(d.elapsed / d.duration, 0, 1);
      this.#visualPos = lerp(d.fromPos, d.toPos, easeOutQuart(p));
      isDashing = true;
      if (p >= 0.72 && !d.switchedPose) {
        d.switchedPose = true;
        this.#actor.switchToNextPose();
      }
      if (p >= 1) {
        this.#visualPos = d.toPos;
        this.#dash = null;
        isDashing = false;
      }
    } else {
      this.#visualPos = lerp(this.#visualPos, this.#pos, Math.min(1, dt * 14));
    }

    // 4. 镜头柔和追踪
    this.#cameraPos = lerp(this.#cameraPos, this.#visualPos, Math.min(1, dt * 6.2));

    // 5. 哈基米猫猫欢快跟上
    const targetCatPos = this.#pos - this.#facing * 1.28;
    const catDiff = targetCatPos - this.#catPos;
    if (Math.abs(catDiff) > 0.06) {
      this.#catIsMoving = true;
      this.#catFacing = catDiff >= 0 ? 1 : -1;
      const move = Math.sign(catDiff) * Math.min(Math.abs(catDiff), (2.8 + Math.abs(catDiff) * 2.4) * dt);
      this.#catPos += move;
    } else {
      this.#catIsMoving = false;
      this.#catFacing = this.#facing;
    }

    // 6. 翻砖进度
    for (const [coord, anim] of this.#tileFlips.entries()) {
      anim.progress += dt * 4.5;
      if (anim.progress >= 1) this.#tileFlips.delete(coord);
    }

    // 7. 角色舞动 / 眨眼 / 休息更新
    this.#actor.update(dt, { isDashing, autoActive: this.#autoplay });
    if (this.#actor.mood === 'sleepy' && !this.#halted && !this.#sleepyWhisperShown && this.#whisperRemaining <= 0) {
      this.#sleepyWhisperShown = true;
      this.#showWhisper(ARCADE_2067_COPY.bubbles.sleepy, 4.2);
    }

    // 8. 星空流星 & 概率流星雨更新
    if (this.#showerRemaining > 0) {
      this.#showerRemaining -= dt;
      this.#showerSpawnTimer -= dt;
      if (this.#showerSpawnTimer <= 0) {
        this.#spawnMeteor(true);
        this.#showerSpawnTimer = 0.22 + Math.random() * 0.28;
      }
    } else {
      this.#nextMeteorIn -= dt;
      if (this.#nextMeteorIn <= 0) {
        this.#spawnMeteor(false);
        this.#nextMeteorIn = 2.4 + Math.random() * 4.2;
      }
      this.#nextShowerCheck -= dt;
      if (this.#nextShowerCheck <= 0) {
        this.#nextShowerCheck = 20 + Math.random() * 18;
        if (Math.random() < 0.26) {
          this.#triggerMeteorShower({ quiet: false });
        }
      }
    }

    for (let i = this.#meteors.length - 1; i >= 0; i -= 1) {
      const m = this.#meteors[i];
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.life >= m.maxLife || m.y > m.maxY) {
        this.#meteors.splice(i, 1);
      }
    }

    // 9. 樱瓣、星尘与固定轻语倒计时
    for (const p of this.#petals) {
      p.nx += p.vx * dt;
      p.ny += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.ny > 0.92 || p.nx < -0.05) {
        p.nx = Math.random() * 1.15;
        p.ny = -0.04;
      }
    }

    for (let i = this.#sparks.length - 1; i >= 0; i -= 1) {
      const s = this.#sparks[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.#sparks.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 170 * dt;
    }

    if (this.#whisperRemaining > 0) {
      this.#whisperRemaining -= dt;
      if (this.#whisperRemaining <= 0) this.#hideWhisper();
    }
  }

  #renderFrame(tSec) {
    const ctx = this.#ctx;
    if (!ctx || !this.#width || !this.#height) return;

    const layout = this.#computeLayout();
    const { w, h, tapeY, tileW, tileH, lyaSize, catSize } = layout;

    ctx.save();
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);

    if (this.#bgCanvas) ctx.drawImage(this.#bgCanvas, 0, 0, w, h);

    this.#drawTwinklesAndPetals(ctx, w, h, tSec);
    this.#drawMeteors(ctx);

    const halfCols = Math.ceil(w / (2 * layout.tileStep)) + 2;
    const centerCol = Math.round(this.#cameraPos);
    const startCoord = centerCol - halfCols;
    const endCoord = centerCol + halfCols;

    const lyaX = this.#coordToScreenX(this.#visualPos, layout);
    const groundY = tapeY - tileH * 0.42;
    const catX = this.#coordToScreenX(this.#catPos, layout);
    const catY = groundY + 2;

    // 组装残影位置队列
    let dashRender = null;
    if (this.#dash) {
      const d = this.#dash;
      const p = clamp(d.elapsed / d.duration, 0, 1);
      const trailXs = [];
      for (let i = 4; i >= 1; i -= 1) {
        const tp = Math.max(0, p - i * 0.1);
        const posAt = lerp(d.fromPos, d.toPos, easeOutQuart(tp));
        trailXs.push(this.#coordToScreenX(posAt, layout));
      }
      dashRender = { active: true, dir: d.dir, progress: p, trailXs };
    }

    // 1. 镜海倒影层
    this.#drawTapeReflections(ctx, startCoord, endCoord, layout);
    this.#actor.drawCat(ctx, catX, tapeY + tileH * 0.72, catSize, {
      facing: this.#catFacing,
      isMoving: this.#catIsMoving,
      sleepy: this.#actor.mood === 'sleepy',
      alpha: 0.2,
      isReflection: true,
    });
    this.#actor.drawLya(ctx, lyaX, tapeY + tileH * 0.72, lyaSize, {
      alpha: 0.22,
      isReflection: true,
    });

    // 2. 无限水晶纸带
    this.#drawTuringTape(ctx, startCoord, endCoord, layout);

    // 3. 读/写头焦框 + 编辑悬停框
    this.#drawReadHeadFrame(ctx, this.#coordToScreenX(this.#pos, layout), tapeY, tileW, tileH, tSec);
    if (this.#editMap && this.#hoverCoord !== null) {
      this.#drawEditHoverFrame(ctx, this.#coordToScreenX(this.#hoverCoord, layout), tapeY, tileW, tileH);
    }

    // 4. 白粉猫猫 + 小恋本体（带动态残影 + 速度线 + 青春活力 Pose/舞蹈！）
    this.#actor.drawCat(ctx, catX, catY, catSize, {
      facing: this.#catFacing,
      isMoving: this.#catIsMoving,
      sleepy: this.#actor.mood === 'sleepy',
      alpha: 1,
    });
    this.#actor.drawLya(ctx, lyaX, groundY, lyaSize, { alpha: 1, dash: dashRender });

    // 5. 星尘粒子
    this.#drawSparks(ctx);

    this.#lastLayout = { ...layout, lyaX, lyaY: groundY, catX, catY };
    ctx.restore();
  }

  #drawMeteors(ctx) {
    if (!this.#meteors.length) return;
    const palette = this.#getPalette();
    ctx.save();
    ctx.lineCap = 'round';
    for (const m of this.#meteors) {
      const p = clamp(m.life / m.maxLife, 0, 1);
      const fade = p < 0.16 ? p / 0.16 : 1 - (p - 0.16) / 0.84;
      const spd = Math.hypot(m.vx, m.vy) || 1;
      const nx = m.vx / spd;
      const ny = m.vy / spd;
      const tailX = m.x - nx * m.length;
      const tailY = m.y - ny * m.length;

      ctx.globalAlpha = clamp(fade, 0, 1) * 0.92;
      const grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
      grad.addColorStop(0, palette.white);
      grad.addColorStop(0.24, m.color);
      grad.addColorStop(1, withAlpha(palette.whiteCh, 0));
      ctx.strokeStyle = grad;
      ctx.lineWidth = m.width;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      // 流星亮核微星芒
      ctx.fillStyle = palette.white;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.width * 0.85, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  #drawTwinklesAndPetals(ctx, w, h, tSec) {
    for (const st of this.#twinkleStars) {
      const tw = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(tSec * st.speed + st.phase));
      ctx.globalAlpha = tw;
      ctx.fillStyle = st.tint;
      const sx = st.nx * w;
      const sy = st.ny * h;
      if (st.r > 1.8) {
        ctx.beginPath();
        ctx.moveTo(sx, sy - st.r * 2.0);
        ctx.lineTo(sx + st.r * 0.42, sy - st.r * 0.42);
        ctx.lineTo(sx + st.r * 2.0, sy);
        ctx.lineTo(sx + st.r * 0.42, sy + st.r * 0.42);
        ctx.lineTo(sx, sy + st.r * 2.0);
        ctx.lineTo(sx - st.r * 0.42, sy + st.r * 0.42);
        ctx.lineTo(sx - st.r * 2.0, sy);
        ctx.lineTo(sx - st.r * 0.42, sy - st.r * 0.42);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, st.r, 0, TAU);
        ctx.fill();
      }
    }

    const petalColor = this.#getPalette().petal;
    for (const p of this.#petals) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.nx * w, p.ny * h);
      ctx.rotate(p.rot);
      ctx.fillStyle = petalColor;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.52, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  #drawTapeReflections(ctx, startCoord, endCoord, layout) {
    const { tapeY, tileW, tileH } = layout;
    const palette = this.#getPalette();
    for (let c = startCoord; c <= endCoord; c += 1) {
      const x = this.#coordToScreenX(c, layout);
      if (x < -tileW || x > layout.w + tileW) continue;
      const st = tileStyleForSymbol(this.#getCellSymbol(c), c === this.#pos, palette);
      ctx.fillStyle = st.refl;
      ctx.beginPath();
      ctx.roundRect(x - tileW * 0.48, tapeY + tileH * 0.62, tileW * 0.96, tileH * 0.65, 6);
      ctx.fill();
    }
  }

  #drawTuringTape(ctx, startCoord, endCoord, layout) {
    const { tapeY, tileW, tileH } = layout;
    const palette = this.#getPalette();
    for (let c = startCoord; c <= endCoord; c += 1) {
      const x = this.#coordToScreenX(c, layout);
      if (x < -tileW || x > layout.w + tileW) continue;

      const flip = this.#tileFlips.get(c) || null;
      const displaySym = flip && flip.progress < 0.5 ? flip.oldSym : this.#getCellSymbol(c);
      const flipScaleX = flip ? Math.max(0.08, Math.abs(Math.cos(flip.progress * Math.PI))) : 1;
      const flipLift = flip ? Math.sin(flip.progress * Math.PI) * 5 : 0;
      const isActive = c === this.#pos;
      const st = tileStyleForSymbol(displaySym, isActive, palette);

      ctx.save();
      ctx.translate(x, tapeY - flipLift);
      ctx.scale(flipScaleX, 1);

      const halfW = tileW * 0.5;
      const halfH = tileH * 0.5;

      ctx.fillStyle = st.side;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH + 6, tileW, tileH, 7);
      ctx.fill();

      const topGrad = ctx.createLinearGradient(0, -halfH, 0, halfH);
      topGrad.addColorStop(0, st.topA);
      topGrad.addColorStop(1, st.topB);
      ctx.fillStyle = topGrad;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, tileW, tileH, 7);
      ctx.fill();

      ctx.strokeStyle = st.edge;
      ctx.lineWidth = isActive ? 1.8 : 1.15;
      ctx.beginPath();
      ctx.roundRect(-halfW + 0.6, -halfH + 0.6, tileW - 1.2, tileH - 1.2, 6.5);
      ctx.stroke();

      const fontSize = Math.round(clamp(tileH * 0.6, 14, 20));
      ctx.font = `700 ${fontSize}px "JetBrains Mono", "Inter", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = st.text;
      ctx.fillText(displaySym === '_' ? '·' : displaySym, 0, 1);
      ctx.restore();

      if (c === 0 || c % 4 === 0 || c === this.#pos || (this.#editMap && c === this.#hoverCoord)) {
        ctx.save();
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = c === 0
          ? palette.originGold
          : c === this.#pos
            ? palette.coordActive
            : withAlpha(palette.coordMutedCh, 0.48);
        ctx.fillText(c === 0 ? '✦ 0' : c > 0 ? `+${c}` : String(c), x, tapeY + tileH * 0.5 + 11);
        ctx.restore();
      }
    }
  }

  #drawReadHeadFrame(ctx, x, tapeY, tileW, tileH, tSec) {
    const padX = tileW * 0.5 + 5;
    const padY = tileH * 0.5 + 5;
    const corner = 7;
    const sym = this.#getCellSymbol(this.#pos);
    const pulse = 0.72 + 0.24 * Math.sin(tSec * 3.2);

    const palette = this.#getPalette();
    ctx.save();
    ctx.translate(x, tapeY);
    ctx.strokeStyle = sym === '6'
      ? withAlpha(palette.head6Ch, pulse)
      : sym === '7'
        ? withAlpha(palette.head7Ch, pulse)
        : withAlpha(palette.headOtherCh, pulse);
    ctx.lineWidth = 1.85;
    ctx.lineCap = 'round';
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(sx * (padX - corner), sy * padY);
      ctx.lineTo(sx * padX, sy * padY);
      ctx.lineTo(sx * padX, sy * (padY - corner));
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawEditHoverFrame(ctx, x, tapeY, tileW, tileH) {
    ctx.save();
    ctx.translate(x, tapeY);
    ctx.strokeStyle = this.#getPalette().originGold;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.roundRect(-tileW * 0.5 - 3, -tileH * 0.5 - 3, tileW + 6, tileH + 6, 9);
    ctx.stroke();
    ctx.restore();
  }

  #drawSparks(ctx) {
    for (const s of this.#sparks) {
      const a = 1 - s.life / s.maxLife;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = s.color;
      if (s.star) {
        const r = s.size * (0.7 + a * 0.5);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - r * 1.4);
        ctx.lineTo(s.x + r * 0.4, s.y - r * 0.4);
        ctx.lineTo(s.x + r * 1.4, s.y);
        ctx.lineTo(s.x + r * 0.4, s.y + r * 0.4);
        ctx.lineTo(s.x, s.y + r * 1.4);
        ctx.lineTo(s.x - r * 0.4, s.y + r * 0.4);
        ctx.lineTo(s.x - r * 1.4, s.y);
        ctx.lineTo(s.x - r * 0.4, s.y - r * 0.4);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * a, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* ==================== DOM 局部同步 ==================== */

  #syncAllChrome() {
    this.#syncToolbar();
    this.#syncHeadPointer();
    this.#syncOutputStrip();
    this.#syncKeycapHint();
  }

  #syncToolbar() {
    const c = ARCADE_2067_COPY;
    const isOfficial = this.#program.isOfficial;

    const rulePill = this.$('#rule-pill');
    const ruleText = this.$('#rule-text');
    if (rulePill && ruleText) {
      rulePill.classList.toggle('is-sandbox', !isOfficial);
      ruleText.textContent = isOfficial
        ? c.officialRuleReadout
        : c.sandboxRuleReadout(this.#program.name, this.#halted ? HALT_STATE : this.#tmState);
    }

    const editBtn = this.$('#btn-edit-map');
    const editLabel = this.$('#btn-edit-map-label');
    if (editBtn && editLabel) {
      editBtn.setAttribute('tone', this.#editMap ? 'primary' : 'secondary');
      editLabel.textContent = this.#editMap ? c.editMapActiveBtn : c.editMapBtn;
    }
    this.#canvas?.classList.toggle('is-edit-map', this.#editMap);

    const autoBtn = this.$('#btn-autoplay');
    const autoLabel = this.$('#btn-autoplay-label');
    if (autoBtn) {
      autoBtn.setAttribute('tone', this.#autoplay ? 'primary' : 'secondary');
      autoBtn.classList.toggle('is-active', this.#autoplay);
      autoBtn.setAttribute('aria-pressed', this.#autoplay ? 'true' : 'false');
    }
    if (autoLabel) {
      autoLabel.textContent = this.#autoplay ? c.autoplayStop : c.autoplayStart;
    }

    const fastBtn = this.$('#btn-fast-4x');
    if (fastBtn) {
      fastBtn.hidden = isOfficial;
      fastBtn.setAttribute('tone', this.#fastForward ? 'primary' : 'secondary');
      fastBtn.setAttribute('aria-pressed', this.#fastForward ? 'true' : 'false');
    }

    const muteBtn = this.$('#btn-mute');
    const muteIcon = this.$('#icon-mute');
    if (muteBtn) {
      muteBtn.setAttribute('data-tip', this.#audio.muted ? c.soundOffTip : c.soundOnTip);
      muteBtn.setAttribute('aria-label', this.#audio.muted ? c.soundOffTip : c.soundOnTip);
      muteBtn.setAttribute('tone', this.#audio.muted ? 'ghost' : 'secondary');
    }
    if (muteIcon) muteIcon.setAttribute('name', this.#audio.muted ? 'close' : 'music');
  }

  #syncOutputStrip() {
    const strip = this.$('#output-strip');
    if (!strip) return;
    const c = ARCADE_2067_COPY;
    const show = !this.#program.isOfficial && this.#program.outputMode !== 'none';
    strip.hidden = !show;
    if (!show) return;

    const out = evaluateTapeOutput(this.#program, this.#cells);
    const tapeVal = this.$('#out-tape-val');
    const resWrap = this.$('#out-res-wrap');
    const resLabel = this.$('#out-res-label');
    const resVal = this.$('#out-res-val');
    const haltBadge = this.$('#out-halt-badge');

    if (tapeVal) tapeVal.textContent = out.rawSlice || c.outputEmptyText;

    // 底部只呈现原生纸带与统计 7（停机贺词由小恋在头顶对话框说出，不混入 0/1 映射）
    const extraVal = this.#program.outputMode === 'unary7' ? out.decodedText : '';
    if (resWrap && resVal) {
      const showRes = Boolean(extraVal && extraVal !== out.rawSlice);
      resWrap.hidden = !showRes;
      if (resLabel) resLabel.textContent = `· ${c.outputResultLabel}`;
      resVal.textContent = extraVal;
    }

    if (haltBadge) {
      haltBadge.hidden = !this.#halted;
      haltBadge.textContent = this.#haltReason === 'no_rule' ? c.outputNoRuleBadge : c.outputHaltedBadge;
    }
  }

  #symChipClass(sym) {
    if (sym === '6') return 'is-six';
    if (sym === '7') return 'is-seven';
    if (sym === '_') return 'is-blank';
    return 'is-mark';
  }

  /** 同步纸带正下方带 ▲ 箭头的读写头提示：直白告知当前脚下符号与下一步操作。 */
  #syncHeadPointer() {
    const el = this.$('#head-pointer');
    if (!el) return;
    const c = ARCADE_2067_COPY;

    if (this.#editMap) {
      el.classList.remove('is-halted');
      renderInto(el, html`<span class="hp-muted">${c.headEditMapHint}</span>`);
      return;
    }

    if (this.#halted) {
      el.classList.add('is-halted');
      const text =
        this.#haltReason === 'no_rule'
          ? c.bubbles.haltedNoRule(this.#tmState, this.#getCellSymbol(this.#pos))
          : c.headHaltedText(this.#steps);
      renderInto(el, html`<span class="hp-halt">${text}</span>`);
      return;
    }

    el.classList.remove('is-halted');
    const sym = this.#getCellSymbol(this.#pos);
    const symLabel = sym === '_' ? '·' : sym;
    const rule = lookupTransition(this.#program, this.#tmState, sym);
    const showState = !this.#program.isOfficial;

    if (!rule) {
      renderInto(
        el,
        html`
          ${showState ? html`<span class="hp-state">${this.#tmState}</span>` : ''}
          <span class="hp-muted">${c.headFootLabel}</span>
          <span class="hp-sym ${this.#symChipClass(sym)}">${symLabel}</span>
          <span class="hp-arrow" aria-hidden="true">→</span>
          <span class="hp-halt">${c.headNoRuleAction}</span>
        `,
      );
      return;
    }

    const writeSym = rule.write;
    const writeLabel = writeSym === '_' ? '·' : writeSym;
    const writeVerb = writeSym === sym ? c.headWriteKeep : c.headWriteSet;
    const moveText =
      rule.dir === 'R'
        ? c.headMoveRight(rule.stride || 1)
        : rule.dir === 'L'
          ? c.headMoveLeft(rule.stride || 1)
          : c.headMoveStay;
    const stateChanged = rule.nextState !== this.#tmState;
    const willHalt = rule.nextState === HALT_STATE;

    renderInto(
      el,
      html`
        ${showState ? html`<span class="hp-state">${this.#tmState}</span>` : ''}
        <span class="hp-muted">${c.headFootLabel}</span>
        <span class="hp-sym ${this.#symChipClass(sym)}">${symLabel}</span>
        <span class="hp-arrow" aria-hidden="true">→</span>
        <span class="hp-muted">${writeVerb}</span>
        <span class="hp-sym ${this.#symChipClass(writeSym)}">${writeLabel}</span>
        <span class="hp-sep" aria-hidden="true">·</span>
        <span class="hp-move ${rule.dir === 'L' ? 'is-left' : rule.dir === 'R' ? 'is-right' : ''}">${moveText}</span>
        ${stateChanged
          ? html`
              <span class="hp-sep" aria-hidden="true">·</span>
              <span class="${willHalt ? 'hp-halt' : 'hp-next'}">
                ${willHalt ? c.headNextHalt : c.headNextState(rule.nextState)}
              </span>
            `
          : ''}
      `,
    );
  }

  #syncKeycapHint() {
    const c = ARCADE_2067_COPY;
    const keycap = this.$('#btn-space-key');
    const mainLabel = this.$('#space-main-label');

    if (keycap) {
      keycap.classList.toggle('is-auto', this.#autoplay);
      keycap.classList.toggle('is-halted', this.#halted);
    }
    if (mainLabel) {
      mainLabel.textContent = this.#halted ? c.spaceHaltedLabel : c.spaceKeyLabel;
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2067_COPY;

    return html`
      <div class="stage-wrap arcade-dark-scope" role="region" aria-label="${c.stageAria}">
        <canvas class="stage-canvas" id="stage-canvas"></canvas>

        <div class="stage-top">
          <div class="top-left">
            <span class="rule-pill" id="rule-pill">
              <span class="rule-dot is-six" aria-hidden="true"></span>
              <span id="rule-text">${c.officialRuleReadout}</span>
              <span class="rule-dot is-seven" aria-hidden="true"></span>
            </span>
          </div>

          <div class="top-right">
            <yukilog-button id="btn-edit-map" size="sm" tone="secondary" pill>
              <yukilog-icon name="edit" size="13"></yukilog-icon>
              <span id="btn-edit-map-label">${c.editMapBtn}</span>
            </yukilog-button>

            <yukilog-button id="btn-workshop" size="sm" tone="secondary" pill>
              <yukilog-icon name="sliders" size="13"></yukilog-icon>
              <span>${c.workshopBtn}</span>
            </yukilog-button>

            <yukilog-button id="btn-autoplay" class="btn-autoplay" size="sm" tone="secondary" pill>
              <span class="auto-dot" aria-hidden="true"></span>
              <span id="btn-autoplay-label">${c.autoplayStart}</span>
            </yukilog-button>

            <yukilog-button id="btn-fast-4x" size="sm" tone="secondary" pill hidden>
              <span>${c.fastForwardBtn}</span>
            </yukilog-button>

            <yukilog-button
              id="btn-mute"
              size="sm"
              tone="secondary"
              icon
              pill
              data-tip="${c.soundOnTip}"
              data-tip-pos="bottom"
              aria-label="${c.soundOnTip}"
            >
              <yukilog-icon id="icon-mute" name="music" size="15"></yukilog-icon>
            </yukilog-button>
          </div>
        </div>

        <div class="sky-center">
          <div class="sky-clock" aria-label="${c.skyClockAria}">
            <div class="sky-clock-time">
              <span class="sky-clock-hm" id="clock-hm">--:--</span>
              <span class="sky-clock-sec" id="clock-sec">:--</span>
            </div>
            <p class="sky-clock-date" id="clock-date"></p>
          </div>
        </div>

        <!-- 小恋头顶稳定对话气泡（不随动画跳动，带向下小尖角指向小恋） -->
        <div class="lya-bubble" id="fixed-whisper" aria-live="polite"></div>

        <!-- 纸带正下方读写头指针（带向上 ▲ 箭头直指当前脚下砖块，展示将要执行的操作） -->
        <div class="head-pointer" id="head-pointer" aria-live="polite"></div>

        <div class="stage-bottom">
          <div class="output-strip" id="output-strip" hidden>
            <span class="output-seg">
              <span class="output-k">${c.outputTapeLabel}</span>
              <span class="output-v" id="out-tape-val"></span>
            </span>
            <span class="output-seg" id="out-res-wrap" hidden>
              <span class="output-k" id="out-res-label">· ${c.outputResultLabel}</span>
              <span class="output-v is-accent" id="out-res-val"></span>
            </span>
            <yukilog-badge id="out-halt-badge" size="xs" tone="warn" hidden>${c.outputHaltedBadge}</yukilog-badge>
            <yukilog-button id="btn-out-reset" size="xs" tone="ghost" pill>
              <yukilog-icon name="refresh" size="12"></yukilog-icon>
              <span>${c.outputResetBtn}</span>
            </yukilog-button>
          </div>

          <button type="button" class="space-keycap" id="btn-space-key">
            <span id="space-main-label">${c.spaceKeyLabel}</span>
          </button>
        </div>
      </div>

      <!-- 挂载于 .stage-wrap 外层，彻底摆脱 contain: layout paint 裁剪，完整居中覆盖全视口 -->
      <yukilog-turing-workshop id="workshop-modal"></yukilog-turing-workshop>
    `;
  }

  onRendered() {
    const opts = { signal: this.signal };

    this.#canvas = this.$('#stage-canvas');
    this.#ctx = this.#canvas?.getContext('2d', { alpha: false }) || null;

    if (this.#canvas) {
      this.#canvas.addEventListener('pointermove', this.#onStagePointerMove, { signal: this.signal, passive: true });
      this.#canvas.addEventListener('pointerleave', this.#onStagePointerLeave, opts);
      this.#canvas.addEventListener('click', this.#onStageClick, opts);

      this.#resizeObserver = new ResizeObserver(() => this.#resizeCanvas());
      this.#resizeObserver.observe(this.#canvas);
      this.#resizeCanvas();
    }

    const bindBlurClick = (sel, fn) => {
      const el = this.$(sel);
      el?.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          fn();
          el.blur?.();
        },
        opts,
      );
    };

    bindBlurClick('#btn-edit-map', () => this.#toggleEditMap());
    bindBlurClick('#btn-workshop', () => this.#openWorkshop());
    bindBlurClick('#btn-autoplay', () => this.#setAutoplay(!this.#autoplay));
    bindBlurClick('#btn-fast-4x', () => this.#toggleFastForward());
    bindBlurClick('#btn-mute', () => this.#toggleMute());
    bindBlurClick('#btn-out-reset', () => this.restart());
    bindBlurClick('#btn-space-key', () => this.#tryManualStep(performance.now()));

    const wsModal = this.$('#workshop-modal');
    wsModal?.addEventListener(
      'close',
      () => {
        this.#workshopOpen = false;
        this.#syncLoopState();
      },
      opts,
    );
    wsModal?.addEventListener(
      'workshop-apply',
      (event) => {
        if (event.detail?.program) this.#applyProgram(event.detail.program);
      },
      opts,
    );

    this.#updateSkyClock();
    if (this.#whisperText && this.#whisperRemaining > 0) {
      this.#showWhisper(this.#whisperText, this.#whisperRemaining, { highlight: this.#whisperHighlight });
    }
    this.#syncAllChrome();
    this.#emitState();
    this.#syncLoopState();
  }
}

defineElement('yukilog-game-2067', YukilogGame2067);
