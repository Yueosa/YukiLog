/**
 * 《夜樱 2002》终端星流打字防线 Canvas 2D 核心引擎（与 2002.webp 美学深度呼应）：
 * - 夜空双层流淌极光 + 闪烁星辰 + 飘落发光樱瓣；
 * - 底部 3 排高透菱面水晶机械键帽阵列（QWERTYUIOP / ASDFGHJKL / ZXCVBNM），每敲一键绽放键光并直连目标射出 additive 炫彩激光；
 * - 5 种精致菱晶星舰（侦察体 / 双翼护卫舰 / 六棱裂解母舰 / 流金流星 / 3 段护盾星渊旗舰 Boss）；
 * - ZType 首字母避撞生成 + 最近危敌自动锁定 + Tab 解除锁定 + 极光 EMP 清屏震波 + 70ms Boss 击破顿帧；
 * - 实时 WPM / 准确率 / 连击 / 护盾 / EMP 遥测，严格恪守后端反作弊得分上界。
 */

import { ARCADE_2002_COPY } from '../../copy/arcade-2002.js';
import { isChineseVariant2002, normalizeVariant2002, pickEntry2002 } from './words.js';
import { mixChannels as mixCh, readArcadePalette, withAlpha } from '../../theme-tokens.js';

const TAU = Math.PI * 2;
const MAX_DT = 0.05;
const MAX_SHIELD = 4;
const MAX_PARTICLES = 320;
const MAX_SHARDS = 160;
const MAX_FLOATERS = 36;
const RECENT_WORD_LIMIT = 36;

