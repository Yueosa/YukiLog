/**
 * 游戏厅统一本地存档 & 跨设备导出/导入引擎（localStorage + 文件 + 短存档码）。
 *
 * 设计约束：
 * - 单一存储命名空间 `yukilog.arcade.save.v1`，所有 localStorage 读写均带容错，无痕模式绝不抛错；
 * - 导出同时支持 `.json` 文件与 `YKS1Z.`/`YKS1.` 短存档码（优先使用原生 deflate-raw 压缩，自动回退未压缩 Base64URL）；
 * - 64 位双通道完整性校验码 + 逐游戏结构与数值反篡改校验（合法存档导入后可正常提交全站排行榜）。
 */

import {
  CAMPFIRE_FLOORS_1999,
  CARD_BY_ID_1999,
  MAX_FLOOR_1999,
  MODE_CONFIGS_1999,
  RELIC_BY_ID_1999,
} from './games/sakura-1999/cards.js';
import {
  BOSS_RELICS,
  BRANCH_UNLOCK_THRESHOLD,
  EXCLUSIVE_CARDS,
  SYNERGIES_2099,
  UNIVERSAL_CARDS,
  computeBuildStats,
} from './games/sakura-2099/cards.js';
import {
  EVOLVED_LEVEL as EVOLVED_LV_2077,
  MAX_BASE_LEVEL as MAX_BASE_LV_2077,
  MAX_PASSIVE_SLOTS as MAX_PASSIVES_2077,
  MAX_WEAPON_SLOTS as MAX_WEAPONS_2077,
  PASSIVES_2077,
  STARTER_WEAPON_IDS as STARTERS_2077,
  WEAPONS_2077,
} from './games/sakura-2077/weapons.js';
import { BRANCHES_2099, WEAPONS_2099 } from './games/sakura-2099/weapons.js';

export const STORAGE_KEY = 'yukilog.arcade.save.v1';
export const SAVE_FORMAT = 'yukilog-arcade-save';
export const SAVE_VERSION = 1;

const GAME_IDS = Object.freeze(['2048', '2099', '1999', '2002', '2067', '2077']);
const MILESTONES_2067 = new Set([67, 206, 670, 2067, 6700]);
const MAX_DURATION_MS = 86_400_000;

const WEAPON_MAP_2077 = new Map(WEAPONS_2077.map((w) => [w.id, w]));
const PASSIVE_IDS_2077 = new Set(PASSIVES_2077.map((p) => p.id));
const STARTER_IDS_2077 = new Set(STARTERS_2077);

const WEAPON_IDS_2099 = new Set(WEAPONS_2099.map((w) => w.id));
const BRANCH_MAP_2099 = new Map(BRANCHES_2099.map((b) => [b.id, b]));
const CARD_MAP_2099 = new Map([...UNIVERSAL_CARDS, ...EXCLUSIVE_CARDS].map((c) => [c.id, c]));
const RELIC_MAP_2099 = new Map(BOSS_RELICS.map((r) => [r.id, r]));
const SYNERGY_IDS_2099 = new Set(Object.keys(SYNERGIES_2099));

const VALID_VARIANTS_2002 = new Set(['geek', 'starlight', 'poetry', 'cyber']);

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function toInt(v, fallback = NaN) {
  const n = Number(v);
  return Number.isInteger(n) ? n : fallback;
}

function toFinite(v, fallback = NaN) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function isPowerOfTwo(n) {
  return Number.isInteger(n) && n >= 2 && n <= 1_048_576 && (n & (n - 1)) === 0;
}

