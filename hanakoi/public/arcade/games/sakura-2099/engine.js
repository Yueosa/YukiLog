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
  BRANCH_UNLOCK_THRESHOLD,
  computeBuildStats,
  findCard2099,
  findRelic2099,
  rollBossRelicDraft,
  rollBranchDraft,
  rollWaveDraft,
} from './cards.js';
import { findBranch2099, findWeapon2099 } from './weapons.js';
import { readArcadePalette, withAlpha } from '../../theme-tokens.js';

export const WORLD_W = 1152;
export const WORLD_H = 992;

const TAU = Math.PI * 2;
const MAX_STEP = 0.016;
const MAX_SUBSTEPS = 12;
const MAX_PARTICLES = 360;
const MAX_FLOATERS = 85;
const MAX_RINGS = 56;
const KB_DR_TABLE = Object.freeze([1.0, 0.45, 0.18, 0]);
const KB_DECAY_SEC = 2.6;
const KB_IMMUNE_SEC = 1.8;
const OVERDRIVE_AUTO_DELAY = 2.5;
const SHIELDER_AURA_RADIUS = 195;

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
  #branchId = null;
  #cardCounts = new Map();
  #ownedRelics = new Map(); // Map<id, level>：支持 Boss 遗物升阶，绝无空点废遗物
  #knownSynergies = new Set();
  #knownUniversalEvos = new Set();
  #branchUltimateAnnounced = false;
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
  #dmgBreakdown = { main: 0, dot: 0, relic: 0 };

  #vampCounter = 0;
  #shotCounter = 0;
  #stormStrikeCounter = 0;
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
  #kameBeams = []; // 压缩气功炮贯穿光柱 + 多段持续轰击
  #skyPillars = []; // 天基落雷柱 / 星陨猎杀天降星矢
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
  #subMortarCooldown = 2.0;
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
  get branchId() { return this.#branchId; }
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
    for (const r of [240, 480, 720]) {
      bctx.beginPath();
      bctx.arc(tPos.x, tPos.y, r, Math.PI * 1.12, Math.PI * 1.88);
      bctx.stroke();
    }

    bctx.restore();
  }

  #turretPos() {
    return { x: this.#w * 0.5, y: this.#h - 76 };
  }

  #shieldLineY() {
    return this.#h - 126;
  }

  #shieldYAt(x) {
    const t = clamp(x / Math.max(1, this.#w), 0, 1);
    const arc = 4 * t * (1 - t);
    return this.#shieldLineY() - arc * 16;
  }

  #laneBounds() {
    const margin = Math.max(52, this.#w * 0.085);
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
    this.#branchId = null;
    this.#cardCounts = new Map();
    this.#ownedRelics = new Map();
    this.#knownSynergies = new Set();
    this.#knownUniversalEvos = new Set();
    this.#branchUltimateAnnounced = false;
    this.#stats = computeBuildStats(this.#weaponId, this.#branchId, this.#cardCounts, this.#ownedRelics);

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
    this.#dmgBreakdown = { main: 0, dot: 0, relic: 0 };
    this.#vampCounter = 0;
    this.#shotCounter = 0;
    this.#stormStrikeCounter = 0;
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
    this.#kameBeams = [];
    this.#skyPillars = [];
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
    this.#subMortarCooldown = 2.0;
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
      branchId: this.#branchId,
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
    const restoredBranch = findBranch2099(slot.branchId);
    this.#branchId = restoredBranch && restoredBranch.weaponId === this.#weaponId ? restoredBranch.id : null;
    this.#cardCounts = new Map(Object.entries(slot.cards || {}));
    this.#ownedRelics = new Map(Object.entries(slot.relics || {}));
    this.#knownSynergies = new Set(slot.knownSynergies || []);
    this.#stats = computeBuildStats(this.#weaponId, this.#branchId, this.#cardCounts, this.#ownedRelics);
    this.#knownUniversalEvos = new Set(this.#stats.evolvedUniversals || []);
    this.#branchUltimateAnnounced = Boolean(this.#stats.branchUltimate);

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
    };
    this.#vampCounter = slot.vampCounter || 0;
    this.#shotCounter = 0;
    this.#stormStrikeCounter = 0;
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
    this.#kameBeams = [];
    this.#skyPillars = [];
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
    this.#subMortarCooldown = 2.0;
    this.#twinDroneCooldown = 0.45;

    if (slot.phase === 'draft' && slot.draft) {
      const kind = slot.draft.kind;
      const options =
        kind === 'boss'
          ? (slot.draft.optionIds || []).map((id) => findRelic2099(id)).filter(Boolean)
          : kind === 'branch'
            ? (slot.draft.optionIds || []).map((id) => findBranch2099(id)).filter(Boolean)
            : (slot.draft.optionIds || []).map((id) => findCard2099(id)).filter(Boolean);
      if (options.length > 0) {
        this.#draft = {
          kind,
          wave: slot.draft.wave || this.#wave,
          bossName: kind === 'boss' ? this.#bossName : '',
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
    this.#branchId = null;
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
    this.#kameBeams = [];
    this.#skyPillars = [];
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
    const draftKind = this.#draft.kind;
    const isBossDraft = draftKind === 'boss';
    const isBranchDraft = draftKind === 'branch';

    if (isBossDraft) {
      this.#ownedRelics.set(optionId, (this.#ownedRelics.get(optionId) || 0) + 1);
      if (optionId === 'perpetual_core') {
        this.#addOverdriveCharge(35);
      }
    } else if (isBranchDraft) {
      const br = findBranch2099(optionId);
      if (!br || br.weaponId !== this.#weaponId) return;
      this.#branchId = br.id;
      this.#callbacks.onNotice?.(ARCADE_2099_COPY.branchUnlockToast(br.name));
    } else {
      this.#cardCounts.set(optionId, (this.#cardCounts.get(optionId) || 0) + 1);
    }

    const prevMaxShield = this.#stats.maxShield;
    this.#stats = computeBuildStats(this.#weaponId, this.#branchId, this.#cardCounts, this.#ownedRelics);
    this.#overdriveMax = this.#stats.overdriveDuration;

    // 检测新解锁的通用卡进化！
    for (const evoId of this.#stats.evolvedUniversals) {
      if (!this.#knownUniversalEvos.has(evoId)) {
        this.#knownUniversalEvos.add(evoId);
        const card = findCard2099(evoId);
        if (card?.evoName) {
          this.#callbacks.onNotice?.(ARCADE_2099_COPY.universalEvoToast(card.evoName));
        }
      }
    }

    // 检测新解锁的派生终极进化！
    if (this.#stats.branchUltimate && !this.#branchUltimateAnnounced) {
      this.#branchUltimateAnnounced = true;
      const br = findBranch2099(this.#branchId);
      if (br?.ultimateName) {
        this.#callbacks.onNotice?.(ARCADE_2099_COPY.branchUltimateToast(br.ultimateName));
      }
    }

    // 检测是否刚解锁新的星轨共鸣！
    for (const syn of this.#stats.synergies) {
      if (!this.#knownSynergies.has(syn.id)) {
        this.#knownSynergies.add(syn.id);
        this.#callbacks.onNotice?.(ARCADE_2099_COPY.synergyUnlockToast(syn.name));
      }
    }

    // 选卡装配视觉脉冲环
    const t = this.#turretPos();
    const ringCol =
      isBossDraft || isBranchDraft || this.#stats.branchUltimate
        ? this.#palette.highlight
        : this.#palette.secondaryStrong;
    this.#spawnRing(t.x, t.y, isBranchDraft ? 140 : 96, ringCol);
    this.#spawnBurst(t.x, t.y, isBranchDraft ? this.#palette.highlight : this.#palette.primary, isBranchDraft ? 28 : 16, 180);

    if (optionId === 'u_shield') {
      const deltaMax = Math.max(0, this.#stats.maxShield - prevMaxShield);
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + deltaMax + 45);
    } else if (isBossDraft || isBranchDraft) {
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + 30);
    }

    this.#audio?.playDraft?.();

    // 武器基础提升卡刚攒满 7 张 → 立刻进入「双路线派生二选一」！
    if (
      !isBranchDraft &&
      !this.#branchId &&
      this.#stats.weaponUpgradeCount >= BRANCH_UNLOCK_THRESHOLD
    ) {
      this.#draft = {
        kind: 'branch',
        wave: this.#wave,
        rerollsLeft: 0,
        options: rollBranchDraft(this.#weaponId),
      };
      this.#phase = 'draft';
      this.#callbacks.onDraftChange?.(this.#draft);
      this.#commitCheckpoint();
      this.#emitUiSnapshot(true);
      this.#emitHubState();
      return;
    }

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
      options: rollWaveDraft(this.#weaponId, this.#branchId, this.#cardCounts, this.#wave, prevIds),
    };
    this.#audio?.playDraft?.();
    this.#callbacks.onDraftChange?.(this.#draft);
    this.#commitCheckpoint();
  }

  getRecap() {
    return {
      weaponId: this.#weaponId,
      branchId: this.#branchId,
      branchUltimate: Boolean(this.#stats?.branchUltimate),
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
        ...(this.#branchId ? { branch: this.#branchId } : {}),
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
      branchId: this.#branchId,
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
      return Math.pow(1.18, w - 1);
    }
    const w5 = Math.pow(1.18, 4);
    if (w <= 10) {
      return w5 * Math.pow(1.21, w - 5);
    }
    const w10 = w5 * Math.pow(1.21, 5);
    if (w <= 15) {
      return w10 * Math.pow(1.23, w - 10);
    }
    const w15 = w10 * Math.pow(1.23, 5);
    return w15 * Math.pow(1.24, w - 15);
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
        this.#stats.subMortarLv +
        this.#stats.twinDronesLv) *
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
        pushSquad(0.3, [
          { kind: 'normal', x: laneX(0.28), y: 36 },
          { kind: 'dart', x: laneX(0.5), y: 30, gap: 0.2 },
          { kind: 'sniper', x: laneX(0.74), y: 40, gap: 0.2 },
        ]);
        pushSquad(1.6, [{ kind: 'boss', x: laneX(0.5), y: 72 }]);

        const escortConfigs = [
          [
            { kind: 'armored', x: laneX(0.24), y: 44 },
            { kind: 'normal', x: laneX(0.74), y: 36, gap: 0.24 },
            { kind: 'dart', x: laneX(0.34), y: 30, gap: 0.24 },
          ],
          [
            { kind: 'charger', x: laneX(0.76), y: 38 },
            { kind: 'normal', x: laneX(0.28), y: 34, gap: 0.24 },
            { kind: 'dart', x: laneX(0.64), y: 30, gap: 0.24 },
          ],
          [
            { kind: 'armored', x: laneX(0.74), y: 44 },
            { kind: 'sniper', x: laneX(0.22), y: 38, gap: 0.28 },
            { kind: 'normal', x: laneX(0.5), y: 32, gap: 0.24 },
          ],
          [
            { kind: 'charger', x: laneX(0.24), y: 38 },
            { kind: 'splitter', x: laneX(0.72), y: 36, gap: 0.24 },
            { kind: 'dart', x: laneX(0.42), y: 30, gap: 0.24 },
          ],
          [
            { kind: 'armored', x: laneX(0.32), y: 44 },
            { kind: 'normal', x: laneX(0.68), y: 34, gap: 0.24 },
            { kind: 'dart', x: laneX(0.5), y: 30, gap: 0.24 },
          ],
          [
            { kind: 'splitter', x: laneX(0.28), y: 40 },
            { kind: 'sniper', x: laneX(0.76), y: 38, gap: 0.26 },
            { kind: 'normal', x: laneX(0.52), y: 32, gap: 0.24 },
          ],
        ];
        for (const entries of escortConfigs) {
          pushSquad(4.6, entries);
        }
      } else {
        pushSquad(0.3, [
          { kind: 'sniper', x: laneX(0.22), y: 40 },
          { kind: 'dart', x: laneX(0.5), y: 30, gap: 0.2 },
          { kind: 'sniper', x: laneX(0.78), y: 40, gap: 0.2 },
        ]);
        pushSquad(1.6, [{ kind: 'boss', x: laneX(0.5), y: 72 }]);

        const escortSquads = 6 + Math.min(5, Math.floor(wave / 5));
        const escortGap = Math.max(3.1, 4.4 - Math.floor(wave / 5) * 0.22);
        for (let s = 0; s < escortSquads; s += 1) {
          const side = s % 2 === 0 ? 0.2 : 0.8;
          const opp = 1 - side;
          const leadKind = s % 2 === 1 ? 'shielder' : 'armored';
          pushSquad(escortGap, [
            { kind: leadKind, x: laneX(side), y: 44 },
            { kind: 'charger', x: laneX(opp), y: 36, gap: 0.22 },
            { kind: 'dart', x: laneX(side + (side < 0.5 ? 0.09 : -0.09)), y: 30, gap: 0.22 },
            ...(s % 2 === 0 ? [{ kind: 'sniper', x: laneX(opp), y: 34, gap: 0.26 }] : []),
          ]);
        }
      }
    } else if (wave === 1) {
      // Wave 1：5 支舒缓推进编队（约 36 秒节奏，充裕反应时间与起步手感）
      this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
      this.#waveBannerTimer = 2.6;
      pushSquad(0.3, [
        { kind: 'normal', x: laneX(0.32), y: 36 },
        { kind: 'normal', x: laneX(0.5), y: 32, gap: 0.26 },
        { kind: 'normal', x: laneX(0.68), y: 36, gap: 0.26 },
      ]);
      pushSquad(4.1, [
        { kind: 'normal', x: laneX(0.24), y: 38 },
        { kind: 'normal', x: laneX(0.42), y: 32, gap: 0.24 },
        { kind: 'normal', x: laneX(0.58), y: 32, gap: 0.24 },
        { kind: 'normal', x: laneX(0.76), y: 38, gap: 0.24 },
      ]);
      pushSquad(4.1, [
        { kind: 'normal', x: laneX(0.2), y: 36 },
        { kind: 'normal', x: laneX(0.38), y: 30, gap: 0.24 },
        { kind: 'normal', x: laneX(0.62), y: 30, gap: 0.24 },
        { kind: 'normal', x: laneX(0.8), y: 36, gap: 0.24 },
      ]);
      pushSquad(4.2, [
        { kind: 'normal', x: laneX(0.28), y: 38 },
        { kind: 'normal', x: laneX(0.46), y: 32, gap: 0.24 },
        { kind: 'normal', x: laneX(0.54), y: 32, gap: 0.24 },
        { kind: 'normal', x: laneX(0.72), y: 38, gap: 0.24 },
      ]);
      pushSquad(4.2, [
        { kind: 'normal', x: laneX(0.18), y: 36 },
        { kind: 'normal', x: laneX(0.36), y: 32, gap: 0.22 },
        { kind: 'normal', x: laneX(0.5), y: 30, gap: 0.22 },
        { kind: 'normal', x: laneX(0.64), y: 32, gap: 0.22 },
        { kind: 'normal', x: laneX(0.82), y: 36, gap: 0.22 },
      ]);
    } else if (wave === 2) {
      // Wave 2：6 支编队（约 42 秒），引入疾行怪（dart）与分裂怪（splitter）
      this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
      this.#waveBannerTimer = 2.6;
      const w2 = [
        [
          { kind: 'normal', x: laneX(0.26), y: 38 },
          { kind: 'dart', x: laneX(0.5), y: 34, gap: 0.22 },
          { kind: 'normal', x: laneX(0.74), y: 38, gap: 0.22 },
          { kind: 'normal', x: laneX(0.4), y: 32, gap: 0.22 },
        ],
        [
          { kind: 'splitter', x: laneX(0.46), y: 42 },
          { kind: 'normal', x: laneX(0.24), y: 34, gap: 0.22 },
          { kind: 'normal', x: laneX(0.68), y: 34, gap: 0.22 },
          { kind: 'dart', x: laneX(0.82), y: 30, gap: 0.24 },
        ],
        [
          { kind: 'dart', x: laneX(0.2), y: 36 },
          { kind: 'dart', x: laneX(0.8), y: 36, gap: 0.2 },
          { kind: 'normal', x: laneX(0.4), y: 32, gap: 0.22 },
          { kind: 'normal', x: laneX(0.6), y: 32, gap: 0.22 },
        ],
        [
          { kind: 'splitter', x: laneX(0.54), y: 42 },
          { kind: 'normal', x: laneX(0.3), y: 34, gap: 0.22 },
          { kind: 'normal', x: laneX(0.74), y: 34, gap: 0.22 },
          { kind: 'dart', x: laneX(0.22), y: 30, gap: 0.24 },
        ],
        [
          { kind: 'normal', x: laneX(0.24), y: 36 },
          { kind: 'splitter', x: laneX(0.5), y: 40, gap: 0.22 },
          { kind: 'normal', x: laneX(0.76), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.36), y: 30, gap: 0.22 },
          { kind: 'dart', x: laneX(0.64), y: 30, gap: 0.22 },
        ],
        [
          { kind: 'splitter', x: laneX(0.32), y: 40 },
          { kind: 'splitter', x: laneX(0.68), y: 40, gap: 0.22 },
          { kind: 'normal', x: laneX(0.5), y: 34, gap: 0.24 },
          { kind: 'dart', x: laneX(0.18), y: 30, gap: 0.22 },
          { kind: 'dart', x: laneX(0.82), y: 30, gap: 0.22 },
        ],
      ];
      w2.forEach((sq, idx) => pushSquad(idx === 0 ? 0.3 : 3.9, sq));
    } else if (wave === 3) {
      // Wave 3：7 支编队（约 46 秒），引入星轨狙击艇与重甲单位
      this.#waveBannerText = ARCADE_2099_COPY.waveBannerSniper(wave);
      this.#waveBannerTimer = 3.4;
      const w3 = [
        [
          { kind: 'normal', x: laneX(0.24), y: 38 },
          { kind: 'normal', x: laneX(0.5), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.76), y: 32, gap: 0.22 },
          { kind: 'normal', x: laneX(0.38), y: 30, gap: 0.22 },
        ],
        [
          { kind: 'sniper', x: laneX(0.22), y: 42 },
          { kind: 'normal', x: laneX(0.56), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.78), y: 32, gap: 0.22 },
          { kind: 'normal', x: laneX(0.42), y: 30, gap: 0.22 },
        ],
        [
          { kind: 'armored', x: laneX(0.5), y: 46 },
          { kind: 'splitter', x: laneX(0.28), y: 36, gap: 0.22 },
          { kind: 'normal', x: laneX(0.72), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.5), y: 28, gap: 0.24 },
        ],
        [
          { kind: 'sniper', x: laneX(0.78), y: 42 },
          { kind: 'splitter', x: laneX(0.34), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.2), y: 32, gap: 0.22 },
          { kind: 'normal', x: laneX(0.6), y: 30, gap: 0.22 },
        ],
        [
          { kind: 'armored', x: laneX(0.4), y: 46 },
          { kind: 'normal', x: laneX(0.24), y: 36, gap: 0.22 },
          { kind: 'dart', x: laneX(0.76), y: 34, gap: 0.22 },
          { kind: 'normal', x: laneX(0.62), y: 30, gap: 0.22 },
        ],
        [
          { kind: 'splitter', x: laneX(0.3), y: 40 },
          { kind: 'armored', x: laneX(0.66), y: 46, gap: 0.22 },
          { kind: 'dart', x: laneX(0.48), y: 32, gap: 0.22 },
          { kind: 'normal', x: laneX(0.82), y: 34, gap: 0.22 },
        ],
        [
          { kind: 'armored', x: laneX(0.5), y: 46 },
          { kind: 'splitter', x: laneX(0.24), y: 38, gap: 0.22 },
          { kind: 'splitter', x: laneX(0.76), y: 38, gap: 0.22 },
          { kind: 'dart', x: laneX(0.38), y: 30, gap: 0.22 },
          { kind: 'dart', x: laneX(0.62), y: 30, gap: 0.22 },
        ],
      ];
      w3.forEach((sq, idx) => pushSquad(idx === 0 ? 0.3 : 3.6, sq));
    } else if (wave === 4) {
      // Wave 4：8 支编队（约 48 秒），首次引入突袭冲锋机
      this.#waveBannerText = ARCADE_2099_COPY.waveBannerCharger(wave);
      this.#waveBannerTimer = 3.4;
      const w4 = [
        [
          { kind: 'normal', x: laneX(0.26), y: 38 },
          { kind: 'splitter', x: laneX(0.5), y: 38, gap: 0.2 },
          { kind: 'dart', x: laneX(0.74), y: 32, gap: 0.2 },
          { kind: 'normal', x: laneX(0.62), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'charger', x: laneX(0.3), y: 42 },
          { kind: 'normal', x: laneX(0.62), y: 36, gap: 0.2 },
          { kind: 'dart', x: laneX(0.78), y: 32, gap: 0.2 },
          { kind: 'normal', x: laneX(0.44), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'sniper', x: laneX(0.76), y: 42 },
          { kind: 'armored', x: laneX(0.42), y: 46, gap: 0.2 },
          { kind: 'normal', x: laneX(0.22), y: 34, gap: 0.2 },
          { kind: 'dart', x: laneX(0.6), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'splitter', x: laneX(0.32), y: 40 },
          { kind: 'splitter', x: laneX(0.68), y: 40, gap: 0.2 },
          { kind: 'normal', x: laneX(0.5), y: 32, gap: 0.2 },
          { kind: 'dart', x: laneX(0.2), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'charger', x: laneX(0.72), y: 42 },
          { kind: 'sniper', x: laneX(0.22), y: 42, gap: 0.22 },
          { kind: 'normal', x: laneX(0.48), y: 34, gap: 0.2 },
          { kind: 'dart', x: laneX(0.82), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'armored', x: laneX(0.54), y: 46 },
          { kind: 'normal', x: laneX(0.28), y: 36, gap: 0.2 },
          { kind: 'normal', x: laneX(0.76), y: 36, gap: 0.2 },
          { kind: 'dart', x: laneX(0.42), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'splitter', x: laneX(0.26), y: 40 },
          { kind: 'armored', x: laneX(0.5), y: 46, gap: 0.2 },
          { kind: 'splitter', x: laneX(0.74), y: 40, gap: 0.2 },
          { kind: 'dart', x: laneX(0.38), y: 30, gap: 0.2 },
        ],
        [
          { kind: 'armored', x: laneX(0.34), y: 46 },
          { kind: 'armored', x: laneX(0.66), y: 46, gap: 0.22 },
          { kind: 'normal', x: laneX(0.5), y: 34, gap: 0.2 },
          { kind: 'dart', x: laneX(0.2), y: 30, gap: 0.2 },
          { kind: 'dart', x: laneX(0.8), y: 30, gap: 0.2 },
        ],
      ];
      w4.forEach((sq, idx) => pushSquad(idx === 0 ? 0.3 : 3.4, sq));
    } else {
      // Wave 6+：节奏舒缓渐进，6–9 波每波约 46–56 秒（到第 9/10 波恰好 ~8 分钟解锁派生！）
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
        this.#waveBannerTimer = 2.6;
      }

      const squadCount = Math.min(18, Math.round(7.5 + wave * 0.52));
      const squadGap = Math.max(1.45, 3.55 - (wave - 6) * 0.14) * (this.#waveEvent === 'rush' ? 0.8 : 1);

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
      normal: { hp: 76, speed: 56, radius: 15, dmg: 8, score: 35, isElite: false, kbResist: 0.0 },
      dart: { hp: 46, speed: 96, radius: 13, dmg: 7, score: 42, isElite: false, kbResist: 0.25 },
      armored: { hp: 210, speed: 40, radius: 20, dmg: 14, score: 78, isElite: true, kbResist: 0.78 },
      splitter: { hp: 116, speed: 50, radius: 17.5, dmg: 9, score: 62, isElite: false, kbResist: 0.25 },
      mini: { hp: 34, speed: 84, radius: 10.5, dmg: 5, score: 18, isElite: false, kbResist: 0.15 },
      sniper: { hp: 94, speed: 54, radius: 16, dmg: 8, score: 82, isElite: false, kbResist: 0.6 },
      charger: { hp: 108, speed: 64, radius: 15.5, dmg: 11, score: 85, isElite: false, kbResist: 0.35 },
      shielder: { hp: 160, speed: 42, radius: 18, dmg: 9, score: 96, isElite: true, kbResist: 0.55 },
      boss: { hp: 1850, speed: 20, radius: 44, dmg: 26, score: 750, isElite: true, isBoss: true, kbResist: 0.94 },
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
      markStacks: 0,
      markTimer: 0,
      bombActive: false,
      bombTimer: 0,
      bombMax: 2.0,
      bombDmg: 0,
      shatterVuln: 0,
      shatterTimer: 0,
      bossShred: 0,
      freezeTimer: 0,
      dominoCd: 0,
      bossSlamCd: 2.0,
      // 星轨狙击艇状态机（适配 1152×992 超大视野纵深）
      sniperStopY: kind === 'sniper' ? randRange(200, 370) : 0,
      sniperState: kind === 'sniper' ? 'approach' : 'none',
      sniperTimer: 0,
      sniperWarned: false,
      // 突袭冲锋机状态机
      dashState: kind === 'charger' ? 'approach' : 'none',
      dashTriggerY: kind === 'charger' ? randRange(230, 400) : 0,
      dashTimer: 0,
      dashSpeed: kind === 'charger' ? 245 * (1 + Math.min(0.22, Math.max(0, w - 4) * 0.018)) : 0,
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
    this.#updateKameBeams(dt);
    this.#updateSkyPillars(dt);
    this.#updateZones(dt);
    this.#updateClouds(dt);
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
    this.#kameBeams = [];
    this.#score += 120 + this.#wave * 55;

    // 通用进化「星穹壁垒」：每波清空自动再生 25% 最大护盾
    if (this.#stats?.evoShieldRegen && this.#shield < this.#stats.maxShield) {
      const heal = Math.min(this.#stats.maxShield - this.#shield, Math.round(this.#stats.maxShield * 0.25));
      this.#shield += heal;
      const t = this.#turretPos();
      this.#spawnFloater(t.x, t.y - 40, ARCADE_2099_COPY.floaterShield(heal), this.#palette.healBright, false);
    }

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
          options: rollWaveDraft(this.#weaponId, this.#branchId, this.#cardCounts, this.#wave),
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
    const dangerY = this.#shieldLineY() - 240;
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
    const rateScale = overdrive ? (this.#stats.evoOverdriveApex ? 1.75 : 1.55) : 1;

    if (this.#weaponId === 'laser') {
      this.#updateLaserWeapon(dt, overdrive);
      return;
    }

    this.#fireCooldown -= dt;
    if (this.#fireCooldown > 0) return;

    const visibleTargets = this.#pickTargets(8);
    const maxOrbRange = this.#weaponId === 'wave' && !this.#stats.waveKameActive ? this.#stats.waveRange + 28 : Infinity;
    const urgentOrb = !this.#focusActive ? this.#findUrgentOrb(maxOrbRange) : null;
    if (!visibleTargets.length && !urgentOrb) return;

    if (this.#weaponId === 'wave' && !this.#stats.waveKameActive) {
      const effRange = this.#stats.waveRange;
      const inRange =
        Boolean(urgentOrb) ||
        visibleTargets.some((e) => Math.hypot(e.x - t.x, e.y - t.y) <= effRange + 32);
      if (!inRange) return;
    }

    const primary = urgentOrb || visibleTargets[0];
    const baseAngle = computeLeadAngle(t.x, t.y - 12, primary, this.#stats.projSpeed);
    this.#turretAngle = baseAngle;
    this.#turretRecoil = this.#stats.waveKameActive ? 11 : 6.5;
    this.#muzzleFlash = 1;

    this.#fireCooldown = 1 / Math.max(0.2, this.#stats.fireRate * rateScale);
    this.#audio?.playShot?.(this.#weaponId);

    this.#shotCounter += 1;
    const echoShots = this.#stats.evoDoubleEcho && this.#shotCounter % 4 === 0 ? 2 : 1;

    for (let s = 0; s < echoShots; s += 1) {
      const spreadShift = s === 0 ? 0 : 0.05;
      switch (this.#weaponId) {
        case 'bow':
          this.#fireBow(visibleTargets, baseAngle + spreadShift, overdrive, s === 0 ? urgentOrb : null);
          break;
        case 'wave':
          if (this.#stats.waveKameActive) {
            this.#fireKameBeam(visibleTargets, baseAngle + spreadShift, overdrive, s === 0 ? urgentOrb : null);
          } else {
            this.#fireWave(visibleTargets, baseAngle + spreadShift, overdrive, s === 0 ? urgentOrb : null);
          }
          break;
        case 'fireball':
          this.#fireFireball(visibleTargets, baseAngle + spreadShift, overdrive, s === 0 ? urgentOrb : null);
          break;
        case 'arc':
          this.#fireArc(visibleTargets, overdrive, s === 0 ? urgentOrb : null);
          break;
        default:
          break;
      }
    }
  }

  #fireBow(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 1 : 0);
    const bounce = this.#stats.bounce + (overdrive ? 2 : 0);
    const speed = this.#stats.projSpeed * (overdrive ? 1.12 : 1);
    const spreadStep = this.#stats.evoMultiHoming ? 0.022 : 0.036;

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const dupIndex = targets.length ? Math.floor(i / targets.length) : i;
      const microOffset = dupIndex === 0 ? 0 : (dupIndex % 2 === 1 ? 1 : -1) * Math.ceil(dupIndex / 2) * spreadStep;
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
        bounceCount: 0,
        isPhantom: false,
        hitIds: new Set(),
        trail: [],
        overdrive,
        life: 4.4,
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
        endY: t.y - 240,
        forkOriginX: t.x,
        forkOriginY: t.y - 240,
        forks: [],
        subForks: [],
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
        beam.subForks = [];
        this.#turretAngle = Math.atan2(urgentOrb.y - (t.y - 12), urgentOrb.x - t.x);
        beam.heatTime = overdrive ? 4.5 : Math.min(4.5, beam.heatTime + dt);
        const heatProgress = clamp(beam.heatTime / 3.4, 0, 1);
        const heatMult = 1 + (this.#stats.maxHeat - 1) * heatProgress;
        beam.tier = overdrive || beam.heatTime >= 2.6 ? 3 : beam.heatTime >= 1.1 ? 2 : 1;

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
        beam.subForks = [];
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
      const heatProgress = clamp(beam.heatTime / 3.4, 0, 1);
      const heatMult = 1 + (this.#stats.maxHeat - 1) * heatProgress;
      beam.tier = overdrive || beam.heatTime >= 2.6 ? 3 : beam.heatTime >= 1.1 ? 2 : 1;

      const forkCount = this.#stats.prismForks + (overdrive ? 2 : 0);
      const forkRange = this.#branchId === 'laser_prism' ? 280 : 220;
      const forkTargets = [];
      const subForkEdges = [];
      const subForkTargets = [];
      if (forkCount > 0) {
        const nearby = visible
          .filter((e) => e.id !== target.id && distSq(e.x, e.y, target.x, target.y) <= forkRange * forkRange)
          .sort((a, b) => distSq(a.x, a.y, target.x, target.y) - distSq(b.x, b.y, target.x, target.y))
          .slice(0, forkCount);
        for (const nb of nearby) forkTargets.push(nb);

        // 熔核折射终极形态「日冕光网」：每个副折射节点继续二次再折射形成激光网格！
        if (this.#branchId === 'laser_prism' && this.#stats.branchUltimate) {
          const pickedWeb = new Set([target.id, ...forkTargets.map((x) => x.id)]);
          for (const nb of forkTargets) {
            const hop2 = visible
              .filter((e) => !pickedWeb.has(e.id) && distSq(e.x, e.y, nb.x, nb.y) <= 230 * 230)
              .sort((a, b) => distSq(a.x, a.y, nb.x, nb.y) - distSq(b.x, b.y, nb.x, nb.y))[0];
            if (hop2) {
              pickedWeb.add(hop2.id);
              subForkEdges.push({ x1: nb.x, y1: nb.y, x2: hop2.x, y2: hop2.y });
              subForkTargets.push(hop2);
            }
          }
        }
      }
      beam.forks = forkTargets.map((nb) => ({ x: nb.x, y: nb.y }));
      beam.subForks = subForkEdges;

      const startX = t.x;
      const startY = t.y - 12;
      if (overdrive) {
        const ang = Math.atan2(target.y - startY, target.x - startX);
        const span = Math.hypot(this.#w, this.#h);
        beam.endX = startX + Math.cos(ang) * span;
        beam.endY = startY + Math.sin(ang) * span;
      }

      const tickInterval = 1 / Math.max(2, this.#stats.fireRate * (overdrive ? (this.#stats.evoOverdriveApex ? 1.75 : 1.55) : 1));
      beam.tickCd -= dt;
      if (beam.tickCd <= 0) {
        beam.tickCd = tickInterval;
        if (i === 0) this.#audio?.playShot?.('laser', beam.tier);
        const hitDmg = this.#stats.damage * heatMult * (isSharedStack ? 0.65 : 1);
        const burnDpsVal = Math.round(this.#stats.damage * 0.85 * this.#stats.laserBurnMult);

        const plantCore = (enemy) => {
          if (!this.#stats.laserBombActive || enemy.hp <= 0) return;
          if (!enemy.bombActive) {
            enemy.bombActive = true;
            enemy.bombMax = this.#stats.laserBombFuse;
            enemy.bombTimer = this.#stats.laserBombFuse;
            enemy.bombDmg = Math.round(this.#stats.damage * heatMult * this.#stats.laserBombDmgMult);
          } else {
            enemy.bombDmg = Math.max(enemy.bombDmg, Math.round(this.#stats.damage * heatMult * this.#stats.laserBombDmgMult));
          }
        };

        if (overdrive) {
          for (const enemy of visible) {
            if (pointToSegDistSq(enemy.x, enemy.y, startX, startY, beam.endX, beam.endY) <= (enemy.radius + 18) ** 2) {
              enemy.burnTimer = Math.max(enemy.burnTimer, 2.2);
              enemy.burnDps = Math.max(enemy.burnDps, burnDpsVal);
              plantCore(enemy);
              this.#damageEnemy(enemy, hitDmg, { source: 'laser', cat: 'main', chargeGain: 0.14 });
            }
          }
        } else {
          target.burnTimer = Math.max(target.burnTimer, 2.0);
          target.burnDps = Math.max(target.burnDps, burnDpsVal);
          plantCore(target);
          this.#damageEnemy(target, hitDmg, { source: 'laser', cat: 'main', chargeGain: 0.28 });
        }

        for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
          const orb = this.#bossOrbs[oi];
          if (pointToSegDistSq(orb.x, orb.y, startX, startY, beam.endX, beam.endY) <= (orb.r + 12) ** 2) {
            this.#damageOrb(oi, hitDmg, this.#palette.accent);
          }
        }

        for (const nb of forkTargets) {
          if (nb.hp > 0) {
            nb.burnTimer = Math.max(nb.burnTimer, 2.0);
            nb.burnDps = Math.max(nb.burnDps, Math.round(burnDpsVal * 0.75));
            this.#damageEnemy(nb, hitDmg * 0.65, { source: 'laser', cat: 'main', chargeGain: 0.1 });
          }
        }
        for (const hop2 of subForkTargets) {
          if (hop2.hp > 0) {
            hop2.burnTimer = Math.max(hop2.burnTimer, 2.2);
            hop2.burnDps = Math.max(hop2.burnDps, Math.round(burnDpsVal * 0.7));
            this.#damageEnemy(hop2, hitDmg * 0.52, { source: 'laser', cat: 'dot', chargeGain: 0.08 });
          }
        }
      }
    }
  }

  /** 冲击波派生 B · 压缩气功炮（极限直线贯通能量柱，终极形态「四倍界王星波」三段持续轰击 + 末端巨爆）。 */
  #fireKameBeam(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles;
    const span = Math.hypot(this.#w, this.#h);
    const isUlt = Boolean(this.#stats.branchUltimate);
    const halfW = (this.#stats.waveKameWidth + (overdrive ? 12 : 0)) * 0.5;

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const ang = aimOrb
        ? Math.atan2(urgentOrb.y - (t.y - 12), urgentOrb.x - t.x)
        : assigned
          ? Math.atan2(assigned.y - (t.y - 12), assigned.x - t.x)
          : fallbackAngle;
      const x1 = t.x + Math.cos(ang) * 20;
      const y1 = t.y - 12 + Math.sin(ang) * 20;
      const x2 = x1 + Math.cos(ang) * span;
      const y2 = y1 + Math.sin(ang) * span;

      this.#kameBeams.push({
        x1,
        y1,
        x2,
        y2,
        ang,
        halfW,
        life: isUlt ? 0.48 : 0.3,
        maxLife: isUlt ? 0.48 : 0.3,
        ticksLeft: isUlt ? 3 : 1,
        tickCd: 0,
        damage: Math.round(this.#stats.damage * (overdrive ? 1.25 : 1) * (isUlt ? 0.62 : 1)),
        isUlt,
        overdrive,
        trailDone: false,
      });
    }
    this.#shake = Math.max(this.#shake, isUlt ? 7.5 : 4.2);
  }

  #updateKameBeams(dt) {
    const visible = this.#targetableEnemies();
    for (let i = this.#kameBeams.length - 1; i >= 0; i -= 1) {
      const kb = this.#kameBeams[i];
      kb.life -= dt;
      kb.tickCd -= dt;

      if (kb.ticksLeft > 0 && kb.tickCd <= 0) {
        kb.ticksLeft -= 1;
        kb.tickCd = 0.14;

        // 沿射线从近到远排序，越穿透后面敌人伤害越高！
        const hits = visible
          .filter((e) => e.hp > 0 && pointToSegDistSq(e.x, e.y, kb.x1, kb.y1, kb.x2, kb.y2) <= (kb.halfW + e.radius) ** 2)
          .sort((a, b) => distSq(a.x, a.y, kb.x1, kb.y1) - distSq(b.x, b.y, kb.x1, kb.y1));

        hits.forEach((enemy, idx) => {
          const ramp = 1 + idx * this.#stats.waveKamePierceRamp;
          this.#damageEnemy(enemy, kb.damage * ramp, { source: 'wave', cat: 'main', chargeGain: 0.7 });
          this.#spawnBurst(enemy.x, enemy.y, kb.isUlt ? this.#palette.secondaryStrong : this.#palette.primary, 5, 130);
        });

        // 瞬间蒸发路径上的敌方能量球与狙击弹
        for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
          const orb = this.#bossOrbs[oi];
          if (pointToSegDistSq(orb.x, orb.y, kb.x1, kb.y1, kb.x2, kb.y2) <= (kb.halfW + orb.r + 6) ** 2) {
            this.#damageOrb(oi, kb.damage * 1.5, this.#palette.highlight);
          }
        }

        // 撕裂尾震 / 终极末端巨爆
        if (!kb.trailDone && (this.#stats.waveKameTrailLv > 0 || kb.isUlt)) {
          kb.trailDone = true;
          const nodes = this.#stats.waveKameTrailLv > 0 ? Math.min(4, 2 + this.#stats.waveKameTrailLv) : 1;
          for (let n = 1; n <= nodes; n += 1) {
            const dist = 160 + n * 135;
            const nx = kb.x1 + Math.cos(kb.ang) * dist;
            const ny = kb.y1 + Math.sin(kb.ang) * dist;
            if (nx < 30 || nx > this.#w - 30 || ny < 30 || ny > this.#shieldLineY() - 20) break;
            if (this.#scorchZones.length >= 14) this.#scorchZones.shift();
            this.#scorchZones.push({
              kind: 'scorch',
              x: nx,
              y: ny,
              radius: 46 + this.#stats.waveKameTrailLv * 10,
              life: 2.2 + this.#stats.waveKameTrailLv * 0.6,
              maxLife: 2.2 + this.#stats.waveKameTrailLv * 0.6,
              tickCd: 0.25,
              dps: Math.round(this.#stats.damage * (0.42 + this.#stats.waveKameTrailLv * 0.16)),
              isPlasma: true,
            });
          }
          if (kb.isUlt && hits.length > 0) {
            const last = hits[hits.length - 1];
            this.#spawnRing(last.x, last.y, 128, this.#palette.secondaryStrong);
            this.#spawnBurst(last.x, last.y, this.#palette.highlight, 18, 220);
            for (const nb of visible) {
              if (nb.hp > 0 && distSq(nb.x, nb.y, last.x, last.y) <= 128 * 128) {
                this.#damageEnemy(nb, kb.damage * 0.85, { source: 'wave', cat: 'dot', chargeGain: 0.2 });
              }
            }
          }
        }
      }

      if (kb.life <= 0) {
        this.#kameBeams.splice(i, 1);
      }
    }
  }

  #fireWave(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles;
    const isQuake = this.#stats.waveQuakeActive;
    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const ang = isQuake
        ? -Math.PI / 2
        : aimOrb
          ? Math.atan2(urgentOrb.y - t.y, urgentOrb.x - t.x)
          : assigned
            ? Math.atan2(assigned.y - t.y, assigned.x - t.x)
            : fallbackAngle;
      this.#spawnShockwave(ang, overdrive || isQuake, overdrive ? 1.18 : 1);
      if (this.#stats.waveAftershockLv > 0 || overdrive || (isQuake && this.#stats.branchUltimate)) {
        this.#aftershockQueue.push({
          delay: 0.24,
          angle: ang,
          isSakura: true,
          powerMult: (isQuake && this.#stats.branchUltimate ? 0.88 : 0.65) + this.#stats.waveAftershockLv * 0.14,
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
      radius: 28,
      maxRadius: effRange,
      speed: this.#stats.projSpeed,
      damage: Math.round(this.#stats.damage * powerMult),
      knockback: this.#stats.knockback * powerMult,
      isSakura,
      isQuake: this.#stats.waveQuakeActive,
      sourceCat: 'main',
      hitIds: new Set(),
      hitCount: 0,
      spawnedVortex: false,
    });
  }

  #fireFireball(targets, fallbackAngle, overdrive, urgentOrb = null) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 1 : 0);
    const speed = this.#stats.projSpeed * (overdrive ? 1.14 : 1);
    const isInferno = this.#stats.fireInfernoActive;
    const isPhoenix = this.#stats.firePhoenixActive;

    for (let i = 0; i < count; i += 1) {
      const aimOrb = i === 0 && urgentOrb;
      const assigned = aimOrb ? null : targets.length ? targets[i % targets.length] : null;
      const dupIndex = targets.length ? Math.floor(i / targets.length) : i;
      const microOffset = dupIndex === 0 ? 0 : (dupIndex % 2 === 1 ? 1 : -1) * Math.ceil(dupIndex / 2) * (isPhoenix ? 0.08 : 0.048);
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
        radius: isInferno ? 15 : isPhoenix ? 9 : 11,
        maxRadius: isInferno ? (this.#stats.branchUltimate ? 28 : 22) : 13,
        damage: this.#stats.damage,
        blastRadius: this.#stats.blastRadius,
        clusterCount: this.#stats.clusterCount + (overdrive ? 2 : 0),
        isSub: false,
        subDepth: 0,
        homing: isPhoenix,
        isInferno,
        trail: [],
        life: 3.5,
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
      let extraZaps = 0;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0 && extraZaps < 2; oi -= 1) {
        const other = this.#bossOrbs[oi];
        if (distSq(other.x, other.y, ox, oy) <= 200 * 200) {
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

    // 雷电派生 B · 轨道落雷：主打击直接从天降下高压落雷柱 + 维持多朵雷暴云 + 每 4 击降下天基灭世雷柱！
    if (this.#stats.arcStormActive) {
      for (let c = 0; c < casts; c += 1) {
        const target = targets[c % targets.length];
        if (!target) continue;
        this.#castStormStrike(target, overdrive);
      }
      return;
    }

    for (let c = 0; c < casts; c += 1) {
      const startTarget = targets[c % targets.length];
      const jumps = this.#stats.chainCount + (overdrive ? 4 : 0);
      this.#castChainLightning(t.x, t.y - 12, startTarget, jumps, this.#stats.damage, overdrive, 'main');
    }

    if (overdrive) {
      const shocked = this.#targetableEnemies().filter((e) => e.shockTimer > 0).slice(0, 10);
      for (const e of shocked) {
        this.#damageEnemy(e, this.#stats.damage * 0.55, { source: 'arc', cat: 'main', chargeGain: 0 });
        this.#spawnBurst(e.x, e.y, this.#palette.accent, 5, 110);
      }
    }
  }

  #castStormStrike(target, overdrive) {
    this.#stormStrikeCounter += 1;
    const isMega = Boolean(this.#stats.branchUltimate && this.#stormStrikeCounter % 4 === 0);
    const radius = Math.round((78 + this.#stats.arcPillarLv * 18) * (isMega ? 1.65 : 1) * (overdrive ? 1.2 : 1));
    const dmg = Math.round(
      this.#stats.damage * (1.28 + this.#stats.arcPillarLv * 0.28 + this.#stats.arcFocusLv * 0.16) * (isMega ? 1.85 : 1),
    );
    this.#spawnSkyPillar(target.x, target.y, {
      radius,
      damage: dmg,
      tone: isMega ? 'mega' : 'thunder',
      slow: 0.35 + this.#stats.arcPillarLv * 0.06,
      shock: true,
    });

    // 召唤/维持持续劈雷的高压雷暴云
    const maxClouds = Math.max(1, this.#stats.arcCloudMax);
    if (this.#clouds.length >= maxClouds) this.#clouds.shift();
    this.#clouds.push({
      x: target.x,
      y: target.y,
      radius: this.#stats.arcCloudRadius,
      life: 5.8,
      tickCd: 0.32,
      boltDmg: Math.round(this.#stats.damage * (0.55 + this.#stats.arcPillarLv * 0.18)),
    });

    // 引雷避雷针：感电目标额外吸引天雷补劈
    if (this.#stats.arcFocusLv > 0 || overdrive) {
      const rods = this.#targetableEnemies()
        .filter((e) => e.id !== target.id && e.shockTimer > 0)
        .slice(0, this.#stats.arcFocusLv + (overdrive ? 2 : 0));
      for (const rod of rods) {
        this.#spawnSkyPillar(rod.x, rod.y, {
          radius: Math.round(radius * 0.72),
          damage: Math.round(dmg * 0.65),
          tone: 'thunder',
          slow: 0.25,
          shock: true,
        });
      }
    }
  }

  #spawnSkyPillar(x, y, { radius, damage, tone = 'thunder', slow = 0, shock = false } = {}) {
    this.#skyPillars.push({
      x,
      y,
      radius,
      tone,
      life: tone === 'mega' ? 0.45 : 0.32,
      maxLife: tone === 'mega' ? 0.45 : 0.32,
    });
    const color = tone === 'star' ? this.#palette.secondaryStrong : tone === 'mega' ? this.#palette.highlight : this.#palette.accent;
    this.#spawnRing(x, y, radius, color);
    this.#spawnBurst(x, y, color, tone === 'mega' ? 24 : 12, tone === 'mega' ? 220 : 155);
    if (tone === 'mega') this.#shake = Math.max(this.#shake, 6.5);

    const visible = this.#targetableEnemies();
    for (const enemy of visible) {
      if (enemy.hp <= 0) continue;
      if (distSq(enemy.x, enemy.y, x, y) <= (radius + enemy.radius) ** 2) {
        if (shock) enemy.shockTimer = Math.max(enemy.shockTimer, 4.5);
        if (slow > 0) {
          enemy.slowTimer = Math.max(enemy.slowTimer, 1.4);
          enemy.slowRatio = Math.max(enemy.slowRatio, clamp(slow, 0, 0.6));
        }
        this.#damageEnemy(enemy, damage, {
          source: tone === 'star' ? 'bow_mark' : 'arc',
          cat: tone === 'star' ? 'dot' : 'main',
          chargeGain: 0.45,
        });
      }
    }
    for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
      const orb = this.#bossOrbs[oi];
      if (distSq(orb.x, orb.y, x, y) <= (radius + orb.r) ** 2) {
        this.#damageOrb(oi, damage, color);
      }
    }
  }

  #updateSkyPillars(dt) {
    for (let i = this.#skyPillars.length - 1; i >= 0; i -= 1) {
      this.#skyPillars[i].life -= dt;
      if (this.#skyPillars[i].life <= 0) this.#skyPillars.splice(i, 1);
    }
  }

  #castChainLightning(startX, startY, firstTarget, maxJumps, baseDmg, overdrive, cat) {
    const points = [{ x: startX, y: startY }];
    const visited = new Set();
    const jumpRange = (this.#stats.hasStormTide ? 410 : 320) + (this.#branchId === 'arc_chain' ? 60 : 0);
    const maxRebounds = this.#stats.arcReboundLv > 0 ? 1 + this.#stats.arcReboundLv * 2 : 0;
    let reboundsUsed = 0;
    let current = firstTarget;
    let prevX = startX;
    let prevY = startY;
    let curDmg = baseDmg;

    for (let j = 0; j < maxJumps && current; j += 1) {
      points.push({ x: current.x, y: current.y });
      visited.add(current.id);
      current.shockTimer = Math.max(current.shockTimer, 5.0);
      this.#damageEnemy(current, curDmg, {
        source: 'arc',
        cat,
        chargeGain: (j === 0 ? 1.4 : 0.35) + this.#stats.arcChainChargeBonus,
      });

      let zappedOrbs = 0;
      for (let oi = this.#bossOrbs.length - 1; oi >= 0 && zappedOrbs < 2; oi -= 1) {
        const orb = this.#bossOrbs[oi];
        const nearNode = distSq(orb.x, orb.y, current.x, current.y) <= 150 * 150;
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

      prevX = current.x;
      prevY = current.y;
      curDmg *= this.#stats.arcChainDecay;

      const alive = this.#targetableEnemies();
      let next = alive
        .filter((e) => !visited.has(e.id) && distSq(e.x, e.y, prevX, prevY) <= jumpRange * jumpRange)
        .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;

      if (!next && reboundsUsed < maxRebounds) {
        reboundsUsed += 1;
        next = alive
          .filter((e) => e.id !== current.id && distSq(e.x, e.y, prevX, prevY) <= (jumpRange + 30) ** 2)
          .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;

        if (!next && current.hp > 0) {
          const loopAng = (j * 2.1) % TAU;
          points.push({
            x: current.x + Math.cos(loopAng) * (current.radius + 28),
            y: current.y + Math.sin(loopAng) * (current.radius + 28),
          });
          next = current;
          curDmg *= this.#stats.branchUltimate ? 0.94 : 0.84;
        }
      }
      current = next;
    }

    if (points.length >= 2) {
      this.#arcEffects.push({
        points,
        life: 0.22,
        maxLife: 0.22,
        color: overdrive ? this.#palette.glow : this.#palette.accent,
        width: overdrive || (this.#branchId === 'arc_chain' && this.#stats.branchUltimate) ? 3.4 : 2.3,
      });
    }
  }

  /* ==================== 跨流派 Boss 副武装（统一消费归一化 relicPowerBase） ==================== */
  #updateRelicModules(dt) {
    const t = this.#turretPos();
    const visible = this.#targetableEnemies();
    const base = this.#stats.relicPowerBase;

    if (this.#stats.subLaserLv > 0) {
      const sx = t.x - 62;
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
          const dmg = base * (0.38 + (this.#stats.subLaserLv - 1) * 0.18);
          strongest.burnTimer = Math.max(strongest.burnTimer, 1.8);
          strongest.burnDps = Math.max(strongest.burnDps, Math.round(base * 0.38));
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
          radius: 28,
          maxRadius: Math.max(380, this.#h * 0.5),
          speed: 520,
          damage: Math.round(base * (1.2 + (this.#stats.subWaveLv - 1) * 0.4)),
          knockback: 46,
          isSakura: true,
          isQuake: false,
          sourceCat: 'relic',
          hitIds: new Set(),
          hitCount: 0,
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
          const dmg = Math.round(base * (0.82 + (this.#stats.subArcLv - 1) * 0.3));
          this.#castChainLightning(t.x + 62, t.y + 4, target, 4 + this.#stats.subArcLv - 1, dmg, false, 'relic');
        }
      }
    }

    // 绯炎迫击炮：寻找场上敌人最密集坐标轰落高爆燃烧迫击炮弹
    if (this.#stats.subMortarLv > 0 && visible.length > 0) {
      this.#subMortarCooldown -= dt;
      if (this.#subMortarCooldown <= 0) {
        this.#subMortarCooldown = Math.max(1.3, 2.5 - (this.#stats.subMortarLv - 1) * 0.25);
        let best = visible[0];
        let bestScore = -1;
        for (const e of visible) {
          let near = 0;
          for (const other of visible) {
            if (distSq(e.x, e.y, other.x, other.y) <= 130 * 130) near += 1;
          }
          if (near > bestScore) {
            bestScore = near;
            best = e;
          }
        }
        const ang = computeLeadAngle(t.x, t.y - 14, best, 520);
        this.#projectiles.push({
          kind: 'fireball',
          x: t.x,
          y: t.y - 16,
          vx: Math.cos(ang) * 520,
          vy: Math.sin(ang) * 520,
          speed: 520,
          targetId: best.id,
          radius: 10.5,
          maxRadius: 12,
          damage: Math.round(base * (1.35 + (this.#stats.subMortarLv - 1) * 0.45)),
          blastRadius: 96 + (this.#stats.subMortarLv - 1) * 14,
          clusterCount: 0,
          isSub: false,
          isRelicMortar: true,
          subDepth: 0,
          homing: true,
          isInferno: false,
          trail: [],
          life: 2.6,
        });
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
            const dx = t.x + side * 46;
            const dy = t.y - 12;
            const ang = computeLeadAngle(dx, dy, target, 840);
            this.#projectiles.push({
              kind: 'drone_bolt',
              x: dx,
              y: dy,
              vx: Math.cos(ang) * 840,
              vy: Math.sin(ang) * 840,
              speed: 840,
              targetId: target.id,
              radius: 5.5,
              damage: Math.round(base * (0.5 + (this.#stats.twinDronesLv - 1) * 0.22)),
              pierceLeft: 0,
              pierceCount: 0,
              bouncesLeft: 0,
              bounceCount: 0,
              hitIds: new Set(),
              trail: [],
              life: 2.2,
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

      if (p.kind === 'fireball' && p.isInferno && p.maxRadius && p.radius < p.maxRadius) {
        p.radius = Math.min(p.maxRadius, p.radius + dt * 16);
      }

      if (p.kind === 'arrow' || p.kind === 'fireball' || p.kind === 'drone_bolt') {
        let tgt = p.targetId ? visible.find((e) => e.id === p.targetId && !p.hitIds?.has(e.id)) : null;
        if (!tgt && p.homing && visible.length > 0) {
          tgt = visible
            .filter((e) => !p.hitIds?.has(e.id))
            .sort((a, b) => distSq(a.x, a.y, p.x, p.y) - distSq(b.x, b.y, p.x, p.y))[0] || null;
          if (tgt) p.targetId = tgt.id;
        }
        if (tgt) {
          const desired = Math.atan2(tgt.y - p.y, tgt.x - p.x);
          const cur = Math.atan2(p.vy, p.vx);
          let diff = desired - cur;
          while (diff > Math.PI) diff -= TAU;
          while (diff < -Math.PI) diff += TAU;
          const turnRate = p.homing ? 7.2 : p.kind === 'fireball' ? 3.8 : this.#stats.evoMultiHoming ? 4.4 : 2.6;
          const nextAng = cur + clamp(diff, -turnRate * dt, turnRate * dt);
          const spd = p.speed || Math.hypot(p.vx, p.vy);
          p.vx = Math.cos(nextAng) * spd;
          p.vy = Math.sin(nextAng) * spd;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;

      // 三面星壁（左 / 右 / 顶）智能反弹折锁活敌（弹壁穿云终极形态「万箭星牢」弹壁分裂追踪幻影箭！）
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
          p.bounceCount = (p.bounceCount || 0) + 1;
          p.hitIds.clear();
          const isRicochetUlt = this.#branchId === 'bow_ricochet' && this.#stats.branchUltimate;
          if (this.#branchId === 'bow_ricochet') {
            p.pierceLeft += isRicochetUlt ? 2 : 1;
          }
          const sorted = [...visible].sort((a, b) => distSq(a.x, a.y, p.x, p.y) - distSq(b.x, b.y, p.x, p.y));
          const nearest = sorted[0];
          if (nearest) {
            const spd = p.speed || Math.hypot(p.vx, p.vy);
            const ang = computeLeadAngle(p.x, p.y, nearest, spd);
            p.vx = Math.cos(ang) * spd;
            p.vy = Math.sin(ang) * spd;
            p.targetId = nearest.id;
          }

          // 星网折影 / 万箭星牢：弹壁分裂额外追踪星箭！
          if (!p.isPhantom && (isRicochetUlt || this.#stats.bowWallPrismLv > 0) && this.#projectiles.length < 75) {
            const extraCount = (isRicochetUlt ? 1 : 0) + Math.min(2, this.#stats.bowWallPrismLv);
            for (let k = 0; k < extraCount; k += 1) {
              const altTarget = sorted[(k + 1) % Math.max(1, sorted.length)] || nearest;
              const spd = (p.speed || 980) * 0.96;
              const ang = altTarget
                ? computeLeadAngle(p.x, p.y, altTarget, spd)
                : Math.atan2(p.vy, p.vx) + (k % 2 === 0 ? 0.35 : -0.35);
              this.#projectiles.push({
                kind: 'arrow',
                x: p.x,
                y: p.y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                speed: spd,
                targetId: altTarget?.id || null,
                radius: 6,
                damage: Math.round(p.damage * (isRicochetUlt ? 0.72 : 0.48 + this.#stats.bowWallPrismLv * 0.1)),
                pierceLeft: isRicochetUlt ? 2 : 1,
                pierceCount: 0,
                bouncesLeft: 0,
                bounceCount: 0,
                isPhantom: true,
                homing: true,
                hitIds: new Set(),
                trail: [],
                overdrive: p.overdrive,
                life: 1.8,
              });
            }
          }

          this.#spawnBurst(p.x, p.y, this.#palette.primary, 6, 125);
          this.#spawnRing(p.x, p.y, 26, this.#palette.primary);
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
        const bounceBoost = p.kind === 'arrow' ? 1 + (p.bounceCount || 0) * (this.#stats.bounceDmgRamp || 0) : 1;
        const rampMult = p.kind === 'arrow' ? (1 + p.pierceCount * this.#stats.pierceRamp) * bounceBoost : 1;
        const extraCritMult = p.kind === 'arrow' && enemy.markStacks > 0 ? this.#stats.bowMarkCritBonus : 0;
        const wasCrit = this.#damageEnemy(enemy, p.damage * rampMult, {
          source: p.kind,
          cat: p.kind === 'drone_bolt' ? 'relic' : p.isPhantom ? 'dot' : 'main',
          chargeGain: p.kind === 'drone_bolt' ? 0.25 : 1.0,
          extraCritMult,
        });
        this.#spawnBurst(enemy.x, enemy.y, this.#palette.primary, 4, 95);

        // 弓箭派生 B · 狩猎印记：命中叠加星狩印记，叠满立即触发星爆并向四周传染！
        if (p.kind === 'arrow' && this.#stats.bowMarkActive && enemy.hp > 0) {
          const add = Math.random() < this.#stats.bowMarkDoubleChance ? 2 : 1;
          enemy.markStacks += add;
          enemy.markTimer = 6.5;
          if (enemy.markStacks >= this.#stats.bowMarkThreshold) {
            this.#detonateBowMark(enemy, 0);
          }
        }

        if (p.kind === 'arrow' && wasCrit && this.#stats.bowBurstLv > 0) {
          const r = 68 + this.#stats.bowBurstLv * 14;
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

  #detonateBowMark(enemy, chainDepth = 0) {
    if (!enemy || chainDepth > 3) return;
    enemy.markStacks = 0;
    enemy.markTimer = 0;
    const r = this.#stats.bowMarkRadius;
    const dmg = Math.round(this.#stats.damage * this.#stats.bowMarkDmgMult);
    this.#audio?.playExplosion?.();
    this.#spawnRing(enemy.x, enemy.y, r, this.#palette.secondaryStrong);
    this.#spawnBurst(enemy.x, enemy.y, this.#palette.highlight, 16, 185);
    this.#spawnFloater(enemy.x, enemy.y - enemy.radius - 10, ARCADE_2099_COPY.floaterMarkBoom, this.#palette.secondaryStrong, true);

    const visible = this.#targetableEnemies();
    const spreadTargets = [];
    for (const nb of visible) {
      if (nb.hp <= 0) continue;
      if (distSq(nb.x, nb.y, enemy.x, enemy.y) <= (r + nb.radius) ** 2) {
        if (nb.id !== enemy.id) spreadTargets.push(nb);
        this.#damageEnemy(nb, dmg, {
          source: 'bow_mark',
          cat: 'dot',
          chargeGain: 0.35,
          chainDepth: chainDepth + 1,
        });
      }
    }

    // 传染印记给附近存活敌人
    const spreadMax = this.#stats.bowMarkSpread;
    spreadTargets
      .filter((nb) => nb.hp > 0)
      .sort((a, b) => distSq(a.x, a.y, enemy.x, enemy.y) - distSq(b.x, b.y, enemy.x, enemy.y))
      .slice(0, spreadMax)
      .forEach((nb) => {
        nb.markStacks += 1;
        nb.markTimer = 6.5;
        nb.shatterVuln = Math.max(nb.shatterVuln, 0.16);
        nb.shatterTimer = Math.max(nb.shatterTimer, 4.0);
        if (nb.markStacks >= this.#stats.bowMarkThreshold && chainDepth < 2) {
          this.#detonateBowMark(nb, chainDepth + 1);
        }
      });

    // 终极形态「星陨猎杀」：每次引爆召唤天降星矢补刀！
    if (this.#stats.branchUltimate && chainDepth === 0) {
      this.#spawnSkyPillar(enemy.x, enemy.y, {
        radius: Math.round(r * 0.9),
        damage: Math.round(dmg * 0.72),
        tone: 'star',
      });
    }
  }

  #detonateLaserBomb(enemy, chainDepth = 0) {
    if (!enemy || chainDepth > 3) return;
    const baseDmg = Math.max(enemy.bombDmg || 0, Math.round(this.#stats.damage * this.#stats.laserBombDmgMult));
    enemy.bombActive = false;
    enemy.bombTimer = 0;
    const r = this.#stats.laserBombRadius;
    this.#audio?.playExplosion?.();
    this.#spawnRing(enemy.x, enemy.y, r, this.#palette.warn);
    this.#spawnBurst(enemy.x, enemy.y, this.#palette.highlight, 20, 210);
    this.#spawnFloater(enemy.x, enemy.y - enemy.radius - 10, ARCADE_2099_COPY.floaterCoreBoom, this.#palette.warn, true);
    this.#shake = Math.max(this.#shake, 4.5);

    const visible = this.#targetableEnemies();
    const isUlt = Boolean(this.#branchId === 'laser_bomb' && this.#stats.branchUltimate);
    for (const nb of visible) {
      if (nb.hp <= 0) continue;
      if (distSq(nb.x, nb.y, enemy.x, enemy.y) <= (r + nb.radius) ** 2) {
        // 终极形态「超新星裂变」：爆发瞬间引力坍缩拉扯敌群向爆心聚拢！
        if (isUlt && nb.id !== enemy.id && !nb.isBoss) {
          const dx = enemy.x - nb.x;
          const dy = enemy.y - nb.y;
          const d = Math.hypot(dx, dy);
          if (d > 8) {
            nb.x += (dx / d) * Math.min(34, d * 0.45);
            nb.y += (dy / d) * Math.min(34, d * 0.45);
          }
        }
        this.#damageEnemy(nb, baseDmg * (isUlt ? 1.25 : 1), {
          source: 'laser_boom',
          cat: 'dot',
          chargeGain: 0.35,
          chainDepth: chainDepth + 1,
        });
        if (nb.id !== enemy.id && nb.hp > 0 && (this.#stats.laserBombChainLv > 0 || isUlt) && !nb.bombActive) {
          nb.bombActive = true;
          nb.bombMax = this.#stats.laserBombFuse;
          nb.bombTimer = this.#stats.laserBombFuse * 0.5;
          nb.bombDmg = Math.round(baseDmg * 0.78);
        }
      }
    }
    if (isUlt && chainDepth === 0) {
      this.#spawnRing(enemy.x, enemy.y, Math.round(r * 1.25), this.#palette.secondaryStrong);
    }
  }

  #detonateFireball(p) {
    this.#audio?.playExplosion?.();
    this.#spawnBurst(p.x, p.y, this.#palette.warn, p.isSub ? 9 : 18, p.isSub ? 130 : 210);
    this.#spawnBurst(p.x, p.y, this.#palette.secondaryStrong, p.isSub ? 5 : 11, 155);
    this.#spawnRing(p.x, p.y, p.blastRadius, this.#palette.warn);
    if (!p.isSub && p.blastRadius >= 95) {
      this.#shake = Math.max(this.#shake, 3.6);
    }

    const rSq = p.blastRadius * p.blastRadius;
    for (let oi = this.#bossOrbs.length - 1; oi >= 0; oi -= 1) {
      const orb = this.#bossOrbs[oi];
      if (distSq(p.x, p.y, orb.x, orb.y) <= (p.blastRadius + orb.r + 6) ** 2) {
        this.#damageOrb(oi, p.damage, this.#palette.warn);
      }
    }
    for (const enemy of this.#targetableEnemies()) {
      if (distSq(p.x, p.y, enemy.x, enemy.y) <= (p.blastRadius + enemy.radius) ** 2) {
        const distFactor = distSq(p.x, p.y, enemy.x, enemy.y) <= rSq * 0.38 ? 1.0 : 0.84;
        enemy.burnTimer = Math.max(enemy.burnTimer, 3.8);
        enemy.burnDps = Math.max(enemy.burnDps, this.#stats.burnDps);
        this.#damageEnemy(enemy, p.damage * distFactor, {
          source: 'fireball',
          cat: p.isRelicMortar ? 'relic' : p.isSub ? 'dot' : 'main',
          chargeGain: p.isSub ? 0.2 : 1.0,
        });
      }
    }

    if (!p.isSub) {
      if (this.#scorchZones.length >= 14) this.#scorchZones.shift();
      this.#scorchZones.push({
        kind: 'scorch',
        x: p.x,
        y: p.y,
        radius: p.isRelicMortar ? Math.round(p.blastRadius * 0.85) : this.#stats.scorchRadius,
        life: p.isRelicMortar ? 3.5 : this.#stats.scorchDuration,
        maxLife: p.isRelicMortar ? 3.5 : this.#stats.scorchDuration,
        tickCd: 0.25,
        dps: p.isRelicMortar ? Math.round(this.#stats.relicPowerBase * 0.65) : this.#stats.burnDps,
        slow: p.isRelicMortar ? 0 : this.#stats.scorchSlow,
      });
    }

    // 凤仙花雨分裂追踪小火球（终极形态「百鸟凤仙暴」允许子火球命中后再二次分裂火星！）
    const canSecondarySplit =
      p.isSub && p.subDepth === 1 && this.#stats.firePhoenixActive && this.#stats.branchUltimate && this.#projectiles.length < 75;
    const splitCount = !p.isSub ? p.clusterCount : canSecondarySplit ? 2 : 0;
    if (splitCount > 0 && this.#projectiles.length < 80) {
      const visible = this.#targetableEnemies();
      const nearestList = visible
        .filter((e) => distSq(e.x, e.y, p.x, p.y) > 100)
        .sort((a, b) => distSq(a.x, a.y, p.x, p.y) - distSq(b.x, b.y, p.x, p.y));
      for (let k = 0; k < splitCount; k += 1) {
        const tgt = this.#stats.firePhoenixActive ? nearestList[k % Math.max(1, nearestList.length)] : null;
        const speed = this.#stats.firePhoenixActive ? randRange(300, 380) : randRange(210, 270);
        const ang = tgt
          ? Math.atan2(tgt.y - p.y, tgt.x - p.x) + randRange(-0.28, 0.28)
          : (TAU * k) / splitCount + randRange(-0.22, 0.22);
        this.#projectiles.push({
          kind: 'fireball',
          x: p.x,
          y: p.y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          speed,
          targetId: tgt?.id || null,
          radius: canSecondarySplit ? 5.5 : 7,
          maxRadius: 7,
          damage: Math.round(p.damage * (canSecondarySplit ? 0.55 : this.#stats.fireSubDmgMult)),
          blastRadius: Math.round(p.blastRadius * (canSecondarySplit ? 0.55 : 0.68)),
          clusterCount: 0,
          isSub: true,
          subDepth: (p.subDepth || 0) + 1,
          homing: Boolean(this.#stats.firePhoenixActive),
          isInferno: false,
          trail: [],
          life: this.#stats.firePhoenixActive ? 1.1 : 0.42,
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
        wv.hitCount = (wv.hitCount || 0) + 1;

        // 全场星震：命中附加碎甲易伤 + 强减速 + 密集地壳震爆
        if (wv.isQuake && this.#stats.waveQuakeVuln > 0) {
          enemy.shatterVuln = Math.max(enemy.shatterVuln, this.#stats.waveQuakeVuln);
          enemy.shatterTimer = Math.max(enemy.shatterTimer, 4.5);
          enemy.slowTimer = Math.max(enemy.slowTimer, 1.8);
          enemy.slowRatio = Math.max(enemy.slowRatio, 0.26);
        }

        const stormQuakeBoost = this.#stats.hasStormTide && enemy.shockTimer > 0 ? 1.25 : 1.0;
        this.#damageEnemy(enemy, wv.damage * stormQuakeBoost, {
          source: 'wave',
          cat: wv.sourceCat || 'main',
          chargeGain: 0.9,
        });

        const stormBoost = this.#stats.hasStormTide && enemy.shockTimer > 0 ? 1.3 : 1.0;
        const push = wv.knockback * stormBoost * 1.85;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        const pushed = this.#applyKnockback(enemy, nx * push, ny * push, { countStack: true });
        if (pushed) {
          enemy.slowTimer = Math.max(enemy.slowTimer, 0.85);
          enemy.slowRatio = Math.max(enemy.slowRatio, 0.18);
        }

        // 地壳共鸣 / 终极震荡裂隙
        if (wv.isQuake && (this.#stats.waveEpicenterLv > 0 || this.#stats.branchUltimate) && wv.hitCount % 3 === 0) {
          const er = 86 + this.#stats.waveEpicenterLv * 14;
          this.#spawnRing(enemy.x, enemy.y, er, this.#palette.primary);
          for (const nb of visible) {
            if (nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= er * er) {
              this.#damageEnemy(nb, Math.round(wv.damage * (0.45 + this.#stats.waveEpicenterLv * 0.2)), {
                source: 'domino',
                cat: 'dot',
                chargeGain: 0.15,
              });
            }
          }
        }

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
            if (z.slow > 0) {
              enemy.slowTimer = Math.max(enemy.slowTimer, 0.9);
              enemy.slowRatio = Math.max(enemy.slowRatio, z.slow);
            }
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
        cl.tickCd = this.#stats.arcStormActive && this.#stats.branchUltimate ? 0.3 : 0.42;
        const targets = visible
          .filter((e) => e.hp > 0 && distSq(cl.x, cl.y, e.x, e.y) <= (cl.radius + e.radius) ** 2)
          .slice(0, this.#stats.arcStormActive ? 3 : 2);
        for (const e of targets) {
          e.shockTimer = Math.max(e.shockTimer, 3.5);
          if (this.#stats.arcPillarLv > 0) {
            e.slowTimer = Math.max(e.slowTimer, 0.75);
            e.slowRatio = Math.max(e.slowRatio, 0.24);
          }
          this.#damageEnemy(e, cl.boltDmg, { source: 'arc_cloud', cat: 'dot', chargeGain: 0.22 });
          this.#arcEffects.push({
            points: [{ x: cl.x, y: cl.y }, { x: e.x, y: e.y }],
            life: 0.15,
            maxLife: 0.15,
            color: this.#palette.primary,
            width: 2.0,
          });
        }
      }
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
      if (e.markTimer > 0) {
        e.markTimer = Math.max(0, e.markTimer - dt);
        if (e.markTimer === 0) e.markStacks = 0;
      }
      if (e.shatterTimer > 0) {
        e.shatterTimer = Math.max(0, e.shatterTimer - dt);
        if (e.shatterTimer === 0) e.shatterVuln = 0;
      }
      if (e.freezeTimer > 0) {
        e.freezeTimer = Math.max(0, e.freezeTimer - dt);
      }
      if (e.slowTimer > 0) {
        e.slowTimer = Math.max(0, e.slowTimer - dt);
        if (e.slowTimer === 0) e.slowRatio = 0;
      }

      // 激光派生 B · 定时晶核倒计时引爆！
      if (e.bombActive) {
        e.bombTimer -= dt;
        if (e.bombTimer <= 0) {
          this.#detonateLaserBomb(e, 0);
          if (e.hp <= 0) {
            this.#enemies.splice(i, 1);
            continue;
          }
        }
      }

      if (e.burnTimer > 0) {
        e.burnTimer = Math.max(0, e.burnTimer - dt);
        e.burnTick -= dt;
        if (e.burnTick <= 0) {
          e.burnTick = 0.45;
          this.#damageEnemy(e, e.burnDps * 0.45, { source: 'burn', cat: 'dot', chargeGain: 0.08 });
          if (this.#stats.laserFlareLv > 0 && e.hp > 0 && Math.random() < 0.36) {
            const fr = 66 + this.#stats.laserFlareLv * 12;
            this.#spawnRing(e.x, e.y, fr, this.#palette.warn);
            for (const nb of this.#targetableEnemies()) {
              if (nb.id !== e.id && nb.hp > 0 && distSq(nb.x, nb.y, e.x, e.y) <= fr * fr) {
                this.#damageEnemy(nb, Math.round(e.burnDps * (0.32 + this.#stats.laserFlareLv * 0.14)), {
                  source: 'burn',
                  cat: 'dot',
                  chargeGain: 0.05,
                });
              }
            }
          }
          if (e.hp <= 0) {
            this.#enemies.splice(i, 1);
            continue;
          }
        }
      }

      // 乘性叠加减速（寒霜卡 × 零度星域不再互斥浪费！冻结态直接停止推进！）
      let effSlow = e.slowRatio;
      if (this.#stats.cryoSlow > 0 && e.y >= cryoTopY) {
        effSlow = 1 - (1 - effSlow) * (1 - this.#stats.cryoSlow);
      }
      let moveY = e.freezeTimer > 0 ? 0 : e.speed * (1 - clamp(effSlow, 0, 0.72));
      let swayVx = e.freezeTimer > 0 ? 0 : Math.sin(this.#time * (e.isBoss ? 1.1 : 2.0) + e.swayPhase) * e.swayAmp;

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

    // 通用进化「星穹壁垒」：护盾受击时震开防线附近敌人！
    if (this.#shield > 0 && this.#stats?.evoShieldRegen) {
      this.#spawnRing(x, y, 180, this.#palette.primary);
      for (const e of this.#targetableEnemies()) {
        if (distSq(e.x, e.y, x, y) <= 185 * 185) {
          this.#applyKnockback(e, 0, -140, { countStack: false });
        }
      }
    }

    if (this.#shield <= 0 && this.#phase !== 'gameover') {
      this.#phase = 'gameover';
      this.#waveCheckpoint = null;
      this.#focusActive = false;
      this.#beams = [];
      this.#subLaserBeam = null;
      this.#kameBeams = [];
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
    if (enemy.shielded && !this.#stats.evoIgnoreShielder) dmg *= 0.75;
    if (enemy.shockTimer > 0) dmg *= 1 + this.#stats.shockAmp;
    if (enemy.shatterVuln > 0) dmg *= 1 + enemy.shatterVuln;
    if (enemy.bossShred > 0) dmg *= 1 + enemy.bossShred;
    if (enemy.freezeTimer > 0) dmg *= 1.3;
    if (this.#stats.hasMeltVapor && enemy.burnTimer > 0 && (enemy.slowTimer > 0 || (this.#stats.cryoSlow > 0 && enemy.y >= this.#h * 0.62))) {
      dmg *= 1.25;
    }
    const execThresh = this.#stats.evoExecInstant && (enemy.isElite || enemy.isBoss) ? 0.55 : 0.45;
    if (this.#stats.executeBonus > 0 && enemy.hp / enemy.maxHp <= execThresh) {
      dmg *= 1 + this.#stats.executeBonus;
    }
    if (this.#stats.bossBonus > 0 && (enemy.isElite || enemy.isBoss)) {
      dmg *= 1 + this.#stats.bossBonus;
      if (this.#stats.evoBossShred) {
        enemy.bossShred = Math.min(0.36, (enemy.bossShred || 0) + 0.03);
      }
    }

    const critRate = this.#stats.critChance + (overdrive ? (this.#stats.evoOverdriveApex ? 0.25 : 0.15) : 0);
    const isCrit = Boolean(opts.forceCrit) || Math.random() < critRate;
    if (isCrit) dmg *= this.#stats.critMult + (opts.extraCritMult || 0);

    // Boss 温和单发与每秒爆发软上限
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
      const seg1 = Math.max(0, Math.min(nextAccum, secCap) - prevAccum);
      const seg2 = Math.max(0, Math.min(nextAccum, tier2Cap) - Math.max(prevAccum, secCap));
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

    // 通用进化「星渊处决」：低于 16% 血的普通怪直接秒杀！
    if (this.#stats.evoExecInstant && !enemy.isElite && !enemy.isBoss && enemy.hp > 0 && enemy.hp / enemy.maxHp <= 0.16) {
      enemy.hp = 0;
      this.#spawnFloater(enemy.x, enemy.y - enemy.radius - 12, ARCADE_2099_COPY.floaterExec, this.#palette.dangerBright, true);
    }

    // 统计输出占比与最高暴击
    const cat = opts.cat || 'main';
    if (cat in this.#dmgBreakdown) this.#dmgBreakdown[cat] += finalDmg;
    if (isCrit && finalDmg > this.#maxCrit) this.#maxCrit = finalDmg;

    if (this.#stats.slowFactor > 0) {
      const wasSlowed = enemy.slowTimer > 0;
      enemy.slowTimer = Math.max(enemy.slowTimer, 1.8);
      enemy.slowRatio = Math.max(enemy.slowRatio, this.#stats.slowFactor);
      // 通用进化「绝对零度」：攻击减速非 Boss 敌人有概率将其彻底冻结 1.2s！
      if (this.#stats.evoFrostFreeze && wasSlowed && !enemy.isBoss && enemy.freezeTimer <= 0 && Math.random() < 0.18) {
        enemy.freezeTimer = 1.2;
        this.#spawnFloater(enemy.x, enemy.y - enemy.radius - 10, ARCADE_2099_COPY.floaterFreeze, this.#palette.primary, false);
      }
    }

    // 通用进化「碎星暴击」：暴击时迸发星辉冲击波（防递归）
    if (isCrit && this.#stats.evoCritNova && opts.source !== 'crit_nova' && (opts.cat === 'main' || !opts.cat)) {
      const nr = 72;
      this.#spawnRing(enemy.x, enemy.y, nr, this.#palette.highlight);
      for (const nb of this.#targetableEnemies()) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= nr * nr) {
          this.#damageEnemy(nb, Math.round(finalDmg * 0.35), { source: 'crit_nova', cat: 'dot', chargeGain: 0 });
        }
      }
    }

    if (opts.chargeGain) {
      this.#addOverdriveCharge(opts.chargeGain);
    }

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
    this.#addOverdriveCharge(enemy.isBoss ? 50 : enemy.isElite ? 12 : 5.4);

    // 击杀回盾 & 通用进化「星魂虹吸」（满盾溢出治疗转过载充能）
    if (this.#stats.vampPerKills > 0) {
      this.#vampCounter += 1;
      if (this.#vampCounter >= this.#stats.vampKillsNeeded) {
        if (this.#shield < this.#stats.maxShield) {
          this.#vampCounter = 0;
          const heal = Math.min(this.#stats.maxShield - this.#shield, this.#stats.vampPerKills);
          this.#shield += heal;
          const t = this.#turretPos();
          this.#spawnFloater(t.x, t.y - 36, ARCADE_2099_COPY.floaterShield(Math.round(heal)), this.#palette.healBright, false);
        } else if (this.#stats.evoVampOverflow) {
          this.#vampCounter = 0;
          this.#addOverdriveCharge(12);
        } else {
          this.#vampCounter = this.#stats.vampKillsNeeded - 1;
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
    this.#spawnBurst(enemy.x, enemy.y, deathColor, enemy.isBoss ? 48 : 13, enemy.isBoss ? 290 : 170);
    this.#spawnRing(enemy.x, enemy.y, enemy.isBoss ? 160 : enemy.radius * 2.1, deathColor);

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

    if (enemy.kind === 'splitter') {
      for (const offset of [-24, 24]) {
        const mx = clamp(enemy.x + offset, 26, this.#w - 26);
        const safeY = Math.min(enemy.y, this.#shieldYAt(mx) - 42);
        this.#spawnEnemy('mini', { x: mx, y: safeY, instant: true });
      }
    }

    // 弓箭派生 B · 狩猎印记死亡立即引爆并传染！
    if (enemy.markStacks > 0 && this.#stats.bowMarkActive && chainDepth < 3) {
      this.#detonateBowMark(enemy, chainDepth);
    }

    // 激光派生 B · 定时晶核死亡立即核爆！
    if (enemy.bombActive && chainDepth < 3) {
      this.#detonateLaserBomb(enemy, chainDepth);
    }

    const visible = this.#targetableEnemies();

    if (enemy.burnTimer > 0 && this.#stats.corpseBlastLv > 0 && chainDepth < (this.#stats.branchUltimate ? 6 : 4)) {
      const r = 82 + this.#stats.corpseBlastLv * 16;
      this.#spawnBurst(enemy.x, enemy.y, this.#palette.secondaryStrong, 12, 175);
      this.#spawnRing(enemy.x, enemy.y, r, this.#palette.secondaryStrong);
      for (const nb of visible) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
          nb.burnTimer = Math.max(nb.burnTimer, 2.8);
          nb.burnDps = Math.max(nb.burnDps, this.#stats.burnDps);
          this.#damageEnemy(nb, this.#stats.damage * (0.8 + this.#stats.corpseBlastLv * 0.24), {
            source: 'corpse',
            cat: 'dot',
            chargeGain: 0.16,
            chainDepth: chainDepth + 1,
          });
        }
      }
    }

    if (enemy.shockTimer > 0 && this.#stats.arcShockBurstLv > 0 && chainDepth < 3) {
      const isChainUlt = this.#branchId === 'arc_chain' && this.#stats.branchUltimate;
      const nearby = visible
        .filter((e) => e.id !== enemy.id && e.hp > 0 && distSq(e.x, e.y, enemy.x, enemy.y) <= (isChainUlt ? 260 : 170) ** 2)
        .slice(0, isChainUlt ? 5 : 2);
      for (const nb of nearby) {
        nb.shockTimer = Math.max(nb.shockTimer, 4.0);
        this.#damageEnemy(nb, this.#stats.damage * (isChainUlt ? 0.85 : 0.68), {
          source: 'arc_burst',
          cat: 'dot',
          chargeGain: 0.15,
          chainDepth: chainDepth + 1,
        });
        this.#arcEffects.push({
          points: [{ x: enemy.x, y: enemy.y }, { x: nb.x, y: nb.y }],
          life: 0.18,
          maxLife: 0.18,
          color: this.#palette.accent,
          width: isChainUlt ? 2.4 : 1.8,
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

    // 压缩气功炮贯穿光柱（四倍界王星波：绯红×蔚蓝双层炽烈巨炮！）
    for (const kb of this.#kameBeams) {
      const alpha = clamp(kb.life / kb.maxLife, 0, 1);
      const wOuter = kb.halfW * 2.15 * (0.65 + alpha * 0.45);
      const wMid = kb.halfW * 1.25 * (0.7 + alpha * 0.35);
      const wCore = Math.max(4, kb.halfW * 0.52 * alpha);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha * 0.36;
      ctx.strokeStyle = kb.isUlt ? p.secondaryStrong : p.primary;
      ctx.lineWidth = wOuter;
      ctx.beginPath();
      ctx.moveTo(kb.x1, kb.y1);
      ctx.lineTo(kb.x2, kb.y2);
      ctx.stroke();

      ctx.globalAlpha = alpha * 0.88;
      ctx.strokeStyle = kb.isUlt ? p.highlight : p.primary;
      ctx.lineWidth = wMid;
      ctx.beginPath();
      ctx.moveTo(kb.x1, kb.y1);
      ctx.lineTo(kb.x2, kb.y2);
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.white;
      ctx.lineWidth = wCore;
      ctx.beginPath();
      ctx.moveTo(kb.x1, kb.y1);
      ctx.lineTo(kb.x2, kb.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 天基落雷柱 & 星陨猎杀天降星矢
    for (const pl of this.#skyPillars) {
      const alpha = clamp(pl.life / pl.maxLife, 0, 1);
      const col = pl.tone === 'star' ? p.secondaryStrong : pl.tone === 'mega' ? p.highlight : p.accent;
      const bw = pl.tone === 'mega' ? 46 : pl.tone === 'star' ? 20 : 24;
      ctx.save();
      ctx.globalAlpha = alpha * 0.4;
      ctx.fillStyle = col;
      ctx.fillRect(pl.x - bw * 0.85, 0, bw * 1.7, pl.y);
      ctx.globalAlpha = alpha * 0.92;
      ctx.fillStyle = p.white;
      ctx.fillRect(pl.x - bw * 0.25, 0, bw * 0.5, pl.y);
      ctx.globalAlpha = alpha * 0.65;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, pl.radius * (0.45 + (1 - alpha) * 0.55), 0, TAU);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.restore();
    }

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
      // 日冕光网：二次再折射副网线
      for (const sf of beam.subForks || []) {
        ctx.strokeStyle = `${p.highlight}aa`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(sf.x1, sf.y1);
        ctx.lineTo(sf.x2, sf.y2);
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
    // 绝对零度冰封晶壳
    if (e.freezeTimer > 0) {
      ctx.fillStyle = withAlpha(p.ch.primary, 0.38);
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 5, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    // 全场星震碎甲裂环
    if (e.shatterTimer > 0) {
      ctx.strokeStyle = p.warn;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 8, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 激光派生 B · 定时晶核倒计时充能环
    if (e.bombActive) {
      const ratio = clamp(1 - e.bombTimer / Math.max(0.1, e.bombMax), 0, 1);
      ctx.strokeStyle = ratio > 0.72 ? p.danger : p.warn;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 8.5, -Math.PI / 2, -Math.PI / 2 + TAU * ratio);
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

    // 弓箭派生 B · 星狩印记头顶发光菱标（叠满前清晰可见）
    if (e.markStacks > 0 && e.warpLeft <= 0) {
      const count = Math.min(3, e.markStacks);
      const startX = e.x - (count - 1) * 6;
      const my = e.y - e.radius - 16;
      ctx.save();
      for (let m = 0; m < count; m += 1) {
        ctx.fillStyle = p.secondaryStrong;
        ctx.strokeStyle = p.highlight;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        const mx = startX + m * 12;
        ctx.moveTo(mx, my - 4.5);
        ctx.lineTo(mx + 4, my);
        ctx.lineTo(mx, my + 4.5);
        ctx.lineTo(mx - 4, my);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 血条 + 45%/55% 斩杀芯片刻度线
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

    // 跨流派 Boss 副武装节点
    if (this.#stats?.subLaserLv > 0) {
      ctx.fillStyle = p.accent;
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(-62, 4, 8, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (this.#stats?.subArcLv > 0) {
      ctx.fillStyle = p.primary;
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(62, 4, 8, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (this.#stats?.subMortarLv > 0) {
      ctx.fillStyle = p.warn;
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(0, 26, 7.5, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    if (this.#stats?.twinDronesLv > 0) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = p.secondary;
        ctx.strokeStyle = p.white;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(side * 46, -12, 6, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 5 套武器专属炮管剪影（进入压缩气功炮等派生后炮口同步升级变形！）
    ctx.save();
    ctx.rotate(this.#turretAngle);
    const kick = -this.#turretRecoil;
    const accent = overdrive || this.#stats?.branchUltimate ? p.highlight : p.primary;

    if (this.#weaponId === 'bow') {
      ctx.strokeStyle = this.#branchId === 'bow_mark' ? p.secondaryStrong : accent;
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
      ctx.fillStyle = this.#branchId === 'laser_bomb' ? p.warn : p.accent;
      ctx.beginPath();
      ctx.moveTo(31 + kick, 0);
      ctx.lineTo(8 + kick, -9);
      ctx.lineTo(12 + kick, 0);
      ctx.lineTo(8 + kick, 9);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (this.#weaponId === 'wave') {
      if (this.#branchId === 'wave_kame') {
        // 压缩气功炮：聚能双轨直线重炮口
        ctx.fillStyle = this.#stats?.branchUltimate ? p.secondaryStrong : p.primary;
        ctx.fillRect(6 + kick, -8, 25, 4.5);
        ctx.fillRect(6 + kick, 3.5, 25, 4.5);
        ctx.fillStyle = p.highlight;
        ctx.beginPath();
        ctx.arc(28 + kick, 0, 5.5, 0, TAU);
        ctx.fill();
      } else {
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
      }
    } else if (this.#weaponId === 'fireball') {
      ctx.fillStyle = this.#branchId === 'fire_phoenix' ? p.secondaryStrong : p.warn;
      ctx.fillRect(6 + kick, -9, 21, 6);
      ctx.fillRect(6 + kick, 3, 21, 6);
      ctx.fillStyle = p.highlight;
      ctx.fillRect(22 + kick, -8, 6, 4);
      ctx.fillRect(22 + kick, 4, 6, 4);
    } else {
      ctx.strokeStyle = this.#branchId === 'arc_storm' ? p.primary : p.accent;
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
