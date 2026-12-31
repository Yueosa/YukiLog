/**
 * 《夜樱 2099》星轨自动防线 Canvas 2D 核心引擎（v3 策划大师全审 × 高光美术升级版）。
 * - 固定子步物理（≤0.016s）+ 连续线段扫掠防高速隧穿 + 钳制回旋星刃零震荡；
 * - 严格屏内实体化跃迁出怪 + 成阵编队 + 全 6 把武器均衡 DPS 与归一化过载/遗物伤害；
 * - 2 阶段星渊 Boss（50% 血转二阶段狂暴 + 可击落/反推能量球 + 击破 75ms 顿帧与星渊坍缩清场）；
 * - 精致暗夜樱吹雪高对比美术：星云底幕、飘落樱瓣、additive 发光滤镜、弹道拖尾、6 套专属华丽炮台剪影、
 *   深曜石色敌机外壳与玩家高明度光弹彻底分离、冰霜霜壳/斩杀线刻度/双卡星轨共鸣/战败 DPS 复盘。
 */

import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';
import {
  computeBuildStats,
  findCard2099,
  findRelic2099,
  rollBossRelicDraft,
  rollWaveDraft,
} from './cards.js';
import { findWeapon2099 } from './weapons.js';
import { readArcadePalette, withAlpha } from '../../theme-tokens.js';

export const WORLD_W = 720;
export const WORLD_H = 620;

const TAU = Math.PI * 2;
const MAX_STEP = 0.016;
const MAX_SUBSTEPS = 12;
const MAX_PARTICLES = 320;
const MAX_FLOATERS = 75;
const MAX_RINGS = 48;
const KB_DR_TABLE = Object.freeze([1.0, 0.45, 0.18, 0]);
const KB_DECAY_SEC = 2.6;
const KB_IMMUNE_SEC = 1.8;
const OVERDRIVE_AUTO_DELAY = 2.5;
const SHIELDER_AURA_RADIUS = 128;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