function normalizeIso(raw, fallback = null) {
  if (typeof raw === 'string' && raw.length >= 10 && raw.length <= 40) {
    const t = Date.parse(raw);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return fallback || new Date().toISOString();
}

function createEmptyStore() {
  return {
    version: SAVE_VERSION,
    updatedAt: new Date().toISOString(),
    prefs: {
      nickname: '',
      muted: {},
      lastVariant: {},
      powerSave: {},
    },
    games: {},
  };
}

/* ==================== 64 位双通道完整性校验 + Base64URL + 压缩 ==================== */

/** 同步纯 JS 64 位双通道加盐 FNV-1a 摘要（兼容 HTTP 与 HTTPS，不依赖 crypto.subtle）。 */
export function computeChecksum(canonicalText) {
  const salt = 'yk-arcade-v1::';
  const input = salt + String(canonicalText || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch & 0xff;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ((ch >>> 8) ^ (ch & 0xff) ^ ((i + 1) & 0xff)) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  // 末轮雪崩混淆
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x7feb352d) >>> 0;
  h1 ^= h1 >>> 15;
  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0x846ca68b) >>> 0;
  h2 ^= h2 >>> 13;
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url) {
  const clean = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const binary = atob(clean + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressDeflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    const buf = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') return null;
  try {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    const buf = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

/* ==================== 逐游戏严格结构与数值反篡改校验 ==================== */

function validate2048BoardSlice(raw, size) {
  if (!isPlainObject(raw)) return null;
  if (!Array.isArray(raw.board) || raw.board.length !== size * size) return null;

  let nonZero = 0;
  let actualMax = 0;
  const board = new Array(size * size);
  for (let i = 0; i < board.length; i += 1) {
    const v = toInt(raw.board[i], -1);
    if (v === 0) {
      board[i] = 0;
    } else if (isPowerOfTwo(v)) {
      board[i] = v;
      nonZero += 1;
      if (v > actualMax) actualMax = v;
    } else {
      return null;
    }
  }
  if (nonZero < 2 || actualMax < 2) return null;

  const moves = toInt(raw.moves, -1);
  const score = toInt(raw.score, -1);
  if (moves < 0 || moves > 200_000) return null;
  if (score < 0 || score > 10_000_000) return null;
  if (score > 0 && moves < 1) return null;
  // 理论得分上限防手改（每步最多合并满半盘 × 最大块，留充足安全余量）
  const scoreUpper = Math.min(10_000_000, Math.max(64, moves * actualMax * 8 + 256));
  if (score > scoreUpper) return null;

  const comboStreak = clamp(toInt(raw.comboStreak, 0) || 0, 0, Math.max(0, moves));
  const maxCombo = clamp(toInt(raw.maxCombo, comboStreak) || 0, comboStreak, Math.max(0, moves));
  const milestones = Array.isArray(raw.unlockedMilestones)
    ? [...new Set(raw.unlockedMilestones.map((n) => toInt(n, 0)).filter((n) => isPowerOfTwo(n) && n <= actualMax))]
    : [];

  return {
    board,
    score,
    moves,
    maxTile: actualMax,
    comboStreak,
    maxCombo,
    unlockedMilestones: milestones,
  };
}

function validate2048Slot(raw) {
  if (!isPlainObject(raw)) return null;
  const variant = raw.variant === '4x4' ? '4x4' : raw.variant === '8x8' ? '8x8' : null;
  if (!variant) return null;
  const size = variant === '4x4' ? 4 : 8;

  const main = validate2048BoardSlice(raw, size);
  if (!main) return null;
  // 尚未走过一步的开局空盘不落盘
  if (main.moves === 0 && main.score === 0) return null;

  let undo = null;
  if (raw.undo != null) {
    const parsedUndo = validate2048BoardSlice(raw.undo, size);
    if (parsedUndo && parsedUndo.moves < main.moves && parsedUndo.score <= main.score) {
      undo = parsedUndo;
    }
  }

  return {
    variant,
    savedAt: normalizeIso(raw.savedAt),
    ...main,
    durationMs: clamp(toInt(raw.durationMs, 0) || 0, 0, MAX_DURATION_MS),
    undo,
  };
}

function validate2099Slot(raw) {
  if (!isPlainObject(raw)) return null;
  const weaponId = typeof raw.weaponId === 'string' && WEAPON_IDS_2099.has(raw.weaponId) ? raw.weaponId : null;
  if (!weaponId) return null;

  let branchId = null;
  if (raw.branchId != null && raw.branchId !== '') {
    if (typeof raw.branchId !== 'string') return null;
    const branch = BRANCH_MAP_2099.get(raw.branchId);
    if (!branch || branch.weaponId !== weaponId) return null;
    branchId = branch.id;
  }

  const phase = raw.phase === 'draft' ? 'draft' : raw.phase === 'playing' ? 'playing' : null;
  if (!phase) return null;

  const wave = toInt(raw.wave, 0);
  if (wave < 1 || wave > 500) return null;

  const score = toInt(raw.score, -1);
  const kills = toInt(raw.kills, -1);
  const bossesKilled = toInt(raw.bossesKilled, 0);
  if (score < 0 || score > 50_000_000) return null;
  if (kills < 0 || kills > 500_000) return null;
  if (bossesKilled < 0 || bossesKilled > Math.floor(wave / 5) + 1) return null;

  // 校验强化卡归属、单卡叠层上限、派生门槛与总卡数上限
  const cardsObj = {};
  const cardMap = new Map();
  let totalCards = 0;
  let weaponUpgradeCount = 0;
  if (isPlainObject(raw.cards)) {
    for (const [id, countRaw] of Object.entries(raw.cards)) {
      const card = CARD_MAP_2099.get(id);
      const count = toInt(countRaw, 0);
      if (!card || count < 1 || count > card.maxStack) return null;
      if (card.scope === 'weapon' && card.weapon !== weaponId) return null;
      if (card.scope === 'branch' && (!branchId || card.branch !== branchId)) return null;
      cardsObj[id] = count;
      cardMap.set(id, count);
      totalCards += count;
      if (card.scope === 'weapon') weaponUpgradeCount += count;
    }
  }
  if (branchId && weaponUpgradeCount < BRANCH_UNLOCK_THRESHOLD) return null;
  if (totalCards > wave + 2) return null;

  // 校验 Boss 遗物归属与总阶数上限（每 5 波最多 1 件）
  const relicsObj = {};
  const relicMap = new Map();
  let totalRelics = 0;
  if (isPlainObject(raw.relics)) {
    for (const [id, lvRaw] of Object.entries(raw.relics)) {
      const relic = RELIC_MAP_2099.get(id);
      const lv = toInt(lvRaw, 0);
      if (!relic || lv < 1 || lv > 25) return null;
      if (relic.skipWeapon && relic.skipWeapon === weaponId) return null;
      relicsObj[id] = lv;
      relicMap.set(id, lv);
      totalRelics += lv;
    }
  }
  if (totalRelics > Math.floor(wave / 5) + 1) return null;

  const stats = computeBuildStats(weaponId, branchId, cardMap, relicMap);
  const shield = toFinite(raw.shield, -1);
  if (!Number.isFinite(shield) || shield <= 0) return null;
  const safeShield = clamp(Math.round(shield), 1, stats.maxShield);

  let draft = null;
  if (phase === 'draft') {
    if (!isPlainObject(raw.draft)) return null;
    const kind =
      raw.draft.kind === 'boss'
        ? 'boss'
        : raw.draft.kind === 'branch'
          ? 'branch'
          : raw.draft.kind === 'wave'
            ? 'wave'
            : null;
    if (!kind || !Array.isArray(raw.draft.optionIds)) return null;
    if (kind === 'branch' && (branchId || weaponUpgradeCount < BRANCH_UNLOCK_THRESHOLD)) return null;
    const seen = new Set();
    const optionIds = [];
    for (const id of raw.draft.optionIds) {
      if (typeof id !== 'string' || seen.has(id)) return null;
      if (kind === 'boss') {
        const relic = RELIC_MAP_2099.get(id);
        if (!relic || relic.skipWeapon === weaponId) return null;
      } else if (kind === 'branch') {
        const br = BRANCH_MAP_2099.get(id);
        if (!br || br.weaponId !== weaponId) return null;
      } else {
        const card = CARD_MAP_2099.get(id);
        if (!card) return null;
        if (card.scope === 'weapon' && card.weapon !== weaponId) return null;
        if (card.scope === 'branch' && (!branchId || card.branch !== branchId)) return null;
        if ((cardMap.get(id) || 0) >= card.maxStack) return null;
      }
      seen.add(id);
      optionIds.push(id);
    }
    const maxOpts = kind === 'branch' ? 2 : 3;
    if (optionIds.length < 1 || optionIds.length > maxOpts) return null;
    draft = {
      kind,
      wave: clamp(toInt(raw.draft.wave, wave) || wave, 1, 500),
      rerollsLeft: clamp(toInt(raw.draft.rerollsLeft, 0) || 0, 0, kind === 'wave' ? 2 : 0),
      optionIds,
    };
  }

  const dmgRaw = isPlainObject(raw.dmgBreakdown) ? raw.dmgBreakdown : {};
  const dmgBreakdown = {
    main: Math.max(0, toInt(dmgRaw.main, 0) || 0),
    dot: Math.max(0, toInt(dmgRaw.dot, 0) || 0),
    relic: Math.max(0, toInt(dmgRaw.relic, 0) || 0),
  };

  const knownSynergies = Array.isArray(raw.knownSynergies)
    ? [...new Set(raw.knownSynergies.filter((id) => typeof id === 'string' && SYNERGY_IDS_2099.has(id)))]
    : [];

  return {
    variant: 'endless',
    savedAt: normalizeIso(raw.savedAt),
    phase,
    weaponId,
    branchId,
    wave,
    score,
    kills,
    bossesKilled,
    maxCrit: Math.max(0, toInt(raw.maxCrit, 0) || 0),
    dmgBreakdown,
    vampCounter: clamp(toInt(raw.vampCounter, 0) || 0, 0, 20),
    shield: safeShield,
    overdriveCharge: clamp(Math.round(toFinite(raw.overdriveCharge, 0) || 0), 0, 100),
    runElapsedMs: clamp(toInt(raw.runElapsedMs, 0) || 0, 0, MAX_DURATION_MS),
    speedMult: raw.speedMult >= 3 ? 3 : raw.speedMult >= 2 ? 2 : 1,
    targetMode: ['nearest', 'strongest', 'lowest'].includes(raw.targetMode) ? raw.targetMode : 'nearest',
    cards: cardsObj,
    relics: relicsObj,
    knownSynergies,
    draft,
  };
}

function validate1999Slot(raw) {
  if (!isPlainObject(raw)) return null;
  const variant = raw.variant === 'expert' ? 'expert' : raw.variant === 'classic' ? 'classic' : null;
  if (!variant) return null;
  const cfg = MODE_CONFIGS_1999[variant];

  const floor = toInt(raw.floor, 0);
  if (floor < 1 || floor > MAX_FLOOR_1999) return null;

  const phase =
    raw.phase === 'combat' || raw.phase === 'reward' || raw.phase === 'campfire' ? raw.phase : null;
  if (!phase) return null;
  if (phase === 'campfire' && !CAMPFIRE_FLOORS_1999.includes(floor)) return null;
  if (phase === 'reward' && floor >= MAX_FLOOR_1999) return null;

  const maxHp = toInt(raw.maxHp, 0);
  if (maxHp !== cfg.startHp) return null;
  const hp = toInt(raw.hp, 0);
  if (hp < 1 || hp > maxHp) return null;

  const kills = toInt(raw.kills, -1);
  if (kills < 0 || kills > 30) return null;
  const turns = toInt(raw.turns, 0);
  if (turns < 1 || turns > 300) return null;

  // 牌组校验：5..60 张，且每张牌 ID 均出自官方卡池
  if (!Array.isArray(raw.deck) || raw.deck.length < 5 || raw.deck.length > 60) return null;
  const deck = [];
  for (const item of raw.deck) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !CARD_BY_ID_1999.has(item.id)) {
      return null;
    }
    deck.push({ id: item.id, upgraded: Boolean(item.upgraded) });
  }

  // 遗物校验：0..12 件且不重复，全部出自官方遗物池
  const relics = [];
  const relicSet = new Set();
  if (raw.relics != null) {
    if (!Array.isArray(raw.relics) || raw.relics.length > 12) return null;
    for (const id of raw.relics) {
      if (typeof id !== 'string' || !RELIC_BY_ID_1999.has(id) || relicSet.has(id)) return null;
      relicSet.add(id);
      relics.push(id);
    }
  }

  const score = toInt(raw.score, -1);
  const maxPlausible = Math.min(
    500_000,
    floor * 1_500 + kills * 900 + hp * 120 + relics.length * 1_200 + 3_000,
  );
  if (score < 0 || score > maxPlausible) return null;
  // 尚未突破第 1 层且零分零击杀时不作为进行中存档
  if (phase === 'combat' && floor <= 1 && score === 0 && kills === 0) return null;

  let rewardDraft = null;
  let relicDraft = null;
  let cardClaimed = false;
  let relicClaimed = false;

  if (phase === 'reward') {
    rewardDraft = [];
    if (Array.isArray(raw.rewardDraft)) {
      const seenCards = new Set();
      for (const id of raw.rewardDraft) {
        if (typeof id !== 'string' || !CARD_BY_ID_1999.has(id) || seenCards.has(id)) return null;
        seenCards.add(id);
        rewardDraft.push(id);
      }
      if (rewardDraft.length > 3) return null;
    }
    relicDraft = [];
    if (Array.isArray(raw.relicDraft)) {
      const seenRelics = new Set();
      for (const id of raw.relicDraft) {
        if (
          typeof id !== 'string' ||
          !RELIC_BY_ID_1999.has(id) ||
          relicSet.has(id) ||
          seenRelics.has(id)
        ) {
          return null;
        }
        seenRelics.add(id);
        relicDraft.push(id);
      }
      if (relicDraft.length > 2) return null;
    }
    cardClaimed = Boolean(raw.cardClaimed) || rewardDraft.length === 0;
    relicClaimed = Boolean(raw.relicClaimed) || relicDraft.length === 0;
  }

  return {
    variant,
    savedAt: normalizeIso(raw.savedAt),
    floor,
    phase,
    hp,
    maxHp,
    score,
    kills,
    turns,
    phoenixUsed: Boolean(raw.phoenixUsed),
    deck,
    relics,
    rewardDraft,
    relicDraft,
    cardClaimed,
    relicClaimed,
    durationMs: clamp(toInt(raw.durationMs, 0) || 0, 0, MAX_DURATION_MS),
  };
}

function validate2002Slot(raw) {
  if (!isPlainObject(raw)) return null;
  const variant =
    typeof raw.variant === 'string' && VALID_VARIANTS_2002.has(raw.variant) ? raw.variant : null;
  if (!variant) return null;

  const wave = toInt(raw.wave, 0);
  const shield = toInt(raw.shield, 0);
  const score = toInt(raw.score, -1);
  const words = toInt(raw.words, -1);
  const correctKeys = toInt(raw.correctKeys, -1);
  const totalKeys = toInt(raw.totalKeys, -1);

  if (wave < 1 || wave > 200) return null;
  if (shield < 1 || shield > 4) return null;
  if (score < 0 || score > 5_000_000) return null;
  if (words < 0 || words > 50_000) return null;
  if (correctKeys < 0 || totalKeys < correctKeys || totalKeys > 1_000_000) return null;
  // 零分零波零词的空状态不保存
  if (wave <= 1 && score === 0 && words === 0) return null;

  const combo = clamp(toInt(raw.combo, 0) || 0, 0, words);
  const maxCombo = clamp(toInt(raw.maxCombo, combo) || 0, combo, words);
  const empCharge = clamp(Math.round(toFinite(raw.empCharge, 0) || 0), 0, 100);
  const empUsed = clamp(toInt(raw.empUsed, 0) || 0, 0, 500);
  const typingElapsedSec = clamp(toFinite(raw.typingElapsedSec, 0) || 0, 0, MAX_DURATION_MS / 1000);
  const runElapsedMs = clamp(toInt(raw.runElapsedMs, 0) || 0, 0, MAX_DURATION_MS);

  return {
    variant,
    savedAt: normalizeIso(raw.savedAt),
    wave,
    score,
    words,
    combo,
    maxCombo,
    correctKeys,
    totalKeys,
    shield,
    empCharge,
    empUsed,
    typingElapsedSec: Math.round(typingElapsedSec * 100) / 100,
    runElapsedMs,
  };
}

function validate2067Slot(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.variant !== 'infinite') return null;

  const steps = toInt(raw.steps, -1);
  if (steps < 1 || steps > 500_000) return null;

  const sixCount = toInt(raw.sixCount, -1);
  const sevenCount = toInt(raw.sevenCount, -1);
  if (sixCount < 0 || sevenCount < 0 || sixCount + sevenCount !== steps) return null;

  const autoSteps = clamp(toInt(raw.autoSteps, 0) || 0, 0, steps);
  const durationMs = clamp(toInt(raw.durationMs, 0) || 0, 0, MAX_DURATION_MS);
  const facing = raw.facing === -1 ? -1 : 1;

  const milestones = Array.isArray(raw.milestones)
    ? [...new Set(raw.milestones.map((n) => toInt(n, 0)).filter((n) => MILESTONES_2067.has(n) && n <= steps))]
    : [];

  // 无限纸带：确定性种子 + 稀疏翻面覆盖表
  const pos = toInt(raw.pos, NaN);
  const maxDistCeiling = steps * 4;
  if (!Number.isInteger(pos) || Math.abs(pos) > maxDistCeiling) return null;
  const maxDistance = toInt(raw.maxDistance, Math.abs(pos));
  if (maxDistance < Math.abs(pos) || maxDistance > maxDistCeiling) return null;
  const seed = (toInt(raw.seed, 2067) >>> 0);

  const overrides = {};
  if (isPlainObject(raw.overrides)) {
    const entries = [];
    for (const [k, v] of Object.entries(raw.overrides)) {
      const coord = toInt(k, NaN);
      const val = toInt(v, 0);
      if (!Number.isInteger(coord) || Math.abs(coord) > maxDistCeiling) continue;
      if (val !== 6 && val !== 7) continue;
      entries.push([coord, val]);
    }
    if (entries.length > 4096) {
      entries.sort((a, b) => Math.abs(a[0] - pos) - Math.abs(b[0] - pos));
      entries.length = 4096;
    }
    for (const [coord, val] of entries) {
      overrides[String(coord)] = val;
    }
  }

  return {
    variant: 'infinite',
    savedAt: normalizeIso(raw.savedAt),
    steps,
    pos,
    facing,
    maxDistance,
    sixCount,
    sevenCount,
    autoSteps,
    durationMs,
    seed,
    overrides,
    milestones,
  };
}

