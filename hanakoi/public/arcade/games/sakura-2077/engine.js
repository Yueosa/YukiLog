/**
 * 《夜樱 2077》纯原生 60fps 吸血鬼幸存者核心模拟引擎（Spatial Hash Grid + 6武器6超武 + 10分钟标准/无尽刷怪导演）。
 * - 零逐帧 GC 尖峰，空间哈希 O(N) 碰撞与软分离，220+ 同屏敌人稳定 60fps；
 * - 支持回旋月轮（去程/悬停锯切/回程折返）、夜樱祭坛守阵伏击、蝙蝠穿屏墙、分裂史莱姆、星蚀自爆怪与 Boss 二阶段狂暴；
 * - 支持键盘 WASD/方向键、鼠标按住拖拽、移动端浮动虚拟摇杆与樱闪冲刺。
 */

import { formatArcadeNumber } from '../../catalog.js';
import { ARCADE_2077_COPY } from '../../copy/arcade-2077.js';
import {
  EVOLVED_LEVEL,
  MAX_BASE_LEVEL,
  STARTER_WEAPON_IDS,
  WEAPONS_2077,
  computePlayerMods,
  findWeapon2077,
  getWeaponLevelSpec,
  resolveGoldenChest,
  rollLevelUpOptions,
} from './weapons.js';
import { SurvivorRenderer2077 } from './sprites.js';

const TAU = Math.PI * 2;
const CELL_SIZE = 96;
const MAX_ENEMIES = 220;
const MAX_GEMS = 180;
const MAX_PARTICLES = 190;
const MAX_FLOATERS = 52;
const BASE_MOVE_SPEED = 208;
const BASE_DASH_CD = 2.75;
const DASH_DURATION = 0.21;
const DASH_INVULN = 0.38;
const STANDARD_BOSS_TIME = 600; // 10:00 终局魔王
const BLOOD_MOON_TIME = 480; // 08:00 绯樱血月狂潮

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function xpRequiredForLevel(level) {
  const lv = Math.max(1, Math.floor(level || 1));
  if (lv <= 6) return Math.round(8 + lv * 6);
  if (lv <= 16) return Math.round(44 + (lv - 6) * 18);
  if (lv <= 30) return Math.round(224 + (lv - 16) * 34);
  return Math.round(700 + (lv - 30) * 58);
}

/** 轻量空间哈希网格：每帧 O(N) 重建，加速索敌、命中判定与软分离。 */
class SpatialGrid {
  #cells = new Map();

  clear() {
    this.#cells.clear();
  }

  #key(cx, cy) {
    return `${cx},${cy}`;
  }

  insert(entity) {
    const cx = Math.floor(entity.x / CELL_SIZE);
    const cy = Math.floor(entity.y / CELL_SIZE);
    const k = this.#key(cx, cy);
    let bucket = this.#cells.get(k);
    if (!bucket) {
      bucket = [];
      this.#cells.set(k, bucket);
    }
    bucket.push(entity);
  }

  queryRadius(x, y, radius, out = []) {
    out.length = 0;
    const minX = Math.floor((x - radius) / CELL_SIZE);
    const maxX = Math.floor((x + radius) / CELL_SIZE);
    const minY = Math.floor((y - radius) / CELL_SIZE);
    const maxY = Math.floor((y + radius) / CELL_SIZE);
    const r2 = radius * radius;
    for (let cx = minX; cx <= maxX; cx += 1) {
      for (let cy = minY; cy <= maxY; cy += 1) {
        const bucket = this.#cells.get(this.#key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const e = bucket[i];
          if (e.dead) continue;
          const dx = e.x - x;
          const dy = e.y - y;
          const rr = radius + e.radius;
          if (dx * dx + dy * dy <= Math.max(r2, rr * rr)) {
            out.push(e);
          }
        }
      }
    }
    return out;
  }
}

export class Sakura2077Engine {
  #canvas;
  #ctx;
  #audio;
  #callbacks;
  #renderer;
  #grid = new SpatialGrid();
  #queryBuf = [];

  #width = 960;
  #height = 600;
  #dpr = 1;
  #rafId = 0;
  #lastFrameAt = 0;
  #externalPaused = false;
  #uiAccum = 0;
  #hubAccum = 0;
  #autoSaveAccum = 0;

  // 核心对局阶段：idle | playing | draft | chest | paused | victory | gameover
  phase = 'idle';
  variant = 'standard';
  starterWeapon = 'sakura_blade';

  // 时间、分数与进度
  time = 0;
  elapsedSec = 0;
  score = 0;
  scoreFrac = 0;
  kills = 0;
  elitesKilled = 0;
  bossesKilled = 0;
  cleared = false;
  level = 1;
  xp = 0;

  // 装备构筑
  weapons = new Map();
  passives = new Map();
  draftOptions = [];
  chestModal = null;

