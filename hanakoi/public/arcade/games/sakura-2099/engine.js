/**
 * 《夜樱 2099》星轨自动防线 Canvas 2D 游戏核心引擎。
 * - 6 大差异化主武器物理（弓箭弹壁穿透 / 激光三阶蓄热折射 / 冲击波台球多米诺 / 火球焦土尸爆 / 电弧跳链雷云 / 星刃回旋悬停）
 * - 8 件星渊 Boss 遗物（含跨流派副武装：浮游棱镜 / 潮汐护卫环 / 雷暴塔 / 轨道星刃 / 双翼浮游炮 / 零度星域 / 永动樱核 / 终极觉醒）
 * - 5 类差异化敌人 + 每 5 波星渊 Boss + 随机星象异常波 + 热能过载循环 + 手动星标集火 + 可点击流星彩蛋。
 */

import { ARCADE_2099_COPY } from '../../../../shared/copy/arcade-2099.js';
import { computeBuildStats, rollBossRelicDraft, rollWaveDraft } from './cards.js';
import { findWeapon2099 } from './weapons.js';

const TAU = Math.PI * 2;
const MAX_PARTICLES = 260;
const MAX_FLOATERS = 70;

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

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return {
    bgTop: pick('--yk-color-hero-bg-top', '#122539'),
    bgBottom: pick('--yk-color-hero-bg-bottom', '#0e1d30'),
    primary: pick('--yk-color-primary', '#7eb6d9'),
    primaryStrong: pick('--yk-color-primary-strong', '#4a93c2'),
    secondary: pick('--yk-color-secondary', '#e8a4b4'),
    secondaryStrong: pick('--yk-color-secondary-strong', '#d57f95'),
    accent: pick('--yk-color-accent', '#5c7cfa'),
    warn: pick('--yk-color-warn', '#cc7a32'),
    highlight: pick('--yk-color-highlight', '#fff3c4'),
    danger: pick('--yk-color-danger', '#c94a4a'),
    success: pick('--yk-color-success', '#469661'),
    white: pick('--yk-color-white', '#ffffff'),
    inkInverse: pick('--yk-color-ink-inverse', '#f4f7fa'),
    glow: pick('--yk-color-hero-accent-glow', '#f4b7c6'),
  };
}

export class Sakura2099Engine {
  #canvas = null;
  #ctx = null;
  #palette = null;
  #audio = null;
  #callbacks = {};

  #w = 720;
  #h = 620;
  #dpr = 1;
  #rafId = 0;
  #lastTs = 0;
  #time = 0;
  #runElapsedMs = 0;

  #phase = 'idle'; // 'idle' | 'playing' | 'draft' | 'gameover'
  #pausedExternal = false;
  #speedMult = 1;
  #targetMode = 'nearest'; // 'nearest' | 'strongest' | 'lowest'

  #weaponId = 'bow';
  #cardCounts = new Map();
  #ownedRelics = new Set();
  #stats = null;

  #wave = 1;
  #waveEvent = null; // null | 'rush' | 'armored' | 'bounty'
  #isBossWave = false;
  #bossDefeatedThisWave = false;
  #bossName = '';
  #score = 0;
  #kills = 0;
  #vampCounter = 0;
  #shield = 100;
  #shieldFlash = 0;
  #shake = 0;

  // 热能过载系统（0..100 自动触发 6s+ 樱核过载）
  #overdriveCharge = 0;
  #overdriveLeft = 0;
  #overdriveMax = 6.0;

  // 手动星标集火
  #focusActive = false;
  #focusX = 0;
  #focusY = 0;

  // 波次刷怪队列
  #spawnQueue = [];
  #spawnTimer = 0;
  #waveBannerText = '';
  #waveBannerTimer = 0;
  #meteorTimer = 9;

  // 实体数组
  #nextEntityId = 1;
  #stars = [];
  #enemies = [];
  #projectiles = [];
  #waves = []; // 冲击波扩散环
  #aftershockQueue = [];
  #zones = []; // 焦土燃烧 / 重力涡旋
  #clouds = []; // 高压雷云
  #blades = []; // 回旋星刃
  #beams = []; // 激光主光束
  #subLaserBeam = null;
  #arcEffects = []; // 闪电视觉折线
  #meteors = []; // 可点击流星彩蛋
  #particles = [];
  #floaters = [];

  // 炮台开火与副武装冷却
  #turretAngle = -Math.PI / 2;
  #fireCooldown = 0;
  #subWaveCooldown = 1.6;
  #subArcCooldown = 1.1;
  #twinDroneCooldown = 0.5;
  #orbitAngle = 0;
  #orbitHitCooldowns = new Map();

  // 三选一草稿状态
  #draft = null;
  #lastStateEmitTs = 0;