function validate2077Slot(raw) {
  if (!isPlainObject(raw)) return null;
  const variant = raw.variant === 'endless' ? 'endless' : raw.variant === 'standard' ? 'standard' : null;
  if (!variant) return null;

  const elapsedSec = toFinite(raw.elapsedSec, -1);
  if (!Number.isFinite(elapsedSec) || elapsedSec < 0 || elapsedSec > 3600) return null;

  const score = toInt(raw.score, -1);
  const kills = toInt(raw.kills, -1);
  const elitesKilled = toInt(raw.elitesKilled, 0);
  const bossesKilled = toInt(raw.bossesKilled, 0);
  const level = toInt(raw.level, 0);
  const xp = toInt(raw.xp, 0);

  if (score < 0 || score > 5_000_000) return null;
  if (kills < 0 || kills > 200_000) return null;
  if (elitesKilled < 0 || elitesKilled > 500) return null;
  if (bossesKilled < 0 || bossesKilled > 50) return null;
  if (level < 1 || level > 200) return null;
  if (xp < 0 || xp > 100_000) return null;
  if (elapsedSec < 3 && kills === 0 && level <= 1) return null;

  const maxHp = clamp(toInt(raw.maxHp, 100) || 100, 100, 300);
  const hp = toInt(raw.hp, 0);
  if (hp < 1 || hp > maxHp) return null;

  const starterWeapon =
    typeof raw.starterWeapon === 'string' && STARTER_IDS_2077.has(raw.starterWeapon)
      ? raw.starterWeapon
      : 'sakura_blade';

  // 先校验被动，再校验武器与超武进化配对合法性
  const passives = {};
  if (isPlainObject(raw.passives)) {
    const entries = Object.entries(raw.passives);
    if (entries.length > MAX_PASSIVES_2077) return null;
    for (const [id, lvRaw] of entries) {
      const lv = toInt(lvRaw, 0);
      if (!PASSIVE_IDS_2077.has(id) || lv < 1 || lv > MAX_BASE_LV_2077) return null;
      passives[id] = lv;
    }
  }

  if (!isPlainObject(raw.weapons)) return null;
  const weaponEntries = Object.entries(raw.weapons);
  if (weaponEntries.length < 1 || weaponEntries.length > MAX_WEAPONS_2077) return null;

  const weapons = {};
  let evolutions = 0;
  for (const [id, lvRaw] of weaponEntries) {
    const spec = WEAPON_MAP_2077.get(id);
    const lv = toInt(lvRaw, 0);
    if (!spec || lv < 1 || lv > EVOLVED_LV_2077) return null;
    if (lv === EVOLVED_LV_2077) {
      if ((passives[spec.partnerPassive] || 0) < 1) return null;
      evolutions += 1;
    }
    weapons[id] = lv;
  }

  const cleared = Boolean(raw.cleared);
  const maxPlausibleScore =
    kills * 600 +
    bossesKilled * 25_000 +
    level * 2_000 +
    evolutions * 15_000 +
    Math.ceil(elapsedSec) * 150 +
    (cleared ? 50_000 : 0) +
    3_000;
  if (score > Math.min(5_000_000, maxPlausibleScore)) return null;

  return {
    variant,
    savedAt: normalizeIso(raw.savedAt),
    elapsedSec: Math.round(elapsedSec * 10) / 10,
    score,
    kills,
    elitesKilled,
    bossesKilled,
    level,
    xp,
    hp,
    maxHp,
    cleared,
    starterWeapon,
    weapons,
    passives,
    evolutions,
    nextBossTime: clamp(toInt(raw.nextBossTime, 300) || 300, 30, 10_000),
    nextEliteTime: clamp(toInt(raw.nextEliteTime, 105) || 105, 15, 10_000),
    durationMs: clamp(toInt(raw.durationMs, Math.round(elapsedSec * 1000)) || 0, 0, 3_600_000),
  };
}