  // 主角（小恋）与伙伴（哈基米）
  player = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: 1,
    moveAngle: 0,
    moving: false,
    runAnimPhase: 0,
    hp: 100,
    maxHp: 100,
    invulnTimer: 0,
    hurtTimer: 0,
    celebrateTimer: 0,
    dashCd: 0,
    dashMaxCd: BASE_DASH_CD,
    dashTimer: 0,
    dashDx: 1,
    dashDy: 0,
    dashGhostAccum: 0,
  };

  cat = {
    x: -36,
    y: 12,
    facing: 1,
    moving: false,
    state: 'follow', // follow | pounce | return
    target: null,
    bouncesLeft: 0,
    hitIds: new Set(),
    splashHitIds: new Set(),
    pendingCd: 2.35,
    speed: 560,
    dmg: 26,
    blastR: 50,
  };

  overclockCats = [];

  // 镜头与屏幕特效
  camX = 0;
  camY = 0;
  shakeTime = 0;
  shakeAmp = 0;
  screenFlash = 0;
  screenFlashKind = 'sakura';

  // 输入控制（键盘 + 指针/触控虚拟摇杆）
  #keys = new Set();
  joystick = {
    active: false,
    pointerId: null,
    originX: 0,
    originY: 0,
    knobX: 0,
    knobY: 0,
    dirX: 0,
    dirY: 0,
    maxR: 54,
  };

  // 实体池
  #nextId = 1;
  #shrineKindIndex = 0;
  #moonHealCd = 0;
  enemies = [];
  projectiles = [];
  boomerangs = [];
  enemyBullets = [];
  slashes = [];
  bolts = [];
  shockwaves = [];
  dashGhosts = [];
  batWallWarnings = [];
  shrine = null;
  furyTimer = 0;
  gems = [];
  pickups = [];
  particles = [];
  floaters = [];
  petals = [];

  // 武器内部计时器
  #weaponTimers = {
    sakura_blade: 0,
    bladeSpiralAngle: 0,
    star_ring_phase: 'active',
    star_ring_timer: 3.6,
    star_ring_angle: 0,
    star_ring_orbs: [],
    hakimi_pounce: 0.6,
    sky_bolt: 0.9,
    moon_slash: 0.7,
    ember_field: 0.25,
    auroraPulse: 0,
  };

  // 刷怪导演状态（10 分钟递进结构）
  #director = {
    spawnAccum: 0,
    pickupAccum: 30,
    nextEliteTime: 120,
    nextBossTime: 300,
    nextRingTime: 210,
    nextBatWallTime: 70,
    nextShrineTime: 95,
    finalBossSpawned: false,
    endlessBossCount: 0,
    milestonesFired: new Set(),
  };

  constructor({ canvas, hostEl, audio, callbacks }) {
    this.#canvas = canvas;
    this.#ctx = canvas?.getContext('2d') || null;
    this.#audio = audio;
    this.#callbacks = callbacks || {};
    this.#renderer = new SurvivorRenderer2077(hostEl);
    this.#initPetals();
    this.#startLoop();
  }

  #initPetals() {
    this.petals = [];
    for (let i = 0; i < 24; i += 1) {
      this.petals.push({
        x: Math.random() * 1400,
        y: Math.random() * 900,
        vx: -14 - Math.random() * 18,
        vy: 18 + Math.random() * 24,
        rot: Math.random() * TAU,
        vrot: (Math.random() - 0.5) * 1.8,
        size: 3.6 + Math.random() * 3.4,
        alpha: 0.22 + Math.random() * 0.28,
      });
    }
  }

  resize(width, height) {
    const w = Math.max(320, Math.round(width));
    const h = Math.max(260, Math.round(height));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.#width = w;
    this.#height = h;
    this.#dpr = dpr;
    if (this.#canvas) {
      this.#canvas.width = Math.round(w * dpr);
      this.#canvas.height = Math.round(h * dpr);
    }
    this.#renderer.refreshPalette(this.#canvas);
  }

  setExternalPaused(paused) {
    this.#externalPaused = Boolean(paused);
    if (this.#externalPaused) {
      this.clearInputs();
    }
  }

  clearInputs() {
    this.#keys.clear();
    this.joystick.active = false;
    this.joystick.pointerId = null;
    this.joystick.dirX = 0;
    this.joystick.dirY = 0;
  }

  setKey(code, pressed) {
    if (pressed) this.#keys.add(code);
    else this.#keys.delete(code);
  }

  handlePointerDown(x, y, pointerId) {
    if (this.phase !== 'playing' || this.#externalPaused) return;
    if (this.joystick.active && this.joystick.pointerId !== pointerId) return;
    this.#audio?.unlock();
    this.joystick.active = true;
    this.joystick.pointerId = pointerId;
    this.joystick.originX = x;
    this.joystick.originY = y;
    this.joystick.knobX = x;
    this.joystick.knobY = y;
    this.joystick.dirX = 0;
    this.joystick.dirY = 0;
  }

  handlePointerMove(x, y, pointerId) {
    if (!this.joystick.active || this.joystick.pointerId !== pointerId) return;
    const dx = x - this.joystick.originX;
    const dy = y - this.joystick.originY;
    const dist = Math.hypot(dx, dy);
    if (dist < 6) {
      this.joystick.knobX = x;
      this.joystick.knobY = y;
      this.joystick.dirX = 0;
      this.joystick.dirY = 0;
      return;
    }
    const clamped = Math.min(dist, this.joystick.maxR);
    const nx = dx / dist;
    const ny = dy / dist;
    this.joystick.knobX = this.joystick.originX + nx * clamped;
    this.joystick.knobY = this.joystick.originY + ny * clamped;
    const mag = Math.min(1, dist / (this.joystick.maxR * 0.65));
    this.joystick.dirX = nx * mag;
    this.joystick.dirY = ny * mag;
  }

  handlePointerUp(pointerId) {
    if (!this.joystick.active || (pointerId != null && this.joystick.pointerId !== pointerId)) return;
    this.joystick.active = false;
    this.joystick.pointerId = null;
    this.joystick.dirX = 0;
    this.joystick.dirY = 0;
  }

  /** 触发樱闪冲刺（空格 / Shift / 移动端按钮）。 */
  triggerDash() {
    if (this.phase !== 'playing' || this.#externalPaused) return false;
    if (this.player.dashCd > 0 || this.player.dashTimer > 0) return false;
    this.#audio?.unlock();

    const { dx, dy } = this.#readMoveInput();
    if (Math.hypot(dx, dy) > 0.1) {
      const len = Math.hypot(dx, dy);
      this.player.dashDx = dx / len;
      this.player.dashDy = dy / len;
    } else {
      this.player.dashDx = Math.cos(this.player.moveAngle);
      this.player.dashDy = Math.sin(this.player.moveAngle);
    }

    const mods = computePlayerMods(this.passives, this.furyTimer > 0);
    this.player.dashMaxCd = BASE_DASH_CD * mods.dashCdMult;
    this.player.dashCd = this.player.dashMaxCd;
    this.player.dashTimer = DASH_DURATION;
    this.player.invulnTimer = Math.max(this.player.invulnTimer, DASH_INVULN);
    this.player.dashGhostAccum = 0;
    if (Math.abs(this.player.dashDx) > 0.05) {
      this.player.facing = this.player.dashDx < 0 ? -1 : 1;
    }
    this.#audio?.playDash();
    this.#spawnBurst(this.player.x, this.player.y, 12, this.#renderer.palette.secondary, 175);
    this.#emitUiTick();
    return true;
  }

  togglePause() {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.clearInputs();
      this.#callbacks.onPauseChange?.(true);
      this.#callbacks.onCheckpoint?.(this.exportSnapshot());
      return true;
    }
    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.#callbacks.onPauseChange?.(false);
      return true;
    }
    return false;
  }

  resetToIdle() {
    this.clearInputs();
    this.phase = 'idle';
    this.#clearEntities();
    this.elapsedSec = 0;
    this.score = 0;
    this.scoreFrac = 0;
    this.kills = 0;
    this.elitesKilled = 0;
    this.bossesKilled = 0;
    this.cleared = false;
    this.level = 1;
    this.xp = 0;
    this.weapons.clear();
    this.passives.clear();
    this.draftOptions = [];
    this.chestModal = null;
    this.#callbacks.onPauseChange?.(false);
    this.#callbacks.onDraftChange?.(null);
    this.#callbacks.onChestChange?.(null);
    this.#emitHubState();
    this.#emitUiTick();
  }

  startRun(variant = 'standard', starterWeapon = 'sakura_blade') {
    this.clearInputs();
    this.variant = variant === 'endless' ? 'endless' : 'standard';
    this.starterWeapon = STARTER_WEAPON_IDS.includes(starterWeapon) ? starterWeapon : 'sakura_blade';
    this.#clearEntities();

    this.phase = 'playing';
    this.elapsedSec = 0;
    this.score = 0;
    this.scoreFrac = 0;
    this.kills = 0;
    this.elitesKilled = 0;
    this.bossesKilled = 0;
    this.cleared = false;
    this.level = 1;
    this.xp = 0;

    this.weapons = new Map([[this.starterWeapon, 1]]);
    this.passives = new Map();
    this.draftOptions = [];
    this.chestModal = null;

    this.#resetPlayer();
    this.#resetDirector();
    this.#resetWeaponTimers();
    this.#spawnInitialWave();

    this.#callbacks.onPauseChange?.(false);
    this.#callbacks.onDraftChange?.(null);
    this.#callbacks.onChestChange?.(null);
    this.#emitHubState();
    this.#emitUiTick();
  }

  /** 通关 10:00 标准模式后一键切入无尽夜潮继续冲榜！ */
  continueEndlessFromVictory() {
    if (this.phase !== 'victory') return;
    this.variant = 'endless';
    this.phase = 'playing';
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 45);
    this.player.invulnTimer = 2.0;
    this.#director.nextBossTime = Math.floor(this.elapsedSec / 240) * 240 + 240;
    this.#director.nextEliteTime = this.elapsedSec + 75;
    this.#director.nextShrineTime = this.elapsedSec + 55;
    this.#callbacks.onBanner?.(ARCADE_2077_COPY.banners.switchedEndless);
    this.#callbacks.onCheckpoint?.(this.exportSnapshot());
    this.#emitHubState();
    this.#emitUiTick();
  }

  selectDraftOption(index) {
    if (this.phase !== 'draft') return;
    const opt = this.draftOptions[index];
    if (!opt) return;

    if (opt.kind === 'weapon') {
      const cur = this.weapons.get(opt.id) || 0;
      this.weapons.set(opt.id, Math.min(MAX_BASE_LEVEL, cur + 1));
    } else if (opt.kind === 'passive') {
      const cur = this.passives.get(opt.id) || 0;
      this.passives.set(opt.id, Math.min(MAX_BASE_LEVEL, cur + 1));
    } else if (opt.kind === 'bonus') {
      if (opt.id === 'daifuku') {
        this.#healPlayer(35);
      } else {
        this.score += 450;
      }
    }

    this.draftOptions = [];
    this.phase = 'playing';
    this.player.invulnTimer = Math.max(this.player.invulnTimer, 0.75);
    this.player.celebrateTimer = 0.7;
    this.#callbacks.onDraftChange?.(null);
    this.#callbacks.onCheckpoint?.(this.exportSnapshot());
    this.#emitHubState();
    this.#emitUiTick();
  }

  confirmChest() {
    if (this.phase !== 'chest') return;
    this.chestModal = null;
    this.phase = 'playing';
    this.player.invulnTimer = Math.max(this.player.invulnTimer, 1.0);
    this.#callbacks.onChestChange?.(null);
    this.#callbacks.onCheckpoint?.(this.exportSnapshot());
    this.#emitHubState();
    this.#emitUiTick();
  }

  getEvolutionCount() {
    let n = 0;
    for (const lv of this.weapons.values()) {
      if (lv >= EVOLVED_LEVEL) n += 1;
    }
    return n;
  }

  getActiveWeaponIds() {
    const list = [];
    for (const [id, lv] of this.weapons.entries()) {
      const spec = findWeapon2077(id);
      if (!spec) continue;
      list.push(lv >= EVOLVED_LEVEL ? spec.evoId : spec.id);
    }
    return list;
  }

  getHubState() {
    const c = ARCADE_2077_COPY;
    const durationMs = Math.round(this.elapsedSec * 1000);
    const evos = this.getEvolutionCount();
    const canSubmit = this.score > 0 && this.kills >= 1 && durationMs >= 3000;
    const variantLabel = this.variant === 'endless' ? c.variantEndlessLabel : c.variantStandardLabel;

    return {
      score: Math.round(this.score),
      canSubmit,
      canUndo: false,
      variant: this.variant,
      variantLabel,
      durationMs,
      meta: {
        kills: this.kills,
        level: this.level,
        evolutions: evos,
        bosses: this.bossesKilled,
        cleared: this.cleared,
        weapons: this.getActiveWeaponIds(),
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: formatArcadeNumber(Math.round(this.score)), tone: 'primary' },
        { key: 'time', label: c.timeLabel, value: formatClock(this.elapsedSec), tone: 'secondary' },
        { key: 'kills', label: c.killsLabel, value: formatArcadeNumber(this.kills), tone: 'default' },
        { key: 'level', label: c.levelLabel, value: c.levelUnit(this.level), tone: 'default' },
      ],
    };
  }

  exportSnapshot() {
    if (this.phase === 'idle' || this.phase === 'gameover' || this.phase === 'victory') return null;
    if (this.elapsedSec < 3 && this.kills === 0 && this.level <= 1) return null;

    const weaponsObj = {};
    for (const [id, lv] of this.weapons.entries()) weaponsObj[id] = lv;
    const passivesObj = {};
    for (const [id, lv] of this.passives.entries()) passivesObj[id] = lv;

    return {
      variant: this.variant,
      elapsedSec: Math.round(this.elapsedSec * 10) / 10,
      score: Math.round(this.score),
      kills: this.kills,
      elitesKilled: this.elitesKilled,
      bossesKilled: this.bossesKilled,
      level: this.level,
      xp: Math.round(this.xp),
      hp: Math.max(1, Math.round(this.player.hp)),
      maxHp: Math.round(this.player.maxHp),
      cleared: Boolean(this.cleared),
      starterWeapon: this.starterWeapon,
      weapons: weaponsObj,
      passives: passivesObj,
      evolutions: this.getEvolutionCount(),
      nextBossTime: Math.round(this.#director.nextBossTime),
      nextEliteTime: Math.round(this.#director.nextEliteTime),
      durationMs: Math.round(this.elapsedSec * 1000),
    };
  }

  restoreSnapshot(slot) {
    if (!slot) return false;
    this.clearInputs();
    this.#clearEntities();

    this.variant = slot.variant === 'endless' ? 'endless' : 'standard';
    this.starterWeapon = STARTER_WEAPON_IDS.includes(slot.starterWeapon) ? slot.starterWeapon : 'sakura_blade';
    this.elapsedSec = Math.max(0, Number(slot.elapsedSec || 0));
    this.score = Math.max(0, Math.round(Number(slot.score || 0)));
    this.scoreFrac = 0;
    this.kills = Math.max(0, Math.round(Number(slot.kills || 0)));
    this.elitesKilled = Math.max(0, Math.round(Number(slot.elitesKilled || 0)));
    this.bossesKilled = Math.max(0, Math.round(Number(slot.bossesKilled || 0)));
    this.level = Math.max(1, Math.round(Number(slot.level || 1)));
    this.xp = Math.max(0, Math.round(Number(slot.xp || 0)));
    this.cleared = Boolean(slot.cleared);

    this.weapons = new Map();
    for (const [id, lv] of Object.entries(slot.weapons || {})) {
      if (findWeapon2077(id)) this.weapons.set(id, clamp(Number(lv), 1, EVOLVED_LEVEL));
    }
    if (this.weapons.size === 0) this.weapons.set(this.starterWeapon, 1);

    this.passives = new Map();
    for (const [id, lv] of Object.entries(slot.passives || {})) {
      this.passives.set(id, clamp(Number(lv), 1, MAX_BASE_LEVEL));
    }

    this.#resetPlayer();
    this.player.maxHp = clamp(Number(slot.maxHp || 100), 100, 300);
    this.player.hp = clamp(Number(slot.hp || this.player.maxHp), 1, this.player.maxHp);
    this.player.invulnTimer = 2.0;

    this.#resetDirector();
    this.#director.nextBossTime = Math.max(this.elapsedSec + 25, Number(slot.nextBossTime || 300));
    this.#director.nextEliteTime = Math.max(this.elapsedSec + 25, Number(slot.nextEliteTime || 120));
    this.#director.nextRingTime = this.elapsedSec + 55;
    this.#director.nextBatWallTime = this.elapsedSec + 35;
    this.#director.nextShrineTime = this.elapsedSec + 42;
    if (this.elapsedSec >= 40) this.#director.milestonesFired.add('bats');
    if (this.elapsedSec >= 120) this.#director.milestonesFired.add('ringAndElite');
    if (this.elapsedSec >= 140) this.#director.milestonesFired.add('splitters');
    if (this.elapsedSec >= 180) this.#director.milestonesFired.add('heavyAndArcher');
    if (this.elapsedSec >= 250) this.#director.milestonesFired.add('splittersAndBombers');
    if (this.elapsedSec >= BLOOD_MOON_TIME) this.#director.milestonesFired.add('horde');
    if (this.cleared) this.#director.finalBossSpawned = true;

    this.#resetWeaponTimers();
    this.draftOptions = [];
    this.chestModal = null;
    this.phase = 'paused';
    this.#callbacks.onDraftChange?.(null);
    this.#callbacks.onChestChange?.(null);
    this.#callbacks.onPauseChange?.(true);
    this.#emitHubState();
    this.#emitUiTick();
    return true;
  }

  stop() {
    if (this.#rafId) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = 0;
    }
  }

  #clearEntities() {
    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.boomerangs.length = 0;
    this.enemyBullets.length = 0;
    this.slashes.length = 0;
    this.bolts.length = 0;
    this.shockwaves.length = 0;
    this.dashGhosts.length = 0;
    this.batWallWarnings.length = 0;
    this.shrine = null;
    this.furyTimer = 0;
    this.#moonHealCd = 0;
    this.gems.length = 0;
    this.pickups.length = 0;
    this.particles.length = 0;
    this.floaters.length = 0;
    this.overclockCats.length = 0;
  }

  #resetPlayer() {
    this.player.x = 0;
    this.player.y = 0;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.facing = 1;
    this.player.moveAngle = 0;
    this.player.moving = false;
    this.player.runAnimPhase = 0;
    this.player.maxHp = 100;
    this.player.hp = 100;
    this.player.invulnTimer = 1.0;
    this.player.hurtTimer = 0;
    this.player.celebrateTimer = 0;
    this.player.dashCd = 0;
    this.player.dashMaxCd = BASE_DASH_CD;
    this.player.dashTimer = 0;

    this.camX = 0;
    this.camY = 0;
    this.cat.x = -38;
    this.cat.y = 10;
    this.cat.facing = 1;
    this.cat.moving = false;
    this.cat.state = 'follow';
    this.cat.target = null;
    this.cat.bouncesLeft = 0;
    this.cat.hitIds.clear();
    this.cat.splashHitIds.clear();
    this.cat.pendingCd = 2.35;
  }

  #resetDirector() {
    this.#director.spawnAccum = 0;
    this.#director.pickupAccum = 30;
    this.#director.nextEliteTime = 120; // 2:00 首只精英宝箱
    this.#director.nextBossTime = 300; // 5:00 中盘 Boss
    this.#director.nextRingTime = 210; // 3:30 包围环
    this.#director.nextBatWallTime = 70; // 1:10 首次蝙蝠穿屏墙
    this.#director.nextShrineTime = 95; // 1:35 首座夜樱祭坛
    this.#director.finalBossSpawned = false;
    this.#director.endlessBossCount = 0;
    this.#director.milestonesFired.clear();
  }

  #resetWeaponTimers() {
    this.#weaponTimers.sakura_blade = 0.15;
    this.#weaponTimers.bladeSpiralAngle = 0;
    this.#weaponTimers.star_ring_phase = 'active';
    this.#weaponTimers.star_ring_timer = 3.6;
    this.#weaponTimers.star_ring_angle = 0;
    this.#weaponTimers.star_ring_orbs = [];
    this.#weaponTimers.hakimi_pounce = 0.5;
    this.#weaponTimers.sky_bolt = 0.7;
    this.#weaponTimers.moon_slash = 0.5;
    this.#weaponTimers.ember_field = 0.2;
    this.#weaponTimers.auroraPulse = 0;
  }

  #spawnInitialWave() {
    // 开局即有 8 只暗影史莱姆在视野外围围拢，5 秒内即进入割草节奏
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU + Math.random() * 0.3;
      const dist = Math.max(this.#width, this.#height) * 0.42 + 60 + Math.random() * 50;
      this.#spawnEnemy('slime', this.player.x + Math.cos(a) * dist, this.player.y + Math.sin(a) * dist);
    }
  }

  #startLoop() {
    this.#lastFrameAt = performance.now();
    const tick = (now) => {
      this.#rafId = requestAnimationFrame(tick);
      const rawDt = Math.max(0.001, Math.min(0.05, (now - this.#lastFrameAt) / 1000));
      this.#lastFrameAt = now;

      this.#updateAmbient(rawDt);

      if (this.phase === 'playing' && !this.#externalPaused) {
        this.#stepSimulation(rawDt);
      }
      this.#renderFrame();
    };
    this.#rafId = requestAnimationFrame(tick);
  }

  #updateAmbient(dt) {
    this.time += dt;
    const w = this.#width + 40;
    const h = this.#height + 40;
    for (let i = 0; i < this.petals.length; i += 1) {
      const p = this.petals[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.x < -20) p.x += w;
      if (p.y > h) p.y -= h;
    }
  }

  #readMoveInput() {
    let dx = 0;
    let dy = 0;
    if (this.#keys.has('KeyW') || this.#keys.has('ArrowUp')) dy -= 1;
    if (this.#keys.has('KeyS') || this.#keys.has('ArrowDown')) dy += 1;
    if (this.#keys.has('KeyA') || this.#keys.has('ArrowLeft')) dx -= 1;
    if (this.#keys.has('KeyD') || this.#keys.has('ArrowRight')) dx += 1;

    if (dx === 0 && dy === 0 && this.joystick.active) {
      dx = this.joystick.dirX;
      dy = this.joystick.dirY;
    }
    return { dx, dy };
  }

  #stepSimulation(dt) {
    if (this.furyTimer > 0) this.furyTimer = Math.max(0, this.furyTimer - dt);
    if (this.#moonHealCd > 0) this.#moonHealCd = Math.max(0, this.#moonHealCd - dt);
    const mods = computePlayerMods(this.passives, this.furyTimer > 0);
    this.elapsedSec += dt;

    // 存活时间每秒 +5 分（自然平滑累加）
    this.scoreFrac += dt * 5;
    if (this.scoreFrac >= 1) {
      const add = Math.floor(this.scoreFrac);
      this.score += add;
      this.scoreFrac -= add;
    }

    // 1. 主角移动与樱闪冲刺
    this.#stepPlayer(dt, mods);

    // 2. 重建空间哈希网格
    this.#rebuildGrid();

    // 3. 刷怪导演、蝙蝠穿屏墙与夜樱祭坛
    this.#stepDirector(dt);
    this.#stepBatWallWarnings(dt);
    this.#stepShrine(dt);

    // 4. 全部 6 种武器 / 超武自动开火与判定
    this.#stepWeapons(dt, mods);

    // 5. 弹幕、回旋月轮、哈基米扑击、特效与粒子
    this.#stepProjectiles(dt);
    this.#stepBoomerangs(dt);
    this.#stepCatSidekick(dt, mods);
    this.#stepOverclockCats(dt);
    this.#stepEnemyBullets(dt);
    this.#stepVfx(dt);

    // 6. 敌群 AI、软分离与碰伤检测
    this.#stepEnemies(dt);

    // 7. 宝石磁吸、合并与特殊掉落拾取
    this.#stepGemsAndPickups(dt, mods);

    // 8. 周期 UI 与存档同步
    this.#uiAccum += dt;
    if (this.#uiAccum >= 0.08) {
      this.#uiAccum = 0;
      this.#emitUiTick();
    }
    this.#hubAccum += dt;
    if (this.#hubAccum >= 0.45) {
      this.#hubAccum = 0;
      this.#emitHubState();
    }
    this.#autoSaveAccum += dt;
    if (this.#autoSaveAccum >= 20) {
      this.#autoSaveAccum = 0;
      this.#callbacks.onCheckpoint?.(this.exportSnapshot());
    }
  }

  #stepPlayer(dt, mods) {
    const p = this.player;
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.hurtTimer > 0) p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    if (p.celebrateTimer > 0) p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    p.dashMaxCd = BASE_DASH_CD * mods.dashCdMult;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      if (this.shakeTime <= 0) this.shakeAmp = 0;
    }
    if (this.screenFlash > 0) {
      this.screenFlash = Math.max(0, this.screenFlash - dt * 2.4);
    }

    const moveSpeed = BASE_MOVE_SPEED * mods.moveSpeedMult;
    if (p.dashTimer > 0) {
      p.dashTimer = Math.max(0, p.dashTimer - dt);
      const dashSpeed = moveSpeed * 3.35;
      p.vx = p.dashDx * dashSpeed;
      p.vy = p.dashDy * dashSpeed;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.moving = true;
      p.moveAngle = Math.atan2(p.dashDy, p.dashDx);

      p.dashGhostAccum += dt;
      if (p.dashGhostAccum >= 0.036) {
        p.dashGhostAccum = 0;
        this.dashGhosts.push({
          x: p.x,
          y: p.y,
          facing: p.facing,
          life: 0.28,
          maxLife: 0.28,
        });
      }
    } else {
      const { dx, dy } = this.#readMoveInput();
      const len = Math.hypot(dx, dy);
      if (len > 0.05) {
        const scale = len > 1 ? 1 / len : 1;
        p.vx = dx * scale * moveSpeed;
        p.vy = dy * scale * moveSpeed;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.moving = true;
        p.runAnimPhase += dt * (8.4 * Math.min(1.45, (moveSpeed * scale * len) / BASE_MOVE_SPEED));
        p.moveAngle = Math.atan2(dy, dx);
        if (Math.abs(dx) > 0.08) {
          p.facing = dx < 0 ? -1 : 1;
        }
      } else {
        p.vx *= 0.72;
        p.vy *= 0.72;
        p.moving = false;
        p.runAnimPhase = 0;
      }
    }

    // 平滑镜头追踪
    const follow = 1 - Math.exp(-dt * 10);
    this.camX += (p.x - this.camX) * follow;
    this.camY += (p.y - this.camY) * follow;
  }

  #rebuildGrid() {
    this.#grid.clear();
    for (let i = 0; i < this.enemies.length; i += 1) {
      if (!this.enemies[i].dead) this.#grid.insert(this.enemies[i]);
    }
  }

  #stepDirector(dt) {
    const t = this.elapsedSec;
    const d = this.#director;
    const c = ARCADE_2077_COPY;

    // 10 分钟递进节奏里程碑（每分钟都有新怪/新事件，同时节奏沉稳不至于 4 分钟满级）
    if (t >= 40 && !d.milestonesFired.has('bats')) {
      d.milestonesFired.add('bats');
      this.#callbacks.onBanner?.(c.banners.bats);
      this.#spawnBatFlock(12);
    }
    if (t >= 120 && !d.milestonesFired.has('ringAndElite')) {
      d.milestonesFired.add('ringAndElite');
      this.#callbacks.onBanner?.(c.banners.ringAndElite);
    }
    if (t >= 140 && !d.milestonesFired.has('splitters')) {
      d.milestonesFired.add('splitters');
      for (let i = 0; i < 4; i += 1) this.#spawnEdgeEnemy('splitter');
    }
    if (t >= 180 && !d.milestonesFired.has('heavyAndArcher')) {
      d.milestonesFired.add('heavyAndArcher');
      this.#callbacks.onBanner?.(c.banners.heavyAndArcher);
    }
    if (t >= 250 && !d.milestonesFired.has('splittersAndBombers')) {
      d.milestonesFired.add('splittersAndBombers');
      this.#callbacks.onBanner?.(c.banners.splittersAndBombers);
      for (let i = 0; i < 3; i += 1) this.#spawnEdgeEnemy('bomber');
    }
    if (t >= BLOOD_MOON_TIME && !d.milestonesFired.has('horde')) {
      d.milestonesFired.add('horde');
      this.#callbacks.onBanner?.(c.banners.horde);
      this.screenFlash = 0.55;
      this.screenFlashKind = 'hurt';
      this.#addShake(0.28, 5);
    }

    // 1:10 起周期触发高速夜翼蝠穿屏墙
    if (t >= d.nextBatWallTime) {
      d.nextBatWallTime = t + (t >= BLOOD_MOON_TIME ? 56 : 84);
      this.#queueBatWall();
    }

    // 1:35 起周期刷新「夜樱祭坛」目标点（约每 96 秒一座）
    if (t >= d.nextShrineTime && !this.shrine) {
      d.nextShrineTime = t + 96;
      this.#spawnShrine();
    }

    // 3:30 起周期触发 360° 暗影包围环
    if (t >= d.nextRingTime) {
      d.nextRingTime = t + (t >= BLOOD_MOON_TIME ? 74 : 105);
      this.#spawnEncirclementRing(t >= BLOOD_MOON_TIME ? 36 : 24);
    }

    // 精英怪（约每 105 秒一只；标准模式终局魔王在场时暂停额外随机精英，避免喧宾夺主）
    if (t >= d.nextEliteTime) {
      d.nextEliteTime = t + (t >= BLOOD_MOON_TIME ? 78 : 105);
      if (!(this.variant === 'standard' && d.finalBossSpawned)) {
        const kind = t >= 180 && Math.random() < 0.55 ? 'armored' : t >= 140 && Math.random() < 0.35 ? 'splitter' : 'slime';
        this.#spawnEdgeEnemy(kind, { isElite: true });
      }
    }

    // 05:00 中盘 Boss 与 10:00 终局 Boss（无尽每 4 分钟刷新更强 Boss）
    if (this.variant === 'standard') {
      if (t >= d.nextBossTime && d.nextBossTime < STANDARD_BOSS_TIME) {
        d.nextBossTime = STANDARD_BOSS_TIME + 9999;
        this.#spawnBoss('boss_hunter', c.bossNames.hunter, 1);
        this.#callbacks.onBanner?.(c.banners.midBoss);
      }
      if (t >= STANDARD_BOSS_TIME && !d.finalBossSpawned) {
        d.finalBossSpawned = true;
        this.#spawnBoss('boss_lord', c.bossNames.nightLord, 1);
        this.#callbacks.onBanner?.(c.banners.finalBoss);
      }
    } else if (t >= d.nextBossTime) {
      d.nextBossTime += 240;
      d.endlessBossCount += 1;
      const isLord = d.endlessBossCount % 2 === 0;
      const name = isLord ? c.bossNames.nightLord : c.bossNames.hunter;
      const tier = 1 + (d.endlessBossCount - 1) * 0.48;
      this.#spawnBoss(isLord ? 'boss_lord' : 'boss_hunter', name, tier);
      this.#callbacks.onBanner?.(c.banners.endlessBoss(d.endlessBossCount, name));
    }

    // 沉稳递进的夜潮刷怪（前 4 分钟密度克制，5 分钟后与 8 分钟血月逐级拉满压迫感）
    const minutes = t / 60;
    let targetPop = 22 + minutes * 15;
    if (t >= BLOOD_MOON_TIME) targetPop = Math.min(MAX_ENEMIES - 6, 145 + (minutes - 8) * 26);
    const spawnInterval =
      t >= BLOOD_MOON_TIME ? 0.14 : t >= 300 ? 0.20 : t >= 180 ? 0.28 : t >= 40 ? 0.40 : 0.56;

    d.spawnAccum += dt;
    while (d.spawnAccum >= spawnInterval) {
      d.spawnAccum -= spawnInterval;
      if (this.enemies.length >= Math.min(MAX_ENEMIES, targetPop)) break;

      const batch = t >= BLOOD_MOON_TIME ? 3 : t >= 240 ? 2 : 1;
      for (let b = 0; b < batch; b += 1) {
        if (this.enemies.length >= MAX_ENEMIES) break;
        const kind = this.#pickEnemyKind(t);
        this.#spawnEdgeEnemy(kind);
      }
    }

    // 定期刷出少量地面补给品
    d.pickupAccum -= dt;
    if (d.pickupAccum <= 0) {
      d.pickupAccum = 48 + Math.random() * 20;
      if (this.pickups.length < 10) {
        const roll = Math.random();
        const kind = roll < 0.48 ? 'daifuku' : roll < 0.80 ? 'magnet' : 'sakura_bomb';
        const a = Math.random() * TAU;
        const dist = 280 + Math.random() * 160;
        this.pickups.push({
          kind,
          x: this.player.x + Math.cos(a) * dist,
          y: this.player.y + Math.sin(a) * dist,
        });
      }
    }
  }

  #pickEnemyKind(t) {
    const r = Math.random();
    if (t < 40) return 'slime';
    if (t < 140) return r < 0.58 ? 'slime' : 'bat';
    if (t < 180) {
      if (r < 0.42) return 'slime';
      if (r < 0.72) return 'bat';
      return 'splitter';
    }
    if (t < 250) {
      if (r < 0.30) return 'slime';
      if (r < 0.52) return 'bat';
      if (r < 0.72) return 'splitter';
      if (r < 0.88) return 'armored';
      return 'shooter';
    }
    if (t < BLOOD_MOON_TIME) {
      if (r < 0.22) return 'slime';
      if (r < 0.40) return 'bat';
      if (r < 0.58) return 'splitter';
      if (r < 0.70) return 'bomber';
      if (r < 0.86) return 'armored';
      return 'shooter';
    }
    // 08:00+ 血月狂潮：高比例重甲 + 分裂 + 自爆 + 射手铁壁压境
    if (r < 0.12) return 'slime';
    if (r < 0.28) return 'bat';
    if (r < 0.48) return 'splitter';
    if (r < 0.66) return 'bomber';
    if (r < 0.86) return 'armored';
    return 'shooter';
  }

  /** 触发高速夜翼蝠穿屏墙（先在屏幕绘制 0.92s 预警通道，随后整排飞越）。 */
  #queueBatWall() {
    const horizontal = Math.random() < 0.62;
    const dir = Math.random() < 0.5 ? 1 : -1;
    const halfW = this.#width * 0.5 + 58;
    const halfH = this.#height * 0.5 + 58;
    const count = this.elapsedSec >= BLOOD_MOON_TIME ? 16 : 12;
    const offset = (Math.random() - 0.5) * (horizontal ? this.#height * 0.42 : this.#width * 0.42);
    const bandHalf = horizontal ? Math.min(185, this.#height * 0.28) : Math.min(220, this.#width * 0.28);

    this.batWallWarnings.push({
      horizontal,
      dir,
      cx: this.player.x + (horizontal ? 0 : offset),
      cy: this.player.y + (horizontal ? offset : 0),
      halfW,
      halfH,
      bandHalf,
      count,
      timer: 0.92,
      maxTimer: 0.92,
    });
    this.#audio?.playBatWall();
    this.#callbacks.onBanner?.(ARCADE_2077_COPY.banners.batWall);
  }

  #stepBatWallWarnings(dt) {
    for (let i = this.batWallWarnings.length - 1; i >= 0; i -= 1) {
      const w = this.batWallWarnings[i];
      w.timer -= dt;
      if (w.timer <= 0) {
        this.batWallWarnings.splice(i, 1);
        this.#spawnBatWallLine(w);
      }
    }
  }

  #spawnBatWallLine(w) {
    const speed = this.elapsedSec >= BLOOD_MOON_TIME ? 278 : 246;
    const gapIdx = Math.floor(Math.random() * Math.max(1, w.count - 3)) + 1;
    for (let i = 0; i < w.count; i += 1) {
      // 预留自然穿行缺口，给玩家有判定的走位空间
      if (i === gapIdx) continue;
      if (this.enemies.length >= MAX_ENEMIES + 18) break;
      const frac = w.count > 1 ? (i / (w.count - 1)) * 2 - 1 : 0;
      const x = w.horizontal ? w.cx - w.dir * (w.halfW + 18) : w.cx + frac * w.bandHalf;
      const y = w.horizontal ? w.cy + frac * w.bandHalf : w.cy - w.dir * (w.halfH + 18);
      const e = this.#spawnEnemy('wall_bat', x, y);
      if (e) {
        e.wallVx = w.horizontal ? w.dir * speed : 0;
        e.wallVy = w.horizontal ? 0 : w.dir * speed;
        e.wallLife = 4.6;
      }
    }
  }

  /** 刷新一座夜樱祭坛目标点（站在圈内坚守 3.4 秒触发伏击并夺取赐福）。 */
  #spawnShrine() {
    const kinds = ['fury', 'blessing', 'nova'];
    const kind = kinds[this.#shrineKindIndex % kinds.length];
    this.#shrineKindIndex += 1;
    const a = Math.random() * TAU;
    const dist = 360 + Math.random() * 115;
    this.shrine = {
      x: this.player.x + Math.cos(a) * dist,
      y: this.player.y + Math.sin(a) * dist,
      radius: 92,
      kind,
      progress: 0,
      holdDur: 3.4,
      life: 55,
      maxLife: 55,
      ambushStage: 0,
      inside: false,
    };
    this.#audio?.playShrinePulse();
    this.#callbacks.onBanner?.(ARCADE_2077_COPY.banners.shrineSpawn);
  }

  #stepShrine(dt) {
    const s = this.shrine;
    if (!s) return;

    const dx = this.player.x - s.x;
    const dy = this.player.y - s.y;
    const inside = dx * dx + dy * dy <= s.radius * s.radius;
    s.inside = inside;

    if (inside) {
      s.progress = Math.min(1, s.progress + dt / s.holdDur);
      // 入阵立刻惊动伏击怪群，50% 时再来一波高压突袭（高收益配高承压）
      if (s.ambushStage === 0) {
        s.ambushStage = 1;
        this.#spawnShrineAmbush(s, 11);
        this.#audio?.playShrinePulse();
        this.#callbacks.onBanner?.(ARCADE_2077_COPY.banners.shrineAmbush);
      } else if (s.ambushStage === 1 && s.progress >= 0.5) {
        s.ambushStage = 2;
        this.#spawnShrineAmbush(s, 9);
      }

      if (s.progress >= 1) {
        this.#claimShrine(s);
        this.shrine = null;
      }
      return;
    }

    if (s.progress > 0) {
      s.progress = Math.max(0, s.progress - dt * 0.14);
    }
    s.life -= dt;
    if (s.life <= 0) {
      this.shrine = null;
    }
  }

  #spawnShrineAmbush(shrine, count) {
    const ringR = 265;
    this.shockwaves.push({
      x: shrine.x,
      y: shrine.y,
      r0: 28,
      r1: shrine.radius * 1.65,
      life: 0.45,
      maxLife: 0.45,
      tone: 'secondary',
      lineWidth: 4,
    });
    for (let i = 0; i < count; i += 1) {
      if (this.enemies.length >= MAX_ENEMIES + 14) break;
      const a = (i / count) * TAU + Math.random() * 0.25;
      let kind = i % 2 === 0 ? 'bat' : 'slime';
      if (this.elapsedSec >= 240 && i === 0) kind = 'bomber';
      else if (this.elapsedSec >= 140 && i % 4 === 1) kind = 'splitter';
      const e = this.#spawnEnemy(kind, shrine.x + Math.cos(a) * ringR, shrine.y + Math.sin(a) * ringR);
      if (e) e.speed *= 1.12;
    }
  }

  #claimShrine(shrine) {
    const c = ARCADE_2077_COPY;
    this.score += 350;
    this.player.celebrateTimer = 1.0;
    this.#audio?.playShrineComplete();
    this.screenFlash = 0.52;
    this.screenFlashKind = 'sakura';
    this.#addShake(0.24, 5);
    this.#spawnBurst(shrine.x, shrine.y, 18, this.#renderer.palette.highlight, 210);
    this.shockwaves.push({
      x: shrine.x,
      y: shrine.y,
      r0: 18,
      r1: shrine.kind === 'nova' ? 360 : 210,
      life: 0.52,
      maxLife: 0.52,
      tone: shrine.kind === 'fury' ? 'warn' : shrine.kind === 'blessing' ? 'primary' : 'secondary',
      lineWidth: 7,
    });

    if (shrine.kind === 'fury') {
      this.furyTimer = 8.0;
      this.#healPlayer(15);
      this.#callbacks.onBanner?.(c.banners.shrineFury);
    } else if (shrine.kind === 'blessing') {
      const candidates = [];
      for (const [id, lv] of this.weapons.entries()) {
        if (lv < MAX_BASE_LEVEL) candidates.push({ kind: 'weapon', id, lv });
      }
      for (const [id, lv] of this.passives.entries()) {
        if (lv < MAX_BASE_LEVEL) candidates.push({ kind: 'passive', id, lv });
      }
      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        const nextLv = pick.lv + 1;
        if (pick.kind === 'weapon') {
          this.weapons.set(pick.id, nextLv);
          this.#callbacks.onBanner?.(c.banners.shrineUpgrade(c.weapons[pick.id]?.name || pick.id, nextLv));
        } else {
          this.passives.set(pick.id, nextLv);
          this.#callbacks.onBanner?.(c.banners.shrineUpgrade(c.passives[pick.id]?.name || pick.id, nextLv));
        }
        this.#healPlayer(12, true);
      } else {
        for (let i = 0; i < this.gems.length; i += 1) {
          this.gems[i].magnetized = true;
          this.gems[i].speed = 340;
        }
        this.score += 600;
        this.#healPlayer(25);
        this.#callbacks.onBanner?.(c.banners.shrineUpgradeMax);
      }
    } else {
      const blastR = 360;
      this.enemyBullets.length = 0;
      const hits = this.#grid.queryRadius(shrine.x, shrine.y, blastR, []);
      for (let i = 0; i < hits.length; i += 1) {
        const e = hits[i];
        if (e.isBoss || e.isElite) {
          this.#damageEnemy(e, Math.round(e.maxHp * 0.14), { crit: true, knockback: 180, sourceX: shrine.x, sourceY: shrine.y });
        } else {
          this.#killEnemy(e);
        }
      }
      this.#healPlayer(22);
      this.#callbacks.onBanner?.(c.banners.shrineNova);
    }

    this.#emitHubState();
    this.#emitUiTick();
  }

  #spawnEdgeEnemy(kind, { isElite = false } = {}) {
    const halfW = this.#width * 0.5 + 56;
    const halfH = this.#height * 0.5 + 56;
    const side = Math.floor(Math.random() * 4);
    let x = this.camX;
    let y = this.camY;
    if (side === 0) {
      x += (Math.random() * 2 - 1) * halfW;
      y -= halfH;
    } else if (side === 1) {
      x += halfW;
      y += (Math.random() * 2 - 1) * halfH;
    } else if (side === 2) {
      x += (Math.random() * 2 - 1) * halfW;
      y += halfH;
    } else {
      x -= halfW;
      y += (Math.random() * 2 - 1) * halfH;
    }
    this.#spawnEnemy(kind, x, y, { isElite });
  }

  #spawnBatFlock(count) {
    const angle = Math.random() * TAU;
    const dist = Math.max(this.#width, this.#height) * 0.58 + 50;
    const baseX = this.player.x + Math.cos(angle) * dist;
    const baseY = this.player.y + Math.sin(angle) * dist;
    for (let i = 0; i < count; i += 1) {
      if (this.enemies.length >= MAX_ENEMIES) break;
      const ox = (Math.random() - 0.5) * 90;
      const oy = (Math.random() - 0.5) * 90;
      this.#spawnEnemy('bat', baseX + ox, baseY + oy);
    }
  }

  #spawnEncirclementRing(count) {
    const ringR = Math.min(430, Math.max(this.#width, this.#height) * 0.48 + 45);
    for (let i = 0; i < count; i += 1) {
      if (this.enemies.length >= MAX_ENEMIES + 24) break;
      const a = (i / count) * TAU;
      const kind = i % 3 === 0 ? 'bat' : 'slime';
      this.#spawnEnemy(kind, this.player.x + Math.cos(a) * ringR, this.player.y + Math.sin(a) * ringR);
    }
  }

  #spawnBoss(kind, name, tierScale = 1) {
    const a = Math.random() * TAU;
    const dist = Math.max(this.#width, this.#height) * 0.45 + 75;
    const x = this.player.x + Math.cos(a) * dist;
    const y = this.player.y + Math.sin(a) * dist;
    const isLord = kind === 'boss_lord';
    const evos = this.getEvolutionCount();
    const lvScale = 1 + Math.min(0.45, Math.max(0, this.level - 16) * 0.011);
    const evoScale = 1 + evos * (isLord ? 0.18 : 0.15);
    const timeScale = 1 + (this.elapsedSec / STANDARD_BOSS_TIME) * 0.62;
    const maxHp = Math.round((isLord ? 27000 : 6800) * timeScale * tierScale * evoScale * lvScale);

    this.enemies.push({
      id: this.#nextId++,
      kind,
      name,
      isBoss: true,
      isElite: true,
      enraged: false,
      secDmgAccum: 0,
      secDmgTimer: 1.0,
      x,
      y,
      vx: 0,
      vy: 0,
      kbX: 0,
      kbY: 0,
      radius: isLord ? 36 : 29,
      hp: maxHp,
      maxHp,
      speed: isLord ? 116 : 124,
      contactDmg: isLord ? 25 : 18,
      scoreVal: isLord ? 6500 : 2800,
      xpVal: isLord ? 220 : 120,
      phase: Math.random() * TAU,
      hitFlash: 0,
      slowTimer: 0,
      slowFactor: 1,
      ringHitCd: 0,
      pawHitCd: 0,
      aiTimer: 2.0,
      aiCycle: 0,
      telegraphTimer: 0,
      chargeTimer: 0,
      chargeAngle: 0,
      dead: false,
    });
    this.#audio?.playBossSpawn();
    this.#addShake(0.35, 6);
  }

  #spawnEnemy(kind, x, y, { isElite = false } = {}) {
    const minutes = this.elapsedSec / 60;
    // 前 4 分钟平滑起步，4 分钟后二次方抬升血量曲线，确保超武成型后后半程与无尽依然有压迫感
    const hpMult = minutes <= 4
      ? 1 + minutes * 0.42
      : 2.68 + (minutes - 4) * 0.95 + (minutes - 4) * (minutes - 4) * 0.28;
    const spdMult = 1 + Math.min(0.60, minutes * 0.052);

    let baseHp = 28;
    let speed = 84;
    let radius = 14;
    let contactDmg = 9;
    let scoreVal = 12;
    let xpVal = 2;

    if (kind === 'mini_slime') {
      baseHp = 16;
      speed = 136;
      radius = 9.5;
      contactDmg = 6;
      scoreVal = 8;
      xpVal = 1;
    } else if (kind === 'bat' || kind === 'wall_bat') {
      baseHp = kind === 'wall_bat' ? 24 : 20;
      speed = 134;
      radius = 12;
      contactDmg = 8;
      scoreVal = 15;
      xpVal = 2;
    } else if (kind === 'splitter') {
      baseHp = 66;
      speed = 78;
      radius = 17;
      contactDmg = 11;
      scoreVal = 24;
      xpVal = 3;
    } else if (kind === 'bomber') {
      baseHp = 50;
      speed = 116;
      radius = 15;
      contactDmg = 10;
      scoreVal = 30;
      xpVal = 3;
    } else if (kind === 'armored') {
      baseHp = 112;
      speed = 70;
      radius = 18;
      contactDmg = 14;
      scoreVal = 28;
      xpVal = 4;
    } else if (kind === 'shooter') {
      baseHp = 52;
      speed = 82;
      radius = 15;
      contactDmg = 10;
      scoreVal = 26;
      xpVal = 3;
    }

    if (isElite) {
      baseHp *= 8.5;
      radius = Math.round(radius * 1.42);
      contactDmg = Math.round(contactDmg * 1.35);
      scoreVal = 500;
      xpVal = 38;
      speed *= 1.08;
    }

    const maxHp = Math.round(baseHp * hpMult);
    const enemy = {
      id: this.#nextId++,
      kind,
      name: '',
      isBoss: false,
      isElite,
      x,
      y,
      vx: 0,
      vy: 0,
      kbX: 0,
      kbY: 0,
      radius,
      hp: maxHp,
      maxHp,
      speed: speed * spdMult,
      contactDmg,
      scoreVal,
      xpVal,
      phase: Math.random() * TAU,
      hitFlash: 0,
      slowTimer: 0,
      slowFactor: 1,
      ringHitCd: 0,
      pawHitCd: 0,
      shootCd: kind === 'shooter' ? 1.6 + Math.random() * 1.4 : 0,
      arming: false,
      armTimer: 0,
      armDur: 0.92,
      blastR: 88,
      wallVx: 0,
      wallVy: 0,
      wallLife: 0,
      telegraphTimer: 0,
      chargeTimer: 0,
      chargeAngle: 0,
      dead: false,
    };
    this.enemies.push(enemy);
    return enemy;
  }

  /* ==================== 6 种武器 + 6 种超武战斗执行 ==================== */

  #stepWeapons(dt, mods) {
    // 1. 夜樱飞刃 / 【绯樱风暴】
    const bladeLv = this.weapons.get('sakura_blade') || 0;
    if (bladeLv > 0) {
      this.#weaponTimers.sakura_blade -= dt;
      if (this.#weaponTimers.sakura_blade <= 0) {
        const spec = getWeaponLevelSpec('sakura_blade', bladeLv);
        this.#weaponTimers.sakura_blade = Math.max(0.18, spec.cd * mods.cdMult);
        this.#fireSakuraBlades(spec, bladeLv >= EVOLVED_LEVEL, mods);
      }
    }

    // 2. 护身星环 / 【永夜星轮】
    const ringLv = this.weapons.get('star_ring') || 0;
    if (ringLv > 0) {
      this.#stepStarRing(dt, ringLv, mods);
    } else {
      this.#weaponTimers.star_ring_orbs = [];
    }

    // 3. 哈基米扑击 / 【超频哈基米】
    const catLv = this.weapons.get('hakimi_pounce') || 0;
    if (catLv > 0) {
      const spec = getWeaponLevelSpec('hakimi_pounce', catLv);
      if (catLv >= EVOLVED_LEVEL) {
        this.#ensureOverclockCats(spec, mods);
      } else {
        if (this.cat.state === 'follow') {
          this.#weaponTimers.hakimi_pounce -= dt;
        }
        if (this.#weaponTimers.hakimi_pounce <= 0 && this.cat.state === 'follow') {
          const target = this.#findNearestEnemy(this.player.x, this.player.y, 440);
          if (target) {
            this.cat.pendingCd = Math.max(0.65, spec.cd * mods.cdMult);
            this.#weaponTimers.hakimi_pounce = this.cat.pendingCd;
            this.cat.state = 'pounce';
            this.cat.target = target;
            this.cat.bouncesLeft = spec.bounces;
            this.cat.hitIds.clear();
            this.cat.splashHitIds.clear();
            this.cat.speed = spec.speed;
            this.cat.dmg = Math.round(spec.dmg * mods.damageMult);
            this.cat.blastR = Math.round(spec.blastR * mods.areaMult);
            this.#audio?.playWeapon('hakimi_pounce', false);
          } else {
            this.#weaponTimers.hakimi_pounce = 0.25;
          }
        }
      }
    }

    // 4. 落雷星杵 / 【星穹雷狱】
    const boltLv = this.weapons.get('sky_bolt') || 0;
    if (boltLv > 0) {
      this.#weaponTimers.sky_bolt -= dt;
      if (this.#weaponTimers.sky_bolt <= 0) {
        const spec = getWeaponLevelSpec('sky_bolt', boltLv);
        this.#weaponTimers.sky_bolt = Math.max(0.32, spec.cd * mods.cdMult);
        this.#fireSkyBolts(spec, boltLv >= EVOLVED_LEVEL, mods);
      }
    }

    // 5. 月华斩 / 【朔月断空】
    const slashLv = this.weapons.get('moon_slash') || 0;
    if (slashLv > 0) {
      this.#weaponTimers.moon_slash -= dt;
      if (this.#weaponTimers.moon_slash <= 0) {
        const spec = getWeaponLevelSpec('moon_slash', slashLv);
        this.#weaponTimers.moon_slash = Math.max(0.3, spec.cd * mods.cdMult);
        this.#fireMoonSlash(spec, slashLv >= EVOLVED_LEVEL, mods);
      }
    }

    // 6. 星火领域 / 【极光圣域】
    const emberLv = this.weapons.get('ember_field') || 0;
    if (emberLv > 0) {
      const spec = getWeaponLevelSpec('ember_field', emberLv);
      const evolved = emberLv >= EVOLVED_LEVEL;
      const radius = spec.radius * mods.areaMult;
      this.#weaponTimers.ember_field -= dt;
      if (this.#weaponTimers.ember_field <= 0) {
        this.#weaponTimers.ember_field = Math.max(0.12, spec.tick * mods.cdMult);
        const hits = this.#grid.queryRadius(this.player.x, this.player.y, radius, this.#queryBuf);
        const dmg = Math.round(spec.dmg * mods.damageMult);
        for (let i = 0; i < hits.length; i += 1) {
          const e = hits[i];
          e.slowTimer = Math.max(e.slowTimer, 0.48);
          e.slowFactor = Math.min(e.slowFactor, 1 - spec.slow);
          this.#damageEnemy(e, dmg, { knockback: 0, sourceX: this.player.x, sourceY: this.player.y, silent: true });
        }
        if (hits.length > 0) this.#audio?.playWeapon('ember_field', evolved);
      }

      // 超武【极光圣域】：温和引力将外圈敌群聚拢在领域杀伤带（距离小恋 < 58px 停止拉扯防贴脸）
      if (evolved && spec.pull > 0) {
        const pullHits = this.#grid.queryRadius(this.player.x, this.player.y, radius * 1.12, this.#queryBuf);
        for (let i = 0; i < pullHits.length; i += 1) {
          const e = pullHits[i];
          if (e.isBoss) continue;
          const dx = this.player.x - e.x;
          const dy = this.player.y - e.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 64) {
            const f = (spec.pull * dt) / dist;
            e.x += dx * f;
            e.y += dy * f;
          }
        }
        this.#weaponTimers.auroraPulse += dt;
        if (this.#weaponTimers.auroraPulse >= 2.2) {
          this.#weaponTimers.auroraPulse = 0;
          this.shockwaves.push({
            x: this.player.x,
            y: this.player.y,
            r0: 36,
            r1: radius,
            life: 0.42,
            maxLife: 0.42,
            tone: 'primary',
            lineWidth: 4,
            alpha: 0.45,
          });
        }
      }
    }
  }

  #fireSakuraBlades(spec, evolved, mods) {
    const dmg = Math.round(spec.dmg * mods.damageMult);
    const radius = spec.radius * Math.min(1.5, 0.75 + mods.areaMult * 0.25);

    if (evolved && spec.spiral) {
      this.#weaponTimers.bladeSpiralAngle += 0.36;
      const base = this.#weaponTimers.bladeSpiralAngle;
      for (let i = 0; i < spec.count; i += 1) {
        const a = base + (i / spec.count) * TAU;
        this.projectiles.push({
          x: this.player.x,
          y: this.player.y,
          vx: Math.cos(a) * spec.speed,
          vy: Math.sin(a) * spec.speed,
          angle: a,
          speed: spec.speed,
          radius,
          dmg,
          pierce: spec.pierce,
          life: 1.35,
          evolved: true,
          homing: true,
          hitIds: new Set(),
        });
      }
      this.#audio?.playWeapon('sakura_blade', true);
      return;
    }

    // 锁定视野内最近的一批不同敌人
    const nearby = this.#findNearestEnemies(this.player.x, this.player.y, 580, spec.count);
    for (let i = 0; i < spec.count; i += 1) {
      let angle = this.player.moveAngle + (i - (spec.count - 1) * 0.5) * 0.14;
      if (nearby.length > 0) {
        const t = nearby[i % nearby.length];
        const spread = nearby.length < spec.count ? (i - (spec.count - 1) * 0.5) * 0.12 : 0;
        angle = Math.atan2(t.y - this.player.y, t.x - this.player.x) + spread;
      }
      this.projectiles.push({
        x: this.player.x,
        y: this.player.y,
        vx: Math.cos(angle) * spec.speed,
        vy: Math.sin(angle) * spec.speed,
        angle,
        speed: spec.speed,
        radius,
        dmg,
        pierce: spec.pierce,
        life: 1.15,
        evolved: false,
        homing: false,
        hitIds: new Set(),
      });
    }
    this.#audio?.playWeapon('sakura_blade', false);
  }

  #stepStarRing(dt, ringLv, mods) {
    const spec = getWeaponLevelSpec('star_ring', ringLv);
    const evolved = ringLv >= EVOLVED_LEVEL;
    const wt = this.#weaponTimers;

    if (!spec.permanent) {
      wt.star_ring_timer -= dt;
      if (wt.star_ring_timer <= 0) {
        if (wt.star_ring_phase === 'active') {
          wt.star_ring_phase = 'cd';
          wt.star_ring_timer = Math.max(0.25, spec.cd * mods.cdMult);
        } else {
          wt.star_ring_phase = 'active';
          wt.star_ring_timer = spec.activeDur;
          this.#audio?.playWeapon('star_ring', false);
        }
      }
      if (wt.star_ring_phase !== 'active') {
        wt.star_ring_orbs = [];
        return;
      }
    }

    wt.star_ring_angle += spec.speed * dt;
    const orbs = [];
    const innerR = spec.orbitR * mods.areaMult;
    const orbR = spec.orbR * Math.min(1.45, 0.72 + mods.areaMult * 0.28);
    const dmg = Math.round(spec.dmg * mods.damageMult);

    for (let i = 0; i < spec.count; i += 1) {
      const a = wt.star_ring_angle + (i / spec.count) * TAU;
      orbs.push({
        x: this.player.x + Math.cos(a) * innerR,
        y: this.player.y + Math.sin(a) * innerR,
        orbitR: innerR,
        orbR,
        outer: false,
      });
    }
    if (evolved && spec.outerCount) {
      const outerR = spec.outerR * mods.areaMult;
      for (let i = 0; i < spec.outerCount; i += 1) {
        const a = -wt.star_ring_angle * 0.78 + (i / spec.outerCount) * TAU;
        orbs.push({
          x: this.player.x + Math.cos(a) * outerR,
          y: this.player.y + Math.sin(a) * outerR,
          orbitR: outerR,
          orbR: orbR * 1.12,
          outer: true,
        });
      }
    }
    wt.star_ring_orbs = orbs;

    // 星环碰撞判定（使用每个敌人独立的 ringHitCd 防止单帧多判）
    for (let i = 0; i < orbs.length; i += 1) {
      const o = orbs[i];
      const hits = this.#grid.queryRadius(o.x, o.y, o.orbR + 6, this.#queryBuf);
      for (let j = 0; j < hits.length; j += 1) {
        const e = hits[j];
        if (e.ringHitCd > 0) continue;
        e.ringHitCd = evolved ? 0.2 : 0.28;
        this.#damageEnemy(e, dmg, {
          knockback: spec.kb,
          sourceX: this.player.x,
          sourceY: this.player.y,
        });
      }
    }
  }

  #ensureOverclockCats(spec, mods) {
    const desired = spec.clones || 3;
    const dmg = Math.round(spec.dmg * mods.damageMult);
    const blastR = Math.round(spec.blastR * mods.areaMult);
    const baseCd = Math.max(0.42, spec.cd * mods.cdMult);

    while (this.overclockCats.length < desired) {
      const idx = this.overclockCats.length;
      const a = (idx / desired) * TAU;
      this.overclockCats.push({
        x: this.player.x + Math.cos(a) * 72,
        y: this.player.y + Math.sin(a) * 72,
        facing: 1,
        target: null,
        pounceCd: idx * (baseCd / desired),
        baseCd,
        audioCd: 0,
        speed: spec.speed,
        dmg,
        blastR,
      });
    }
    for (const clone of this.overclockCats) {
      clone.dmg = dmg;
      clone.blastR = blastR;
      clone.speed = spec.speed;
      clone.baseCd = baseCd;
    }
  }

  #stepCatSidekick(dt, mods) {
    const cat = this.cat;
    const p = this.player;

    if (cat.state === 'follow') {
      const desiredX = p.x - p.facing * 42;
      const desiredY = p.y + 12 + Math.sin(this.time * 3.5) * 4;
      const dx = desiredX - cat.x;
      const dy = desiredY - cat.y;
      const dist = Math.hypot(dx, dy);
      const followSpd = Math.max(240, BASE_MOVE_SPEED * mods.moveSpeedMult * 1.25);
      if (dist > 6) {
        const step = Math.min(dist, followSpd * dt * (dist > 140 ? 1.8 : 1));
        cat.x += (dx / dist) * step;
        cat.y += (dy / dist) * step;
        cat.moving = true;
        if (Math.abs(dx) > 3) cat.facing = dx < 0 ? -1 : 1;
      } else {
        cat.moving = false;
        cat.facing = p.facing;
      }
      return;
    }

    if (cat.state === 'pounce') {
      if (!cat.target || cat.target.dead) {
        cat.target = this.#findNearestEnemy(cat.x, cat.y, 440, cat.hitIds);
        if (!cat.target) {
          cat.state = 'return';
          return;
        }
      }
      const dx = cat.target.x - cat.x;
      const dy = cat.target.y - cat.y;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dx) > 2) cat.facing = dx < 0 ? -1 : 1;
      const step = cat.speed * dt;
      if (dist <= step + cat.target.radius + 10) {
        const hitTarget = cat.target;
        cat.x = hitTarget.x;
        cat.y = hitTarget.y;
        cat.hitIds.add(hitTarget.id);
        this.#triggerPawBlast(cat.x, cat.y, cat.blastR, cat.dmg, {
          primaryTarget: hitTarget,
          splashHitIds: cat.splashHitIds,
          evolved: false,
        });
        cat.bouncesLeft -= 1;
        if (cat.bouncesLeft > 0) {
          cat.target = this.#findNearestEnemy(cat.x, cat.y, 340, cat.hitIds);
          if (!cat.target) cat.state = 'return';
        } else {
          cat.state = 'return';
          cat.target = null;
        }
      } else {
        cat.x += (dx / dist) * step;
        cat.y += (dy / dist) * step;
      }
      return;
    }

    // return to Lya（回身就位后才开始读秒冷却，避免连跳期间白嫖冷却）
    const dx = p.x - p.facing * 38 - cat.x;
    const dy = p.y + 10 - cat.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 2) cat.facing = dx < 0 ? -1 : 1;
    const retSpd = cat.speed * 1.05;
    if (dist <= retSpd * dt + 16) {
      cat.state = 'follow';
      this.#weaponTimers.hakimi_pounce = cat.pendingCd;
    } else {
      cat.x += (dx / dist) * retSpd * dt;
      cat.y += (dy / dist) * retSpd * dt;
    }
  }

  #stepOverclockCats(dt) {
    if (this.overclockCats.length === 0) return;
    const maxRange = Math.max(this.#width, this.#height) * 0.54 + 40;
    for (let i = 0; i < this.overclockCats.length; i += 1) {
      const c = this.overclockCats[i];
      if (c.audioCd > 0) c.audioCd -= dt;
      if (c.pounceCd > 0) {
        c.pounceCd -= dt;
        // 冷却期绕小恋轻快巡航，节奏清晰不无脑鬼畜刷屏
        const a = this.time * 3.4 + (i * TAU) / this.overclockCats.length;
        const tx = this.player.x + Math.cos(a) * 86;
        const ty = this.player.y + Math.sin(a) * 86;
        const dx = tx - c.x;
        const dy = ty - c.y;
        const d = Math.hypot(dx, dy) || 1;
        c.x += (dx / d) * Math.min(d, c.speed * 0.62 * dt);
        c.y += (dy / d) * Math.min(d, c.speed * 0.62 * dt);
        if (Math.abs(dx) > 2) c.facing = dx < 0 ? -1 : 1;
        continue;
      }

      if (!c.target || c.target.dead || Math.hypot(c.target.x - this.player.x, c.target.y - this.player.y) > maxRange * 1.2) {
        c.target = this.#findRandomVisibleEnemy() || null;
      }

      if (!c.target) {
        const a = this.time * 3.4 + (i * TAU) / this.overclockCats.length;
        const tx = this.player.x + Math.cos(a) * 86;
        const ty = this.player.y + Math.sin(a) * 86;
        const dx = tx - c.x;
        const dy = ty - c.y;
        const d = Math.hypot(dx, dy) || 1;
        c.x += (dx / d) * Math.min(d, c.speed * 0.62 * dt);
        c.y += (dy / d) * Math.min(d, c.speed * 0.62 * dt);
        if (Math.abs(dx) > 2) c.facing = dx < 0 ? -1 : 1;
        continue;
      }

      const dx = c.target.x - c.x;
      const dy = c.target.y - c.y;
      const dist = Math.hypot(dx, dy);
      if (Math.abs(dx) > 2) c.facing = dx < 0 ? -1 : 1;
      const step = c.speed * dt;
      if (dist <= step + c.target.radius + 12) {
        const hitTarget = c.target;
        c.x = hitTarget.x;
        c.y = hitTarget.y;
        this.#triggerPawBlast(c.x, c.y, c.blastR, c.dmg, {
          primaryTarget: hitTarget,
          splashHitIds: null,
          evolved: true,
        });
        if (c.audioCd <= 0) {
          this.#audio?.playWeapon('hakimi_pounce', true);
          c.audioCd = 0.28;
        }
        c.target = null;
        c.pounceCd = c.baseCd;
      } else {
        c.x += (dx / dist) * step;
        c.y += (dy / dist) * step;
      }
    }
  }

  #triggerPawBlast(x, y, radius, dmg, { primaryTarget = null, splashHitIds = null, evolved = false } = {}) {
    this.shockwaves.push({
      x,
      y,
      r0: 12,
      r1: radius,
      life: 0.3,
      maxLife: 0.3,
      tone: 'secondary',
      lineWidth: evolved ? 5.2 : 4,
      paw: true,
    });
    const hits = this.#grid.queryRadius(x, y, radius, this.#queryBuf);
    for (let i = 0; i < hits.length; i += 1) {
      const e = hits[i];
      const isPrimary = primaryTarget && e.id === primaryTarget.id;
      const repeatHit = (splashHitIds && splashHitIds.has(e.id)) || e.pawHitCd > 0;
      let hitDmg = isPrimary ? dmg : Math.round(dmg * 0.55);
      let kb = isPrimary ? 108 : 68;
      if (repeatHit) {
        hitDmg = Math.max(1, Math.round(hitDmg * 0.32));
        kb = 0;
      }
      if (splashHitIds) splashHitIds.add(e.id);
      e.pawHitCd = Math.max(e.pawHitCd || 0, evolved ? 0.3 : 0.22);
      this.#damageEnemy(e, hitDmg, { knockback: kb, sourceX: x, sourceY: y });
    }
    this.#spawnBurst(x, y, evolved ? 7 : 5, this.#renderer.palette.secondary, 135);
  }

  #fireSkyBolts(spec, evolved, mods) {
    const visible = this.#listVisibleEnemies();
    if (visible.length === 0) return;

    const dmg = Math.round(spec.dmg * mods.damageMult);
    const radius = spec.radius * mods.areaMult;
    const count = Math.min(spec.strikes, visible.length);

    for (let i = 0; i < count; i += 1) {
      const target = visible[Math.floor(Math.random() * visible.length)];
      if (!target || target.dead) continue;

      // 天降锯齿雷柱
      this.bolts.push({
        points: this.#buildLightningPoints(target.x, target.y - 340, target.x, target.y, 7),
        life: 0.24,
        maxLife: 0.24,
        evolved,
      });

      // 落点范围雷击
      const areaHits = this.#grid.queryRadius(target.x, target.y, radius, this.#queryBuf);
      for (let j = 0; j < areaHits.length; j += 1) {
        const e = areaHits[j];
        this.#damageEnemy(e, dmg, { knockback: 90, sourceX: target.x, sourceY: target.y });
        if (evolved) {
          e.slowTimer = Math.max(e.slowTimer, 0.7);
          e.slowFactor = Math.min(e.slowFactor, 0.58);
        }
      }

      this.shockwaves.push({
        x: target.x,
        y: target.y,
        r0: 12,
        r1: evolved ? radius * 1.15 : radius * 0.88,
        life: evolved ? 0.34 : 0.24,
        maxLife: evolved ? 0.34 : 0.24,
        tone: evolved ? 'warn' : 'accent',
        lineWidth: evolved ? 5.5 : 3.5,
      });

      // 连锁电弧
      let prev = target;
      const visited = new Set([target.id]);
      for (let c = 0; c < spec.chains; c += 1) {
        const next = this.#findNearestEnemy(prev.x, prev.y, 210 * mods.areaMult, visited);
        if (!next) break;
        visited.add(next.id);
        this.bolts.push({
          points: this.#buildLightningPoints(prev.x, prev.y, next.x, next.y, 4),
          life: 0.2,
          maxLife: 0.2,
          evolved,
        });
        this.#damageEnemy(next, Math.round(dmg * 0.76), { knockback: 60, sourceX: prev.x, sourceY: prev.y });
        prev = next;
      }
    }

    this.#audio?.playWeapon('sky_bolt', evolved);
    if (evolved) this.#addShake(0.12, 3);
  }

  #buildLightningPoints(x1, y1, x2, y2, segs) {
    const pts = [{ x: x1, y: y1 }];
    for (let i = 1; i < segs; i += 1) {
      const f = i / segs;
      pts.push({
        x: x1 + (x2 - x1) * f + (Math.random() - 0.5) * 26,
        y: y1 + (y2 - y1) * f + (Math.random() - 0.5) * 18,
      });
    }
    pts.push({ x: x2, y: y2 });
    return pts;
  }

  /** 回旋月轮 / 【朔月断空】：自动瞄准最密怪群掷出回旋月牙，远端高速锯切后再折返追踪小恋。 */
  #fireMoonSlash(spec, evolved, mods) {
    const px = this.player.x;
    const py = this.player.y;
    const baseAngle = this.#findDenseClusterAngle(px, py, 460);
    const count = spec.count || 1;
    const radius = spec.radius * Math.min(1.55, 0.72 + mods.areaMult * 0.28);
    const throwDist = spec.throwDist * Math.min(1.35, 0.8 + mods.areaMult * 0.2);
    const dmg = Math.round(spec.dmg * mods.damageMult);
    const spread = count === 2 ? 0.34 : count === 3 ? 0.38 : 0.44;

    for (let i = 0; i < count; i += 1) {
      const a = count === 1 ? baseAngle : baseAngle + (i - (count - 1) * 0.5) * spread;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      this.boomerangs.push({
        x: px + dx * 18,
        y: py + dy * 18,
        dirX: dx,
        dirY: dy,
        traveled: 0,
        maxDist: throwDist,
        speed: spec.speed,
        radius,
        dmg,
        kb: spec.kb,
        heal: spec.heal || 0,
        evolved,
        phase: 'out', // out | hover | return
        hoverLeft: spec.hoverDur,
        hoverTick: 0.04,
        spin: a,
        outHitIds: new Set(),
        retHitIds: new Set(),
        hitCount: 0,
        trail: [],
        life: 4.5,
      });
    }

    this.#audio?.playWeapon('moon_slash', evolved);
    if (evolved) this.#addShake(0.08, 2.2);
  }

  #findDenseClusterAngle(px, py, maxR) {
    const nearby = this.#findNearestEnemies(px, py, maxR, 30);
    if (nearby.length === 0) return this.player.moveAngle;
    let best = nearby[0];
    let bestScore = -1;
    for (let i = 0; i < nearby.length; i += 1) {
      const a = nearby[i];
      let neighbors = 0;
      for (let j = 0; j < nearby.length; j += 1) {
        if (i === j) continue;
        const dx = nearby[j].x - a.x;
        const dy = nearby[j].y - a.y;
        if (dx * dx + dy * dy <= 115 * 115) neighbors += 1;
      }
      const distBias = 1 - Math.min(1, Math.hypot(a.x - px, a.y - py) / maxR) * 0.45;
      const score = (neighbors + 1) * distBias + (a.isBoss || a.isElite ? 1.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    }
    return Math.atan2(best.y - py, best.x - px);
  }

  #stepBoomerangs(dt) {
    const px = this.player.x;
    const py = this.player.y;
    for (let i = this.boomerangs.length - 1; i >= 0; i -= 1) {
      const b = this.boomerangs[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.boomerangs.splice(i, 1);
        continue;
      }

      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 6) b.trail.shift();
      b.spin += (b.phase === 'hover' ? 24 : 16.5) * dt;

      if (b.phase === 'out') {
        const ratio = clamp(b.traveled / Math.max(1, b.maxDist), 0, 1);
        const curSpd = b.speed * Math.max(0.30, 1 - ratio * 0.70);
        const step = curSpd * dt;
        b.x += b.dirX * step;
        b.y += b.dirY * step;
        b.traveled += step;

        const hits = this.#grid.queryRadius(b.x, b.y, b.radius + 6, this.#queryBuf);
        for (let j = 0; j < hits.length; j += 1) {
          const e = hits[j];
          if (b.outHitIds.has(e.id)) continue;
          b.outHitIds.add(e.id);
          b.hitCount += 1;
          this.#damageEnemy(e, b.dmg, { knockback: b.kb, sourceX: b.x, sourceY: b.y });
        }

        if (b.traveled >= b.maxDist) {
          b.phase = 'hover';
        }
      } else if (b.phase === 'hover') {
        b.hoverLeft -= dt;
        b.hoverTick -= dt;
        b.x += -b.dirY * 34 * dt;
        b.y += b.dirX * 34 * dt;
        if (b.hoverTick <= 0) {
          b.hoverTick = 0.17;
          const hits = this.#grid.queryRadius(b.x, b.y, b.radius + 9, this.#queryBuf);
          for (let j = 0; j < hits.length; j += 1) {
            b.hitCount += 1;
            this.#damageEnemy(hits[j], Math.round(b.dmg * 0.56), {
              knockback: 45,
              sourceX: b.x,
              sourceY: b.y,
            });
          }
          if (hits.length > 0) {
            this.#spawnBurst(b.x, b.y, 4, this.#renderer.palette.highlight, 110);
          }
        }
        if (b.hoverLeft <= 0) {
          b.phase = 'return';
        }
      } else {
        const dx = px - b.x;
        const dy = py - b.y;
        const dist = Math.hypot(dx, dy) || 1;
        const retSpd = b.speed * 1.2;
        const step = retSpd * dt;
        b.x += (dx / dist) * step;
        b.y += (dy / dist) * step;

        const hits = this.#grid.queryRadius(b.x, b.y, b.radius + 8, this.#queryBuf);
        for (let j = 0; j < hits.length; j += 1) {
          const e = hits[j];
          if (b.retHitIds.has(e.id)) continue;
          b.retHitIds.add(e.id);
          b.hitCount += 1;
          this.#damageEnemy(e, Math.round(b.dmg * 1.25), {
            knockback: b.kb * 0.85,
            sourceX: b.x,
            sourceY: b.y,
            crit: true,
          });
        }

        if (dist <= step + 26) {
          if (b.evolved && b.heal > 0 && b.hitCount > 0 && this.#moonHealCd <= 0) {
            this.#healPlayer(b.heal, true);
            this.#moonHealCd = 0.55;
          }
          this.boomerangs.splice(i, 1);
        }
      }
    }
  }

  /* ==================== 弹幕、敌人、宝石与掉落更新 ==================== */

  #stepProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // 超武【绯樱风暴】微幅制导追踪
      if (p.homing) {
        const near = this.#findNearestEnemy(p.x, p.y, 210, p.hitIds);
        if (near) {
          const desired = Math.atan2(near.y - p.y, near.x - p.x);
          let diff = desired - p.angle;
          while (diff > Math.PI) diff -= TAU;
          while (diff < -Math.PI) diff += TAU;
          p.angle += clamp(diff, -3.2 * dt, 3.2 * dt);
          p.vx = Math.cos(p.angle) * p.speed;
          p.vy = Math.sin(p.angle) * p.speed;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const hits = this.#grid.queryRadius(p.x, p.y, p.radius + 8, this.#queryBuf);
      for (let j = 0; j < hits.length; j += 1) {
        const e = hits[j];
        if (p.hitIds.has(e.id)) continue;
        p.hitIds.add(e.id);
        this.#damageEnemy(e, p.dmg, { knockback: 95, sourceX: p.x - p.vx * 0.05, sourceY: p.y - p.vy * 0.05 });
        p.pierce -= 1;
        if (p.pierce <= 0) {
          this.projectiles.splice(i, 1);
          break;
        }
      }
    }
  }

  #stepEnemyBullets(dt) {
    const px = this.player.x;
    const py = this.player.y;
    for (let i = this.enemyBullets.length - 1; i >= 0; i -= 1) {
      const b = this.enemyBullets[i];
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.life <= 0) {
        this.enemyBullets.splice(i, 1);
        continue;
      }
      const dx = b.x - px;
      const dy = b.y - py;
      const rr = b.radius + 14;
      if (dx * dx + dy * dy <= rr * rr) {
        this.enemyBullets.splice(i, 1);
        this.#hurtPlayer(b.dmg);
      }
    }
  }

  #stepEnemies(dt) {
    const px = this.player.x;
    const py = this.player.y;
    const despawnR = Math.max(this.#width, this.#height) * 0.95 + 320;

    for (let i = this.enemies.length - 1; i >= 0; i -= 1) {
      const e = this.enemies[i];
      if (e.dead) {
        this.enemies.splice(i, 1);
        continue;
      }

      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.ringHitCd > 0) e.ringHitCd = Math.max(0, e.ringHitCd - dt);
      if (e.pawHitCd > 0) e.pawHitCd = Math.max(0, e.pawHitCd - dt);
      if (e.slowTimer > 0) {
        e.slowTimer -= dt;
        if (e.slowTimer <= 0) e.slowFactor = 1;
      }

      const dx = px - e.x;
      const dy = py - e.y;
      const dist = Math.hypot(dx, dy) || 1;

      // 穿屏蝙蝠墙：沿直线高速横扫整个视野，到期自动退场
      if (e.kind === 'wall_bat') {
        e.wallLife -= dt;
        if (e.wallLife <= 0) {
          this.enemies.splice(i, 1);
          continue;
        }
        e.vx = e.wallVx;
        e.vy = e.wallVy;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        const hitR = e.radius + 14;
        if (dist <= hitR) {
          this.#hurtPlayer(e.contactDmg);
        }
        continue;
      }

      // 离小恋过远的普通小怪瞬间折叠回前方视野外，保持战场密度
      if (!e.isBoss && !e.isElite && dist > despawnR) {
        const a = Math.random() * TAU;
        const r = Math.max(this.#width, this.#height) * 0.56 + 40;
        e.x = px + Math.cos(a) * r;
        e.y = py + Math.sin(a) * r;
        continue;
      }

      // 星蚀自爆怪：靠近小恋后原地锁定 0.92s 膨胀红圈，倒计时结束原地自爆
      if (e.kind === 'bomber' && !e.isElite) {
        if (!e.arming && dist <= 112) {
          e.arming = true;
          e.armTimer = e.armDur;
          this.#audio?.playBomberWarn();
        }
        if (e.arming) {
          e.vx = 0;
          e.vy = 0;
          e.armTimer -= dt;
          if (e.armTimer <= 0) {
            e.dead = true;
            this.enemies.splice(i, 1);
            this.#audio?.playBomberExplode();
            this.#addShake(0.22, 5.5);
            this.#spawnBurst(e.x, e.y, 14, this.#renderer.palette.danger, 210);
            this.shockwaves.push({
              x: e.x,
              y: e.y,
              r0: 14,
              r1: e.blastR,
              life: 0.32,
              maxLife: 0.32,
              tone: 'danger',
              lineWidth: 6,
            });
            if (dist <= e.blastR + 10) {
              this.#hurtPlayer(18);
            }
            continue;
          }
          continue;
        }
      }

      // Boss 专属多阶段技能 AI（冲锋预警线 + 环形慢速弹幕 + 召唤蝙蝠环）
      if (e.isBoss) {
        this.#stepBossAI(e, dt, dx, dy, dist);
      } else if (e.kind === 'shooter') {
        e.shootCd -= dt;
        const moveScale = dist > 260 ? 1 : dist < 170 ? -0.35 : 0.15;
        const spd = e.speed * e.slowFactor * moveScale;
        e.vx = (dx / dist) * spd;
        e.vy = (dy / dist) * spd;
        if (e.shootCd <= 0 && dist < 440) {
          e.shootCd = 3.2 + Math.random() * 0.9;
          const a = Math.atan2(dy, dx);
          this.enemyBullets.push({
            x: e.x,
            y: e.y,
            vx: Math.cos(a) * 155,
            vy: Math.sin(a) * 155,
            radius: 6.5,
            dmg: 11,
            life: 3.6,
          });
        }
      } else {
        const spd = e.speed * e.slowFactor;
        e.vx = (dx / dist) * spd;
        e.vy = (dy / dist) * spd;
      }

      // 击退衰减
      e.kbX *= Math.exp(-dt * 9);
      e.kbY *= Math.exp(-dt * 9);

      // 邻近敌群软分离（避免所有怪叠成 1 像素）
      let sepX = 0;
      let sepY = 0;
      if (!e.isBoss) {
        const neighbors = this.#grid.queryRadius(e.x, e.y, e.radius * 1.45, this.#queryBuf);
        const cap = Math.min(neighbors.length, 6);
        for (let k = 0; k < cap; k += 1) {
          const o = neighbors[k];
          if (o === e) continue;
          const ox = e.x - o.x;
          const oy = e.y - o.y;
          const od = Math.hypot(ox, oy);
          const minD = (e.radius + o.radius) * 0.86;
          if (od > 0.1 && od < minD) {
            const push = ((minD - od) / minD) * 78;
            sepX += (ox / od) * push;
            sepY += (oy / od) * push;
          }
        }
      }

      e.x += (e.vx + e.kbX + sepX) * dt;
      e.y += (e.vy + e.kbY + sepY) * dt;

      // 碰伤检测
      const hitR = e.radius + 14;
      if (dist <= hitR) {
        this.#hurtPlayer(e.contactDmg);
      }
    }
  }

  #stepBossAI(boss, dt, dx, dy, dist) {
    // 刷新 Boss 每秒爆发伤害衰减窗口
    if (boss.secDmgTimer > 0) {
      boss.secDmgTimer -= dt;
      if (boss.secDmgTimer <= 0) {
        boss.secDmgTimer = 1.0;
        boss.secDmgAccum = 0;
      }
    }

    const isLord = boss.kind === 'boss_lord';
    // 永夜魔王半血触发二阶段狂暴（真身解放：加速、密集螺旋弹幕、召唤自爆与分裂护卫）
    if (isLord && !boss.enraged && boss.hp <= boss.maxHp * 0.5) {
      boss.enraged = true;
      boss.speed *= 1.22;
      boss.aiTimer = 1.2;
      this.screenFlash = 0.65;
      this.screenFlashKind = 'hurt';
      this.#addShake(0.4, 7.5);
      this.#audio?.playBossSpawn();
      this.shockwaves.push({
        x: boss.x,
        y: boss.y,
        r0: 24,
        r1: 280,
        life: 0.5,
        maxLife: 0.5,
        tone: 'danger',
        lineWidth: 8,
      });
      this.#callbacks.onBanner?.(ARCADE_2077_COPY.banners.bossEnrage);
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * TAU;
        this.#spawnEnemy(k % 2 === 0 ? 'bomber' : 'splitter', boss.x + Math.cos(a) * 140, boss.y + Math.sin(a) * 140);
      }
    }

    if (boss.telegraphTimer > 0) {
      boss.telegraphTimer -= dt;
      boss.vx = 0;
      boss.vy = 0;
      if (boss.telegraphTimer <= 0) {
        boss.chargeTimer = boss.enraged ? 0.78 : 0.68;
      }
      return;
    }
    if (boss.chargeTimer > 0) {
      boss.chargeTimer -= dt;
      const chargeSpd = isLord ? (boss.enraged ? 485 : 435) : 385;
      boss.vx = Math.cos(boss.chargeAngle) * chargeSpd;
      boss.vy = Math.sin(boss.chargeAngle) * chargeSpd;
      return;
    }

    const spd = boss.speed * Math.max(0.75, boss.slowFactor);
    boss.vx = (dx / dist) * spd;
    boss.vy = (dy / dist) * spd;

    boss.aiTimer -= dt;
    if (boss.aiTimer <= 0) {
      boss.aiCycle += 1;
      boss.aiTimer = isLord ? (boss.enraged ? 2.25 : 3.0) : 3.4;

      if (boss.aiCycle % 2 === 1) {
        boss.chargeAngle = Math.atan2(dy, dx);
        boss.telegraphTimer = boss.enraged ? 0.58 : 0.70;
      } else {
        const bullets = isLord ? (boss.enraged ? 20 : 14) : 11;
        const bSpd = boss.enraged ? 186 : 165;
        const base = this.time * 1.1;
        for (let i = 0; i < bullets; i += 1) {
          const a = base + (i / bullets) * TAU;
          this.enemyBullets.push({
            x: boss.x,
            y: boss.y,
            vx: Math.cos(a) * bSpd,
            vy: Math.sin(a) * bSpd,
            radius: 7.5,
            dmg: boss.enraged ? 16 : 14,
            life: 4.0,
          });
        }
        if (isLord && boss.aiCycle % 4 === 0) {
          this.#spawnBatFlock(boss.enraged ? 12 : 8);
        }
      }
    }
  }

  #damageEnemy(e, dmg, { knockback = 0, sourceX = 0, sourceY = 0, crit = false, silent = false } = {}) {
    if (!e || e.dead) return;
    let realDmg = Math.max(1, Math.round(dmg));
    // Boss 每秒爆发伤害软上限（单秒超过 5.2% 血量部分按 34% 折减：永夜魔王约 1.5~2 分钟决战节奏）
    if (e.isBoss) {
      const capPerSec = Math.max(220, e.maxHp * 0.052);
      const prev = e.secDmgAccum || 0;
      if (prev >= capPerSec) {
        realDmg = Math.max(1, Math.round(realDmg * 0.34));
      } else if (prev + realDmg > capPerSec) {
        const normalPart = capPerSec - prev;
        const dampedPart = (realDmg - normalPart) * 0.34;
        realDmg = Math.max(1, Math.round(normalPart + dampedPart));
      }
      e.secDmgAccum = prev + realDmg;
    }
    e.hp -= realDmg;
    e.hitFlash = 0.1;

    if (knockback > 0) {
      const resist = e.isBoss ? 0.12 : e.isElite ? 0.35 : e.kind === 'armored' ? 0.52 : 1;
      const dx = e.x - sourceX;
      const dy = e.y - sourceY;
      const d = Math.hypot(dx, dy) || 1;
      e.kbX += (dx / d) * knockback * resist;
      e.kbY += (dy / d) * knockback * resist;
    }

    if (this.floaters.length < MAX_FLOATERS && (crit || !silent || e.isElite || e.isBoss || Math.random() < 0.35)) {
      this.floaters.push({
        x: e.x + (Math.random() - 0.5) * 14,
        y: e.y - e.radius - 4,
        vy: -38,
        text: crit ? `${realDmg}!` : String(realDmg),
        color: crit ? this.#renderer.palette.highlight : this.#renderer.palette.white,
        big: crit || e.isBoss,
        life: 0.48,
        maxLife: 0.48,
      });
    }

    if (!silent) this.#audio?.playHit();

    if (e.hp <= 0) {
      this.#killEnemy(e);
    }
  }

  #killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    this.kills += 1;
    this.score += e.scoreVal;

    this.#spawnBurst(
      e.x,
      e.y,
      e.isBoss ? 28 : e.isElite ? 16 : 5,
      e.isBoss ? this.#renderer.palette.highlight : this.#renderer.palette.secondary,
      e.isBoss ? 240 : 120,
    );

    if (e.isBoss) {
      this.bossesKilled += 1;
      this.#audio?.playBossKill();
      this.#addShake(0.42, 8);
      this.screenFlash = 0.85;
      this.screenFlashKind = 'sakura';
      // Boss 掉落高阶宝石雨 + 保底金色宝箱
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * TAU;
        this.#spawnGem(e.x + Math.cos(a) * 32, e.y + Math.sin(a) * 32, Math.round(e.xpVal / 4));
      }
      this.pickups.push({ kind: 'chest', x: e.x, y: e.y });

      // 标准模式击败 10:00「永夜魔王」直接通关！
      if (this.variant === 'standard' && e.kind === 'boss_lord' && !this.cleared) {
        this.cleared = true;
        this.score += 8000;
        this.enemyBullets.length = 0;
        this.player.celebrateTimer = 3.0;
        this.phase = 'victory';
        this.clearInputs();
        const hubState = this.getHubState();
        this.#emitHubState();
        this.#emitUiTick();
        this.#callbacks.onVictory?.(hubState, this.#buildRecap());
      }
      return;
    }

    if (e.isElite) {
      this.elitesKilled += 1;
      this.#audio?.playBossKill();
      this.#spawnGem(e.x, e.y, e.xpVal);
      this.pickups.push({ kind: 'chest', x: e.x + 14, y: e.y });
      return;
    }

    // 分裂史莱姆死亡时一分为二，吐出两只高速迷你史莱姆制造压迫感
    if (e.kind === 'splitter' && !e.isElite && this.enemies.length < MAX_ENEMIES + 12) {
      const baseA = Math.atan2(this.player.y - e.y, this.player.x - e.x);
      for (const side of [-1, 1]) {
        const a = baseA + side * 1.15;
        const mini = this.#spawnEnemy('mini_slime', e.x + Math.cos(a) * 16, e.y + Math.sin(a) * 16);
        if (mini) {
          mini.kbX = Math.cos(a) * 120;
          mini.kbY = Math.sin(a) * 120;
        }
      }
      this.#spawnBurst(e.x, e.y, 8, this.#renderer.palette.primary, 155);
    }

    // 普通敌群掉落经验宝石与低概率特殊道具
    this.#spawnGem(e.x, e.y, e.xpVal);
    if (this.pickups.length < 12 && Math.random() < 0.011) {
      const r = Math.random();
      const kind = r < 0.5 ? 'daifuku' : r < 0.82 ? 'magnet' : 'sakura_bomb';
      this.pickups.push({ kind, x: e.x, y: e.y });
    }
  }

  #spawnGem(x, y, value) {
    const tier = value >= 60 ? 3 : value >= 16 ? 2 : value >= 5 ? 1 : 0;
    this.gems.push({
      x,
      y,
      value,
      tier,
      phase: Math.random() * TAU,
      magnetized: false,
      speed: 0,
    });
    if (this.gems.length > MAX_GEMS) {
      this.#consolidateGems();
    }
  }

  /** 当同屏宝石超过 180 颗时，将较远的低阶宝石自动合并为紫(20)/金(80)宝石，零损失零卡顿。 */
  #consolidateGems() {
    const px = this.player.x;
    const py = this.player.y;
    const candidates = [];
    for (let i = 0; i < this.gems.length; i += 1) {
      const g = this.gems[i];
      if (!g.magnetized && g.tier < 3) {
        const d2 = (g.x - px) * (g.x - px) + (g.y - py) * (g.y - py);
        candidates.push({ idx: i, d2 });
      }
    }
    if (candidates.length < 24) return;
    candidates.sort((a, b) => b.d2 - a.d2);
    const mergeCount = Math.min(40, candidates.length - 10);
    const removeSet = new Set();
    let totalVal = 0;
    let sumX = 0;
    let sumY = 0;

    for (let i = 0; i < mergeCount; i += 1) {
      const g = this.gems[candidates[i].idx];
      removeSet.add(candidates[i].idx);
      totalVal += g.value;
      sumX += g.x;
      sumY += g.y;
    }

    const kept = [];
    for (let i = 0; i < this.gems.length; i += 1) {
      if (!removeSet.has(i)) kept.push(this.gems[i]);
    }
    const cx = sumX / mergeCount;
    const cy = sumY / mergeCount;
    while (totalVal > 0) {
      const chunk = totalVal >= 80 ? 80 : totalVal >= 20 ? 20 : totalVal;
      const tier = chunk >= 80 ? 3 : chunk >= 20 ? 2 : chunk >= 5 ? 1 : 0;
      kept.push({
        x: cx + (Math.random() - 0.5) * 28,
        y: cy + (Math.random() - 0.5) * 28,
        value: chunk,
        tier,
        phase: Math.random() * TAU,
        magnetized: false,
        speed: 0,
      });
      totalVal -= chunk;
    }
    this.gems = kept;
  }

  #stepGemsAndPickups(dt, mods) {
    const px = this.player.x;
    const py = this.player.y;
    const pullR = mods.pickupRadius;
    const pullR2 = pullR * pullR;

    for (let i = this.gems.length - 1; i >= 0; i -= 1) {
      const g = this.gems[i];
      const dx = px - g.x;
      const dy = py - g.y;
      const d2 = dx * dx + dy * dy;

      if (!g.magnetized && d2 <= pullR2) {
        g.magnetized = true;
        g.speed = 180;
      }

      if (g.magnetized) {
        const d = Math.sqrt(d2) || 1;
        g.speed = Math.min(820, g.speed + 1280 * dt);
        const step = g.speed * dt;
        if (d <= step + 18) {
          this.gems.splice(i, 1);
          this.#collectXp(g.value * mods.xpMult, g.tier);
          continue;
        }
        g.x += (dx / d) * step;
        g.y += (dy / d) * step;
      }
    }

    // 特殊掉落拾取（宝箱 / 全图磁铁 / 樱花大福 / 樱吹雪炸弹）
    for (let i = this.pickups.length - 1; i >= 0; i -= 1) {
      const pk = this.pickups[i];
      const dx = px - pk.x;
      const dy = py - pk.y;
      const pickDist = pk.kind === 'chest' ? 32 : 30;
      if (dx * dx + dy * dy <= pickDist * pickDist) {
        this.pickups.splice(i, 1);
        this.#consumePickup(pk.kind);
        if (this.phase !== 'playing') return;
      }
    }
  }

  #collectXp(amount, tier) {
    this.xp += amount;
    this.#audio?.playGem(tier);

    const need = xpRequiredForLevel(this.level);
    if (this.xp >= need && this.phase === 'playing') {
      this.xp -= need;
      this.level += 1;
      this.score += 80;
      this.player.celebrateTimer = 0.8;
      this.screenFlash = 0.45;
      this.screenFlashKind = 'sakura';
      this.#audio?.playLevelUp();

      this.draftOptions = rollLevelUpOptions(this.weapons, this.passives, 3);
      this.phase = 'draft';
      this.clearInputs();
      this.#callbacks.onDraftChange?.({
        level: this.level,
        options: this.draftOptions,
      });
      this.#emitHubState();
      this.#emitUiTick();
    }
  }

  #consumePickup(kind) {
    const c = ARCADE_2077_COPY;
    if (kind === 'magnet') {
      this.#audio?.playPickup('magnet');
      for (let i = 0; i < this.gems.length; i += 1) {
        this.gems[i].magnetized = true;
        this.gems[i].speed = 320;
      }
      this.shockwaves.push({
        x: this.player.x,
        y: this.player.y,
        r0: 24,
        r1: 280,
        life: 0.45,
        maxLife: 0.45,
        tone: 'primary',
        lineWidth: 5,
      });
      this.#callbacks.onBanner?.(c.banners.magnet);
      return;
    }

    if (kind === 'daifuku') {
      this.#audio?.playPickup('daifuku');
      this.#healPlayer(35);
      this.#callbacks.onBanner?.(c.banners.daifuku);
      return;
    }

    if (kind === 'sakura_bomb') {
      this.#audio?.playPickup('sakura_bomb');
      this.screenFlash = 0.9;
      this.screenFlashKind = 'sakura';
      this.#addShake(0.32, 7);
      this.shockwaves.push({
        x: this.player.x,
        y: this.player.y,
        r0: 20,
        r1: Math.max(this.#width, this.#height) * 0.72,
        life: 0.55,
        maxLife: 0.55,
        tone: 'secondary',
        lineWidth: 10,
      });
      this.enemyBullets.length = 0;
      const halfW = this.#width * 0.56;
      const halfH = this.#height * 0.56;
      for (let i = this.enemies.length - 1; i >= 0; i -= 1) {
        const e = this.enemies[i];
        if (Math.abs(e.x - this.camX) > halfW || Math.abs(e.y - this.camY) > halfH) continue;
        if (e.isBoss) {
          this.#damageEnemy(e, Math.round(e.maxHp * 0.14), { crit: true });
        } else {
          this.#killEnemy(e);
        }
      }
      this.#callbacks.onBanner?.(c.banners.sakuraBomb);
      return;
    }

    if (kind === 'chest') {
      const outcome = resolveGoldenChest(this.weapons, this.passives);
      if (outcome.heal > 0) this.#healPlayer(outcome.heal, true);
      if (outcome.bonusScore > 0) this.score += outcome.bonusScore;
      this.#audio?.playChest(outcome.kind === 'evolution');
      this.screenFlash = 0.65;
      this.screenFlashKind = 'sakura';
      this.player.celebrateTimer = 1.4;
      this.chestModal = outcome;
      this.phase = 'chest';
      this.clearInputs();
      if (outcome.kind === 'evolution') {
        this.#callbacks.onBanner?.(c.banners.evoComplete(outcome.evoName));
      }
      this.#callbacks.onChestChange?.(outcome);
      this.#emitHubState();
      this.#emitUiTick();
    }
  }

  #healPlayer(amount, silent = false) {
    const before = this.player.hp;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + amount);
    const gained = Math.round(this.player.hp - before);
    if (gained > 0 && this.floaters.length < MAX_FLOATERS) {
      this.floaters.push({
        x: this.player.x,
        y: this.player.y - 36,
        vy: -42,
        text: `+${gained} HP`,
        color: this.#renderer.palette.healBright,
        big: !silent,
        life: 0.72,
        maxLife: 0.72,
      });
    }
  }

  #hurtPlayer(dmg) {
    const p = this.player;
    if (p.invulnTimer > 0 || this.phase !== 'playing') return;
    p.hp = Math.max(0, p.hp - Math.max(1, Math.round(dmg)));
    p.invulnTimer = 0.52;
    p.hurtTimer = 0.45;
    this.screenFlash = 0.62;
    this.screenFlashKind = 'hurt';
    this.#addShake(0.18, 5);
    this.#audio?.playHurt();

    if (p.hp <= 0) {
      this.phase = 'gameover';
      this.clearInputs();
      const hubState = this.getHubState();
      this.#emitHubState();
      this.#emitUiTick();
      this.#callbacks.onGameOver?.(hubState, this.#buildRecap());
    }
  }

  #stepVfx(dt) {
    for (let i = this.slashes.length - 1; i >= 0; i -= 1) {
      this.slashes[i].life -= dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.bolts.length - 1; i >= 0; i -= 1) {
      this.bolts[i].life -= dt;
      if (this.bolts[i].life <= 0) this.bolts.splice(i, 1);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      this.shockwaves[i].life -= dt;
      if (this.shockwaves[i].life <= 0) this.shockwaves.splice(i, 1);
    }
    for (let i = this.dashGhosts.length - 1; i >= 0; i -= 1) {
      this.dashGhosts[i].life -= dt;
      if (this.dashGhosts[i].life <= 0) this.dashGhosts.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }
    for (let i = this.floaters.length - 1; i >= 0; i -= 1) {
      const f = this.floaters[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.floaters.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      f.vy *= 0.94;
    }
  }

  #spawnBurst(x, y, count, color, speed) {
    for (let i = 0; i < count; i += 1) {
      if (this.particles.length >= MAX_PARTICLES) break;
      const a = Math.random() * TAU;
      const s = speed * (0.35 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        size: 2.2 + Math.random() * 2.8,
        color,
        life: 0.28 + Math.random() * 0.24,
        maxLife: 0.52,
      });
    }
  }

  #addShake(dur, amp) {
    this.shakeTime = Math.max(this.shakeTime, dur);
    this.shakeAmp = Math.max(this.shakeAmp, amp);
  }

  #findNearestEnemy(x, y, maxR, excludeIds = null) {
    const candidates = this.#grid.queryRadius(x, y, maxR, this.#queryBuf);
    let best = null;
    let bestD2 = maxR * maxR;
    for (let i = 0; i < candidates.length; i += 1) {
      const e = candidates[i];
      if (excludeIds && excludeIds.has(e.id)) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = e;
      }
    }
    return best;
  }

  #findNearestEnemies(x, y, maxR, limit) {
    const candidates = this.#grid.queryRadius(x, y, maxR, []);
    if (candidates.length <= 1) return candidates;
    candidates.sort((a, b) => {
      const da = (a.x - x) * (a.x - x) + (a.y - y) * (a.y - y);
      const db = (b.x - x) * (b.x - x) + (b.y - y) * (b.y - y);
      return da - db;
    });
    return candidates.slice(0, limit);
  }

  #listVisibleEnemies() {
    const out = [];
    const hw = this.#width * 0.5 + 18;
    const hh = this.#height * 0.5 + 18;
    for (let i = 0; i < this.enemies.length; i += 1) {
      const e = this.enemies[i];
      if (!e.dead && Math.abs(e.x - this.camX) <= hw && Math.abs(e.y - this.camY) <= hh) {
        out.push(e);
      }
    }
    return out;
  }

  #findRandomVisibleEnemy() {
    const vis = this.#listVisibleEnemies();
    if (vis.length === 0) return null;
    return vis[Math.floor(Math.random() * vis.length)];
  }

  #findActiveBosses() {
    const out = [];
    for (let i = 0; i < this.enemies.length; i += 1) {
      if (this.enemies[i].isBoss && !this.enemies[i].dead) out.push(this.enemies[i]);
    }
    // 终局魔王优先置顶，其次按剩余血量降序排列
    out.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'boss_lord' ? -1 : 1;
      return b.hp - a.hp;
    });
    return out;
  }

  #buildRecap() {
    const loadout = [];
    for (const [id, lv] of this.weapons.entries()) {
      const spec = findWeapon2077(id);
      if (spec) loadout.push({ id, lv, evolved: lv >= EVOLVED_LEVEL });
    }
    return {
      variant: this.variant,
      timeText: formatClock(this.elapsedSec),
      kills: this.kills,
      level: this.level,
      evolutions: this.getEvolutionCount(),
      bosses: this.bossesKilled,
      cleared: this.cleared,
      loadout,
    };
  }

  #emitHubState() {
    this.#callbacks.onHubState?.(this.getHubState());
  }

  #emitUiTick() {
    const need = xpRequiredForLevel(this.level);
    const dashPct = this.player.dashCd <= 0
      ? 100
      : Math.round((1 - this.player.dashCd / Math.max(0.1, this.player.dashMaxCd)) * 100);
    this.#callbacks.onUiTick?.({
      phase: this.phase,
      variant: this.variant,
      timeText: formatClock(this.elapsedSec),
      level: this.level,
      xpPct: clamp((this.xp / Math.max(1, need)) * 100, 0, 100),
      hp: Math.ceil(this.player.hp),
      maxHp: Math.ceil(this.player.maxHp),
      kills: this.kills,
      dashReady: this.player.dashCd <= 0,
      dashCdLeft: this.player.dashCd,
      dashPct,
      furySec: this.furyTimer > 0 ? Math.ceil(this.furyTimer) : 0,
      weapons: this.weapons,
      passives: this.passives,
      enemyCount: this.enemies.length,
    });
  }

  #renderFrame() {
    const ctx = this.#ctx;
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);

    const emberLv = this.weapons.get('ember_field') || 0;
    const mods = computePlayerMods(this.passives, this.furyTimer > 0);
    const emberField = emberLv > 0
      ? {
          radius: getWeaponLevelSpec('ember_field', emberLv).radius * mods.areaMult,
          evolved: emberLv >= EVOLVED_LEVEL,
        }
      : null;

    const activeBosses = this.#findActiveBosses();
    const bloodMoon = this.elapsedSec >= BLOOD_MOON_TIME
      ? clamp((this.elapsedSec - BLOOD_MOON_TIME) / 18, 0, 1)
      : 0;
    const shrineTitle = this.shrine ? ARCADE_2077_COPY.shrineLabels[this.shrine.kind] || '' : '';

    this.#renderer.render(ctx, this.#width, this.#height, {
      time: this.time,
      elapsedSec: this.elapsedSec,
      nightPhase: clamp(this.elapsedSec / STANDARD_BOSS_TIME, 0, 1.5),
      bloodMoon,
      furyActive: this.furyTimer > 0,
      camX: this.camX,
      camY: this.camY,
      shakeTime: this.shakeTime,
      shakeAmp: this.shakeAmp,
      screenFlash: this.screenFlash,
      screenFlashKind: this.screenFlashKind,
      player: this.player,
      cat: this.cat,
      overclockCats: this.overclockCats,
      emberField,
      starRingOrbs: this.#weaponTimers.star_ring_orbs,
      starRingEvolved: (this.weapons.get('star_ring') || 0) >= EVOLVED_LEVEL,
      enemies: this.enemies,
      projectiles: this.projectiles,
      boomerangs: this.boomerangs,
      enemyBullets: this.enemyBullets,
      slashes: this.slashes,
      bolts: this.bolts,
      shockwaves: this.shockwaves,
      dashGhosts: this.dashGhosts,
      batWallWarnings: this.batWallWarnings,
      shrine: this.shrine,
      shrineTitle,
      gems: this.gems,
      pickups: this.pickups,
      particles: this.particles,
      floaters: this.floaters,
      petals: this.petals,
      joystick: this.joystick,
      activeBosses,
      bossPrefix: ARCADE_2077_COPY.hudBossPrefix,
      bossEnragedTag: ARCADE_2077_COPY.hudBossEnragedTag,
      chestLabel: ARCADE_2077_COPY.hudChestBeacon,
      shrineLabel: ARCADE_2077_COPY.hudShrineBeacon,
    });

    ctx.restore();
  }
}

export { WEAPONS_2077 };