function distSq(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function pointToSegDistSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return distSq(px, py, ax, ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return distSq(px, py, bx, by);
  const t = c1 / c2;
  return distSq(px, py, ax + vx * t, ay + vy * t);
}

function computeLeadAngle(sx, sy, target, projSpeed) {
  const dx = target.x - sx;
  const dy = target.y - sy;
  const dist = Math.hypot(dx, dy);
  const t = clamp(dist / Math.max(120, projSpeed), 0, 0.65);
  const px = target.x + (target.vx || 0) * t;
  const py = target.y + (target.vy || 0) * t;
  return Math.atan2(py - sy, px - sx);
}

export class Sakura2099Engine {
  #canvas = null;
  #ctx = null;
  #bgCache = null;
  #palette = null;
  #audio = null;
  #callbacks = {};

  #w = WORLD_W;
  #h = WORLD_H;
  #dpr = 1;
  #renderScaleX = 1;
  #renderScaleY = 1;
  #rafId = 0;
  #lastTs = 0;
  #time = 0;
  #runElapsedMs = 0;
  #hitstopLeft = 0;

  #phase = 'idle'; // 'idle' | 'playing' | 'draft' | 'gameover'
  #pausedExternal = false;
  #transitionPaused = false;
  #stopped = false;
  #speedMult = 1;
  #targetMode = 'nearest';

  #weaponId = 'bow';
  #cardCounts = new Map();
  #ownedRelics = new Map(); // Map<id, level>：支持 Boss 遗物升阶，绝无空点废遗物
  #knownSynergies = new Set();
  #stats = null;

  #wave = 1;
  #waveEvent = null;
  #isBossWave = false;
  #bossDefeatedThisWave = false;
  #bossName = '';
  #waveClearBuffer = 0;

  #score = 0;
  #kills = 0;
  #bossesKilled = 0;
  #maxCrit = 0;
  #dmgBreakdown = { main: 0, dot: 0, relic: 0, patrol: 0 };

  #vampCounter = 0;
  #shield = 100;
  #shieldFlash = 0;
  #shake = 0;

  // 热能过载系统（归一化充能 + 手动 Space 脉冲释放 / 2.5s 自动兜底）
  #overdriveCharge = 0;
  #overdriveReady = false;
  #overdriveAutoDelay = 0;
  #overdriveLeft = 0;
  #overdriveMax = 6.0;
  #critChargeCd = 0;

  // 手动强制集火（按住 +25% 增伤 + 战术锁定环）
  #focusActive = false;
  #focusX = 0;
  #focusY = 0;
  #focusTargetId = null;

  // 波次队列与提示
  #spawnQueue = [];
  #spawnTimer = 0;
  #waveBannerText = '';
  #waveBannerTimer = 0;
  #meteorTimer = 8;

  // 实体与背景氛围层
  #nextEntityId = 1;
  #stars = [];
  #petals = []; // 飘落发光樱瓣（桜吹雪氛围）
  #enemies = [];
  #shieldLinks = []; // 护盾支援机实时青色链接线
  #bossOrbs = []; // Boss 二阶段能量球 + 狙击艇可拦截等离子弹
  #projectiles = [];
  #waves = [];
  #aftershockQueue = [];
  #scorchZones = [];
  #vortexZones = [];
  #clouds = [];
  #blades = [];
  #patrolBlades = [];
  #beams = [];
  #subLaserBeam = null;
  #arcEffects = [];
  #impactRings = [];
  #meteors = [];
  #particles = [];
  #floaters = [];
  #laserDmgAccum = new Map(); // 合并激光高频跳字，拒绝屏幕白糊

  // 炮台动效与副系统冷却
  #turretAngle = -Math.PI / 2;
  #turretRecoil = 0;
  #muzzleFlash = 0;
  #fireCooldown = 0;
  #subWaveCooldown = 1.6;
  #subArcCooldown = 1.1;
  #twinDroneCooldown = 0.5;

  #draft = null;
  #lastStateEmitTs = 0;
  #waveCheckpoint = null;

  #onVisibility = () => {
    this.#syncLoop();
  };

  #onTransition = (event) => {
    this.#transitionPaused = Boolean(event?.detail?.active);
    this.#syncLoop();
  };

  constructor({ canvas, audio, callbacks }) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    this.#audio = audio;
    this.#callbacks = callbacks || {};
    this.#palette = readArcadePalette(this.#canvas);
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('yukilog:transition-state', this.#onTransition);
    this.#seedBackdrop();
    this.resize(canvas.clientWidth || WORLD_W, canvas.clientHeight || WORLD_H);
  }

  get phase() { return this.#phase; }
  get weaponId() { return this.#weaponId; }
  get stats() { return this.#stats; }
  get cardCounts() { return this.#cardCounts; }
  get ownedRelics() { return this.#ownedRelics; }
  get speedMult() { return this.#speedMult; }
  get targetMode() { return this.#targetMode; }
  get draft() { return this.#draft; }
  get overdriveReady() { return this.#overdriveReady; }

  setExternalPaused(paused) {
    this.#pausedExternal = Boolean(paused);
    if (this.#pausedExternal) this.#focusActive = false;
    this.#syncLoop();
  }

  #canAnimate() {
    if (this.#stopped || this.#pausedExternal || this.#transitionPaused || document.hidden) return false;
    if (this.#phase === 'playing') return true;
    if (this.#phase === 'idle') return false;
    // draft / gameover 仅在残余特效播完前续帧，播完立刻静帧 0 功耗
    return this.#particles.length > 0 || this.#impactRings.length > 0 || this.#floaters.length > 0;
  }

  #syncLoop() {
    if (this.#canAnimate()) {
      this.#startLoop();
    } else if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
      this.#lastTs = 0;
    }
  }

  setSpeedMult(mult) {
    this.#speedMult = mult >= 3 ? 3 : mult >= 2 ? 2 : 1;
    if (this.#waveCheckpoint) {
      this.#waveCheckpoint = { ...this.#waveCheckpoint, speedMult: this.#speedMult };
      this.#callbacks.onCheckpoint?.({ ...this.#waveCheckpoint });
    }
    this.#emitUiSnapshot(true);
  }

  setTargetMode(mode) {
    if (['nearest', 'strongest', 'lowest'].includes(mode)) {
      this.#targetMode = mode;
      if (this.#waveCheckpoint) {
        this.#waveCheckpoint = { ...this.#waveCheckpoint, targetMode: this.#targetMode };
        this.#callbacks.onCheckpoint?.({ ...this.#waveCheckpoint });
      }
      this.#emitUiSnapshot(true);
    }
  }

  resize(displayW, displayH) {
    const dw = Math.max(240, Math.round(displayW || WORLD_W));
    const dh = Math.max(206, Math.round(displayH || WORLD_H));
    // 封顶 DPR 1.5（高分屏像素量直降 44%）；物理逻辑空间永久锁死 WORLD_W × WORLD_H！
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const backingW = Math.round(dw * dpr);
    const backingH = Math.round(dh * dpr);
    if (
      this.#canvas.width === backingW &&
      this.#canvas.height === backingH &&
      dpr === this.#dpr &&
      this.#bgCache
    ) {
      return;
    }
    this.#dpr = dpr;
    this.#canvas.width = backingW;
    this.#canvas.height = backingH;
    this.#renderScaleX = backingW / WORLD_W;
    this.#renderScaleY = backingH / WORLD_H;
    if (!this.#bgCache) {
      this.#rebuildBgCache();
    }
    if (!this.#stars.length) {
      this.#seedBackdrop();
    }
    this.#draw();
  }

  #rebuildBgCache() {
    const w = WORLD_W;
    const h = WORLD_H;
    const cacheScale = 1.5;
    const p = this.#palette;
    if (!p) return;

    if (!this.#bgCache) this.#bgCache = document.createElement('canvas');
    this.#bgCache.width = Math.round(w * cacheScale);
    this.#bgCache.height = Math.round(h * cacheScale);
    const bctx = this.#bgCache.getContext('2d');
    if (!bctx) return;

    bctx.save();
    bctx.scale(cacheScale, cacheScale);

    // 1. 深邃夜空渐变 + 双层静态星云（仅 resize 时烘焙一次，60fps 主循环零渐变分配）
    const bgGrad = bctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, p.bgBottom);
    bgGrad.addColorStop(0.5, p.bgTop);
    bgGrad.addColorStop(1, p.bgBottom);
    bctx.fillStyle = bgGrad;
    bctx.fillRect(0, 0, w, h);

    const neb1 = bctx.createRadialGradient(w * 0.22, h * 0.22, 10, w * 0.22, h * 0.22, w * 0.45);
    neb1.addColorStop(0, `${p.accent}1f`);
    neb1.addColorStop(1, 'transparent');
    bctx.fillStyle = neb1;
    bctx.fillRect(0, 0, w, h);

    const neb2 = bctx.createRadialGradient(w * 0.78, h * 0.34, 10, w * 0.78, h * 0.34, w * 0.42);
    neb2.addColorStop(0, `${p.secondary}19`);
    neb2.addColorStop(1, 'transparent');
    bctx.fillStyle = neb2;
    bctx.fillRect(0, 0, w, h);

    // 2. 星轨航道能量壁与测距弧
    const { left, right } = this.#laneBounds();
    bctx.strokeStyle = `${p.primary}20`;
    bctx.lineWidth = 1.1;
    bctx.setLineDash([5, 9]);
    bctx.beginPath();
    bctx.moveTo(left - 20, 16);
    bctx.lineTo(left - 20, this.#shieldLineY());
    bctx.moveTo(right + 20, 16);
    bctx.lineTo(right + 20, this.#shieldLineY());
    bctx.stroke();
    bctx.setLineDash([]);

    const tPos = this.#turretPos();
    bctx.strokeStyle = `${p.primary}14`;
    for (const r of [165, 320, 475]) {
      bctx.beginPath();
      bctx.arc(tPos.x, tPos.y, r, Math.PI * 1.12, Math.PI * 1.88);
      bctx.stroke();
    }

    bctx.restore();
  }

  #turretPos() {
    return { x: this.#w * 0.5, y: this.#h - 62 };
  }

  #shieldLineY() {
    return this.#h - 102;
  }

  #shieldYAt(x) {
    const t = clamp(x / Math.max(1, this.#w), 0, 1);
    const arc = 4 * t * (1 - t);
    return this.#shieldLineY() - arc * 14;
  }

  #laneBounds() {
    const margin = Math.max(44, this.#w * 0.1);
    return { left: margin, right: this.#w - margin };
  }

  #seedBackdrop() {
    const starCount = Math.min(78, Math.max(40, Math.round((this.#w * this.#h) / 7800)));
    this.#stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * this.#w,
      y: Math.random() * this.#h,
      r: randRange(0.6, 1.9),
      phase: Math.random() * TAU,
      speed: randRange(0.7, 2.2),
      tint: Math.random() > 0.62 ? 'sakura' : 'sky',
    }));

    // 柔和飘落夜樱花瓣（桜吹雪氛围）
    this.#petals = Array.from({ length: 16 }, () => ({
      x: Math.random() * this.#w,
      y: Math.random() * this.#h,
      vx: randRange(-14, -5),
      vy: randRange(12, 26),
      size: randRange(3.5, 6.5),
      rot: Math.random() * TAU,
      rotSpd: randRange(-1.4, 1.4),
      alpha: randRange(0.16, 0.36),
    }));
  }

  startRun(weaponId) {
    this.#stopped = false;
    this.#palette = readArcadePalette(this.#canvas);
    this.#rebuildBgCache();
    this.#weaponId = findWeapon2099(weaponId).id;
    this.#cardCounts = new Map();
    this.#ownedRelics = new Map();
    this.#knownSynergies = new Set();
    this.#stats = computeBuildStats(this.#weaponId, this.#cardCounts, this.#ownedRelics);

    this.#wave = 1;
    this.#waveEvent = null;
    this.#isBossWave = false;
    this.#bossDefeatedThisWave = false;
    this.#bossName = '';
    this.#waveClearBuffer = 0;
    this.#hitstopLeft = 0;

    this.#score = 0;
    this.#kills = 0;
    this.#bossesKilled = 0;
    this.#maxCrit = 0;
    this.#dmgBreakdown = { main: 0, dot: 0, relic: 0, patrol: 0 };
    this.#vampCounter = 0;
    this.#shield = this.#stats.maxShield;
    this.#shieldFlash = 0;
    this.#shake = 0;
    this.#runElapsedMs = 0;

    this.#overdriveCharge = 0;
    this.#overdriveReady = false;
    this.#overdriveAutoDelay = 0;
    this.#overdriveLeft = 0;
    this.#overdriveMax = this.#stats.overdriveDuration;
    this.#critChargeCd = 0;
    this.#focusActive = false;
    this.#focusTargetId = null;

    this.#enemies = [];
    this.#shieldLinks = [];
    this.#bossOrbs = [];
    this.#projectiles = [];
    this.#waves = [];
    this.#aftershockQueue = [];
    this.#scorchZones = [];
    this.#vortexZones = [];
    this.#clouds = [];
    this.#blades = [];
    this.#patrolBlades = [];
    this.#beams = [];
    this.#subLaserBeam = null;
    this.#arcEffects = [];
    this.#impactRings = [];
    this.#meteors = [];
    this.#particles = [];
    this.#floaters = [];
    this.#laserDmgAccum.clear();

    this.#turretAngle = -Math.PI / 2;
    this.#turretRecoil = 0;
    this.#muzzleFlash = 0;
    this.#fireCooldown = 0.16;
    this.#subWaveCooldown = 1.5;
    this.#subArcCooldown = 1.2;
    this.#twinDroneCooldown = 0.45;
    this.#draft = null;
    this.#phase = 'playing';

    this.#beginWave(1);
    this.#syncLoop();
    this.#emitUiSnapshot(true);
    this.#emitHubState();
  }

  /** 导出当前波次/抽卡检查点快照（防中途反复刷新刷分，确保续玩干净稳定）。 */
  exportSnapshot() {
    if (this.#phase !== 'playing' && this.#phase !== 'draft') return null;
    return this.#waveCheckpoint ? { ...this.#waveCheckpoint } : null;
  }

  #buildCheckpointSnapshot() {
    if (this.#phase !== 'playing' && this.#phase !== 'draft') return null;
    const cards = {};
    for (const [k, v] of this.#cardCounts.entries()) {
      if (v > 0) cards[k] = v;
    }
    const relics = {};
    for (const [k, v] of this.#ownedRelics.entries()) {
      if (v > 0) relics[k] = v;
    }
    const draft =
      this.#phase === 'draft' && this.#draft
        ? {
            kind: this.#draft.kind,
            wave: this.#draft.wave,
            rerollsLeft: this.#draft.rerollsLeft,
            optionIds: this.#draft.options.map((o) => o.id),
          }
        : null;
    return {
      variant: 'endless',
      phase: this.#phase,
      weaponId: this.#weaponId,
      wave: this.#wave,
      score: this.#score,
      kills: this.#kills,
      bossesKilled: this.#bossesKilled,
      maxCrit: this.#maxCrit,
      dmgBreakdown: { ...this.#dmgBreakdown },
      vampCounter: this.#vampCounter,
      shield: Math.max(1, Math.ceil(this.#shield)),
      overdriveCharge: Math.round(this.#overdriveCharge),
      runElapsedMs: Math.round(this.#runElapsedMs),
      speedMult: this.#speedMult,
      targetMode: this.#targetMode,
      cards,
      relics,
      knownSynergies: [...this.#knownSynergies],
      draft,
    };
  }

  #commitCheckpoint() {
    const snap = this.#buildCheckpointSnapshot();
    this.#waveCheckpoint = snap;
    if (snap) {
      this.#callbacks.onCheckpoint?.({ ...snap });
    }
  }

  /** 从已校验的检查点恢复构筑与波次/抽卡态。 */
  restoreSnapshot(slot) {
    if (!slot) return false;
    this.#stopped = false;
    this.#palette = readArcadePalette(this.#canvas);
    this.#rebuildBgCache();

    this.#weaponId = findWeapon2099(slot.weaponId).id;
    this.#cardCounts = new Map(Object.entries(slot.cards || {}));
    this.#ownedRelics = new Map(Object.entries(slot.relics || {}));
    this.#knownSynergies = new Set(slot.knownSynergies || []);
    this.#stats = computeBuildStats(this.#weaponId, this.#cardCounts, this.#ownedRelics);

    this.#wave = slot.wave || 1;
    this.#waveEvent = null;
    this.#isBossWave = this.#wave % 5 === 0;
    this.#bossDefeatedThisWave = Boolean(slot.phase === 'draft' && slot.draft?.kind === 'boss');
    const names = ARCADE_2099_COPY.bossNames;
    this.#bossName = this.#isBossWave ? names[(Math.floor(this.#wave / 5) - 1) % names.length] : '';
    this.#waveClearBuffer = 0;
    this.#hitstopLeft = 0;

    this.#score = slot.score || 0;
    this.#kills = slot.kills || 0;
    this.#bossesKilled = slot.bossesKilled || 0;
    this.#maxCrit = slot.maxCrit || 0;
    this.#dmgBreakdown = {
      main: slot.dmgBreakdown?.main || 0,
      dot: slot.dmgBreakdown?.dot || 0,
      relic: slot.dmgBreakdown?.relic || 0,
      patrol: slot.dmgBreakdown?.patrol || 0,
    };
    this.#vampCounter = slot.vampCounter || 0;
    this.#shield = clamp(slot.shield || this.#stats.maxShield, 1, this.#stats.maxShield);
    this.#shieldFlash = 0;
    this.#shake = 0;
    this.#runElapsedMs = slot.runElapsedMs || 0;
    this.#speedMult = slot.speedMult >= 3 ? 3 : slot.speedMult >= 2 ? 2 : 1;
    this.#targetMode = ['nearest', 'strongest', 'lowest'].includes(slot.targetMode) ? slot.targetMode : 'nearest';

    this.#overdriveCharge = clamp(slot.overdriveCharge || 0, 0, 100);
    this.#overdriveReady = this.#overdriveCharge >= 100;
    this.#overdriveAutoDelay = this.#overdriveReady ? OVERDRIVE_AUTO_DELAY : 0;
    this.#overdriveLeft = 0;
    this.#overdriveMax = this.#stats.overdriveDuration;
    this.#critChargeCd = 0;
    this.#focusActive = false;
    this.#focusTargetId = null;

    this.#enemies = [];
    this.#shieldLinks = [];
    this.#bossOrbs = [];
    this.#projectiles = [];
    this.#waves = [];
    this.#aftershockQueue = [];
    this.#scorchZones = [];
    this.#vortexZones = [];
    this.#clouds = [];
    this.#blades = [];
    this.#patrolBlades = [];
    this.#beams = [];
    this.#subLaserBeam = null;
    this.#arcEffects = [];
    this.#impactRings = [];
    this.#meteors = [];
    this.#particles = [];
    this.#floaters = [];
    this.#laserDmgAccum.clear();

    this.#turretAngle = -Math.PI / 2;
    this.#turretRecoil = 0;
    this.#muzzleFlash = 0;
    this.#fireCooldown = 0.16;
    this.#subWaveCooldown = 1.5;
    this.#subArcCooldown = 1.2;
    this.#twinDroneCooldown = 0.45;
    this.#syncPatrolBladeCount();

    if (slot.phase === 'draft' && slot.draft) {
      const isBoss = slot.draft.kind === 'boss';
      const options = (slot.draft.optionIds || [])
        .map((id) => (isBoss ? findRelic2099(id) : findCard2099(id)))
        .filter(Boolean);
      if (options.length > 0) {
        this.#draft = {
          kind: slot.draft.kind,
          wave: slot.draft.wave || this.#wave,
          bossName: isBoss ? this.#bossName : '',
          rerollsLeft: slot.draft.rerollsLeft || 0,
          options,
        };
        this.#phase = 'draft';
        this.#commitCheckpoint();
        this.#callbacks.onDraftChange?.(this.#draft);
        this.#emitUiSnapshot(true);
        this.#emitHubState();
        this.#draw();
        this.#syncLoop();
        return true;
      }
    }

    this.#draft = null;
    this.#phase = 'playing';
    this.#callbacks.onDraftChange?.(null);
    this.#beginWave(this.#wave);
    this.#syncLoop();
    this.#emitUiSnapshot(true);
    this.#emitHubState();
    return true;
  }

  /** 重开回到选武界面（保留生命周期监听，不清 bgCache）。 */
  resetToIdle() {
    this.#phase = 'idle';
    this.#waveCheckpoint = null;
    this.#draft = null;
    this.#focusActive = false;
    this.#focusTargetId = null;
    this.#overdriveReady = false;
    this.#overdriveAutoDelay = 0;
    this.#overdriveLeft = 0;
    this.#enemies = [];
    this.#shieldLinks = [];
    this.#bossOrbs = [];
    this.#projectiles = [];
    this.#waves = [];
    this.#scorchZones = [];
    this.#vortexZones = [];
    this.#clouds = [];
    this.#blades = [];
    this.#patrolBlades = [];
    this.#beams = [];
    this.#subLaserBeam = null;
    this.#arcEffects = [];
    this.#impactRings = [];
    this.#meteors = [];
    this.#particles = [];
    this.#floaters = [];
    this.#syncLoop();
    this.#draw();
  }

  stop() {
    this.#stopped = true;
    document.removeEventListener('visibilitychange', this.#onVisibility);
    window.removeEventListener('yukilog:transition-state', this.#onTransition);
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
    this.#lastTs = 0;
    this.#bgCache = null;
  }

  handlePointerDown(x, y) {
    if (this.#pausedExternal || this.#phase !== 'playing') return;
    this.#audio?.unlock?.();
    if (this.#tryCollectMeteorAt(x, y, 44)) return;
    this.#focusActive = true;
    this.#focusX = clamp(x, 12, this.#w - 12);
    this.#focusY = clamp(y, 24, this.#shieldLineY() - 10);
  }

  handlePointerMove(x, y) {
    if (this.#pausedExternal || !this.#focusActive || this.#phase !== 'playing') return;
    this.#focusX = clamp(x, 12, this.#w - 12);
    this.#focusY = clamp(y, 24, this.#shieldLineY() - 10);
    this.#tryCollectMeteorAt(x, y, 38);
  }

  handlePointerUp() {
    this.#focusActive = false;
    this.#focusTargetId = null;
  }

  selectDraftOption(optionId) {
    if (this.#phase !== 'draft' || !this.#draft) return;
    const isBossDraft = this.#draft.kind === 'boss';

    if (isBossDraft) {
      this.#ownedRelics.set(optionId, (this.#ownedRelics.get(optionId) || 0) + 1);
      if (optionId === 'perpetual_core') {
        this.#addOverdriveCharge(35);
      }
    } else {
      this.#cardCounts.set(optionId, (this.#cardCounts.get(optionId) || 0) + 1);
    }

    const prevMaxShield = this.#stats.maxShield;
    this.#stats = computeBuildStats(this.#weaponId, this.#cardCounts, this.#ownedRelics);
    this.#overdriveMax = this.#stats.overdriveDuration;
    this.#syncPatrolBladeCount();

    // 检测是否刚解锁新的星轨共鸣！
    for (const syn of this.#stats.synergies) {
      if (!this.#knownSynergies.has(syn.id)) {
        this.#knownSynergies.add(syn.id);
        this.#callbacks.onNotice?.(ARCADE_2099_COPY.synergyUnlockToast(syn.name));
      }
    }

    // 选卡装配视觉脉冲环
    const t = this.#turretPos();
    this.#spawnRing(t.x, t.y, 92, isBossDraft ? this.#palette.highlight : this.#palette.secondaryStrong);
    this.#spawnBurst(t.x, t.y, isBossDraft ? this.#palette.highlight : this.#palette.primary, 16, 150);

    if (optionId === 'u_shield') {
      const deltaMax = Math.max(0, this.#stats.maxShield - prevMaxShield);
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + deltaMax + 45);
    } else if (isBossDraft) {
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + 25);
    }

    this.#audio?.playDraft?.();
    this.#draft = null;
    this.#callbacks.onDraftChange?.(null);

    this.#wave += 1;
    this.#phase = 'playing';
    this.#beginWave(this.#wave);
    this.#syncLoop();
    this.#emitUiSnapshot(true);
    this.#emitHubState();
  }

  rerollDraft() {
    if (this.#phase !== 'draft' || !this.#draft || this.#draft.rerollsLeft <= 0) return;
    if (this.#draft.kind !== 'wave') return;
    const prevIds = new Set(this.#draft.options.map((o) => o.id));
    this.#draft = {
      ...this.#draft,
      rerollsLeft: this.#draft.rerollsLeft - 1,
      options: rollWaveDraft(this.#weaponId, this.#cardCounts, this.#wave, prevIds),
    };
    this.#audio?.playDraft?.();
    this.#callbacks.onDraftChange?.(this.#draft);
    this.#commitCheckpoint();
  }

  getRecap() {
    return {
      weaponId: this.#weaponId,
      wave: this.#wave,
      kills: this.#kills,
      score: this.#score,
      bossesKilled: this.#bossesKilled,
      maxCrit: this.#maxCrit,
      dmgBreakdown: { ...this.#dmgBreakdown },
    };
  }

  getHubState() {
    const c = ARCADE_2099_COPY;
    const totalCards = [...this.#cardCounts.values()].reduce((acc, n) => acc + n, 0);
    const totalRelics = [...this.#ownedRelics.values()].reduce((acc, n) => acc + n, 0);
    return {
      score: this.#score,
      canSubmit: this.#score > 0,
      canUndo: false,
      variant: 'endless',
      durationMs: Math.round(this.#runElapsedMs),
      meta: {
        wave: this.#wave,
        kills: this.#kills,
        weapon: this.#weaponId,
        relics: totalRelics,
        cards: totalCards,
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: this.#score.toLocaleString('en-US'), tone: 'primary' },
        { key: 'wave', label: c.waveLabel, value: c.waveUnit(this.#wave), tone: 'secondary' },
        { key: 'kills', label: c.killsLabel, value: String(this.#kills), tone: 'default' },
      ],
    };
  }

  #emitHubState() {
    this.#callbacks.onHubState?.(this.getHubState());
  }

  #emitUiSnapshot(force = false) {
    const now = performance.now();
    if (!force && now - this.#lastStateEmitTs < 95) return;
    this.#lastStateEmitTs = now;
    this.#callbacks.onUiTick?.({
      phase: this.#phase,
      weaponId: this.#weaponId,
      wave: this.#wave,
      waveEvent: this.#waveEvent,
      score: this.#score,
      kills: this.#kills,
      shield: Math.ceil(this.#shield),
      maxShield: this.#stats?.maxShield || 100,
      overdrivePct: this.#overdriveLeft > 0
        ? Math.round((this.#overdriveLeft / Math.max(0.1, this.#overdriveMax)) * 100)
        : Math.round(this.#overdriveCharge),
      overdriveReady: this.#overdriveReady && this.#overdriveLeft <= 0,
      overdriveAutoLeft: this.#overdriveAutoDelay,
      overdriveActive: this.#overdriveLeft > 0,
      overdriveLeft: this.#overdriveLeft,
      speedMult: this.#speedMult,
      targetMode: this.#targetMode,
      stats: this.#stats,
      cardCounts: this.#cardCounts,
      ownedRelics: this.#ownedRelics,
    });
  }

  #startLoop() {
    if (this.#rafId || !this.#canAnimate()) return;
    this.#lastTs = performance.now();
    this.#rafId = requestAnimationFrame(this.#tick);
  }

  #tick = (now) => {
    this.#rafId = 0;
    if (!this.#canAnimate()) return;

    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.#lastTs) / 1000));
    this.#lastTs = now;
    this.#time += rawDt;

    this.#updatePetals(rawDt);

    if (this.#phase === 'playing' && !this.#pausedExternal) {
      if (this.#hitstopLeft > 0) {
        this.#hitstopLeft = Math.max(0, this.#hitstopLeft - rawDt);
      } else {
        // 固定最大子步拆分（≤16ms），彻底消灭 2× 倍速下的高速弹道隧穿与穿模！
        let rem = rawDt * this.#speedMult;
        let steps = 0;
        while (rem > 0.0001 && steps < MAX_SUBSTEPS) {
          const dt = Math.min(MAX_STEP, rem);
          rem -= dt;
          steps += 1;
          this.#runElapsedMs += dt * 1000;
          this.#updateSimulation(dt);
          if (this.#phase !== 'playing') break;
        }
        this.#emitUiSnapshot(false);
      }
    } else if (!this.#pausedExternal) {
      this.#updateEffectsOnly(rawDt);
    }

    this.#draw();
    if (this.#canAnimate()) {
      this.#rafId = requestAnimationFrame(this.#tick);
    }
  };

  #updatePetals(dt) {
    for (const pt of this.#petals) {
      pt.x += (pt.vx + Math.sin(this.#time * 0.9 + pt.rot) * 6) * dt;
      pt.y += pt.vy * dt;
      pt.rot += pt.rotSpd * dt;
      if (pt.y > this.#h + 12) {
        pt.y = -10;
        pt.x = Math.random() * (this.#w + 80);
      }
      if (pt.x < -14) pt.x = this.#w + 10;
    }
  }

  /* ==================== 成阵波次编排（前期平滑梯度 + 狙击/冲锋/护盾限额引入） ==================== */
  #hpScaleForWave(w = this.#wave) {
    if (w <= 5) {
      return Math.pow(1.14, w - 1);
    }
    const w5 = Math.pow(1.14, 4);
    if (w <= 10) {
      return w5 * Math.pow(1.17, w - 5);
    }
    const w10 = w5 * Math.pow(1.17, 5);
    if (w <= 15) {
      return w10 * Math.pow(1.19, w - 10);
    }
    const w15 = w10 * Math.pow(1.19, 5);
    return w15 * Math.pow(1.2, w - 15);
  }

  /** 极温和的波次底座保底：仅在非酋/纯防构筑显著落后波次基准时生效，绝不放大高配神装。 */
  #wavePowerFloorMult() {
    if (this.#wave <= 1 || !this.#stats) return 1;
    const base = findWeapon2099(this.#weaponId).base;
    const baseCrit = 1 + base.critChance * (base.critMult - 1);
    const curCrit = 1 + this.#stats.critChance * (this.#stats.critMult - 1);
    const relicBonus =
      1 +
      (this.#stats.subLaserLv +
        this.#stats.subWaveLv +
        this.#stats.subArcLv +
        this.#stats.twinDronesLv +
        (this.#stats.orbitBladeCount > 0 ? 1 : 0)) *
        0.22;
    const rawPower =
      (this.#stats.damage / Math.max(1, base.damage)) *
      (this.#stats.fireRate / Math.max(0.1, base.fireRate)) *
      (this.#stats.projectiles / Math.max(1, base.projectiles)) *
      (curCrit / Math.max(1, baseCrit)) *
      relicBonus;
    const targetFloor = Math.pow(1.09, this.#wave - 1);
    if (rawPower >= targetFloor) return 1;
    return Math.min(1.75, targetFloor / Math.max(0.5, rawPower));
  }

  #beginWave(wave) {
    this.#isBossWave = wave % 5 === 0;
    this.#bossDefeatedThisWave = false;
    this.#waveClearBuffer = 0;
    this.#waveEvent = null;
    this.#spawnQueue = [];
    if (this.#overdriveReady && this.#overdriveLeft <= 0) {
      this.#overdriveAutoDelay = OVERDRIVE_AUTO_DELAY;
    }
    this.#commitCheckpoint();

    const { left, right } = this.#laneBounds();
    const laneW = right - left;
    const laneX = (frac) => left + laneW * clamp(frac, 0.05, 0.95);

    const pushSquad = (delayBefore, entries) => {
      entries.forEach((item, idx) => {
        this.#spawnQueue.push({
          kind: item.kind,
          x: item.x,
          y: item.y ?? 36,
          delay: idx === 0 ? delayBefore : item.gap ?? 0,
        });
      });
    };

    if (this.#isBossWave) {
      const names = ARCADE_2099_COPY.bossNames;
      this.#bossName = names[(Math.floor(wave / 5) - 1) % names.length];
      this.#waveBannerText = ARCADE_2099_COPY.bossBanner(wave, this.#bossName);
      this.#waveBannerTimer = 3.2;

      if (wave === 5) {
        pushSquad(0.24, [
          { kind: 'normal', x: laneX(0.32), y: 36 },
          { kind: 'dart', x: laneX(0.5), y: 30, gap: 0.14 },
          { kind: 'sniper', x: laneX(0.72), y: 40, gap: 0.14 },
        ]);
        pushSquad(0.75, [{ kind: 'boss', x: laneX(0.5), y: 66 }]);

        const escortConfigs = [
          [
            { kind: 'armored', x: laneX(0.24), y: 44 },
            { kind: 'normal', x: laneX(0.74), y: 36, gap: 0.16 },
            { kind: 'dart', x: laneX(0.32), y: 30, gap: 0.16 },
          ],
          [
            { kind: 'charger', x: laneX(0.76), y: 38 },
            { kind: 'normal', x: laneX(0.28), y: 34, gap: 0.16 },
            { kind: 'dart', x: laneX(0.66), y: 30, gap: 0.16 },
          ],
          [
            { kind: 'armored', x: laneX(0.74), y: 44 },
            { kind: 'sniper', x: laneX(0.24), y: 38, gap: 0.18 },
            { kind: 'normal', x: laneX(0.52), y: 32, gap: 0.16 },
          ],
          [
            { kind: 'charger', x: laneX(0.24), y: 38 },
            { kind: 'splitter', x: laneX(0.72), y: 36, gap: 0.16 },
            { kind: 'dart', x: laneX(0.42), y: 30, gap: 0.16 },
          ],
        ];
        for (const entries of escortConfigs) {
          pushSquad(2.65, entries);
        }
      } else {
        pushSquad(0.22, [
          { kind: 'sniper', x: laneX(0.24), y: 40 },
          { kind: 'dart', x: laneX(0.5), y: 30, gap: 0.12 },
          { kind: 'sniper', x: laneX(0.76), y: 40, gap: 0.12 },
        ]);
        pushSquad(0.75, [{ kind: 'boss', x: laneX(0.5), y: 66 }]);

        const escortSquads = 4 + Math.min(4, Math.floor(wave / 5));
        const escortGap = Math.max(2.05, 2.55 - Math.floor(wave / 5) * 0.12);
        for (let s = 0; s < escortSquads; s += 1) {
          const side = s % 2 === 0 ? 0.2 : 0.8;
          const opp = 1 - side;
          const leadKind = s % 2 === 1 ? 'shielder' : 'armored';
          pushSquad(escortGap, [
            { kind: leadKind, x: laneX(side), y: 44 },
            { kind: 'charger', x: laneX(opp), y: 36, gap: 0.15 },
            { kind: 'dart', x: laneX(side + (side < 0.5 ? 0.08 : -0.08)), y: 30, gap: 0.15 },
            ...(s % 2 === 0 ? [{ kind: 'sniper', x: laneX(opp), y: 34, gap: 0.2 }] : []),
          ]);
        }
      }
    } else if (wave === 1) {
      // Wave 1：3 支编队共 11 只基础怪，留出清晰起步节奏与零必吃伤体验
      this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
      this.#waveBannerTimer = 2.4;
      pushSquad(0.2, [
        { kind: 'normal', x: laneX(0.32), y: 36 },
        { kind: 'normal', x: laneX(0.5), y: 32, gap: 0.18 },
        { kind: 'normal', x: laneX(0.68), y: 36, gap: 0.18 },
      ]);
      pushSquad(1.15, [
        { kind: 'normal', x: laneX(0.24), y: 38 },
        { kind: 'normal', x: laneX(0.42), y: 32, gap: 0.16 },
        { kind: 'normal', x: laneX(0.58), y: 32, gap: 0.16 },
        { kind: 'normal', x: laneX(0.76), y: 38, gap: 0.16 },
      ]);
      pushSquad(1.15, [
        { kind: 'normal', x: laneX(0.2), y: 36 },
        { kind: 'normal', x: laneX(0.36), y: 30, gap: 0.16 },
        { kind: 'normal', x: laneX(0.64), y: 30, gap: 0.16 },
        { kind: 'normal', x: laneX(0.8), y: 36, gap: 0.16 },
      ]);
    } else if (wave === 2) {
      // Wave 2：4 支编队，干净引入疾行怪（dart）与分裂怪（splitter）
      this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
      this.#waveBannerTimer = 2.4;
      pushSquad(0.2, [
        { kind: 'normal', x: laneX(0.28), y: 38 },
        { kind: 'dart', x: laneX(0.5), y: 34, gap: 0.14 },
        { kind: 'normal', x: laneX(0.72), y: 38, gap: 0.14 },
      ]);
      pushSquad(1.05, [
        { kind: 'splitter', x: laneX(0.46), y: 42 },
        { kind: 'normal', x: laneX(0.24), y: 34, gap: 0.14 },
        { kind: 'normal', x: laneX(0.68), y: 34, gap: 0.14 },
        { kind: 'dart', x: laneX(0.8), y: 30, gap: 0.16 },
      ]);
      pushSquad(1.05, [
        { kind: 'dart', x: laneX(0.2), y: 36 },
        { kind: 'dart', x: laneX(0.8), y: 36, gap: 0.12 },
        { kind: 'normal', x: laneX(0.4), y: 32, gap: 0.15 },
        { kind: 'normal', x: laneX(0.6), y: 32, gap: 0.15 },
      ]);
      pushSquad(1.05, [
        { kind: 'splitter', x: laneX(0.54), y: 42 },
        { kind: 'normal', x: laneX(0.3), y: 34, gap: 0.14 },
        { kind: 'normal', x: laneX(0.74), y: 34, gap: 0.14 },
        { kind: 'dart', x: laneX(0.22), y: 30, gap: 0.16 },
      ]);
    } else if (wave === 3) {
      // Wave 3：5 支编队，首次引入星轨狙击艇（全波封顶 2 架）与首台重甲单位
      this.#waveBannerText = ARCADE_2099_COPY.waveBannerSniper(wave);
      this.#waveBannerTimer = 3.4;
      pushSquad(0.2, [
        { kind: 'normal', x: laneX(0.26), y: 38 },
        { kind: 'normal', x: laneX(0.5), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.74), y: 32, gap: 0.14 },
        { kind: 'normal', x: laneX(0.38), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.96, [
        { kind: 'sniper', x: laneX(0.24), y: 42 },
        { kind: 'normal', x: laneX(0.56), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.78), y: 32, gap: 0.14 },
        { kind: 'normal', x: laneX(0.42), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.96, [
        { kind: 'armored', x: laneX(0.5), y: 46 },
        { kind: 'splitter', x: laneX(0.28), y: 36, gap: 0.14 },
        { kind: 'normal', x: laneX(0.72), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.5), y: 28, gap: 0.16 },
      ]);
      pushSquad(0.96, [
        { kind: 'sniper', x: laneX(0.76), y: 42 },
        { kind: 'splitter', x: laneX(0.34), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.2), y: 32, gap: 0.14 },
        { kind: 'normal', x: laneX(0.6), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.96, [
        { kind: 'armored', x: laneX(0.44), y: 46 },
        { kind: 'normal', x: laneX(0.24), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.76), y: 34, gap: 0.14 },
        { kind: 'normal', x: laneX(0.62), y: 30, gap: 0.14 },
      ]);
    } else if (wave === 4) {
      // Wave 4：6 支编队，首次引入突袭冲锋机（全波封顶 2 架，狙击封顶 2 架，尚无护盾机）
      this.#waveBannerText = ARCADE_2099_COPY.waveBannerCharger(wave);
      this.#waveBannerTimer = 3.4;
      pushSquad(0.2, [
        { kind: 'normal', x: laneX(0.26), y: 38 },
        { kind: 'splitter', x: laneX(0.5), y: 38, gap: 0.14 },
        { kind: 'dart', x: laneX(0.74), y: 32, gap: 0.14 },
        { kind: 'normal', x: laneX(0.62), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.9, [
        { kind: 'charger', x: laneX(0.3), y: 42 },
        { kind: 'normal', x: laneX(0.62), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.78), y: 32, gap: 0.14 },
        { kind: 'normal', x: laneX(0.44), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.9, [
        { kind: 'sniper', x: laneX(0.74), y: 42 },
        { kind: 'armored', x: laneX(0.42), y: 46, gap: 0.14 },
        { kind: 'normal', x: laneX(0.22), y: 34, gap: 0.14 },
        { kind: 'dart', x: laneX(0.6), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.9, [
        { kind: 'splitter', x: laneX(0.32), y: 40 },
        { kind: 'splitter', x: laneX(0.68), y: 40, gap: 0.14 },
        { kind: 'normal', x: laneX(0.5), y: 32, gap: 0.14 },
        { kind: 'dart', x: laneX(0.2), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.9, [
        { kind: 'charger', x: laneX(0.72), y: 42 },
        { kind: 'sniper', x: laneX(0.24), y: 42, gap: 0.16 },
        { kind: 'normal', x: laneX(0.48), y: 34, gap: 0.14 },
        { kind: 'dart', x: laneX(0.82), y: 30, gap: 0.14 },
      ]);
      pushSquad(0.9, [
        { kind: 'armored', x: laneX(0.54), y: 46 },
        { kind: 'normal', x: laneX(0.28), y: 36, gap: 0.14 },
        { kind: 'normal', x: laneX(0.76), y: 36, gap: 0.14 },
        { kind: 'dart', x: laneX(0.42), y: 30, gap: 0.14 },
      ]);
    } else {
      // Wave 6+：护盾支援机在第 6 波起正式入场；第 7 波起解锁特殊事件波
      if (wave === 6) {
        this.#waveBannerText = ARCADE_2099_COPY.waveBannerShielder(wave);
        this.#waveBannerTimer = 3.4;
      } else if (wave >= 7 && Math.random() < 0.36) {
        const events = ['rush', 'armored', 'bounty'];
        this.#waveEvent = events[(wave + Math.floor(Math.random() * 3)) % events.length];
        this.#waveBannerText = ARCADE_2099_COPY.eventBanners[this.#waveEvent];
        this.#waveBannerTimer = 3.4;
      } else {
        this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
        this.#waveBannerTimer = 2.4;
      }

      const squadCount = Math.min(14, Math.round(4.5 + wave * 0.55));
      const squadGap = Math.max(0.42, 0.94 - (wave - 1) * 0.028) * (this.#waveEvent === 'rush' ? 0.76 : 1);

      const quota = {
        sniper: Math.min(6, 1 + Math.floor(wave / 3)),
        charger: Math.min(6, 1 + Math.floor(wave / 3)) + (this.#waveEvent === 'rush' ? 2 : 0),
        shielder: Math.min(5, Math.floor(wave / 3)) + (this.#waveEvent === 'armored' ? 1 : 0),
      };
      const takeKind = (wanted, fallback = 'normal') => {
        if (wanted in quota) {
          if (quota[wanted] <= 0) return fallback;
          quota[wanted] -= 1;
        }
        return wanted;
      };

      for (let s = 0; s < squadCount; s += 1) {
        const centerFrac = randRange(0.22, 0.78);
        const formation = (wave + s) % 5;
        const firstDelay = s === 0 ? 0.2 : squadGap;

        if (this.#waveEvent === 'rush') {
          const leftX = laneX(randRange(0.14, 0.36));
          const rightX = laneX(randRange(0.64, 0.86));
          pushSquad(firstDelay, [
            { kind: takeKind('charger', 'dart'), x: s % 2 === 0 ? leftX : rightX, y: 42 },
            { kind: 'dart', x: leftX, y: 32, gap: 0.09 },
            { kind: 'dart', x: rightX, y: 32, gap: 0.09 },
            { kind: 'dart', x: clamp(leftX + 34, left, right), y: 26, gap: 0.1 },
            { kind: 'dart', x: clamp(rightX - 34, left, right), y: 26, gap: 0.1 },
          ]);
        } else if (this.#waveEvent === 'armored') {
          const cx = laneX(centerFrac);
          pushSquad(firstDelay, [
            { kind: 'armored', x: cx, y: 48 },
            { kind: takeKind('shielder', 'armored'), x: clamp(cx - 46, left, right), y: 36, gap: 0.12 },
            { kind: 'armored', x: clamp(cx + 46, left, right), y: 36, gap: 0.12 },
            { kind: 'splitter', x: cx, y: 28, gap: 0.14 },
          ]);
        } else if (formation === 0) {
          // 左右钳形夹击：一侧远程狙击/重甲压阵 + 对侧高速突击
          const leftX = laneX(randRange(0.14, 0.32));
          const rightX = laneX(randRange(0.68, 0.86));
          const sniperSide = s % 2 === 0 ? leftX : rightX;
          const rushSide = s % 2 === 0 ? rightX : leftX;
          pushSquad(firstDelay, [
            { kind: takeKind('sniper', 'armored'), x: sniperSide, y: 40 },
            { kind: takeKind('charger', 'dart'), x: rushSide, y: 42, gap: 0.1 },
            { kind: 'normal', x: clamp(sniperSide + (sniperSide < laneX(0.5) ? 30 : -30), left, right), y: 30, gap: 0.12 },
            { kind: 'dart', x: clamp(rushSide + (rushSide < laneX(0.5) ? 28 : -28), left, right), y: 30, gap: 0.12 },
          ]);
        } else if (formation === 1) {
          // 纵列突击：护盾/重甲领衔 + 中后排紧跟
          const colX = laneX(centerFrac);
          const colLen = 4 + Math.min(2, Math.floor(wave / 5));
          const items = [];
          for (let k = 0; k < colLen; k += 1) {
            let kind = 'normal';
            if (k === 0) kind = takeKind('shielder', 'armored');
            else if (k === 1) kind = takeKind('charger', 'splitter');
            else if (k === colLen - 1) kind = 'dart';
            items.push({ kind, x: clamp(colX + randRange(-10, 10), left, right), y: 34, gap: 0.16 });
          }
          pushSquad(firstDelay, items);
        } else if (formation === 2) {
          // 护盾护航楔阵
          const cx = laneX(centerFrac);
          pushSquad(firstDelay, [
            { kind: takeKind('shielder', 'armored'), x: cx, y: 48 },
            { kind: 'armored', x: clamp(cx - 34, left, right), y: 38, gap: 0.08 },
            { kind: 'splitter', x: clamp(cx + 34, left, right), y: 38, gap: 0.08 },
            { kind: 'dart', x: clamp(cx - 64, left, right), y: 28, gap: 0.12 },
            { kind: takeKind('charger', 'dart'), x: clamp(cx + 64, left, right), y: 28, gap: 0.12 },
          ]);
        } else if (formation === 3) {
          // 狙击火力点 + 翼侧掩护
          const leftX = laneX(randRange(0.18, 0.36));
          const rightX = laneX(randRange(0.64, 0.82));
          pushSquad(firstDelay, [
            { kind: takeKind('sniper', 'dart'), x: leftX, y: 42 },
            { kind: wave >= 9 ? takeKind('sniper', 'normal') : 'normal', x: rightX, y: 42, gap: 0.1 },
            { kind: 'armored', x: laneX(0.5), y: 36, gap: 0.12 },
            { kind: 'normal', x: clamp(leftX + 26, left, right), y: 28, gap: 0.12 },
            { kind: 'normal', x: clamp(rightX - 26, left, right), y: 28, gap: 0.12 },
          ]);
        } else {
          // 双翼夹击冲锋阵
          const leftCol = laneX(randRange(0.16, 0.34));
          const rightCol = laneX(randRange(0.66, 0.84));
          pushSquad(firstDelay, [
            { kind: takeKind('charger', 'dart'), x: leftCol, y: 42 },
            { kind: takeKind('charger', 'dart'), x: rightCol, y: 42, gap: 0.08 },
            { kind: takeKind('shielder', 'normal'), x: laneX(0.5), y: 36, gap: 0.12 },
            { kind: 'splitter', x: leftCol, y: 28, gap: 0.14 },
            { kind: 'normal', x: rightCol, y: 28, gap: 0.14 },
          ]);
        }
      }

      if (this.#waveEvent === 'bounty') {
        this.#meteorTimer = 1.5;
      }
    }

    this.#spawnTimer = this.#spawnQueue[0]?.delay ?? 0.2;
  }

  #spawnEnemy(kind, customPos = null) {
    const w = this.#wave;
    // 匹配重平衡玩家成长曲线（7–28×）的平滑血量阶梯：1.14 / 1.17 / 1.19 / 1.20
    const hpScale = this.#hpScaleForWave(w);
    const speedScale = 1 + Math.min(0.48, (w - 1) * 0.022);
    const { left, right } = this.#laneBounds();
    const x = customPos ? clamp(customPos.x, left, right) : randRange(left, right);
    const y = customPos ? Math.max(22, customPos.y) : kind === 'boss' ? 58 : 30;

    const templates = {
      normal: { hp: 40, speed: 64, radius: 13.5, dmg: 8, score: 35, isElite: false, kbResist: 0.0 },
      dart: { hp: 26, speed: 108, radius: 11.5, dmg: 7, score: 42, isElite: false, kbResist: 0.25 },
      armored: { hp: 105, speed: 46, radius: 17.5, dmg: 14, score: 78, isElite: true, kbResist: 0.75 },
      splitter: { hp: 62, speed: 56, radius: 15.5, dmg: 9, score: 62, isElite: false, kbResist: 0.25 },
      mini: { hp: 18, speed: 94, radius: 9, dmg: 5, score: 18, isElite: false, kbResist: 0.15 },
      sniper: { hp: 50, speed: 60, radius: 14.5, dmg: 8, score: 82, isElite: false, kbResist: 0.6 },
      charger: { hp: 58, speed: 70, radius: 14, dmg: 11, score: 85, isElite: false, kbResist: 0.35 },
      shielder: { hp: 84, speed: 46, radius: 16, dmg: 9, score: 96, isElite: true, kbResist: 0.55 },
      boss: { hp: 880, speed: 22, radius: 36, dmg: 26, score: 750, isElite: true, isBoss: true, kbResist: 0.92 },
    };

    const t = templates[kind] || templates.normal;
    const rushHpFactor = this.#waveEvent === 'rush' && !t.isBoss ? 0.8 : 1;
    const eliteTierBonus = (t.isElite || t.isBoss) && w >= 6 ? 1 + Math.floor((w - 1) / 5) * 0.12 : 1;
    const maxHp = Math.round(t.hp * hpScale * rushHpFactor * eliteTierBonus);
    const scoreBonus = this.#waveEvent === 'armored' ? 1.5 : 1;

    const ringColor = t.isBoss
      ? this.#palette.secondaryStrong
      : kind === 'sniper' || kind === 'charger'
        ? this.#palette.warn
        : this.#palette.primary;
    this.#spawnRing(x, y, t.radius * 2.0, ringColor);

    this.#enemies.push({
      id: this.#nextEntityId++,
      kind,
      x,
      y,
      vx: 0,
      vy: t.speed * speedScale,
      radius: t.radius,
      hp: maxHp,
      maxHp,
      speed: t.speed * speedScale,
      shieldDmg: t.dmg,
      scoreVal: Math.round(t.score * scoreBonus + w * 4),
      isElite: Boolean(t.isElite),
      isBoss: Boolean(t.isBoss),
      bossPhase: 1,
      bossInvuln: 0,
      bossOrbCd: 3.0,
      secDmgAccum: 0,
      secEffDmg: 0,
      secDmgTimer: 1.0,
      warpLeft: customPos?.instant ? 0 : 0.36,
      swayPhase: Math.random() * TAU,
      swayAmp: kind === 'boss' ? 36 : kind === 'dart' ? 10 : kind === 'sniper' ? 12 : 5,
      rot: Math.random() * TAU,
      kbResist: t.kbResist ?? 0,
      kbStacks: 0,
      kbDecayTimer: 0,
      kbImmuneLeft: 0,
      kbVx: 0,
      kbVy: 0,
      hitFlash: 0,
      slowTimer: 0,
      slowRatio: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTick: 0,
      shockTimer: 0,
      dominoCd: 0,
      bossSlamCd: 2.0,
      // 星轨狙击艇状态机
      sniperStopY: kind === 'sniper' ? randRange(135, 230) : 0,
      sniperState: kind === 'sniper' ? 'approach' : 'none',
      sniperTimer: 0,
      sniperWarned: false,
      // 突袭冲锋机状态机
      dashState: kind === 'charger' ? 'approach' : 'none',
      dashTriggerY: kind === 'charger' ? randRange(130, 215) : 0,
      dashTimer: 0,
      dashSpeed: kind === 'charger' ? 205 * (1 + Math.min(0.22, Math.max(0, w - 4) * 0.018)) : 0,
      dashTrail: kind === 'charger' ? [] : null,
      // 护盾支援机光环态
      shielded: false,
      healTickCd: 0.5,
    });
  }

  #spawnMeteor() {
    const fromLeft = Math.random() > 0.5;
    const rewards = ['overdrive', 'overdrive', 'heal', 'score'];
    const reward = rewards[Math.floor(Math.random() * rewards.length)];
    this.#meteors.push({
      id: this.#nextEntityId++,
      x: fromLeft ? -14 : this.#w + 14,
      y: randRange(72, Math.max(140, this.#h * 0.42)),
      vx: (fromLeft ? 1 : -1) * randRange(76, 108),
      vy: randRange(10, 22),
      r: 14,
      reward,
      trail: [],
      rot: 0,
    });
  }

  #tryCollectMeteorAt(x, y, hitRadius) {
    for (let i = this.#meteors.length - 1; i >= 0; i -= 1) {
      const m = this.#meteors[i];
      if (distSq(x, y, m.x, m.y) <= (m.r + hitRadius) ** 2) {
        this.#collectMeteor(i);
        return true;
      }
    }
    return false;
  }

  #collectMeteor(idx) {
    const m = this.#meteors[idx];
    if (!m) return;
    this.#meteors.splice(idx, 1);
    this.#audio?.playMeteor?.();
    this.#spawnBurst(m.x, m.y, this.#palette.highlight, 18, 175);
    this.#spawnRing(m.x, m.y, 48, this.#palette.highlight);

    const c = ARCADE_2099_COPY;
    if (m.reward === 'heal' && this.#shield < this.#stats.maxShield) {
      const heal = Math.round(this.#stats.maxShield * 0.18);
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + heal);
      this.#spawnFloater(m.x, m.y, ARCADE_2099_COPY.floaterShield(heal), this.#palette.healBright, true);
      this.#callbacks.onNotice?.(c.meteorHealToast(heal));
    } else if (m.reward === 'overdrive' && (this.#overdriveLeft > 0 || this.#overdriveReady)) {
      if (this.#overdriveReady && this.#overdriveLeft <= 0) {
        this.triggerOverdrive();
      }
      // 过载期间捕获流星真实延长 2 秒爆发时长，绝不静默吞奖励！
      this.#overdriveLeft = Math.min(this.#overdriveMax, this.#overdriveLeft + 2.0);
      this.#spawnFloater(m.x, m.y, ARCADE_2099_COPY.floaterOverdriveTime, this.#palette.glow, true);
      this.#callbacks.onNotice?.(c.meteorExtendToast);
    } else if (m.reward === 'overdrive') {
      this.#addOverdriveCharge(35);
      this.#spawnFloater(m.x, m.y, ARCADE_2099_COPY.floaterOverdrivePct, this.#palette.glow, true);
      this.#callbacks.onNotice?.(c.meteorOverdriveToast);
    } else {
      const bonus = 300 + this.#wave * 30;
      this.#score += bonus;
      this.#spawnFloater(m.x, m.y, `+${bonus}`, this.#palette.highlight, true);
      this.#callbacks.onNotice?.(c.meteorBonusToast(bonus));
      this.#emitHubState();
    }
  }

  /* ==================== 主模拟步进（固定子步 ≤16ms） ==================== */
  #updateSimulation(dt) {
    if (this.#waveBannerTimer > 0) this.#waveBannerTimer = Math.max(0, this.#waveBannerTimer - dt);
    if (this.#shieldFlash > 0) this.#shieldFlash = Math.max(0, this.#shieldFlash - dt * 2.5);
    if (this.#shake > 0) this.#shake = Math.max(0, this.#shake - dt * 26);
    if (this.#turretRecoil > 0) this.#turretRecoil = Math.max(0, this.#turretRecoil - dt * 36);
    if (this.#muzzleFlash > 0) this.#muzzleFlash = Math.max(0, this.#muzzleFlash - dt * 9);
    if (this.#critChargeCd > 0) this.#critChargeCd = Math.max(0, this.#critChargeCd - dt);

    // 激光跳字定时聚合刷新（每 0.22s 吐一个干净合计数）
    for (const [eid, entry] of this.#laserDmgAccum.entries()) {
      entry.cd -= dt;
      if (entry.cd <= 0) {
        if (entry.total > 0) {
          this.#spawnFloater(
            entry.x + randRange(-8, 8),
            entry.y - 16,
            entry.hadCrit ? `${entry.total}!` : String(entry.total),
            entry.hadCrit ? this.#palette.highlight : this.#palette.white,
            entry.hadCrit,
          );
        }
        this.#laserDmgAccum.delete(eid);
      }
    }

    // 1. 成阵刷怪调度
    if (this.#spawnQueue.length > 0) {
      this.#spawnTimer -= dt;
      while (this.#spawnQueue.length > 0 && this.#spawnTimer <= 0) {
        const next = this.#spawnQueue.shift();
        this.#spawnEnemy(next.kind, { x: next.x, y: next.y });
        this.#spawnTimer += this.#spawnQueue[0]?.delay ?? 0;
      }
    }

    // 2. 流星补给星（统一由点击/划过收集，全武器公平）
    this.#meteorTimer -= dt;
    if (this.#meteorTimer <= 0) {
      this.#spawnMeteor();
      this.#meteorTimer = this.#waveEvent === 'bounty' ? randRange(3.2, 4.8) : randRange(12, 18);
    }
    for (let i = this.#meteors.length - 1; i >= 0; i -= 1) {
      const m = this.#meteors[i];
      m.trail.push({ x: m.x, y: m.y });
      if (m.trail.length > 10) m.trail.shift();
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.rot += dt * 4.2;
      if (m.x < -40 || m.x > this.#w + 40 || m.y > this.#h) {
        this.#meteors.splice(i, 1);
      }
    }

    // 同步当前手动集火锁定目标（按住战场 +25% 集火增伤）
    const focusLocked = this.#focusedEnemy();
    this.#focusTargetId = focusLocked ? focusLocked.id : null;

    // 3. 樱核过载计时（满能后支持 Space/点击手放，未操作则 2.5s 实时自动触发）
    if (this.#overdriveReady && this.#overdriveLeft <= 0) {
      this.#overdriveAutoDelay = Math.max(0, this.#overdriveAutoDelay - dt / Math.max(1, this.#speedMult));
      if (this.#overdriveAutoDelay <= 0) {
        this.triggerOverdrive();
      }
    }
    if (this.#overdriveLeft > 0) {
      this.#overdriveLeft = Math.max(0, this.#overdriveLeft - dt);
      if (this.#overdriveLeft === 0) {
        this.#overdriveCharge = 0;
        this.#overdriveReady = false;
        this.#overdriveAutoDelay = 0;
        if (this.#stats.overdriveNovaLevel > 0) {
          this.#triggerOverdriveNova();
        }
      }
    }

    // 4. 主武器与跨界副武装
    this.#updateMainWeapon(dt);
    this.#updateRelicModules(dt);

    // 5. 延迟余震冲击波
    for (let i = this.#aftershockQueue.length - 1; i >= 0; i -= 1) {
      const item = this.#aftershockQueue[i];
      item.delay -= dt;
      if (item.delay <= 0) {
        this.#aftershockQueue.splice(i, 1);
        this.#spawnShockwave(item.angle, item.isSakura, item.powerMult);
      }
    }

    // 6. 实体物理与 Boss 能量球
    this.#updateProjectiles(dt);
    this.#updateShockwaves(dt);
    this.#updateZones(dt);
    this.#updateClouds(dt);
    this.#updateBlades(dt);
    this.#updatePatrolBlades(dt);
    this.#updateBossOrbs(dt);
    this.#updateEnemies(dt);
    this.#updateEffectsOnly(dt);

    // 7. 清波 0.55s 余韵缓冲（让最后爆炸与流星收尾完毕再弹选卡，不突然打断爽感！）
    if (
      this.#phase === 'playing' &&
      this.#spawnQueue.length === 0 &&
      this.#enemies.length === 0 &&
      this.#bossOrbs.length === 0
    ) {
      if (this.#waveClearBuffer <= 0) {
        this.#waveClearBuffer = 0.55;
        while (this.#meteors.length > 0) this.#collectMeteor(0);
      } else {
        this.#waveClearBuffer -= dt;
        if (this.#waveClearBuffer <= 0) {
          this.#openWaveDraft();
        }
      }
    }
  }

  #updateEffectsOnly(dt) {
    for (let i = this.#arcEffects.length - 1; i >= 0; i -= 1) {
      this.#arcEffects[i].life -= dt;
      if (this.#arcEffects[i].life <= 0) this.#arcEffects.splice(i, 1);
    }
    for (let i = this.#impactRings.length - 1; i >= 0; i -= 1) {
      const ring = this.#impactRings[i];
      ring.life -= dt;
      ring.r += (ring.maxR - ring.r) * (1 - Math.exp(-10 * dt));
      if (ring.life <= 0) this.#impactRings.splice(i, 1);
    }
    for (let i = this.#particles.length - 1; i >= 0; i -= 1) {
      const p = this.#particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-3.4 * dt);
      p.vy *= Math.exp(-3.4 * dt);
      p.life -= dt;
      if (p.life <= 0) this.#particles.splice(i, 1);
    }
    for (let i = this.#floaters.length - 1; i >= 0; i -= 1) {
      const f = this.#floaters[i];
      f.x += f.vx * dt;
      f.y -= f.vy * dt;
      f.vy *= Math.exp(-1.5 * dt);
      f.life -= dt;
      if (f.life <= 0) this.#floaters.splice(i, 1);
    }
  }

  #openWaveDraft() {
    this.#focusActive = false;
    this.#focusTargetId = null;
    this.#beams = [];
    this.#subLaserBeam = null;
    this.#score += 120 + this.#wave * 55;
    this.#emitHubState();

    const isBossReward = this.#isBossWave && this.#bossDefeatedThisWave;
    this.#draft = isBossReward
      ? {
          kind: 'boss',
          wave: this.#wave,
          bossName: this.#bossName,
          rerollsLeft: 0,
          options: rollBossRelicDraft(this.#weaponId, this.#ownedRelics),
        }
      : {
          kind: 'wave',
          wave: this.#wave,
          rerollsLeft: 1,
          options: rollWaveDraft(this.#weaponId, this.#cardCounts, this.#wave),
        };

    this.#phase = 'draft';
    this.#audio?.playDraft?.();
    this.#callbacks.onDraftChange?.(this.#draft);
    this.#commitCheckpoint();
    this.#emitUiSnapshot(true);
  }

  #addOverdriveCharge(amount) {
    if (this.#overdriveLeft > 0 || this.#overdriveReady || amount <= 0) return;
    const eventBoost = this.#waveEvent === 'rush' ? 2.0 : 1.0;
    this.#overdriveCharge = Math.min(
      100,
      this.#overdriveCharge + amount * this.#stats.overdriveChargeMult * eventBoost,
    );
    if (this.#overdriveCharge >= 100) {
      this.#overdriveCharge = 100;
      this.#overdriveReady = true;
      this.#overdriveAutoDelay = OVERDRIVE_AUTO_DELAY;
      this.#audio?.playOverdriveReady?.();
      const t = this.#turretPos();
      this.#spawnRing(t.x, t.y, 78, this.#palette.highlight);
      this.#emitUiSnapshot(true);
    }
  }

  /** 手动按下 Space 或点击过载条（或 2.5s 自动兜底）时释放过载爆发脉冲。 */
  triggerOverdrive() {
    if (this.#phase !== 'playing' || this.#pausedExternal || !this.#overdriveReady || this.#overdriveLeft > 0) {
      return false;
    }
    this.#overdriveReady = false;
    this.#overdriveAutoDelay = 0;
    this.#overdriveMax = this.#stats.overdriveDuration;
    this.#overdriveLeft = this.#overdriveMax;
    this.#hitstopLeft = Math.max(this.#hitstopLeft, 0.032);
    this.#shake = Math.max(this.#shake, 5);
    this.#audio?.playOverdrive?.();
    const t = this.#turretPos();
    this.#spawnBurst(t.x, t.y, this.#palette.glow, 24, 210);
    this.#spawnRing(t.x, t.y, 136, this.#palette.glow);

    // 释放瞬间清理炮台附近 230px 内的敌方能量弹/狙击等离子弹，奖励关键时机按 Space！
    for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
      const orb = this.#bossOrbs[oi];
      if (distSq(orb.x, orb.y, t.x, t.y) <= 230 * 230) {
        this.#spawnBurst(orb.x, orb.y, this.#palette.highlight, 8, 135);
        this.#bossOrbs.splice(oi, 1);
      }
    }

    if (this.#stats.overdriveNovaLevel > 0) {
      this.#triggerOverdriveNova();
    }
    this.#emitUiSnapshot(true);
    return true;
  }

  #triggerOverdriveNova() {
    const t = this.#turretPos();
    const lv = this.#stats.overdriveNovaLevel;
    this.#hitstopLeft = Math.max(this.#hitstopLeft, 0.025);
    this.#waves.push({
      x: t.x,
      y: t.y,
      angle: -Math.PI / 2,
      halfArc: Math.PI,
      radius: 20,
      maxRadius: Math.hypot(this.#w, this.#h) * 0.82,
      speed: 640,
      damage: Math.round(this.#stats.relicPowerBase * (1.8 + lv * 0.7)),
      knockback: 62,
      isSakura: true,
      sourceCat: 'relic',
      hitIds: new Set(),
      spawnedVortex: true,
    });
    this.#audio?.playExplosion?.();
  }

  #enemyKbResist(enemy) {
    if (enemy.kind === 'charger' && (enemy.dashState === 'telegraph' || enemy.dashState === 'dash')) {
      return 1.0;
    }
    return enemy.kbResist ?? 0;
  }

  /** 带递减收益（1.0 → 0.45 → 0.18 → 0 触发 1.8s 霸体护盾）与按怪种抗性的统一击退入口。 */
  #applyKnockback(enemy, impulseX, impulseY, { countStack = true } = {}) {
    if (!enemy || enemy.hp <= 0 || enemy.warpLeft > 0) return false;
    const resist = this.#enemyKbResist(enemy);
    if (resist >= 1.0 || enemy.kbImmuneLeft > 0) return false;

    let dr = 1.0;
    if (countStack) {
      dr = KB_DR_TABLE[Math.min(KB_DR_TABLE.length - 1, enemy.kbStacks)];
      if (dr <= 0) {
        enemy.kbImmuneLeft = KB_IMMUNE_SEC;
        enemy.kbStacks = 0;
        enemy.kbDecayTimer = 0;
        this.#audio?.playUnstoppable?.();
        this.#spawnRing(enemy.x, enemy.y, enemy.radius * 2.1, this.#palette.highlight);
        this.#spawnFloater(
          enemy.x,
          enemy.y - enemy.radius - 6,
          ARCADE_2099_COPY.floaterUnstoppable,
          this.#palette.highlight,
          false,
        );
        return false;
      }
      enemy.kbStacks += 1;
      enemy.kbDecayTimer = KB_DECAY_SEC;
    }

    const scale = dr * (1 - resist);
    enemy.kbVx += impulseX * scale;
    enemy.kbVy += impulseY * scale;
    const mag = Math.hypot(enemy.kbVx, enemy.kbVy);
    if (mag > 320) {
      const k = 320 / mag;
      enemy.kbVx *= k;
      enemy.kbVy *= k;
    }
    return true;
  }

  /* ==================== 目标选择与强制集火 ==================== */
  #targetableEnemies(excludeIds = null) {
    return this.#enemies.filter(
      (e) =>
        e.hp > 0 &&
        e.warpLeft <= 0 &&
        e.bossInvuln <= 0 &&
        e.y >= 18 &&
        (!excludeIds || !excludeIds.has(e.id)),
    );
  }

  #focusedEnemy() {
    if (!this.#focusActive) return null;
    const near = this.#targetableEnemies()
      .filter((e) => distSq(e.x, e.y, this.#focusX, this.#focusY) <= (e.radius + 58) ** 2)
      .sort((a, b) => distSq(a.x, a.y, this.#focusX, this.#focusY) - distSq(b.x, b.y, this.#focusX, this.#focusY));
    return near[0] || null;
  }

  #pickTargets(count, excludeIds = null) {
    const locked = this.#focusedEnemy();
    if (locked && (!excludeIds || !excludeIds.has(locked.id))) {
      return [locked];
    }
    const candidates = this.#targetableEnemies(excludeIds);
    if (!candidates.length) return [];
    const t = this.#turretPos();

    if (this.#focusActive) {
      candidates.sort(
        (a, b) => distSq(a.x, a.y, this.#focusX, this.#focusY) - distSq(b.x, b.y, this.#focusX, this.#focusY),
      );
      return candidates.slice(0, count);
    }

    if (this.#targetMode === 'strongest') {
      candidates.sort((a, b) => b.hp - a.hp || b.y - a.y);
    } else if (this.#targetMode === 'lowest') {
      candidates.sort((a, b) => a.hp - b.hp || b.y - a.y);
    } else {
      candidates.sort((a, b) => distSq(a.x, a.y, t.x, t.y) - distSq(b.x, b.y, t.x, t.y));
    }
    return candidates.slice(0, count);
  }

  #findUrgentOrb(maxRange = Infinity) {
    if (!this.#bossOrbs.length) return null;
    const t = this.#turretPos();
    const hasEnemies = this.#targetableEnemies().length > 0;
    const dangerY = this.#shieldLineY() - 185;
    let best = null;
    for (const orb of this.#bossOrbs) {
      if (hasEnemies && orb.y < dangerY) continue;
      if (Math.hypot(orb.x - t.x, orb.y - t.y) > maxRange) continue;
      if (!best || orb.y > best.y) best = orb;
    }
    return best;
  }

  #damageOrb(orbIndex, dmg, burstColor = null) {
    const orb = this.#bossOrbs[orbIndex];
    if (!orb) return false;
    orb.hp -= dmg;
    this.#spawnBurst(orb.x, orb.y, burstColor || this.#palette.highlight, 6, 115);
    if (orb.hp <= 0) {
      this.#bossOrbs.splice(orbIndex, 1);
      this.#score += orb.kind === 'sniper_bolt' ? 35 : 60;
      this.#spawnRing(orb.x, orb.y, 28, this.#palette.highlight);
      return true;
    }
    return false;
  }

  #updateMainWeapon(dt) {
    const t = this.#turretPos();
    const overdrive = this.#overdriveLeft > 0;
    const rateScale = overdrive ? 1.55 : 1;

    if (this.#weaponId === 'laser') {
      this.#updateLaserWeapon(dt, overdrive);
      return;
    }

    this.#fireCooldown -= dt;
    if (this.#fireCooldown > 0) return;

    const visibleTargets = this.#pickTargets(8);
    const maxOrbRange = this.#weaponId === 'wave' ? this.#stats.waveRange + 24 : Infinity;
    const urgentOrb = !this.#focusActive ? this.#findUrgentOrb(maxOrbRange) : null;
    // 严格不向空地盲射打空气（但保留对迫近防线或残余狙击弹/Boss 球的主动拦截）
    if (!visibleTargets.length && !urgentOrb) return;

    // 冲击波射程守卫：确保至少 1 个目标或迫近能量弹进入有效射程才释放
    if (this.#weaponId === 'wave') {
      const effRange = this.#stats.waveRange;
      const inRange =
        Boolean(urgentOrb) ||
        visibleTargets.some((e) => Math.hypot(e.x - t.x, e.y - t.y) <= effRange + 28);
      if (!inRange) return;
    }

    const primary = urgentOrb || visibleTargets[0];
    const baseAngle = computeLeadAngle(t.x, t.y - 12, primary, this.#stats.projSpeed);
    this.#turretAngle = baseAngle;
    this.#turretRecoil = 6.5;
    this.#muzzleFlash = 1;

    this.#fireCooldown = 1 / Math.max(0.2, this.#stats.fireRate * rateScale);
    this.#audio?.playShot?.(this.#weaponId);

    switch (this.#weaponId) {
      case 'bow':
        this.#fireBow(visibleTargets, baseAngle, overdrive, urgentOrb);
        break;
      case 'wave':
        this.#fireWave(visibleTargets, baseAngle, overdrive, urgentOrb);
        break;
      case 'fireball':
        this.#fireFireball(visibleTargets, baseAngle, overdrive, urgentOrb);
        break;
      case 'arc':
        this.#fireArc(visibleTargets, overdrive, urgentOrb);
        break;
      case 'blade':
        this.#fireBlade(visibleTargets, baseAngle, overdrive, urgentOrb);
        break;
      default:
        break;
    }
  }

  #fireBow(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 1 : 0);
    const bounce = this.#stats.bounce + (overdrive ? 2 : 0);
    const speed = this.#stats.projSpeed * (overdrive ? 1.12 : 1);

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const dupIndex = targets.length ? Math.floor(i / targets.length) : i;
      const microOffset = dupIndex === 0 ? 0 : (dupIndex % 2 === 1 ? 1 : -1) * Math.ceil(dupIndex / 2) * 0.032;
      const angle = aimOrb
        ? computeLeadAngle(t.x, t.y - 12, urgentOrb, speed)
        : assigned
          ? computeLeadAngle(t.x, t.y - 12, assigned, speed) + microOffset
          : fallbackAngle + microOffset;

      this.#projectiles.push({
        kind: 'arrow',
        x: t.x + Math.cos(angle) * 22,
        y: t.y - 12 + Math.sin(angle) * 22,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        speed,
        targetId: assigned?.id || null,
        radius: this.#stats.awakened ? 8.5 : 7,
        damage: this.#stats.damage,
        pierceLeft: this.#stats.pierce + (overdrive ? 2 : 0),
        pierceCount: 0,
        bouncesLeft: bounce,
        hitIds: new Set(),
        trail: [],
        overdrive,
        life: 2.8,
      });
    }
  }

  #updateLaserWeapon(dt, overdrive) {
    const t = this.#turretPos();
    const beamCount = Math.max(1, this.#stats.projectiles);
    while (this.#beams.length < beamCount) {
      this.#beams.push({
        targetId: null,
        heatTime: 0,
        grace: 0,
        tickCd: 0,
        endX: t.x,
        endY: t.y - 200,
        forkOriginX: t.x,
        forkOriginY: t.y - 200,
        forks: [],
        tier: 1,
      });
    }
    if (this.#beams.length > beamCount) this.#beams.length = beamCount;

    const lockedFocus = this.#focusedEnemy();
    const visible = this.#targetableEnemies();
    const urgentOrb = !lockedFocus ? this.#findUrgentOrb() : null;
    const usedIds = new Set();

    for (let i = 0; i < this.#beams.length; i += 1) {
      const beam = this.#beams[i];
      const interceptOrb = i === 0 && urgentOrb;
      let target = interceptOrb ? null : lockedFocus || visible.find((e) => e.id === beam.targetId) || null;
      if (!interceptOrb && !lockedFocus && (!target || usedIds.has(target.id))) {
        target = this.#pickTargets(1, usedIds)[0] || null;
        // 仅在场上确实只剩 1 只怪（如单 Boss）时允许副光束合流（但副光束伤害系数 65% 防止瞬秒）
        if (!target && visible.length === 1) target = visible[0];
      }

      if (interceptOrb) {
        beam.targetId = -1;
        beam.grace = 0.55;
        beam.forkOriginX = urgentOrb.x;
        beam.forkOriginY = urgentOrb.y;
        beam.endX = urgentOrb.x;
        beam.endY = urgentOrb.y;
        beam.forks = [];
        this.#turretAngle = Math.atan2(urgentOrb.y - (t.y - 12), urgentOrb.x - t.x);
        beam.heatTime = overdrive ? 4.5 : Math.min(4.5, beam.heatTime + dt);
        const heatProgress = clamp(beam.heatTime / 3.6, 0, 1);
        const heatMult = 1 + (this.#stats.maxHeat - 1) * heatProgress;
        beam.tier = overdrive || beam.heatTime >= 2.8 ? 3 : beam.heatTime >= 1.2 ? 2 : 1;

        const tickInterval = 1 / Math.max(2, this.#stats.fireRate * (overdrive ? 1.55 : 1));
        beam.tickCd -= dt;
        if (beam.tickCd <= 0) {
          beam.tickCd = tickInterval;
          this.#audio?.playShot?.('laser', beam.tier);
          const orbIdx = this.#bossOrbs.indexOf(urgentOrb);
          if (orbIdx >= 0) {
            this.#damageOrb(orbIdx, this.#stats.damage * heatMult * 1.15, this.#palette.accent);
          }
        }
        continue;
      }

      if (!target) {
        beam.targetId = null;
        beam.forks = [];
        beam.grace = Math.max(0, beam.grace - dt);
        if (beam.grace <= 0) beam.heatTime = Math.max(0, beam.heatTime - dt * 1.8);
        continue;
      }

      const isSharedStack = usedIds.has(target.id);
      usedIds.add(target.id);
      beam.targetId = target.id;
      beam.grace = 0.55;
      beam.forkOriginX = target.x;
      beam.forkOriginY = target.y;
      beam.endX = target.x;
      beam.endY = target.y;
      if (i === 0) {
        this.#turretAngle = Math.atan2(target.y - (t.y - 12), target.x - t.x);
      }

      beam.heatTime = overdrive ? 4.5 : Math.min(4.5, beam.heatTime + dt);
      const heatProgress = clamp(beam.heatTime / 3.6, 0, 1);
      const heatMult = 1 + (this.#stats.maxHeat - 1) * heatProgress;
      beam.tier = overdrive || beam.heatTime >= 2.8 ? 3 : beam.heatTime >= 1.2 ? 2 : 1;

      const forkCount = this.#stats.prismForks + (overdrive ? 2 : 0);
      const forkTargets = [];
      if (forkCount > 0) {
        const nearby = visible
          .filter((e) => e.id !== target.id && distSq(e.x, e.y, target.x, target.y) <= 200 * 200)
          .sort((a, b) => distSq(a.x, a.y, target.x, target.y) - distSq(b.x, b.y, target.x, target.y))
          .slice(0, forkCount);
        for (const nb of nearby) forkTargets.push(nb);
      }
      beam.forks = forkTargets.map((nb) => ({ x: nb.x, y: nb.y }));

      // 过载超新星计算终点（但折射原点保持在锁定目标 forkOrigin，彻底消灭穿帮！）
      const startX = t.x;
      const startY = t.y - 12;
      if (overdrive) {
        const ang = Math.atan2(target.y - startY, target.x - startX);
        const span = Math.hypot(this.#w, this.#h);
        beam.endX = startX + Math.cos(ang) * span;
        beam.endY = startY + Math.sin(ang) * span;
      }

      const tickInterval = 1 / Math.max(2, this.#stats.fireRate * (overdrive ? 1.55 : 1));
      beam.tickCd -= dt;
      if (beam.tickCd <= 0) {
        beam.tickCd = tickInterval;
        if (i === 0) this.#audio?.playShot?.('laser', beam.tier);
        const hitDmg = this.#stats.damage * heatMult * (isSharedStack ? 0.65 : 1);

        if (overdrive) {
          for (const enemy of visible) {
            if (pointToSegDistSq(enemy.x, enemy.y, startX, startY, beam.endX, beam.endY) <= (enemy.radius + 16) ** 2) {
              enemy.burnTimer = Math.max(enemy.burnTimer, 1.8);
              enemy.burnDps = Math.max(enemy.burnDps, Math.round(this.#stats.damage * 0.9));
              this.#damageEnemy(enemy, hitDmg, { source: 'laser', cat: 'main', chargeGain: 0.14 });
            }
          }
        } else {
          target.burnTimer = Math.max(target.burnTimer, 1.5);
          target.burnDps = Math.max(target.burnDps, Math.round(this.#stats.damage * 0.7));
          this.#damageEnemy(target, hitDmg, { source: 'laser', cat: 'main', chargeGain: 0.28 });
        }

        // 光束穿过的敌方能量球/狙击弹也可顺带熔毁拦截
        for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
          const orb = this.#bossOrbs[oi];
          if (pointToSegDistSq(orb.x, orb.y, startX, startY, beam.endX, beam.endY) <= (orb.r + 12) ** 2) {
            this.#damageOrb(oi, hitDmg, this.#palette.accent);
          }
        }

        for (const nb of forkTargets) {
          if (nb.hp > 0) {
            this.#damageEnemy(nb, hitDmg * 0.6, { source: 'laser', cat: 'main', chargeGain: 0.1 });
          }
        }
      }
    }
  }

  #fireWave(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles;
    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const ang = aimOrb
        ? Math.atan2(urgentOrb.y - t.y, urgentOrb.x - t.x)
        : assigned
          ? Math.atan2(assigned.y - t.y, assigned.x - t.x)
          : fallbackAngle;
      this.#spawnShockwave(ang, overdrive, overdrive ? 1.18 : 1);
      if (this.#stats.waveAftershockLv > 0 || overdrive) {
        this.#aftershockQueue.push({
          delay: 0.22,
          angle: ang,
          isSakura: true,
          powerMult: 0.74 + this.#stats.waveAftershockLv * 0.14,
        });
      }
    }
  }

  #spawnShockwave(angle, isSakura, powerMult = 1) {
    const t = this.#turretPos();
    const halfArc = ((this.#stats.waveWidth + (isSakura ? 12 : 0)) * Math.PI) / 180 / 2;
    const effRange = this.#stats.waveRange;
    this.#waves.push({
      x: t.x,
      y: t.y,
      angle,
      halfArc: Math.min(Math.PI, halfArc),
      radius: 26,
      maxRadius: effRange,
      speed: this.#stats.projSpeed,
      damage: Math.round(this.#stats.damage * powerMult),
      knockback: this.#stats.knockback * powerMult,
      isSakura,
      sourceCat: 'main',
      hitIds: new Set(),
      spawnedVortex: false,
    });
  }

  #fireFireball(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 1 : 0);
    const speed = this.#stats.projSpeed * (overdrive ? 1.14 : 1);

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const dupIndex = targets.length ? Math.floor(i / targets.length) : i;
      const microOffset = dupIndex === 0 ? 0 : (dupIndex % 2 === 1 ? 1 : -1) * Math.ceil(dupIndex / 2) * 0.048;
      const ang = aimOrb
        ? computeLeadAngle(t.x, t.y - 12, urgentOrb, speed)
        : assigned
          ? computeLeadAngle(t.x, t.y - 12, assigned, speed) + microOffset
          : fallbackAngle + microOffset;

      this.#projectiles.push({
        kind: 'fireball',
        x: t.x + Math.cos(ang) * 20,
        y: t.y - 12 + Math.sin(ang) * 20,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        speed,
        targetId: assigned?.id || null,
        radius: this.#stats.awakened ? 13 : 10.5,
        damage: this.#stats.damage,
        blastRadius: this.#stats.blastRadius,
        clusterCount: this.#stats.clusterCount + (overdrive ? 2 : 0),
        isSub: false,
        trail: [],
        life: 2.2,
      });
    }
  }

  #fireArc(targets, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    if (urgentOrb) {
      const pts = [{ x: t.x, y: t.y - 12 }, { x: urgentOrb.x, y: urgentOrb.y }];
      const ox = urgentOrb.x;
      const oy = urgentOrb.y;
      const orbIdx = this.#bossOrbs.indexOf(urgentOrb);
      if (orbIdx >= 0) {
        this.#damageOrb(orbIdx, this.#stats.damage * 1.15, this.#palette.accent);
      }
      // 顺带串联摧毁邻近 180px 内其他能量弹
      let extraZaps = 0;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0 && extraZaps < 2; oi -= 1) {
        const other = this.#bossOrbs[oi];
        if (distSq(other.x, other.y, ox, oy) <= 180 * 180) {
          pts.push({ x: other.x, y: other.y });
          this.#damageOrb(oi, this.#stats.damage * 1.05, this.#palette.accent);
          extraZaps += 1;
        }
      }
      this.#arcEffects.push({
        points: pts,
        life: 0.2,
        maxLife: 0.2,
        color: overdrive ? this.#palette.glow : this.#palette.accent,
        width: overdrive ? 3.0 : 2.2,
      });
      if (!targets.length) return;
    }

    if (!targets.length) return;
    const casts = this.#stats.projectiles;
    for (let c = 0; c < casts; c += 1) {
      const startTarget = targets[c % targets.length];
      const jumps = this.#stats.chainCount + (overdrive ? 4 : 0);
      this.#castChainLightning(t.x, t.y - 12, startTarget, jumps, this.#stats.damage, overdrive, 'main');
    }

    if (overdrive) {
      const shocked = this.#targetableEnemies().filter((e) => e.shockTimer > 0).slice(0, 8);
      for (const e of shocked) {
        this.#damageEnemy(e, this.#stats.damage * 0.55, { source: 'arc', cat: 'main', chargeGain: 0 });
        this.#spawnBurst(e.x, e.y, this.#palette.accent, 5, 110);
      }
    }
  }

  #castChainLightning(startX, startY, firstTarget, maxJumps, baseDmg, overdrive, cat) {
    const points = [{ x: startX, y: startY }];
    const visited = new Set();
    const jumpRange = this.#stats.hasStormTide ? 310 : 220;
    const maxRebounds = this.#stats.arcReboundLv > 0 ? 1 + this.#stats.arcReboundLv * 2 : 0;
    let reboundsUsed = 0;
    let current = firstTarget;
    let prevX = startX;
    let prevY = startY;
    let curDmg = baseDmg;

    for (let j = 0; j < maxJumps && current; j += 1) {
      points.push({ x: current.x, y: current.y });
      visited.add(current.id);
      current.shockTimer = Math.max(current.shockTimer, 4.5);
      const wasCrit = this.#damageEnemy(current, curDmg, {
        source: 'arc',
        cat,
        chargeGain: j === 0 ? 1.5 : 0.35,
      });

      // 电弧跳跃路径与落点顺带劈毁邻近狙击弹与 Boss 能量球
      let zappedOrbs = 0;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0 && zappedOrbs < 2; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        const nearNode = distSq(orb.x, orb.y, current.x, current.y) <= 130 * 130;
        const nearSeg = pointToSegDistSq(orb.x, orb.y, prevX, prevY, current.x, current.y) <= (orb.r + 22) ** 2;
        if (nearNode || nearSeg) {
          this.#arcEffects.push({
            points: [{ x: current.x, y: current.y }, { x: orb.x, y: orb.y }],
            life: 0.14,
            maxLife: 0.14,
            color: this.#palette.accent,
            width: 1.8,
          });
          this.#damageOrb(oi, curDmg * 1.15, this.#palette.accent);
          zappedOrbs += 1;
        }
      }

      if (
        cat === 'main' &&
        this.#stats.arcCloudLv > 0 &&
        (wasCrit || j === 1) &&
        this.#clouds.length < 3 + this.#stats.arcCloudLv
      ) {
        this.#clouds.push({
          x: current.x,
          y: current.y,
          radius: 78 + this.#stats.arcCloudLv * 12,
          life: 4.5,
          tickCd: 0.25,
          boltDmg: Math.round(this.#stats.damage * (0.45 + this.#stats.arcCloudLv * 0.22)),
        });
      }

      prevX = current.x;
      prevY = current.y;
      curDmg *= this.#stats.arcChainDecay;

      const alive = this.#targetableEnemies();
      let next = alive
        .filter((e) => !visited.has(e.id) && distSq(e.x, e.y, prevX, prevY) <= jumpRange * jumpRange)
        .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;

      // 超导折返：支持双精英折返 AND 单 Boss 隔空折返电击（Lv.2/3 提高折返次数与保伤）！
      if (!next && reboundsUsed < maxRebounds) {
        reboundsUsed += 1;
        next = alive
          .filter((e) => e.id !== current.id && distSq(e.x, e.y, prevX, prevY) <= (jumpRange + 25) ** 2)
          .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;

        if (!next && current.hp > 0) {
          // 单 Boss 折返环雷：先向外跳一个折返虚点再劈回 Boss 自身！
          const loopAng = (j * 2.1) % TAU;
          points.push({
            x: current.x + Math.cos(loopAng) * (current.radius + 26),
            y: current.y + Math.sin(loopAng) * (current.radius + 26),
          });
          next = current;
          curDmg *= 0.8 + this.#stats.arcReboundLv * 0.05;
        }
      }
      current = next;
    }

    if (points.length >= 2) {
      this.#arcEffects.push({
        points,
        life: 0.2,
        maxLife: 0.2,
        color: overdrive ? this.#palette.glow : this.#palette.accent,
        width: overdrive ? 3.2 : 2.2,
      });
    }
  }

  #fireBlade(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.bladeCount + (overdrive ? 1 : 0);
    const speed = this.#stats.projSpeed * (overdrive ? 1.15 : 1);

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const aimX = aimOrb ? urgentOrb.x : assigned ? assigned.x : t.x + Math.cos(fallbackAngle) * 280;
      const aimY = aimOrb ? urgentOrb.y : assigned ? assigned.y : t.y + Math.sin(fallbackAngle) * 280;

      this.#blades.push({
        x: t.x,
        y: t.y - 12,
        speed,
        targetId: assigned?.id || null,
        apexX: aimX,
        apexY: aimY,
        returnTargetId: null,
        stage: 'out',
        hoverLeft: this.#stats.dwellTime,
        idleHoverTime: 0,
        radius: this.#stats.bladeRadius * (overdrive ? 1.24 : 1),
        damage: this.#stats.damage,
        rot: 0,
        isPhantom: false,
        trail: [],
        hitCds: new Map(),
      });
    }
  }

  /* ==================== 跨流派遗物（统一消费归一化 relicPowerBase） ==================== */
  #syncPatrolBladeCount() {
    const targetCount = this.#stats?.orbitBladeCount || 0;
    const { left, right } = this.#laneBounds();
    while (this.#patrolBlades.length < targetCount) {
      const idx = this.#patrolBlades.length;
      const frac = targetCount > 1 ? idx / Math.max(1, targetCount - 1) : 0.5;
      const x = left + (right - left) * frac;
      this.#patrolBlades.push({
        x,
        y: this.#shieldYAt(x) - 10,
        dir: idx % 2 === 0 ? 1 : -1,
        rot: idx * 1.2,
        hitCds: new Map(),
      });
    }
    if (this.#patrolBlades.length > targetCount) {
      this.#patrolBlades.length = targetCount;
    }
  }

  #updatePatrolBlades(dt) {
    if (!this.#patrolBlades.length) return;
    const { left, right } = this.#laneBounds();
    const dangerTopY = this.#shieldLineY() - Math.min(210, this.#h * 0.35);
    const visible = this.#targetableEnemies();
    const threats = visible.filter((e) => e.y >= dangerTopY).sort((a, b) => b.y - a.y);

    for (let i = 0; i < this.#patrolBlades.length; i += 1) {
      const pb = this.#patrolBlades[i];
      pb.rot -= dt * 16;
      for (const [eid, cd] of pb.hitCds.entries()) {
        if (cd - dt <= 0) pb.hitCds.delete(eid);
        else pb.hitCds.set(eid, cd - dt);
      }

      const assignedThreat = threats.length > 0 ? threats[i % threats.length] : null;
      if (assignedThreat) {
        const dx = assignedThreat.x - pb.x;
        const dy = assignedThreat.y - pb.y;
        const d = Math.hypot(dx, dy);
        if (d > 2) {
          const step = Math.min(d, 480 * dt);
          pb.x += (dx / d) * step;
          pb.y += (dy / d) * step;
        }
      } else {
        pb.x += pb.dir * 350 * dt;
        if (pb.x <= left - 18) {
          pb.x = left - 18;
          pb.dir = 1;
        } else if (pb.x >= right + 18) {
          pb.x = right + 18;
          pb.dir = -1;
        }
        const targetY = this.#shieldYAt(pb.x) - 10;
        pb.y += (targetY - pb.y) * (1 - Math.exp(-10 * dt));
      }

      const hitR = this.#stats.patrolBladeRadius + 2;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        if (distSq(pb.x, pb.y, orb.x, orb.y) <= (orb.r + hitR + 3) ** 2) {
          this.#bossOrbs.splice(oi, 1);
          this.#score += orb.kind === 'sniper_bolt' ? 35 : 60;
          this.#spawnBurst(orb.x, orb.y, this.#palette.secondary, 8, 125);
        }
      }
      for (const enemy of visible) {
        if (pb.hitCds.has(enemy.id)) continue;
        if (distSq(pb.x, pb.y, enemy.x, enemy.y) <= (enemy.radius + hitR) ** 2) {
          pb.hitCds.set(enemy.id, 0.28);
          this.#damageEnemy(enemy, this.#stats.patrolBladeDmg, {
            source: 'patrol',
            cat: 'patrol',
            chargeGain: 0.4,
          });
          this.#applyKnockback(enemy, 0, -32, { countStack: false });
        }
      }
    }
  }

  #updateRelicModules(dt) {
    const t = this.#turretPos();
    const visible = this.#targetableEnemies();
    const base = this.#stats.relicPowerBase;

    if (this.#stats.subLaserLv > 0) {
      const sx = t.x - 58;
      const sy = t.y + 4;
      const strongest = [...visible].sort((a, b) => b.hp - a.hp)[0] || null;
      if (strongest) {
        if (!this.#subLaserBeam) {
          this.#subLaserBeam = { tickCd: 0, x: sx, y: sy, endX: strongest.x, endY: strongest.y };
        }
        this.#subLaserBeam.x = sx;
        this.#subLaserBeam.y = sy;
        this.#subLaserBeam.endX = strongest.x;
        this.#subLaserBeam.endY = strongest.y;
        this.#subLaserBeam.tickCd -= dt;
        if (this.#subLaserBeam.tickCd <= 0) {
          this.#subLaserBeam.tickCd = 0.16;
          const dmg = base * (0.36 + (this.#stats.subLaserLv - 1) * 0.16);
          strongest.burnTimer = Math.max(strongest.burnTimer, 1.5);
          strongest.burnDps = Math.max(strongest.burnDps, Math.round(base * 0.35));
          this.#damageEnemy(strongest, dmg, { source: 'laser', cat: 'relic', chargeGain: 0.16 });
        }
      } else {
        this.#subLaserBeam = null;
      }
    } else {
      this.#subLaserBeam = null;
    }

    if (this.#stats.subWaveLv > 0 && visible.length > 0) {
      this.#subWaveCooldown -= dt;
      if (this.#subWaveCooldown <= 0) {
        this.#subWaveCooldown = Math.max(1.8, 2.8 - (this.#stats.subWaveLv - 1) * 0.25);
        this.#waves.push({
          x: t.x,
          y: t.y,
          angle: -Math.PI / 2,
          halfArc: Math.PI * 0.65,
          radius: 26,
          maxRadius: Math.max(300, this.#h * 0.45),
          speed: 460,
          damage: Math.round(base * (1.18 + (this.#stats.subWaveLv - 1) * 0.38)),
          knockback: 48,
          isSakura: true,
          sourceCat: 'relic',
          hitIds: new Set(),
          spawnedVortex: true,
        });
      }
    }

    if (this.#stats.subArcLv > 0 && visible.length > 0) {
      this.#subArcCooldown -= dt;
      if (this.#subArcCooldown <= 0) {
        this.#subArcCooldown = Math.max(1.0, 1.6 - (this.#stats.subArcLv - 1) * 0.2);
        const target = this.#pickTargets(1)[0];
        if (target) {
          const dmg = Math.round(base * (0.78 + (this.#stats.subArcLv - 1) * 0.28));
          this.#castChainLightning(t.x + 58, t.y + 4, target, 4 + this.#stats.subArcLv - 1, dmg, false, 'relic');
        }
      }
    }

    if (this.#stats.twinDronesLv > 0 && visible.length > 0) {
      this.#twinDroneCooldown -= dt;
      if (this.#twinDroneCooldown <= 0) {
        this.#twinDroneCooldown = 0.42 / (this.#overdriveLeft > 0 ? 1.45 : 1);
        const picks = this.#pickTargets(2);
        if (picks.length) {
          [-1, 1].forEach((side, idx) => {
            const target = picks[idx % picks.length];
            const dx = t.x + side * 42;
            const dy = t.y - 12;
            const ang = computeLeadAngle(dx, dy, target, 760);
            this.#projectiles.push({
              kind: 'drone_bolt',
              x: dx,
              y: dy,
              vx: Math.cos(ang) * 760,
              vy: Math.sin(ang) * 760,
              speed: 760,
              targetId: target.id,
              radius: 5.5,
              damage: Math.round(base * (0.48 + (this.#stats.twinDronesLv - 1) * 0.2)),
              pierceLeft: 0,
              pierceCount: 0,
              bouncesLeft: 0,
              hitIds: new Set(),
              trail: [],
              life: 1.8,
            });
          });
        }
      }
    }
  }

  /* ==================== 连续扫掠弹道 & 实体物理 ==================== */
  #updateProjectiles(dt) {
    const visible = this.#targetableEnemies();
    const { left, right } = this.#laneBounds();
    const wallLeft = Math.max(12, left - 20);
    const wallRight = Math.min(this.#w - 12, right + 20);

    for (let i = this.#projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.#projectiles[i];
      const prevX = p.x;
      const prevY = p.y;

      if (p.trail) {
        p.trail.push({ x: prevX, y: prevY });
        if (p.trail.length > (p.kind === 'fireball' ? 8 : 6)) p.trail.shift();
      }

      if (p.targetId && (p.kind === 'arrow' || p.kind === 'fireball' || p.kind === 'drone_bolt')) {
        const tgt = visible.find((e) => e.id === p.targetId && !p.hitIds?.has(e.id));
        if (tgt) {
          const desired = Math.atan2(tgt.y - p.y, tgt.x - p.x);
          const cur = Math.atan2(p.vy, p.vx);
          let diff = desired - cur;
          while (diff > Math.PI) diff -= TAU;
          while (diff < -Math.PI) diff += TAU;
          const turnRate = p.kind === 'fireball' ? 3.8 : 2.6;
          const nextAng = cur + clamp(diff, -turnRate * dt, turnRate * dt);
          const spd = p.speed || Math.hypot(p.vx, p.vy);
          p.vx = Math.cos(nextAng) * spd;
          p.vy = Math.sin(nextAng) * spd;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;

      // 三面星壁（左 / 右 / 顶）智能反弹折锁活敌，彻底激活弹壁星箭与共鸣！
      if (p.kind === 'arrow' && p.bouncesLeft > 0) {
        let bounced = false;
        if (p.x < wallLeft && p.vx < 0) {
          p.x = wallLeft;
          p.vx = -p.vx;
          bounced = true;
        } else if (p.x > wallRight && p.vx > 0) {
          p.x = wallRight;
          p.vx = -p.vx;
          bounced = true;
        } else if (p.y < 16 && p.vy < 0) {
          p.y = 16;
          p.vy = -p.vy;
          bounced = true;
        }
        if (bounced) {
          p.bouncesLeft -= 1;
          p.hitIds.clear();
          if (this.#stats.hasRicochetMaster) {
            p.pierceLeft += 1;
          }
          const nearest = visible
            .sort((a, b) => distSq(a.x, a.y, p.x, p.y) - distSq(b.x, b.y, p.x, p.y))[0];
          if (nearest) {
            const spd = p.speed || Math.hypot(p.vx, p.vy);
            const ang = computeLeadAngle(p.x, p.y, nearest, spd);
            p.vx = Math.cos(ang) * spd;
            p.vy = Math.sin(ang) * spd;
            p.targetId = nearest.id;
          }
          this.#spawnBurst(p.x, p.y, this.#palette.primary, 6, 120);
          this.#spawnRing(p.x, p.y, 24, this.#palette.primary);
        }
      }

      // 火球子母弹到期或主火球抵顶必爆（绝不蒸发！）
      if (p.kind === 'fireball' && (p.life <= 0 || p.y < 22)) {
        this.#detonateFireball(p);
        this.#projectiles.splice(i, 1);
        continue;
      }

      if (p.life <= 0 || p.x < -40 || p.x > this.#w + 40 || p.y < -40 || p.y > this.#h + 40) {
        this.#projectiles.splice(i, 1);
        continue;
      }

      // 顺手拦截 Boss 二阶段发射的能量球与狙击艇等离子弹！
      let hitOrb = false;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        if (pointToSegDistSq(orb.x, orb.y, prevX, prevY, p.x, p.y) <= (p.radius + orb.r + 4) ** 2) {
          if (p.kind === 'fireball') {
            this.#detonateFireball(p);
            this.#projectiles.splice(i, 1);
            hitOrb = true;
          } else {
            this.#damageOrb(oi, p.damage, this.#palette.highlight);
            if (p.pierceLeft <= 0) {
              this.#projectiles.splice(i, 1);
              hitOrb = true;
            }
          }
          break;
        }
      }
      if (hitOrb) continue;

      // 连续线段扫掠碰撞（100% 杜绝 2× 高速箭矢隧穿漏伤！）
      let removed = false;
      for (const enemy of visible) {
        if (enemy.hp <= 0 || p.hitIds?.has(enemy.id)) continue;
        if (pointToSegDistSq(enemy.x, enemy.y, prevX, prevY, p.x, p.y) > (p.radius + enemy.radius + 3) ** 2) continue;

        if (p.kind === 'fireball') {
          this.#detonateFireball(p);
          this.#projectiles.splice(i, 1);
          removed = true;
          break;
        }

        p.hitIds.add(enemy.id);
        const rampMult = p.kind === 'arrow' ? 1 + p.pierceCount * this.#stats.pierceRamp : 1;
        const wasCrit = this.#damageEnemy(enemy, p.damage * rampMult, {
          source: p.kind,
          cat: p.kind === 'drone_bolt' ? 'relic' : 'main',
          chargeGain: p.kind === 'drone_bolt' ? 0.25 : 1.0,
        });
        this.#spawnBurst(enemy.x, enemy.y, this.#palette.primary, 4, 95);

        if (p.kind === 'arrow' && wasCrit && this.#stats.bowBurstLv > 0) {
          const r = 64 + this.#stats.bowBurstLv * 14;
          this.#spawnBurst(enemy.x, enemy.y, this.#palette.primary, 12, 155);
          this.#spawnRing(enemy.x, enemy.y, r, this.#palette.primary);
          for (const nb of visible) {
            if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
              this.#damageEnemy(nb, p.damage * (0.48 + this.#stats.bowBurstLv * 0.2), {
                source: 'bow_burst',
                cat: 'dot',
                chargeGain: 0.15,
              });
            }
          }
        }

        if (p.pierceLeft > 0) {
          p.pierceLeft -= 1;
          p.pierceCount += 1;
          p.targetId = null;
        } else {
          this.#projectiles.splice(i, 1);
          removed = true;
          break;
        }
      }
      if (removed) continue;
    }
  }

  #detonateFireball(p) {
    this.#audio?.playExplosion?.();
    this.#spawnBurst(p.x, p.y, this.#palette.warn, p.isSub ? 9 : 16, p.isSub ? 125 : 195);
    this.#spawnBurst(p.x, p.y, this.#palette.secondaryStrong, p.isSub ? 5 : 10, 145);
    this.#spawnRing(p.x, p.y, p.blastRadius, this.#palette.warn);
    if (!p.isSub && this.#stats.blastRadius >= 85) {
      this.#shake = Math.max(this.#shake, 3.0);
    }

    const rSq = p.blastRadius * p.blastRadius;
    // 火球爆破冲击波同步清理半径内的狙击弹与 Boss 能量球
    for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
      const orb = this.#bossOrbs[oi];
      if (distSq(p.x, p.y, orb.x, orb.y) <= (p.blastRadius + orb.r + 6) ** 2) {
        this.#damageOrb(oi, p.damage, this.#palette.warn);
      }
    }
    for (const enemy of this.#targetableEnemies()) {
      if (distSq(p.x, p.y, enemy.x, enemy.y) <= (p.blastRadius + enemy.radius) ** 2) {
        const distFactor = distSq(p.x, p.y, enemy.x, enemy.y) <= rSq * 0.38 ? 1.0 : 0.82;
        enemy.burnTimer = Math.max(enemy.burnTimer, 3.4);
        enemy.burnDps = Math.max(enemy.burnDps, this.#stats.burnDps);
        this.#damageEnemy(enemy, p.damage * distFactor, {
          source: 'fireball',
          cat: p.isSub ? 'dot' : 'main',
          chargeGain: p.isSub ? 0.22 : 1.0,
        });
      }
    }

    // 焦土独立队列，满 12 块淘汰最旧，绝不被涡旋挤占！
    if (!p.isSub) {
      if (this.#scorchZones.length >= 12) this.#scorchZones.shift();
      this.#scorchZones.push({
        kind: 'scorch',
        x: p.x,
        y: p.y,
        radius: this.#stats.scorchRadius,
        life: this.#stats.scorchDuration,
        maxLife: this.#stats.scorchDuration,
        tickCd: 0.25,
        dps: this.#stats.burnDps,
      });
    }

    if (!p.isSub && p.clusterCount > 0) {
      for (let k = 0; k < p.clusterCount; k += 1) {
        const ang = (TAU * k) / p.clusterCount + randRange(-0.22, 0.22);
        const speed = randRange(190, 250);
        this.#projectiles.push({
          kind: 'fireball',
          x: p.x,
          y: p.y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          speed,
          targetId: null,
          radius: 7,
          damage: Math.round(p.damage * 0.58),
          blastRadius: Math.round(p.blastRadius * 0.68),
          clusterCount: 0,
          isSub: true,
          trail: [],
          life: 0.36,
        });
      }
    }
  }

  #updateShockwaves(dt) {
    const visible = this.#targetableEnemies();
    for (let i = this.#waves.length - 1; i >= 0; i -= 1) {
      const wv = this.#waves[i];
      wv.radius += wv.speed * dt;

      // 冲击波可震碎扇面范围内的 Boss 二阶段能量球与狙击艇等离子弹
      for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        const odx = orb.x - wv.x;
        const ody = orb.y - wv.y;
        const d = Math.hypot(odx, ody);
        if (Math.abs(d - wv.radius) > orb.r + 18) continue;
        let odiff = Math.atan2(ody, odx) - wv.angle;
        while (odiff > Math.PI) odiff -= TAU;
        while (odiff < -Math.PI) odiff += TAU;
        if (Math.abs(odiff) > wv.halfArc + 0.18) continue;
        this.#bossOrbs.splice(oi, 1);
        this.#score += orb.kind === 'sniper_bolt' ? 35 : 60;
        this.#spawnBurst(orb.x, orb.y, this.#palette.primary, 10, 140);
      }

      if (wv.radius >= wv.maxRadius) {
        if (!wv.spawnedVortex && this.#stats.waveVortexLv > 0) {
          wv.spawnedVortex = true;
          const dist = wv.maxRadius * 0.76;
          const vx = clamp(wv.x + Math.cos(wv.angle) * dist, 56, this.#w - 56);
          const vy = clamp(wv.y + Math.sin(wv.angle) * dist, 64, this.#shieldLineY() - 56);
          if (this.#vortexZones.length >= 5) this.#vortexZones.shift();
          this.#vortexZones.push({
            kind: 'vortex',
            x: vx,
            y: vy,
            radius: 78 + this.#stats.waveVortexLv * 12,
            life: 2.2 + this.#stats.waveVortexLv * 0.45,
            maxLife: 2.2 + this.#stats.waveVortexLv * 0.45,
            tickCd: 0.35,
            dps: Math.round(this.#stats.damage * (0.52 + this.#stats.waveVortexLv * 0.28)),
          });
        }
        this.#waves.splice(i, 1);
        continue;
      }

      for (const enemy of visible) {
        if (enemy.hp <= 0 || wv.hitIds.has(enemy.id)) continue;
        const dx = enemy.x - wv.x;
        const dy = enemy.y - wv.y;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dist - wv.radius) > enemy.radius + 20) continue;

        let diff = Math.atan2(dy, dx) - wv.angle;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        if (Math.abs(diff) > wv.halfArc) continue;

        wv.hitIds.add(enemy.id);
        this.#damageEnemy(enemy, wv.damage, {
          source: 'wave',
          cat: wv.sourceCat || 'main',
          chargeGain: 1.0,
        });

        const stormBoost = this.#stats.hasStormTide && enemy.shockTimer > 0 ? 1.3 : 1.0;
        const push = wv.knockback * stormBoost * 2.0;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        const pushed = this.#applyKnockback(enemy, nx * push, ny * push, { countStack: true });
        if (pushed) {
          enemy.slowTimer = Math.max(enemy.slowTimer, 0.85);
          enemy.slowRatio = Math.max(enemy.slowRatio, 0.18);
        }

        // 对 Boss 附带多米诺钝击震伤（解决冲击波打 Boss 无碰撞触发的短板）
        if (enemy.isBoss && this.#stats.dominoMult > 1) {
          this.#damageEnemy(enemy, Math.round(this.#stats.damage * 0.35 * (this.#stats.dominoMult - 1)), {
            source: 'domino',
            cat: 'dot',
            chargeGain: 0.25,
          });
        }
      }
    }
  }

  #updateZones(dt) {
    const visible = this.#targetableEnemies();

    for (let i = this.#scorchZones.length - 1; i >= 0; i -= 1) {
      const z = this.#scorchZones[i];
      z.life -= dt;
      if (z.life <= 0) {
        this.#scorchZones.splice(i, 1);
        continue;
      }
      z.tickCd -= dt;
      if (z.tickCd <= 0) {
        z.tickCd = 0.35;
        for (const enemy of visible) {
          if (enemy.hp <= 0) continue;
          if (distSq(z.x, z.y, enemy.x, enemy.y) <= (z.radius + enemy.radius) ** 2) {
            enemy.burnTimer = Math.max(enemy.burnTimer, 2.2);
            enemy.burnDps = Math.max(enemy.burnDps, z.dps);
            this.#damageEnemy(enemy, z.dps * 0.35, { source: 'scorch', cat: 'dot', chargeGain: 0.1 });
          }
        }
      }
    }

    for (let i = this.#vortexZones.length - 1; i >= 0; i -= 1) {
      const z = this.#vortexZones[i];
      z.life -= dt;
      if (z.life <= 0) {
        this.#vortexZones.splice(i, 1);
        continue;
      }
      for (const enemy of visible) {
        if (enemy.kbImmuneLeft > 0 || this.#enemyKbResist(enemy) >= 1.0) continue;
        const dx = z.x - enemy.x;
        const dy = z.y - enemy.y;
        const d = Math.hypot(dx, dy);
        if (d > 4 && d <= z.radius + enemy.radius) {
          const pull = (enemy.isBoss ? 10 : 56 * (1 - this.#enemyKbResist(enemy))) * dt;
          enemy.x += (dx / d) * pull;
          enemy.y += (dy / d) * pull;
          enemy.slowTimer = Math.max(enemy.slowTimer, 0.35);
          enemy.slowRatio = Math.max(enemy.slowRatio, 0.22);
        }
      }
      z.tickCd -= dt;
      if (z.tickCd <= 0) {
        z.tickCd = 0.35;
        for (const enemy of visible) {
          if (enemy.hp <= 0) continue;
          if (distSq(z.x, z.y, enemy.x, enemy.y) <= (z.radius + enemy.radius) ** 2) {
            this.#damageEnemy(enemy, z.dps * 0.4, { source: 'vortex', cat: 'dot', chargeGain: 0.1 });
          }
        }
      }
    }
  }

  #updateClouds(dt) {
    const visible = this.#targetableEnemies();
    for (let i = this.#clouds.length - 1; i >= 0; i -= 1) {
      const cl = this.#clouds[i];
      cl.life -= dt;
      cl.x += Math.sin(this.#time * 1.4 + i) * 14 * dt;
      if (cl.life <= 0) {
        this.#clouds.splice(i, 1);
        continue;
      }
      cl.tickCd -= dt;
      if (cl.tickCd <= 0) {
        cl.tickCd = 0.42;
        const targets = visible
          .filter((e) => e.hp > 0 && distSq(cl.x, cl.y, e.x, e.y) <= (cl.radius + e.radius) ** 2)
          .slice(0, 2);
        for (const e of targets) {
          e.shockTimer = Math.max(e.shockTimer, 3.0);
          this.#damageEnemy(e, cl.boltDmg, { source: 'arc_cloud', cat: 'dot', chargeGain: 0.22 });
          this.#arcEffects.push({
            points: [{ x: cl.x, y: cl.y }, { x: e.x, y: e.y }],
            life: 0.14,
            maxLife: 0.14,
            color: this.#palette.primary,
            width: 1.8,
          });
        }
      }
    }
  }

  #updateBlades(dt) {
    const t = this.#turretPos();
    const visible = this.#targetableEnemies();

    for (let i = this.#blades.length - 1; i >= 0; i -= 1) {
      const b = this.#blades[i];
      b.rot += dt * (b.stage === 'hover' ? 28 : 18);
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 6) b.trail.shift();

      for (const [eid, cd] of b.hitCds.entries()) {
        if (cd - dt <= 0) b.hitCds.delete(eid);
        else b.hitCds.set(eid, cd - dt);
      }

      if (b.stage === 'out') {
        const tgt = visible.find((e) => e.id === b.targetId) || null;
        if (tgt) {
          b.apexX = tgt.x;
          b.apexY = tgt.y;
        }
        const dx = b.apexX - b.x;
        const dy = b.apexY - b.y;
        const d = Math.hypot(dx, dy);
        const step = Math.min(d, b.speed * dt);
        if (d <= step + 8) {
          b.x = b.apexX;
          b.y = b.apexY;
          b.stage = 'hover';
        } else {
          b.x += (dx / d) * step;
          b.y += (dy / d) * step;
        }
      } else if (b.stage === 'hover') {
        const nearby = visible
          .filter((e) => distSq(e.x, e.y, b.x, b.y) <= 95 * 95)
          .sort((a, b2) => distSq(a.x, a.y, b.x, b.y) - distSq(b2.x, b2.y, b.x, b.y))[0];
        if (nearby) {
          b.idleHoverTime = 0;
          b.x += (nearby.x - b.x) * (1 - Math.exp(-8 * dt));
          b.y += (nearby.y - b.y) * (1 - Math.exp(-8 * dt));
        } else {
          // 周围无敌时 0.16s 自动提前返航，不再傻停半空空转！
          b.idleHoverTime += dt;
        }
        b.hoverLeft -= dt;
        if (b.hoverLeft <= 0 || b.idleHoverTime >= 0.16) {
          b.stage = 'return';
          const detour = visible
            .filter((e) => e.id !== b.targetId && e.y > b.y - 20)
            .sort((a, b2) => distSq(a.x, a.y, b.x, b.y) - distSq(b2.x, b2.y, b.x, b.y))[0];
          b.returnTargetId = detour?.id || null;
          this.#maybeSplitBlade(b);
        }
      } else {
        const detour = b.returnTargetId ? visible.find((e) => e.id === b.returnTargetId) : null;
        const destX = detour ? detour.x : t.x;
        const destY = detour ? detour.y : t.y - 12;
        const dx = destX - b.x;
        const dy = destY - b.y;
        const d = Math.hypot(dx, dy);
        const step = Math.min(d, 680 * dt);
        if (detour && d <= step + 10) {
          b.returnTargetId = null;
        } else if (!detour && d <= step + 12) {
          this.#blades.splice(i, 1);
          continue;
        }
        if (d > 1) {
          b.x += (dx / d) * step;
          b.y += (dy / d) * step;
        }
      }

      for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        if (distSq(b.x, b.y, orb.x, orb.y) <= (b.radius + orb.r + 3) ** 2) {
          this.#bossOrbs.splice(oi, 1);
          this.#score += orb.kind === 'sniper_bolt' ? 35 : 60;
          this.#spawnBurst(orb.x, orb.y, this.#palette.secondaryStrong, 7, 120);
        }
      }
      for (const enemy of visible) {
        if (enemy.hp <= 0 || b.hitCds.has(enemy.id)) continue;
        if (distSq(b.x, b.y, enemy.x, enemy.y) <= (b.radius + enemy.radius) ** 2) {
          b.hitCds.set(enemy.id, b.stage === 'hover' ? 0.2 : 0.26);
          const forceCrit = b.stage === 'return' && this.#stats.bladeGiantLv > 0;
          const phantomMult = b.isPhantom ? 0.65 + Math.min(3, this.#stats.bladeSplitLv) * 0.08 : 1;
          this.#damageEnemy(enemy, b.damage * phantomMult, {
            source: 'blade',
            cat: 'main',
            chargeGain: 0.55,
            forceCrit,
          });
          this.#spawnBurst(enemy.x, enemy.y, this.#palette.secondaryStrong, 4, 100);
        }
      }
    }
  }

  #maybeSplitBlade(blade) {
    if (blade.isPhantom || this.#stats.bladeSplitLv <= 0) return;
    const count = Math.min(3, this.#stats.bladeSplitLv);
    for (let k = 0; k < count; k += 1) {
      if (this.#blades.length >= 28) break;
      const offsetX = (k % 2 === 0 ? 1 : -1) * (28 + Math.floor(k / 2) * 24);
      this.#blades.push({
        ...blade,
        x: clamp(blade.x + offsetX, 24, this.#w - 24),
        stage: 'return',
        isPhantom: true,
        radius: blade.radius * 0.85,
        trail: [],
        hitCds: new Map(),
      });
    }
  }

  #updateBossOrbs(dt) {
    for (let i = this.#bossOrbs.length - 1; i >= 0; i -= 1) {
      const orb = this.#bossOrbs[i];
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      orb.rot += dt * 5;
      if (orb.x < -30 || orb.x > this.#w + 30 || orb.y < -30) {
        this.#bossOrbs.splice(i, 1);
        continue;
      }
      const lineY = this.#shieldYAt(orb.x);
      if (orb.y + orb.r >= lineY) {
        this.#damageShield(orb.dmg, orb.x, lineY, orb.kind === 'sniper_bolt');
        this.#spawnBurst(orb.x, lineY, orb.kind === 'sniper_bolt' ? this.#palette.warn : this.#palette.danger, 11, 150);
        this.#bossOrbs.splice(i, 1);
      }
    }
  }

  #updateEnemies(dt) {
    const cryoTopY = this.#h * 0.62;
    const { left, right } = this.#laneBounds();
    const tPos = this.#turretPos();

    // 护盾支援机光环预计算：为 128px 内友军提供 25% 减伤与 1.0%/s 温和回血（支援机间不互保，防止死循环）
    this.#shieldLinks = [];
    for (const e of this.#enemies) e.shielded = false;
    for (const sh of this.#enemies) {
      if (sh.kind !== 'shielder' || sh.hp <= 0 || sh.warpLeft > 0) continue;
      sh.healTickCd -= dt;
      const doHeal = sh.healTickCd <= 0;
      if (doHeal) sh.healTickCd = 0.5;
      for (const ally of this.#enemies) {
        if (ally.id === sh.id || ally.kind === 'shielder' || ally.hp <= 0 || ally.warpLeft > 0) continue;
        if (distSq(sh.x, sh.y, ally.x, ally.y) <= SHIELDER_AURA_RADIUS * SHIELDER_AURA_RADIUS) {
          ally.shielded = true;
          this.#shieldLinks.push({ x1: sh.x, y1: sh.y, x2: ally.x, y2: ally.y });
          if (doHeal && ally.hp < ally.maxHp) {
            const healAmt = Math.max(1, Math.round(ally.maxHp * (ally.isBoss ? 0.002 : 0.005)));
            ally.hp = Math.min(ally.maxHp, ally.hp + healAmt);
          }
        }
      }
    }

    for (let i = this.#enemies.length - 1; i >= 0; i -= 1) {
      const e = this.#enemies[i];
      if (e.hp <= 0) {
        this.#enemies.splice(i, 1);
        continue;
      }

      e.rot += dt * (e.isBoss ? (e.bossPhase === 2 ? 1.5 : 0.75) : e.kind === 'shielder' ? 1.2 : 1.5);
      if (e.warpLeft > 0) {
        // 跃迁实体化期间平滑下潜进入上中场战区，避免滞留顶边被瞬间截杀
        e.warpLeft = Math.max(0, e.warpLeft - dt);
        e.y += Math.min(95, e.speed * 0.9) * dt;
        continue;
      }
      if (e.bossInvuln > 0) {
        e.bossInvuln = Math.max(0, e.bossInvuln - dt);
      }
      if (e.isBoss) {
        e.secDmgTimer -= dt;
        if (e.secDmgTimer <= 0) {
          e.secDmgTimer = 1.0;
          e.secDmgAccum = 0;
          e.secEffDmg = 0;
        }
      }
      if (e.kbImmuneLeft > 0) {
        e.kbImmuneLeft = Math.max(0, e.kbImmuneLeft - dt);
      }
      if (e.kbDecayTimer > 0) {
        e.kbDecayTimer = Math.max(0, e.kbDecayTimer - dt);
        if (e.kbDecayTimer === 0) e.kbStacks = 0;
      }

      // Boss 50% 血转二阶段狂暴（短无敌星震 + 召唤护卫 + 发射可击落能量球！）
      if (e.isBoss && e.bossPhase === 1 && e.hp <= e.maxHp * 0.5) {
        e.bossPhase = 2;
        e.bossInvuln = 0.55;
        e.speed *= 1.22;
        this.#shake = 8;
        this.#waveBannerText = ARCADE_2099_COPY.bossPhase2Banner(this.#bossName);
        this.#waveBannerTimer = 2.4;
        this.#spawnRing(e.x, e.y, 130, this.#palette.secondaryStrong);
        this.#spawnBurst(e.x, e.y, this.#palette.highlight, 22, 220);
        for (const ox of [-52, 52]) {
          this.#spawnEnemy('dart', { x: e.x + ox, y: Math.min(e.y + 12, this.#shieldLineY() - 90), instant: true });
        }
      }

      if (e.isBoss && e.bossPhase === 2 && e.bossInvuln <= 0) {
        e.bossOrbCd -= dt;
        if (e.bossOrbCd <= 0) {
          e.bossOrbCd = 2.5;
          const orbHp = Math.round(36 * this.#hpScaleForWave());
          for (const spread of [-0.28, 0.28]) {
            const ang = Math.PI / 2 + spread;
            this.#bossOrbs.push({
              kind: 'boss_orb',
              x: e.x,
              y: e.y + e.radius * 0.6,
              vx: Math.cos(ang) * 105,
              vy: Math.sin(ang) * 105,
              r: 10,
              hp: orbHp,
              dmg: 9,
              rot: 0,
            });
          }
        }
      }

      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
      if (e.dominoCd > 0) e.dominoCd = Math.max(0, e.dominoCd - dt);
      if (e.shockTimer > 0) e.shockTimer = Math.max(0, e.shockTimer - dt);
      if (e.slowTimer > 0) {
        e.slowTimer = Math.max(0, e.slowTimer - dt);
        if (e.slowTimer === 0) e.slowRatio = 0;
      }

      if (e.burnTimer > 0) {
        e.burnTimer = Math.max(0, e.burnTimer - dt);
        e.burnTick -= dt;
        if (e.burnTick <= 0) {
          e.burnTick = 0.45;
          this.#damageEnemy(e, e.burnDps * 0.45, { source: 'burn', cat: 'dot', chargeGain: 0.08 });
          if (e.hp <= 0) {
            this.#enemies.splice(i, 1);
            continue;
          }
        }
      }

      // 乘性叠加减速（寒霜卡 × 零度星域不再互斥浪费！）
      let effSlow = e.slowRatio;
      if (this.#stats.cryoSlow > 0 && e.y >= cryoTopY) {
        effSlow = 1 - (1 - effSlow) * (1 - this.#stats.cryoSlow);
      }
      let moveY = e.speed * (1 - clamp(effSlow, 0, 0.7));
      let swayVx = Math.sin(this.#time * (e.isBoss ? 1.1 : 2.0) + e.swayPhase) * e.swayAmp;

      // 星轨狙击艇：中场悬停（y=135..230），2.1s 激光瞄准预警后发射可拦截等离子弹（按波次血量缩放）
      if (e.kind === 'sniper') {
        if (e.sniperState === 'approach') {
          if (e.y >= e.sniperStopY) {
            e.sniperState = 'charging';
            e.sniperTimer = 2.1;
            e.sniperWarned = false;
          }
        } else if (e.sniperState === 'charging') {
          moveY = 0;
          swayVx *= 0.35;
          e.sniperTimer -= dt;
          if (e.sniperTimer <= 0.5 && !e.sniperWarned) {
            e.sniperWarned = true;
            this.#audio?.playWarning?.();
          }
          if (e.sniperTimer <= 0) {
            const ang = Math.atan2(tPos.y - e.y, tPos.x - e.x);
            const boltSpd = 245;
            this.#bossOrbs.push({
              kind: 'sniper_bolt',
              x: e.x + Math.cos(ang) * (e.radius + 4),
              y: e.y + Math.sin(ang) * (e.radius + 4),
              vx: Math.cos(ang) * boltSpd,
              vy: Math.sin(ang) * boltSpd,
              r: 7.5,
              hp: Math.round(24 * this.#hpScaleForWave()),
              dmg: 8,
              rot: ang,
            });
            this.#spawnBurst(e.x, e.y + e.radius * 0.6, this.#palette.warn, 9, 130);
            this.#spawnRing(e.x, e.y + e.radius * 0.6, 26, this.#palette.danger);
            e.sniperState = 'cooldown';
            e.sniperTimer = 2.1;
          }
        } else if (e.sniperState === 'cooldown') {
          moveY = 0;
          e.sniperTimer -= dt;
          if (e.sniperTimer <= 0) {
            e.sniperState = 'charging';
            e.sniperTimer = 2.1;
            e.sniperWarned = false;
          }
        }
      }

      // 突袭冲锋机：0.95s 亮红金预警蓄力 → 205 px/s 霸体直线突防
      if (e.kind === 'charger') {
        if (e.dashState === 'approach') {
          if (e.y >= e.dashTriggerY) {
            e.dashState = 'telegraph';
            e.dashTimer = 0.95;
            e.kbVx = 0;
            e.kbVy = 0;
            this.#audio?.playWarning?.();
            this.#spawnRing(e.x, e.y, e.radius * 2.4, this.#palette.danger);
          }
        } else if (e.dashState === 'telegraph') {
          moveY = 0;
          swayVx = 0;
          e.kbVx = 0;
          e.kbVy = 0;
          e.dashTimer -= dt;
          if (e.dashTimer <= 0) {
            e.dashState = 'dash';
            this.#spawnBurst(e.x, e.y - e.radius, this.#palette.highlight, 12, 160);
          }
        } else if (e.dashState === 'dash') {
          swayVx = 0;
          e.kbVx = 0;
          e.kbVy = 0;
          moveY = e.dashSpeed * (1 - Math.min(0.25, effSlow));
          e.dashTrail?.push({ x: e.x, y: e.y });
          if (e.dashTrail && e.dashTrail.length > 8) e.dashTrail.shift();
        }
      }

      const kbSpeed = Math.hypot(e.kbVx, e.kbVy);
      if (kbSpeed > 1) {
        e.x += e.kbVx * dt;
        e.y += e.kbVy * dt;
        e.kbVx *= Math.exp(-5.8 * dt);
        e.kbVy *= Math.exp(-5.8 * dt);

        if (kbSpeed > 52 && e.dominoCd <= 0) {
          for (const other of this.#enemies) {
            if (other.id === e.id || other.hp <= 0 || other.warpLeft > 0) continue;
            const minD = e.radius + other.radius + 2;
            if (distSq(e.x, e.y, other.x, other.y) <= minD * minD) {
              e.dominoCd = 0.22;
              const colDmg = Math.round(this.#stats.damage * 0.5 * this.#stats.dominoMult);
              this.#damageEnemy(other, colDmg, { source: 'domino', cat: 'dot', chargeGain: 0.3 });
              this.#damageEnemy(e, colDmg * 0.5, { source: 'domino', cat: 'dot', chargeGain: 0.15 });
              this.#applyKnockback(other, e.kbVx * 0.5, e.kbVy * 0.5, { countStack: false });
              this.#spawnBurst((e.x + other.x) * 0.5, (e.y + other.y) * 0.5, this.#palette.primary, 6, 120);
              break;
            }
          }
        }
      }

      e.vx = swayVx + e.kbVx;
      e.vy = moveY + e.kbVy;
      e.y += moveY * dt;
      e.x += swayVx * dt;
      e.x = clamp(e.x, Math.max(e.radius + 12, left - 18), Math.min(this.#w - e.radius - 12, right + 18));
      e.y = Math.max(24, e.y);

      const lineY = this.#shieldYAt(e.x);
      if (e.y + e.radius >= lineY) {
        if (e.isBoss) {
          e.y = lineY - e.radius - 2;
          e.bossSlamCd -= dt;
          if (e.bossSlamCd <= 0) {
            e.bossSlamCd = 2.0;
            this.#damageShield(e.shieldDmg, e.x, lineY, true);
          }
        } else {
          this.#damageShield(e.shieldDmg, e.x, lineY, e.isElite || e.kind === 'charger');
          this.#spawnBurst(e.x, lineY, this.#palette.danger, 12, 160);
          this.#enemies.splice(i, 1);
        }
      }
    }
  }

  #damageShield(amount, x, y, heavy) {
    this.#shield = Math.max(0, this.#shield - amount);
    this.#shieldFlash = 1;
    this.#shake = Math.max(this.#shake, heavy ? 7.5 : 5);
    this.#audio?.playHitShield?.(heavy);
    this.#spawnFloater(x, y - 8, `-${amount}`, this.#palette.dangerBright, true);

    if (this.#shield <= 0 && this.#phase !== 'gameover') {
      this.#phase = 'gameover';
      this.#waveCheckpoint = null;
      this.#focusActive = false;
      this.#beams = [];
      this.#subLaserBeam = null;
      this.#emitUiSnapshot(true);
      this.#emitHubState();
      this.#callbacks.onGameOver?.(this.getHubState(), this.getRecap());
    }
  }

  #damageEnemy(enemy, rawAmount, opts = {}) {
    if (!enemy || enemy.hp <= 0 || enemy.warpLeft > 0 || enemy.bossInvuln > 0) return false;
    const overdrive = this.#overdriveLeft > 0;

    let dmg = rawAmount * this.#wavePowerFloorMult();
    if (this.#focusActive && this.#focusTargetId === enemy.id && (opts.cat === 'main' || !opts.cat)) {
      dmg *= 1.25;
    }
    if (enemy.shielded) dmg *= 0.75;
    if (enemy.shockTimer > 0) dmg *= 1 + this.#stats.shockAmp;
    if (this.#stats.hasMeltVapor && enemy.burnTimer > 0 && (enemy.slowTimer > 0 || (this.#stats.cryoSlow > 0 && enemy.y >= this.#h * 0.62))) {
      dmg *= 1.25;
    }
    if (this.#stats.executeBonus > 0 && enemy.hp / enemy.maxHp <= 0.45) dmg *= 1 + this.#stats.executeBonus;
    if (this.#stats.bossBonus > 0 && (enemy.isElite || enemy.isBoss)) dmg *= 1 + this.#stats.bossBonus;

    const critRate = this.#stats.critChance + (overdrive ? 0.15 : 0);
    const isCrit = Boolean(opts.forceCrit) || Math.random() < critRate;
    if (isCrit) dmg *= this.#stats.critMult;

    // Boss 温和单发与每秒爆发软上限（12% maxHp/s 以内全额，超出部分衰减 45%，防极限构筑 2 秒融化 Boss）
    if (enemy.isBoss) {
      const singleCap = enemy.maxHp * 0.08;
      if (dmg > singleCap) {
        dmg = singleCap + (dmg - singleCap) * 0.55;
      }
      const secCap = enemy.maxHp * 0.12;
      const tier2Cap = enemy.maxHp * 0.24;
      const hardSecCap = enemy.maxHp * 0.22;
      const prevAccum = enemy.secDmgAccum || 0;
      const nextAccum = prevAccum + dmg;
      // 区间 1：[0, 12% maxHp] 全额伤害
      const seg1 = Math.max(0, Math.min(nextAccum, secCap) - prevAccum);
      // 区间 2：(12%, 24% maxHp] 超出部分衰减 45%（保留 55%）
      const seg2 = Math.max(0, Math.min(nextAccum, tier2Cap) - Math.max(prevAccum, secCap));
      // 区间 3：(>24% maxHp] 极限爆发柔衰减，每秒总有效掉血平滑封顶于 ~22% maxHp
      const seg3 = Math.max(0, nextAccum - Math.max(prevAccum, tier2Cap));
      const prevEff = enemy.secEffDmg || 0;
      const rawEff = seg1 + seg2 * 0.55 + seg3 * 0.08;
      const effRoom = Math.max(0, hardSecCap - prevEff);
      const effective = Math.min(rawEff, effRoom + rawEff * 0.04);
      enemy.secDmgAccum = nextAccum;
      enemy.secEffDmg = prevEff + effective;
      dmg = effective;
    }

    const finalDmg = Math.max(1, Math.round(dmg));
    enemy.hp -= finalDmg;
    enemy.hitFlash = 1;

    // 统计输出占比与最高暴击
    const cat = opts.cat || 'main';
    if (cat in this.#dmgBreakdown) this.#dmgBreakdown[cat] += finalDmg;
    if (isCrit && finalDmg > this.#maxCrit) this.#maxCrit = finalDmg;

    if (this.#stats.slowFactor > 0) {
      enemy.slowTimer = Math.max(enemy.slowTimer, 1.6);
      enemy.slowRatio = Math.max(enemy.slowRatio, this.#stats.slowFactor);
    }

    if (opts.chargeGain) {
      let extraCrit = 0;
      if (isCrit && this.#stats.critChargeBonus > 0 && this.#critChargeCd <= 0) {
        extraCrit = this.#stats.critChargeBonus;
        this.#critChargeCd = 0.15; // 全局内置冷却，防高射速激光无限永动
      }
      this.#addOverdriveCharge(opts.chargeGain + extraCrit);
    }

    // 激光走 0.22s 合并飘字，其他武器直接抛物线飘字
    if (opts.source === 'laser') {
      const prev = this.#laserDmgAccum.get(enemy.id);
      if (prev) {
        prev.total += finalDmg;
        prev.hadCrit = prev.hadCrit || isCrit;
        prev.x = enemy.x;
        prev.y = enemy.y;
      } else {
        this.#laserDmgAccum.set(enemy.id, {
          total: finalDmg,
          hadCrit: isCrit,
          x: enemy.x,
          y: enemy.y,
          cd: 0.22,
        });
      }
    } else {
      const color = isCrit
        ? this.#palette.highlight
        : opts.source === 'burn' || opts.source === 'scorch'
          ? this.#palette.burnBright
          : this.#palette.white;
      this.#spawnFloater(
        enemy.x + randRange(-8, 8),
        enemy.y - enemy.radius,
        isCrit ? `${finalDmg}!` : String(finalDmg),
        color,
        isCrit,
      );
    }

    if (enemy.hp <= 0) {
      this.#handleEnemyDeath(enemy, opts.source, opts.chainDepth || 0);
    }
    return isCrit;
  }

  #handleEnemyDeath(enemy, source, chainDepth) {
    this.#kills += 1;
    this.#score += enemy.scoreVal;
    this.#addOverdriveCharge(enemy.isBoss ? 50 : enemy.isElite ? 12 : 6.2);

    // 能量虹吸：满血时保留进度至 11 直到掉血，回血时弹绿色飘字
    if (this.#stats.vampPer12Kills > 0) {
      this.#vampCounter += 1;
      if (this.#vampCounter >= 12) {
        if (this.#shield < this.#stats.maxShield) {
          this.#vampCounter = 0;
          const heal = Math.min(this.#stats.maxShield - this.#shield, this.#stats.vampPer12Kills);
          this.#shield += heal;
          const t = this.#turretPos();
          this.#spawnFloater(t.x, t.y - 36, ARCADE_2099_COPY.floaterShield(Math.round(heal)), this.#palette.healBright, false);
        } else {
          this.#vampCounter = 11;
        }
      }
    }

    this.#audio?.playKill?.(enemy.isBoss);
    const deathColor = enemy.isBoss
      ? this.#palette.highlight
      : enemy.kind === 'armored'
        ? this.#palette.accent
        : enemy.kind === 'sniper' || enemy.kind === 'charger'
          ? this.#palette.warn
          : enemy.kind === 'splitter'
            ? this.#palette.secondaryStrong
            : this.#palette.primary;
    this.#spawnBurst(enemy.x, enemy.y, deathColor, enemy.isBoss ? 44 : 13, enemy.isBoss ? 280 : 165);
    this.#spawnRing(enemy.x, enemy.y, enemy.isBoss ? 140 : enemy.radius * 2.1, deathColor);

    // Boss 死亡：75ms 爽感微顿帧 + 星渊坍缩波清掉残余小怪与护卫队列，高潮无缝进入金色遗物三选一！
    if (enemy.isBoss) {
      this.#bossDefeatedThisWave = true;
      this.#bossesKilled += 1;
      this.#hitstopLeft = 0.075;
      this.#shake = 10;
      this.#spawnQueue = [];
      this.#bossOrbs = [];
      for (const minion of [...this.#enemies]) {
        if (minion.id !== enemy.id && minion.hp > 0) {
          minion.hp = 0;
          this.#kills += 1;
          this.#score += minion.scoreVal;
          this.#spawnBurst(minion.x, minion.y, this.#palette.glow, 8, 130);
        }
      }
    }

    // 分裂花瓣怪安全防线钳制（绝不在防线上瞬爆秒杀护盾）
    if (enemy.kind === 'splitter') {
      for (const offset of [-22, 22]) {
        const mx = clamp(enemy.x + offset, 26, this.#w - 26);
        const safeY = Math.min(enemy.y, this.#shieldYAt(mx) - 38);
        this.#spawnEnemy('mini', { x: mx, y: safeY, instant: true });
      }
    }

    const visible = this.#targetableEnemies();

    if (enemy.burnTimer > 0 && this.#stats.corpseBlastLv > 0 && chainDepth < 4) {
      const r = 74 + this.#stats.corpseBlastLv * 14;
      this.#spawnBurst(enemy.x, enemy.y, this.#palette.secondaryStrong, 12, 165);
      this.#spawnRing(enemy.x, enemy.y, r, this.#palette.secondaryStrong);
      for (const nb of visible) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
          nb.burnTimer = Math.max(nb.burnTimer, 2.5);
          nb.burnDps = Math.max(nb.burnDps, this.#stats.burnDps);
          this.#damageEnemy(nb, this.#stats.damage * (0.78 + this.#stats.corpseBlastLv * 0.22), {
            source: 'corpse',
            cat: 'dot',
            chargeGain: 0.16,
            chainDepth: chainDepth + 1,
          });
        }
      }
    }

    if ((source === 'laser' || source === 'laser_boom') && this.#stats.laserDetonateLv > 0 && chainDepth < 3) {
      const r = 70 + this.#stats.laserDetonateLv * 14;
      this.#spawnBurst(enemy.x, enemy.y, this.#palette.glow, 11, 155);
      this.#spawnRing(enemy.x, enemy.y, r, this.#palette.glow);
      for (const nb of visible) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
          this.#damageEnemy(nb, this.#stats.relicPowerBase * (1.25 + this.#stats.laserDetonateLv * 0.45), {
            source: 'laser_boom',
            cat: 'dot',
            chargeGain: 0.16,
            chainDepth: chainDepth + 1,
          });
        }
      }
    }

    if (enemy.shockTimer > 0 && this.#stats.arcShockBurstLv > 0 && chainDepth < 3) {
      const nearby = visible
        .filter((e) => e.id !== enemy.id && e.hp > 0 && distSq(e.x, e.y, enemy.x, enemy.y) <= 155 * 155)
        .slice(0, 2);
      for (const nb of nearby) {
        this.#damageEnemy(nb, this.#stats.damage * 0.68, {
          source: 'arc_burst',
          cat: 'dot',
          chargeGain: 0.15,
          chainDepth: chainDepth + 1,
        });
        this.#arcEffects.push({
          points: [{ x: enemy.x, y: enemy.y }, { x: nb.x, y: nb.y }],
          life: 0.16,
          maxLife: 0.16,
          color: this.#palette.accent,
          width: 1.8,
        });
      }
    }

    this.#emitHubState();
  }

  #spawnBurst(x, y, color, count, maxSpeed) {
    for (let i = 0; i < count; i += 1) {
      if (this.#particles.length >= MAX_PARTICLES) this.#particles.shift();
      const ang = Math.random() * TAU;
      const spd = randRange(maxSpeed * 0.25, maxSpeed);
      const life = randRange(0.24, 0.56);
      this.#particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: randRange(1.8, 3.8),
        color,
        life,
        maxLife: life,
      });
    }
  }

  #spawnRing(x, y, maxR, color) {
    if (this.#impactRings.length >= MAX_RINGS) this.#impactRings.shift();
    this.#impactRings.push({ x, y, r: 6, maxR, color, life: 0.3, maxLife: 0.3 });
  }

  #spawnFloater(x, y, text, color, big) {
    if (this.#floaters.length >= MAX_FLOATERS) this.#floaters.shift();
    this.#floaters.push({
      x,
      y,
      vx: randRange(-18, 18),
      vy: big ? 50 : 36,
      text,
      color,
      big,
      life: big ? 0.72 : 0.54,
      maxLife: big ? 0.72 : 0.54,
    });
  }

  /* ==================== 暗夜樱吹雪 × 高对比度光效渲染 ==================== */
  #draw() {
    const ctx = this.#ctx;
    if (!ctx) return;
    const p = this.#palette;
    const w = this.#w;
    const h = this.#h;

    ctx.save();
    ctx.setTransform(this.#renderScaleX, 0, 0, this.#renderScaleY, 0, 0);

    if (this.#shake > 0.2) {
      ctx.fillStyle = p.bgBottom;
      ctx.fillRect(0, 0, w, h);
      ctx.translate((Math.random() - 0.5) * this.#shake, (Math.random() - 0.5) * this.#shake);
    }

    // 1. 复绘离屏缓存的深邃夜空 + 双层星云 + 航道线与测距弧（每帧 1 次 blit，省去 4 次全屏渐变重绘）
    if (this.#bgCache) {
      ctx.drawImage(this.#bgCache, 0, 0, w, h);
    } else {
      ctx.fillStyle = p.bgBottom;
      ctx.fillRect(0, 0, w, h);
    }

    // 底部炮台极光晕（过载态染绯樱，常态晴空蓝）
    const aura = ctx.createRadialGradient(w * 0.5, h - 55, 16, w * 0.5, h - 55, Math.max(w, h) * 0.52);
    if (this.#overdriveLeft > 0) {
      aura.addColorStop(0, `${p.secondaryStrong}46`);
      aura.addColorStop(0.45, `${p.accent}1f`);
      aura.addColorStop(1, 'transparent');
    } else {
      aura.addColorStop(0, `${p.primary}26`);
      aura.addColorStop(0.5, `${p.secondary}10`);
      aura.addColorStop(1, 'transparent');
    }
    ctx.fillStyle = aura;
    ctx.fillRect(0, h * 0.35, w, h * 0.65);

    // 闪烁星点与飘落樱瓣（桜吹雪）
    for (const s of this.#stars) {
      const a = 0.24 + 0.52 * (0.5 + 0.5 * Math.sin(this.#time * s.speed + s.phase));
      ctx.fillStyle = s.tint === 'sakura' ? p.glow : p.primary;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
    }
    for (const pt of this.#petals) {
      ctx.save();
      ctx.globalAlpha = pt.alpha;
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.fillStyle = p.glow;
      ctx.beginPath();
      ctx.ellipse(0, 0, pt.size, pt.size * 0.45, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    // 2. 零度星域力场
    if (this.#stats?.cryoFieldLv > 0) {
      const cryoY = h * 0.62;
      const fGrad = ctx.createLinearGradient(0, cryoY, 0, this.#shieldLineY());
      fGrad.addColorStop(0, 'transparent');
      fGrad.addColorStop(0.25, `${p.primary}1a`);
      fGrad.addColorStop(1, `${p.primaryStrong}2c`);
      ctx.fillStyle = fGrad;
      ctx.fillRect(0, cryoY, w, this.#shieldLineY() - cryoY);

      ctx.strokeStyle = `${p.primary}66`;
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, cryoY);
      ctx.lineTo(w, cryoY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. 底部弧形星穹护盾线
    const shieldY = this.#shieldLineY();
    const shieldRatio = this.#stats ? clamp(this.#shield / this.#stats.maxShield, 0, 1) : 1;
    const shieldColor = this.#shieldFlash > 0.1
      ? p.danger
      : shieldRatio < 0.35
        ? p.warn
        : p.primary;
    ctx.save();
    ctx.strokeStyle = `${shieldColor}36`;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(14, shieldY);
    ctx.quadraticCurveTo(w * 0.5, shieldY - 28, w - 14, shieldY);
    ctx.stroke();

    ctx.strokeStyle = shieldColor;
    ctx.lineWidth = this.#shieldFlash > 0.1 ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(14, shieldY);
    ctx.quadraticCurveTo(w * 0.5, shieldY - 28, w - 14, shieldY);
    ctx.stroke();
    ctx.restore();

    // 4. 焦土与重力涡旋
    for (const z of this.#scorchZones) {
      const alpha = clamp(z.life / Math.min(0.8, z.maxLife), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha * 0.72;
      const g = ctx.createRadialGradient(z.x, z.y, 4, z.x, z.y, z.radius);
      g.addColorStop(0, `${p.warn}88`);
      g.addColorStop(0.55, `${p.secondaryStrong}44`);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    for (const z of this.#vortexZones) {
      const alpha = clamp(z.life / Math.min(0.8, z.maxLife), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha * 0.78;
      const g = ctx.createRadialGradient(z.x, z.y, 4, z.x, z.y, z.radius);
      g.addColorStop(0, `${p.accent}88`);
      g.addColorStop(0.6, `${p.primary}38`);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `${p.primary}bb`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius * 0.68, this.#time * 4.5, this.#time * 4.5 + Math.PI * 1.4);
      ctx.stroke();
      ctx.restore();
    }

    // 5. 高压雷云（准确绘制判定圈）
    for (const cl of this.#clouds) {
      ctx.save();
      ctx.globalAlpha = clamp(cl.life, 0, 1) * 0.85;
      const g = ctx.createRadialGradient(cl.x, cl.y, 6, cl.x, cl.y, cl.radius);
      g.addColorStop(0, `${p.accent}99`);
      g.addColorStop(0.55, `${p.primary}33`);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cl.x, cl.y, cl.radius, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `${p.accent}66`;
      ctx.setLineDash([4, 6]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cl.x, cl.y, cl.radius, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 5.5 护盾支援光环/链接线 + 狙击艇蓄力激光线 + 冲锋机突袭预警走廊
    const tPos = this.#turretPos();
    for (const e of this.#enemies) {
      if (e.hp <= 0 || e.warpLeft > 0) continue;
      if (e.kind === 'shielder') {
        ctx.save();
        ctx.fillStyle = withAlpha(p.ch.primary, 0.08);
        ctx.strokeStyle = withAlpha(p.ch.primary, 0.36);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.arc(e.x, e.y, SHIELDER_AURA_RADIUS, 0, TAU);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'sniper' && e.sniperState === 'charging') {
        const prog = clamp(1 - e.sniperTimer / 2.1, 0, 1);
        const flash = prog > 0.72 ? 0.65 + 0.35 * Math.sin(this.#time * 38) : 1;
        ctx.save();
        ctx.strokeStyle = withAlpha(p.ch.danger, (0.22 + prog * 0.5) * flash);
        ctx.lineWidth = 2.2 + prog * 5.2;
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(tPos.x, tPos.y);
        ctx.stroke();

        ctx.strokeStyle = prog > 0.72 ? p.highlight : p.warn;
        ctx.lineWidth = 1.1 + prog * 1.5;
        if (prog < 0.72) ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(tPos.x, tPos.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 狙击鼻尖聚能收缩环
        ctx.strokeStyle = prog > 0.72 ? p.highlight : p.danger;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius + 14 - prog * 11, 0, TAU);
        ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'charger' && e.dashState === 'telegraph') {
        const prog = clamp(1 - e.dashTimer / 0.95, 0, 1);
        const laneEndY = this.#shieldYAt(e.x);
        const pulse = 0.6 + 0.4 * Math.sin(this.#time * 30);
        ctx.save();
        ctx.fillStyle = withAlpha(p.ch.danger, (0.08 + prog * 0.14) * pulse);
        ctx.fillRect(e.x - e.radius * 0.9, e.y, e.radius * 1.8, Math.max(0, laneEndY - e.y));
        ctx.strokeStyle = withAlpha(p.ch.warn, 0.75 * pulse);
        ctx.lineWidth = 1.8;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y + e.radius);
        ctx.lineTo(e.x, laneEndY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (e.kind === 'charger' && e.dashState === 'dash' && e.dashTrail?.length > 1) {
        ctx.save();
        for (let ti = 0; ti < e.dashTrail.length; ti += 1) {
          const tr = e.dashTrail[ti];
          const frac = (ti + 1) / e.dashTrail.length;
          ctx.fillStyle = withAlpha(p.ch.danger, frac * 0.34);
          ctx.beginPath();
          ctx.arc(tr.x, tr.y, e.radius * (0.45 + frac * 0.5), 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    if (this.#shieldLinks.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const lk of this.#shieldLinks) {
        ctx.strokeStyle = withAlpha(p.ch.primary, 0.42);
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(lk.x1, lk.y1);
        ctx.lineTo(lk.x2, lk.y2);
        ctx.stroke();

        ctx.strokeStyle = withAlpha(p.ch.white, 0.68);
        ctx.lineWidth = 1.1;
        ctx.setLineDash([5, 5]);
        ctx.lineDashOffset = -this.#time * 36;
        ctx.beginPath();
        ctx.moveTo(lk.x1, lk.y1);
        ctx.lineTo(lk.x2, lk.y2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 6. 敌人、Boss 与敌方能量弹/狙击等离子弹（深曜石高对比外壳，绝不与玩家高亮弹幕撞色！）
    let activeBoss = null;
    for (const e of this.#enemies) {
      if (e.isBoss) activeBoss = e;
      this.#drawEnemy(ctx, e, p);
    }
    for (const orb of this.#bossOrbs) {
      ctx.save();
      ctx.translate(orb.x, orb.y);
      ctx.rotate(orb.rot);
      if (orb.kind === 'sniper_bolt') {
        ctx.fillStyle = withAlpha(p.ch.danger, 0.36);
        ctx.beginPath();
        ctx.ellipse(0, 0, orb.r * 2.1, orb.r * 1.1, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = p.warn;
        ctx.strokeStyle = p.highlight;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(orb.r * 1.6, 0);
        ctx.lineTo(-orb.r * 1.2, -orb.r * 0.72);
        ctx.lineTo(-orb.r * 0.6, 0);
        ctx.lineTo(-orb.r * 1.2, orb.r * 0.72);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = `${p.danger}55`;
        ctx.beginPath();
        ctx.arc(0, 0, orb.r * 1.55, 0, TAU);
        ctx.fill();
        ctx.fillStyle = p.danger;
        ctx.strokeStyle = p.highlight;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, orb.r, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 7. 加法辉光特效层（玩家所有光弹/冲击波/光束/星刃自带柔和发光体质感！）
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const wv of this.#waves) {
      const progress = wv.radius / wv.maxRadius;
      const alpha = clamp(1 - progress * 0.85, 0.1, 0.92);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = wv.isSakura ? p.secondaryStrong : p.primary;
      ctx.lineWidth = wv.isSakura ? 8.5 : 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.radius, wv.angle - wv.halfArc, wv.angle + wv.halfArc);
      ctx.stroke();

      ctx.strokeStyle = p.white;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.radius, wv.angle - wv.halfArc, wv.angle + wv.halfArc);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    for (const ring of this.#impactRings) {
      ctx.globalAlpha = clamp(ring.life / ring.maxLife, 0, 1) * 0.72;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    this.#drawBeams(ctx, p);

    for (const arc of this.#arcEffects) {
      ctx.globalAlpha = clamp(arc.life / arc.maxLife, 0, 1);
      ctx.strokeStyle = arc.color;
      ctx.lineWidth = arc.width + 2.4;
      ctx.lineJoin = 'round';
      this.#strokeJaggedPolyline(ctx, arc.points);
      ctx.strokeStyle = p.white;
      ctx.lineWidth = Math.max(1.1, arc.width * 0.55);
      this.#strokeJaggedPolyline(ctx, arc.points);
    }
    ctx.globalAlpha = 1;

    // 玩家弹道（带渐变动态尾迹 + 精致箭簇/火球核）
    for (const pr of this.#projectiles) {
      if (pr.trail?.length > 1) {
        ctx.strokeStyle = pr.kind === 'fireball' ? `${p.warn}66` : pr.overdrive ? `${p.secondary}77` : `${p.primary}66`;
        ctx.lineWidth = pr.kind === 'fireball' ? pr.radius * 0.9 : 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pr.trail[0].x, pr.trail[0].y);
        for (let ti = 1; ti < pr.trail.length; ti += 1) ctx.lineTo(pr.trail[ti].x, pr.trail[ti].y);
        ctx.lineTo(pr.x, pr.y);
        ctx.stroke();
      }
      const ang = Math.atan2(pr.vy, pr.vx);
      ctx.save();
      ctx.translate(pr.x, pr.y);
      ctx.rotate(ang);
      if (pr.kind === 'arrow') {
        ctx.fillStyle = p.white;
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-4, -3.5);
        ctx.lineTo(-1, 0);
        ctx.lineTo(-4, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pr.overdrive ? p.secondary : p.primary;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.lineTo(4, 0);
        ctx.stroke();
      } else if (pr.kind === 'fireball') {
        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, pr.radius * 1.9);
        g.addColorStop(0, p.highlight);
        g.addColorStop(0.45, p.warn);
        g.addColorStop(0.85, `${p.secondaryStrong}88`);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, pr.radius * 1.9, 0, TAU);
        ctx.fill();
      } else {
        ctx.fillStyle = p.primary;
        ctx.beginPath();
        ctx.arc(0, 0, pr.radius, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    // 回旋星刃（带樱粉残影拖尾）& 全幅巡逻护体星刃
    for (const b of this.#blades) {
      if (b.trail?.length > 1) {
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = b.isPhantom ? p.primary : p.secondaryStrong;
        ctx.lineWidth = b.radius * 0.65;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(b.trail[0].x, b.trail[0].y);
        for (let ti = 1; ti < b.trail.length; ti += 1) ctx.lineTo(b.trail[ti].x, b.trail[ti].y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      this.#drawStarBlade(ctx, b.x, b.y, b.radius, b.rot, b.isPhantom ? p.primary : p.secondaryStrong, p.white);
    }
    for (const pb of this.#patrolBlades) {
      this.#drawStarBlade(ctx, pb.x, pb.y, this.#stats.patrolBladeRadius, pb.rot, p.secondary, p.highlight);
    }

    // 爆发星尘粒子
    for (const pt of this.#particles) {
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore(); // 结束 lighter 叠加层

    // 8. 流星补给星 ✦
    for (const m of this.#meteors) {
      ctx.save();
      for (let i = 0; i < m.trail.length; i += 1) {
        const pt = m.trail[i];
        ctx.globalAlpha = (i / m.trail.length) * 0.55;
        ctx.fillStyle = p.highlight;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2 + (i / m.trail.length) * 4, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.translate(m.x, m.y);
      ctx.rotate(m.rot);
      ctx.fillStyle = `${p.warn}44`;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, TAU);
      ctx.fill();
      ctx.fillStyle = p.highlight;
      this.#drawFourPointStar(ctx, 11);
      ctx.restore();
    }

    // 9. 底部 6 套专属武器造型星轨炮台
    this.#drawTurret(ctx, p);

    // 10. 高对比度伤害飘字（62% 全亮阅读平台期 + 双层实色描边，彻底零 shadowBlur 卡顿）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    for (const f of this.#floaters) {
      const progress = 1 - f.life / f.maxLife;
      const alpha = progress < 0.62 ? 1 : clamp((1 - progress) / 0.38, 0, 1);
      const pop = f.big && progress < 0.22 ? 1 + (0.22 - progress) * 2.0 : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(f.x, f.y);
      ctx.scale(pop, pop);
      ctx.font = f.big ? `800 16.5px ${p.fontMono}` : `800 13px ${p.fontMono}`;
      if (f.big) {
        ctx.lineWidth = 6.4;
        ctx.strokeStyle = `${p.warn}66`;
        ctx.strokeText(f.text, 0, 0);
      }
      ctx.lineWidth = f.big ? 3.8 : 3.4;
      ctx.strokeStyle = p.bgBottom;
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }

    // 11. 手动强制集火星标（锁定目标时渲染高亮旋转战术锁环与 +25% 标记）
    if (this.#focusActive) {
      const locked = this.#focusTargetId
        ? this.#enemies.find((e) => e.id === this.#focusTargetId && e.hp > 0 && e.warpLeft <= 0)
        : null;
      if (locked) {
        const pulse = 1 + 0.08 * Math.sin(this.#time * 12);
        const lockR = (locked.radius + 11) * pulse;
        ctx.save();
        ctx.translate(locked.x, locked.y);
        ctx.rotate(this.#time * 2.8);
        ctx.strokeStyle = p.highlight;
        ctx.lineWidth = 2.2;
        for (let k = 0; k < 4; k += 1) {
          const a = (k * Math.PI) / 2;
          ctx.beginPath();
          ctx.arc(0, 0, lockR, a - 0.34, a + 0.34);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * (lockR - 4), Math.sin(a) * (lockR - 4));
          ctx.lineTo(Math.cos(a) * (lockR + 5), Math.sin(a) * (lockR + 5));
          ctx.stroke();
        }
        ctx.restore();

        ctx.save();
        ctx.font = `800 10.5px ${p.fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = p.bgBottom;
        ctx.strokeText(ARCADE_2099_COPY.floaterFocusTag, locked.x, locked.y + locked.radius + 16);
        ctx.fillStyle = p.highlight;
        ctx.fillText(ARCADE_2099_COPY.floaterFocusTag, locked.x, locked.y + locked.radius + 16);
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(this.#focusX, this.#focusY);
        ctx.rotate(this.#time * 2.2);
        ctx.strokeStyle = p.primary;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, TAU);
        ctx.stroke();
        for (let k = 0; k < 4; k += 1) {
          const a = (k * Math.PI) / 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 10, Math.sin(a) * 10);
          ctx.lineTo(Math.cos(a) * 21, Math.sin(a) * 21);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 12. 过载边缘圆角辉光已交由 CSS .arena-canvas-wrap.is-overdrive 同心圆角渲染，彻底杜绝直角内边
    if (activeBoss) this.#drawBossBar(ctx, activeBoss, p);
    if (this.#waveBannerTimer > 0 && this.#waveBannerText) this.#drawWaveBanner(ctx, p, Boolean(activeBoss));

    ctx.restore();
  }

  #drawBeams(ctx, p) {
    const t = this.#turretPos();
    for (const beam of this.#beams) {
      if (!beam.targetId) continue;
      const outerW = beam.tier === 3 ? 13 : beam.tier === 2 ? 8 : 5;
      const coreW = beam.tier === 3 ? 4.5 : beam.tier === 2 ? 2.8 : 1.8;
      const outerColor = beam.tier === 3 ? p.secondaryStrong : beam.tier === 2 ? p.accent : p.primary;

      ctx.save();
      ctx.lineCap = 'round';

      // 外焰柔光束（贴合 2099.webp 能量光柱层次）
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = outerColor;
      ctx.lineWidth = outerW * 1.9;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y - 12);
      ctx.lineTo(beam.endX, beam.endY);
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = `${outerColor}88`;
      ctx.lineWidth = outerW;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y - 12);
      ctx.lineTo(beam.endX, beam.endY);
      ctx.stroke();

      ctx.strokeStyle = p.white;
      ctx.lineWidth = coreW;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y - 12);
      ctx.lineTo(beam.endX, beam.endY);
      ctx.stroke();

      // 折射副激光严格从主锁定目标 forkOrigin 射出，零穿帮！
      for (const fk of beam.forks) {
        ctx.strokeStyle = `${p.secondary}bb`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(beam.forkOriginX, beam.forkOriginY);
        ctx.lineTo(fk.x, fk.y);
        ctx.stroke();

        ctx.strokeStyle = p.white;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(beam.forkOriginX, beam.forkOriginY);
        ctx.lineTo(fk.x, fk.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (this.#subLaserBeam) {
      const sb = this.#subLaserBeam;
      ctx.save();
      ctx.strokeStyle = `${p.accent}88`;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(sb.x, sb.y);
      ctx.lineTo(sb.endX, sb.endY);
      ctx.stroke();
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sb.x, sb.y);
      ctx.lineTo(sb.endX, sb.endY);
      ctx.stroke();
      ctx.restore();
    }
  }

  #strokeJaggedPolyline(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const mx = (a.x + b.x) * 0.5 + (Math.random() - 0.5) * 14;
      const my = (a.y + b.y) * 0.5 + (Math.random() - 0.5) * 14;
      ctx.lineTo(mx, my);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  #drawStarBlade(ctx, x, y, r, rot, fillColor, coreColor) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = fillColor;
    ctx.beginPath();
    for (let k = 0; k < 8; k += 1) {
      const rad = k % 2 === 0 ? r : r * 0.34;
      const a = (k * Math.PI) / 4;
      if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  #drawFourPointStar(ctx, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const rad = i % 2 === 0 ? r : r * 0.34;
      const a = (i * Math.PI) / 4;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
  }

  /** 深曜石装甲 + 高对比度能量边缘与发光核心，彻底解决敌我同色糊屏！ */
  #drawEnemy(ctx, e, p) {
    ctx.save();
    ctx.translate(e.x, e.y);

    if (e.warpLeft > 0) {
      const prog = clamp(1 - e.warpLeft / 0.36, 0, 1);
      ctx.globalAlpha = 0.25 + prog * 0.75;
      ctx.scale(0.45 + prog * 0.55, 0.45 + prog * 0.55);
    }

    // 寒霜减速可视化：冰蓝晶环光盾
    const isSlowed = e.slowTimer > 0 || (this.#stats?.cryoSlow > 0 && e.y >= this.#h * 0.62);
    if (isSlowed) {
      ctx.strokeStyle = `${p.primary}bb`;
      ctx.fillStyle = `${p.primary}26`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 4, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (e.shockTimer > 0) {
      ctx.strokeStyle = p.accent;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 6.5, this.#time * 5, this.#time * 5 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (e.burnTimer > 0) {
      ctx.strokeStyle = p.warn;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 2.2, 0, TAU);
      ctx.stroke();
    }
    // 护盾支援减伤态：青蓝护盾外壳环
    if (e.shielded) {
      ctx.fillStyle = withAlpha(p.ch.primary, 0.14);
      ctx.strokeStyle = withAlpha(p.ch.primary, 0.86);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 5.2, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    // 霸体护盾可视化（击退递减满触发 1.8s 免疫 或 冲锋机蓄力/冲锋态）：金琥珀六段光环
    const isUnstoppable =
      e.kbImmuneLeft > 0 || (e.kind === 'charger' && (e.dashState === 'telegraph' || e.dashState === 'dash'));
    if (isUnstoppable) {
      ctx.save();
      ctx.rotate(this.#time * 3.2);
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = 2.4;
      const ringR = e.radius + 7.5;
      for (let k = 0; k < 6; k += 1) {
        const a = (k * TAU) / 6;
        ctx.beginPath();
        ctx.arc(0, 0, ringR, a + 0.12, a + TAU / 6 - 0.12);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (e.kind === 'sniper') {
      const tPos = this.#turretPos();
      ctx.rotate(Math.atan2(tPos.y - e.y, tPos.x - e.x) - Math.PI / 2);
    } else if (e.kind === 'charger') {
      if (e.dashState === 'telegraph') {
        ctx.translate((Math.random() - 0.5) * 2.2, 0);
      }
    } else {
      ctx.rotate(e.rot);
    }

    const rim = e.hitFlash > 0.2
      ? p.white
      : e.isBoss
        ? (e.bossPhase === 2 ? p.danger : p.highlight)
        : e.kind === 'armored'
          ? p.accent
          : e.kind === 'dart'
            ? p.danger
            : e.kind === 'sniper'
              ? p.warn
              : e.kind === 'charger'
                ? (e.dashState === 'approach' ? p.danger : p.highlight)
                : e.kind === 'shielder'
                  ? p.primary
                  : e.kind === 'splitter'
                    ? p.secondaryStrong
                    : p.primary;

    // 零渐变分配的预混微染深曜石壳体（在暗夜背景上具象立现且 60fps 零 GC 压力）
    const hullFill = e.hitFlash > 0.2
      ? p.white
      : e.isBoss
        ? (e.bossPhase === 2 ? p.hullDanger : p.hullHighlight)
        : e.kind === 'armored'
          ? p.hullAccent
          : e.kind === 'dart' || e.kind === 'charger'
            ? p.hullDanger
            : e.kind === 'sniper'
              ? p.hullHighlight
              : e.kind === 'splitter'
                ? p.hullSecondary
                : p.hullPrimary;
    ctx.fillStyle = hullFill;
    ctx.strokeStyle = rim;
    ctx.lineWidth = e.isBoss ? 2.8 : 2;

    if (e.isBoss) {
      ctx.beginPath();
      for (let k = 0; k < 8; k += 1) {
        const a = (k * TAU) / 8;
        const r = k % 2 === 0 ? e.radius : e.radius * 0.76;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.rotate(-e.rot * 2.2);
      ctx.strokeStyle = e.bossPhase === 2 ? p.warn : p.secondaryStrong;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.56, 0, Math.PI * 1.45);
      ctx.stroke();

      ctx.fillStyle = e.bossPhase === 2 ? p.danger : p.highlight;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, TAU);
      ctx.fill();
    } else if (e.kind === 'dart') {
      ctx.beginPath();
      ctx.moveTo(0, e.radius * 1.1);
      ctx.lineTo(-e.radius * 0.85, -e.radius * 0.85);
      ctx.lineTo(0, -e.radius * 0.45);
      ctx.lineTo(e.radius * 0.85, -e.radius * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, TAU);
      ctx.fill();
    } else if (e.kind === 'armored') {
      ctx.beginPath();
      for (let k = 0; k < 6; k += 1) {
        const a = (k * TAU) / 6;
        if (k === 0) ctx.moveTo(Math.cos(a) * e.radius, Math.sin(a) * e.radius);
        else ctx.lineTo(Math.cos(a) * e.radius, Math.sin(a) * e.radius);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = `${rim}88`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.54, 0, TAU);
      ctx.stroke();
    } else if (e.kind === 'sniper') {
      // 星轨狙击艇：后掠双翼 + 长管轨道狙击炮口
      ctx.beginPath();
      ctx.moveTo(0, e.radius * 1.25);
      ctx.lineTo(-e.radius * 0.42, e.radius * 0.2);
      ctx.lineTo(-e.radius * 1.05, -e.radius * 0.65);
      ctx.lineTo(-e.radius * 0.3, -e.radius * 0.9);
      ctx.lineTo(0, -e.radius * 0.55);
      ctx.lineTo(e.radius * 0.3, -e.radius * 0.9);
      ctx.lineTo(e.radius * 1.05, -e.radius * 0.65);
      ctx.lineTo(e.radius * 0.42, e.radius * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = e.sniperState === 'charging' ? p.danger : p.warn;
      ctx.beginPath();
      ctx.arc(0, e.radius * 0.25, 4.2, 0, TAU);
      ctx.fill();
    } else if (e.kind === 'charger') {
      // 突袭冲锋机：锐利双刃破盾箭头 + 尾焰核心
      ctx.beginPath();
      ctx.moveTo(0, e.radius * 1.3);
      ctx.lineTo(-e.radius * 0.95, -e.radius * 0.2);
      ctx.lineTo(-e.radius * 0.48, -e.radius * 0.95);
      ctx.lineTo(0, -e.radius * 0.45);
      ctx.lineTo(e.radius * 0.48, -e.radius * 0.95);
      ctx.lineTo(e.radius * 0.95, -e.radius * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = e.dashState === 'approach' ? p.danger : p.highlight;
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, TAU);
      ctx.fill();
    } else if (e.kind === 'shielder') {
      // 护盾支援机：八角星盾卫星 + 内嵌青白投射核心
      ctx.beginPath();
      for (let k = 0; k < 8; k += 1) {
        const a = (k * TAU) / 8;
        if (k === 0) ctx.moveTo(Math.cos(a) * e.radius, Math.sin(a) * e.radius);
        else ctx.lineTo(Math.cos(a) * e.radius, Math.sin(a) * e.radius);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.56, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = p.primary;
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, TAU);
      ctx.fill();
    } else if (e.kind === 'splitter') {
      ctx.beginPath();
      for (let k = 0; k < 10; k += 1) {
        const a = (k * TAU) / 10;
        const r = k % 2 === 0 ? e.radius : e.radius * 0.54;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = p.glow;
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, TAU);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -e.radius);
      ctx.lineTo(e.radius * 0.88, 0);
      ctx.lineTo(0, e.radius);
      ctx.lineTo(-e.radius * 0.88, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 血条 + 45% 斩杀芯片刻度线
    if (!e.isBoss && e.warpLeft <= 0 && e.hp < e.maxHp) {
      const bw = e.radius * 2.2;
      const bx = e.x - bw * 0.5;
      const by = e.y - e.radius - 8;
      ctx.fillStyle = `${p.bgBottom}dd`;
      ctx.fillRect(bx, by, bw, 4);
      const ratio = clamp(e.hp / e.maxHp, 0, 1);
      ctx.fillStyle = this.#stats?.executeBonus > 0 && ratio <= 0.45 ? p.danger : rim;
      ctx.fillRect(bx, by, bw * ratio, 4);
      if (this.#stats?.executeBonus > 0) {
        ctx.fillStyle = p.highlight;
        ctx.fillRect(bx + bw * 0.45, by - 1, 1.4, 6);
      }
    }
  }

  /** 6 套专属武器视觉炮台 + 觉醒金色星冕 + 物理后坐力与枪口闪光。 */
  #drawTurret(ctx, p) {
    const t = this.#turretPos();
    const overdrive = this.#overdriveLeft > 0;
    const odRatio = overdrive
      ? clamp(this.#overdriveLeft / Math.max(0.1, this.#overdriveMax), 0, 1)
      : clamp(this.#overdriveCharge / 100, 0, 1);

    ctx.save();
    ctx.translate(t.x, t.y);

    // 底座过载能量环形槽
    ctx.strokeStyle = `${p.white}24`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = overdrive ? p.highlight : p.secondaryStrong;
    ctx.lineWidth = overdrive ? 5 : 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 29, -Math.PI / 2, -Math.PI / 2 + TAU * odRatio);
    ctx.stroke();

    // 觉醒金色旋转星冕 / 过载外环 / 过载就绪呼吸脉冲环
    if (this.#overdriveReady && !overdrive) {
      const pulseR = 34 + Math.sin(this.#time * 9) * 3.5;
      ctx.save();
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, pulseR, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    if (this.#stats?.awakened || overdrive) {
      ctx.save();
      ctx.rotate(this.#time * (overdrive ? 4.2 : 1.6));
      ctx.strokeStyle = this.#stats?.awakened ? `${p.highlight}cc` : `${p.glow}bb`;
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 36, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 跨流派副武装节点
    if (this.#stats?.subLaserLv > 0) {
      ctx.fillStyle = p.accent;
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(-58, 4, 8, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (this.#stats?.subArcLv > 0) {
      ctx.fillStyle = p.primary;
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(58, 4, 8, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (this.#stats?.twinDronesLv > 0) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = p.secondary;
        ctx.strokeStyle = p.white;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(side * 42, -12, 6, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 6 套武器专属炮管剪影
    ctx.save();
    ctx.rotate(this.#turretAngle);
    const kick = -this.#turretRecoil;
    const accent = overdrive ? p.highlight : p.primary;

    if (this.#weaponId === 'bow') {
      // 双翼星光弧弓 + 拉弦发光箭矢
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(6 + kick, 0, 20, -1.15, 1.15);
      ctx.stroke();
      ctx.strokeStyle = `${p.white}88`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(14 + kick, -18);
      ctx.lineTo(2 + kick, 0);
      ctx.lineTo(14 + kick, 18);
      ctx.stroke();
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(2 + kick, 0);
      ctx.lineTo(29 + kick, 0);
      ctx.stroke();
    } else if (this.#weaponId === 'laser') {
      // 三棱聚能激光塔尖
      ctx.fillStyle = p.accent;
      ctx.beginPath();
      ctx.moveTo(30 + kick, 0);
      ctx.lineTo(8 + kick, -9);
      ctx.lineTo(12 + kick, 0);
      ctx.lineTo(8 + kick, 9);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (this.#weaponId === 'wave') {
      // 新月共振波纹发射盘
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(10 + kick, 0, 17, -0.95, 0.95);
      ctx.stroke();
      ctx.strokeStyle = p.secondary;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(15 + kick, 0, 11, -0.85, 0.85);
      ctx.stroke();
    } else if (this.#weaponId === 'fireball') {
      // 双膛熔火重炮
      ctx.fillStyle = p.warn;
      ctx.fillRect(6 + kick, -9, 21, 6);
      ctx.fillRect(6 + kick, 3, 21, 6);
      ctx.fillStyle = p.highlight;
      ctx.fillRect(22 + kick, -8, 6, 4);
      ctx.fillRect(22 + kick, 4, 6, 4);
    } else if (this.#weaponId === 'arc') {
      // 双极高压特斯拉线圈
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(8 + kick, -8);
      ctx.lineTo(26 + kick, -5);
      ctx.moveTo(8 + kick, 8);
      ctx.lineTo(26 + kick, 5);
      ctx.stroke();
      ctx.fillStyle = p.white;
      ctx.beginPath();
      ctx.arc(27 + kick, -5, 3, 0, TAU);
      ctx.arc(27 + kick, 5, 3, 0, TAU);
      ctx.fill();
    } else {
      // 悬浮樱刃回旋发射器
      ctx.strokeStyle = p.secondaryStrong;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(12 + kick, 0, 13, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = p.white;
      ctx.beginPath();
      ctx.moveTo(28 + kick, 0);
      ctx.lineTo(14 + kick, -5);
      ctx.lineTo(14 + kick, 5);
      ctx.closePath();
      ctx.fill();
    }

    if (this.#muzzleFlash > 0.08) {
      ctx.globalAlpha = this.#muzzleFlash * 0.82;
      ctx.fillStyle = overdrive ? p.highlight : p.white;
      ctx.beginPath();
      ctx.arc(30 + kick, 0, 6 + this.#muzzleFlash * 6, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    const coreGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, 16);
    coreGrad.addColorStop(0, p.white);
    coreGrad.addColorStop(0.55, overdrive ? p.secondaryStrong : p.primaryStrong);
    coreGrad.addColorStop(1, p.bgBottom);
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = overdrive ? p.highlight : p.white;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.restore();
  }

  #drawBossBar(ctx, boss, p) {
    const bw = Math.min(360, this.#w - 64);
    const bx = (this.#w - bw) * 0.5;
    const by = 14;
    const ratio = clamp(boss.hp / boss.maxHp, 0, 1);

    ctx.save();
    ctx.fillStyle = `${p.bgBottom}e0`;
    ctx.strokeStyle = boss.bossPhase === 2 ? p.danger : `${p.secondaryStrong}aa`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(bx - 10, by - 4, bw + 20, 34, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = p.white;
    ctx.font = `700 12px ${p.fontSerif}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(ARCADE_2099_COPY.bossHudLabel(this.#bossName, boss.bossPhase === 2 ? ARCADE_2099_COPY.bossRageTag : ''), bx, by);

    ctx.font = `700 11px ${p.fontMono}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = p.glow;
    ctx.fillText(`${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`, bx + bw, by);

    ctx.fillStyle = `${p.white}22`;
    ctx.beginPath();
    ctx.roundRect(bx, by + 17, bw, 7, 4);
    ctx.fill();

    const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, boss.bossPhase === 2 ? p.danger : p.secondaryStrong);
    grad.addColorStop(1, p.warn);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(bx, by + 17, bw * ratio, 7, 4);
    ctx.fill();
    ctx.restore();
  }

  #drawWaveBanner(ctx, p, hasBoss) {
    const alpha = clamp(Math.min(this.#waveBannerTimer * 2, 1), 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `700 13px ${p.fontSerif}`;
    const textW = ctx.measureText(this.#waveBannerText).width;
    const pw = Math.min(this.#w - 32, textW + 34);
    const px = (this.#w - pw) * 0.5;
    // Boss 波将横幅放在中下方安全带，绝不挡住 Boss 本体与顶部血条！
    const py = hasBoss ? Math.round(this.#h * 0.44) : 18;

    ctx.fillStyle = `${p.bgBottom}e2`;
    ctx.strokeStyle = this.#isBossWave ? p.secondaryStrong : this.#waveEvent ? p.highlight : `${p.primary}aa`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, 30, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = p.white;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.#waveBannerText, this.#w * 0.5, py + 15);
    ctx.restore();
  }
}