export function validateGameSlot(gameId, raw) {
  switch (gameId) {
    case '2048': return validate2048Slot(raw);
    case '2099': return validate2099Slot(raw);
    case '1999': return validate1999Slot(raw);
    case '2002': return validate2002Slot(raw);
    case '2067': return validate2067Slot(raw);
    case '2077': return validate2077Slot(raw);
    default: return null;
  }
}

function sanitizePrefs(raw) {
  const out = { nickname: '', muted: {}, lastVariant: {}, powerSave: {} };
  if (!isPlainObject(raw)) return out;
  if (typeof raw.nickname === 'string') {
    out.nickname = raw.nickname.trim().slice(0, 24);
  }
  if (isPlainObject(raw.muted)) {
    for (const id of GAME_IDS) {
      if (typeof raw.muted[id] === 'boolean') {
        out.muted[id] = raw.muted[id];
      }
    }
  }
  if (isPlainObject(raw.lastVariant)) {
    for (const id of GAME_IDS) {
      if (typeof raw.lastVariant[id] === 'string' && raw.lastVariant[id].length <= 24) {
        out.lastVariant[id] = raw.lastVariant[id];
      }
    }
  }
  if (isPlainObject(raw.powerSave)) {
    for (const id of GAME_IDS) {
      if (typeof raw.powerSave[id] === 'boolean') {
        out.powerSave[id] = raw.powerSave[id];
      }
    }
  }
  return out;
}