  constructor({ canvas, audio, callbacks }) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    this.#audio = audio;
    this.#callbacks = callbacks || {};
    this.#palette = readThemePalette();
    this.resize(canvas.clientWidth || 720, canvas.clientHeight || 620);
    this.#seedStars();
  }

  get phase() {
    return this.#phase;
  }

  get weaponId() {
    return this.#weaponId;
  }

  get stats() {
    return this.#stats;
  }

  get cardCounts() {
    return this.#cardCounts;
  }

  get ownedRelics() {
    return this.#ownedRelics;
  }

  get speedMult() {
    return this.#speedMult;
  }

  get targetMode() {
    return this.#targetMode;
  }

  setExternalPaused(paused) {
    this.#pausedExternal = Boolean(paused);
  }

  setSpeedMult(mult) {
    this.#speedMult = mult >= 2 ? 2 : 1;
    this.#emitUiSnapshot(true);
  }

  setTargetMode(mode) {
    if (['nearest', 'strongest', 'lowest'].includes(mode)) {
      this.#targetMode = mode;
      this.#emitUiSnapshot(true);
    }
  }

  resize(width, height) {
    const w = Math.max(320, Math.round(width || 720));
    const h = Math.max(360, Math.round(height || 620));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === this.#w && h === this.#h && dpr === this.#dpr && this.#canvas.width === Math.round(w * dpr)) {
      return;
    }
    this.#w = w;
    this.#h = h;
    this.#dpr = dpr;
    this.#canvas.width = Math.round(w * dpr);
    this.#canvas.height = Math.round(h * dpr);
    this.#seedStars();
    this.#draw();
  }

  #turretPos() {
    return { x: this.#w * 0.5, y: this.#h - 68 };
  }

  #shieldLineY() {
    return this.#h - 108;
  }

  #seedStars() {
    const count = Math.min(72, Math.max(36, Math.round((this.#w * this.#h) / 8500)));
    this.#stars = Array.from({ length: count }, () => ({
      x: Math.random() * this.#w,
      y: Math.random() * this.#h,
      r: randRange(0.7, 1.9),
      phase: Math.random() * TAU,
      speed: randRange(0.7, 2.1),
      tint: Math.random() > 0.65 ? 'sakura' : 'sky',
    }));
  }

  startRun(weaponId) {
    this.#palette = readThemePalette();
    this.#weaponId = findWeapon2099(weaponId).id;
    this.#cardCounts = new Map();
    this.#ownedRelics = new Set();
    this.#stats = computeBuildStats(this.#weaponId, this.#cardCounts, this.#ownedRelics);

    this.#wave = 1;
    this.#waveEvent = null;
    this.#isBossWave = false;
    this.#bossDefeatedThisWave = false;
    this.#bossName = '';
    this.#score = 0;
    this.#kills = 0;
    this.#vampCounter = 0;
    this.#shield = this.#stats.maxShield;
    this.#shieldFlash = 0;
    this.#shake = 0;
    this.#runElapsedMs = 0;

    this.#overdriveCharge = 0;
    this.#overdriveLeft = 0;
    this.#overdriveMax = this.#stats.overdriveDuration;
    this.#focusActive = false;

    this.#enemies = [];
    this.#projectiles = [];
    this.#waves = [];
    this.#aftershockQueue = [];
    this.#zones = [];
    this.#clouds = [];
    this.#blades = [];
    this.#beams = [];
    this.#subLaserBeam = null;
    this.#arcEffects = [];
    this.#meteors = [];
    this.#particles = [];
    this.#floaters = [];
    this.#orbitHitCooldowns.clear();

    this.#turretAngle = -Math.PI / 2;
    this.#fireCooldown = 0.25;
    this.#subWaveCooldown = 1.5;
    this.#subArcCooldown = 1.2;
    this.#twinDroneCooldown = 0.45;
    this.#draft = null;
    this.#phase = 'playing';

    this.#beginWave(1);
    this.#startLoop();
    this.#emitUiSnapshot(true);
    this.#emitHubState();
  }

  stop() {
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
    this.#lastTs = 0;
  }

  handlePointerDown(x, y) {
    this.#audio?.unlock?.();
    if (this.#phase !== 'playing') return;
    // 优先检测是否点中飘过的流星补给星
    if (this.#tryCollectMeteorAt(x, y, 42)) {
      return;
    }
    this.#focusActive = true;
    this.#focusX = clamp(x, 12, this.#w - 12);
    this.#focusY = clamp(y, 12, this.#shieldLineY() - 10);
  }

  handlePointerMove(x, y) {
    if (!this.#focusActive || this.#phase !== 'playing') return;
    this.#focusX = clamp(x, 12, this.#w - 12);
    this.#focusY = clamp(y, 12, this.#shieldLineY() - 10);
    this.#tryCollectMeteorAt(x, y, 36);
  }

  handlePointerUp() {
    this.#focusActive = false;
  }

  /** 应用玩家在波次结束或击败 Boss 后挑选的强化卡 / 星渊遗物。 */
  selectDraftOption(optionId) {
    if (this.#phase !== 'draft' || !this.#draft) return;
    const isBossDraft = this.#draft.kind === 'boss';

    if (isBossDraft) {
      this.#ownedRelics.add(optionId);
      if (optionId === 'perpetual_core') {
        this.#addOverdriveCharge(35);
      }
    } else {
      const prev = this.#cardCounts.get(optionId) || 0;
      this.#cardCounts.set(optionId, prev + 1);
    }

    const prevMaxShield = this.#stats.maxShield;
    this.#stats = computeBuildStats(this.#weaponId, this.#cardCounts, this.#ownedRelics);
    this.#overdriveMax = this.#stats.overdriveDuration;
    if (optionId === 'u_shield') {
      const deltaMax = Math.max(0, this.#stats.maxShield - prevMaxShield);
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + deltaMax + 45);
    } else if (isBossDraft) {
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + 20);
    }

    this.#audio?.playDraft?.();
    this.#draft = null;
    this.#callbacks.onDraftChange?.(null);

    this.#wave += 1;
    this.#phase = 'playing';
    this.#beginWave(this.#wave);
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
  }

  getHubState() {
    const c = ARCADE_2099_COPY;
    const totalCards = [...this.#cardCounts.values()].reduce((acc, n) => acc + n, 0);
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
        relics: this.#ownedRelics.size,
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
    if (this.#rafId) return;
    this.#lastTs = performance.now();
    this.#rafId = requestAnimationFrame(this.#tick);
  }

  #tick = (now) => {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.#lastTs) / 1000));
    this.#lastTs = now;
    this.#time += rawDt;

    if (this.#phase === 'playing' && !this.#pausedExternal) {
      const simDt = rawDt * this.#speedMult;
      this.#runElapsedMs += simDt * 1000;
      this.#updateSimulation(simDt);
      this.#emitUiSnapshot(false);
    } else {
      this.#updateParticlesOnly(rawDt);
    }

    this.#draw();
    this.#rafId = requestAnimationFrame(this.#tick);
  };

  /* ==================== 波次生成 ==================== */
  #beginWave(wave) {
    this.#isBossWave = wave % 5 === 0;
    this.#bossDefeatedThisWave = false;
    this.#waveEvent = null;
    this.#spawnQueue = [];

    if (this.#isBossWave) {
      const names = ARCADE_2099_COPY.bossNames;
      this.#bossName = names[(Math.floor(wave / 5) - 1) % names.length];
      this.#waveBannerText = ARCADE_2099_COPY.bossBanner(wave, this.#bossName);
      this.#waveBannerTimer = 3.2;

      // 护卫先导 + 星渊 Boss + 周期增援
      const escortCount = 6 + Math.min(14, wave);
      for (let i = 0; i < 4; i += 1) {
        this.#spawnQueue.push({ kind: i % 2 === 0 ? 'dart' : 'normal', delay: 0.45 });
      }
      this.#spawnQueue.push({ kind: 'boss', delay: 0.9 });
      for (let i = 0; i < escortCount; i += 1) {
        const pool = ['normal', 'dart', 'armored', 'splitter'];
        this.#spawnQueue.push({
          kind: pool[i % pool.length],
          delay: randRange(0.7, 1.35),
        });
      }
    } else {
      // 从第 3 波起偶发随机特殊星象波
      if (wave >= 3 && Math.random() < 0.36) {
        const events = ['rush', 'armored', 'bounty'];
        this.#waveEvent = events[(wave + Math.floor(Math.random() * 3)) % events.length];
        this.#waveBannerText = ARCADE_2099_COPY.eventBanners[this.#waveEvent];
        this.#waveBannerTimer = 3.4;
      } else {
        this.#waveBannerText = ARCADE_2099_COPY.waveBanner(wave);
        this.#waveBannerTimer = 2.4;
      }

      const baseCount = Math.round(8 + wave * 2.8 + Math.min(18, Math.floor(wave / 3) * 2));
      const count = this.#waveEvent === 'rush'
        ? Math.round(baseCount * 1.45)
        : this.#waveEvent === 'armored'
          ? Math.max(7, Math.round(baseCount * 0.72))
          : baseCount;

      const baseGap = Math.max(0.24, 0.96 - wave * 0.035);
      for (let i = 0; i < count; i += 1) {
        let kind = 'normal';
        if (this.#waveEvent === 'rush') {
          kind = i % 3 === 0 ? 'normal' : 'dart';
        } else if (this.#waveEvent === 'armored') {
          kind = i % 3 === 0 ? 'splitter' : 'armored';
        } else {
          const r = Math.random();
          if (wave >= 4 && r < 0.16) kind = 'splitter';
          else if (wave >= 3 && r < 0.36) kind = 'armored';
          else if (wave >= 2 && r < 0.6) kind = 'dart';
        }
        const delay = i === 0 ? 0.35 : randRange(baseGap * 0.58, baseGap * 1.25) * (this.#waveEvent === 'rush' ? 0.65 : 1);
        this.#spawnQueue.push({ kind, delay });
      }

      if (this.#waveEvent === 'bounty') {
        this.#meteorTimer = 1.6;
      }
    }

    this.#spawnTimer = this.#spawnQueue[0]?.delay ?? 0.4;
  }

  #spawnEnemy(kind, customPos = null) {
    const w = this.#wave;
    const hpScale = 1 + (w - 1) * 0.34 + Math.pow(Math.max(0, w - 4), 1.35) * 0.16;
    const speedScale = 1 + Math.min(0.85, (w - 1) * 0.032);
    const pad = kind === 'boss' ? 92 : 34;
    const x = customPos ? customPos.x : randRange(pad, this.#w - pad);
    const y = customPos ? customPos.y : kind === 'boss' ? -46 : randRange(-26, -10);

    const templates = {
      normal: { hp: 30, speed: 46, radius: 13, dmg: 8, score: 35, isElite: false },
      dart: { hp: 20, speed: 84, radius: 11, dmg: 7, score: 42, isElite: false },
      armored: { hp: 78, speed: 32, radius: 17, dmg: 14, score: 75, isElite: true },
      splitter: { hp: 46, speed: 40, radius: 15, dmg: 10, score: 62, isElite: false },
      mini: { hp: 14, speed: 74, radius: 8.5, dmg: 5, score: 18, isElite: false },
      boss: { hp: 520, speed: 17, radius: 36, dmg: 26, score: 650, isElite: true, isBoss: true },
    };

    const t = templates[kind] || templates.normal;
    const rushHpFactor = this.#waveEvent === 'rush' && !t.isBoss ? 0.72 : 1;
    const maxHp = Math.round(t.hp * hpScale * rushHpFactor);
    const scoreBonus = this.#waveEvent === 'armored' ? 1.5 : 1;

    this.#enemies.push({
      id: this.#nextEntityId++,
      kind,
      x,
      y,
      radius: t.radius,
      hp: maxHp,
      maxHp,
      speed: t.speed * speedScale,
      shieldDmg: t.dmg,
      scoreVal: Math.round(t.score * scoreBonus + w * 4),
      isElite: Boolean(t.isElite),
      isBoss: Boolean(t.isBoss),
      swayPhase: Math.random() * TAU,
      swayAmp: kind === 'dart' ? 28 : kind === 'boss' ? 46 : 12,
      rot: Math.random() * TAU,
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
      bossSlamCd: 2.2,
    });
  }

  #spawnMeteor() {
    const fromLeft = Math.random() > 0.5;
    const rewards = ['overdrive', 'overdrive', 'heal', 'score'];
    const reward = rewards[Math.floor(Math.random() * rewards.length)];
    this.#meteors.push({
      id: this.#nextEntityId++,
      x: fromLeft ? -16 : this.#w + 16,
      y: randRange(54, Math.max(120, this.#h * 0.44)),
      vx: (fromLeft ? 1 : -1) * randRange(82, 118),
      vy: randRange(12, 28),
      r: 13,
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

    const c = ARCADE_2099_COPY;
    if (m.reward === 'heal' && this.#shield < this.#stats.maxShield) {
      const heal = Math.round(this.#stats.maxShield * 0.18);
      this.#shield = Math.min(this.#stats.maxShield, this.#shield + heal);
      this.#spawnFloater(m.x, m.y, `+${heal} 护盾`, this.#palette.success, true);
      this.#callbacks.onNotice?.(c.meteorHealToast);
    } else if (m.reward === 'score') {
      const bonus = 300 + this.#wave * 30;
      this.#score += bonus;
      this.#spawnFloater(m.x, m.y, `+${bonus}`, this.#palette.highlight, true);
      this.#callbacks.onNotice?.(c.meteorBonusToast);
      this.#emitHubState();
    } else {
      this.#addOverdriveCharge(35);
      this.#spawnFloater(m.x, m.y, '+35% 过载', this.#palette.glow, true);
      this.#callbacks.onNotice?.(c.meteorOverdriveToast);
    }
  }

  /* ==================== 主模拟循环 ==================== */
  #updateSimulation(dt) {
    if (this.#waveBannerTimer > 0) this.#waveBannerTimer = Math.max(0, this.#waveBannerTimer - dt);
    if (this.#shieldFlash > 0) this.#shieldFlash = Math.max(0, this.#shieldFlash - dt * 2.5);
    if (this.#shake > 0) this.#shake = Math.max(0, this.#shake - dt * 26);

    // 1. 刷怪调度
    if (this.#spawnQueue.length > 0) {
      this.#spawnTimer -= dt;
      while (this.#spawnQueue.length > 0 && this.#spawnTimer <= 0) {
        const next = this.#spawnQueue.shift();
        this.#spawnEnemy(next.kind);
        this.#spawnTimer += this.#spawnQueue[0]?.delay ?? 0.5;
      }
    }

    // 2. 流星补给星彩蛋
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

    // 3. 樱核过载计时
    if (this.#overdriveLeft > 0) {
      this.#overdriveLeft = Math.max(0, this.#overdriveLeft - dt);
      if (this.#overdriveLeft === 0) {
        this.#overdriveCharge = 0;
        if (this.#stats.overdriveNovaLevel > 0) {
          this.#triggerOverdriveNova();
        }
      }
    }

    // 4. 主武器与跨界副武装开火
    this.#updateMainWeapon(dt);
    this.#updateRelicModules(dt);

    // 5. 延迟余震冲击波队列
    for (let i = this.#aftershockQueue.length - 1; i >= 0; i -= 1) {
      const item = this.#aftershockQueue[i];
      item.delay -= dt;
      if (item.delay <= 0) {
        this.#aftershockQueue.splice(i, 1);
        this.#spawnShockwave(item.angle, item.isSakura, item.powerMult);
      }
    }

    // 6. 更新弹道 / 冲击波 / 焦土与涡旋 / 雷云 / 回旋星刃 / 电弧特效
    this.#updateProjectiles(dt);
    this.#updateShockwaves(dt);
    this.#updateZones(dt);
    this.#updateClouds(dt);
    this.#updateBlades(dt);
    for (let i = this.#arcEffects.length - 1; i >= 0; i -= 1) {
      this.#arcEffects[i].life -= dt;
      if (this.#arcEffects[i].life <= 0) this.#arcEffects.splice(i, 1);
    }

    // 7. 更新敌人位置、多米诺碰撞、灼烧与防线接触
    this.#updateEnemies(dt);
    this.#updateParticlesOnly(dt);

    // 8. 检查波次清空 → 弹出三选一强化 / Boss 金色遗物
    if (this.#phase === 'playing' && this.#spawnQueue.length === 0 && this.#enemies.length === 0) {
      this.#openWaveDraft();
    }
  }

  #updateParticlesOnly(dt) {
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
      f.y -= f.vy * dt;
      f.life -= dt;
      if (f.life <= 0) this.#floaters.splice(i, 1);
    }
  }

  #openWaveDraft() {
    this.#focusActive = false;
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
    this.#emitUiSnapshot(true);
  }

  #addOverdriveCharge(amount) {
    if (this.#overdriveLeft > 0) return;
    const eventBoost = this.#waveEvent === 'rush' ? 2.0 : 1.0;
    this.#overdriveCharge = Math.min(
      100,
      this.#overdriveCharge + amount * this.#stats.overdriveChargeMult * eventBoost,
    );
    if (this.#overdriveCharge >= 100) {
      this.#overdriveCharge = 100;
      this.#overdriveMax = this.#stats.overdriveDuration;
      this.#overdriveLeft = this.#overdriveMax;
      this.#shake = Math.max(this.#shake, 5);
      this.#audio?.playOverdrive?.();
      const t = this.#turretPos();
      this.#spawnBurst(t.x, t.y, this.#palette.glow, 24, 210);
      if (this.#stats.overdriveNovaLevel > 0) {
        this.#triggerOverdriveNova();
      }
    }
  }

  #triggerOverdriveNova() {
    const t = this.#turretPos();
    const lv = this.#stats.overdriveNovaLevel;
    this.#waves.push({
      x: t.x,
      y: t.y,
      angle: -Math.PI / 2,
      halfArc: Math.PI,
      radius: 20,
      maxRadius: Math.hypot(this.#w, this.#h) * 0.78,
      speed: 620,
      damage: Math.round(this.#stats.damage * (1.8 + lv * 0.7)),
      knockback: 110,
      isSakura: true,
      hitIds: new Set(),
      spawnedVortex: true,
    });
    this.#audio?.playExplosion?.();
  }

  /* ==================== 目标选择与主武器开火 ==================== */
  #pickTargets(count, excludeIds = null) {
    if (!this.#enemies.length) return [];
    const t = this.#turretPos();
    const candidates = excludeIds
      ? this.#enemies.filter((e) => !excludeIds.has(e.id))
      : [...this.#enemies];
    if (!candidates.length) return [];

    if (this.#focusActive) {
      candidates.sort((a, b) => distSq(a.x, a.y, this.#focusX, this.#focusY) - distSq(b.x, b.y, this.#focusX, this.#focusY));
      return candidates.slice(0, count);
    }

    if (this.#targetMode === 'strongest') {
      candidates.sort((a, b) => b.hp - a.hp || b.y - a.y);
    } else if (this.#targetMode === 'lowest') {
      candidates.sort((a, b) => a.hp - b.hp || b.y - a.y);
    } else {
      // nearest：优先最靠近防线/炮台
      candidates.sort((a, b) => distSq(a.x, a.y, t.x, t.y) - distSq(b.x, b.y, t.x, t.y));
    }
    return candidates.slice(0, count);
  }

  #updateMainWeapon(dt) {
    const t = this.#turretPos();
    const overdrive = this.#overdriveLeft > 0;
    const rateScale = overdrive ? 1.85 : 1;

    // 极光射线走连续光束模型（每帧维持锁定与三阶蓄热）
    if (this.#weaponId === 'laser') {
      this.#updateLaserWeapon(dt, overdrive);
      return;
    }

    this.#fireCooldown -= dt;
    if (this.#fireCooldown > 0) return;
    if (!this.#enemies.length && !this.#focusActive) return;

    const target = this.#pickTargets(1)[0] || null;
    const aimX = target ? target.x : this.#focusX;
    const aimY = target ? target.y : this.#focusY;
    const baseAngle = Math.atan2(aimY - t.y, aimX - t.x);
    this.#turretAngle = baseAngle;

    this.#fireCooldown = 1 / Math.max(0.2, this.#stats.fireRate * rateScale);
    this.#audio?.playShot?.(this.#weaponId);

    switch (this.#weaponId) {
      case 'bow':
        this.#fireBow(baseAngle, overdrive);
        break;
      case 'wave':
        this.#fireWave(baseAngle, overdrive);
        break;
      case 'fireball':
        this.#fireFireball(baseAngle, target, overdrive);
        break;
      case 'arc':
        this.#fireArc(target, overdrive);
        break;
      case 'blade':
        this.#fireBlade(baseAngle, target, overdrive);
        break;
      default:
        break;
    }
  }

  #fireBow(baseAngle, overdrive) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 3 : 0);
    const spread = Math.min(0.75, (count - 1) * 0.11);
    const bounce = this.#stats.bounce + (overdrive ? 2 : 0);
    const speed = 780 * (overdrive ? 1.12 : 1);

    for (let i = 0; i < count; i += 1) {
      const offset = count === 1 ? 0 : -spread / 2 + (spread * i) / (count - 1);
      const angle = baseAngle + offset;
      this.#projectiles.push({
        kind: 'arrow',
        x: t.x + Math.cos(angle) * 20,
        y: t.y + Math.sin(angle) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: this.#stats.awakened ? 7 : 5,
        damage: this.#stats.damage,
        pierceLeft: this.#stats.pierce + (overdrive ? 2 : 0),
        pierceCount: 0,
        bouncesLeft: bounce,
        hitIds: new Set(),
        overdrive,
        life: 2.6,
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
        forks: [],
        tier: 1,
      });
    }
    if (this.#beams.length > beamCount) this.#beams.length = beamCount;

    const usedIds = new Set();
    for (let i = 0; i < this.#beams.length; i += 1) {
      const beam = this.#beams[i];
      let target = this.#enemies.find((e) => e.id === beam.targetId) || null;
      if (this.#focusActive && i === 0) {
        target = this.#pickTargets(1)[0] || null;
      } else if (!target || usedIds.has(target.id)) {
        target = this.#pickTargets(1, usedIds)[0] || this.#pickTargets(1)[0] || null;
      }

      if (!target) {
        beam.targetId = null;
        beam.forks = [];
        beam.grace = Math.max(0, beam.grace - dt);
        if (beam.grace <= 0) beam.heatTime = Math.max(0, beam.heatTime - dt * 1.8);
        continue;
      }

      usedIds.add(target.id);
      beam.targetId = target.id;
      beam.grace = 0.45;
      beam.endX = target.x;
      beam.endY = target.y;
      if (i === 0) {
        this.#turretAngle = Math.atan2(target.y - t.y, target.x - t.x);
      }

      beam.heatTime = overdrive ? 4.5 : Math.min(4.5, beam.heatTime + dt);
      const heatProgress = clamp(beam.heatTime / 3.6, 0, 1);
      const heatMult = 1 + (this.#stats.maxHeat - 1) * heatProgress;
      beam.tier = overdrive || beam.heatTime >= 2.8 ? 3 : beam.heatTime >= 1.2 ? 2 : 1;

      const tickInterval = 1 / Math.max(2, this.#stats.fireRate * (overdrive ? 1.85 : 1));
      beam.tickCd -= dt;

      // 棱镜副激光计算
      const forkCount = this.#stats.prismForks + (overdrive ? 2 : 0);
      const forkTargets = [];
      if (forkCount > 0) {
        const nearby = this.#enemies
          .filter((e) => e.id !== target.id && distSq(e.x, e.y, target.x, target.y) <= 175 * 175)
          .sort((a, b) => distSq(a.x, a.y, target.x, target.y) - distSq(b.x, b.y, target.x, target.y))
          .slice(0, forkCount);
        for (const nb of nearby) {
          forkTargets.push(nb);
        }
      }
      beam.forks = forkTargets.map((nb) => ({ x: nb.x, y: nb.y }));

      if (beam.tickCd <= 0) {
        beam.tickCd = tickInterval;
        this.#audio?.playShot?.('laser');
        const hitDmg = this.#stats.damage * heatMult;

        if (overdrive) {
          // 过载超新星：光束直穿屏幕顶边，沿线所有敌人都受高额伤！
          const ang = Math.atan2(target.y - t.y, target.x - t.x);
          const farX = t.x + Math.cos(ang) * Math.hypot(this.#w, this.#h);
          const farY = t.y + Math.sin(ang) * Math.hypot(this.#w, this.#h);
          beam.endX = farX;
          beam.endY = farY;
          for (const enemy of [...this.#enemies]) {
            if (pointToSegDistSq(enemy.x, enemy.y, t.x, t.y, farX, farY) <= (enemy.radius + 14) ** 2) {
              this.#damageEnemy(enemy, hitDmg, { source: 'laser', chargeGain: 0.45 });
            }
          }
        } else {
          this.#damageEnemy(target, hitDmg, { source: 'laser', chargeGain: 0.65 });
        }

        for (const nb of forkTargets) {
          if (nb.hp > 0) {
            this.#damageEnemy(nb, hitDmg * 0.62, { source: 'laser', chargeGain: 0.28 });
          }
        }
      }
    }
  }

  #fireWave(baseAngle, overdrive) {
    const count = this.#stats.projectiles;
    const spread = Math.min(0.6, (count - 1) * 0.24);
    for (let i = 0; i < count; i += 1) {
      const offset = count === 1 ? 0 : -spread / 2 + (spread * i) / (count - 1);
      const ang = baseAngle + offset;
      this.#spawnShockwave(ang, overdrive, overdrive ? 1.15 : 1);
      if (this.#stats.waveAftershockLv > 0 || overdrive) {
        this.#aftershockQueue.push({
          delay: 0.24,
          angle: ang,
          isSakura: true,
          powerMult: 0.72 + this.#stats.waveAftershockLv * 0.14,
        });
      }
    }
  }

  #spawnShockwave(angle, isSakura, powerMult = 1) {
    const t = this.#turretPos();
    const halfArc = ((this.#stats.waveWidth + (isSakura ? 14 : 0)) * Math.PI) / 180 / 2;
    this.#waves.push({
      x: t.x,
      y: t.y,
      angle,
      halfArc: Math.min(Math.PI, halfArc),
      radius: 26,
      maxRadius: this.#stats.waveRange,
      speed: 520,
      damage: Math.round(this.#stats.damage * powerMult),
      knockback: this.#stats.knockback * powerMult,
      isSakura,
      hitIds: new Set(),
      spawnedVortex: false,
    });
  }

  #fireFireball(baseAngle, target, overdrive) {
    const t = this.#turretPos();
    const count = this.#stats.projectiles + (overdrive ? 2 : 0);
    const spread = Math.min(0.65, (count - 1) * 0.16);
    for (let i = 0; i < count; i += 1) {
      const offset = count === 1 ? 0 : -spread / 2 + (spread * i) / (count - 1);
      const ang = baseAngle + offset;
      const speed = 520 * (overdrive ? 1.15 : 1);
      this.#projectiles.push({
        kind: 'fireball',
        x: t.x + Math.cos(ang) * 20,
        y: t.y + Math.sin(ang) * 20,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        radius: this.#stats.awakened ? 12 : 9.5,
        damage: this.#stats.damage,
        blastRadius: this.#stats.blastRadius,
        clusterCount: this.#stats.clusterCount + (overdrive ? 3 : 0),
        isSub: false,
        targetY: target ? target.y : this.#focusY,
        life: 2.2,
      });
    }
  }

  #fireArc(primary, overdrive) {
    if (!primary) return;
    const t = this.#turretPos();
    const casts = this.#stats.projectiles;
    for (let c = 0; c < casts; c += 1) {
      const startTarget = c === 0 ? primary : this.#pickTargets(casts)[c] || primary;
      const jumps = this.#stats.chainCount + (overdrive ? 4 : 0);
      this.#castChainLightning(t.x, t.y - 12, startTarget, jumps, this.#stats.damage, overdrive);
    }

    // 过载雷暴星网：同步引爆全场感电目标
    if (overdrive) {
      const shocked = this.#enemies.filter((e) => e.shockTimer > 0).slice(0, 8);
      for (const e of shocked) {
        this.#damageEnemy(e, this.#stats.damage * 0.55, { source: 'arc', chargeGain: 0 });
        this.#spawnBurst(e.x, e.y, this.#palette.accent, 5, 110);
      }
    }
  }

  #castChainLightning(startX, startY, firstTarget, maxJumps, baseDmg, overdrive) {
    const points = [{ x: startX, y: startY }];
    const visited = new Set();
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
        chargeGain: j === 0 ? 1.3 : 0.45,
      });

      if (this.#stats.arcCloudLv > 0 && (wasCrit || j === 2) && this.#clouds.length < 3 + this.#stats.arcCloudLv) {
        this.#clouds.push({
          x: current.x,
          y: current.y,
          radius: 74 + this.#stats.arcCloudLv * 12,
          life: 4.5,
          tickCd: 0.25,
          dps: Math.round(this.#stats.damage * (0.65 + this.#stats.arcCloudLv * 0.28)),
        });
      }

      prevX = current.x;
      prevY = current.y;
      curDmg *= this.#stats.awakened ? 0.96 : 0.9;

      // 寻找下一跳（支持超导折返！）
      let next = this.#enemies
        .filter((e) => e.hp > 0 && !visited.has(e.id) && distSq(e.x, e.y, prevX, prevY) <= 195 * 195)
        .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;

      if (!next && this.#stats.arcReboundLv > 0) {
        next = this.#enemies
          .filter((e) => e.hp > 0 && e.id !== current.id && distSq(e.x, e.y, prevX, prevY) <= 210 * 210)
          .sort((a, b) => distSq(a.x, a.y, prevX, prevY) - distSq(b.x, b.y, prevX, prevY))[0] || null;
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

  #fireBlade(baseAngle, target, overdrive) {
    const t = this.#turretPos();
    const count = this.#stats.bladeCount + (overdrive ? 2 : 0);
    const spread = Math.min(0.95, (count - 1) * 0.24);
    const maxDist = target
      ? clamp(Math.hypot(target.x - t.x, target.y - t.y) + 55, 180, this.#h - 105)
      : Math.min(380, this.#h - 120);

    for (let i = 0; i < count; i += 1) {
      const offset = count === 1 ? 0 : -spread / 2 + (spread * i) / (count - 1);
      const ang = baseAngle + offset;
      const curveSign = i % 2 === 0 ? 1 : -1;
      this.#blades.push({
        x: t.x,
        y: t.y - 12,
        vx: Math.cos(ang) * 560,
        vy: Math.sin(ang) * 560,
        curveSign,
        stage: 'out', // 'out' | 'hover' | 'return'
        traveled: 0,
        maxDist,
        hoverLeft: this.#stats.dwellTime,
        radius: this.#stats.bladeRadius * (overdrive ? 1.25 : 1),
        damage: Math.round(this.#stats.damage * (1 + this.#stats.bladeGiantLv * 0.34)),
        rot: 0,
        isPhantom: false,
        hitCds: new Map(),
      });
    }
  }

  /* ==================== 跨流派 Boss 遗物副武装 ==================== */
  #updateRelicModules(dt) {
    const t = this.#turretPos();

    // 1. 浮游棱镜副炮（左侧追踪最肉敌人）
    if (this.#stats.hasSubLaser) {
      const sx = t.x - 58;
      const sy = t.y + 4;
      const strongest = [...this.#enemies].sort((a, b) => b.hp - a.hp)[0] || null;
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
          this.#damageEnemy(strongest, this.#stats.damage * 0.42, { source: 'sub_laser', chargeGain: 0.25 });
        }
      } else {
        this.#subLaserBeam = null;
      }
    } else {
      this.#subLaserBeam = null;
    }

    // 2. 潮汐护卫环（周期击退防线近敌）
    if (this.#stats.hasSubWave && this.#enemies.length > 0) {
      this.#subWaveCooldown -= dt;
      if (this.#subWaveCooldown <= 0) {
        this.#subWaveCooldown = 2.4;
        this.#waves.push({
          x: t.x,
          y: t.y,
          angle: -Math.PI / 2,
          halfArc: Math.PI * 0.56,
          radius: 26,
          maxRadius: 270,
          speed: 440,
          damage: Math.round(this.#stats.damage * 0.95),
          knockback: 88,
          isSakura: true,
          hitIds: new Set(),
          spawnedVortex: true,
        });
      }
    }

    // 3. 雷暴浮游塔（右侧周期链式闪电）
    if (this.#stats.hasSubArc && this.#enemies.length > 0) {
      this.#subArcCooldown -= dt;
      if (this.#subArcCooldown <= 0) {
        this.#subArcCooldown = 1.65;
        const target = this.#pickTargets(1)[0];
        if (target) {
          this.#castChainLightning(t.x + 58, t.y + 4, target, 4, this.#stats.damage * 0.62, false);
        }
      }
    }

    // 4. 双翼星光浮游炮
    if (this.#stats.hasTwinDrones && this.#enemies.length > 0) {
      this.#twinDroneCooldown -= dt;
      if (this.#twinDroneCooldown <= 0) {
        this.#twinDroneCooldown = 0.44 / (this.#overdriveLeft > 0 ? 1.5 : 1);
        const target = this.#pickTargets(1)[0];
        if (target) {
          for (const side of [-1, 1]) {
            const dx = t.x + side * 42;
            const dy = t.y - 12;
            const ang = Math.atan2(target.y - dy, target.x - dx);
            this.#projectiles.push({
              kind: 'drone_bolt',
              x: dx,
              y: dy,
              vx: Math.cos(ang) * 700,
              vy: Math.sin(ang) * 700,
              radius: 4,
              damage: Math.round(this.#stats.damage * 0.46),
              pierceLeft: 0,
              pierceCount: 0,
              bouncesLeft: 0,
              hitIds: new Set(),
              life: 1.8,
            });
          }
        }
      }
    }

    // 5. 轨道护体星刃（blade_orbit 卡 + sub_blade 遗物）
    if (this.#stats.orbitBladeCount > 0) {
      this.#orbitAngle = (this.#orbitAngle + dt * 3.1) % TAU;
      for (const [eid, cd] of this.#orbitHitCooldowns.entries()) {
        if (cd - dt <= 0) this.#orbitHitCooldowns.delete(eid);
        else this.#orbitHitCooldowns.set(eid, cd - dt);
      }
      const n = this.#stats.orbitBladeCount;
      const orbitR = 98;
      for (let i = 0; i < n; i += 1) {
        const ang = this.#orbitAngle + (TAU * i) / n;
        const bx = t.x + Math.cos(ang) * orbitR;
        const by = t.y + Math.sin(ang) * orbitR * 0.72;
        for (const enemy of [...this.#enemies]) {
          if (this.#orbitHitCooldowns.has(enemy.id)) continue;
          if (distSq(bx, by, enemy.x, enemy.y) <= (enemy.radius + 17) ** 2) {
            this.#orbitHitCooldowns.set(enemy.id, 0.34);
            this.#damageEnemy(enemy, this.#stats.damage * 0.85, { source: 'blade', chargeGain: 0.5 });
            enemy.kbVy -= 42;
          }
        }
      }
    }
  }

  /* ==================== 实体物理更新 ==================== */
  #updateProjectiles(dt) {
    for (let i = this.#projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.#projectiles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;

      // 弹壁反射（星翎长弓专属爽点！）
      if (p.kind === 'arrow' && p.bouncesLeft > 0) {
        if (p.x < 10 && p.vx < 0) {
          p.x = 10;
          p.vx = -p.vx;
          p.bouncesLeft -= 1;
          p.hitIds.clear();
          this.#spawnBurst(p.x, p.y, this.#palette.primary, 5, 110);
        } else if (p.x > this.#w - 10 && p.vx > 0) {
          p.x = this.#w - 10;
          p.vx = -p.vx;
          p.bouncesLeft -= 1;
          p.hitIds.clear();
          this.#spawnBurst(p.x, p.y, this.#palette.primary, 5, 110);
        }
      }

      if (p.life <= 0 || p.x < -40 || p.x > this.#w + 40 || p.y < -40 || p.y > this.#h + 40) {
        this.#projectiles.splice(i, 1);
        continue;
      }

      // 弹道顺手扫中流星补给星
      if (p.kind === 'fireball' || p.kind === 'arrow') {
        this.#tryCollectMeteorAt(p.x, p.y, p.radius + 6);
      }

      let removed = false;
      for (const enemy of [...this.#enemies]) {
        if (enemy.hp <= 0) continue;
        if (p.hitIds?.has(enemy.id)) continue;
        if (distSq(p.x, p.y, enemy.x, enemy.y) > (p.radius + enemy.radius) ** 2) continue;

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
          chargeGain: p.kind === 'drone_bolt' ? 0.35 : 1.15,
        });

        if (p.kind === 'arrow' && wasCrit && this.#stats.bowBurstLv > 0) {
          const r = 56 + this.#stats.bowBurstLv * 14;
          this.#spawnBurst(enemy.x, enemy.y, this.#palette.primary, 10, 145);
          for (const nb of [...this.#enemies]) {
            if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
              this.#damageEnemy(nb, p.damage * (0.45 + this.#stats.bowBurstLv * 0.2), {
                source: 'bow_burst',
                chargeGain: 0.2,
              });
            }
          }
        }

        if (p.pierceLeft > 0) {
          p.pierceLeft -= 1;
          p.pierceCount += 1;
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
    this.#spawnBurst(p.x, p.y, this.#palette.warn, p.isSub ? 9 : 16, p.isSub ? 120 : 185);
    this.#spawnBurst(p.x, p.y, this.#palette.secondaryStrong, p.isSub ? 5 : 10, 140);
    if (!p.isSub && this.#stats.blastRadius >= 85) {
      this.#shake = Math.max(this.#shake, 3.2);
    }

    const rSq = p.blastRadius * p.blastRadius;
    for (const enemy of [...this.#enemies]) {
      if (enemy.hp <= 0) continue;
      if (distSq(p.x, p.y, enemy.x, enemy.y) <= (p.blastRadius + enemy.radius) ** 2) {
        const distFactor = distSq(p.x, p.y, enemy.x, enemy.y) <= rSq * 0.36 ? 1.0 : 0.8;
        enemy.burnTimer = Math.max(enemy.burnTimer, 3.2);
        enemy.burnDps = Math.max(enemy.burnDps, this.#stats.burnDps);
        this.#damageEnemy(enemy, p.damage * distFactor, {
          source: 'fireball',
          chargeGain: p.isSub ? 0.3 : 0.85,
        });
      }
    }

    // 留下绯樱灼热焦土区
    if (!p.isSub && this.#zones.length < 14) {
      this.#zones.push({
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

    // 子母烟花弹分裂
    if (!p.isSub && p.clusterCount > 0) {
      for (let k = 0; k < p.clusterCount; k += 1) {
        const ang = (TAU * k) / p.clusterCount + randRange(-0.25, 0.25);
        const speed = randRange(180, 260);
        this.#projectiles.push({
          kind: 'fireball',
          x: p.x,
          y: p.y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          radius: 6,
          damage: Math.round(p.damage * 0.56),
          blastRadius: Math.round(p.blastRadius * 0.66),
          clusterCount: 0,
          isSub: true,
          life: 0.42,
        });
      }
    }
  }

  #updateShockwaves(dt) {
    for (let i = this.#waves.length - 1; i >= 0; i -= 1) {
      const wv = this.#waves[i];
      wv.radius += wv.speed * dt;
      if (wv.radius >= wv.maxRadius) {
        if (!wv.spawnedVortex && this.#stats.waveVortexLv > 0) {
          wv.spawnedVortex = true;
          const vx = clamp(wv.x + Math.cos(wv.angle) * Math.min(wv.maxRadius * 0.72, 260), 48, this.#w - 48);
          const vy = clamp(wv.y + Math.sin(wv.angle) * Math.min(wv.maxRadius * 0.72, 260), 68, this.#shieldLineY() - 56);
          this.#zones.push({
            kind: 'vortex',
            x: vx,
            y: vy,
            radius: 76 + this.#stats.waveVortexLv * 14,
            life: 2.2 + this.#stats.waveVortexLv * 0.5,
            maxLife: 2.2 + this.#stats.waveVortexLv * 0.5,
            tickCd: 0.35,
            dps: Math.round(this.#stats.damage * 0.35),
          });
        }
        this.#waves.splice(i, 1);
        continue;
      }

      for (const enemy of [...this.#enemies]) {
        if (enemy.hp <= 0 || wv.hitIds.has(enemy.id)) continue;
        const dx = enemy.x - wv.x;
        const dy = enemy.y - wv.y;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dist - wv.radius) > enemy.radius + 16) continue;

        let diff = Math.atan2(dy, dx) - wv.angle;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        if (Math.abs(diff) > wv.halfArc) continue;

        wv.hitIds.add(enemy.id);
        this.#damageEnemy(enemy, wv.damage, { source: 'wave', chargeGain: 0.8 });
        // 真实击退冲量（Boss 抗性较高但依然轻微后退）
        const resist = enemy.isBoss ? 0.16 : enemy.kind === 'armored' ? 0.55 : 1.0;
        const push = wv.knockback * resist * 2.2;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        enemy.kbVx += nx * push;
        enemy.kbVy += ny * push;
        enemy.slowTimer = Math.max(enemy.slowTimer, 1.4);
        enemy.slowRatio = Math.max(enemy.slowRatio, 0.25);
      }
    }
  }

  #updateZones(dt) {
    for (let i = this.#zones.length - 1; i >= 0; i -= 1) {
      const z = this.#zones[i];
      z.life -= dt;
      if (z.life <= 0) {
        this.#zones.splice(i, 1);
        continue;
      }

      if (z.kind === 'vortex') {
        for (const enemy of this.#enemies) {
          const dx = z.x - enemy.x;
          const dy = z.y - enemy.y;
          const d = Math.hypot(dx, dy);
          if (d > 4 && d <= z.radius + enemy.radius) {
            const pull = (enemy.isBoss ? 14 : 68) * dt;
            enemy.x += (dx / d) * pull;
            enemy.y += (dy / d) * pull;
            enemy.slowTimer = Math.max(enemy.slowTimer, 0.4);
            enemy.slowRatio = Math.max(enemy.slowRatio, 0.35);
          }
        }
      }

      z.tickCd -= dt;
      if (z.tickCd <= 0) {
        z.tickCd = 0.35;
        for (const enemy of [...this.#enemies]) {
          if (enemy.hp <= 0) continue;
          if (distSq(z.x, z.y, enemy.x, enemy.y) <= (z.radius + enemy.radius) ** 2) {
            if (z.kind === 'scorch') {
              enemy.burnTimer = Math.max(enemy.burnTimer, 2.2);
              enemy.burnDps = Math.max(enemy.burnDps, z.dps);
            }
            this.#damageEnemy(enemy, z.dps * 0.45, { source: z.kind, chargeGain: 0.15 });
          }
        }
      }
    }
  }

  #updateClouds(dt) {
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
        const targets = this.#enemies
          .filter((e) => e.hp > 0 && distSq(cl.x, cl.y, e.x, e.y) <= cl.radius * cl.radius)
          .slice(0, 2);
        for (const e of targets) {
          e.shockTimer = Math.max(e.shockTimer, 3.0);
          this.#damageEnemy(e, cl.dps, { source: 'arc_cloud', chargeGain: 0.3 });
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
    for (let i = this.#blades.length - 1; i >= 0; i -= 1) {
      const b = this.#blades[i];
      b.rot += dt * (b.stage === 'hover' ? 24 : 15);
      for (const [eid, cd] of b.hitCds.entries()) {
        if (cd - dt <= 0) b.hitCds.delete(eid);
        else b.hitCds.set(eid, cd - dt);
      }

      if (b.stage === 'out') {
        const step = Math.hypot(b.vx * dt, b.vy * dt);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        // 轻微外弧漂移
        b.vx += b.curveSign * 85 * dt;
        b.traveled += step;
        if (b.traveled >= b.maxDist || b.y < 36 || b.x < 18 || b.x > this.#w - 18) {
          b.stage = b.hoverLeft > 0.05 ? 'hover' : 'return';
          if (b.stage === 'return') this.#maybeSplitBlade(b);
        }
      } else if (b.stage === 'hover') {
        b.hoverLeft -= dt;
        if (b.hoverLeft <= 0) {
          b.stage = 'return';
          this.#maybeSplitBlade(b);
        }
      } else {
        const dx = t.x - b.x;
        const dy = t.y - 12 - b.y;
        const d = Math.hypot(dx, dy);
        if (d < 24) {
          this.#blades.splice(i, 1);
          continue;
        }
        const speed = 640;
        b.x += (dx / d) * speed * dt;
        b.y += (dy / d) * speed * dt;
      }

      for (const enemy of [...this.#enemies]) {
        if (enemy.hp <= 0 || b.hitCds.has(enemy.id)) continue;
        if (distSq(b.x, b.y, enemy.x, enemy.y) <= (b.radius + enemy.radius) ** 2) {
          b.hitCds.set(enemy.id, b.stage === 'hover' ? 0.19 : 0.28);
          const forceCrit = b.stage === 'return' && this.#stats.bladeGiantLv > 0;
          this.#damageEnemy(enemy, b.damage * (b.isPhantom ? 0.65 : 1), {
            source: 'blade',
            chargeGain: 0.75,
            forceCrit,
          });
        }
      }
    }
  }

  #maybeSplitBlade(blade) {
    if (blade.isPhantom || this.#stats.bladeSplitLv <= 0 || this.#blades.length >= 26) return;
    this.#blades.push({
      ...blade,
      x: blade.x + blade.curveSign * 26,
      stage: 'return',
      isPhantom: true,
      radius: blade.radius * 0.82,
      hitCds: new Map(),
    });
  }

  #updateEnemies(dt) {
    const shieldY = this.#shieldLineY();
    const cryoTopY = this.#h * 0.62;

    for (let i = this.#enemies.length - 1; i >= 0; i -= 1) {
      const e = this.#enemies[i];
      if (e.hp <= 0) {
        this.#enemies.splice(i, 1);
        continue;
      }
      e.rot += dt * (e.isBoss ? 0.7 : 1.5);
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
      if (e.dominoCd > 0) e.dominoCd = Math.max(0, e.dominoCd - dt);
      if (e.shockTimer > 0) e.shockTimer = Math.max(0, e.shockTimer - dt);
      if (e.slowTimer > 0) {
        e.slowTimer = Math.max(0, e.slowTimer - dt);
        if (e.slowTimer === 0) e.slowRatio = 0;
      }

      // 持续灼烧跳伤
      if (e.burnTimer > 0) {
        e.burnTimer = Math.max(0, e.burnTimer - dt);
        e.burnTick -= dt;
        if (e.burnTick <= 0) {
          e.burnTick = 0.45;
          this.#damageEnemy(e, e.burnDps * 0.45, { source: 'burn', chargeGain: 0.1 });
          if (e.hp <= 0) {
            this.#enemies.splice(i, 1);
            continue;
          }
        }
      }

      // 计算移速（含寒霜卡 & 零度星域力场）
      let slow = e.slowRatio;
      if (this.#stats.hasCryoField && e.y >= cryoTopY) {
        slow = Math.max(slow, 0.38);
      }
      const effSpeed = e.speed * (1 - clamp(slow, 0, 0.68));

      // 击退物理 + 多米诺台球碰撞！
      const kbSpeed = Math.hypot(e.kbVx, e.kbVy);
      if (kbSpeed > 1) {
        e.x += e.kbVx * dt;
        e.y += e.kbVy * dt;
        e.kbVx *= Math.exp(-5.4 * dt);
        e.kbVy *= Math.exp(-5.4 * dt);

        if (kbSpeed > 55 && e.dominoCd <= 0) {
          for (const other of this.#enemies) {
            if (other.id === e.id || other.hp <= 0) continue;
            const minD = e.radius + other.radius + 2;
            if (distSq(e.x, e.y, other.x, other.y) <= minD * minD) {
              e.dominoCd = 0.22;
              const colDmg = Math.round(this.#stats.damage * 0.45 * this.#stats.dominoMult);
              this.#damageEnemy(other, colDmg, { source: 'domino', chargeGain: 0.35 });
              this.#damageEnemy(e, colDmg * 0.5, { source: 'domino', chargeGain: 0.15 });
              other.kbVx += e.kbVx * 0.58;
              other.kbVy += e.kbVy * 0.58;
              this.#spawnBurst((e.x + other.x) * 0.5, (e.y + other.y) * 0.5, this.#palette.primary, 5, 110);
              break;
            }
          }
        }
      }

      e.y += effSpeed * dt;
      e.x += Math.sin(this.#time * (e.isBoss ? 1.1 : 2.2) + e.swayPhase) * e.swayAmp * dt;
      e.x = clamp(e.x, e.radius + 10, this.#w - e.radius - 10);
      e.y = Math.max(-40, e.y);

      // 接触底部防线护盾
      if (e.y + e.radius >= shieldY) {
        if (e.isBoss) {
          e.y = shieldY - e.radius - 2;
          e.bossSlamCd -= dt;
          if (e.bossSlamCd <= 0) {
            e.bossSlamCd = 2.0;
            this.#damageShield(e.shieldDmg, e.x, shieldY);
          }
        } else {
          this.#damageShield(e.shieldDmg, e.x, shieldY);
          this.#spawnBurst(e.x, shieldY, this.#palette.danger, 12, 160);
          this.#enemies.splice(i, 1);
        }
      }
    }
  }

  #damageShield(amount, x, y) {
    this.#shield = Math.max(0, this.#shield - amount);
    this.#shieldFlash = 1;
    this.#shake = Math.max(this.#shake, 6.5);
    this.#audio?.playHitShield?.();
    this.#spawnFloater(x, y - 8, `-${amount}`, this.#palette.danger, true);

    if (this.#shield <= 0 && this.#phase !== 'gameover') {
      this.#phase = 'gameover';
      this.#focusActive = false;
      this.#beams = [];
      this.#subLaserBeam = null;
      this.#emitUiSnapshot(true);
      this.#emitHubState();
      this.#callbacks.onGameOver?.(this.getHubState());
    }
  }

  #damageEnemy(enemy, rawAmount, opts = {}) {
    if (!enemy || enemy.hp <= 0) return false;
    const overdrive = this.#overdriveLeft > 0;

    let dmg = rawAmount;
    if (enemy.shockTimer > 0) {
      dmg *= 1 + this.#stats.shockAmp;
    }
    if (this.#stats.executeBonus > 0 && enemy.hp / enemy.maxHp <= 0.45) {
      dmg *= 1 + this.#stats.executeBonus;
    }
    if (this.#stats.bossBonus > 0 && (enemy.isElite || enemy.isBoss)) {
      dmg *= 1 + this.#stats.bossBonus;
    }

    const critRate = this.#stats.critChance + (overdrive ? 0.2 : 0);
    const isCrit = Boolean(opts.forceCrit) || Math.random() < critRate;
    if (isCrit) {
      dmg *= this.#stats.critMult;
    }

    const finalDmg = Math.max(1, Math.round(dmg));
    enemy.hp -= finalDmg;
    enemy.hitFlash = 1;

    if (this.#stats.slowFactor > 0) {
      enemy.slowTimer = Math.max(enemy.slowTimer, 1.5);
      enemy.slowRatio = Math.max(enemy.slowRatio, this.#stats.slowFactor);
    }

    if (opts.chargeGain) {
      this.#addOverdriveCharge(opts.chargeGain + (isCrit ? this.#stats.critChargeBonus : 0));
    }

    // 轻量飘字（暴击暖金大字，普通柔和白字，避免激光每帧堆满屏幕）
    if (isCrit || opts.source !== 'laser' || Math.random() < 0.35) {
      const color = isCrit
        ? this.#palette.highlight
        : opts.source === 'burn' || opts.source === 'scorch'
          ? this.#palette.secondary
          : this.#palette.inkInverse;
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

    if (this.#stats.vampPer12Kills > 0) {
      this.#vampCounter += 1;
      if (this.#vampCounter >= 12) {
        this.#vampCounter = 0;
        this.#shield = Math.min(this.#stats.maxShield, this.#shield + this.#stats.vampPer12Kills);
      }
    }

    this.#audio?.playKill?.(enemy.isBoss);
    const deathColor = enemy.isBoss
      ? this.#palette.highlight
      : enemy.kind === 'armored'
        ? this.#palette.accent
        : enemy.kind === 'splitter'
          ? this.#palette.secondaryStrong
          : this.#palette.primary;
    this.#spawnBurst(enemy.x, enemy.y, deathColor, enemy.isBoss ? 36 : 12, enemy.isBoss ? 260 : 155);

    if (enemy.isBoss) {
      this.#bossDefeatedThisWave = true;
      this.#shake = 9;
    }

    // 分裂花瓣怪裂出 2 只小星灵
    if (enemy.kind === 'splitter') {
      for (const offset of [-18, 18]) {
        this.#spawnEnemy('mini', {
          x: clamp(enemy.x + offset, 20, this.#w - 20),
          y: enemy.y,
        });
      }
    }

    // 绯樱火球连环尸爆（递归深度封顶 4，爽而不死循环！）
    if (enemy.burnTimer > 0 && this.#stats.corpseBlastLv > 0 && chainDepth < 4) {
      const r = 68 + this.#stats.corpseBlastLv * 14;
      this.#spawnBurst(enemy.x, enemy.y, this.#palette.secondaryStrong, 12, 165);
      for (const nb of [...this.#enemies]) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
          nb.burnTimer = Math.max(nb.burnTimer, 2.5);
          nb.burnDps = Math.max(nb.burnDps, this.#stats.burnDps);
          this.#damageEnemy(nb, this.#stats.damage * (0.75 + this.#stats.corpseBlastLv * 0.22), {
            source: 'corpse',
            chargeGain: 0.2,
            chainDepth: chainDepth + 1,
          });
        }
      }
    }

    // 极光过热殉爆
    if (source === 'laser' && this.#stats.laserDetonateLv > 0 && chainDepth < 3) {
      const r = 66 + this.#stats.laserDetonateLv * 14;
      this.#spawnBurst(enemy.x, enemy.y, this.#palette.glow, 11, 155);
      for (const nb of [...this.#enemies]) {
        if (nb.id !== enemy.id && nb.hp > 0 && distSq(nb.x, nb.y, enemy.x, enemy.y) <= r * r) {
          this.#damageEnemy(nb, this.#stats.damage * (1.4 + this.#stats.laserDetonateLv * 0.55), {
            source: 'laser_boom',
            chargeGain: 0.25,
            chainDepth: chainDepth + 1,
          });
        }
      }
    }

    // 感电目标死亡溅射电弧
    if (enemy.shockTimer > 0 && this.#stats.arcShockBurstLv > 0 && chainDepth < 3) {
      const nearby = this.#enemies
        .filter((e) => e.id !== enemy.id && e.hp > 0 && distSq(e.x, e.y, enemy.x, enemy.y) <= 135 * 135)
        .slice(0, 2);
      for (const nb of nearby) {
        this.#damageEnemy(nb, this.#stats.damage * 0.65, {
          source: 'arc_burst',
          chargeGain: 0.2,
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
      const life = randRange(0.24, 0.54);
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

  #spawnFloater(x, y, text, color, big) {
    if (this.#floaters.length >= MAX_FLOATERS) this.#floaters.shift();
    this.#floaters.push({
      x,
      y,
      vy: big ? 44 : 32,
      text,
      color,
      big,
      life: big ? 0.72 : 0.52,
      maxLife: big ? 0.72 : 0.52,
    });
  }

  /* ==================== 高清暗夜星幕 Canvas 2D 渲染 ==================== */
  #draw() {
    const ctx = this.#ctx;
    if (!ctx) return;
    const p = this.#palette;
    const w = this.#w;
    const h = this.#h;

    ctx.save();
    ctx.scale(this.#dpr, this.#dpr);

    if (this.#shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.#shake, (Math.random() - 0.5) * this.#shake);
    }

    // 1. 暗夜星幕底色 + 柔和蓝粉极光晕
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, p.bgBottom);
    bgGrad.addColorStop(0.55, p.bgTop);
    bgGrad.addColorStop(1, p.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 极光柔晕
    const aura = ctx.createRadialGradient(w * 0.5, h - 50, 20, w * 0.5, h - 50, Math.max(w, h) * 0.65);
    if (this.#overdriveLeft > 0) {
      aura.addColorStop(0, `${p.secondaryStrong}42`);
      aura.addColorStop(0.45, `${p.accent}1c`);
      aura.addColorStop(1, 'transparent');
    } else {
      aura.addColorStop(0, `${p.primary}24`);
      aura.addColorStop(0.5, `${p.secondary}10`);
      aura.addColorStop(1, 'transparent');
    }
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);

    // 闪烁星点
    for (const s of this.#stars) {
      const a = 0.24 + 0.5 * (0.5 + 0.5 * Math.sin(this.#time * s.speed + s.phase));
      ctx.fillStyle = s.tint === 'sakura' ? p.glow : p.primary;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 2. 零度星域力场（Boss 遗物）
    if (this.#stats?.hasCryoField) {
      const cryoY = h * 0.62;
      const fGrad = ctx.createLinearGradient(0, cryoY, 0, this.#shieldLineY());
      fGrad.addColorStop(0, 'transparent');
      fGrad.addColorStop(0.25, `${p.primary}18`);
      fGrad.addColorStop(1, `${p.primaryStrong}26`);
      ctx.fillStyle = fGrad;
      ctx.fillRect(0, cryoY, w, this.#shieldLineY() - cryoY);

      ctx.strokeStyle = `${p.primary}55`;
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, cryoY);
      ctx.lineTo(w, cryoY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. 底部弧形防线护盾线
    const shieldY = this.#shieldLineY();
    const shieldRatio = this.#stats ? clamp(this.#shield / this.#stats.maxShield, 0, 1) : 1;
    ctx.strokeStyle = this.#shieldFlash > 0.1
      ? p.danger
      : shieldRatio < 0.35
        ? p.warn
        : `${p.primary}88`;
    ctx.lineWidth = this.#shieldFlash > 0.1 ? 3 : 1.8;
    ctx.beginPath();
    ctx.moveTo(14, shieldY);
    ctx.quadraticCurveTo(w * 0.5, shieldY - 12, w - 14, shieldY);
    ctx.stroke();

    // 4. 焦土与重力涡旋区域
    for (const z of this.#zones) {
      const alpha = clamp(z.life / Math.min(0.8, z.maxLife), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha * 0.72;
      const g = ctx.createRadialGradient(z.x, z.y, 4, z.x, z.y, z.radius);
      if (z.kind === 'scorch') {
        g.addColorStop(0, `${p.warn}88`);
        g.addColorStop(0.55, `${p.secondaryStrong}44`);
        g.addColorStop(1, 'transparent');
      } else {
        g.addColorStop(0, `${p.accent}80`);
        g.addColorStop(0.6, `${p.primary}38`);
        g.addColorStop(1, 'transparent');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius, 0, TAU);
      ctx.fill();
      if (z.kind === 'vortex') {
        ctx.strokeStyle = `${p.primary}aa`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.radius * 0.65, this.#time * 4, this.#time * 4 + Math.PI * 1.3);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. 冲击波扩散新月环
    for (const wv of this.#waves) {
      const progress = wv.radius / wv.maxRadius;
      const alpha = clamp(1 - progress * 0.85, 0.1, 0.92);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = wv.isSakura ? p.secondaryStrong : p.primary;
      ctx.lineWidth = wv.isSakura ? 7 : 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.radius, wv.angle - wv.halfArc, wv.angle + wv.halfArc);
      ctx.stroke();

      ctx.strokeStyle = p.white;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wv.radius, wv.angle - wv.halfArc, wv.angle + wv.halfArc);
      ctx.stroke();
      ctx.restore();
    }

    // 6. 极光主光束 + 棱镜副光束 + 浮游棱镜副炮
    this.#drawBeams(ctx, p);

    // 7. 闪电折线 & 雷云
    for (const cl of this.#clouds) {
      ctx.save();
      ctx.globalAlpha = clamp(cl.life, 0, 1) * 0.85;
      const g = ctx.createRadialGradient(cl.x, cl.y, 4, cl.x, cl.y, cl.radius * 0.65);
      g.addColorStop(0, `${p.accent}aa`);
      g.addColorStop(0.6, `${p.primary}44`);
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cl.x, cl.y, cl.radius * 0.65, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    for (const arc of this.#arcEffects) {
      const alpha = clamp(arc.life / arc.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = arc.color;
      ctx.lineWidth = arc.width + 2;
      ctx.lineJoin = 'round';
      this.#strokeJaggedPolyline(ctx, arc.points);
      ctx.strokeStyle = p.white;
      ctx.lineWidth = Math.max(1, arc.width * 0.55);
      this.#strokeJaggedPolyline(ctx, arc.points);
      ctx.restore();
    }

    // 8. 弹道（箭矢 / 火球 / 浮游炮弹）
    for (const pr of this.#projectiles) {
      const ang = Math.atan2(pr.vy, pr.vx);
      ctx.save();
      ctx.translate(pr.x, pr.y);
      ctx.rotate(ang);
      if (pr.kind === 'arrow') {
        const len = pr.overdrive ? 24 : 19;
        const grad = ctx.createLinearGradient(-len, 0, 6, 0);
        grad.addColorStop(0, 'transparent');
        grad.addColorStop(0.55, pr.overdrive ? p.secondary : p.primary);
        grad.addColorStop(1, p.white);
        ctx.strokeStyle = grad;
        ctx.lineWidth = pr.overdrive ? 3.4 : 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-len, 0);
        ctx.lineTo(6, 0);
        ctx.stroke();
      } else if (pr.kind === 'fireball') {
        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, pr.radius * 1.7);
        g.addColorStop(0, p.highlight);
        g.addColorStop(0.45, p.warn);
        g.addColorStop(0.85, `${p.secondaryStrong}88`);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, pr.radius * 1.7, 0, TAU);
        ctx.fill();
      } else {
        ctx.fillStyle = p.primary;
        ctx.beginPath();
        ctx.arc(0, 0, pr.radius, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    // 9. 回旋星刃 & 轨道护体星刃
    for (const b of this.#blades) {
      this.#drawStarBlade(ctx, b.x, b.y, b.radius, b.rot, b.isPhantom ? p.primary : p.secondaryStrong, p.white);
    }
    if (this.#stats?.orbitBladeCount > 0) {
      const t = this.#turretPos();
      const n = this.#stats.orbitBladeCount;
      for (let i = 0; i < n; i += 1) {
        const ang = this.#orbitAngle + (TAU * i) / n;
        const bx = t.x + Math.cos(ang) * 98;
        const by = t.y + Math.sin(ang) * 98 * 0.72;
        this.#drawStarBlade(ctx, bx, by, 13, -this.#time * 14, p.secondary, p.white);
      }
    }

    // 10. 敌人 & Boss
    let activeBoss = null;
    for (const e of this.#enemies) {
      if (e.isBoss) activeBoss = e;
      this.#drawEnemy(ctx, e, p);
    }

    // 11. 可点击流星补给星 ✦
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
      ctx.fillStyle = p.highlight;
      ctx.shadowColor = p.warn;
      ctx.shadowBlur = 14;
      this.#drawFourPointStar(ctx, 11);
      ctx.restore();
    }

    // 12. 底部星轨炮台（随构筑与遗物进化外观！）
    this.#drawTurret(ctx, p);

    // 13. 粒子 & 飘字
    for (const pt of this.#particles) {
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.#floaters) {
      ctx.globalAlpha = clamp(f.life / f.maxLife, 0, 1);
      ctx.font = f.big ? '700 14px var(--yk-font-mono), monospace' : '600 11.5px var(--yk-font-mono), monospace';
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // 14. 手动星标集火准星
    if (this.#focusActive) {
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

    // 15. 过载樱金边缘呼吸光框
    if (this.#overdriveLeft > 0) {
      const pulse = 0.35 + 0.25 * Math.sin(this.#time * 10);
      ctx.strokeStyle = p.secondaryStrong;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.globalAlpha = 1;
    }

    // 16. 顶部 Boss 血条与波次横幅
    if (activeBoss) {
      this.#drawBossBar(ctx, activeBoss, p);
    }
    if (this.#waveBannerTimer > 0 && this.#waveBannerText) {
      this.#drawWaveBanner(ctx, p);
    }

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
      ctx.strokeStyle = `${outerColor}77`;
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

      for (const fk of beam.forks) {
        ctx.strokeStyle = `${p.secondary}aa`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(beam.endX, beam.endY);
        ctx.lineTo(fk.x, fk.y);
        ctx.stroke();

        ctx.strokeStyle = p.white;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(beam.endX, beam.endY);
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
      const rad = k % 2 === 0 ? r : r * 0.36;
      const a = (k * Math.PI) / 4;
      if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, TAU);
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

  #drawEnemy(ctx, e, p) {
    ctx.save();
    ctx.translate(e.x, e.y);

    // 感电/灼烧外环提示
    if (e.shockTimer > 0) {
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 4, 0, TAU);
      ctx.stroke();
    }
    if (e.burnTimer > 0) {
      ctx.strokeStyle = p.warn;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 2.5, 0, TAU);
      ctx.stroke();
    }

    ctx.rotate(e.rot);
    const fill = e.hitFlash > 0.2
      ? p.white
      : e.isBoss
        ? p.secondaryStrong
        : e.kind === 'armored'
          ? p.accent
          : e.kind === 'dart'
            ? p.warn
            : e.kind === 'splitter'
              ? p.secondary
              : e.kind === 'mini'
                ? p.glow
                : p.primary;

    ctx.fillStyle = fill;
    ctx.strokeStyle = p.white;
    ctx.lineWidth = e.isBoss ? 2.4 : 1.3;

    if (e.isBoss) {
      // 多环星渊巨兽
      ctx.beginPath();
      for (let k = 0; k < 8; k += 1) {
        const a = (k * TAU) / 8;
        const r = k % 2 === 0 ? e.radius : e.radius * 0.78;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.rotate(-e.rot * 2.2);
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.52, 0, Math.PI * 1.45);
      ctx.stroke();
    } else if (e.kind === 'dart') {
      ctx.beginPath();
      ctx.moveTo(0, e.radius);
      ctx.lineTo(-e.radius * 0.85, -e.radius * 0.85);
      ctx.lineTo(e.radius * 0.85, -e.radius * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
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
    } else if (e.kind === 'splitter') {
      ctx.beginPath();
      for (let k = 0; k < 10; k += 1) {
        const a = (k * TAU) / 10;
        const r = k % 2 === 0 ? e.radius : e.radius * 0.56;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -e.radius);
      ctx.lineTo(e.radius * 0.9, 0);
      ctx.lineTo(0, e.radius);
      ctx.lineTo(-e.radius * 0.9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // 非满血普通/精英小血条
    if (!e.isBoss && e.hp < e.maxHp) {
      const bw = e.radius * 2.1;
      const bx = e.x - bw * 0.5;
      const by = e.y - e.radius - 7;
      ctx.fillStyle = `${p.bgBottom}cc`;
      ctx.fillRect(bx, by, bw, 3.5);
      ctx.fillStyle = e.isElite ? p.secondaryStrong : p.primary;
      ctx.fillRect(bx, by, bw * clamp(e.hp / e.maxHp, 0, 1), 3.5);
    }
  }

  #drawTurret(ctx, p) {
    const t = this.#turretPos();
    const overdrive = this.#overdriveLeft > 0;
    const odRatio = overdrive
      ? clamp(this.#overdriveLeft / Math.max(0.1, this.#overdriveMax), 0, 1)
      : clamp(this.#overdriveCharge / 100, 0, 1);

    ctx.save();
    ctx.translate(t.x, t.y);

    // 底座过载能量环形槽
    ctx.strokeStyle = `${p.white}26`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = overdrive ? p.highlight : p.secondaryStrong;
    ctx.lineWidth = overdrive ? 5 : 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + TAU * odRatio);
    ctx.stroke();

    // 觉醒星环
    if (this.#stats?.awakened || overdrive) {
      ctx.save();
      ctx.rotate(this.#time * (overdrive ? 4.2 : 1.4));
      ctx.strokeStyle = overdrive ? `${p.glow}bb` : `${p.primary}77`;
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 副武装可视化节点（浮游棱镜 / 雷塔 / 双翼浮游炮）
    if (this.#stats?.hasSubLaser) {
      ctx.fillStyle = p.accent;
      ctx.beginPath();
      ctx.arc(-58, 4, 8, 0, TAU);
      ctx.fill();
    }
    if (this.#stats?.hasSubArc) {
      ctx.fillStyle = p.primary;
      ctx.beginPath();
      ctx.arc(58, 4, 8, 0, TAU);
      ctx.fill();
    }
    if (this.#stats?.hasTwinDrones) {
      for (const side of [-1, 1]) {
        ctx.fillStyle = p.secondary;
        ctx.beginPath();
        ctx.arc(side * 42, -12, 6, 0, TAU);
        ctx.fill();
      }
    }

    // 旋转炮管
    ctx.save();
    ctx.rotate(this.#turretAngle);
    ctx.fillStyle = overdrive ? p.highlight : p.primary;
    ctx.fillRect(4, -5, 22, 10);
    ctx.fillStyle = p.white;
    ctx.fillRect(18, -2.5, 10, 5);
    ctx.restore();

    // 炮台主核心
    const coreGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, 18);
    coreGrad.addColorStop(0, p.white);
    coreGrad.addColorStop(0.55, overdrive ? p.secondaryStrong : p.primaryStrong);
    coreGrad.addColorStop(1, p.bgBottom);
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = overdrive ? p.highlight : p.white;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.restore();
  }

  #drawBossBar(ctx, boss, p) {
    const bw = Math.min(360, this.#w - 64);
    const bx = (this.#w - bw) * 0.5;
    const by = 18;
    const ratio = clamp(boss.hp / boss.maxHp, 0, 1);

    ctx.save();
    ctx.fillStyle = `${p.bgBottom}d9`;
    ctx.strokeStyle = `${p.secondaryStrong}99`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx - 10, by - 6, bw + 20, 34, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = p.white;
    ctx.font = '700 11.5px var(--yk-font-serif), sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`BOSS · ${this.#bossName}`, bx, by);

    ctx.font = '700 11px var(--yk-font-mono), monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = p.glow;
    ctx.fillText(`${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`, bx + bw, by);

    ctx.fillStyle = `${p.white}22`;
    ctx.beginPath();
    ctx.roundRect(bx, by + 16, bw, 7, 4);
    ctx.fill();

    const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, p.secondaryStrong);
    grad.addColorStop(1, p.warn);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(bx, by + 16, bw * ratio, 7, 4);
    ctx.fill();
    ctx.restore();
  }

  #drawWaveBanner(ctx, p) {
    const alpha = clamp(Math.min(this.#waveBannerTimer * 2, 1), 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 13px var(--yk-font-serif), sans-serif';
    const textW = ctx.measureText(this.#waveBannerText).width;
    const pw = Math.min(this.#w - 32, textW + 34);
    const px = (this.#w - pw) * 0.5;
    const py = this.#isBossWave ? 62 : 20;

    ctx.fillStyle = `${p.bgBottom}d8`;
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