const KEY_ROWS = Object.freeze([
  Object.freeze(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p']),
  Object.freeze(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l']),
  Object.freeze(['z', 'x', 'c', 'v', 'b', 'n', 'm']),
]);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rand(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

export function computeTypingGrade(wpm, accuracy, wave) {
  if ((wpm >= 85 && accuracy >= 94 && wave >= 4) || (wpm >= 95 && accuracy >= 91)) return 'S+';
  if (wpm >= 66 && accuracy >= 90) return 'S';
  if (wpm >= 48 && accuracy >= 86) return 'A';
  if (wpm >= 30 && accuracy >= 78) return 'B';
  return 'C';
}

export function createIdleHubState2002(variant) {
  const c = ARCADE_2002_COPY;
  const v = normalizeVariant2002(variant);
  const variantSpec = c.variants[v] || c.variants.geek;
  return {
    score: 0,
    canSubmit: false,
    canUndo: false,
    variant: v,
    variantLabel: variantSpec.label,
    durationMs: 0,
    meta: { wave: 1, words: 0, wpm: 0, accuracy: 100, maxCombo: 0, empUsed: 0 },
    metrics: [
      { key: 'score', label: c.scoreLabel, value: '0', tone: 'primary' },
      { key: 'wpm', label: c.wpmLabel, value: c.wpmUnit(0), tone: 'secondary' },
      { key: 'wave', label: c.waveLabel, value: c.waveUnit(1), tone: 'default' },
    ],
  };
}

export class Sakura2002Engine {
  #canvas = null;
  #ctx = null;
  #skyCache = null;
  #kbdCache = null;
  #palette = null;
  #audio = null;
  #callbacks = {};

  #w = 780;
  #h = 620;
  #dpr = 1;
  #deckHeight = 134;
  #defenseY = 486;

  #rafId = 0;
  #lastTs = 0;
  #lastIdleDrawTs = 0;
  #time = 0;
  #runElapsedMs = 0;
  #typingElapsedSec = 0;
  #typingStarted = false;
  #lastWordFinishTs = 0;
  #hitstopLeft = 0;

  #phase = 'ready'; // 'ready' | 'playing' | 'gameover'
  #pausedExternal = false;
  #transitionPaused = false;
  #stopped = false;
  #variant = 'geek';

  // 对局核心数据
  #score = 0;
  #wave = 1;
  #words = 0;
  #combo = 0;
  #maxCombo = 0;
  #correctKeys = 0;
  #totalKeys = 0;
  #shield = MAX_SHIELD;
  #empCharge = 0; // 0..100
  #empUsed = 0;
  #empReadyNotified = false;
  #recentKills = [];
  #recentWords = [];

  // 波次与出怪状态
  #spawnQueue = [];
  #spawnTimer = 0;
  #waveClearBuffer = 0;
  #bannerText = '';
  #bannerTone = 'primary';
  #bannerTimer = 0;

  // 实体与视觉特效
  #nextId = 1;
  #lockedId = null;
  #enemies = [];
  #beams = [];
  #shards = [];
  #particles = [];
  #rings = [];
  #empWaves = [];
  #floaters = [];
  #stars = [];
  #petals = [];

  // 底部水晶键帽映射
  #keyMap = new Map(); // letter -> { ch, row, col, x, y, w, h, tint, pressGlow, pressOffset, missGlow }
  #keysList = [];

  // 屏震与防线闪光
  #shake = 0;
  #shieldFlash = 0;
  #empFlash = 0;
  #lastStateEmitTs = 0;
  #lastUiEmitTs = 0;
  #waveCheckpoint = null;

  #onVisibility = () => {
    this.#syncLoop();
  };

  #onTransition = (event) => {
    this.#transitionPaused = Boolean(event?.detail?.active);
    this.#syncLoop();
  };

  constructor({ canvas, audio, callbacks = {} }) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    this.#audio = audio;
    this.#callbacks = callbacks;
    this.#palette = readArcadePalette(this.#canvas);
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('yukilog:transition-state', this.#onTransition);
    this.#initAmbience();
    this.#layoutKeys();
    this.#rebuildCaches();
    this.#syncLoop();
  }

  get phase() {
    return this.#phase;
  }

  get variant() {
    return this.#variant;
  }

  get empCharge() {
    return this.#empCharge;
  }

  setVariant(next) {
    this.#variant = normalizeVariant2002(next);
  }

  setExternalPaused(paused) {
    this.#pausedExternal = Boolean(paused);
    this.#syncLoop();
  }

  #canAnimate() {
    return !this.#stopped && !this.#pausedExternal && !this.#transitionPaused && !document.hidden;
  }

  #syncLoop() {
    if (this.#canAnimate()) {
      this.#ensureLoop();
    } else if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
  }

  resize(width, height) {
    const w = Math.max(320, Math.round(width));
    const h = Math.max(320, Math.round(height));
    // 封顶 DPR 1.5（高分屏渲染像素直降 44%）
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (w === this.#w && h === this.#h && dpr === this.#dpr) return;

    const prevW = this.#w;
    const prevDefenseY = this.#defenseY;
    this.#w = w;
    this.#h = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.#deckHeight = clamp(Math.round(h * 0.22), 118, 158);
    this.#defenseY = h - this.#deckHeight;

    // 比例迁移场上已有星舰与背景，避免缩放裁出画布
    if (prevW > 0 && prevDefenseY > 0) {
      const rx = w / prevW;
      const ry = this.#defenseY / prevDefenseY;
      for (const enemy of this.#enemies) {
        enemy.x = clamp(enemy.x * rx, 56, w - 56);
        enemy.y = clamp(enemy.y * ry, enemy.kind === 'boss' ? 92 : 42, this.#defenseY - 36);
      }
    }
    this.#initAmbience();
    this.#layoutKeys();
    this.#rebuildCaches();
    this.#render();
  }

  /** 离屏预烘焙静态夜空底图与 26 颗静止水晶键帽底座，每帧省去 54 次渐变创建与 26 次描边绘字。 */
  #rebuildCaches() {
    const w = this.#w;
    const h = this.#h;
    const dpr = this.#dpr;
    const ch = this.#palette?.ch;
    if (!ch || w <= 0 || h <= 0) return;

    if (!this.#skyCache) this.#skyCache = document.createElement('canvas');
    this.#skyCache.width = Math.round(w * dpr);
    this.#skyCache.height = Math.round(h * dpr);
    const sctx = this.#skyCache.getContext('2d');
    if (sctx) {
      sctx.save();
      sctx.scale(dpr, dpr);
      const sky = sctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, withAlpha(ch.bgBottom, 1));
      sky.addColorStop(0.58, withAlpha(ch.bgTop, 1));
      sky.addColorStop(1, withAlpha(ch.bgBottom, 1));
      sctx.fillStyle = sky;
      sctx.fillRect(0, 0, w, h);

      const deckGlow = sctx.createRadialGradient(
        w * 0.5,
        this.#defenseY + 40,
        10,
        w * 0.5,
        this.#defenseY + 40,
        w * 0.65,
      );
      deckGlow.addColorStop(0, withAlpha(ch.primary, 0.16));
      deckGlow.addColorStop(0.55, withAlpha(ch.secondary, 0.06));
      deckGlow.addColorStop(1, withAlpha(ch.bgBottom, 0));
      sctx.fillStyle = deckGlow;
      sctx.fillRect(0, this.#defenseY - 220, w, h - (this.#defenseY - 220));
      sctx.restore();
    }

    const deckH = Math.max(1, h - this.#defenseY);
    if (!this.#kbdCache) this.#kbdCache = document.createElement('canvas');
    this.#kbdCache.width = Math.round(w * dpr);
    this.#kbdCache.height = Math.round(deckH * dpr);
    const kctx = this.#kbdCache.getContext('2d');
    if (kctx) {
      kctx.save();
      kctx.scale(dpr, dpr);
      const deckBg = kctx.createLinearGradient(0, 0, 0, deckH);
      deckBg.addColorStop(0, withAlpha(ch.bgBottom, 0.25));
      deckBg.addColorStop(0.35, withAlpha(ch.bgBottom, 0.78));
      deckBg.addColorStop(1, withAlpha(ch.bgBottom, 0.94));
      kctx.fillStyle = deckBg;
      kctx.fillRect(0, 0, w, deckH);

      const fontPx = clamp(Math.round(this.#keysList[0]?.h * 0.46 || 12), 10, 14);
      kctx.font = `700 ${fontPx}px ${this.#palette.fontMono}`;
      kctx.textAlign = 'center';
      kctx.textBaseline = 'middle';

      for (const k of this.#keysList) {
        const x = k.x - k.w * 0.5;
        const y = k.y - this.#defenseY - k.h * 0.5;
        const baseCh = this.#toneCh(k.tint);
        const rOuter = 6;

        const shellGrad = kctx.createLinearGradient(x, y, x, y + k.h);
        shellGrad.addColorStop(0, withAlpha(baseCh, 0.24));
        shellGrad.addColorStop(1, withAlpha(ch.bgBottom, 0.72));
        kctx.fillStyle = shellGrad;
        kctx.beginPath();
        kctx.roundRect(x, y, k.w, k.h, rOuter);
        kctx.fill();

        const inset = 3;
        const topGrad = kctx.createLinearGradient(x + inset, y + inset, x + inset, y + k.h - inset);
        topGrad.addColorStop(0, withAlpha(ch.white, 0.18));
        topGrad.addColorStop(1, withAlpha(baseCh, 0.12));
        kctx.fillStyle = topGrad;
        kctx.beginPath();
        kctx.roundRect(x + inset, y + inset - 1, k.w - inset * 2, k.h - inset * 2, Math.max(3, rOuter - 2));
        kctx.fill();

        kctx.strokeStyle = withAlpha(baseCh, 0.48);
        kctx.lineWidth = 1;
        kctx.beginPath();
        kctx.roundRect(x, y, k.w, k.h, rOuter);
        kctx.stroke();

        kctx.fillStyle = withAlpha(ch.inkInverse, 0.78);
        kctx.fillText(k.ch.toUpperCase(), k.x, k.y - this.#defenseY);
      }
      kctx.restore();
    }
  }

  resetToReady(variant = this.#variant) {
    this.#variant = normalizeVariant2002(variant);
    this.#phase = 'ready';
    this.#waveCheckpoint = null;
    this.#clearRunEntities();
    this.#score = 0;
    this.#wave = 1;
    this.#words = 0;
    this.#combo = 0;
    this.#maxCombo = 0;
    this.#correctKeys = 0;
    this.#totalKeys = 0;
    this.#shield = MAX_SHIELD;
    this.#empCharge = 0;
    this.#empUsed = 0;
    this.#empReadyNotified = false;
    this.#runElapsedMs = 0;
    this.#typingElapsedSec = 0;
    this.#typingStarted = false;
    this.#emitAll(true);
  }

  /** 将已校验的波次检查点载入就绪态（显示存档进度但不提前出怪，按任意键安全续战）。 */
  loadCheckpointReady(slot) {
    if (!slot) return;
    this.#variant = normalizeVariant2002(slot.variant);
    this.#phase = 'ready';
    this.#clearRunEntities();
    this.#score = slot.score;
    this.#wave = slot.wave;
    this.#words = slot.words;
    this.#combo = slot.combo;
    this.#maxCombo = slot.maxCombo;
    this.#correctKeys = slot.correctKeys;
    this.#totalKeys = slot.totalKeys;
    this.#shield = slot.shield;
    this.#empCharge = slot.empCharge;
    this.#empUsed = slot.empUsed;
    this.#empReadyNotified = slot.empCharge >= 100;
    this.#typingElapsedSec = slot.typingElapsedSec || 0;
    this.#runElapsedMs = slot.runElapsedMs || 0;
    this.#typingStarted = this.#typingElapsedSec > 0;
    this.#waveCheckpoint = this.#buildCheckpointSnapshot();
    this.#emitAll(true);
  }

  /** 从已校验的波次检查点正式开火继续当前波次。 */
  resumeFromCheckpoint(slot, openingLetter = '', openingChinese = '') {
    if (!slot) {
      this.startRun(this.#variant, openingLetter, openingChinese);
      return;
    }
    this.#variant = normalizeVariant2002(slot.variant);
    this.#palette = readArcadePalette(this.#canvas);
    this.#rebuildCaches();
    this.#phase = 'playing';
    this.#clearRunEntities();

    this.#score = slot.score;
    this.#wave = slot.wave;
    this.#words = slot.words;
    this.#combo = slot.combo;
    this.#maxCombo = slot.maxCombo;
    this.#correctKeys = slot.correctKeys;
    this.#totalKeys = slot.totalKeys;
    this.#shield = slot.shield;
    this.#empCharge = slot.empCharge;
    this.#empUsed = slot.empUsed;
    this.#empReadyNotified = slot.empCharge >= 100;
    this.#typingElapsedSec = slot.typingElapsedSec || 0;
    this.#runElapsedMs = slot.runElapsedMs || 0;
    this.#typingStarted = this.#typingElapsedSec > 0;
    this.#lastWordFinishTs = 0;
    this.#hitstopLeft = 0;

    this.#waveCheckpoint = this.#buildCheckpointSnapshot();
    this.#prepareWave(this.#wave, openingLetter, { spawnOpening: true, openingChinese });
    this.#syncLoop();

    if (openingChinese) {
      this.handleChineseText(openingChinese);
    } else if (openingLetter && /^[a-z]$/.test(openingLetter)) {
      this.handleLetter(openingLetter);
    }
    this.#emitAll(true);
  }

  exportSnapshot() {
    if (this.#phase === 'gameover') return null;
    return this.#waveCheckpoint ? { ...this.#waveCheckpoint } : null;
  }

  #buildCheckpointSnapshot() {
    if (this.#wave <= 1 && this.#score === 0 && this.#words === 0) return null;
    return {
      variant: this.#variant,
      wave: this.#wave,
      score: this.#score,
      words: this.#words,
      combo: this.#combo,
      maxCombo: this.#maxCombo,
      correctKeys: this.#correctKeys,
      totalKeys: this.#totalKeys,
      shield: this.#shield,
      empCharge: Math.round(this.#empCharge),
      empUsed: this.#empUsed,
      typingElapsedSec: Math.round(this.#typingElapsedSec * 100) / 100,
      runElapsedMs: Math.round(this.#runElapsedMs),
    };
  }

  startRun(variant = this.#variant, openingLetter = '', openingChinese = '') {
    this.#variant = normalizeVariant2002(variant);
    this.#palette = readArcadePalette(this.#canvas);
    this.#rebuildCaches();
    this.#phase = 'playing';
    this.#waveCheckpoint = null;
    this.#clearRunEntities();

    this.#score = 0;
    this.#wave = 1;
    this.#words = 0;
    this.#combo = 0;
    this.#maxCombo = 0;
    this.#correctKeys = 0;
    this.#totalKeys = 0;
    this.#shield = MAX_SHIELD;
    this.#empCharge = 0;
    this.#empUsed = 0;
    this.#empReadyNotified = false;
    this.#runElapsedMs = 0;
    this.#typingElapsedSec = 0;
    this.#typingStarted = false;
    this.#lastWordFinishTs = 0;
    this.#hitstopLeft = 0;

    this.#prepareWave(1, openingLetter, { openingChinese });
    this.#syncLoop();

    // 若玩家在准备页直接敲字母或提交汉字开火，立即锁定并射出首束键光！
    if (openingChinese) {
      this.handleChineseText(openingChinese);
    } else if (openingLetter && /^[a-z]$/.test(openingLetter)) {
      this.handleLetter(openingLetter);
    }
    this.#emitAll(true);
  }

  stop() {
    this.#stopped = true;
    document.removeEventListener('visibilitychange', this.#onVisibility);
    window.removeEventListener('yukilog:transition-state', this.#onTransition);
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
    this.#skyCache = null;
    this.#kbdCache = null;
  }

  #clearRunEntities() {
    this.#lockedId = null;
    this.#enemies = [];
    this.#spawnQueue = [];
    this.#beams = [];
    this.#shards = [];
    this.#particles = [];
    this.#rings = [];
    this.#empWaves = [];
    this.#floaters = [];
    this.#recentKills = [];
    this.#recentWords = [];
    this.#shake = 0;
    this.#shieldFlash = 0;
    this.#empFlash = 0;
    this.#bannerText = '';
    this.#bannerTimer = 0;
    this.#waveClearBuffer = 0;
    this.#lastWordFinishTs = 0;
    for (const k of this.#keysList) {
      k.pressGlow = 0;
      k.pressOffset = 0;
      k.missGlow = 0;
    }
  }

  #ensureLoop() {
    if (this.#rafId || !this.#canAnimate()) return;
    this.#lastTs = performance.now();
    this.#lastIdleDrawTs = 0;
    const step = (ts) => {
      this.#rafId = 0;
      if (!this.#canAnimate()) return;
      this.#rafId = requestAnimationFrame(step);

      // 准备/结算浮层静止态自动降频至 ~24fps，减少 60% GPU 功耗
      const isIdle = this.#phase !== 'playing' && this.#particles.length === 0 && this.#shards.length === 0;
      if (isIdle && this.#lastIdleDrawTs > 0 && ts - this.#lastIdleDrawTs < 40) {
        return;
      }
      this.#lastIdleDrawTs = ts;

      const rawDt = Math.max(0, (ts - this.#lastTs) / 1000);
      this.#lastTs = ts;
      const dt = Math.min(MAX_DT, rawDt);
      this.#update(dt, ts);
      this.#render();
    };
    this.#rafId = requestAnimationFrame(step);
  }

  #initAmbience() {
    this.#stars = [];
    for (let i = 0; i < 96; i += 1) {
      const isSparkle = i < 9;
      this.#stars.push({
        x: Math.random() * this.#w,
        y: Math.random() * (this.#defenseY + 30),
        r: isSparkle ? rand(1.9, 2.8) : rand(0.6, 1.8),
        sparkle: isSparkle,
        phase: rand(0, TAU),
        speed: rand(0.8, 2.4),
        tint: i % 5 === 0 ? 'secondary' : i % 3 === 0 ? 'primary' : 'white',
      });
    }

    this.#petals = [];
    for (let i = 0; i < 26; i += 1) {
      this.#petals.push({
        x: Math.random() * this.#w,
        y: Math.random() * this.#h,
        vx: rand(-14, 18),
        vy: rand(16, 36),
        size: rand(3.5, 7.2),
        rot: rand(0, TAU),
        vRot: rand(-1.4, 1.4),
        swayPhase: rand(0, TAU),
        alpha: rand(0.28, 0.72),
      });
    }
  }

  /** 构建底部 3 排微弧水晶机械键帽坐标与晶面配色（为底部 HUD 预留 32px 安全区，杜绝压盖 Z–M）。 */
  #layoutKeys() {
    const prev = this.#keyMap;
    this.#keyMap = new Map();
    this.#keysList = [];

    const padX = clamp(this.#w * 0.055, 16, 56);
    const usableW = Math.max(260, this.#w - padX * 2);
    const gapX = clamp(usableW * 0.0085, 3, 7);
    const keyW = clamp((usableW - gapX * 9) / 10, 22, 62);
    const topPad = 11;
    const bottomHudSafe = 32;
    const arcMax = 5.5;
    const rowGap = clamp(this.#deckHeight * 0.045, 4, 7);
    const usableH = Math.max(66, this.#deckHeight - topPad - bottomHudSafe - arcMax);
    const keyH = clamp((usableH - rowGap * 2) / 3, 20, 32);
    const topStartY = this.#defenseY + topPad;

    for (let r = 0; r < KEY_ROWS.length; r += 1) {
      const row = KEY_ROWS[r];
      const totalRowW = row.length * keyW + (row.length - 1) * gapX;
      const startX = (this.#w - totalRowW) * 0.5;
      const baseY = topStartY + r * (keyH + rowGap);

      for (let c = 0; c < row.length; c += 1) {
        const ch = row[c];
        const cx = startX + c * (keyW + gapX) + keyW * 0.5;
        const normX = (cx - this.#w * 0.5) / Math.max(1, this.#w * 0.5);
        // 轻微优雅弧形透视下沉，呈现立体星舰操控台质感
        const arcDrop = normX * normX * arcMax;
        const cy = baseY + keyH * 0.5 + arcDrop;

        // 晶面基调按位置在冰蓝、樱粉、流金间和谐分布（贴合 2002.webp）
        let tint = 'primary';
        if ((r + c) % 4 === 1 || (r === 1 && c === 4)) tint = 'secondary';
        else if ((r === 2 && (c === 0 || c === 6)) || (r === 0 && c === 9)) tint = 'highlight';

        const old = prev.get(ch);
        const entry = {
          ch,
          row: r,
          col: c,
          x: cx,
          y: cy,
          w: keyW,
          h: keyH,
          tint,
          pressGlow: old?.pressGlow || 0,
          pressOffset: old?.pressOffset || 0,
          missGlow: old?.missGlow || 0,
          beamTone: old?.beamTone || tint,
        };
        this.#keyMap.set(ch, entry);
        this.#keysList.push(entry);
      }
    }
  }

  #rememberWord(word) {
    this.#recentWords.push(word);
    if (this.#recentWords.length > RECENT_WORD_LIMIT) {
      this.#recentWords.shift();
    }
  }

  #usedFirstLetters() {
    const set = new Set();
    for (const enemy of this.#enemies) {
      const ch = enemy.word[enemy.typed] || enemy.word[0];
      if (ch) set.add(ch);
      if (enemy.word[0]) set.add(enemy.word[0]);
    }
    return set;
  }

  #pickUniqueEntry(tier, requiredFirst = '', requiredFirstChar = '') {
    const entry = pickEntry2002(
      this.#variant,
      tier,
      this.#usedFirstLetters(),
      new Set(this.#recentWords),
      requiredFirst,
      requiredFirstChar,
    );
    this.#rememberWord(entry.displayText);
    return entry;
  }

  #assignWordEntry(enemy, entry) {
    enemy.word = entry.word;
    enemy.displayText = entry.displayText;
    enemy.isChinese = Boolean(entry.isChinese);
    enemy.syllables = entry.syllables;
    enemy.charEnds = entry.charEnds;
    enemy.typed = 0;
  }

  #activeCharIndex(enemy) {
    if (!enemy?.charEnds?.length) return 0;
    for (let i = 0; i < enemy.charEnds.length; i += 1) {
      if (enemy.typed < enemy.charEnds[i]) return i;
    }
    return enemy.charEnds.length;
  }

  #completedCharCount(enemy) {
    if (!enemy?.charEnds?.length) return 0;
    let done = 0;
    for (const end of enemy.charEnds) {
      if (enemy.typed >= end) done += 1;
      else break;
    }
    return done;
  }

  #prepareWave(wave, openingLetter = '', { spawnOpening = false, openingChinese = '' } = {}) {
    this.#wave = wave;
    const c = ARCADE_2002_COPY;
    const isBossWave = wave % 4 === 0;
    const queue = [];

    if (isBossWave) {
      const bossIdx = Math.floor(wave / 4 - 1) % c.bossNames.length;
      const bossName = c.bossNames[bossIdx];
      queue.push({ kind: 'boss', bossName, delay: 0.35 });
      const escortCount = Math.min(6, 2 + Math.floor(wave / 4));
      for (let i = 0; i < escortCount; i += 1) {
        queue.push({
          kind: i % 3 === 2 ? 'cruiser' : 'scout',
          delay: rand(2.2, 3.3),
        });
      }
      queue.push({ kind: 'comet', delay: 2.6 });
      this.#showBanner(c.bossBanner(wave, bossName), 'secondary', 2.8);
      this.#audio?.playBossWarn();
    } else {
      const total = Math.min(22, 6 + Math.floor(wave * 1.6));
      const cometSlot = wave >= 2 ? Math.floor(total * 0.55) : -1;
      for (let i = 0; i < total; i += 1) {
        if (i === cometSlot) {
          queue.push({ kind: 'comet', delay: rand(0.9, 1.35) });
        }
        let kind = 'scout';
        const r = Math.random();
        if (wave >= 3 && r < Math.min(0.24, 0.08 + wave * 0.025)) {
          kind = 'carrier';
        } else if (wave >= 2 && r < Math.min(0.62, 0.28 + wave * 0.04)) {
          kind = 'cruiser';
        } else if (wave === 1 && i >= 4 && i % 2 === 0) {
          kind = 'cruiser';
        }

        const baseGap = Math.max(0.68, 1.82 - wave * 0.11);
        queue.push({
          kind,
          delay: i === 0 ? 0.12 : rand(baseGap * 0.72, baseGap * 1.24),
        });
      }
      this.#showBanner(c.waveBanner(wave), 'primary', 2.1);
    }

    this.#spawnQueue = queue;
    this.#spawnTimer = 0.05;
    this.#waveClearBuffer = 0;

    // 第一波或存档续战开场立刻实体化首艘星舰，若玩家通过敲字母/汉字开局则必匹配！
    if ((wave === 1 || spawnOpening) && this.#spawnQueue.length > 0 && this.#spawnQueue[0].kind !== 'boss') {
      const firstSpec = this.#spawnQueue.shift();
      const firstHanzi = String(openingChinese || '').match(/[\u4e00-\u9fff]/)?.[0] || '';
      this.#spawnEnemy(firstSpec.kind, {
        requiredFirst: openingLetter,
        requiredFirstChar: firstHanzi,
        yOverride: clamp(this.#defenseY * 0.2, 84, 112),
        xOverride: this.#w * 0.5,
      });
      this.#spawnTimer = 0.55;
    }
  }

  #speedScale() {
    return 1 + Math.min(1.42, (this.#wave - 1) * 0.082);
  }

  #spawnEnemy(kind, opts = {}) {
    const scale = this.#speedScale();
    const isZh = isChineseVariant2002(this.#variant);
    const marginX = clamp(this.#w * 0.11, 62, 108);
    const spawnX = opts.xOverride ?? rand(marginX, Math.max(marginX + 10, this.#w - marginX));
    const spawnY = opts.yOverride ?? -26;

    if (kind === 'boss') {
      const firstEntry = this.#pickUniqueEntry(this.#wave >= 8 ? 'long' : 'medium');
      const boss = {
        id: this.#nextId++,
        kind: 'boss',
        bossName: opts.bossName || ARCADE_2002_COPY.bossNames[0],
        shieldStage: 0,
        maxShields: 3,
        word: '',
        displayText: '',
        isChinese: false,
        syllables: null,
        charEnds: null,
        typed: 0,
        x: this.#w * 0.5,
        y: 98,
        vx: 0,
        vy: 21 * Math.min(1.42, 0.96 + this.#wave * 0.045) * (isZh ? 0.85 : 1),
        radius: 38,
        angle: 0,
        spin: 0.45,
        hitFlash: 0,
        mistypeTimer: 0,
        staggerTimer: 0,
        driftPhase: rand(0, TAU),
        trail: [],
      };
      this.#assignWordEntry(boss, firstEntry);
      this.#enemies.push(boss);

      // Boss 旗舰跃迁同步召唤左右 2 艘侧翼侦察护航舰，拉满决战仪式感
      const flankLeft = clamp(this.#w * 0.22, 64, this.#w * 0.32);
      const flankRight = clamp(this.#w * 0.78, this.#w * 0.68, this.#w - 64);
      this.#spawnEnemy('scout', { xOverride: flankLeft, yOverride: 68, vxOverride: 8, staggerTimer: 0.45 });
      this.#spawnEnemy('scout', { xOverride: flankRight, yOverride: 68, vxOverride: -8, staggerTimer: 0.45 });
      return boss;
    }

    if (kind === 'comet') {
      const fromLeft = Math.random() < 0.5;
      const entry = this.#pickUniqueEntry(Math.random() < 0.55 ? 'short' : 'medium');
      const speedX = rand(76, 104) * Math.min(1.35, scale) * (isZh ? 0.84 : 1);
      const comet = {
        id: this.#nextId++,
        kind: 'comet',
        word: '',
        displayText: '',
        isChinese: false,
        syllables: null,
        charEnds: null,
        typed: 0,
        x: fromLeft ? -28 : this.#w + 28,
        y: rand(clamp(this.#defenseY * 0.14, 58, 92), clamp(this.#defenseY * 0.38, 120, 210)),
        vx: fromLeft ? speedX : -speedX,
        vy: rand(12, 22),
        radius: 17,
        angle: fromLeft ? 0.25 : -0.25,
        spin: 1.8,
        hitFlash: 0,
        mistypeTimer: 0,
        staggerTimer: 0,
        driftPhase: rand(0, TAU),
        trail: [],
      };
      this.#assignWordEntry(comet, entry);
      this.#enemies.push(comet);
      return comet;
    }

    let tier = 'short';
    let vy = 35;
    let radius = 15;
    if (kind === 'scout') {
      tier = 'short';
      vy = rand(38, 52) * scale * (isZh ? 0.9 : 1);
      radius = 15;
    } else if (kind === 'cruiser') {
      tier = this.#wave >= 7 && Math.random() < 0.28 ? 'long' : 'medium';
      vy = rand(26, 36) * scale * (isZh ? 0.84 : 1);
      radius = 20;
    } else if (kind === 'carrier') {
      tier = this.#wave >= 6 && Math.random() < 0.45 ? 'long' : 'medium';
      vy = rand(20, 28) * scale * (isZh ? 0.8 : 1);
      radius = 25;
    }

    if (opts.mini) {
      tier = 'short';
      vy = rand(40, 52) * Math.min(1.3, scale) * (isZh ? 0.9 : 1);
      radius = 13;
    }

    const entry = this.#pickUniqueEntry(tier, opts.requiredFirst || '', opts.requiredFirstChar || '');
    const enemy = {
      id: this.#nextId++,
      kind,
      mini: Boolean(opts.mini),
      word: '',
      displayText: '',
      isChinese: false,
      syllables: null,
      charEnds: null,
      typed: 0,
      x: spawnX,
      y: spawnY,
      vx: opts.vxOverride ?? rand(-8, 8),
      vy,
      radius,
      angle: 0,
      spin: rand(-1.2, 1.2),
      hitFlash: 0,
      mistypeTimer: 0,
      staggerTimer: opts.staggerTimer || 0,
      driftPhase: rand(0, TAU),
      trail: [],
    };
    this.#assignWordEntry(enemy, entry);
    this.#enemies.push(enemy);
    return enemy;
  }

  #findLockedEnemy() {
    if (!this.#lockedId) return null;
    const found = this.#enemies.find((e) => e.id === this.#lockedId);
    if (!found) {
      this.#lockedId = null;
      return null;
    }
    return found;
  }

  #isEnemyVisible(enemy) {
    if (enemy.kind === 'comet') {
      return enemy.x >= 12 && enemy.x <= this.#w - 12;
    }
    return enemy.y >= -6;
  }

  /** 对外输入接口：处理单个小写英文字母 [a-z] */
  handleLetter(rawLetter) {
    if (this.#phase !== 'playing' || this.#pausedExternal) return false;
    const letter = String(rawLetter || '').toLowerCase();
    if (!/^[a-z]$/.test(letter)) return false;

    this.#audio?.unlock();

    let target = this.#findLockedEnemy();

    if (target) {
      if (!this.#typingStarted) this.#typingStarted = true;
      const expected = target.word[target.typed];
      if (expected === letter) {
        this.#applyLetterHit(target, letter);
        return true;
      }
      // 误键
      this.#applyMistype(letter, target);
      return false;
    }

    // 仅匹配已入屏可见的敌舰；空屏期间按键不判误键、不断连击
    const visible = this.#enemies.filter((e) => this.#isEnemyVisible(e));
    if (!visible.length) return false;

    if (!this.#typingStarted) this.#typingStarted = true;

    // 未锁定：优先匹配离防线最近（y 最大，或流星优先度适中）的词舰
    let best = null;
    let bestScore = -Infinity;
    for (const enemy of visible) {
      const expected = enemy.word[enemy.typed];
      if (expected !== letter) continue;
      // 已打过半的词舰略加优先，其次按距防线越近优先
      const threat =
        enemy.kind === 'comet'
          ? enemy.y + 110
          : enemy.y + (enemy.typed > 0 ? 180 : 0) + (enemy.kind === 'boss' ? 40 : 0);
      if (threat > bestScore) {
        bestScore = threat;
        best = enemy;
      }
    }

    if (best) {
      this.#lockedId = best.id;
      this.#applyLetterHit(best, letter);
      return true;
    }

    this.#applyMistype(letter, null);
    return false;
  }

  /** 对外输入接口：处理中文输入法提交的汉字串（支持全拼/双拼/五笔单字或整词齐射） */
  handleChineseText(raw) {
    if (this.#phase !== 'playing' || this.#pausedExternal) return false;
    const hanzi = [...String(raw || '').replace(/[^\u4e00-\u9fff]/g, '')];
    if (!hanzi.length) return false;

    this.#audio?.unlock();

    let hitAny = false;
    let pos = 0;

    while (pos < hanzi.length) {
      const locked = this.#findLockedEnemy();
      if (locked) {
        if (!locked.isChinese || !locked.charEnds?.length) {
          this.#applyChineseMistype(locked);
          break;
        }
        if (!this.#typingStarted) this.#typingStarted = true;
        const charIdx = this.#activeCharIndex(locked);
        const chars = [...locked.displayText];
        let matched = 0;
        let skipPrefix = 0;
        while (
          pos + matched < hanzi.length &&
          charIdx + matched < chars.length &&
          hanzi[pos + matched] === chars[charIdx + matched]
        ) {
          matched += 1;
        }
        // 若玩家先用拼音敲了前半段字，再切输入法提交整词，自动对齐跳过已完成前缀
        if (matched === 0 && charIdx > 0 && pos + charIdx < hanzi.length) {
          const donePrefix = chars.slice(0, charIdx);
          if (donePrefix.every((c, idx) => hanzi[pos + idx] === c)) {
            let afterMatch = 0;
            while (
              pos + charIdx + afterMatch < hanzi.length &&
              charIdx + afterMatch < chars.length &&
              hanzi[pos + charIdx + afterMatch] === chars[charIdx + afterMatch]
            ) {
              afterMatch += 1;
            }
            if (afterMatch > 0) {
              skipPrefix = charIdx;
              matched = afterMatch;
            }
          }
        }
        if (matched > 0) {
          this.#applyChineseHit(locked, charIdx, matched);
          hitAny = true;
          pos += skipPrefix + matched;
          continue;
        }
        this.#applyChineseMistype(locked);
        break;
      }

      const visible = this.#enemies.filter((e) => e.isChinese && this.#isEnemyVisible(e));
      if (!visible.length) break;
      if (!this.#typingStarted) this.#typingStarted = true;

      let best = null;
      let bestMatchLen = 0;
      let bestCharIdx = 0;
      let bestThreat = -Infinity;

      for (const enemy of visible) {
        const charIdx = this.#activeCharIndex(enemy);
        const chars = [...enemy.displayText];
        let matched = 0;
        while (
          pos + matched < hanzi.length &&
          charIdx + matched < chars.length &&
          hanzi[pos + matched] === chars[charIdx + matched]
        ) {
          matched += 1;
        }
        if (matched <= 0) continue;
        const threat =
          enemy.kind === 'comet'
            ? enemy.y + 110
            : enemy.y + (enemy.typed > 0 ? 180 : 0) + (enemy.kind === 'boss' ? 40 : 0);
        if (matched > bestMatchLen || (matched === bestMatchLen && threat > bestThreat)) {
          best = enemy;
          bestMatchLen = matched;
          bestCharIdx = charIdx;
          bestThreat = threat;
        }
      }

      if (best) {
        this.#lockedId = best.id;
        this.#applyChineseHit(best, bestCharIdx, bestMatchLen);
        hitAny = true;
        pos += bestMatchLen;
      } else {
        this.#applyChineseMistype(null);
        break;
      }
    }

    return hitAny;
  }

  /** 对外输入接口：Tab 取消当前锁敌 */
  cancelLock() {
    if (this.#phase !== 'playing' || this.#pausedExternal) return false;
    if (!this.#lockedId) return false;
    this.#lockedId = null;
    this.#audio?.playUnlock();
    return true;
  }

  /** 对外输入接口：Enter / Space / 点击右侧按钮释放全屏极光 EMP（空屏与词尾 180ms 空格防误烧） */
  triggerEmp({ fromSpace = false } = {}) {
    if (this.#phase !== 'playing' || this.#pausedExternal) return false;
    if (this.#empCharge < 100) return false;
    if (this.#enemies.length === 0) return false;
    if (fromSpace && performance.now() - this.#lastWordFinishTs < 180) return false;

    const c = ARCADE_2002_COPY;
    this.#audio?.unlock();
    this.#audio?.playEmp();

    this.#empCharge = 0;
    this.#empUsed += 1;
    this.#empReadyNotified = false;
    this.#empFlash = 1;
    this.#shake = Math.max(this.#shake, 16);
    this.#hitstopLeft = Math.max(this.#hitstopLeft, 0.055);
    this.#showBanner(c.empCastBanner, 'secondary', 1.8);

    // 发射双层樱粉+冰蓝全屏极光震波环
    const originX = this.#w * 0.5;
    const originY = this.#defenseY + 12;
    const maxR = Math.hypot(this.#w, this.#h) * 1.05;
    this.#empWaves.push({
      x: originX,
      y: originY,
      r: 20,
      maxR,
      life: 0,
      maxLife: 0.72,
    });

    // 清场逻辑：所有普通星舰碎裂；Boss 旗舰击碎 1 层护盾并大幅击退重创
    const survivors = [];
    for (const enemy of this.#enemies) {
      if (enemy.kind === 'boss') {
        enemy.y = Math.max(92, enemy.y - 115);
        enemy.staggerTimer = 2.0;
        enemy.hitFlash = 1;
        this.#spawnShatter(enemy.x, enemy.y, 'secondary', 26);

        if (enemy.shieldStage < enemy.maxShields - 1) {
          const brokenWord = enemy.displayText || enemy.word;
          enemy.shieldStage += 1;
          const nextTier =
            this.#wave >= 8 || enemy.shieldStage >= enemy.maxShields - 1 ? 'long' : 'medium';
          this.#assignWordEntry(enemy, this.#pickUniqueEntry(nextTier));
          if (this.#lockedId === enemy.id) this.#lockedId = null;
          this.#words += 1;
          this.#addScore(180);
          this.#pushKillFeed(brokenWord, 'boss', 180);
          this.#spawnFloater(enemy.x, enemy.y - 34, c.empBossHitFloater, 'secondary');
        } else {
          // 最后一层护盾：中文按字边界削去一半剩余汉字（保留末字），英文保留至少 2 字母
          if (enemy.isChinese && enemy.charEnds?.length) {
            const doneChars = this.#completedCharCount(enemy);
            const totalChars = enemy.charEnds.length;
            if (totalChars - doneChars > 1) {
              const cutChars = Math.max(1, Math.floor((totalChars - doneChars - 1) * 0.55));
              const nextDone = Math.min(totalChars - 1, doneChars + cutChars);
              enemy.typed = enemy.charEnds[nextDone - 1];
            }
          } else {
            const rem = enemy.word.length - enemy.typed;
            if (rem > 2) {
              const cut = Math.floor((rem - 2) * 0.55);
              enemy.typed = Math.min(enemy.word.length - 2, enemy.typed + Math.max(1, cut));
            }
          }
          this.#spawnFloater(enemy.x, enemy.y - 34, c.empBossHitFloater, 'highlight');
        }
        survivors.push(enemy);
      } else {
        if (this.#lockedId === enemy.id) this.#lockedId = null;
        this.#words += 1;
        const pts = enemy.kind === 'comet' ? 160 : 65;
        this.#addScore(pts);
        this.#pushKillFeed(enemy.displayText || enemy.word, enemy.kind, pts);
        this.#spawnShatter(enemy.x, enemy.y, enemy.kind === 'comet' ? 'highlight' : 'primary', 18);
      }
    }
    this.#enemies = survivors;

    // 底部整排键帽同步亮起极光波纹
    for (const k of this.#keysList) {
      k.pressGlow = 0.95;
      k.beamTone = k.col % 2 === 0 ? 'secondary' : 'primary';
    }

    this.#emitAll(true);
    return true;
  }

  #applyLetterHit(enemy, letter) {
    enemy.typed += 1;
    enemy.hitFlash = 1;
    enemy.mistypeTimer = 0;

    // 每次命中的轻微物理击退，Boss 保留稳重压迫感并恪守顶边安全区
    const pushBack = enemy.kind === 'boss' ? 2.2 : enemy.kind === 'comet' ? 0 : 7.5;
    if (pushBack > 0) {
      const minY = enemy.kind === 'boss' ? 92 : 36;
      enemy.y = Math.max(minY, enemy.y - pushBack);
    }

    this.#correctKeys += 1;
    this.#totalKeys += 1;
    this.#combo += 1;
    if (this.#combo > this.#maxCombo) this.#maxCombo = this.#combo;

    // 连击里程碑漂浮字
    if (this.#combo >= 20 && this.#combo % 20 === 0) {
      this.#spawnFloater(
        this.#w * 0.5,
        this.#defenseY - 32,
        ARCADE_2002_COPY.comboMilestoneFloater(this.#combo),
        'highlight',
      );
    }

    // 单键得分与 EMP 充能
    const charPts = 10 + Math.min(20, Math.floor(this.#combo / 5));
    this.#addScore(charPts);
    this.#gainEmp(1.45 + Math.min(0.95, this.#combo * 0.02));

    // 点亮对应水晶键帽并发射炫彩激光
    const beamTone = this.#beamToneFor(enemy);
    const keyObj = this.#keyMap.get(letter);
    const fromX = keyObj ? keyObj.x : this.#w * 0.5;
    const fromY = keyObj ? keyObj.y : this.#defenseY + 24;
    if (keyObj) {
      keyObj.pressGlow = 1;
      keyObj.pressOffset = 1;
      keyObj.missGlow = 0;
      keyObj.beamTone = beamTone;
    }

    this.#beams.push({
      x1: fromX,
      y1: fromY,
      x2: enemy.x,
      y2: enemy.y,
      tone: beamTone,
      life: 0,
      maxLife: 0.175,
    });

    // 键帽微火花 & 命中星爆碎片
    this.#spawnSparks(fromX, fromY - 6, beamTone, 5, 85);
    this.#spawnSparks(enemy.x, enemy.y, beamTone, 9, 155);
    this.#audio?.playKeyHit(this.#combo, enemy.kind === 'comet');

    // 检查是否击碎当前词条
    if (enemy.typed >= enemy.word.length) {
      this.#completeEnemyWord(enemy);
    }

    this.#emitUiOnly();
  }

  #applyChineseHit(enemy, startCharIdx, matchedChars) {
    const prevTyped = enemy.typed;
    const endCharIdx = Math.min(enemy.charEnds.length - 1, startCharIdx + matchedChars - 1);
    const nextTyped = enemy.charEnds[endCharIdx];
    const deltaKeys = Math.max(1, nextTyped - prevTyped);

    enemy.typed = nextTyped;
    enemy.hitFlash = 1;
    enemy.mistypeTimer = 0;

    const pushBack =
      enemy.kind === 'boss'
        ? 2.2 * Math.min(3, matchedChars)
        : enemy.kind === 'comet'
          ? 0
          : Math.min(18, 7.5 * matchedChars);
    if (pushBack > 0) {
      const minY = enemy.kind === 'boss' ? 92 : 36;
      enemy.y = Math.max(minY, enemy.y - pushBack);
    }

    this.#correctKeys += deltaKeys;
    this.#totalKeys += deltaKeys;

    let ptsSum = 0;
    let empSum = 0;
    for (let i = 0; i < deltaKeys; i += 1) {
      this.#combo += 1;
      if (this.#combo > this.#maxCombo) this.#maxCombo = this.#combo;
      if (this.#combo >= 20 && this.#combo % 20 === 0) {
        this.#spawnFloater(
          this.#w * 0.5,
          this.#defenseY - 32,
          ARCADE_2002_COPY.comboMilestoneFloater(this.#combo),
          'highlight',
        );
      }
      ptsSum += 10 + Math.min(20, Math.floor(this.#combo / 5));
      empSum += 1.45 + Math.min(0.95, this.#combo * 0.02);
    }
    this.#addScore(ptsSum);
    this.#gainEmp(empSum);

    // 从命中的每个汉字首字母水晶键帽同步齐射多束炫彩激光！
    const beamTone = this.#beamToneFor(enemy);
    const volleyCount = Math.min(matchedChars, 5);
    for (let i = 0; i < volleyCount; i += 1) {
      const syl = enemy.syllables?.[startCharIdx + i] || enemy.word[prevTyped] || 'a';
      const keyObj = this.#keyMap.get(syl[0]);
      const fromX = keyObj ? keyObj.x : this.#w * 0.5;
      const fromY = keyObj ? keyObj.y : this.#defenseY + 24;
      if (keyObj) {
        keyObj.pressGlow = 1;
        keyObj.pressOffset = 1;
        keyObj.missGlow = 0;
        keyObj.beamTone = beamTone;
      }
      this.#beams.push({
        x1: fromX,
        y1: fromY,
        x2: enemy.x,
        y2: enemy.y,
        tone: beamTone,
        life: 0,
        maxLife: 0.21,
      });
      this.#spawnSparks(fromX, fromY - 6, beamTone, 4, 85);
    }

    for (let i = prevTyped; i < nextTyped; i += 1) {
      const keyObj = this.#keyMap.get(enemy.word[i]);
      if (keyObj) {
        keyObj.pressGlow = Math.max(keyObj.pressGlow, 0.72);
        keyObj.beamTone = beamTone;
      }
    }

    this.#spawnSparks(enemy.x, enemy.y, beamTone, Math.min(18, 8 + matchedChars * 3), 165);
    this.#audio?.playKeyHit(this.#combo, enemy.kind === 'comet');

    if (enemy.typed >= enemy.word.length) {
      this.#completeEnemyWord(enemy);
    }
    this.#emitUiOnly();
  }

  #applyChineseMistype(lockedEnemy) {
    this.#totalKeys += 1;
    this.#combo = 0;
    if (lockedEnemy) {
      lockedEnemy.mistypeTimer = 0.3;
    }
    this.#shake = Math.max(this.#shake, 3.2);
    this.#audio?.playKeyMiss();
    this.#emitUiOnly();
  }

  #applyMistype(letter, lockedEnemy) {
    this.#totalKeys += 1;
    this.#combo = 0;
    const keyObj = this.#keyMap.get(letter);
    if (keyObj) {
      keyObj.missGlow = 1;
      keyObj.pressOffset = 0.7;
    }
    if (lockedEnemy) {
      lockedEnemy.mistypeTimer = 0.3;
    }
    this.#shake = Math.max(this.#shake, 3.2);
    this.#audio?.playKeyMiss();
    this.#emitUiOnly();
  }

  #beamToneFor(enemy) {
    if (enemy.kind === 'comet') return 'highlight';
    if (enemy.kind === 'boss') return 'secondary';
    if (enemy.kind === 'carrier') return 'accent';
    if (enemy.kind === 'cruiser') return 'secondary';
    return 'primary';
  }

  #completeEnemyWord(enemy) {
    const c = ARCADE_2002_COPY;
    const finishedWord = enemy.displayText || enemy.word;
    this.#words += 1;
    this.#lastWordFinishTs = performance.now();

    // Boss 多段护盾机制
    if (enemy.kind === 'boss' && enemy.shieldStage < enemy.maxShields - 1) {
      const segPts = 200 + Math.min(120, this.#combo * 2);
      this.#addScore(segPts);
      this.#gainEmp(14);
      this.#pushKillFeed(finishedWord, 'boss', segPts);

      enemy.shieldStage += 1;
      const nextTier =
        this.#wave >= 8 || enemy.shieldStage >= enemy.maxShields - 1 ? 'long' : 'medium';
      this.#assignWordEntry(enemy, this.#pickUniqueEntry(nextTier));
      enemy.y = Math.max(92, enemy.y - 42);
      enemy.hitFlash = 1;
      this.#hitstopLeft = Math.max(this.#hitstopLeft, 0.036);
      this.#shake = Math.max(this.#shake, 8);
      this.#spawnShatter(enemy.x, enemy.y, 'secondary', 24);
      this.#rings.push({ x: enemy.x, y: enemy.y, r: 16, maxR: 96, tone: 'secondary', life: 0, maxLife: 0.38 });
      this.#spawnFloater(enemy.x, enemy.y - 34, `+${segPts}`, 'secondary');
      this.#audio?.playWordBreak('bossSegment');

      // 每次破盾释放 1–2 艘侧翼短词快艇，把 Boss 战推向高潮
      const escortOffsets = enemy.shieldStage === 1 ? [enemy.x < this.#w * 0.5 ? 92 : -92] : [-96, 96];
      const escortY = Math.max(66, Math.min(enemy.y + 8, this.#defenseY - 180));
      for (const dx of escortOffsets) {
        this.#spawnEnemy('scout', {
          mini: true,
          xOverride: clamp(enemy.x + dx, 58, this.#w - 58),
          yOverride: escortY,
          vxOverride: dx > 0 ? 16 : -16,
          staggerTimer: 0.55,
        });
      }

      this.#emitAll(true);
      return;
    }

    // 彻底击破星舰！
    this.#enemies = this.#enemies.filter((e) => e.id !== enemy.id);
    if (this.#lockedId === enemy.id) this.#lockedId = null;

    let baseBonus = 80;
    let empGain = 6;
    let ringR = 54;
    let shardCount = 16;
    let tone = this.#beamToneFor(enemy);

    if (enemy.kind === 'cruiser') {
      baseBonus = 135;
      empGain = 9;
      ringR = 68;
      shardCount = 22;
    } else if (enemy.kind === 'carrier') {
      baseBonus = 190;
      empGain = 12;
      ringR = 86;
      shardCount = 28;
    } else if (enemy.kind === 'comet') {
      baseBonus = 280;
      empGain = 35;
      ringR = 88;
      shardCount = 30;
    } else if (enemy.kind === 'boss') {
      baseBonus = 340;
      empGain = 30;
      ringR = 175;
      shardCount = 56;
    }

    const comboBonus = Math.min(160, this.#combo * 2);
    const totalBonus = baseBonus + comboBonus;
    this.#addScore(totalBonus);
    this.#gainEmp(empGain);
    this.#pushKillFeed(finishedWord, enemy.kind, totalBonus);

    this.#spawnShatter(enemy.x, enemy.y, tone, shardCount);
    this.#rings.push({
      x: enemy.x,
      y: enemy.y,
      r: 10,
      maxR: ringR,
      tone,
      life: 0,
      maxLife: enemy.kind === 'boss' ? 0.65 : 0.34,
    });

    if (enemy.kind === 'boss') {
      this.#hitstopLeft = Math.max(this.#hitstopLeft, 0.072);
      this.#shake = Math.max(this.#shake, 18);
      this.#empFlash = 0.72;
      this.#rings.push({
        x: enemy.x,
        y: enemy.y,
        r: 18,
        maxR: 260,
        tone: 'primary',
        life: 0,
        maxLife: 0.78,
      });
      this.#spawnFloater(enemy.x, enemy.y - 24, `+${totalBonus}`, 'highlight');
      this.#audio?.playWordBreak('bossKill');

      // Boss 击破瞬间连锁引爆场上残存护航小怪并清空本波出怪队列
      this.#spawnQueue = [];
      for (const escort of this.#enemies) {
        if (this.#lockedId === escort.id) this.#lockedId = null;
        this.#words += 1;
        const chainPts = escort.kind === 'comet' ? 140 : 50;
        this.#addScore(chainPts);
        this.#pushKillFeed(escort.displayText || escort.word, escort.kind, chainPts);
        this.#spawnShatter(escort.x, escort.y, 'secondary', 16);
        this.#rings.push({
          x: escort.x,
          y: escort.y,
          r: 8,
          maxR: 52,
          tone: 'secondary',
          life: 0,
          maxLife: 0.34,
        });
      }
      this.#enemies = [];
    } else if (enemy.kind === 'comet') {
      this.#shake = Math.max(this.#shake, 6);
      this.#spawnFloater(enemy.x, enemy.y - 16, c.cometBonusFloater, 'highlight');
      this.#audio?.playWordBreak('comet');
    } else if (enemy.kind === 'carrier') {
      this.#shake = Math.max(this.#shake, 7.5);
      this.#spawnFloater(enemy.x, enemy.y - 16, c.carrierSplitFloater, 'accent');
      this.#audio?.playWordBreak('carrier');
      // 裂解双艇安全上弹：强制上移 + 保底横向间距 ≥ 104px + 0.65s 缓冲读词窗口
      const pad = 54;
      const minSep = 104;
      let lx = enemy.x - 58;
      let rx = enemy.x + 58;
      if (lx < pad) {
        lx = pad;
        rx = Math.min(this.#w - pad, lx + minSep);
      } else if (rx > this.#w - pad) {
        rx = this.#w - pad;
        lx = Math.max(pad, rx - minSep);
      }
      const spawnY = Math.max(56, Math.min(enemy.y - 52, this.#defenseY - 155));
      const pairs = [
        { x: lx, vx: -18 },
        { x: rx, vx: 18 },
      ];
      for (const p of pairs) {
        this.#spawnEnemy('scout', {
          mini: true,
          xOverride: p.x,
          yOverride: spawnY,
          vxOverride: p.vx,
          staggerTimer: 0.65,
        });
      }
    } else {
      this.#shake = Math.max(this.#shake, 3.8);
      this.#spawnFloater(enemy.x, enemy.y - 12, `+${totalBonus}`, tone);
      this.#audio?.playWordBreak(enemy.kind);
    }

    this.#emitAll(true);
  }

  #gainEmp(amount) {
    if (this.#empCharge >= 100) return;
    this.#empCharge = Math.min(100, this.#empCharge + amount);
    if (this.#empCharge >= 100 && !this.#empReadyNotified) {
      this.#empReadyNotified = true;
      this.#spawnFloater(
        this.#w * 0.5,
        this.#defenseY - 46,
        ARCADE_2002_COPY.empReadyFloater,
        'secondary',
      );
    }
  }

  #addScore(points) {
    const add = Math.max(0, Math.round(points));
    // 防御性夹紧至后端反作弊校验安全包络内（MAX_SCORE = 2_000_000）
    const safeCap = Math.min(
      2_000_000,
      this.#words * 900 + this.#wave * 4000 + this.#maxCombo * 160 + 3800,
    );
    this.#score = Math.min(safeCap, this.#score + add);
  }

  #pushKillFeed(word, kind, points) {
    this.#recentKills.unshift({
      id: this.#nextId++,
      word,
      kind,
      points,
    });
    if (this.#recentKills.length > 5) {
      this.#recentKills.length = 5;
    }
  }

  #showBanner(text, tone = 'primary', duration = 2.0) {
    this.#bannerText = text;
    this.#bannerTone = tone;
    this.#bannerTimer = duration;
  }

  #spawnSparks(x, y, tone, count, speed) {
    for (let i = 0; i < count; i += 1) {
      if (this.#particles.length >= MAX_PARTICLES) this.#particles.shift();
      const ang = rand(0, TAU);
      const spd = rand(speed * 0.32, speed);
      this.#particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: rand(1.4, 3.2),
        tone,
        life: 0,
        maxLife: rand(0.22, 0.52),
      });
    }
  }

  #spawnShatter(x, y, tone, count) {
    this.#spawnSparks(x, y, tone, Math.min(20, Math.ceil(count * 0.7)), 210);
    for (let i = 0; i < count; i += 1) {
      if (this.#shards.length >= MAX_SHARDS) this.#shards.shift();
      const ang = rand(0, TAU);
      const spd = rand(55, 240);
      this.#shards.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - rand(10, 45),
        size: rand(3.5, 9.5),
        rot: rand(0, TAU),
        vRot: rand(-8, 8),
        petal: i % 4 === 0,
        tone: i % 5 === 0 ? 'white' : i % 3 === 0 ? 'secondary' : tone,
        life: 0,
        maxLife: rand(0.38, 0.85),
      });
    }
  }

  #spawnFloater(x, y, text, tone = 'primary') {
    if (this.#floaters.length >= MAX_FLOATERS) this.#floaters.shift();
    this.#floaters.push({
      x: clamp(x, 76, this.#w - 76),
      y: clamp(y, 44, this.#defenseY - 24),
      vy: -36,
      text,
      tone,
      life: 0,
      maxLife: 1.05,
    });
  }

  #damageShield(enemy) {
    const heavy = enemy.kind === 'boss';
    const dmg = heavy ? 2 : 1;
    this.#shield = Math.max(0, this.#shield - dmg);
    this.#combo = 0;
    this.#shieldFlash = 1;
    this.#shake = Math.max(this.#shake, heavy ? 18 : 11);
    this.#spawnShatter(enemy.x, this.#defenseY - 10, 'danger', heavy ? 34 : 18);
    this.#spawnFloater(
      enemy.x,
      this.#defenseY - 34,
      ARCADE_2002_COPY.shieldDamagedFloater,
      'danger',
    );
    this.#audio?.playShieldHit(heavy);

    if (this.#lockedId === enemy.id) this.#lockedId = null;

    if (this.#shield <= 0) {
      this.#triggerGameOver();
    } else {
      this.#emitAll(true);
    }
  }

  #triggerGameOver() {
    this.#phase = 'gameover';
    this.#waveCheckpoint = null;
    this.#lockedId = null;
    this.#spawnQueue = [];
    this.#emitAll(true);
    const state = this.getHubState();
    const wpm = state.meta.wpm;
    const accuracy = state.meta.accuracy;
    const grade = computeTypingGrade(wpm, accuracy, this.#wave);
    this.#callbacks.onGameOver?.(state, {
      grade,
      wpm,
      accuracy,
      maxCombo: this.#maxCombo,
      wave: this.#wave,
      words: this.#words,
      empUsed: this.#empUsed,
      variant: this.#variant,
      score: state.score,
    });
  }

  #update(dt, nowTs) {
    // 氛围背景在准备/结算态依然柔缓流淌，外部暂停时完全定格保护战场
    if (this.#pausedExternal) return;

    this.#time += dt;
    this.#updateAmbience(dt);

    // 键帽余晖始终自然衰减
    for (const k of this.#keysList) {
      if (k.pressGlow > 0) k.pressGlow = Math.max(0, k.pressGlow - dt * 3.1);
      if (k.pressOffset > 0) k.pressOffset = Math.max(0, k.pressOffset - dt * 7.5);
      if (k.missGlow > 0) k.missGlow = Math.max(0, k.missGlow - dt * 3.6);
    }

    if (this.#shake > 0) this.#shake = Math.max(0, this.#shake - dt * 34);
    if (this.#shieldFlash > 0) this.#shieldFlash = Math.max(0, this.#shieldFlash - dt * 2.4);
    if (this.#empFlash > 0) this.#empFlash = Math.max(0, this.#empFlash - dt * 2.1);
    if (this.#bannerTimer > 0) this.#bannerTimer = Math.max(0, this.#bannerTimer - dt);

    this.#updateVfx(dt);

    if (this.#phase !== 'playing') return;

    // 击破顿帧（仅冻结物理推进 35–72ms，保持特效畅爽）
    if (this.#hitstopLeft > 0) {
      this.#hitstopLeft = Math.max(0, this.#hitstopLeft - dt);
      return;
    }

    this.#runElapsedMs += dt * 1000;
    if (this.#typingStarted && this.#enemies.length > 0) {
      this.#typingElapsedSec += dt;
    }

    // 波次出怪（自适应快手节奏补怪，杜绝高速盲打干等）
    if (this.#spawnQueue.length > 0) {
      this.#spawnTimer -= dt;
      if (this.#enemies.length === 0 && this.#spawnTimer > 0.25) {
        this.#spawnTimer = 0.22;
      } else if (this.#wave >= 2 && this.#enemies.length <= 1 && this.#spawnTimer > 0.48) {
        this.#spawnTimer = 0.45;
      }
      if (this.#spawnTimer <= 0) {
        const next = this.#spawnQueue.shift();
        this.#spawnEnemy(next.kind, { bossName: next.bossName });
        this.#spawnTimer = this.#spawnQueue[0]?.delay ?? 0.6;
      }
    }

    // 推进场上星舰
    const remaining = [];
    for (const enemy of this.#enemies) {
      if (enemy.hitFlash > 0) enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 4.8);
      if (enemy.mistypeTimer > 0) enemy.mistypeTimer = Math.max(0, enemy.mistypeTimer - dt);
      if (enemy.staggerTimer > 0) enemy.staggerTimer = Math.max(0, enemy.staggerTimer - dt);

      const slowFactor = enemy.staggerTimer > 0 ? 0.32 : 1;

      // 记录淡淡下坠星迹
      enemy.trail.push({ x: enemy.x, y: enemy.y });
      if (enemy.trail.length > (enemy.kind === 'comet' ? 14 : 7)) {
        enemy.trail.shift();
      }

      if (enemy.kind === 'comet') {
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;
        enemy.angle += enemy.spin * dt;
        // 流星飞离屏幕两侧不伤护盾
        if (enemy.x < -56 || enemy.x > this.#w + 56 || enemy.y > this.#defenseY - 12) {
          if (this.#lockedId === enemy.id) this.#lockedId = null;
          continue;
        }
      } else {
        const sway =
          enemy.kind === 'boss'
            ? Math.sin(this.#time * 0.9 + enemy.driftPhase) * 26
            : enemy.kind === 'carrier'
              ? Math.sin(this.#time * 1.3 + enemy.driftPhase) * 14
              : enemy.vx;
        enemy.x += sway * dt * slowFactor;
        enemy.y += enemy.vy * dt * slowFactor;
        enemy.angle += enemy.spin * dt;

        // 温柔约束在安全边距内，不撞出边缘
        const pad = enemy.kind === 'boss' ? 88 : 54;
        if (enemy.x < pad) {
          enemy.x = pad;
          enemy.vx = Math.abs(enemy.vx);
        } else if (enemy.x > this.#w - pad) {
          enemy.x = this.#w - pad;
          enemy.vx = -Math.abs(enemy.vx);
        }

        // 撞击防线
        if (enemy.y + enemy.radius >= this.#defenseY - 4) {
          this.#damageShield(enemy);
          if (this.#phase !== 'playing') return;
          continue;
        }
      }

      remaining.push(enemy);
    }
    this.#enemies = remaining;

    // 波次清空后优雅进入下一波并自动落盘波次检查点
    if (this.#spawnQueue.length === 0 && this.#enemies.length === 0) {
      this.#waveClearBuffer += dt;
      if (this.#waveClearBuffer >= 0.85) {
        const clearBonus = Math.min(1800, this.#wave * 150);
        this.#addScore(clearBonus);
        this.#prepareWave(this.#wave + 1);
        this.#waveCheckpoint = this.#buildCheckpointSnapshot();
        if (this.#waveCheckpoint) {
          this.#callbacks.onCheckpoint?.(this.#waveCheckpoint);
        }
        this.#emitAll(true);
      }
    }

    // 节流同步顶栏 HUD 与右侧遥测（约 8Hz）
    if (nowTs - this.#lastUiEmitTs >= 120) {
      this.#lastUiEmitTs = nowTs;
      this.#emitUiOnly();
    }
    if (nowTs - this.#lastStateEmitTs >= 420) {
      this.#lastStateEmitTs = nowTs;
      this.#callbacks.onHubState?.(this.getHubState());
    }
  }

  #updateAmbience(dt) {
    for (const p of this.#petals) {
      p.x += (p.vx + Math.sin(this.#time * 1.1 + p.swayPhase) * 14) * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      if (p.y > this.#h + 14) {
        p.y = -14;
        p.x = Math.random() * this.#w;
      }
      if (p.x < -18) p.x = this.#w + 14;
      if (p.x > this.#w + 18) p.x = -14;
    }
  }

  #updateVfx(dt) {
    this.#beams = this.#beams.filter((b) => {
      b.life += dt;
      return b.life < b.maxLife;
    });

    this.#particles = this.#particles.filter((p) => {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      return p.life < p.maxLife;
    });

    this.#shards = this.#shards.filter((s) => {
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 150 * dt;
      s.vx *= 0.97;
      s.rot += s.vRot * dt;
      return s.life < s.maxLife;
    });

    this.#rings = this.#rings.filter((r) => {
      r.life += dt;
      const t = r.life / r.maxLife;
      r.r = r.maxR * (1 - (1 - t) * (1 - t));
      return r.life < r.maxLife;
    });

    this.#empWaves = this.#empWaves.filter((w) => {
      w.life += dt;
      const t = w.life / w.maxLife;
      w.r = 24 + (w.maxR - 24) * (1 - Math.pow(1 - t, 3));
      return w.life < w.maxLife;
    });

    this.#floaters = this.#floaters.filter((f) => {
      f.life += dt;
      f.y += f.vy * dt;
      f.vy *= 0.95;
      return f.life < f.maxLife;
    });
  }

  #computeWpm() {
    if (this.#correctKeys <= 0) return 0;
    const effectiveSec = Math.max(3.0, this.#typingElapsedSec);
    const raw = Math.round((this.#correctKeys / 5) / (effectiveSec / 60));
    return clamp(raw, 1, 320);
  }

  #computeAccuracy() {
    if (this.#totalKeys <= 0) return 100;
    return clamp(Math.round((this.#correctKeys / this.#totalKeys) * 100), 0, 100);
  }

  getUiSnapshot() {
    const wpm = this.#computeWpm();
    const accuracy = this.#computeAccuracy();
    return {
      phase: this.#phase,
      variant: this.#variant,
      score: this.#score,
      wave: this.#wave,
      words: this.#words,
      wpm,
      accuracy,
      combo: this.#combo,
      maxCombo: this.#maxCombo,
      shield: this.#shield,
      maxShield: MAX_SHIELD,
      empCharge: Math.round(this.#empCharge),
      empReady: this.#empCharge >= 100,
      empUsed: this.#empUsed,
      recentKills: this.#recentKills,
    };
  }

  getHubState() {
    const c = ARCADE_2002_COPY;
    const wpm = this.#computeWpm();
    const accuracy = this.#computeAccuracy();
    const variantSpec = c.variants[this.#variant] || c.variants.geek;
    const canSubmit = this.#score > 0 && this.#words > 0;
    const safeWpm = canSubmit ? clamp(wpm || 1, 1, 320) : wpm;

    return {
      score: this.#score,
      canSubmit,
      canUndo: false,
      variant: this.#variant,
      variantLabel: variantSpec.label,
      durationMs: Math.round(this.#runElapsedMs),
      meta: {
        wave: clamp(this.#wave, 1, 200),
        words: clamp(this.#words, 0, 20_000),
        wpm: clamp(safeWpm, 0, 320),
        accuracy: clamp(accuracy, 0, 100),
        maxCombo: clamp(this.#maxCombo, 0, 50_000),
        empUsed: clamp(this.#empUsed, 0, 500),
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: this.#score.toLocaleString('en-US'), tone: 'primary' },
        { key: 'wpm', label: c.wpmLabel, value: c.wpmUnit(wpm), tone: 'secondary' },
        { key: 'wave', label: c.waveLabel, value: c.waveUnit(this.#wave), tone: 'default' },
      ],
    };
  }

  #emitUiOnly() {
    this.#callbacks.onUiTick?.(this.getUiSnapshot());
  }

  #emitAll(forceHub = false) {
    this.#emitUiOnly();
    if (forceHub) {
      this.#lastStateEmitTs = performance.now();
      this.#callbacks.onHubState?.(this.getHubState());
    }
  }

  // ==================== 2002.webp 美学 Canvas 2D 渲染管线 ====================

  #toneCh(tone) {
    const ch = this.#palette.ch;
    switch (tone) {
      case 'secondary': return ch.secondary;
      case 'secondaryStrong': return ch.secondaryStrong;
      case 'accent': return ch.accent;
      case 'highlight': return ch.highlight;
      case 'warn': return ch.warn;
      case 'danger': return ch.danger;
      case 'success': return ch.success;
      case 'white': return ch.white;
      default: return ch.primary;
    }
  }

  #render() {
    const ctx = this.#ctx;
    if (!ctx) return;
    const w = this.#w;
    const h = this.#h;

    ctx.save();
    if (this.#shake > 0.2) {
      const sx = (Math.random() - 0.5) * this.#shake;
      const sy = (Math.random() - 0.5) * this.#shake;
      ctx.translate(sx, sy);
    }

    this.#drawSkyAndAurora(ctx, w, h);
    this.#drawStarsAndPetals(ctx);
    this.#drawDefenseHorizon(ctx, w);
    this.#drawEmpWaves(ctx);
    this.#drawLaserBeams(ctx);
    this.#drawEnemies(ctx);
    this.#drawShardsAndParticles(ctx);
    this.#drawCrystalKeyboard(ctx, w, h);
    this.#drawWordPlates(ctx);
    this.#drawFloatersAndBanner(ctx, w);
    this.#drawScreenFlashes(ctx, w, h);

    ctx.restore();
  }

  #drawSkyAndAurora(ctx, w, h) {
    const ch = this.#palette.ch;

    // 1. 复绘离屏预烘焙的深邃夜空主渐变与底座星光反光（1 次 blit 替代 2 次全屏渐变）
    if (this.#skyCache) {
      ctx.drawImage(this.#skyCache, 0, 0, w, h);
    } else {
      ctx.fillStyle = withAlpha(ch.bgBottom, 1);
      ctx.fillRect(0, 0, w, h);
    }

    // 3. 两层流淌极光色带（lighter 柔和叠加，贴合 2002.webp）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const t = this.#time;

    const ribbons = [
      {
        baseY: this.#defenseY * 0.28,
        amp: 34,
        bandH: 96,
        speed: 0.28,
        c1: mixCh(ch.primary, ch.success, 0.42),
        c2: ch.secondary,
        alpha: 0.15,
      },
      {
        baseY: this.#defenseY * 0.44,
        amp: 28,
        bandH: 78,
        speed: -0.21,
        c1: ch.accent,
        c2: ch.glow,
        alpha: 0.12,
      },
    ];

    for (const rb of ribbons) {
      const grad = ctx.createLinearGradient(0, rb.baseY - rb.bandH, w, rb.baseY + rb.bandH);
      grad.addColorStop(0, withAlpha(rb.c1, 0));
      grad.addColorStop(0.25, withAlpha(rb.c1, rb.alpha));
      grad.addColorStop(0.62, withAlpha(rb.c2, rb.alpha * 1.15));
      grad.addColorStop(1, withAlpha(rb.c2, 0));

      ctx.beginPath();
      const steps = 14;
      for (let i = 0; i <= steps; i += 1) {
        const px = (i / steps) * w;
        const py =
          rb.baseY +
          Math.sin(i * 0.68 + t * rb.speed) * rb.amp +
          Math.cos(i * 0.35 - t * rb.speed * 0.7) * 14;
        if (i === 0) ctx.moveTo(px, py - rb.bandH * 0.5);
        else ctx.lineTo(px, py - rb.bandH * 0.5);
      }
      for (let i = steps; i >= 0; i -= 1) {
        const px = (i / steps) * w;
        const py =
          rb.baseY +
          Math.sin(i * 0.68 + t * rb.speed + 0.5) * rb.amp +
          Math.cos(i * 0.35 - t * rb.speed * 0.7) * 14;
        ctx.lineTo(px, py + rb.bandH * 0.5);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();
  }

  #drawStarsAndPetals(ctx) {
    const ch = this.#palette.ch;
    const t = this.#time;

    // 闪烁星辰
    for (const s of this.#stars) {
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      const color = this.#toneCh(s.tint);
      ctx.fillStyle = withAlpha(color, tw * 0.85);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();

      if (s.sparkle) {
        const arm = s.r * (2.6 + tw * 1.8);
        ctx.strokeStyle = withAlpha(ch.white, tw * 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(s.x - arm, s.y);
        ctx.lineTo(s.x + arm, s.y);
        ctx.moveTo(s.x, s.y - arm);
        ctx.lineTo(s.x, s.y + arm);
        ctx.stroke();
      }
    }

    // 飘落发光樱花瓣
    for (const p of this.#petals) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      const scaleY = 0.58 + 0.42 * Math.cos(t * 2.1 + p.swayPhase);
      ctx.scale(1, scaleY);

      ctx.beginPath();
      ctx.moveTo(0, -p.size);
      ctx.bezierCurveTo(p.size * 0.9, -p.size * 0.4, p.size * 0.75, p.size * 0.8, 0, p.size);
      ctx.bezierCurveTo(-p.size * 0.75, p.size * 0.8, -p.size * 0.9, -p.size * 0.4, 0, -p.size);
      ctx.fillStyle = withAlpha(ch.glow, p.alpha);
      ctx.fill();
      ctx.restore();
    }
  }

  #drawDefenseHorizon(ctx, w) {
    const ch = this.#palette.ch;
    const y = this.#defenseY;
    const dangerRatio = this.#enemies.reduce((acc, e) => {
      if (e.kind === 'comet') return acc;
      const prox = clamp((e.y - (y - 160)) / 160, 0, 1);
      return Math.max(acc, prox);
    }, 0);

    const lineCh = dangerRatio > 0.45 ? ch.danger : this.#empCharge >= 100 ? ch.secondary : ch.primary;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createLinearGradient(0, y, w, y);
    grad.addColorStop(0, withAlpha(lineCh, 0.04));
    grad.addColorStop(0.2, withAlpha(lineCh, 0.36 + dangerRatio * 0.35));
    grad.addColorStop(0.5, withAlpha(ch.white, 0.45 + dangerRatio * 0.3));
    grad.addColorStop(0.8, withAlpha(lineCh, 0.36 + dangerRatio * 0.35));
    grad.addColorStop(1, withAlpha(lineCh, 0.04));

    ctx.strokeStyle = grad;
    ctx.lineWidth = this.#empCharge >= 100 ? 2.4 : 1.5;
    ctx.beginPath();
    ctx.moveTo(18, y + 6);
    ctx.quadraticCurveTo(w * 0.5, y - 6, w - 18, y + 6);
    ctx.stroke();

    // 满能 EMP 弧线流光呼吸
    if (this.#empCharge >= 100) {
      const pulse = 0.25 + 0.25 * Math.sin(this.#time * 6.5);
      ctx.strokeStyle = withAlpha(ch.glow, pulse);
      ctx.lineWidth = 8;
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawEmpWaves(ctx) {
    if (!this.#empWaves.length) return;
    const ch = this.#palette.ch;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const wv of this.#empWaves) {
      const t = wv.life / wv.maxLife;
      const alpha = (1 - t) * 0.85;

      // 外圈樱粉光环
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.r, 0, TAU);
      ctx.strokeStyle = withAlpha(ch.secondary, alpha);
      ctx.lineWidth = 14 * (1 - t * 0.65);
      ctx.stroke();

      // 中圈冰蓝极光
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, Math.max(8, wv.r - 18), 0, TAU);
      ctx.strokeStyle = withAlpha(ch.primary, alpha * 0.85);
      ctx.lineWidth = 7 * (1 - t * 0.5);
      ctx.stroke();

      // 内圈流金细环
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, Math.max(6, wv.r - 32), 0, TAU);
      ctx.strokeStyle = withAlpha(ch.highlight, alpha * 0.7);
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawLaserBeams(ctx) {
    if (!this.#beams.length) return;
    const ch = this.#palette.ch;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (const b of this.#beams) {
      const t = b.life / b.maxLife;
      const alpha = 1 - t * t;
      const tone = this.#toneCh(b.tone);

      // 宽柔外发光束
      ctx.strokeStyle = withAlpha(tone, alpha * 0.36);
      ctx.lineWidth = 13 * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      // 中层等离子彩束
      ctx.strokeStyle = withAlpha(tone, alpha * 0.86);
      ctx.lineWidth = 4.5 * (1 - t * 0.4);
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      // 锐利纯白核心束
      ctx.strokeStyle = withAlpha(ch.white, alpha * 0.95);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      // 键帽起爆星芒 + 命中星芒
      this.#drawStarburst(ctx, b.x1, b.y1, 16 * alpha, tone, alpha);
      this.#drawStarburst(ctx, b.x2, b.y2, 22 * alpha, tone, alpha);
    }

    ctx.restore();
  }

  #drawStarburst(ctx, x, y, size, toneCh, alpha) {
    const white = this.#palette.ch.white;
    const rad = ctx.createRadialGradient(x, y, 0, x, y, size);
    rad.addColorStop(0, withAlpha(white, alpha * 0.95));
    rad.addColorStop(0.35, withAlpha(toneCh, alpha * 0.65));
    rad.addColorStop(1, withAlpha(toneCh, 0));
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
    ctx.fill();

    // 四向星芒十字闪光
    ctx.strokeStyle = withAlpha(white, alpha * 0.85);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x - size * 1.1, y);
    ctx.lineTo(x + size * 1.1, y);
    ctx.moveTo(x, y - size * 1.1);
    ctx.lineTo(x, y + size * 1.1);
    ctx.stroke();
  }

  #drawEnemies(ctx) {
    for (const enemy of this.#enemies) {
      this.#drawEnemyTrail(ctx, enemy);
      const isLocked = enemy.id === this.#lockedId;
      if (isLocked) {
        this.#drawLockReticle(ctx, enemy);
      }

      if (enemy.kind === 'boss') this.#drawBossShip(ctx, enemy, isLocked);
      else if (enemy.kind === 'carrier') this.#drawCarrierShip(ctx, enemy, isLocked);
      else if (enemy.kind === 'cruiser') this.#drawCruiserShip(ctx, enemy, isLocked);
      else if (enemy.kind === 'comet') this.#drawCometShip(ctx, enemy, isLocked);
      else this.#drawScoutShip(ctx, enemy, isLocked);
    }
  }

  #drawEnemyTrail(ctx, enemy) {
    if (enemy.trail.length < 2) return;
    const tone = this.#toneCh(this.#beamToneFor(enemy));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 1; i < enemy.trail.length; i += 1) {
      const a = enemy.trail[i - 1];
      const b = enemy.trail[i];
      const frac = i / enemy.trail.length;
      ctx.strokeStyle = withAlpha(tone, frac * (enemy.kind === 'comet' ? 0.55 : 0.28));
      ctx.lineWidth = (enemy.kind === 'comet' ? 6.5 : enemy.kind === 'boss' ? 12 : 4) * frac;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawLockReticle(ctx, enemy) {
    const ch = this.#palette.ch;
    const r = enemy.radius + 14 + Math.sin(this.#time * 7) * 2;
    const tone = enemy.mistypeTimer > 0 ? ch.danger : ch.primary;

    ctx.save();
    ctx.translate(enemy.x, enemy.y);

    // 旋转虚线星轨外环
    ctx.save();
    ctx.rotate(this.#time * 1.4);
    ctx.strokeStyle = withAlpha(tone, 0.85);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // 反向旋转四象限角标
    ctx.save();
    ctx.rotate(-this.#time * 0.9);
    ctx.strokeStyle = withAlpha(ch.secondary, 0.9);
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i += 1) {
      const ang = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 5, ang - 0.18, ang + 0.18);
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  /** 1. 菱晶侦察体（呼应 2002.webp 下坠冰蓝菱晶） */
  #drawScoutShip(ctx, e, isLocked) {
    const ch = this.#palette.ch;
    const r = e.radius;
    const main = e.hitFlash > 0.2 ? ch.white : ch.primary;
    const rim = isLocked ? ch.white : ch.primary;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 外棱晶轮廓（长菱六边形）
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.35);
    ctx.lineTo(r * 0.72, -r * 0.32);
    ctx.lineTo(r * 0.62, r * 0.55);
    ctx.lineTo(0, r * 1.25);
    ctx.lineTo(-r * 0.62, r * 0.55);
    ctx.lineTo(-r * 0.72, -r * 0.32);
    ctx.closePath();

    const grad = ctx.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, withAlpha(ch.white, 0.82));
    grad.addColorStop(0.35, withAlpha(main, 0.78));
    grad.addColorStop(1, withAlpha(ch.primaryStrong, 0.84));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = withAlpha(rim, isLocked ? 0.95 : 0.78);
    ctx.lineWidth = isLocked ? 2 : 1.4;
    ctx.stroke();

    // 内部晶面切线与高光棱
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.35);
    ctx.lineTo(0, r * 1.25);
    ctx.moveTo(-r * 0.72, -r * 0.32);
    ctx.lineTo(0, r * 0.15);
    ctx.lineTo(r * 0.72, -r * 0.32);
    ctx.strokeStyle = withAlpha(ch.white, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();
  }

  /** 2. 双翼星龛护卫舰（樱粉双翼水晶 prism） */
  #drawCruiserShip(ctx, e, isLocked) {
    const ch = this.#palette.ch;
    const r = e.radius;
    const bodyCh = e.hitFlash > 0.2 ? ch.white : ch.secondary;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 左/右双翼棱片
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * r * 0.35, -r * 0.55);
      ctx.lineTo(dir * r * 1.35, -r * 0.1);
      ctx.lineTo(dir * r * 1.0, r * 0.85);
      ctx.lineTo(dir * r * 0.38, r * 0.35);
      ctx.closePath();
      ctx.fillStyle = withAlpha(bodyCh, 0.42);
      ctx.fill();
      ctx.strokeStyle = withAlpha(ch.glow, 0.82);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 中央菱核主体
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.2);
    ctx.lineTo(r * 0.65, -r * 0.2);
    ctx.lineTo(r * 0.52, r * 0.62);
    ctx.lineTo(0, r * 1.15);
    ctx.lineTo(-r * 0.52, r * 0.62);
    ctx.lineTo(-r * 0.65, -r * 0.2);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, -r, 0, r);
    grad.addColorStop(0, withAlpha(ch.white, 0.88));
    grad.addColorStop(0.45, withAlpha(bodyCh, 0.82));
    grad.addColorStop(1, withAlpha(ch.secondaryStrong, 0.9));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = withAlpha(isLocked ? ch.white : ch.glow, 0.92);
    ctx.lineWidth = isLocked ? 2 : 1.4;
    ctx.stroke();

    // 晶核星点
    ctx.fillStyle = withAlpha(ch.white, 0.9);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  /** 3. 六棱星花母舰（旋转星瓣棱堡，击破裂解出 2 艘快艇） */
  #drawCarrierShip(ctx, e, isLocked) {
    const ch = this.#palette.ch;
    const r = e.radius;
    const coreCh = e.hitFlash > 0.2 ? ch.white : ch.accent;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 缓慢旋转的 6 瓣外圈水晶花棱
    ctx.save();
    ctx.rotate(this.#time * 0.75 + e.driftPhase);
    for (let i = 0; i < 6; i += 1) {
      ctx.save();
      ctx.rotate((i * TAU) / 6);
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.22);
      ctx.lineTo(r * 0.3, -r * 0.55);
      ctx.lineTo(0, -r * 0.35);
      ctx.lineTo(-r * 0.3, -r * 0.55);
      ctx.closePath();
      ctx.fillStyle = withAlpha(i % 2 === 0 ? ch.secondary : ch.primary, 0.52);
      ctx.fill();
      ctx.strokeStyle = withAlpha(ch.white, 0.62);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 中央六棱核心堡体
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const ang = (i * TAU) / 6 - Math.PI / 2;
      const px = Math.cos(ang) * r * 0.72;
      const py = Math.sin(ang) * r * 0.72;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const grad = ctx.createRadialGradient(0, -4, 2, 0, 0, r * 0.8);
    grad.addColorStop(0, withAlpha(ch.white, 0.92));
    grad.addColorStop(0.5, withAlpha(coreCh, 0.86));
    grad.addColorStop(1, withAlpha(ch.accent, 0.72));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = withAlpha(isLocked ? ch.white : ch.secondary, 0.9);
    ctx.lineWidth = isLocked ? 2.2 : 1.5;
    ctx.stroke();

    ctx.restore();
  }

  /** 4. 流金流星词（横斜掠过上空，击破奖 +35% EMP） */
  #drawCometShip(ctx, e, isLocked) {
    const ch = this.#palette.ch;
    const r = e.radius;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 外部流金光晕
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.9);
    halo.addColorStop(0, withAlpha(ch.highlight, 0.7));
    halo.addColorStop(0.5, withAlpha(ch.warn, 0.28));
    halo.addColorStop(1, withAlpha(ch.warn, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.9, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 四角流金星钻
    ctx.rotate(Math.sin(this.#time * 4 + e.driftPhase) * 0.22);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.2);
    ctx.lineTo(r * 0.45, -r * 0.35);
    ctx.lineTo(r * 1.15, 0);
    ctx.lineTo(r * 0.45, r * 0.35);
    ctx.lineTo(0, r * 1.2);
    ctx.lineTo(-r * 0.45, r * 0.35);
    ctx.lineTo(-r * 1.15, 0);
    ctx.lineTo(-r * 0.45, -r * 0.35);
    ctx.closePath();

    ctx.fillStyle = withAlpha(e.hitFlash > 0.2 ? ch.white : ch.highlight, 0.95);
    ctx.fill();
    ctx.strokeStyle = withAlpha(isLocked ? ch.white : ch.warn, 0.95);
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  /** 5. 星渊旗舰 Boss（宏伟多翼水晶旗舰 + 3 段护盾晶体指示器） */
  #drawBossShip(ctx, e, isLocked) {
    const ch = this.#palette.ch;
    const r = e.radius;
    const shieldsLeft = e.maxShields - e.shieldStage;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 极光力场光环
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const aura = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 2.1);
    aura.addColorStop(0, withAlpha(ch.secondary, 0.36));
    aura.addColorStop(0.55, withAlpha(ch.accent, 0.16));
    aura.addColorStop(1, withAlpha(ch.bgBottom, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2.1, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 外翼晶体（随剩余护盾层数显现）
    for (const dir of [-1, 1]) {
      if (shieldsLeft >= 2) {
        ctx.beginPath();
        ctx.moveTo(dir * r * 0.72, -r * 0.55);
        ctx.lineTo(dir * r * 1.95, -r * 0.22);
        ctx.lineTo(dir * r * 1.65, r * 0.58);
        ctx.lineTo(dir * r * 0.78, r * 0.35);
        ctx.closePath();
        ctx.fillStyle = withAlpha(ch.primary, 0.45);
        ctx.fill();
        ctx.strokeStyle = withAlpha(ch.primary, 0.92);
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      // 内侧主翼
      ctx.beginPath();
      ctx.moveTo(dir * r * 0.38, -r * 0.82);
      ctx.lineTo(dir * r * 1.32, -r * 0.05);
      ctx.lineTo(dir * r * 1.05, r * 0.78);
      ctx.lineTo(dir * r * 0.42, r * 0.42);
      ctx.closePath();
      ctx.fillStyle = withAlpha(ch.secondary, 0.56);
      ctx.fill();
      ctx.strokeStyle = withAlpha(ch.glow, 0.92);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 中央旗舰主棱冠
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.15);
    ctx.lineTo(r * 0.68, -r * 0.38);
    ctx.lineTo(r * 0.58, r * 0.52);
    ctx.lineTo(0, r * 1.02);
    ctx.lineTo(-r * 0.58, r * 0.52);
    ctx.lineTo(-r * 0.68, -r * 0.38);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, -r, 0, r);
    grad.addColorStop(0, withAlpha(ch.white, 0.95));
    grad.addColorStop(0.35, withAlpha(e.hitFlash > 0.2 ? ch.white : ch.secondary, 0.9));
    grad.addColorStop(0.8, withAlpha(ch.accent, 0.88));
    grad.addColorStop(1, withAlpha(ch.bgBottom, 0.95));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = withAlpha(isLocked ? ch.highlight : ch.white, 0.95);
    ctx.lineWidth = isLocked ? 2.4 : 1.8;
    ctx.stroke();

    // 核心脉动棱心
    const corePulse = 0.78 + 0.22 * Math.sin(this.#time * 6);
    ctx.fillStyle = withAlpha(ch.highlight, corePulse);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.38);
    ctx.lineTo(r * 0.26, 0);
    ctx.lineTo(0, r * 0.38);
    ctx.lineTo(-r * 0.26, 0);
    ctx.closePath();
    ctx.fill();

    // 旗舰上方名称微标 + 3 段水晶护盾胶囊（补深描边确保激光爆闪时锐利可读）
    ctx.font = `700 10.5px ${this.#palette.fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = withAlpha(ch.bgBottom, 0.9);
    ctx.strokeText(e.bossName, 0, -r * 1.28);
    ctx.fillStyle = withAlpha(ch.highlight, 0.96);
    ctx.fillText(e.bossName, 0, -r * 1.28);

    const pipW = 16;
    const pipGap = 5;
    const totalPipW = e.maxShields * pipW + (e.maxShields - 1) * pipGap;
    const pipStartX = -totalPipW * 0.5;
    const pipY = -r * 1.2;
    for (let i = 0; i < e.maxShields; i += 1) {
      const alive = i < shieldsLeft;
      ctx.fillStyle = alive ? withAlpha(ch.secondary, 0.95) : withAlpha(ch.white, 0.16);
      ctx.beginPath();
      ctx.roundRect(pipStartX + i * (pipW + pipGap), pipY, pipW, 4, 2);
      ctx.fill();
    }

    ctx.restore();
  }

  #drawShardsAndParticles(ctx) {
    const ch = this.#palette.ch;

    // 冲击波光环
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of this.#rings) {
      const t = r.life / r.maxLife;
      const alpha = (1 - t) * 0.78;
      ctx.strokeStyle = withAlpha(this.#toneCh(r.tone), alpha);
      ctx.lineWidth = 3 * (1 - t * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
    }

    // 粒子星芒
    for (const p of this.#particles) {
      const t = p.life / p.maxLife;
      const alpha = 1 - t;
      ctx.fillStyle = withAlpha(this.#toneCh(p.tone), alpha * 0.9);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - t * 0.4), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 飞溅菱晶碎片与樱花瓣
    for (const s of this.#shards) {
      const t = s.life / s.maxLife;
      const alpha = 1 - t * t;
      const color = this.#toneCh(s.tone);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      if (s.petal) {
        ctx.beginPath();
        ctx.ellipse(0, 0, s.size * 0.72, s.size * 0.36, 0, 0, TAU);
        ctx.fillStyle = withAlpha(ch.glow, alpha * 0.9);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -s.size);
        ctx.lineTo(s.size * 0.45, 0);
        ctx.lineTo(0, s.size * 0.85);
        ctx.lineTo(-s.size * 0.45, 0);
        ctx.closePath();
        ctx.fillStyle = withAlpha(color, alpha * 0.88);
        ctx.fill();
        ctx.strokeStyle = withAlpha(ch.white, alpha * 0.65);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** 绘制底部 3 排高透菱面水晶键帽防线（静态底盘离屏 1 次 blit，每帧仅重绘 1–3 颗活跃键帽，提速 95%！） */
  #drawCrystalKeyboard(ctx, w, h) {
    const ch = this.#palette.ch;
    const locked = this.#findLockedEnemy();
    const nextChar = locked ? locked.word[locked.typed] : '';

    if (this.#kbdCache) {
      ctx.drawImage(this.#kbdCache, 0, this.#defenseY, w, h - this.#defenseY);
    }

    const fontPx = clamp(Math.round(this.#keysList[0]?.h * 0.46 || 12), 10, 14);
    ctx.font = `700 ${fontPx}px ${this.#palette.fontMono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const k of this.#keysList) {
      const isNext = nextChar && k.ch === nextChar;
      const glow = k.pressGlow;
      const miss = k.missGlow;
      if (!isNext && glow <= 0.02 && miss <= 0.02 && k.pressOffset <= 0.01 && this.#kbdCache) {
        continue;
      }

      const pressY = k.pressOffset * 3;
      const x = k.x - k.w * 0.5;
      const y = k.y - k.h * 0.5 + pressY;

      const baseCh = this.#toneCh(k.tint);
      const activeCh = miss > 0.1 ? ch.danger : glow > 0.08 ? this.#toneCh(k.beamTone) : baseCh;

      // 击键时的绽放底光（待敲键帽统一流金光晕，与词牌锁敌金标上下呼应）
      if (glow > 0.05 || isNext) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const radSize = k.w * (0.72 + glow * 0.48);
        const aura = ctx.createRadialGradient(k.x, k.y + pressY, 2, k.x, k.y + pressY, radSize);
        const auraCh = glow > 0.05 ? activeCh : ch.highlight;
        const auraAlpha = glow > 0.05 ? glow * 0.65 : 0.26 + 0.14 * Math.sin(this.#time * 7);
        aura.addColorStop(0, withAlpha(auraCh, auraAlpha));
        aura.addColorStop(1, withAlpha(auraCh, 0));
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(k.x, k.y + pressY, radSize, 0, TAU);
        ctx.fill();
        ctx.restore();
      }

      const rOuter = 6;
      const shellGrad = ctx.createLinearGradient(x, y, x, y + k.h);
      shellGrad.addColorStop(0, withAlpha(activeCh, 0.24 + glow * 0.5 + (isNext ? 0.14 : 0)));
      shellGrad.addColorStop(1, withAlpha(ch.bgBottom, 0.86));
      ctx.fillStyle = shellGrad;
      ctx.beginPath();
      ctx.roundRect(x, y, k.w, k.h, rOuter);
      ctx.fill();

      const inset = 3;
      const topGrad = ctx.createLinearGradient(x + inset, y + inset, x + inset, y + k.h - inset);
      topGrad.addColorStop(0, withAlpha(ch.white, 0.18 + glow * 0.42 + (isNext ? 0.12 : 0)));
      topGrad.addColorStop(1, withAlpha(activeCh, 0.12 + glow * 0.35));
      ctx.fillStyle = topGrad;
      ctx.beginPath();
      ctx.roundRect(x + inset, y + inset - 1, k.w - inset * 2, k.h - inset * 2, Math.max(3, rOuter - 2));
      ctx.fill();

      ctx.strokeStyle =
        miss > 0.1
          ? withAlpha(ch.danger, 0.9)
          : glow > 0.08
            ? withAlpha(ch.white, 0.92)
            : isNext
              ? withAlpha(ch.highlight, 0.92)
              : withAlpha(baseCh, 0.48);
      ctx.lineWidth = glow > 0.08 || isNext ? 1.6 : 1;
      ctx.beginPath();
      ctx.roundRect(x, y, k.w, k.h, rOuter);
      ctx.stroke();

      ctx.fillStyle =
        glow > 0.12 || isNext
          ? withAlpha(ch.white, 0.98)
          : withAlpha(ch.inkInverse, 0.78);
      ctx.fillText(k.ch.toUpperCase(), k.x, k.y + pressY);
    }
  }

  /** 高对比度浮空词牌渲染（锁敌优先锚定+置顶、多轮防重叠分离+偏移连线、未锁暖金首字母、非目标降噪） */
  #drawWordPlates(ctx) {
    if (!this.#enemies.length) return;
    const ch = this.#palette.ch;
    const hasLocked = this.#lockedId !== null && this.#enemies.some((e) => e.id === this.#lockedId);

    // 1. 先计算每个词牌的基础尺寸与理想位置（英文单层 / 中文双层汉字+拼音，误键晃动先加再 clamp）
    const layouts = this.#enemies.map((e) => {
      const isLocked = e.id === this.#lockedId;
      const padX = isLocked ? 13 : 10;
      let fontSize = isLocked ? 15.5 : e.kind === 'boss' ? 15 : 13.5;
      let hanziSize = 0;
      let pinyinSize = 0;
      let hanziFont = '';
      let pinyinFont = '';
      let hanziW = 0;
      let pinyinW = 0;
      let boxW = 44;
      let boxH = isLocked ? 28 : 24;

      if (e.isChinese && e.syllables?.length) {
        hanziSize = isLocked ? 17 : e.kind === 'boss' ? 16 : 14.5;
        pinyinSize = isLocked ? 11.5 : 10.5;
        const hanziFamily = this.#variant === 'poetry' ? this.#palette.fontSerif : this.#palette.fontSans;
        hanziFont = `700 ${hanziSize}px ${hanziFamily}`;
        pinyinFont = `700 ${pinyinSize}px ${this.#palette.fontMono}`;

        ctx.font = hanziFont;
        const chars = [...e.displayText];
        hanziW = ctx.measureText(e.displayText).width + Math.max(0, chars.length - 1) * 1.2;

        ctx.font = pinyinFont;
        pinyinW = ctx.measureText(e.syllables.join(' ')).width;

        boxW = Math.max(60, Math.max(hanziW, pinyinW) + padX * 2);
        boxH = isLocked ? 45 : 39;
      } else {
        ctx.font = `700 ${fontSize}px ${this.#palette.fontMono}`;
        const textW = ctx.measureText(e.word).width;
        boxW = Math.max(44, textW + padX * 2);
      }

      const shakeX =
        e.mistypeTimer > 0
          ? Math.sin(e.mistypeTimer * 68) * 6 * (e.mistypeTimer / 0.3)
          : 0;

      const px = clamp(e.x + shakeX, boxW * 0.5 + 10, this.#w - boxW * 0.5 - 10);
      let idealY = e.y + e.radius + (e.kind === 'boss' ? 22 : 16) + (e.isChinese ? 7 : 0);
      if (idealY + boxH * 0.5 > this.#defenseY - 6) {
        idealY = e.y - e.radius - boxH * 0.5 - 8;
      }
      idealY = clamp(idealY, boxH * 0.5 + 6, this.#defenseY - boxH * 0.5 - 6);

      return {
        enemy: e,
        isLocked,
        fontSize,
        hanziSize,
        pinyinSize,
        hanziFont,
        pinyinFont,
        hanziW,
        pinyinW,
        padX,
        boxW,
        boxH,
        px,
        py: idealY,
        idealY,
        dangerProx: e.kind !== 'comet' && e.y > this.#defenseY - 125,
      };
    });

    // 2. 锁敌词牌优先写入 placedBoxes（确保活跃输入目标零漂移），其余按 y 顺位多轮防重叠分离
    const layoutOrder = [...layouts].sort((a, b) => {
      if (a.isLocked) return -1;
      if (b.isLocked) return 1;
      return a.enemy.y - b.enemy.y;
    });

    const placedBoxes = [];
    for (const item of layoutOrder) {
      if (!item.isLocked) {
        const minY = item.boxH * 0.5 + 6;
        const maxY = this.#defenseY - item.boxH * 0.5 - 6;
        for (let pass = 0; pass < 4; pass += 1) {
          let moved = false;
          for (const box of placedBoxes) {
            const overlapX = Math.abs(item.px - box.x) < (item.boxW + box.w) * 0.5 + 5;
            const overlapY = Math.abs(item.py - box.y) < (item.boxH + box.h) * 0.5 + 4;
            if (!overlapX || !overlapY) continue;
            // 优先向下推让；若贴近防线则向上推让
            const downY = box.y + (item.boxH + box.h) * 0.5 + 5;
            const upY = box.y - (item.boxH + box.h) * 0.5 - 5;
            if (downY <= maxY) {
              item.py = downY;
            } else {
              item.py = clamp(upY, minY, maxY);
            }
            moved = true;
          }
          if (!moved) break;
        }
      }
      placedBoxes.push({ x: item.px, y: item.py, w: item.boxW, h: item.boxH });
    }

    // 3. 锁敌放最后绘制，确保最高 Z 层级永不被遮挡
    const drawOrder = [...layouts].sort((a, b) => {
      if (a.isLocked) return 1;
      if (b.isLocked) return -1;
      return a.enemy.y - b.enemy.y;
    });

    for (const item of drawOrder) {
      const { enemy: e, isLocked, fontSize, padX, boxW, boxH, px, py, idealY, dangerProx } = item;
      const left = px - boxW * 0.5;
      const top = py - boxH * 0.5;
      const word = e.word;

      ctx.save();
      // 存在锁敌时，非锁定且非危急目标适度降噪，拉开视觉焦点
      if (hasLocked && !isLocked && !dangerProx) {
        ctx.globalAlpha = 0.58;
      }

      // 若避撞偏移超过 22px，绘制细指回连线确保星舰归属清晰
      const shiftDist = Math.abs(py - idealY);
      if (shiftDist > 22) {
        const edgeY = py > e.y ? top : top + boxH;
        ctx.save();
        ctx.strokeStyle = withAlpha(isLocked ? ch.secondary : ch.primary, 0.45);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(px, edgeY);
        ctx.lineTo(e.x, e.y + (py > e.y ? e.radius * 0.7 : -e.radius * 0.7));
        ctx.stroke();
        ctx.restore();
      }

      ctx.font = `700 ${fontSize}px ${this.#palette.fontMono}`;

      // 词牌深曜石玻璃背板（危急临近防线时叠加珊瑚红呼吸警戒底色与发光边框）
      const dangerPulse = dangerProx ? 0.5 + 0.5 * Math.sin(this.#time * 12) : 0;
      if (dangerProx) {
        ctx.fillStyle = withAlpha(mixCh(ch.bgBottom, ch.danger, 0.24 + dangerPulse * 0.14), 0.94);
      } else {
        ctx.fillStyle = isLocked
          ? withAlpha(ch.bgBottom, 0.95)
          : withAlpha(ch.bgBottom, 0.86);
      }
      ctx.beginPath();
      ctx.roundRect(left, top, boxW, boxH, 9);
      ctx.fill();

      // 词牌描边颜色按状态语义区分（危急态用零 shadowBlur 的双层柔光外描边替代高斯模糊）
      let borderStyle = withAlpha(ch.primary, 0.72);
      if (e.mistypeTimer > 0) {
        borderStyle = withAlpha(mixCh(ch.danger, ch.white, 0.25), 0.98);
      } else if (dangerProx) {
        ctx.strokeStyle = withAlpha(ch.danger, 0.34 + dangerPulse * 0.24);
        ctx.lineWidth = 5.5;
        ctx.stroke();
        borderStyle = withAlpha(mixCh(ch.danger, ch.white, 0.34), 0.8 + dangerPulse * 0.2);
      } else if (isLocked) {
        borderStyle = withAlpha(ch.secondary, 0.98);
      } else if (e.kind === 'comet') {
        borderStyle = withAlpha(ch.highlight, 0.88);
      } else if (e.kind === 'boss') {
        borderStyle = withAlpha(ch.secondary, 0.82);
      }

      ctx.strokeStyle = borderStyle;
      ctx.lineWidth = isLocked || dangerProx ? 2 : 1.25;
      ctx.stroke();

      if (e.isChinese && e.syllables?.length && e.charEnds?.length) {
        this.#drawChinesePlateText(ctx, item, top);
      } else {
        // 英文单层逐段绘制：已敲前缀（退后冰蓝） / 下一字符（锁敌流金高光聚焦；未锁冰白蓝扫读） / 剩余字符（纯白）
        const typedStr = word.slice(0, e.typed);
        const nextChar = word[e.typed] || '';
        const restStr = word.slice(e.typed + 1);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        let cursorX = left + padX;
        const textY = py + 0.5;

        if (typedStr) {
          ctx.fillStyle = withAlpha(ch.primary, 0.46);
          ctx.fillText(typedStr, cursorX, textY);
          cursorX += ctx.measureText(typedStr).width;
        }

        if (nextChar) {
          const nextW = ctx.measureText(nextChar).width;
          if (isLocked) {
            const isMiss = e.mistypeTimer > 0;
            // 锁敌下一待敲字符：全场最高视觉焦点（流金高光胶囊 + 樱粉底划线；误键瞬闪珊瑚红）
            ctx.fillStyle = isMiss ? withAlpha(ch.danger, 0.52) : withAlpha(ch.highlight, 0.24);
            ctx.beginPath();
            ctx.roundRect(cursorX - 2, top + 4, nextW + 4, boxH - 8, 4);
            ctx.fill();

            ctx.fillStyle = isMiss ? withAlpha(ch.white, 1) : withAlpha(ch.highlight, 1);
            ctx.fillText(nextChar, cursorX, textY);

            ctx.fillStyle = isMiss ? withAlpha(ch.danger, 0.98) : withAlpha(ch.glow, 0.98);
            ctx.fillRect(cursorX - 1, top + boxH - 5, nextW + 2, 2.2);
          } else {
            // 未锁定时清澈冰白蓝高亮首字母，毫秒级扫读入口而不抢锁敌金标风头
            ctx.fillStyle = withAlpha(mixCh(ch.primary, ch.white, 0.45), 0.98);
            ctx.fillText(nextChar, cursorX, textY);
          }
          cursorX += nextW;
        }

        if (restStr) {
          ctx.fillStyle = withAlpha(ch.inkInverse, isLocked ? 0.96 : 0.88);
          ctx.fillText(restStr, cursorX, textY);
        }
      }

      ctx.restore();
    }
  }

  /** 中文双层浮空词牌文字绘制：上层醒目汉字（已完成青金辉光 / 当前字高亮 / 未敲纯白），下层等宽拼音导引。 */
  #drawChinesePlateText(ctx, item, top) {
    const ch = this.#palette.ch;
    const { enemy: e, isLocked, hanziFont, pinyinFont, hanziW, pinyinW, px, boxH } = item;
    const isMiss = e.mistypeTimer > 0;
    const chars = [...e.displayText];

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    // 1. 上层：大号汉字（居中排布，每完成一个音节即刻点亮对应汉字）
    ctx.font = hanziFont;
    const hanziY = top + (isLocked ? 15.5 : 13.5);
    const charGap = 1.2;
    let hx = px - hanziW * 0.5;

    for (let i = 0; i < chars.length; i += 1) {
      const charStr = chars[i];
      const cw = ctx.measureText(charStr).width;
      const charStart = i === 0 ? 0 : e.charEnds[i - 1];
      const charEnd = e.charEnds[i];
      const isDone = e.typed >= charEnd;
      const isActive = e.typed >= charStart && e.typed < charEnd;

      if (isDone) {
        // 已击中完成汉字：通透青金霓虹点亮
        ctx.fillStyle = withAlpha(ch.primary, 0.18);
        ctx.beginPath();
        ctx.roundRect(hx - 1.5, top + 3.5, cw + 3, isLocked ? 22 : 19, 4);
        ctx.fill();
        ctx.fillStyle = withAlpha(mixCh(ch.primary, ch.highlight, 0.42), 0.98);
        ctx.fillText(charStr, hx, hanziY);
      } else if (isActive) {
        if (isLocked) {
          ctx.fillStyle = isMiss ? withAlpha(ch.danger, 0.46) : withAlpha(ch.highlight, 0.22);
          ctx.beginPath();
          ctx.roundRect(hx - 1.5, top + 3.5, cw + 3, 22, 4);
          ctx.fill();
          ctx.fillStyle = isMiss ? withAlpha(ch.white, 1) : withAlpha(ch.highlight, 1);
          ctx.fillText(charStr, hx, hanziY);
          ctx.fillStyle = isMiss ? withAlpha(ch.danger, 0.98) : withAlpha(ch.glow, 0.98);
          ctx.fillRect(hx - 1, top + 24.5, cw + 2, 2);
        } else {
          ctx.fillStyle = withAlpha(mixCh(ch.primary, ch.white, 0.52), 0.98);
          ctx.fillText(charStr, hx, hanziY);
        }
      } else {
        ctx.fillStyle = withAlpha(ch.inkInverse, isLocked ? 0.98 : 0.9);
        ctx.fillText(charStr, hx, hanziY);
      }

      hx += cw + charGap;
    }

    // 2. 下层：紧凑等宽分节拼音导引（ye ying fei xue）
    ctx.font = pinyinFont;
    const pinyinY = top + boxH - (isLocked ? 9.5 : 8.5);
    const spaceW = ctx.measureText(' ').width;
    let pxCursor = px - pinyinW * 0.5;
    let rawOffset = 0;

    for (let sIdx = 0; sIdx < e.syllables.length; sIdx += 1) {
      if (sIdx > 0) pxCursor += spaceW;
      const syl = e.syllables[sIdx];
      for (let j = 0; j < syl.length; j += 1) {
        const letter = syl[j];
        const lw = ctx.measureText(letter).width;
        const gIdx = rawOffset + j;
        if (gIdx < e.typed) {
          ctx.fillStyle = withAlpha(ch.primary, 0.5);
          ctx.fillText(letter, pxCursor, pinyinY);
        } else if (gIdx === e.typed) {
          if (isLocked) {
            ctx.fillStyle = isMiss ? withAlpha(ch.danger, 0.54) : withAlpha(ch.highlight, 0.28);
            ctx.beginPath();
            ctx.roundRect(pxCursor - 1.2, pinyinY - 7, lw + 2.4, 14, 3);
            ctx.fill();
            ctx.fillStyle = isMiss ? withAlpha(ch.white, 1) : withAlpha(ch.highlight, 1);
            ctx.fillText(letter, pxCursor, pinyinY);
          } else {
            ctx.fillStyle = withAlpha(mixCh(ch.primary, ch.white, 0.45), 0.92);
            ctx.fillText(letter, pxCursor, pinyinY);
          }
        } else {
          ctx.fillStyle = withAlpha(ch.inkInverse, isLocked ? 0.76 : 0.62);
          ctx.fillText(letter, pxCursor, pinyinY);
        }
        pxCursor += lw;
      }
      rawOffset += syl.length;
    }
  }

  #drawFloatersAndBanner(ctx, w) {
    const ch = this.#palette.ch;

    // 漂浮战报字（补深色描边，激光爆闪时依然清晰锐利）
    for (const f of this.#floaters) {
      const t = f.life / f.maxLife;
      const alpha = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
      ctx.save();
      ctx.font = `700 13px ${this.#palette.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = withAlpha(ch.bgBottom, alpha * 0.88);
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = withAlpha(this.#toneCh(f.tone), alpha);
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 顶部波次 / Boss / EMP 仪式横幅
    if (this.#bannerTimer > 0 && this.#bannerText) {
      const alpha = clamp(this.#bannerTimer / 0.45, 0, 1);
      const toneCh = this.#toneCh(this.#bannerTone);
      ctx.save();
      ctx.font = `700 14px ${this.#palette.fontSerif}`;
      const textW = ctx.measureText(this.#bannerText).width;
      const pillW = textW + 34;
      const pillH = 32;
      const bx = (w - pillW) * 0.5;
      const by = 18;

      ctx.fillStyle = withAlpha(ch.bgBottom, 0.82 * alpha);
      ctx.beginPath();
      ctx.roundRect(bx, by, pillW, pillH, 999);
      ctx.fill();

      ctx.strokeStyle = withAlpha(toneCh, 0.78 * alpha);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = withAlpha(ch.inkInverse, alpha);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.#bannerText, w * 0.5, by + pillH * 0.5);
      ctx.restore();
    }
  }

  #drawScreenFlashes(ctx, w, h) {
    const ch = this.#palette.ch;

    if (this.#shieldFlash > 0.02) {
      const rad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.22, w * 0.5, h * 0.5, w * 0.72);
      rad.addColorStop(0, withAlpha(ch.danger, 0));
      rad.addColorStop(1, withAlpha(ch.danger, this.#shieldFlash * 0.42));
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, w, h);
    }

    if (this.#empFlash > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = withAlpha(ch.glow, this.#empFlash * 0.24);
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }
}