function sanitizeStorePayload(raw) {
  const out = createEmptyStore();
  if (!isPlainObject(raw)) return out;
  out.updatedAt = normalizeIso(raw.updatedAt);
  out.prefs = sanitizePrefs(raw.prefs);

  if (isPlainObject(raw.games)) {
    for (const gameId of GAME_IDS) {
      const bucket = raw.games[gameId];
      if (!isPlainObject(bucket) || !isPlainObject(bucket.slots)) continue;
      const validSlots = {};
      for (const [slotKey, slotRaw] of Object.entries(bucket.slots)) {
        const clean = validateGameSlot(gameId, slotRaw);
        if (clean && clean.variant === slotKey) {
          validSlots[slotKey] = clean;
        }
      }
      const keys = Object.keys(validSlots);
      if (keys.length > 0) {
        const activeVariant =
          typeof bucket.activeVariant === 'string' && validSlots[bucket.activeVariant]
            ? bucket.activeVariant
            : keys.sort((a, b) => Date.parse(validSlots[b].savedAt) - Date.parse(validSlots[a].savedAt))[0];
        out.games[gameId] = { activeVariant, slots: validSlots };
      }
    }
  }
  return out;
}

/* ==================== localStorage 持久化接口 ==================== */

let storageAvailableCache = null;

export function isStorageAvailable() {
  if (storageAvailableCache !== null) return storageAvailableCache;
  try {
    const ls = globalThis.localStorage;
    if (!ls) {
      storageAvailableCache = false;
      return false;
    }
    const probe = '__yk_arcade_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    storageAvailableCache = true;
    return true;
  } catch {
    storageAvailableCache = false;
    return false;
  }
}

let memoryFallbackStore = null;

export function loadArcadeStore() {
  if (!isStorageAvailable()) {
    return memoryFallbackStore ? sanitizeStorePayload(memoryFallbackStore) : createEmptyStore();
  }
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyStore();
    return sanitizeStorePayload(JSON.parse(raw));
  } catch {
    return createEmptyStore();
  }
}

export function saveArcadeStore(store) {
  const clean = sanitizeStorePayload(store);
  clean.updatedAt = new Date().toISOString();
  memoryFallbackStore = clean;
  if (!isStorageAvailable()) return false;
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function getArcadePrefs() {
  return loadArcadeStore().prefs;
}

export function patchArcadePrefs(patch) {
  const store = loadArcadeStore();
  if (typeof patch?.nickname === 'string') {
    store.prefs.nickname = patch.nickname.trim().slice(0, 24);
  }
  if (isPlainObject(patch?.muted)) {
    for (const [k, v] of Object.entries(patch.muted)) {
      if (GAME_IDS.includes(k) && typeof v === 'boolean') {
        store.prefs.muted[k] = v;
      }
    }
  }
  if (isPlainObject(patch?.lastVariant)) {
    for (const [k, v] of Object.entries(patch.lastVariant)) {
      if (GAME_IDS.includes(k) && typeof v === 'string') {
        store.prefs.lastVariant[k] = v;
      }
    }
  }
  if (isPlainObject(patch?.powerSave)) {
    for (const [k, v] of Object.entries(patch.powerSave)) {
      if (GAME_IDS.includes(k) && typeof v === 'boolean') {
        store.prefs.powerSave[k] = v;
      }
    }
  }
  saveArcadeStore(store);
  return store.prefs;
}

export function getGameMuted(gameId) {
  return Boolean(loadArcadeStore().prefs.muted[gameId]);
}

export function setGameMuted(gameId, muted) {
  return patchArcadePrefs({ muted: { [gameId]: Boolean(muted) } });
}

export function getGamePowerSave(gameId, defaultValue = false) {
  const saved = loadArcadeStore().prefs.powerSave?.[gameId];
  return typeof saved === 'boolean' ? saved : Boolean(defaultValue);
}

export function setGamePowerSave(gameId, enabled) {
  return patchArcadePrefs({ powerSave: { [gameId]: Boolean(enabled) } });
}

export function getLastVariant(gameId, fallback) {
  const store = loadArcadeStore();
  return store.games[gameId]?.activeVariant || store.prefs.lastVariant[gameId] || fallback;
}

export function setLastVariant(gameId, variant) {
  if (!GAME_IDS.includes(gameId) || typeof variant !== 'string') return;
  const store = loadArcadeStore();
  store.prefs.lastVariant[gameId] = variant;
  if (store.games[gameId]?.slots?.[variant]) {
    store.games[gameId].activeVariant = variant;
  }
  saveArcadeStore(store);
}

export function getGameSaveSlot(gameId, variant) {
  const store = loadArcadeStore();
  return store.games[gameId]?.slots?.[variant] || null;
}

export function getPreferredGameSave(gameId) {
  const store = loadArcadeStore();
  const bucket = store.games[gameId];
  if (!bucket || !isPlainObject(bucket.slots)) return null;
  if (bucket.activeVariant && bucket.slots[bucket.activeVariant]) {
    return { variant: bucket.activeVariant, data: bucket.slots[bucket.activeVariant] };
  }
  const entries = Object.entries(bucket.slots);
  if (entries.length === 0) return null;
  entries.sort((a, b) => Date.parse(b[1].savedAt) - Date.parse(a[1].savedAt));
  return { variant: entries[0][0], data: entries[0][1] };
}

export function setGameSaveSlot(gameId, variant, rawData) {
  if (!GAME_IDS.includes(gameId)) return false;
  const clean = validateGameSlot(gameId, { ...rawData, variant, savedAt: new Date().toISOString() });
  if (!clean) return false;
  const store = loadArcadeStore();
  if (!store.games[gameId]) {
    store.games[gameId] = { activeVariant: clean.variant, slots: {} };
  }
  store.games[gameId].slots[clean.variant] = clean;
  store.games[gameId].activeVariant = clean.variant;
  store.prefs.lastVariant[gameId] = clean.variant;
  return saveArcadeStore(store);
}

export function clearGameSaveSlot(gameId, variant) {
  const store = loadArcadeStore();
  const bucket = store.games[gameId];
  if (!bucket?.slots?.[variant]) return false;
  delete bucket.slots[variant];
  const remaining = Object.keys(bucket.slots);
  if (remaining.length === 0) {
    delete store.games[gameId];
  } else if (bucket.activeVariant === variant) {
    bucket.activeVariant = remaining[0];
  }
  return saveArcadeStore(store);
}

export function clearGameSaves(gameId) {
  const store = loadArcadeStore();
  if (!store.games[gameId]) return false;
  delete store.games[gameId];
  return saveArcadeStore(store);
}

export function clearAllGameSaves() {
  const store = loadArcadeStore();
  store.games = {};
  return saveArcadeStore(store);
}

export function listAllSavedSlots(storeOverride = null) {
  const store = storeOverride || loadArcadeStore();
  const items = [];
  for (const gameId of GAME_IDS) {
    const bucket = store.games[gameId];
    if (!bucket?.slots) continue;
    for (const [variant, data] of Object.entries(bucket.slots)) {
      items.push({ gameId, variant, data, savedAt: data.savedAt });
    }
  }
  items.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  return items;
}

/* ==================== 跨设备导出 / 导入（JSON 文件 + 短存档码） ==================== */

export function buildExportPayload({ gameId = null } = {}) {
  const store = loadArcadeStore();
  if (gameId && GAME_IDS.includes(gameId)) {
    const scopedPrefs = {
      nickname: store.prefs.nickname || '',
      muted: gameId in store.prefs.muted ? { [gameId]: store.prefs.muted[gameId] } : {},
      lastVariant: gameId in store.prefs.lastVariant ? { [gameId]: store.prefs.lastVariant[gameId] } : {},
    };
    return {
      version: SAVE_VERSION,
      scope: gameId,
      updatedAt: new Date().toISOString(),
      prefs: scopedPrefs,
      games: store.games[gameId] ? { [gameId]: store.games[gameId] } : {},
    };
  }
  return {
    version: SAVE_VERSION,
    scope: 'all',
    updatedAt: new Date().toISOString(),
    prefs: store.prefs,
    games: store.games,
  };
}

export function encodeSaveFile(payload) {
  const canonical = JSON.stringify(payload);
  const checksum = computeChecksum(canonical);
  const envelope = {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    scope: payload.scope || 'all',
    checksum,
    payload,
  };
  return JSON.stringify(envelope, null, 2);
}

export async function encodeSaveCode(payload) {
  const canonical = JSON.stringify(payload);
  const checksum = computeChecksum(canonical);
  const rawBytes = new TextEncoder().encode(canonical);
  const compressed = await compressDeflateRaw(rawBytes);
  if (compressed && compressed.length < rawBytes.length) {
    return `YKS1Z.${checksum}.${bytesToBase64Url(compressed)}`;
  }
  return `YKS1.${checksum}.${bytesToBase64Url(rawBytes)}`;
}

/** 解析用户粘贴的短存档码或上传的 .json 文件内容，校验签名并逐项清洗防篡改。 */
export async function parseSaveInput(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }

  let canonicalJson = '';
  let expectedChecksum = '';
  let exportedAt = '';
  let scope = 'all';
  let rawPayload = null;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (!isPlainObject(obj) || obj.format !== SAVE_FORMAT || obj.version !== SAVE_VERSION) {
        return { ok: false, reason: 'format' };
      }
      if (typeof obj.checksum !== 'string' || !isPlainObject(obj.payload)) {
        return { ok: false, reason: 'format' };
      }
      rawPayload = obj.payload;
      canonicalJson = JSON.stringify(obj.payload);
      expectedChecksum = obj.checksum.trim().toLowerCase();
      exportedAt = normalizeIso(obj.exportedAt);
      scope = typeof obj.scope === 'string' ? obj.scope : 'all';
    } catch {
      return { ok: false, reason: 'json' };
    }
  } else {
    // 兼容聊天工具转发自动插入的空格与换行
    const compact = trimmed.replace(/\s+/g, '');
    const parts = compact.split('.');
    if (parts.length !== 3) {
      return { ok: false, reason: 'code' };
    }
    const [prefix, checksumPart, bodyPart] = parts;
    if (prefix !== 'YKS1' && prefix !== 'YKS1Z') {
      return { ok: false, reason: 'code' };
    }
    expectedChecksum = checksumPart.toLowerCase();
    try {
      const bytes = base64UrlToBytes(bodyPart);
      const plainBytes = prefix === 'YKS1Z' ? await decompressDeflateRaw(bytes) : bytes;
      if (!plainBytes) return { ok: false, reason: 'decompress' };
      canonicalJson = new TextDecoder().decode(plainBytes);
      rawPayload = JSON.parse(canonicalJson);
      if (!isPlainObject(rawPayload) || rawPayload.version !== SAVE_VERSION) {
        return { ok: false, reason: 'format' };
      }
      exportedAt = normalizeIso(rawPayload.updatedAt);
      scope = typeof rawPayload.scope === 'string' ? rawPayload.scope : 'all';
    } catch {
      return { ok: false, reason: 'decode' };
    }
  }

  // 严格比对 64 位完整性校验码，拦截手工篡改或截断损坏
  const actualChecksum = computeChecksum(canonicalJson);
  if (actualChecksum !== expectedChecksum) {
    return { ok: false, reason: 'checksum' };
  }

  // 逐槽位反篡改结构校验：如原始负载包含无效槽位则整体拒收
  const rawGames = isPlainObject(rawPayload.games) ? rawPayload.games : {};
  for (const [gid, bucket] of Object.entries(rawGames)) {
    if (!GAME_IDS.includes(gid) || !isPlainObject(bucket) || !isPlainObject(bucket.slots)) {
      return { ok: false, reason: 'tampered' };
    }
    for (const [slotKey, slotVal] of Object.entries(bucket.slots)) {
      const validated = validateGameSlot(gid, slotVal);
      if (!validated || validated.variant !== slotKey) {
        return { ok: false, reason: 'tampered' };
      }
    }
  }

  const sanitized = sanitizeStorePayload(rawPayload);
  const slots = listAllSavedSlots(sanitized);
  const hasPrefs = Boolean(
    sanitized.prefs.nickname ||
      Object.keys(sanitized.prefs.muted).length > 0 ||
      Object.keys(sanitized.prefs.lastVariant).length > 0 ||
      Object.keys(sanitized.prefs.powerSave).length > 0,
  );

  if (slots.length === 0 && !hasPrefs) {
    return { ok: false, reason: 'empty_payload' };
  }

  return {
    ok: true,
    scope: GAME_IDS.includes(scope) ? scope : 'all',
    exportedAt,
    payload: sanitized,
    slots,
    hasPrefs,
  };
}

/** 将已校验的导入存档应用到本地存储（merge 保留较新进度 / replace 覆盖作用域）。 */
export function applyImportedPayload(parsed, { mode = 'merge' } = {}) {
  if (!parsed?.ok || !parsed.payload) {
    return { importedSlots: 0, affectedGames: [] };
  }
  const incoming = parsed.payload;
  const scope = parsed.scope || 'all';
  const current = loadArcadeStore();
  const affectedGames = new Set();
  let importedSlots = 0;

  if (mode === 'replace') {
    if (scope === 'all') {
      current.games = {};
    } else if (GAME_IDS.includes(scope)) {
      delete current.games[scope];
      affectedGames.add(scope);
    }
  }

  // 合并或覆盖游戏进度槽位
  for (const [gameId, inBucket] of Object.entries(incoming.games || {})) {
    if (!current.games[gameId]) {
      current.games[gameId] = { activeVariant: inBucket.activeVariant, slots: {} };
    }
    for (const [variant, inSlot] of Object.entries(inBucket.slots || {})) {
      const existing = current.games[gameId].slots[variant];
      const shouldTake =
        mode === 'replace' ||
        !existing ||
        Date.parse(inSlot.savedAt) >= Date.parse(existing.savedAt);
      if (shouldTake) {
        current.games[gameId].slots[variant] = inSlot;
        current.games[gameId].activeVariant = inBucket.activeVariant || variant;
        importedSlots += 1;
        affectedGames.add(gameId);
      }
    }
  }

  // 同步昵称与音效/模式偏好
  if (incoming.prefs?.nickname && (mode === 'replace' || !current.prefs.nickname)) {
    current.prefs.nickname = incoming.prefs.nickname;
  }
  for (const [gid, muted] of Object.entries(incoming.prefs?.muted || {})) {
    if (mode === 'replace' || !(gid in current.prefs.muted)) {
      current.prefs.muted[gid] = muted;
    }
  }
  for (const [gid, v] of Object.entries(incoming.prefs?.lastVariant || {})) {
    if (mode === 'replace' || !(gid in current.prefs.lastVariant)) {
      current.prefs.lastVariant[gid] = v;
    }
  }
  for (const [gid, ps] of Object.entries(incoming.prefs?.powerSave || {})) {
    if (mode === 'replace' || !(gid in current.prefs.powerSave)) {
      current.prefs.powerSave[gid] = ps;
    }
  }

  saveArcadeStore(current);
  return { importedSlots, affectedGames: [...affectedGames] };
}
